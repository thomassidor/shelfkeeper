// Batches in the store: one row per product with the same date. Every change is written to
// audit_log with the user who made it.
import { randomUUID } from 'node:crypto';
import { and, eq, like, or, type SQL } from 'drizzle-orm';
import {
  compareByExpiry,
  ItemCreate,
  ItemPatch,
  normalizeExpiry,
  overviewSection,
  SECTION_ORDER,
  SECTION_TITLES,
  type Item,
  type ItemQuery,
  type Overview,
  type Settings,
} from '@shelfkeeper/shared';
import type { z } from 'zod';
import type { Db } from './db/index.ts';
import { auditLog, items } from './db/schema.ts';
import { notFound } from './errors.ts';

type Row = typeof items.$inferSelect;
const toItem = (row: Row): Item => ({ ...row });

export function audit(db: Db, userId: number | null, action: string, itemId: string | null, detail?: unknown): void {
  db.insert(auditLog)
    .values({ user_id: userId, action, item_id: itemId, detail: detail === undefined ? null : JSON.stringify(detail) })
    .run();
}

export function listItems(db: Db, query: z.infer<typeof ItemQuery>): Item[] {
  const where: SQL[] = [eq(items.status, query.status ?? 'active')];
  if (query.category) where.push(eq(items.category, query.category));
  if (query.location) where.push(eq(items.location, query.location));
  if (query.q) {
    const pattern = `%${query.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(like(items.name, pattern), like(items.brand, pattern), eq(items.barcode, query.q))!);
  }
  return db
    .select()
    .from(items)
    .where(and(...where))
    .all()
    .map(toItem)
    .sort(compareByExpiry);
}

export function getItem(db: Db, id: string): Item {
  const row = db.select().from(items).where(eq(items.id, id)).get();
  if (!row) throw notFound();
  return toItem(row);
}

export function createItem(db: Db, userId: number, input: z.output<typeof ItemCreate>, settings: Settings): Item {
  const id = randomUUID();
  const expiry = input.date_type === 'none' || !input.expiry_date ? null : normalizeExpiry(input.expiry_date, input.date_precision);
  db.insert(items)
    .values({
      id,
      name: input.name,
      brand: input.brand,
      category: input.category,
      quantity: input.quantity,
      unit_size: input.unit_size,
      location: input.location ?? settings.default_location,
      date_type: input.date_type,
      expiry_date: expiry,
      date_precision: expiry ? (input.date_precision ?? 'day') : null,
      date_raw: input.date_raw,
      barcode: input.barcode,
      created_by: userId,
    })
    .run();
  audit(db, userId, 'item.create', id, { source: 'manual' });
  return getItem(db, id);
}

export function updateItem(db: Db, userId: number, id: string, patch: z.output<typeof ItemPatch>): Item {
  const before = getItem(db, id);
  const next: Partial<Row> = { ...patch, updated_at: new Date().toISOString() };
  const dateType = patch.date_type ?? before.date_type;
  if (dateType === 'none') {
    next.expiry_date = null;
    next.date_precision = null;
  } else if (patch.expiry_date !== undefined || patch.date_precision !== undefined) {
    const precision = patch.date_precision !== undefined ? patch.date_precision : before.date_precision;
    const date = patch.expiry_date !== undefined ? patch.expiry_date : before.expiry_date;
    next.expiry_date = date ? normalizeExpiry(date, precision) : null;
    next.date_precision = date ? (precision ?? 'day') : null;
  }
  if (patch.needs_review === false) next.review_reason = null;
  if (patch.status) next.closed_at = patch.status === 'active' ? null : new Date().toISOString();
  db.update(items).set(next).where(eq(items.id, id)).run();
  const changed = Object.fromEntries(Object.keys(patch).map((k) => [k, (patch as Record<string, unknown>)[k]]));
  audit(db, userId, 'item.update', id, changed);
  return getItem(db, id);
}

/** Uses `count` units; at none left the batch is consumed. */
export function consumeItem(db: Db, userId: number, id: string, count: number): Item {
  const item = getItem(db, id);
  const quantity = Math.max(0, item.quantity - count);
  const now = new Date().toISOString();
  db.update(items)
    .set({ quantity, updated_at: now, ...(quantity === 0 ? { status: 'consumed' as const, closed_at: now } : {}) })
    .where(eq(items.id, id))
    .run();
  audit(db, userId, 'item.consume', id, { count, from: item.quantity, to: quantity });
  return getItem(db, id);
}

export function discardItem(db: Db, userId: number, id: string): Item {
  const item = getItem(db, id);
  const now = new Date().toISOString();
  db.update(items).set({ status: 'discarded', closed_at: now, updated_at: now }).where(eq(items.id, id)).run();
  audit(db, userId, 'item.discard', id, { quantity: item.quantity });
  return getItem(db, id);
}

/** A new batch with the same product and date ("Kopiér parti"). */
export function duplicateItem(db: Db, userId: number, id: string): Item {
  const { id: _id, created_at: _c, updated_at: _u, closed_at: _cl, created_by: _by, ...rest } = getItem(db, id);
  const newId = randomUUID();
  db.insert(items)
    .values({ ...rest, id: newId, status: 'active', quantity: Math.max(1, rest.quantity), created_by: userId })
    .run();
  audit(db, userId, 'item.duplicate', newId, { from: id });
  return getItem(db, newId);
}

export function buildOverview(list: Item[], today: string, settings: Settings): Overview {
  const groups = new Map(SECTION_ORDER.map((key) => [key, [] as Item[]]));
  for (const item of list) groups.get(overviewSection(item, today, settings))!.push(item);
  return {
    today,
    sections: SECTION_ORDER.map((key) => ({ key, title: SECTION_TITLES[key], items: groups.get(key)!.sort(compareByExpiry) })),
  };
}
