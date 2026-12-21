import { describe, expect, it } from 'vitest';
import {
  ageInMonths,
  ageLabel,
  checklist,
  formatAmount,
  guessSupplyGroup,
  parseAmount,
  preparednessReport,
  supplyGroupOf,
  targets,
} from './preparedness.ts';
import type { Family, Item } from './schemas.ts';

const today = '2026-12-21';
const family = (over: Partial<Family> = {}): Family => ({ adults: 2, children: [], pets: false, meals: 'warm', diet: 'ingen', days: 3, ...over });

let n = 0;
function batch(over: Partial<Item>): Item {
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
    ...over,
  };
}
const group = (r: ReturnType<typeof preparednessReport>, g: string) => r.groups.find((x) => x.group === g)!;

describe('targets', () => {
  it('per person for 3 days: 9 L of water and the calculator grams, children as whole persons', () => {
    const t = targets(family({ adults: 2, children: [{ name: 'A', born: '2020-05' }] }));
    expect(t.persons).toBe(3);
    expect(t.water).toBe(27);
    expect(t.food).toEqual({ korn: 1500, brød: 1500, tørvarer: 1500, proteiner: 1800, grøntsager: 4500, snacks: 300 });
  });

  it('cold meals: more grain and bread, no pasta; vegan cold keeps couscous and the like', () => {
    expect(targets(family({ adults: 1, meals: 'cold' })).food).toMatchObject({ korn: 750, brød: 750, tørvarer: 0 });
    expect(targets(family({ adults: 1, meals: 'cold', diet: 'vegansk' })).food).toMatchObject({ korn: 800, brød: 800, tørvarer: 1600 });
  });

  it('scales with the days', () => {
    const t = targets(family({ adults: 1, days: 7 }));
    expect(t.water).toBe(21);
    expect(t.food.grøntsager).toBe(3500);
  });
});

describe('ages', () => {
  it('counts whole months from the birth month', () => {
    expect(ageInMonths('2026-12', today)).toBe(0);
    expect(ageInMonths('2025-12', today)).toBe(12);
    expect(ageInMonths('2024-01', today)).toBe(35);
    expect(ageInMonths('2027-03', today)).toBe(0);
    expect(ageLabel('2026-08', today)).toBe('4 mdr.');
    expect(ageLabel('2019-11', today)).toBe('7 år');
  });
});

describe('parseAmount', () => {
  it.each([
    ['400 g', 400, 'g'],
    ['400g', 400, 'g'],
    ['1 kg', 1000, 'g'],
    ['1,5 L', 1500, 'ml'],
    ['1.5l', 1500, 'ml'],
    ['33 cl', 330, 'ml'],
    ['5 dl', 500, 'ml'],
    ['500 ml', 500, 'ml'],
    ['6 x 1,5 L', 9000, 'ml'],
    ['2x125g', 250, 'g'],
    ['Netto 240 g (drænet 150 g)', 240, 'g'],
  ])('%s', (size, value, unit) => {
    expect(parseAmount(size)).toEqual({ value, unit });
  });

  it('no amount', () => {
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('4 stk')).toBeNull();
    expect(parseAmount('0 g')).toBeNull();
  });
});

describe('supply groups', () => {
  it('guesses only where the category is certain', () => {
    expect(guessSupplyGroup('vand')).toBe('vand');
    expect(guessSupplyGroup('pasta_ris_korn')).toBe('tørvarer');
    expect(guessSupplyGroup('frost')).toBe('ingen');
    expect(guessSupplyGroup('konserves')).toBeNull();
  });
  it('a chosen group wins over the guess', () => {
    expect(supplyGroupOf({ supply_group: 'korn', category: 'pasta_ris_korn' })).toBe('korn');
    expect(supplyGroupOf({ supply_group: null, category: 'vand' })).toBe('vand');
  });
});

describe('preparednessReport', () => {
  it('adds up the stock against the targets', () => {
    const items = [
      batch({ category: 'vand', supply_group: null, unit_size: '1,5 L', quantity: 6 }),
      batch({ supply_group: 'grøntsager', unit_size: '400 g', quantity: 5 }),
      batch({ supply_group: 'korn', unit_size: '1 kg', quantity: 1 }),
    ];
    const r = preparednessReport(items, family(), today);
    expect(r.configured).toBe(true);
    expect(group(r, 'vand')).toMatchObject({ target: 18, have: 9, coverage: 0.5 });
    expect(r.waterDays).toBe(1.5);
    expect(group(r, 'grøntsager')).toMatchObject({ target: 3000, have: 2000 });
    expect(group(r, 'korn')).toMatchObject({ target: 1000, have: 1000, coverage: 1 });
    expect(group(r, 'snacks')).toMatchObject({ have: 0, coverage: 0 });
    // vand 0.5, korn 1, grøntsager 2/3, the other four 0: over 7 groups
    expect(r.coverage).toBeCloseTo((0.5 + 1 + 2 / 3) / 7);
  });

  it('more than the target counts only up to it in the coverage', () => {
    const r = preparednessReport([batch({ supply_group: 'snacks', unit_size: '1 kg', quantity: 3 })], family({ adults: 1 }), today);
    expect(group(r, 'snacks')).toMatchObject({ have: 3000, coverage: 1 });
    expect(r.coverage).toBeCloseTo(1 / 7);
  });

  it('the fridge and the freezer, an expired use-by date and batches being read do not count', () => {
    const items = [
      batch({ location: 'køleskab' }),
      batch({ location: 'forrådskammer', category: 'frost' }),
      batch({ date_type: 'use_by', expiry_date: '2026-12-20' }),
      batch({ capture_status: 'reading' }),
      batch({ date_type: 'best_before', expiry_date: '2026-11-01' }),
    ];
    const r = preparednessReport(items, family(), today);
    expect(r.coldCount).toBe(2);
    expect(group(r, 'grøntsager').have).toBe(400);
  });

  it('a past best-before date still counts, and is among what runs out soon', () => {
    const r = preparednessReport([batch({ expiry_date: '2026-11-01' }), batch({ expiry_date: '2027-03-21' }), batch({ expiry_date: '2027-03-22' })], family(), today);
    expect(group(r, 'grøntsager')).toMatchObject({ have: 1200, expiringSoon: 800 });
    expect(r.expiringBatches).toBe(2);
  });

  it('products without a size or without a group are listed, not guessed', () => {
    const r = preparednessReport(
      [batch({ name: 'Bønner', supply_group: 'proteiner', unit_size: null, quantity: 3 }), batch({ name: 'Ukendt', supply_group: null, category: 'andet' })],
      family(),
      today,
    );
    expect(group(r, 'proteiner')).toMatchObject({ have: 0 });
    expect(group(r, 'proteiner').withoutSize.map((p) => p.name)).toEqual(['Bønner']);
    expect(r.unsorted.map((p) => p.name)).toEqual(['Ukendt']);
  });

  it('a family without persons is not configured', () => {
    const r = preparednessReport([], family({ adults: 0 }), today);
    expect(r.configured).toBe(false);
    expect(r.coverage).toBe(0);
    expect(r.waterDays).toBe(0);
  });
});

describe('checklist', () => {
  const ids = (f: Family) => checklist(f, today).flatMap((s) => s.items.map((i) => i.id));

  it('the basics for every household', () => {
    const all = ids(family());
    expect(all).toEqual(expect.arrayContaining(['medicine-adults', 'first-aid-kit', 'iodine-tablets', 'fm-radio', 'flashlight', 'powerbank', 'cash', 'camping-kitchen']));
    expect(all).not.toContain('diapers');
    expect(all).not.toContain('medicine-children');
  });

  it('by the children’s ages: nappies under 3, infant food under 1, medicine for any child', () => {
    expect(ids(family({ children: [{ name: '', born: '2019-01' }] }))).toEqual(expect.arrayContaining(['medicine-children']));
    expect(ids(family({ children: [{ name: '', born: '2019-01' }] }))).not.toContain('diapers');
    expect(ids(family({ children: [{ name: '', born: '2024-02' }] }))).toContain('diapers');
    expect(ids(family({ children: [{ name: '', born: '2024-02' }] }))).not.toContain('infant-food');
    expect(ids(family({ children: [{ name: '', born: '2026-03' }] }))).toEqual(expect.arrayContaining(['diapers', 'infant-food']));
  });

  it('cold meals need no stove; pets need their own; cash is 250 kr. a person', () => {
    expect(ids(family({ meals: 'cold' }))).not.toContain('camping-kitchen');
    expect(ids(family({ pets: true }))).toContain('pet-food');
    const cash = checklist(family({ adults: 2, children: [{ name: '', born: '2020-01' }] }), today)
      .flatMap((s) => s.items)
      .find((i) => i.id === 'cash')!;
    expect(cash.label).toContain('750 kr.');
  });
});

describe('formatAmount', () => {
  it('grams, kilos and litres in Danish', () => {
    expect(formatAmount(500, 'korn')).toBe('500 g');
    expect(formatAmount(1500, 'grøntsager')).toBe('1,5 kg');
    expect(formatAmount(4.5, 'vand')).toBe('4,5 L');
    expect(formatAmount(18, 'vand')).toBe('18 L');
  });
});
