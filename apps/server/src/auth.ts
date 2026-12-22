// Who may sign in: keeperkit's users (shared with the other keeper apps). Users and signed session
// cookies live in keeperkit's `users` table in this database. There is no sign-up and no password
// in a secret: at start the admin gets a one-time setup code in the log, and whoever signs in with
// it chooses the admin's password. The admin adds the rest of the household the same way.
import { createSignInLimit, createUsers, loadSecret as keptSecret, type SignInLimit, type User, type Users } from 'keeperkit/auth';
import { MIN_PASSWORD_LENGTH } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';

export type { SignInLimit, User, Users };

/** The admin's login until they choose their own at the first sign-in (SHELFKEEPER_ADMIN not set). */
export const FIRST_ADMIN = 'admin';

const ROLES = ['member', 'admin'];
const SESSION_DAYS = 90;

export function openUsers(db: Db, options: { secret: string; trustProxy: boolean }): Users {
  return createUsers(db.$client, {
    secret: options.secret,
    roles: ROLES,
    cookieName: 'sk_session',
    days: SESSION_DAYS,
    sameSite: 'Lax',
    trustProxy: options.trustProxy,
    minPasswordLength: MIN_PASSWORD_LENGTH,
  });
}

/**
 * The key that signs session cookies: SHELFKEEPER_SECRET, or else one made once and kept in the
 * data folder (mode 0600), so sessions survive a restart either way.
 */
export function loadSecret(fromEnv: string, file: string): string {
  return fromEnv || keptSecret(file);
}

/**
 * The limit on guessing passwords and codes, by the visitor's address and by account: one for as
 * long as the server runs. An account is slowed down, never locked, and a browser that signed in to
 * it before (a cookie of its own, `sk_known`) isn't held up by other people's guesses.
 */
export function openSignIns(options: { secret: string; trustProxy: boolean; now?: () => number }): SignInLimit {
  return createSignInLimit({ ...options, cookieName: 'sk_known', sameSite: 'Lax' });
}
