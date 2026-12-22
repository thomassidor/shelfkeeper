import { describe, expect, it } from 'vitest';
import { CAPTURE_SCHEMA, capturePrompt, failedRead, interpretExtraction, photoLayout, validBarcode } from './extraction.ts';

const today = '2026-12-21';
const answer = (over: Record<string, unknown> = {}) => ({
  name: 'Hakkede tomater',
  brand: 'Mutti',
  category: 'konserves',
  unit_size: '400 g',
  quantity_visible: 1,
  barcode: '8005110060106',
  supply_group: 'grøntsager',
  date_type: 'best_before',
  date_raw: 'BF 12.03.28',
  expiry_date: '2028-03-12',
  date_precision: 'day',
  confidence: { product: 0.95, date: 0.93 },
  notes: null,
  ...over,
});

describe('interpretExtraction', () => {
  it('a clean reading is saved without review', () => {
    const r = interpretExtraction(answer(), today);
    expect(r).toMatchObject({ name: 'Hakkede tomater', expiry_date: '2028-03-12', barcode: '8005110060106', needs_review: false, review_reason: null, ai_confidence: 0.93 });
  });

  it('month and year precision become the end of the period', () => {
    expect(interpretExtraction(answer({ expiry_date: '2028-12-01', date_precision: 'month', date_raw: '12.2028' }), today).expiry_date).toBe('2028-12-31');
    expect(interpretExtraction(answer({ expiry_date: '2029-01-01', date_precision: 'year', date_raw: '2029' }), today).expiry_date).toBe('2029-12-31');
  });

  it('a missing precision means day', () => {
    expect(interpretExtraction(answer({ date_precision: null }), today)).toMatchObject({ expiry_date: '2028-03-12', date_precision: 'day' });
  });

  it('low date confidence sends it to review, even with a plausible date', () => {
    const r = interpretExtraction(answer({ confidence: { product: 0.9, date: 0.6 } }), today);
    expect(r.needs_review).toBe(true);
    expect(r.review_reason).toBe('Datoen er usikkert aflæst');
    expect(r.expiry_date).toBe('2028-03-12');
  });

  it('an unreadable date', () => {
    const r = interpretExtraction(answer({ expiry_date: null, date_raw: null, confidence: { product: 0.9, date: 0.1 } }), today);
    expect(r).toMatchObject({ expiry_date: null, needs_review: true });
    expect(r.review_reason).toContain('Datoen kunne ikke læses');
  });

  it('a date that is not a real date', () => {
    const r = interpretExtraction(answer({ expiry_date: '2028-02-30' }), today);
    expect(r).toMatchObject({ expiry_date: null, needs_review: true });
    expect(r.review_reason).toBe('Datoen kunne ikke tolkes');
    expect(interpretExtraction(answer({ expiry_date: '12.03.28' }), today).review_reason).toBe('Datoen kunne ikke tolkes');
  });

  it('a two-digit year far in the past is probably misread', () => {
    const r = interpretExtraction(answer({ date_raw: 'BF 12.03.24', expiry_date: '2024-03-12' }), today);
    expect(r.needs_review).toBe(true);
    expect(r.review_reason).toContain('Årstallet er måske læst forkert');
    expect(r.review_reason).toContain('mere end 30 dage tilbage');
  });

  it('dates far ahead, and fridge food with a long date', () => {
    expect(interpretExtraction(answer({ expiry_date: '2040-01-01' }), today).review_reason).toBe('Datoen ligger mere end 10 år ude');
    expect(interpretExtraction(answer({ category: 'køl', expiry_date: '2027-06-01' }), today).review_reason).toContain('Usandsynlig dato');
  });

  it('no date on the package is fine', () => {
    const r = interpretExtraction(answer({ name: 'Salt', date_type: 'none', expiry_date: null, date_raw: null, date_precision: null }), today);
    expect(r).toMatchObject({ date_type: 'none', expiry_date: null, date_precision: null, needs_review: false });
  });

  it('a known product wins over the reading; only the date comes from the photo', () => {
    const known = { barcode: '5701234567890', name: 'Kikærter', brand: 'Coop', category: 'konserves' as const, unit_size: '400 g', supply_group: 'proteiner' as const };
    const r = interpretExtraction(answer({ name: 'Bønner', brand: null, category: 'andet', barcode: null, confidence: { product: 0.2, date: 0.95 } }), today, known);
    expect(r).toMatchObject({ name: 'Kikærter', brand: 'Coop', category: 'konserves', supply_group: 'proteiner', barcode: '5701234567890', needs_review: false });
  });

  it('takes the supply group from the reading; a wrong or missing one is no group, not a failed read', () => {
    expect(interpretExtraction(answer(), today)).toMatchObject({ supply_group: 'grøntsager', needs_review: false });
    expect(interpretExtraction(answer({ supply_group: 'konserves' }), today)).toMatchObject({ supply_group: null, needs_review: false, name: 'Hakkede tomater' });
    const { supply_group: _, ...old } = answer();
    expect(interpretExtraction(old, today)).toMatchObject({ supply_group: null, needs_review: false });
  });

  it('keeps only barcodes that look like EAN codes', () => {
    expect(interpretExtraction(answer({ barcode: '5701 2345 6789 9' }), today).barcode).toBe('5701234567899');
    expect(interpretExtraction(answer({ barcode: 'L2314' }), today).barcode).toBeNull();
  });

  it('drops a barcode whose check digit does not fit: a digit was misread', () => {
    expect(['8005110060106', '96385074', '036000291452', '8005110060107', '8005110060196', null].map(validBarcode)).toEqual(['8005110060106', '96385074', '036000291452', null, null, null]);
  });

  it('a known product keeps its own barcode, or none, whatever is read', () => {
    const known = { barcode: '5701234567899' as string | null, name: 'Kikærter', brand: null, category: 'konserves' as const, unit_size: null, supply_group: null };
    expect(interpretExtraction(answer(), today, known).barcode).toBe('5701234567899');
    expect(interpretExtraction(answer(), today, { ...known, barcode: null }).barcode).toBeNull();
  });

  it('clamps numbers instead of failing the read', () => {
    const r = interpretExtraction(answer({ quantity_visible: 0, confidence: { product: 1.2, date: 0.9 } }), today);
    expect(r.quantity).toBe(1);
    expect(r.ai_confidence).toBe(0.9);
    expect(interpretExtraction(answer({ quantity_visible: 4 }), today).quantity).toBe(4);
  });

  it('an answer that does not fit the schema is a failed read, saved for review', () => {
    expect(interpretExtraction({ name: 'x' }, today)).toEqual(failedRead('Aflæsningen gav et ugyldigt svar'));
    expect(interpretExtraction(null, today).needs_review).toBe(true);
    expect(interpretExtraction(answer({ category: 'grøntsager' }), today).review_reason).toBe('Aflæsningen gav et ugyldigt svar');
  });
});

describe('the photo layout in the prompt', () => {
  it('names each photo in the order taken', () => {
    expect(photoLayout(['front', 'barcode', 'date'])).toBe('Billede 1 viser varen, billede 2 viser stregkoden, billede 3 viser datoen.');
  });
  it('says where to look for what has no photo of its own', () => {
    expect(photoLayout(['front'])).toBe('Billedet viser varen. Stregkoden og datoen står måske på samme billede.');
    expect(photoLayout(['front', 'barcode'])).toBe('Billede 1 viser varen, billede 2 viser stregkoden. Datoen står måske på et af billederne.');
    // "Tilføj én mere": only the date
    expect(photoLayout(['date'])).toBe('Billedet viser datoen. Stregkoden står måske på samme billede.');
  });
});

describe('the model schema and prompt', () => {
  it('has no keywords structured output refuses, and closed objects', () => {
    const text = JSON.stringify(CAPTURE_SCHEMA);
    expect(text).not.toMatch(/minimum|maximum|minLength|\$schema/);
    expect(CAPTURE_SCHEMA.additionalProperties).toBe(false);
    expect((CAPTURE_SCHEMA.required as string[]).length).toBe(13);
  });
  it('names the known product and the photo layout', () => {
    const p = capturePrompt({ today, photos: ['front', 'date'], known: { barcode: '1', name: 'Kikærter', brand: null, category: 'konserves', unit_size: null, supply_group: null } });
    expect(p.prompt).toContain('Billede 1 viser varen, billede 2 viser datoen. Stregkoden står måske på et af billederne.');
    expect(p.prompt).toContain('Kendt produkt (fra stregkoden): Kikærter');
    expect(p.system).toContain('Sidste anvendelsesdato');
    expect(p.system).toContain('produktionsdato');
  });
});
