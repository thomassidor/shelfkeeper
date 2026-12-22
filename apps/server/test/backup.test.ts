import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listBackups, pruneBackups, restoreBackup, takeBackup, type BackupOptions } from '../src/backup.ts';
import { openDb, type Db } from '../src/db/index.ts';
import { items } from '../src/db/schema.ts';
import { Jobs } from '../src/jobs.ts';
import { Push } from '../src/push.ts';

let dataDir: string;
let db: Db;
let o: BackupOptions;

function addItem(name: string) {
  db.insert(items).values({ id: name, name, category: 'konserves', location: 'forrådskammer', date_type: 'best_before' }).run();
}

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'sk-backup-'));
  db = openDb(join(dataDir, 'shelfkeeper.db'));
  mkdirSync(join(dataDir, 'photos'));
  writeFileSync(join(dataDir, 'photos', 'a.jpg'), 'photo a');
  writeFileSync(join(dataDir, 'photos', 'a.thumb.jpg'), 'thumb a');
  writeFileSync(join(dataDir, 'session.secret'), 'secret');
  addItem('Hakkede tomater');
  o = { db, dataDir, dir: join(dataDir, 'backups'), keep: 3 };
});

afterEach(() => db.$client.close());

describe('the nightly backup', () => {
  it('copies the database, the session key and the photos into a folder for the day', async () => {
    const { folder, photos } = await takeBackup(o, '2026-12-21');
    expect(folder).toBe(join(o.dir, '2026-12-21'));
    expect(photos).toBe(2);
    expect(readdirSync(folder).sort()).toEqual(['photos', 'session.secret', 'shelfkeeper.db']);
    const copy = new Database(join(folder, 'shelfkeeper.db'), { readonly: true });
    expect(copy.prepare('SELECT name FROM items').all()).toEqual([{ name: 'Hakkede tomater' }]);
    copy.close();
    expect(readFileSync(join(folder, 'photos', 'a.jpg'), 'utf8')).toBe('photo a');
  });

  it('shares the photo files between days (hard links), and keeps a photo the app has deleted', async () => {
    await takeBackup(o, '2026-12-21');
    await takeBackup(o, '2026-12-22');
    const original = statSync(join(dataDir, 'photos', 'a.jpg'));
    expect(statSync(join(o.dir, '2026-12-22', 'photos', 'a.jpg')).ino).toBe(original.ino);
    expect(original.nlink).toBe(3);
    unlinkSync(join(dataDir, 'photos', 'a.jpg'));
    expect(readFileSync(join(o.dir, '2026-12-21', 'photos', 'a.jpg'), 'utf8')).toBe('photo a');
  });

  it('replaces a backup of the same day with a fresh one', async () => {
    await takeBackup(o, '2026-12-21');
    addItem('Kikærter');
    await takeBackup(o, '2026-12-21');
    const copy = new Database(join(o.dir, '2026-12-21', 'shelfkeeper.db'), { readonly: true });
    expect(copy.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 });
    copy.close();
    expect(readdirSync(o.dir)).toEqual(['2026-12-21']);
  });

  it('works without photos or a session key yet', async () => {
    unlinkSync(join(dataDir, 'session.secret'));
    for (const f of readdirSync(join(dataDir, 'photos'))) unlinkSync(join(dataDir, 'photos', f));
    const { folder, photos } = await takeBackup(o, '2026-12-21');
    expect(photos).toBe(0);
    expect(readdirSync(folder).sort()).toEqual(['photos', 'shelfkeeper.db']);
  });

  it('leaves no half backup behind when it fails', async () => {
    db.$client.close();
    await expect(takeBackup(o, '2026-12-21')).rejects.toThrow();
    expect(readdirSync(o.dir)).toEqual([]);
    db = openDb(join(dataDir, 'shelfkeeper.db'));
  });

  it('keeps the newest days and removes the rest, and partial folders left by a crash', async () => {
    for (const d of ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']) await takeBackup(o, d);
    mkdirSync(join(o.dir, '2026-12-17.partial'));
    writeFileSync(join(o.dir, 'notes.txt'), 'not ours');
    expect(await pruneBackups(o.dir, 3)).toEqual(['2026-12-18', '2026-12-17.partial']);
    expect(readdirSync(o.dir).sort()).toEqual(['2026-12-19', '2026-12-20', '2026-12-21', 'notes.txt']);
    expect(await pruneBackups(join(dataDir, 'nowhere'), 3)).toEqual([]);
  });

  it('runs once a night at 03:00 in the household time zone, and prunes', async () => {
    const logged: string[] = [];
    const jobs = new Jobs({ db, push: new Push(db, null), timeZone: 'Asia/Tokyo', backup: o, log: (m) => logged.push(m) });
    // 02:59 and 03:00 in Tokyo (UTC+9)
    await jobs.tick(new Date('2026-12-20T17:59:00Z'));
    expect(existsSync(o.dir)).toBe(false);
    await jobs.tick(new Date('2026-12-20T18:00:00Z'));
    expect(readdirSync(o.dir)).toEqual(['2026-12-21']);
    await jobs.tick(new Date('2026-12-20T23:00:00Z'));
    expect(logged.filter((m) => m.startsWith('backup:'))).toHaveLength(1);
    for (const d of ['2026-12-22', '2026-12-23', '2026-12-24']) await jobs.tick(new Date(`${d}T00:00:00+09:00`.replace('00:00:00', '03:30:00')));
    expect(readdirSync(o.dir).sort()).toEqual(['2026-12-22', '2026-12-23', '2026-12-24']);
  });

  it('does nothing with keep 0', async () => {
    const jobs = new Jobs({ db, push: new Push(db, null), timeZone: 'UTC', backup: { ...o, keep: 0 } });
    await jobs.tick(new Date('2026-12-21T04:00:00Z'));
    expect(existsSync(o.dir)).toBe(false);
  });
});

describe('putting a backup back', () => {
  const names = (file: string) => {
    const d = new Database(file, { readonly: true });
    try {
      return d.prepare('SELECT name FROM items ORDER BY name').all().map((r) => (r as { name: string }).name);
    } finally {
      d.close();
    }
  };
  const now = new Date('2026-12-22T10:20:30Z');

  it('brings back the database, the keys and the photos, and keeps what was there', async () => {
    writeFileSync(join(dataDir, 'keys.json'), '{"push":1}');
    await takeBackup(o, '2026-12-21');
    addItem('Ny vare');
    unlinkSync(join(dataDir, 'photos', 'a.jpg'));
    writeFileSync(join(dataDir, 'photos', 'b.jpg'), 'photo b');
    writeFileSync(join(dataDir, 'keys.json'), '{"push":2}');
    db.$client.close();

    expect(await listBackups(o.dir)).toEqual(['2026-12-21']);
    const { aside, photos } = await restoreBackup(o, '2026-12-21', now);
    expect(photos).toBe(2);
    expect(names(join(dataDir, 'shelfkeeper.db'))).toEqual(['Hakkede tomater']);
    expect(readdirSync(join(dataDir, 'photos')).sort()).toEqual(['a.jpg', 'a.thumb.jpg']);
    expect(readFileSync(join(dataDir, 'keys.json'), 'utf8')).toBe('{"push":1}');
    expect(aside).toBe(join(dataDir, 'before-restore-2026-12-22T10-20-30'));
    expect(names(join(aside, 'shelfkeeper.db'))).toEqual(['Hakkede tomater', 'Ny vare']);
    expect(readdirSync(join(aside, 'photos')).sort()).toEqual(['a.thumb.jpg', 'b.jpg']);
    expect(existsSync(join(dataDir, 'restore.partial'))).toBe(false);
    // and the app opens it
    db = openDb(join(dataDir, 'shelfkeeper.db'));
    expect(db.select().from(items).all()).toHaveLength(1);
  });

  it('refuses while the app runs, and changes nothing', async () => {
    await takeBackup(o, '2026-12-21');
    addItem('Ny vare');
    await expect(restoreBackup(o, '2026-12-21', now)).rejects.toThrow(/still running/);
    expect(db.select().from(items).all()).toHaveLength(2);
    expect(readdirSync(dataDir).filter((n) => n.startsWith('before-'))).toEqual([]);
    addItem('Endnu en');
  });

  it('a key the backup doesn’t have stays; a damaged current database is no obstacle', async () => {
    await takeBackup(o, '2026-12-21');
    db.$client.close();
    writeFileSync(join(dataDir, 'keys.json'), '{"push":2}');
    writeFileSync(join(dataDir, 'shelfkeeper.db'), 'not a database, long enough to have been one once');
    await restoreBackup(o, '2026-12-21', now);
    expect(readFileSync(join(dataDir, 'keys.json'), 'utf8')).toBe('{"push":2}');
    expect(names(join(dataDir, 'shelfkeeper.db'))).toEqual(['Hakkede tomater']);
  });

  it('says which days there are, and refuses a damaged backup before touching anything', async () => {
    const { folder } = await takeBackup(o, '2026-12-21');
    db.$client.close();
    await expect(restoreBackup(o, '2026-12-20', now)).rejects.toThrow(/no backup of 2026-12-20.*There are: 2026-12-21/);
    writeFileSync(join(folder, 'shelfkeeper.db'), 'broken');
    await expect(restoreBackup(o, '2026-12-21', now)).rejects.toThrow(/damaged/);
    expect(names(join(dataDir, 'shelfkeeper.db'))).toEqual(['Hakkede tomater']);
  });
});
