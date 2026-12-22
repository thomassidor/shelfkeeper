// Web push: the phones that have said yes, and sending to them. Signed with the server's VAPID
// keys: SHELFKEEPER_VAPID_*, or a pair the server made at its first start (keys.json). A
// subscription the push service no longer knows (404, 410) is deleted.
import { eq, inArray } from 'drizzle-orm';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { PushMessage } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { pushSubscriptions } from './db/schema.ts';
import type { KeyStore } from './keys.ts';

export interface Vapid {
  publicKey: string;
  privateKey: string;
  /** mailto: or https: — who the push services can contact about this server. */
  readonly subject: string;
}

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Sends one message to one subscription; resolves with the push service's status. */
export type Sender = (sub: Subscription, payload: string, vapid: Vapid) => Promise<{ statusCode: number }>;

const webPushSender: Sender = (sub, payload, vapid) =>
  sendNotification(sub, payload, {
    vapidDetails: vapid,
    TTL: 12 * 3600,
    urgency: 'normal',
    timeout: 10_000,
  });

/**
 * The VAPID keys from the environment, else the server's own, made the first time. The subject is
 * SHELFKEEPER_VAPID_SUBJECT or else the first of `contacts` that is an email or an https address;
 * asked for at each message, as the admin may choose the email later.
 */
export function vapidKeys(env: NodeJS.ProcessEnv, keys: KeyStore, contacts: () => (string | null)[]): Vapid {
  const publicKey = env.SHELFKEEPER_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.SHELFKEEPER_VAPID_PRIVATE_KEY?.trim();
  if (!(publicKey && privateKey) && !keys.get().push) keys.set({ push: generateVAPIDKeys() });
  const pair = publicKey && privateKey ? { publicKey, privateKey } : keys.get().push!;
  return {
    ...pair,
    get subject() {
      const chosen = env.SHELFKEEPER_VAPID_SUBJECT?.trim();
      if (chosen) return chosen;
      const contact = contacts().find((c) => c && (c.includes('@') || c.startsWith('https://')));
      return !contact ? PROJECT : contact.startsWith('https://') ? contact : `mailto:${contact}`;
    },
  };
}

/** The subject when the server knows no other: push services refuse a message without one. */
const PROJECT = 'https://github.com/thomassidor/shelfkeeper';

export class Push {
  readonly vapid: Vapid | null;
  private readonly db: Db;
  private readonly sender: Sender;

  constructor(db: Db, vapid: Vapid | null, sender: Sender = webPushSender) {
    this.db = db;
    this.vapid = vapid;
    this.sender = sender;
  }

  get enabled(): boolean {
    return this.vapid !== null;
  }

  subscribe(userId: number, sub: Subscription): void {
    const values = { user_id: userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth };
    this.db
      .insert(pushSubscriptions)
      .values({ endpoint: sub.endpoint, ...values })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values })
      .run();
  }

  unsubscribe(endpoint: string): void {
    this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).run();
  }

  count(userId?: number): number {
    const q = this.db.select({ endpoint: pushSubscriptions.endpoint }).from(pushSubscriptions);
    return (userId === undefined ? q.all() : q.where(eq(pushSubscriptions.user_id, userId)).all()).length;
  }

  /** To every subscription, or only those of some users. */
  async send(message: PushMessage, userIds?: number[]): Promise<{ sent: number; removed: number; failed: number }> {
    const result = { sent: 0, removed: 0, failed: 0 };
    if (!this.vapid) return result;
    const q = this.db.select().from(pushSubscriptions);
    const subs = userIds ? (userIds.length ? q.where(inArray(pushSubscriptions.user_id, userIds)).all() : []) : q.all();
    const payload = JSON.stringify(message);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await this.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, this.vapid!);
          result.sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            this.unsubscribe(s.endpoint);
            result.removed++;
          } else {
            result.failed++;
          }
        }
      }),
    );
    return result;
  }
}
