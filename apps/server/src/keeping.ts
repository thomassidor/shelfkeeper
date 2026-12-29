// Asks Claude once per product how it keeps after its best before, when a batch has passed that date
// (shared/keeping.ts turns the answer into a verdict). In the background, one at a time; without a
// key, or when a call fails, the app says "Overskredet bedst før – tjek varen" as it does without.
import type { Llm, LlmError } from 'keeperkit/llm';
import { interpretKeeping, KEEPING_SCHEMA, keepingKey, keepingPrompt, type Item } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { keeping } from './db/schema.ts';
import { audit, listItems } from './items.ts';

export interface KeepingOptions {
  db: Db;
  /** null when no key is set up. Asked for each time, as it can change. */
  readonly llm: Llm | null;
  today: () => string;
  log?: (msg: string) => void;
}

const HOUR = 3_600_000;
/** After a call that failed: nothing more is asked for an hour (no connection, a spent limit). */
const PAUSE = HOUR;
/** After an answer that couldn't be used: that product waits a day. */
const RETRY = 24 * HOUR;

export class KeepingAsker {
  private timer: NodeJS.Timeout | null = null;
  private busy: Promise<void> | null = null;
  private pausedUntil = 0;
  private stopped = false;
  /** The key a pause was for: a new one is tried at once. */
  private failedWith: Llm | null = null;
  private readonly retryAt = new Map<string, number>();
  private readonly o: KeepingOptions;

  constructor(options: KeepingOptions) {
    this.o = options;
  }

  /** Looks every minute: a date passes at midnight, but a batch already past it can be added any time. */
  start(): void {
    this.timer = setInterval(() => void this.check(), 60_000);
    setTimeout(() => void this.check(), 5000).unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** For shutdown: resolves when no question is under way. */
  whenIdle(): Promise<void> {
    return this.busy ?? Promise.resolve();
  }

  /** Asks about every product past its best before that hasn't been asked about. Never throws. */
  check(now = Date.now()): Promise<void> {
    this.busy ??= this.askAll(now)
      .catch((e: Error) => this.o.log?.(`best before: ${e.message}`))
      .finally(() => {
        this.busy = null;
      });
    return this.busy;
  }

  private missing(now: number): [string, Item][] {
    const today = this.o.today();
    const known = new Set(this.o.db.select({ key: keeping.key }).from(keeping).all().map((r) => r.key));
    const wanted = new Map<string, Item>();
    for (const item of listItems(this.o.db)) {
      if (item.date_type !== 'best_before' || !item.expiry_date || item.expiry_date > today) continue;
      if (item.needs_review || item.capture_status) continue;
      const key = keepingKey(item);
      if (!known.has(key) && !wanted.has(key) && (this.retryAt.get(key) ?? 0) <= now) wanted.set(key, item);
    }
    return [...wanted];
  }

  private async askAll(now: number): Promise<void> {
    const { db, llm } = this.o;
    if (!llm || (now < this.pausedUntil && llm === this.failedWith)) return;
    for (const [key, item] of this.missing(now)) {
      if (this.stopped) return;
      try {
        const answer = await llm.ask({ ...keepingPrompt(item), schema: KEEPING_SCHEMA });
        audit(db, null, 'keeping.ask', item.id, { model: answer.model, usage: answer.usage, costUsd: answer.costUsd, tries: answer.tries });
        const read = interpretKeeping(answer.data);
        if (!read) {
          this.retryAt.set(key, now + RETRY);
          continue;
        }
        const values = read === 'unknown' ? {} : read;
        db.insert(keeping).values({ key, ...values }).onConflictDoNothing().run();
      } catch (e) {
        const err = e as LlmError;
        audit(db, null, 'keeping.failed', item.id, { code: err.code ?? 'error', message: String(err.message).slice(0, 300), usage: err.usage ?? null, costUsd: err.costUsd ?? 0 });
        // These are about this product; anything else would fail for the next one too.
        if (err.code === 'bad_answer' || err.code === 'cut_off' || err.code === 'refused') {
          this.retryAt.set(key, now + RETRY);
          continue;
        }
        this.pausedUntil = now + PAUSE;
        this.failedWith = llm;
        this.o.log?.(`best before: Claude didn't answer (${err.code ?? 'error'}), trying again in an hour`);
        return;
      }
    }
  }
}
