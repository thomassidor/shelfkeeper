// The scheduled jobs, checked every minute in the household's time zone: the notifications, daily at
// notify_time and weekly on Sundays at 10 (see @shelfkeeper/shared notifications.ts for what they
// say), and the backup at 03:00 (backup.ts).
// Each job runs once a day; one that was missed because the server was down runs when it is back,
// the same day. iOS has no background sync, so all of this happens on the server.
import { eq } from 'drizzle-orm';
import { clockIn, dailyNotice, dueJobs, preparednessReport, weeklyMessage, type NoticeState } from '@shelfkeeper/shared';
import { pruneBackups, takeBackup, type BackupOptions } from './backup.ts';
import type { Db } from './db/index.ts';
import { jobRuns, notified } from './db/schema.ts';
import { listItems } from './items.ts';
import type { Push } from './push.ts';
import { getSettings, timeZoneOf } from './settings.ts';

export interface JobsOptions {
  db: Db;
  push: Push;
  /** TZ; empty: the household's setting. */
  timeZone: string;
  /** The nightly backup; without it (or with keep 0), none. */
  backup?: BackupOptions;
  log?: (msg: string) => void;
}

/** When the nightly backup runs, in the household's time zone: when nobody adds anything. */
const BACKUP_TIME = '03:00';

export class Jobs {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** What ran since the start, should job_runs not take it (a full disk): never the same one every minute. */
  private readonly ran = new Map<string, string>();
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
      await this.runDue(now);
    } catch (e) {
      // e.g. the database was locked: the next minute tries again, the server goes on
      this.o.log?.(`scheduled jobs failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async runDue(now: Date): Promise<void> {
    const clock = clockIn(timeZoneOf(this.o.db, this.o.timeZone), now);
    const last = (name: string) => (this.ran.get(name) === clock.date ? clock.date : null) ?? this.o.db.select().from(jobRuns).where(eq(jobRuns.name, name)).get()?.last_date ?? null;
    const due: string[] = dueJobs(clock, { daily: last('daily'), weekly: last('weekly') }, getSettings(this.o.db));
    if (this.o.backup?.keep && clock.time >= BACKUP_TIME && last('backup') !== clock.date) due.push('backup');
    for (const job of due) {
      try {
        if (job === 'daily') await this.daily(clock.date);
        else if (job === 'weekly') await this.weekly(clock.date);
        else await this.backup(clock.date);
      } catch (e) {
        this.o.log?.(`${job === 'backup' ? 'backup' : `${job} notification`} failed: ${(e as Error).message}`);
      }
      this.ran.set(job, clock.date);
      this.o.db
        .insert(jobRuns)
        .values({ name: job, last_date: clock.date })
        .onConflictDoUpdate({ target: jobRuns.name, set: { last_date: clock.date, at: now.toISOString() } })
        .run();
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

  /** Today's backup, then the old ones go. A failed one is tried again tomorrow and logged. */
  async backup(today: string): Promise<void> {
    const o = this.o.backup!;
    const { folder, photos } = await takeBackup(o, today);
    const gone = await pruneBackups(o.dir, o.keep);
    this.o.log?.(`backup: ${folder} (${photos} photo files)${gone.length ? `, removed ${gone.join(', ')}` : ''}`);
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
