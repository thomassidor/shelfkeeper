// Food past its best before: how long it usually keeps after the date (asked once per product, see
// keeping-prompt.ts) against how long it has been, which gives a verdict that changes with time
// without asking again. Only for best_before: a use-by date always means throw it out.
import { daysBetween, expiredNote } from './dates.ts';
import type { Item, Keeping, Product } from './schemas.ts';

/** good: usually still as good as new; check: may be fine, look first; past: most would find it too old. */
export type KeepingLevel = 'good' | 'check' | 'past';

export const KEEPING_LABELS: Record<KeepingLevel, string> = {
  good: 'Sandsynligvis stadig god',
  check: 'Tjek den godt først',
  past: 'Nok over sit bedste – tjek den grundigt',
};

type Dated = Pick<Item, 'date_type' | 'expiry_date' | 'needs_review' | 'keeping'>;

/** The verdict on a batch, or null: not past its date, no judgement, a date to check, or not a best before. */
export function keepingLevel(item: Dated, today: string): KeepingLevel | null {
  if (item.date_type !== 'best_before' || !item.expiry_date || item.needs_review || !item.keeping) return null;
  const over = daysBetween(item.expiry_date, today);
  if (over < 0) return null;
  if (over <= item.keeping.good_days) return 'good';
  return over <= item.keeping.limit_days ? 'check' : 'past';
}

const passed = (item: Dated, today: string) => item.date_type !== 'none' && !!item.expiry_date && item.expiry_date <= today;

/** What to say about one batch past its date: the verdict, or the fixed text without one; null before the date. */
export function passedNote(item: Dated, today: string): { text: string; tone: 'ok' | 'warn' | 'bad' } | null {
  if (!passed(item, today)) return null;
  const level = keepingLevel(item, today);
  if (level) return { text: KEEPING_LABELS[level], tone: level === 'good' ? 'ok' : 'warn' };
  return { text: expiredNote(item.date_type), tone: item.date_type === 'use_by' ? 'bad' : 'warn' };
}

/** The batch a product's row speaks about: one past its use-by date, else the oldest. */
export const spokenFor = (product: Pick<Product, 'batches'>, today: string): Item =>
  product.batches.find((b) => b.date_type === 'use_by' && passed(b, today)) ?? product.batches[0]!;

/** Whether every batch past its date is probably still good, so the product needs no attention. */
export function stillGood(batches: Item[], today: string): boolean {
  const over = batches.filter((b) => passed(b, today));
  return over.length > 0 && over.every((b) => keepingLevel(b, today) === 'good');
}

/** A length of time in rough words: "5 dage", "3 uger", "6 måneder", "halvandet år", "2½ år". */
export function roughly(days: number): string {
  if (days < 14) return days === 1 ? 'en dag' : `${days} dage`;
  if (days < 60) return `${Math.round(days / 7)} uger`;
  const months = Math.round(days / 30.44);
  if (months < 12) return `${months} måneder`;
  const halves = Math.round(months / 6);
  if (halves === 2) return 'et år';
  if (halves === 3) return 'halvandet år';
  return `${Math.floor(halves / 2)}${halves % 2 ? '½' : ''} år`;
}

/** The verdict in a sentence or two, for the product page. */
export function keepingText(level: KeepingLevel, k: Pick<Keeping, 'good_days' | 'limit_days'>): string {
  if (level === 'good' && !k.good_days) return 'Datoen er i dag.';
  if (level === 'good') return `Holder typisk omkring ${roughly(k.good_days)} efter datoen, hvis den er uåbnet og opbevaret, som der står på pakken.`;
  if (level === 'check') {
    const until = k.good_days ? `Er typisk god i omkring ${roughly(k.good_days)} efter datoen.` : 'Er typisk bedst inden datoen.';
    return `${until} Den kan sagtens være fin endnu, men tjek den.`;
  }
  const after = k.limit_days ? ` efter omkring ${roughly(k.limit_days)}` : ', når datoen er passeret';
  return `De fleste vil synes, den er for gammel${after}. Ser, dufter og smager den fint, kan den stadig spises.`;
}
