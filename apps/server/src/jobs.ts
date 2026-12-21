// The scheduled notifications, checked every minute in the household's time zone: daily at
// notify_time, weekly on Sundays at 10 (see @shelfkeeper/shared notifications.ts for what they say).
// Each job runs once a day; one that was missed because the server was down runs when it is back,
// the same day. iOS has no background sync, so all of this happens on the server.
import { eq } from 'drizzle-orm';
import { clockIn, dailyNotice, dueJobs, preparednessReport, weeklyMessage, type NoticeState } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { jobRuns, notified } from './db/schema.ts';
import { listItems } from './items.ts';
import type { Push } from './push.ts';
import { getSettings } from './settings.ts';

export interface JobsOptions {
  db: Db;
  push: Push;
  timeZone: string;
  log?: (msg: string) => void;
}

export class Jobs {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly o: JobsOptions;

  constructor(options: JobsOptions) {
    this.o = options;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), 60_000);
    setTimeout(() => void this.tick(), 10_000).unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Runs what is due at `now`. */
  async tick(now: Date = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const clock = clockIn(this.o.timeZone, now);
      const last = (name: string) => this.o.db.select().from(jobRuns).where(eq(jobRuns.name, name)).get()?.last_date ?? null;
      for (const job of dueJobs(clock, { daily: last('daily'), weekly: last('weekly') }, getSettings(this.o.db))) {
        try {
          if (job === 'daily') await this.daily(clock.date);
          else await this.weekly(clock.date);
        } catch (e) {
          this.o.log?.(`${job} notification failed: ${(e as Error).message}`);
        }
        this.o.db
          .insert(jobRuns)
          .values({ name: job, last_date: clock.date })
          .onConflictDoUpdate({ target: jobRuns.name, set: { last_date: clock.date, at: now.toISOString() } })
          .run();
      }
    } finally {
      this.running = false;
    }
  }

  /** What crossed a threshold since last time, to everyone. Remembered only once someone got it. */
  async daily(today: string): Promise<void> {
    const { db, push } = this.o;
    if (!push.enabled || push.count() === 0) return;
    const before = Object.fromEntries(db.select().from(notified).all().map((r) => [r.item_id, r.state])) as Record<string, NoticeState>;
    const { message, states } = dailyNotice(listItems(db, { status: 'active' }), before, today, getSettings(db));
    if (message) {
      const r = await push.send(message);
      this.o.log?.(`daily notification: sent ${r.sent}, failed ${r.failed}, removed ${r.removed}`);
      if (!r.sent) return;
    }
    db.transaction((tx) => {
      tx.delete(notified).run();
      for (const [item_id, state] of Object.entries(states)) tx.insert(notified).values({ item_id, state }).run();
    });
  }

  async weekly(today: string): Promise<void> {
    const { db, push } = this.o;
    if (!push.enabled || push.count() === 0) return;
    const settings = getSettings(db);
    const items = listItems(db, { status: 'active' });
    const r = await push.send(weeklyMessage(items, preparednessReport(items, settings.family, today), today, settings));
    this.o.log?.(`weekly notification: sent ${r.sent}, failed ${r.failed}, removed ${r.removed}`);
  }
}
