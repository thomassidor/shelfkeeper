import { describe, expect, it } from 'vitest';
import { interpretKeeping, KEEPING_SCHEMA, keepingKey, keepingPrompt } from './keeping-prompt.ts';
import { keepingLevel, keepingText, passedNote, roughly, spokenFor, stillGood } from './keeping.ts';
import type { Keeping } from './schemas.ts';
import { batch } from './test-batch.ts';

const today = '2026-12-21';
const keeping: Keeping = { good_days: 30, limit_days: 90, why: 'Tørt.', look: 'Skimmel', smell: 'Harsk', taste: null };
const over = (expiry_date: string, more = {}) => batch({ expiry_date, keeping, ...more });

describe('keepingLevel', () => {
  it('changes with time from one answer', () => {
    expect(keepingLevel(over('2026-12-22'), today)).toBeNull();
    expect(keepingLevel(over('2026-12-21'), today)).toBe('good');
    expect(keepingLevel(over('2026-11-21'), today)).toBe('good');
    expect(keepingLevel(over('2026-11-20'), today)).toBe('check');
    expect(keepingLevel(over('2026-09-22'), today)).toBe('check');
    expect(keepingLevel(over('2026-09-21'), today)).toBe('past');
  });

  it('never judges a use-by date, a date to check, or what it knows nothing about', () => {
    expect(keepingLevel(over('2026-12-20', { date_type: 'use_by' }), today)).toBeNull();
    expect(keepingLevel(over('2026-12-20', { needs_review: true }), today)).toBeNull();
    expect(keepingLevel(over('2026-12-20', { keeping: null }), today)).toBeNull();
    expect(keepingLevel(over('2026-12-20', { date_type: 'none' }), today)).toBeNull();
  });
});

describe('what a row says', () => {
  it('has the verdict, or the fixed text without one', () => {
    expect(passedNote(over('2026-12-20'), today)).toEqual({ text: 'Sandsynligvis stadig god', tone: 'ok' });
    expect(passedNote(over('2026-11-01'), today)).toEqual({ text: 'Tjek den godt først', tone: 'warn' });
    expect(passedNote(over('2026-01-01'), today)).toEqual({ text: 'Nok over sit bedste – tjek den grundigt', tone: 'warn' });
    expect(passedNote(over('2026-12-20', { keeping: null }), today)).toEqual({ text: 'Overskredet bedst før – tjek varen', tone: 'warn' });
    expect(passedNote(over('2027-01-20'), today)).toBeNull();
  });

  it('says throw it out for a use-by date, also with an answer stored and beside an older good batch', () => {
    const useBy = over('2026-12-19', { date_type: 'use_by' });
    expect(passedNote(useBy, today)).toEqual({ text: 'Sidste anvendelsesdato er overskredet – skal kasseres', tone: 'bad' });
    const good = over('2026-12-10');
    expect(spokenFor({ batches: [good, useBy] }, today)).toBe(useBy);
    expect(stillGood([good, useBy], today)).toBe(false);
  });

  it('is still good only when every batch past its date is', () => {
    expect(stillGood([over('2026-12-10'), over('2027-05-01', { keeping: null })], today)).toBe(true);
    expect(stillGood([over('2026-10-10'), over('2026-12-10')], today)).toBe(false);
    expect(stillGood([over('2026-12-10'), over('2026-12-15', { keeping: null })], today)).toBe(false);
    expect(stillGood([over('2027-05-01')], today)).toBe(false);
  });

  it('gives lengths of time in rough words', () => {
    expect([1, 5, 21, 90, 183, 335, 365, 548, 730, 913, 3650].map(roughly)).toEqual(['en dag', '5 dage', '3 uger', '3 måneder', '6 måneder', '11 måneder', 'et år', 'halvandet år', '2 år', '2½ år', '10 år']);
  });

  it('explains without promising, and never says throw out for the date alone', () => {
    expect(keepingText('good', keeping)).toContain('omkring 4 uger efter datoen, hvis den er uåbnet');
    expect(keepingText('good', { good_days: 0, limit_days: 5 })).toBe('Datoen er i dag.');
    expect(keepingText('check', { good_days: 0, limit_days: 5 })).toContain('bedst inden datoen');
    expect(keepingText('past', keeping)).toContain('kan den stadig spises');
    expect(keepingText('past', { good_days: 0, limit_days: 0 })).toContain('for gammel, når datoen er passeret.');
  });
});

describe('asking', () => {
  it('asks once for one product, and anew when it is corrected or frozen', () => {
    const p = { name: 'Røde  Linser ', category: 'tørvarer', location: 'kælder' } as const;
    expect(keepingKey(p)).toBe('røde linser|tørvarer');
    expect(keepingKey({ ...p, name: 'røde linser', location: 'forrådskammer' })).toBe(keepingKey(p));
    expect(keepingKey({ ...p, category: 'konserves' })).not.toBe(keepingKey(p));
    expect(keepingKey({ ...p, location: 'fryser' })).not.toBe(keepingKey(p));
  });

  it('sends the product and nothing about the household', () => {
    const { prompt } = keepingPrompt(batch({ name: 'Kikærter', brand: 'Coop', category: 'tørvarer', unit_size: null, created_by: 7 }));
    expect(prompt).toBe('Vare: Kikærter\nMærke: Coop\nKategori: Tørvarer');
    expect(KEEPING_SCHEMA).toMatchObject({ type: 'object', additionalProperties: false });
    expect(JSON.stringify(KEEPING_SCHEMA)).not.toMatch(/minLength|\$schema/);
  });
});

describe('interpretKeeping', () => {
  const answer = { can_judge: true, good_days: 180.4, limit_days: 400, why: ' Tørt. ', look: 'Skimmel', smell: '', taste: null };
  it('cleans the answer', () => {
    expect(interpretKeeping(answer)).toEqual({ good_days: 180, limit_days: 400, why: 'Tørt.', look: 'Skimmel', smell: null, taste: null });
    expect(interpretKeeping({ ...answer, good_days: 500 })).toMatchObject({ good_days: 500, limit_days: 500 });
    expect(interpretKeeping({ ...answer, good_days: -5, limit_days: 99999 })).toMatchObject({ good_days: 0, limit_days: 3650 });
  });
  it('tells what cannot be judged from what is unusable', () => {
    expect(interpretKeeping({ can_judge: false })).toBe('unknown');
    expect(interpretKeeping({ ...answer, look: ' ' })).toBeNull();
    expect(interpretKeeping({ ...answer, good_days: 'mange' })).toBeNull();
    expect(interpretKeeping(null)).toBeNull();
  });
});
