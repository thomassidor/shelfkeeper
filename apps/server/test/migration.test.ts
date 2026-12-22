// A database of version 0.11.0 (migrations up to 0005) opened by this version, and by 0.11.0 again.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDb } from '../src/db/index.ts';
import { createCaptureItem, listItems } from '../src/items.ts';

const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));
let dir = '';
let file = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sk-migration-'));
  file = join(dir, 'shelfkeeper.db');
  const folder = join(dir, 'drizzle');
  cpSync(migrations, folder, { recursive: true });
  const journal = join(folder, 'meta', '_journal.json');
  const all = JSON.parse(readFileSync(journal, 'utf8'));
  writeFileSync(journal, JSON.stringify({ ...all, entries: all.entries.filter((e: { idx: number }) => e.idx <= 5) }));
  const old = new Database(file);
  migrate(drizzle(old), { migrationsFolder: folder });
  old.exec(`INSERT INTO items (id, name, category, location, date_type) VALUES ('a', 'Majs', 'konserves', 'kælder', 'none');
    INSERT INTO photos (id, item_id, kind, path) VALUES ('p1', 'a', 'front', 'photos/p1.jpg'), ('p2', 'a', 'date', 'photos/p2.jpg');`);
  old.close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('keeps every photo, and saves new ones without a path', () => {
  const db = openDb(file);
  expect(listItems(db)[0]!.photos).toEqual([{ id: 'p1', kind: 'front' }, { id: 'p2', kind: 'date' }]);
  const made = createCaptureItem(db, 1, [{ id: 'p3', kind: 'front' }], { defaultLocation: 'kælder' });
  expect(made.photos).toEqual([{ id: 'p3', kind: 'front' }]);
  db.$client.close();
});

it('leaves a database that 0.11.0 can still read and save photos in', () => {
  openDb(file).$client.close();
  const old = new Database(file);
  old.pragma('foreign_keys = ON');
  // what 0.11.0 sends: it names every column it knows
  old.prepare("INSERT INTO photos (id, item_id, kind, path, created_at) VALUES ('p4', 'a', 'barcode', 'photos/p4.jpg', '2026-12-22T10:00:00.000Z')").run();
  const rows = old.prepare('SELECT id, item_id, kind, path, created_at FROM photos ORDER BY id').all() as { id: string }[];
  expect(rows.map((r) => r.id)).toEqual(['p1', 'p2', 'p4']);
  old.close();
  // and forward again
  const db = openDb(file);
  expect(listItems(db)[0]!.photos.map((p) => p.id).sort()).toEqual(['p1', 'p2', 'p4']);
  db.$client.close();
});
