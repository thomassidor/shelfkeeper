// The nightly backup: a folder per day in the backup folder (by default <data>/backups), with a
// consistent copy of the database (SQLite's online backup, checked before it counts), the session
// key and the other kept keys (keys.ts), and the photos. Photos never change once stored, so each day's photos are hard links to the
// same files: 30 days take little more room than one. A photo deleted from the app stays in the
// backups that have it until they are pruned. A day is written to a ".partial" folder first and
// renamed when complete, so a folder with a date as its name is always a whole backup.
//
// restoreBackup puts a day back (scripts/restore.ts), while the app is stopped.
import { chown, copyFile, link, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from './db/index.ts';
import { KEYS_FILE } from './keys.ts';
import { SetupProblem } from './problem.ts';

export interface BackupOptions {
  db: Db;
  dataDir: string;
  /** Where the day folders go. */
  dir: string;
  /** How many days are kept; 0 turns backups off. */
  keep: number;
}

const DB_FILE = 'shelfkeeper.db';
const KEY_FILES = ['session.secret', KEYS_FILE];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Takes the backup for `date` (yyyy-mm-dd), replacing one of the same day. */
export async function takeBackup(o: BackupOptions, date: string): Promise<{ folder: string; photos: number }> {
  if (!DAY.test(date)) throw new Error(`Not a date: ${date}`);
  await mkdir(o.dir, { recursive: true });
  const folder = join(o.dir, date);
  const partial = join(o.dir, `${date}.partial`);
  await rm(partial, { recursive: true, force: true });
  await mkdir(join(partial, 'photos'), { recursive: true });
  try {
    const dbCopy = join(partial, DB_FILE);
    await o.db.$client.backup(dbCopy);
    // One self-contained file (no -wal beside it), checked; the app turns WAL on again when it opens it.
    const copy = new Database(dbCopy);
    try {
      copy.pragma('journal_mode = DELETE');
      const check = copy.pragma('quick_check', { simple: true });
      if (check !== 'ok') throw new Error(`The copy of the database failed its check: ${String(check)}`);
    } finally {
      copy.close();
    }
    for (const name of KEY_FILES) {
      if (await exists(join(o.dataDir, name))) await copyFile(join(o.dataDir, name), join(partial, name));
    }
    const photos = await linkAll(join(o.dataDir, 'photos'), join(partial, 'photos'));
    await rm(folder, { recursive: true, force: true });
    await rename(partial, folder);
    return { folder, photos };
  } catch (e) {
    await rm(partial, { recursive: true, force: true });
    throw e;
  }
}

/** The files of a folder, in another one that exists: hard links where it can be, else copies. Returns how many. */
async function linkAll(from: string, to: string): Promise<number> {
  const names = (await exists(from)) ? await readdir(from) : [];
  for (const name of names) {
    try {
      await link(join(from, name), join(to, name));
    } catch (e) {
      // another disk, or a file system without hard links: a copy
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'ENOTSUP') throw e;
      await copyFile(join(from, name), join(to, name));
    }
  }
  return names.length;
}

/** The days there is a whole backup of, oldest first. */
export async function listBackups(dir: string): Promise<string[]> {
  return (await exists(dir)) ? (await readdir(dir)).filter((n) => DAY.test(n)).sort() : [];
}

/**
 * Puts the backup of `date` back: the database, the keys and the photos. What is there now isn't
 * deleted but moved to a folder of its own in the data folder (`aside`). The app must be stopped;
 * it is refused while something has the database open. Run as root (backups copied in from another
 * machine may belong to root), it gives everything to the owner of the data folder.
 */
export async function restoreBackup(o: { dataDir: string; dir: string }, date: string, now: Date = new Date()): Promise<{ aside: string; photos: number }> {
  const folder = join(o.dir, date);
  const days = await listBackups(o.dir);
  if (!days.includes(date)) throw new SetupProblem(`There is no backup of ${date} in ${o.dir}. ${days.length ? `There are: ${days.join(', ')}.` : 'It has none.'}`);
  checkDatabase(join(folder, DB_FILE));
  const root = process.getuid?.() === 0;
  if (root && o.dir.startsWith(join(o.dataDir, '/'))) await ownLike(o.dataDir, o.dir);
  if (await exists(join(o.dataDir, DB_FILE))) refuseIfOpen(join(o.dataDir, DB_FILE));

  // Everything is made ready beside the data first, so what can fail does so before anything moves.
  const staged = join(o.dataDir, 'restore.partial');
  const aside = join(o.dataDir, `before-restore-${now.toISOString().slice(0, 19).replaceAll(':', '-')}`);
  await rm(staged, { recursive: true, force: true });
  await mkdir(join(staged, 'photos'), { recursive: true });
  const moved: string[] = [];
  try {
    await copyFile(join(folder, DB_FILE), join(staged, DB_FILE));
    // a key the backup doesn't have (it is from before there was one) stays as it is
    for (const name of KEY_FILES) if (await exists(join(folder, name))) await copyFile(join(folder, name), join(staged, name));
    const photos = await linkAll(join(folder, 'photos'), join(staged, 'photos'));
    if (root) await ownLike(o.dataDir, staged);

    await mkdir(aside);
    if (root) await ownLike(o.dataDir, aside);
    const restored = await readdir(staged);
    for (const name of [...restored, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
      if (!(await exists(join(o.dataDir, name)))) continue;
      await rename(join(o.dataDir, name), join(aside, name));
      moved.push(name);
    }
    for (const name of restored) await rename(join(staged, name), join(o.dataDir, name));
    return { aside, photos };
  } catch (e) {
    for (const name of moved) {
      await rm(join(o.dataDir, name), { recursive: true, force: true });
      await rename(join(aside, name), join(o.dataDir, name));
    }
    throw e;
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

function checkDatabase(file: string): void {
  let result: unknown;
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    try {
      result = db.pragma('quick_check', { simple: true });
    } finally {
      db.close();
    }
  } catch (e) {
    result = (e as Error).message;
  }
  if (result !== 'ok') throw new SetupProblem(`The backup's database is damaged (${String(result)}). Nothing was changed; try another day.`);
}

/** SQLite gives up the write-ahead log only when nobody else has the database open. A damaged one is let through: that is what a restore is for. */
function refuseIfOpen(file: string): void {
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { timeout: 1000 });
    db.pragma('journal_mode = DELETE');
  } catch (e) {
    if (String((e as { code?: string }).code).startsWith('SQLITE_BUSY')) throw new SetupProblem('Shelfkeeper is still running. Stop it first (docker compose stop shelfkeeper).');
  } finally {
    db?.close();
  }
}

/** Gives a folder and what is in it to the owner of `like`. */
async function ownLike(like: string, path: string): Promise<void> {
  const { uid, gid } = await stat(like);
  await chown(path, uid, gid);
  for (const name of await readdir(path, { recursive: true })) await chown(join(path, name), uid, gid);
}

/** Removes all but the newest `keep` day folders, and partial ones left by a crash. Returns what went. */
export async function pruneBackups(dir: string, keep: number): Promise<string[]> {
  if (!(await exists(dir))) return [];
  const entries = await readdir(dir);
  const days = entries.filter((n) => DAY.test(n)).sort();
  const gone = [...days.slice(0, Math.max(0, days.length - keep)), ...entries.filter((n) => /^\d{4}-\d{2}-\d{2}\.partial$/.test(n))];
  for (const name of gone) await rm(join(dir, name), { recursive: true, force: true });
  return gone;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}
