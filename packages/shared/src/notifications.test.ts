import { describe, expect, it } from 'vitest';
import { clockIn, dailyNotice, dueJobs, weeklyMessage } from './notifications.ts';
import { preparednessReport } from './preparedness.ts';
import type { Family, Item } from './schemas.ts';

const today = '2026-12-21';
const settings = { use_by_soon_days: 3, best_before_soon_days: 60, notify_time: '08:00', weekly_summary: true };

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

describe('dailyNotice', () => {
  const milk = batch({ name: 'Mælk', date_type: 'use_by', expiry_date: '2026-12-23' });
  const beans = batch({ name: 'Bønner', expiry_date: '2027-01-30' });
  const corn = batch({ name: 'Majs', expiry_date: '2027-02-01' });
  const old = batch({ name: 'Kiks', expiry_date: '2026-12-01' });
  const later = batch({ name: 'Pasta', expiry_date: '2028-01-01' });

  it('one line about everything that newly crossed a threshold', () => {
    const r = dailyNotice([milk, beans, corn, old, later], {}, today, settings);
    expect(r.message?.body).toBe('1 vare skal bruges inden for 3 dage · 1 vare har overskredet bedst før – tjek varen · 2 nærmer sig bedst før');
    expect(r.message?.title).toBe('Brug snart');
    expect(r.states).toEqual({ [milk.id]: 'soon', [beans.id]: 'soon', [corn.id]: 'soon', [old.id]: 'expired' });
  });

  it('nothing new, nothing sent; a batch that moves on from soon to expired is new again', () => {
    const first = dailyNotice([milk, beans], {}, today, settings);
    expect(dailyNotice([milk, beans], first.states, today, settings).message).toBeNull();
    const r = dailyNotice([milk, beans], first.states, '2026-12-23', settings);
    expect(r.message).toMatchObject({ title: 'Udløbet: Mælk', body: '1 vare over sidste anvendelsesdato' });
  });

  it('one new batch is named in the title', () => {
    expect(dailyNotice([beans], {}, today, settings).message?.title).toBe('Brug snart: Bønner');
    expect(dailyNotice([old], {}, today, settings).message?.title).toBe('Overskredet bedst før: Kiks');
  });

  it('leaves out batches being read, to check, or closed', () => {
    const r = dailyNotice(
      [batch({ expiry_date: '2026-12-22', needs_review: true }), batch({ expiry_date: '2026-12-22', capture_status: 'reading' }), batch({ expiry_date: '2026-12-22', status: 'consumed' })],
      {},
      today,
      settings,
    );
    expect(r).toEqual({ message: null, states: {} });
  });
});

describe('weeklyMessage', () => {
  const family: Family = { adults: 2, children: [], pets: false, meals: 'warm', diet: 'ingen', days: 3 };
  it('the stock, what runs out, and the preparedness when the family is set up', () => {
    const items = [batch({ quantity: 4, expiry_date: '2027-01-10' }), batch({ quantity: 2, category: 'vand', supply_group: 'vand', unit_size: '1,5 L' }), batch({ needs_review: true })];
    const m = weeklyMessage(items, preparednessReport(items, family, today), today, settings);
    expect(m.title).toBe('Ugens overblik');
    expect(m.body).toBe('7 varer på lager · 1 udløber inden for en måned · 1 skal tjekkes · beredskab 11 % (vand til 0,5 døgn)');
    expect(m.url).toBe('/#/beredskab');
    // a failed reading is in the house, and to be checked; one still being read isn't counted yet
    const unread = [batch({ needs_review: true, capture_status: 'failed' }), batch({ capture_status: 'reading' })];
    expect(weeklyMessage(unread, preparednessReport([], { ...family, adults: 0 }, today), today, settings).body).toBe('1 vare på lager · intet udløber den næste måned · 1 skal tjekkes');
    const past = [batch({ expiry_date: '2026-12-01' }), batch({ date_type: 'use_by', expiry_date: '2026-12-20' }), batch({ expiry_date: '2027-01-10' })];
    expect(weeklyMessage(past, preparednessReport(past, family, today), today, settings).body).toMatch(
      /^3 varer på lager · 1 over sidste anvendelsesdato · 1 over bedst før · 1 udløber inden for en måned/,
    );
    const none = weeklyMessage([], preparednessReport([], { ...family, adults: 0 }, today), today, settings);
    expect(none.body).toBe('0 varer på lager · intet udløber den næste måned');
  });
});

describe('when jobs are due', () => {
  it('reads the clock in the household time zone', () => {
    expect(clockIn('Asia/Tokyo', new Date('2026-12-20T15:30:00Z'))).toEqual({ date: '2026-12-21', time: '00:30', weekday: 1 });
    expect(clockIn('UTC', new Date('2026-12-20T09:05:00Z'))).toEqual({ date: '2026-12-20', time: '09:05', weekday: 0 });
  });

  it('daily at its time or later that day, once', () => {
    const mon = { date: '2026-12-21', weekday: 1 };
    expect(dueJobs({ ...mon, time: '07:59' }, {}, settings)).toEqual([]);
    expect(dueJobs({ ...mon, time: '08:00' }, { daily: '2026-12-20' }, settings)).toEqual(['daily']);
    expect(dueJobs({ ...mon, time: '13:00' }, {}, settings)).toEqual(['daily']);
    expect(dueJobs({ ...mon, time: '13:00' }, { daily: '2026-12-21' }, settings)).toEqual([]);
  });

  it('weekly on Sundays from 10, if turned on', () => {
    const sun = { date: '2026-12-27', weekday: 0 };
    expect(dueJobs({ ...sun, time: '09:59' }, { daily: '2026-12-27' }, settings)).toEqual([]);
    expect(dueJobs({ ...sun, time: '10:00' }, { daily: '2026-12-27' }, settings)).toEqual(['weekly']);
    expect(dueJobs({ ...sun, time: '11:00' }, { daily: '2026-12-27', weekly: '2026-12-27' }, settings)).toEqual([]);
    expect(dueJobs({ ...sun, time: '11:00' }, { daily: '2026-12-27' }, { ...settings, weekly_summary: false })).toEqual([]);
  });
});
