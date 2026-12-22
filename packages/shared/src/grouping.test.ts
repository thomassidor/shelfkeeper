import { describe, expect, it } from 'vitest';
import { countdown, formatDate, groupByProduct, groupForList, monthOf, monthsAhead, productKey, singleProduct, useFirst } from './grouping.ts';
import type { Item } from './schemas.ts';

const today = '2026-12-21';

let n = 0;
function batch(over: Partial<Item>): Item {
  n += 1;
  return {
    id: `id-${n}`,
    name: 'Hvide bønner',
    brand: null,
    category: 'konserves',
    quantity: 1,
    unit_size: null,
    location: 'forrådskammer',
    date_type: 'best_before',
    expiry_date: '2027-06-01',
    date_precision: 'day',
    date_raw: null,
    barcode: null,
    supply_group: null,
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
    ...over,
  };
}

describe('productKey', () => {
  it('is the barcode when there is one', () => {
    expect(productKey({ barcode: ' 5701234567890 ', name: 'Bønner' })).toBe('b:5701234567890');
  });
  it('is the name without case or extra spaces otherwise', () => {
    expect(productKey({ barcode: null, name: '  Hvide   Bønner ' })).toBe('n:hvide bønner');
    expect(productKey({ barcode: '', name: 'HVIDE BØNNER' })).toBe('n:hvide bønner');
  });
});

describe('groupForList', () => {
  it('shows each batch to check or being read on its own, apart from its product', () => {
    const ready = batch({ expiry_date: '2027-05-01' });
    const check = batch({ expiry_date: '2027-03-01', needs_review: true });
    const reading = [1, 2].map(() => batch({ name: 'Ny vare', expiry_date: null, capture_status: 'reading' }));
    const list = groupForList([ready, ...reading, check]);
    expect(list.map((p) => p.batches.map((b) => b.id))).toEqual([[check.id], [ready.id], [reading[0]!.id], [reading[1]!.id]]);
  });
});

describe('groupByProduct', () => {
  it('puts batches of one product together, oldest first, and adds up the units', () => {
    const newer = batch({ quantity: 1, expiry_date: '2027-03-02' });
    const older = batch({ quantity: 3, expiry_date: '2027-01-14', name: 'hvide bønner' });
    const other = batch({ name: 'Kikærter', expiry_date: '2027-02-01' });
    const products = groupByProduct([newer, other, older]);
    expect(products.map((p) => p.key)).toEqual(['n:hvide bønner', 'n:kikærter']);
    expect(products[0]!.batches.map((b) => b.id)).toEqual([older.id, newer.id]);
    expect(products[0]).toMatchObject({ quantity: 4, name: 'hvide bønner' });
  });
  it('the same barcode is one product whatever the name; different barcodes are two', () => {
    const a = batch({ barcode: '111', name: 'Bønner, hvide' });
    const b = batch({ barcode: '111', name: 'Hvide bønner' });
    const c = batch({ barcode: '222', name: 'Hvide bønner' });
    expect(groupByProduct([a, b, c]).map((p) => p.batches.length)).toEqual([2, 1]);
  });
  it('a batch without a date comes last in its product, and such products last', () => {
    const none = batch({ date_type: 'none', expiry_date: null });
    const dated = batch({ expiry_date: '2028-01-01' });
    const salt = batch({ name: 'Salt', date_type: 'none', expiry_date: null });
    const products = groupByProduct([none, salt, dated]);
    expect(products.map((p) => p.name)).toEqual(['Hvide bønner', 'Salt']);
    expect(products[0]!.batches.map((b) => b.id)).toEqual([dated.id, none.id]);
  });
  it('one batch can stand on its own', () => {
    const b = batch({ quantity: 2 });
    expect(singleProduct(b)).toMatchObject({ key: 'n:hvide bønner', quantity: 2, batches: [b] });
  });
});

describe('countdown', () => {
  it('counts days, with dag for one', () => {
    expect(countdown('2026-12-21', today)).toEqual({ value: '0', unit: 'dage', days: 0 });
    expect(countdown('2026-12-22', today)).toEqual({ value: '1', unit: 'dag', days: 1 });
    expect(countdown('2027-01-14', today)).toEqual({ value: '24', unit: 'dage', days: 24 });
    expect(countdown('2027-02-18', today).value).toBe('59');
  });
  it('is negative, with a real minus, once passed', () => {
    expect(countdown('2026-12-16', today)).toEqual({ value: '−5', unit: 'dage', days: -5 });
    expect(countdown('2026-12-20', today)).toEqual({ value: '−1', unit: 'dag', days: -1 });
    expect(countdown('2026-09-01', today)).toMatchObject({ value: '−4', unit: 'mdr.' });
  });
  it('counts months from 60 days and years from two years', () => {
    expect(countdown('2027-02-19', today)).toMatchObject({ value: '2', unit: 'mdr.', days: 60 });
    expect(countdown('2027-04-21', today)).toMatchObject({ value: '4', unit: 'mdr.' });
    expect(countdown('2028-12-19', today)).toMatchObject({ value: '24', unit: 'mdr.' });
    expect(countdown('2028-12-21', today)).toMatchObject({ value: '2', unit: 'år' });
    expect(countdown('2031-12-21', today)).toMatchObject({ value: '5', unit: 'år' });
  });
  it('has no number without a date', () => {
    expect(countdown(null, today)).toEqual({ value: '–', unit: 'ingen dato', days: null });
    expect(countdown('2027-01-01', today, 'none')).toEqual({ value: '–', unit: 'ingen dato', days: null });
  });
});

describe('formatDate', () => {
  it('reads like a person writes it', () => {
    expect(formatDate('2027-01-14', 'day')).toBe('14. jan. 2027');
    expect(formatDate('2027-05-03', 'day')).toBe('3. maj 2027');
    expect(formatDate('2028-12-31', 'month')).toBe('dec. 2028');
    expect(formatDate('2029-12-31', 'year')).toBe('2029');
  });
  it('as a stamp, like on the package', () => {
    expect(formatDate('2027-01-14', 'day', 'stamp')).toBe('14.01.27');
    expect(formatDate('2027-01-14', null, 'stamp')).toBe('14.01.27');
    expect(formatDate('2028-12-31', 'month', 'stamp')).toBe('12.2028');
    expect(formatDate('2029-12-31', 'year', 'stamp')).toBe('2029');
  });
});

describe('monthsAhead', () => {
  it('counts batches per month from this month, across the new year', () => {
    const months = monthsAhead(
      [
        batch({ expiry_date: '2026-12-24' }),
        batch({ expiry_date: '2026-12-31', date_precision: 'month' }),
        batch({ expiry_date: '2027-02-10' }),
        batch({ expiry_date: '2027-05-31' }),
        batch({ expiry_date: '2027-06-01' }), // the seventh month: not shown
        batch({ expiry_date: '2026-11-30' }), // already expired: not in this month
      ],
      today,
    );
    expect(months).toEqual([
      { month: '2026-12', count: 2 },
      { month: '2027-01', count: 0 },
      { month: '2027-02', count: 1 },
      { month: '2027-03', count: 0 },
      { month: '2027-04', count: 0 },
      { month: '2027-05', count: 1 },
    ]);
  });

  it('leaves out batches without a date and those with only a year', () => {
    expect(monthOf(batch({ date_type: 'none', expiry_date: null }))).toBeNull();
    expect(monthOf(batch({ expiry_date: '2026-12-31', date_precision: 'year' }))).toBeNull();
    expect(monthOf(batch({ expiry_date: '2027-01-15' }))).toBe('2027-01');
  });
});

describe('useFirst', () => {
  const product = (dates: (string | null)[]) => groupByProduct(dates.map((d) => batch({ expiry_date: d, name: 'Kikærter' })))[0]!;
  it('marks every batch with the oldest date', () => {
    const p = product(['2027-06-01', '2027-03-01', '2027-03-01', '2028-01-01']);
    expect(useFirst(p).map((b) => b.expiry_date)).toEqual(['2027-03-01', '2027-03-01']);
  });
  it('marks only the oldest when it is alone', () => {
    expect(useFirst(product(['2027-06-01', '2027-03-01'])).map((b) => b.expiry_date)).toEqual(['2027-03-01']);
  });
  it('marks none when every batch has the same date, or there is one', () => {
    expect(useFirst(product(['2027-03-01', '2027-03-01']))).toEqual([]);
    expect(useFirst(product(['2027-03-01']))).toEqual([]);
  });
});
