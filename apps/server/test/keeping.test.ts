import { createLlm, LlmError, type Llm } from 'keeperkit/llm';
import { DEFAULT_SETTINGS } from '@shelfkeeper/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../src/db/index.ts';
import { buildOverview, createItem, duplicateItem, getItem, listItems, updateItem } from '../src/items.ts';
import { KeepingAsker } from '../src/keeping.ts';

const today = '2026-12-21';
const HOUR = 3_600_000;
let db: Db;
beforeEach(() => {
  db = openDb(':memory:');
});

const answer = (over = {}) => ({ can_judge: true, good_days: 365, limit_days: 1000, why: 'Tørt.', look: 'Skimmel', smell: 'Muggen', taste: 'Harsk', ...over });

/** Answers from a list; what it was asked about is in `asked`. */
function asker(answers: (object | Error)[], given?: { llm: Llm | null }) {
  const asked: string[] = [];
  const llm: Llm = {
    ...createLlm({ backend: 'fake', answer: {} }),
    async ask(req) {
      asked.push(/^Vare: (.*)$/m.exec(req.prompt)![1]!);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { data: (next ?? null) as never, text: '', model: 'claude-sonnet-5-5', usage: null, costUsd: 0.002, tries: 1 };
    },
  };
  const using = given ?? { llm };
  return { asked, llm, using, k: new KeepingAsker({ db, get llm() { return using.llm; }, today: () => today }) };
}

const add = (name: string, expiry_date: string | null, over = {}) =>
  createItem(db, 1, { name, brand: null, category: 'tørvarer', quantity: 1, unit_size: null, date_type: expiry_date ? 'best_before' : 'none', expiry_date, date_precision: 'day', date_raw: null, barcode: null, supply_group: null, ...over }, DEFAULT_SETTINGS);
const section = (name: string) => buildOverview(listItems(db), today, DEFAULT_SETTINGS).sections.find((s) => s.products.some((p) => p.name === name))!;

describe('asking how a product keeps', () => {
  it('asks once per product past its best before, and about nothing else', async () => {
    const { k, asked } = asker([answer()]);
    const linser = add('Røde linser', '2026-02-20');
    add('røde linser', '2026-08-20');
    add('Pasta', '2027-05-01');
    add('Salt', null);
    add('Mælk', '2026-12-19', { date_type: 'use_by' });
    const flagged = add('Ris', '2026-01-01');
    db.$client.prepare('UPDATE items SET needs_review = 1 WHERE id = ?').run(flagged.id);
    await k.check();
    await k.check();
    expect(asked).toEqual(['Røde linser']);
    expect(getItem(db, linser.id).keeping).toEqual({ good_days: 365, limit_days: 1000, why: 'Tørt.', look: 'Skimmel', smell: 'Muggen', taste: 'Harsk' });
    expect(listItems(db).filter((i) => i.keeping).map((i) => i.name)).toEqual(['Røde linser', 'røde linser']);
  });

  it('puts what is probably still good in a section of its own', async () => {
    add('Røde linser', '2026-02-20');
    add('Nødder', '2025-12-01');
    expect(section('Røde linser')).toMatchObject({ key: 'expired', title: 'Udløbet' });
    await asker([answer({ good_days: 90, limit_days: 200 }), answer()]).k.check();
    expect(section('Røde linser')).toMatchObject({ key: 'still_good', title: 'Over datoen, nok gode endnu' });
    expect(section('Nødder')).toMatchObject({ key: 'expired', title: 'Udløbet – tjek' });
  });

  it('never softens a use-by date, also when the date type is corrected afterwards', async () => {
    const item = add('Skinke', '2026-12-10');
    await asker([answer()]).k.check();
    expect(section('Skinke').key).toBe('still_good');
    updateItem(db, 1, item.id, { date_type: 'use_by' });
    expect(getItem(db, item.id).keeping).toBeNull();
    expect(section('Skinke').key).toBe('expired');
  });

  it('asks again when the name is corrected, and a copy has the answer', async () => {
    const { k, asked } = asker([answer(), answer()]);
    const item = add('Linser', '2026-12-10');
    await k.check();
    expect(duplicateItem(db, 1, item.id).keeping).not.toBeNull();
    updateItem(db, 1, item.id, { name: 'Kikærter' });
    expect(getItem(db, item.id).keeping).toBeNull();
    await k.check();
    expect(asked).toEqual(['Linser', 'Kikærter']);
  });

  it('works without a key, and once there is one', async () => {
    const { k, asked, llm, using } = asker([answer()], { llm: null });
    const item = add('Linser', '2026-12-10');
    await k.check();
    expect([asked, getItem(db, item.id).keeping]).toEqual([[], null]);
    using.llm = llm;
    await k.check();
    expect(getItem(db, item.id).keeping).not.toBeNull();
  });

  it('waits an hour when Claude does not answer, but not with a new key', async () => {
    const { k, asked, using } = asker([new LlmError('failed', 'down'), answer(), answer()]);
    add('Linser', '2026-12-10');
    add('Ris', '2026-12-11');
    const now = Date.now();
    await k.check(now);
    await k.check(now + HOUR - 1);
    expect(asked).toEqual(['Linser']);
    using.llm = { ...using.llm! };
    await k.check(now + HOUR - 1);
    expect(asked).toEqual(['Linser', 'Linser', 'Ris']);
    expect(listItems(db).every((i) => i.keeping)).toBe(true);
  });

  it('goes on past a product it got no use of, and asks about that one a day later', async () => {
    const { k, asked } = asker([answer({ look: '' }), new LlmError('bad_answer', 'not JSON'), answer(), answer(), answer()]);
    for (const [i, name] of ['Linser', 'Ris', 'Mel'].entries()) add(name, `2026-12-1${i}`);
    const now = Date.now();
    await k.check(now);
    await k.check(now + HOUR);
    expect(asked).toEqual(['Linser', 'Ris', 'Mel']);
    await k.check(now + 24 * HOUR);
    expect(asked.slice(3)).toEqual(['Linser', 'Ris']);
  });

  it('remembers what cannot be judged, and leaves the text as it was', async () => {
    const { k, asked } = asker([{ can_judge: false }]);
    const item = add('Ukendt vare', '2026-12-10');
    await k.check();
    await k.check();
    expect(asked).toHaveLength(1);
    expect(getItem(db, item.id).keeping).toBeNull();
    expect(section('Ukendt vare')).toMatchObject({ key: 'expired', title: 'Udløbet' });
  });
});
