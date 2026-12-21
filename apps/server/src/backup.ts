// The nightly backup: a folder per day in the backup folder (by default <data>/backups), with a
// consistent copy of the database (SQLite's online backup, checked before it counts), the session
// key, and the photos. Photos never change once stored, so each day's photos are hard links to the
// same files: 30 days take little more room than one. A photo deleted from the app stays in the
// backups that have it until they are pruned. A day is written to a ".partial" folder first and
// renamed when complete, so a folder with a date as its name is always a whole backup.
//
// To restore: stop the app, put the day's shelfkeeper.db, session.secret and photos/ into the data
// folder (copies, not links, if the backups live elsewhere), start it again.
import { copyFile, link, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { Db } from './db/index.ts';

export interface BackupOptions {
  db: Db;
  dataDir: string;
  /** Where the day folders go. */
  dir: string;
  /** How many days are kept; 0 turns backups off. */
  keep: number;
}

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
    const dbCopy = join(partial, 'shelfkeeper.db');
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
    const secret = join(o.dataDir, 'session.secret');
    if (await exists(secret)) await copyFile(secret, join(partial, 'session.secret'));

    const photosDir = join(o.dataDir, 'photos');
    const names = (await exists(photosDir)) ? await readdir(photosDir) : [];
    for (const name of names) {
      const from = join(photosDir, name);
      const to = join(partial, 'photos', name);
      try {
        await link(from, to);
      } catch (e) {
        // another disk, or a file system without hard links: a copy
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'ENOTSUP') throw e;
        await copyFile(from, to);
      }
    }
    await rm(folder, { recursive: true, force: true });
    await rename(partial, folder);
    return { folder, photos: names.length };
  } catch (e) {
    await rm(partial, { recursive: true, force: true });
    throw e;
  }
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
