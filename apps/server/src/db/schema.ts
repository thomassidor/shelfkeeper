// The database. Change a table here, then `npm run db:generate` writes the migration into
// drizzle/; the server applies pending migrations when it starts.
import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { CATEGORIES, DATE_PRECISIONS, DATE_TYPES, ITEM_STATUSES, LOCATIONS, PHOTO_KINDS, SUPPLY_GROUPS } from '@shelfkeeper/shared';

/** The time now, as the timestamps are written (ISO, UTC). */
export const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

// Users and their sessions are keeperkit's: createUsers keeps its own `users` table (integer ids)
// in the same database, outside these migrations. Columns here that name a user hold that id.

export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    brand: text('brand'),
    category: text('category', { enum: CATEGORIES }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    unit_size: text('unit_size'),
    location: text('location', { enum: LOCATIONS }).notNull(),
    date_type: text('date_type', { enum: DATE_TYPES }).notNull(),
    expiry_date: text('expiry_date'),
    date_precision: text('date_precision', { enum: DATE_PRECISIONS }),
    date_raw: text('date_raw'),
    barcode: text('barcode'),
    /** What it counts towards on the Beredskab page; null: guessed from the category. */
    supply_group: text('supply_group', { enum: SUPPLY_GROUPS }),
    status: text('status', { enum: ITEM_STATUSES })
      .notNull()
      .default('active'),
    needs_review: integer('needs_review', { mode: 'boolean' }).notNull().default(false),
    review_reason: text('review_reason'),
    ai_confidence: real('ai_confidence'),
    /** reading: photos are being read; failed: reading gave up (needs_review is set); null: done or by hand. */
    capture_status: text('capture_status', { enum: ['reading', 'failed'] }),
    /** The phone's id for the capture it came from (one per capture, several batches with several dates). */
    capture_id: text('capture_id'),
    /** The person said how many: the reading doesn't change it. */
    quantity_given: integer('quantity_given', { mode: 'boolean' }).notNull().default(false),
    /** One more of a batch whose product is right: only the date is read. */
    product_known: integer('product_known', { mode: 'boolean' }).notNull().default(false),
    created_by: integer('created_by'),
    created_at: text('created_at').notNull().default(now),
    updated_at: text('updated_at').notNull().default(now),
    closed_at: text('closed_at'),
  },
  (t) => [index('items_status_expiry').on(t.status, t.expiry_date), index('items_barcode').on(t.barcode), index('items_capture').on(t.capture_id)],
);

/** The files are found by the id (photos.ts). */
export const photos = sqliteTable('photos', {
  id: text('id').primaryKey(),
  item_id: text('item_id')
    .notNull()
    .references(() => items.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: PHOTO_KINDS }).notNull(),
  created_at: text('created_at').notNull().default(now),
});

export const products = sqliteTable('products', {
  barcode: text('barcode').primaryKey(),
  name: text('name').notNull(),
  brand: text('brand'),
  category: text('category', { enum: CATEGORIES }).notNull(),
  unit_size: text('unit_size'),
  supply_group: text('supply_group', { enum: SUPPLY_GROUPS }),
  updated_at: text('updated_at').notNull().default(now),
});

/**
 * How long a product keeps after its best before, as Claude answered (keeping.ts): asked once per
 * keepingKey. good_days null: it can't be judged, and isn't asked about again.
 */
export const keeping = sqliteTable('keeping', {
  key: text('key').primaryKey(),
  good_days: integer('good_days'),
  limit_days: integer('limit_days'),
  why: text('why'),
  look: text('look'),
  smell: text('smell'),
  taste: text('taste'),
  at: text('at').notNull().default(now),
});

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  user_id: integer('user_id').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  created_at: text('created_at').notNull().default(now),
});

/** One row per setting; the value is JSON. Missing keys fall back to DEFAULT_SETTINGS. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: text('at').notNull().default(now),
    user_id: integer('user_id'),
    action: text('action').notNull(),
    item_id: text('item_id'),
    /** JSON: the changed fields, or token use for an AI call. */
    detail: text('detail'),
  },
  (t) => [index('audit_item').on(t.item_id, t.at)],
);

/** What the daily notification last said about a batch ('soon' or 'expired'), so it says it once. */
export const notified = sqliteTable('notified', {
  item_id: text('item_id').primaryKey(),
  state: text('state', { enum: ['soon', 'expired'] }).notNull(),
});

/** When each scheduled job last ran (the local date), so a restart doesn't send it twice. */
export const jobRuns = sqliteTable('job_runs', {
  name: text('name').primaryKey(),
  last_date: text('last_date').notNull(),
  at: text('at').notNull().default(now),
});
