// Batches in the store: one row per product with the same date. Every change is written to
// audit_log with the user who made it.
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import {
  byPhotoKind,
  compareByExpiry,
  groupByProduct,
  ItemCreate,
  ItemPatch,
  keepingKey,
  normalizeExpiry,
  overviewSection,
  SECTION_ORDER,
  SECTION_TITLES,
  singleProduct,
  stillGood,
  type Item,
  type ItemQuery,
  type Keeping,
  type PhotoKind,
  type Overview,
  type OverviewSectionKey,
  type Product,
  type ReadResult,
  type Settings,
} from '@shelfkeeper/shared';
import type { z } from 'zod';
import type { Db } from './db/index.ts';
import { auditLog, items, keeping, photos } from './db/schema.ts';
import { ApiFailure, notFound, stillReading } from './errors.ts';
import { rememberProduct } from './products.ts';

type Row = typeof items.$inferSelect;

/** What is known about how the products keep after their date, by keepingKey. */
function keepingOf(db: Db, rows: Row[]): Map<string, Keeping> {
  const keys = [...new Set(rows.filter((r) => r.date_type === 'best_before').map(keepingKey))];
  const known = new Map<string, Keeping>();
  if (!keys.length) return known;
  for (const { key, at: _at, good_days, limit_days, why, look, smell, taste } of db.select().from(keeping).where(inArray(keeping.key, keys)).all()) {
    if (good_days !== null && limit_days !== null) known.set(key, { good_days, limit_days, why: why ?? '', look: look ?? '', smell, taste });
  }
  return known;
}

/** The rows with their photos (front before date, newest first) and how they keep after their date. */
function complete(db: Db, rows: Row[]): Item[] {
  const ids = rows.map((r) => r.id);
  const byItem = new Map<string, Item['photos']>();
  if (ids.length) {
    for (const p of db.select().from(photos).where(inArray(photos.item_id, ids)).orderBy(desc(photos.created_at)).all()) {
      const list = byItem.get(p.item_id) ?? [];
      list.push({ id: p.id, kind: p.kind });
      byItem.set(p.item_id, list);
    }
  }
  const known = keepingOf(db, rows);
  return rows.map((r) => ({
    ...r,
    photos: (byItem.get(r.id) ?? []).sort(byPhotoKind),
    keeping: r.date_type === 'best_before' ? (known.get(keepingKey(r)) ?? null) : null,
  }));
}

export function audit(db: Db, userId: number | null, action: string, itemId: string | null, detail?: unknown): void {
  db.insert(auditLog)
    .values({ user_id: userId, action, item_id: itemId, detail: detail === undefined ? null : JSON.stringify(detail) })
    .run();
}

/** The active batches, oldest date first. */
export function listItems(db: Db, query: z.infer<typeof ItemQuery> = {}): Item[] {
  const where: SQL[] = [eq(items.status, 'active')];
  if (query.category) where.push(eq(items.category, query.category));
  if (query.location) where.push(eq(items.location, query.location));
  const rows = db.select().from(items).where(and(...where)).all();
  return complete(db, rows).sort(compareByExpiry);
}

export function getItem(db: Db, id: string): Item {
  const row = db.select().from(items).where(eq(items.id, id)).get();
  if (!row) throw notFound();
  return complete(db, [row])[0]!;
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
      supply_group: input.supply_group,
      created_by: userId,
    })
    .run();
  audit(db, userId, 'item.create', id, { source: 'manual' });
  return getItem(db, id);
}

/** What a barcode remembers about its product. */
const PRODUCT_FIELDS = ['barcode', 'name', 'brand', 'category', 'unit_size', 'supply_group'] as const;

export function updateItem(db: Db, userId: number, id: string, patch: z.output<typeof ItemPatch>): Item {
  const before = getItem(db, id);
  // The reading fills in every field when it is done: a change made meanwhile would be lost.
  if (before.capture_status === 'reading') throw stillReading();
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
  // Approved by a person: a failed reading no longer keeps it out of the products and notifications.
  if (patch.needs_review === false) {
    const date = next.expiry_date !== undefined ? next.expiry_date : before.expiry_date;
    if (dateType !== 'none' && !date) throw new ApiFailure(400, 'date_missing', 'Vælg en dato, eller sæt datotypen til "Ingen dato".');
    next.review_reason = null;
    if (before.capture_status === 'failed') next.capture_status = null;
  }
  if (patch.status) next.closed_at = patch.status === 'active' ? null : new Date().toISOString();
  db.update(items).set(next).where(eq(items.id, id)).run();
  const after = getItem(db, id);
  // Only a change to the product itself (or approving it): an older batch may still have the old name.
  const corrected = patch.needs_review === false || PRODUCT_FIELDS.some((k) => after[k] !== before[k]);
  if (corrected && after.barcode && !after.needs_review) rememberProduct(db, after);
  const changed = Object.fromEntries(Object.keys(patch).map((k) => [k, (patch as Record<string, unknown>)[k]]));
  audit(db, userId, 'item.update', id, changed);
  return getItem(db, id);
}

/** Uses `count` units; at none left the batch is consumed. */
export function consumeItem(db: Db, userId: number, id: string, count: number): Item {
  const item = getItem(db, id);
  if (item.capture_status === 'reading') throw stillReading();
  const quantity = Math.max(0, item.quantity - count);
  const now = new Date().toISOString();
  db.update(items)
    .set({ quantity, updated_at: now, ...(quantity === 0 ? { status: 'consumed' as const, closed_at: now } : {}) })
    .where(eq(items.id, id))
    .run();
  audit(db, userId, 'item.consume', id, { count, from: item.quantity, to: quantity });
  return getItem(db, id);
}

/** Discards `count` units, or the whole batch without a count; at none left the batch is discarded. */
export function discardItem(db: Db, userId: number, id: string, count?: number): Item {
  const item = getItem(db, id);
  const quantity = count === undefined ? 0 : Math.max(0, item.quantity - count);
  const now = new Date().toISOString();
  db.update(items)
    .set({ quantity, updated_at: now, ...(quantity === 0 ? { status: 'discarded' as const, closed_at: now } : {}) })
    .where(eq(items.id, id))
    .run();
  audit(db, userId, 'item.discard', id, count === undefined ? { quantity: item.quantity } : { count, from: item.quantity, to: quantity });
  return getItem(db, id);
}

/** A new batch with the same product and date ("Kopiér parti"). */
export function duplicateItem(db: Db, userId: number, id: string): Item {
  const { id: _id, created_at: _c, updated_at: _u, closed_at: _cl, created_by: _by, photos: _p, keeping: _k, ...rest } = getItem(db, id);
  if (rest.capture_status === 'reading') throw stillReading();
  const newId = randomUUID();
  // The copy has no photos of its own, so no reading state either.
  db.insert(items)
    .values({ ...rest, id: newId, status: 'active', quantity: Math.max(1, rest.quantity), capture_status: null, created_by: userId })
    .run();
  audit(db, userId, 'item.duplicate', newId, { from: id });
  return getItem(db, newId);
}

/**
 * The overview: products, each in the section of its oldest batch; what is past its best before but
 * probably still good has one of its own, so "Udløbet" holds what needs a look. A batch that is being read or
 * needs a person stands on its own under "Skal tjekkes", and is left out of its product.
 */
export function buildOverview(list: Item[], today: string, settings: Settings): Overview {
  const groups = new Map(SECTION_ORDER.map((key) => [key, [] as Product[]]));
  const toCheck = list.filter((i) => overviewSection(i, today, settings) === 'review').sort(compareByExpiry);
  groups.get('review')!.push(...toCheck.map(singleProduct));
  for (const product of groupByProduct(list.filter((i) => !toCheck.includes(i)))) {
    const section = overviewSection(product.batches[0]!, today, settings);
    groups.get(section === 'expired' && stillGood(product.batches, today) ? 'still_good' : section)!.push(product);
  }
  const title = (key: OverviewSectionKey) => (key === 'expired' && groups.get('still_good')!.length ? 'Udløbet – tjek' : SECTION_TITLES[key]);
  return {
    today,
    sections: SECTION_ORDER.map((key) => ({ key, title: title(key), products: groups.get(key)! })),
  };
}

/** The batches already made from a capture the phone sends again. */
export function itemsOfCapture(db: Db, captureId: string): Item[] {
  return complete(db, db.select().from(items).where(eq(items.capture_id, captureId)).orderBy(sql`rowid`).all());
}

/**
 * A batch made from photos: saved at once as "reading", filled in when the reading is done. Where it
 * stands and how many there are come from the person when they gave them, else from `like` (the
 * batch it is one more of), else the default place and 1.
 */
export function createCaptureItem(
  db: Db,
  userId: number,
  photoIds: { id: string; kind: PhotoKind }[],
  o: { defaultLocation: Item['location']; like?: Item | null; location?: Item['location']; quantity?: number; captureId?: string },
): Item {
  const like = o.like;
  const id = randomUUID();
  db.transaction((tx) => {
    tx.insert(items)
      .values({
        id,
        name: like?.name ?? 'Ny vare',
        brand: like?.brand ?? null,
        category: like?.category ?? 'andet',
        unit_size: like?.unit_size ?? null,
        barcode: like?.barcode ?? null,
        supply_group: like?.supply_group ?? null,
        location: o.location ?? like?.location ?? o.defaultLocation,
        quantity: o.quantity ?? 1,
        date_type: like?.date_type ?? 'best_before',
        capture_status: 'reading',
        capture_id: o.captureId ?? null,
        quantity_given: o.quantity !== undefined,
        product_known: !!like && !like.needs_review && like.capture_status === null,
        created_by: userId,
      })
      .run();
    for (const p of photoIds) tx.insert(photos).values({ id: p.id, item_id: id, kind: p.kind }).run();
  });
  audit(db, userId, 'item.capture', id, { photos: photoIds.map((p) => p.kind), like: like?.id ?? null });
  return getItem(db, id);
}

/** Saves what was read. The batch is kept even when it needs a person to check it. */
export function applyRead(db: Db, id: string, read: ReadResult, failed = false): Item {
  if (getItem(db, id).status !== 'active') {
    // discarded while it was being read: it stays as it was closed
    db.update(items).set({ capture_status: null }).where(eq(items.id, id)).run();
    return getItem(db, id);
  }
  db.update(items)
    .set({ ...read, capture_status: failed ? 'failed' : null, updated_at: new Date().toISOString() })
    .where(eq(items.id, id))
    .run();
  const item = getItem(db, id);
  if (item.barcode && !item.needs_review) rememberProduct(db, item);
  return item;
}
