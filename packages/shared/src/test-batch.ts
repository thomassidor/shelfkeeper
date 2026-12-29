// For the tests: a batch in stock with every field filled in, to change the ones a test is about.
import type { Item } from './schemas.ts';

let n = 0;
export function batch(over: Partial<Item>): Item {
  n += 1;
  return {
    id: `id-${n}`,
    name: `Vare ${n}`,
    brand: null,
    category: 'konserves',
    quantity: 1,
    unit_size: '400 g',
    location: 'forrådskammer',
    date_type: 'best_before',
    expiry_date: '2028-06-01',
    date_precision: 'day',
    date_raw: null,
    barcode: null,
    supply_group: 'grøntsager',
    status: 'active',
    needs_review: false,
    review_reason: null,
    ai_confidence: null,
    capture_status: null,
    photos: [],
    created_by: 1,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    closed_at: null,
    keeping: null,
    ...over,
  };
}
