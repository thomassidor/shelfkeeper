// Sign-in: email and password, and a session cookie that lasts 90 days and is renewed while used.
// Password hashing (scrypt) and the wrong-password backoff are keeperkit's, shared with the other
// keeper apps; sessions are rows in this database, keyed by a hash of the cookie's token.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { checkPassword, createLimiter, hashPassword as kkHash, parseHash } from 'keeperkit/auth';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { Db } from './db/index.ts';
import { sessions, users } from './db/schema.ts';

export const SESSION_COOKIE = 'sk_session';
export const SESSION_DAYS = 90;
const DAY_MS = 86_400_000;

export const hashPassword = (password: string) => kkHash(password);
export const verifyPassword = (hash: string, password: string) => checkPassword(password, hash);

const tokenHash = (token: string) => createHash('sha256').update(token).digest('base64url');

// A real hash to compare against when the email is unknown, so timing doesn't tell which emails exist.
let dummyHash: Promise<string> | undefined;

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
}

export async function login(db: Db, email: string, password: string): Promise<{ token: string; user: SessionUser } | null> {
  const user = db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).get();
  if (!user) {
    await verifyPassword(await (dummyHash ??= hashPassword(randomUUID())), password);
    return null;
  }
  if (!(await verifyPassword(user.password_hash, password))) return null;
  const token = randomBytes(32).toString('base64url');
  db.insert(sessions)
    .values({ token_hash: tokenHash(token), user_id: user.id, expires_at: new Date(Date.now() + SESSION_DAYS * DAY_MS).toISOString() })
    .run();
  db.delete(sessions).where(lt(sessions.expires_at, new Date().toISOString())).run();
  return { token, user: { id: user.id, email: user.email, name: user.name } };
}

/** The signed-in user for a cookie token, renewing the session; null when it's unknown or expired. */
export function sessionUser(db: Db, token: string | undefined): SessionUser | null {
  if (!token) return null;
  const hash = tokenHash(token);
  const now = new Date();
  const row = db
    .select({ id: users.id, email: users.email, name: users.name, expires_at: sessions.expires_at })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.user_id))
    .where(and(eq(sessions.token_hash, hash), gt(sessions.expires_at, now.toISOString())))
    .get();
  if (!row) return null;
  // Renew at most once a day, so reads don't write on every request.
  const renewed = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
  if (renewed.getTime() - Date.parse(row.expires_at) > DAY_MS) {
    db.update(sessions).set({ expires_at: renewed.toISOString() }).where(eq(sessions.token_hash, hash)).run();
  }
  return { id: row.id, email: row.email, name: row.name };
}

export function logout(db: Db, token: string | undefined): void {
  if (token) db.delete(sessions).where(eq(sessions.token_hash, tokenHash(token))).run();
}

/** Creates a user or, when the email exists, sets its password hash (and name, if given). */
export function upsertUser(db: Db, email: string, passwordHash: string, name?: string | null): 'created' | 'updated' {
  const normalized = email.trim().toLowerCase();
  const existing = db.select({ id: users.id }).from(users).where(eq(users.email, normalized)).get();
  if (existing) {
    db.update(users)
      .set({ password_hash: passwordHash, ...(name !== undefined ? { name } : {}) })
      .where(eq(users.id, existing.id))
      .run();
    // A new password signs out the old sessions.
    db.delete(sessions).where(eq(sessions.user_id, existing.id)).run();
    return 'updated';
  }
  db.insert(users).values({ id: randomUUID(), email: normalized, name: name ?? null, password_hash: passwordHash }).run();
  return 'created';
}

/**
 * SHELFKEEPER_USERS: "email:hash,email:hash". Lets a server with no shell into the container (an
 * app on a host that only takes secrets, say) get its users from a secret. A user whose hash is unchanged is left alone.
 */
export function seedUsers(db: Db, spec: string): number {
  let count = 0;
  for (const entry of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const at = entry.indexOf(':');
    const email = entry.slice(0, at).trim().toLowerCase();
    const hash = entry.slice(at + 1).trim();
    if (at < 1 || !email.includes('@') || !parseHash(hash)) {
      throw new Error(`SHELFKEEPER_USERS: "${entry.slice(0, 40)}…" isn't email:hash (make the hash with npm run user:hash)`);
    }
    const existing = db.select({ hash: users.password_hash }).from(users).where(eq(users.email, email)).get();
    if (existing?.hash === hash) continue;
    upsertUser(db, email, hash);
    count++;
  }
  return count;
}

/** Wrong passwords slow the next try from the same address down (keeperkit's backoff). */
export const createLoginLimiter = () => createLimiter();
