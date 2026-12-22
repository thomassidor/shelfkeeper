// What the scheduled notifications say, and when they are due. Pure: the server keeps what was
// sent and when, and passes it in.
//
// Daily (at notify_time): one notification, only when a batch has newly crossed a threshold since
// the last one: into "Brug snart", or past its date. Weekly (Sundays at 10, if turned on): the
// stock and the preparedness in one line.
import { addMonths, expiryState } from './dates.ts';
import type { PreparednessReport } from './preparedness.ts';
import type { Item, Settings } from './schemas.ts';

export type NoticeState = 'soon' | 'expired';
export interface PushMessage {
  title: string;
  body: string;
  /** Where a tap opens the app. */
  url: string;
  /** A newer notification with the same tag replaces the older one. */
  tag: string;
}

type Thresholds = Pick<Settings, 'use_by_soon_days' | 'best_before_soon_days'>;

/** A best-before date is never "expired": the product is to be checked, not thrown out. */
function singleTitle({ item, state }: { item: Item; state: NoticeState }): string {
  if (state === 'soon') return 'Brug snart';
  return item.date_type === 'best_before' ? 'Overskredet bedst før' : 'Udløbet';
}

const counted = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * The batches that are soon or past their date now (`states`, to keep for next time), and the
 * notification about those that weren't, or weren't in that state, last time; null if none.
 */
export function dailyNotice(
  items: Item[],
  notified: Record<string, NoticeState>,
  today: string,
  settings: Thresholds,
): { message: PushMessage | null; states: Record<string, NoticeState> } {
  const states: Record<string, NoticeState> = {};
  const fresh: { item: Item; state: NoticeState }[] = [];
  for (const item of items) {
    if (item.status !== 'active' || item.needs_review || item.capture_status) continue;
    const s = expiryState(item, today, settings);
    if (s !== 'soon' && s !== 'expired') continue;
    states[item.id] = s;
    if (notified[item.id] !== s) fresh.push({ item, state: s });
  }
  if (!fresh.length) return { message: null, states };

  const n = (state: NoticeState, type: Item['date_type']) => fresh.filter((f) => f.state === state && f.item.date_type === type).length;
  const parts: string[] = [];
  const useBySoon = n('soon', 'use_by');
  const useByPast = n('expired', 'use_by');
  const bestBeforeSoon = n('soon', 'best_before');
  const bestBeforePast = n('expired', 'best_before');
  if (useByPast) parts.push(`${counted(useByPast, 'vare', 'varer')} over sidste anvendelsesdato`);
  if (useBySoon) parts.push(`${counted(useBySoon, 'vare', 'varer')} skal bruges inden for ${settings.use_by_soon_days} dage`);
  if (bestBeforePast) parts.push(`${counted(bestBeforePast, 'vare', 'varer')} har overskredet bedst før – tjek varen`);
  if (bestBeforeSoon) parts.push(`${bestBeforeSoon} nærmer sig bedst før`);

  const only = fresh.length === 1 ? fresh[0]! : null;
  return {
    message: {
      title: only ? `${singleTitle(only)}: ${only.item.name}` : 'Brug snart',
      body: parts.join(' · '),
      url: '/#/',
      tag: 'daily',
    },
    states,
  };
}

/** Sundays: how the stock and the preparedness stand. */
export function weeklyMessage(items: Item[], report: PreparednessReport, today: string, settings: Thresholds): PushMessage {
  // A failed reading is in the house too, and to be checked; only what is still being read is left out.
  const active = items.filter((i) => i.status === 'active' && i.capture_status !== 'reading');
  const units = active.reduce((n, i) => n + i.quantity, 0);
  const month = addMonths(today, 1);
  const expired = (i: Item) => expiryState(i, today, settings) === 'expired';
  const soon = active.filter((i) => i.expiry_date && i.expiry_date <= month && !expired(i)).length;
  const toCheck = active.filter((i) => i.needs_review).length;
  const useByPast = active.filter((i) => expired(i) && i.date_type === 'use_by').length;
  const bestBeforePast = active.filter((i) => expired(i) && i.date_type === 'best_before').length;
  const parts = [`${counted(units, 'vare', 'varer')} på lager`];
  if (useByPast) parts.push(`${useByPast} over sidste anvendelsesdato`);
  if (bestBeforePast) parts.push(`${bestBeforePast} over bedst før`);
  parts.push(soon ? `${soon} udløber inden for en måned` : 'intet udløber den næste måned');
  if (toCheck) parts.push(`${toCheck} skal tjekkes`);
  if (report.configured) {
    parts.push(`beredskab ${Math.floor(report.coverage * 100)} % (vand til ${report.waterDays.toLocaleString('da-DK')} døgn)`);
  }
  return { title: 'Ugens overblik', body: parts.join(' · '), url: report.configured ? '/#/beredskab' : '/#/', tag: 'weekly' };
}

/** The local date, time and weekday (0 is Sunday) in a time zone. */
export function clockIn(timeZone: string | undefined, now: Date = new Date()): { date: string; time: string; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday!);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, weekday };
}

export const WEEKLY_TIME = '10:00';

/**
 * The jobs due now: each once a day, at its time or later that day (so a restart at 9 still sends
 * the 8 o'clock one), never twice.
 */
export function dueJobs(
  now: { date: string; time: string; weekday: number },
  last: { daily?: string | null; weekly?: string | null },
  settings: Pick<Settings, 'notify_time' | 'weekly_summary'>,
): ('daily' | 'weekly')[] {
  const due: ('daily' | 'weekly')[] = [];
  if (now.time >= settings.notify_time && last.daily !== now.date) due.push('daily');
  if (settings.weekly_summary && now.weekday === 0 && now.time >= WEEKLY_TIME && last.weekly !== now.date) due.push('weekly');
  return due;
}
