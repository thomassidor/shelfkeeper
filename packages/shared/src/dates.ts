// Date logic: normalising what was read off a package, deciding when a batch needs a human look,
// and which overview section it belongs in. Every date is a plain yyyy-mm-dd string (no time, no
// zone); "today" is passed in, so the caller decides the time zone.
import type { Category, DatePrecision, DateType, Item, OverviewSectionKey, Settings } from './schemas.ts';

const DAY_MS = 86_400_000;

function toUtc(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Today's date (yyyy-mm-dd) in a time zone; default the process's (TZ). */
export function todayIn(timeZone?: string, now: Date = new Date()): string {
  return now.toLocaleDateString('sv-SE', timeZone ? { timeZone } : undefined);
}

/** Whole days from `from` to `to`: positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

export function addDays(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * DAY_MS);
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = lastDayOfMonth(target.getUTCFullYear(), target.getUTCMonth() + 1);
  return fromUtc(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)));
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * A date read with month or year precision means the end of that month or year: "12.2028" is
 * 2028-12-31. A day-precise date is kept as it is.
 */
export function normalizeExpiry(iso: string, precision: DatePrecision | null): string {
  const [y, m] = iso.split('-').map(Number) as [number, number, number];
  if (precision === 'year') return `${y}-12-31`;
  if (precision === 'month') return `${y}-${String(m).padStart(2, '0')}-${String(lastDayOfMonth(y, m)).padStart(2, '0')}`;
  return iso;
}

/**
 * A two-digit year is in this century: 27 is 2027. `suspicious` when the date that gives lies more
 * than a year in the past (probably misread, or a production date).
 */
export function expandTwoDigitYear(yy: number, monthDay: string, today: string): { iso: string; suspicious: boolean } {
  const iso = `${2000 + yy}-${monthDay}`;
  return { iso, suspicious: daysBetween(iso, today) > 365 };
}

/** The longest believable shelf life from today, by category. Others have no limit but 10 years. */
export const MAX_DAYS_AHEAD: Partial<Record<Category, number>> = { køl: 60 };

export interface ReviewInput {
  category: Category;
  date_type: DateType;
  expiry_date: string | null;
  /** The model's confidence; absent for a batch entered by hand. */
  confidence?: { product: number; date: number } | null;
}

/** Why a batch should be checked by a person, in Danish; empty when it looks right. */
export function reviewReasons(input: ReviewInput, today: string): string[] {
  const reasons: string[] = [];
  const c = input.confidence;
  if (c && c.date < 0.8 && input.date_type !== 'none') reasons.push('Datoen er usikkert aflæst');
  if (c && c.product < 0.6) reasons.push('Varen er usikkert genkendt');
  if (input.date_type !== 'none' && !input.expiry_date) {
    reasons.push('Datoen kunne ikke læses');
    return reasons;
  }
  if (input.expiry_date) {
    const ahead = daysBetween(today, input.expiry_date);
    if (ahead < -30) reasons.push('Datoen ligger mere end 30 dage tilbage');
    if (input.expiry_date > addMonths(today, 120)) reasons.push('Datoen ligger mere end 10 år ude');
    const max = MAX_DAYS_AHEAD[input.category];
    if (max !== undefined && ahead > max) reasons.push(`Usandsynlig dato for kategorien (over ${max} dage)`);
  }
  return reasons;
}

export type ExpiryState = 'expired' | 'soon' | 'six_months' | 'later' | 'none';

/**
 * Where a date stands: expired on the day itself, soon within the threshold for its date type,
 * then within six months, then later. No date: none.
 */
export function expiryState(
  item: Pick<Item, 'date_type' | 'expiry_date'>,
  today: string,
  settings: Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>,
): ExpiryState {
  if (item.date_type === 'none' || !item.expiry_date) return 'none';
  const left = daysBetween(today, item.expiry_date);
  if (left <= 0) return 'expired';
  const soon = item.date_type === 'use_by' ? settings.use_by_soon_days : settings.best_before_soon_days;
  if (left <= soon) return 'soon';
  if (item.expiry_date <= addMonths(today, 6)) return 'six_months';
  return 'later';
}

export function overviewSection(
  item: Pick<Item, 'date_type' | 'expiry_date' | 'needs_review'> & { capture_status?: Item['capture_status'] },
  today: string,
  settings: Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>,
): OverviewSectionKey {
  // Being read, or needing a person: both at the top.
  if (item.needs_review || item.capture_status === 'reading') return 'review';
  const state = expiryState(item, today, settings);
  if (state === 'expired') return 'expired';
  if (state === 'soon') return 'soon';
  if (state === 'six_months') return 'six_months';
  return 'rest';
}

export const SECTION_TITLES: Record<OverviewSectionKey, string> = {
  review: 'Skal tjekkes',
  expired: 'Udløbet',
  soon: 'Brug snart',
  six_months: 'Inden for 6 måneder',
  rest: 'Resten',
};
export const SECTION_ORDER: OverviewSectionKey[] = ['review', 'expired', 'soon', 'six_months', 'rest'];

/** Soonest date first; batches without a date last; then by name. */
export function compareByExpiry(a: Pick<Item, 'expiry_date' | 'name'>, b: Pick<Item, 'expiry_date' | 'name'>): number {
  if (a.expiry_date !== b.expiry_date) {
    if (!a.expiry_date) return 1;
    if (!b.expiry_date) return -1;
    return a.expiry_date < b.expiry_date ? -1 : 1;
  }
  return a.name.localeCompare(b.name, 'da');
}

/**
 * "i dag", "i morgen", "om 12 dage", "i går", "udløb for 3 dage siden"; months and years when far.
 * A best-before date in the past is "overskredet for 3 dage siden": the food has not gone off.
 */
export function relativeDate(expiry: string, today: string, dateType: DateType = 'use_by'): string {
  const d = daysBetween(today, expiry);
  if (d === 0) return 'i dag';
  if (d === 1) return 'i morgen';
  if (d === -1) return 'i går';
  const abs = Math.abs(d);
  let span: string;
  if (abs < 60) span = `${abs} dage`;
  else if (abs < 730) {
    const months = Math.round(abs / 30.44);
    span = months === 1 ? '1 måned' : `${months} måneder`;
  } else {
    const years = Math.round(abs / 365.25);
    span = `${years} år`;
  }
  return d > 0 ? `om ${span}` : `${dateType === 'best_before' ? 'overskredet' : 'udløb'} for ${span} siden`;
}

/** What to tell the user about an expired batch: best before is never "throw out". */
export function expiredNote(dateType: DateType): string {
  return dateType === 'use_by' ? 'Sidste anvendelsesdato er overskredet – skal kasseres' : 'Overskredet bedst før – tjek varen';
}
