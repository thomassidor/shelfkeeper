import { describe, expect, it } from 'vitest';
import {
  addMonths,
  compareByExpiry,
  daysBetween,
  expiryState,
  normalizeExpiry,
  overviewSection,
  parseTypedDate,
  reviewReasons,
  todayIn,
  typedDate,
} from './dates.ts';
import { DEFAULT_SETTINGS } from './schemas.ts';

const today = '2026-12-21';
const s = DEFAULT_SETTINGS;

describe('normalizeExpiry', () => {
  it('month precision is the last day of the month', () => {
    expect(normalizeExpiry('2028-12-01', 'month')).toBe('2028-12-31');
    expect(normalizeExpiry('2028-02-01', 'month')).toBe('2028-02-29');
    expect(normalizeExpiry('2027-02-01', 'month')).toBe('2027-02-28');
    expect(normalizeExpiry('2027-04-15', 'month')).toBe('2027-04-30');
  });
  it('year precision is 31 December', () => {
    expect(normalizeExpiry('2029-01-01', 'year')).toBe('2029-12-31');
  });
  it('day precision is kept', () => {
    expect(normalizeExpiry('2027-03-12', 'day')).toBe('2027-03-12');
    expect(normalizeExpiry('2027-03-12', null)).toBe('2027-03-12');
  });
});

describe('parseTypedDate', () => {
  const day = (expiry_date: string) => ({ expiry_date, date_precision: 'day' });
  const month = (expiry_date: string) => ({ expiry_date, date_precision: 'month' });
  it('a whole date, however it is separated', () => {
    for (const text of ['17.05.2027', '17-05-2027', '17,05,2027', '17/5-27', ' 17 05 27 ', '170527', '17052027', '17. maj 2027', '17 MAJ 27', '2027-05-17']) {
      expect(parseTypedDate(text), text).toEqual(day('2027-05-17'));
    }
  });
  it('without a day: the end of the month', () => {
    for (const text of ['05.2027', '5/27', '0527', '052027', 'maj 2027', '2027-05']) expect(parseTypedDate(text), text).toEqual(month('2027-05-31'));
    expect(parseTypedDate('februar 2028')).toEqual(month('2028-02-29'));
  });
  it('only a year: 31 December', () => {
    expect(parseTypedDate('2027')).toEqual({ expiry_date: '2027-12-31', date_precision: 'year' });
  });
  it('digits only: the 20th is a day, a year starting with 20 is not a month', () => {
    expect(parseTypedDate('201127')).toEqual(day('2027-11-20'));
    expect(parseTypedDate('122027')).toEqual(month('2027-12-31'));
  });
  it('not a date, or not yet', () => {
    for (const text of ['', '17', '17.05', '17.05.', '17.05.202', '05.06', '31.04.2027', '29.02.2027', '12.13.2027', '00.05.2027', '17.05.1927', 'i morgen', '1.2.3.2027', 'ma 2027']) {
      expect(parseTypedDate(text), text).toBeNull();
    }
    expect(parseTypedDate('29.02.2028')).toEqual(day('2028-02-29'));
  });
  it('reads back what typedDate writes', () => {
    for (const [iso, precision] of [['2027-05-07', 'day'], ['2027-05-31', 'month'], ['2027-12-31', 'year']] as const) {
      expect(parseTypedDate(typedDate(iso, precision))).toEqual({ expiry_date: iso, date_precision: precision });
    }
    expect(typedDate('2027-05-07', null)).toBe('07.05.2027');
    expect(typedDate(null, null)).toBe('');
  });
});

describe('daysBetween and addMonths', () => {
  it('counts across a DST change and a leap day', () => {
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2026-12-21', '2026-12-18')).toBe(-3);
  });
  it('clamps to the end of a shorter month', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-12-21', 120)).toBe('2036-12-21');
  });
});

describe('todayIn', () => {
  it('uses the given time zone', () => {
    const late = new Date('2026-12-21T23:30:00Z');
    expect(todayIn('UTC', late)).toBe('2026-12-21');
    expect(todayIn('Asia/Tokyo', late)).toBe('2026-12-22');
  });
});

describe('reviewReasons', () => {
  const base = { category: 'konserves' as const, date_type: 'best_before' as const, expiry_date: '2028-01-31' };
  it('a sound reading needs no review', () => {
    expect(reviewReasons({ ...base, confidence: { product: 0.9, date: 0.95 } }, today)).toEqual([]);
    expect(reviewReasons(base, today)).toEqual([]);
  });
  it('low confidence', () => {
    expect(reviewReasons({ ...base, confidence: { product: 0.9, date: 0.79 } }, today)).toEqual(['Datoen er usikkert aflæst']);
    expect(reviewReasons({ ...base, confidence: { product: 0.59, date: 0.9 } }, today)).toEqual(['Varen er usikkert genkendt']);
    expect(reviewReasons({ ...base, confidence: { product: 0.6, date: 0.8 } }, today)).toEqual([]);
  });
  it('a missing date when the package should have one', () => {
    expect(reviewReasons({ ...base, expiry_date: null }, today)).toEqual(['Datoen kunne ikke læses']);
    expect(reviewReasons({ ...base, date_type: 'none', expiry_date: null }, today)).toEqual([]);
  });
  it('more than 30 days in the past', () => {
    expect(reviewReasons({ ...base, expiry_date: '2026-11-20' }, today)).toEqual(['Datoen ligger mere end 30 dage tilbage']);
    expect(reviewReasons({ ...base, expiry_date: '2026-11-21' }, today)).toEqual([]);
  });
  it('more than 10 years ahead', () => {
    expect(reviewReasons({ ...base, expiry_date: '2036-12-22' }, today)).toEqual(['Datoen ligger mere end 10 år ude']);
    expect(reviewReasons({ ...base, expiry_date: '2036-12-21' }, today)).toEqual([]);
  });
  it('unrealistic for the category', () => {
    expect(reviewReasons({ ...base, category: 'køl', expiry_date: '2027-02-20' }, today)).toEqual([
      'Usandsynlig dato for kategorien (over 60 dage)',
    ]);
    expect(reviewReasons({ ...base, category: 'køl', expiry_date: '2027-02-19' }, today)).toEqual([]);
  });
});

describe('expiryState and overviewSection', () => {
  const item = (date_type: 'use_by' | 'best_before' | 'none', expiry_date: string | null, needs_review = false) => ({
    date_type,
    expiry_date,
    needs_review,
  });
  it('expired on the day itself', () => {
    expect(expiryState(item('use_by', today), today, s)).toBe('expired');
    expect(expiryState(item('best_before', '2026-12-01'), today, s)).toBe('expired');
  });
  it('use_by is soon 3 days before, best_before 60', () => {
    expect(expiryState(item('use_by', '2026-12-24'), today, s)).toBe('soon');
    expect(expiryState(item('use_by', '2026-12-25'), today, s)).toBe('six_months');
    expect(expiryState(item('best_before', '2027-02-19'), today, s)).toBe('soon');
    expect(expiryState(item('best_before', '2027-02-20'), today, s)).toBe('six_months');
  });
  it('six months, then later, and no date', () => {
    expect(expiryState(item('best_before', '2027-06-21'), today, s)).toBe('six_months');
    expect(expiryState(item('best_before', '2027-06-22'), today, s)).toBe('later');
    expect(expiryState(item('none', null), today, s)).toBe('none');
  });
  it('follows the thresholds in settings', () => {
    expect(expiryState(item('use_by', '2026-12-28'), today, { ...s, use_by_soon_days: 7 })).toBe('soon');
  });
  it('needs_review comes first, otherwise by state', () => {
    expect(overviewSection(item('use_by', today, true), today, s)).toBe('review');
    expect(overviewSection(item('use_by', today), today, s)).toBe('expired');
    expect(overviewSection(item('use_by', '2026-12-23'), today, s)).toBe('soon');
    expect(overviewSection(item('best_before', '2027-05-01'), today, s)).toBe('six_months');
    expect(overviewSection(item('best_before', '2029-01-01'), today, s)).toBe('rest');
    expect(overviewSection(item('none', null), today, s)).toBe('rest');
  });
});

describe('compareByExpiry', () => {
  it('soonest first, no date last, then by name', () => {
    const list = [
      { name: 'b', expiry_date: null },
      { name: 'ø', expiry_date: '2027-01-01' },
      { name: 'a', expiry_date: '2027-01-01' },
      { name: 'c', expiry_date: '2026-12-30' },
    ];
    expect(list.sort(compareByExpiry).map((i) => i.name)).toEqual(['c', 'a', 'ø', 'b']);
  });
});
