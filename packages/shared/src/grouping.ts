// Batches of the same product, together: four cans of beans bought on two days are two batches
// but one product. Same barcode is the same product; without a barcode, the same name (case and
// spaces ignored). A product's batches are oldest first, because the oldest is the one to use.
import { compareByExpiry, daysBetween } from './dates.ts';
import type { DateType, Item, Product } from './schemas.ts';

export function productKey(item: Pick<Item, 'barcode' | 'name'>): string {
  const barcode = item.barcode?.trim();
  if (barcode) return `b:${barcode}`;
  return `n:${item.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('da')}`;
}

/** Groups batches into products, each with its batches oldest first; products by their oldest batch. */
export function groupByProduct(items: Item[]): Product[] {
  const byKey = new Map<string, Item[]>();
  for (const item of items) {
    const key = productKey(item);
    const list = byKey.get(key);
    if (list) list.push(item);
    else byKey.set(key, [item]);
  }
  const products = [...byKey].map(([key, batches]) => toProduct(key, batches.sort(compareByExpiry)));
  return products.sort((a, b) => compareByExpiry(a.batches[0]!, b.batches[0]!));
}

/**
 * The batches to use first: every one with the oldest date, since cans with the same date are as
 * good as each other. None when all of them share it (there is no "first" then), or there is one.
 */
export function useFirst(product: Product): Item[] {
  const oldest = product.batches[0];
  if (!oldest || product.batches.length < 2) return [];
  const tied = product.batches.filter((b) => b.expiry_date === oldest.expiry_date && b.date_type === oldest.date_type);
  return tied.length === product.batches.length ? [] : tied;
}

/** Being read, or needing a person: such a batch stands on its own and isn't on its product's page. */
export const toCheck = (item: Pick<Item, 'needs_review' | 'capture_status'>): boolean => item.needs_review || item.capture_status !== null;

/** For a list of everything: the products, and each batch to check on its own; soonest date first. */
export function groupForList(items: Item[]): Product[] {
  const products = [...items.filter(toCheck).map(singleProduct), ...groupByProduct(items.filter((i) => !toCheck(i)))];
  return products.sort((a, b) => compareByExpiry(a.batches[0]!, b.batches[0]!));
}

/** One batch on its own, as a product (a batch that still needs a person to check it). */
export function singleProduct(item: Item): Product {
  return toProduct(productKey(item), [item]);
}

function toProduct(key: string, batches: Item[]): Product {
  const oldest = batches[0]!;
  return {
    key,
    name: oldest.name,
    brand: oldest.brand,
    category: oldest.category,
    unit_size: oldest.unit_size,
    supply_group: oldest.supply_group,
    quantity: batches.reduce((n, b) => n + b.quantity, 0),
    batches,
  };
}

export interface Countdown {
  /** The number, with a real minus sign once passed: "3", "−5", "4"; "–" without a date. */
  value: string;
  /** What it counts: "dag", "dage", "mdr.", "år"; "ingen dato" without a date. */
  unit: string;
  /** Whole days left (negative once passed); null without a date. */
  days: number | null;
}

/**
 * How long a batch has left, for the big number on a row: days up to 59, months up to two years,
 * then years. Negative once the date has passed. 0 is today.
 */
export function countdown(expiry: string | null, today: string, dateType: DateType = 'best_before'): Countdown {
  if (dateType === 'none' || !expiry) return { value: '–', unit: 'ingen dato', days: null };
  const days = daysBetween(today, expiry);
  const abs = Math.abs(days);
  const sign = days < 0 ? '−' : '';
  if (abs < 60) return { value: `${sign}${abs}`, unit: abs === 1 ? 'dag' : 'dage', days };
  if (abs < 730) return { value: `${sign}${Math.round(abs / 30.44)}`, unit: 'mdr.', days };
  return { value: `${sign}${Math.round(abs / 365.25)}`, unit: 'år', days };
}

const MONTHS = ['jan.', 'feb.', 'mar.', 'apr.', 'maj', 'jun.', 'jul.', 'aug.', 'sep.', 'okt.', 'nov.', 'dec.'];

/**
 * A date as a person reads it. `long`: "14. jan. 2027" ("dec. 2028" by month, "2029" by year).
 * `stamp`, as printed on a package: "14.01.27" ("12.2028", "2029").
 */
export function formatDate(iso: string, precision: Item['date_precision'], style: 'long' | 'stamp' = 'long'): string {
  const [y, m, d] = iso.split('-') as [string, string, string];
  if (precision === 'year') return y;
  if (precision === 'month') return style === 'long' ? `${MONTHS[Number(m) - 1]} ${y}` : `${m}.${y}`;
  return style === 'long' ? `${Number(d)}. ${MONTHS[Number(m) - 1]} ${y}` : `${d}.${m}.${y.slice(2)}`;
}

/** The month (YYYY-MM) a batch runs out in, or null when it has no date or only a year. */
export function monthOf(batch: Item): string | null {
  if (batch.date_type === 'none' || !batch.expiry_date || batch.date_precision === 'year') return null;
  return batch.expiry_date.slice(0, 7);
}

/** Batches per month for this month and the next five. */
export function monthsAhead(batches: Item[], today: string, n = 6): { month: string; count: number }[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  return Array.from({ length: n }, (_, i) => {
    const month = `${y + Math.floor((m + i) / 12)}-${String(((m + i) % 12) + 1).padStart(2, '0')}`;
    return { month, count: batches.filter((b) => monthOf(b) === month).length };
  });
}
