// The database. Change a table here, then `npm run db:generate` writes the migration into
// drizzle/; the server applies pending migrations when it starts.
import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { CATEGORIES, DATE_TYPES, LOCATIONS } from '@shelfkeeper/shared';

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name'),
  password_hash: text('password_hash').notNull(),
  created_at: text('created_at').notNull().default(now),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /** sha256 of the cookie's token: a leaked database doesn't hand out sessions. */
    token_hash: text('token_hash').primaryKey(),
    user_id: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    created_at: text('created_at').notNull().default(now),
    expires_at: text('expires_at').notNull(),
  },
  (t) => [index('sessions_user').on(t.user_id)],
);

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
    date_precision: text('date_precision', { enum: ['day', 'month', 'year'] }),
    date_raw: text('date_raw'),
    barcode: text('barcode'),
    status: text('status', { enum: ['active', 'consumed', 'discarded'] })
      .notNull()
      .default('active'),
    needs_review: integer('needs_review', { mode: 'boolean' }).notNull().default(false),
    review_reason: text('review_reason'),
    ai_confidence: real('ai_confidence'),
    created_by: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    created_at: text('created_at').notNull().default(now),
    updated_at: text('updated_at').notNull().default(now),
    closed_at: text('closed_at'),
  },
  (t) => [index('items_status_expiry').on(t.status, t.expiry_date), index('items_barcode').on(t.barcode)],
);

export const photos = sqliteTable('photos', {
  id: text('id').primaryKey(),
  item_id: text('item_id')
    .notNull()
    .references(() => items.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['front', 'date'] }).notNull(),
  path: text('path').notNull(),
  created_at: text('created_at').notNull().default(now),
});

export const products = sqliteTable('products', {
  barcode: text('barcode').primaryKey(),
  name: text('name').notNull(),
  brand: text('brand'),
  category: text('category', { enum: CATEGORIES }).notNull(),
  unit_size: text('unit_size'),
  updated_at: text('updated_at').notNull().default(now),
});

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  user_id: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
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
    user_id: text('user_id'),
    action: text('action').notNull(),
    item_id: text('item_id'),
    /** JSON: the changed fields, or token use for an AI call. */
    detail: text('detail'),
  },
  (t) => [index('audit_item').on(t.item_id, t.at)],
);
