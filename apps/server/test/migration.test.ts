// A database of version 0.11.0 (migrations up to 0005) opened by this version.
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

it('keeps every photo, and drops their path', () => {
  const db = openDb(file);
  expect(listItems(db)[0]!.photos).toEqual([{ id: 'p1', kind: 'front' }, { id: 'p2', kind: 'date' }]);
  expect(db.$client.pragma('table_info(photos)')).not.toContainEqual(expect.objectContaining({ name: 'path' }));
  const made = createCaptureItem(db, 1, [{ id: 'p3', kind: 'front' }], { defaultLocation: 'kælder' });
  expect(made.photos).toEqual([{ id: 'p3', kind: 'front' }]);
  db.$client.close();
});
