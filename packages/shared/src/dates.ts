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

/** Whether it is a time zone this system knows ("Europe/Oslo"). */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Whole days from `from` to `to`: positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = lastDayOfMonth(target.getUTCFullYear(), target.getUTCMonth() + 1);
  return fromUtc(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last)));
}

function lastDayOfMonth(year: number, month: number): number {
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

/** The longest believable shelf life from today, by category. Others have no limit but 10 years. */
const MAX_DAYS_AHEAD: Partial<Record<Category, number>> = { køl: 60 };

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

/** When "Brug snart" starts, by date type. */
export type Thresholds = Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>;

export type ExpiryState = 'expired' | 'soon' | 'six_months' | 'later' | 'none';

/**
 * Where a date stands: expired on the day itself, soon within the threshold for its date type,
 * then within six months, then later. No date: none.
 */
export function expiryState(
  item: Pick<Item, 'date_type' | 'expiry_date'>,
  today: string,
  settings: Thresholds,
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
  settings: Thresholds,
): OverviewSectionKey {
  // Being read, or needing a person: both at the top.
  if (item.needs_review || item.capture_status === 'reading') return 'review';
  const state = expiryState(item, today, settings);
  return state === 'later' || state === 'none' ? 'rest' : state;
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

/** What to tell the user about an expired batch: best before is never "throw out". */
export function expiredNote(dateType: DateType): string {
  return dateType === 'use_by' ? 'Sidste anvendelsesdato er overskredet – skal kasseres' : 'Overskredet bedst før – tjek varen';
}
