// Who may sign in: keeperkit's users (shared with the other keeper apps). Users and signed session
// cookies live in keeperkit's `users` table in this database. There is no sign-up and no password
// in a secret: at start the admin gets a one-time setup code in the log, and whoever signs in with
// it chooses the admin's password. The admin adds the rest of the household the same way.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createLimiter, createUsers, newSecret, type User, type Users } from 'keeperkit/auth';
import type { Db } from './db/index.ts';

export type { User, Users };

export const ROLES = ['member', 'admin'];
export const SESSION_DAYS = 90;
export const MIN_PASSWORD_LENGTH = 10;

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
 * data folder, so sessions survive a restart either way.
 */
export function loadSecret(fromEnv: string, file: string): string {
  if (fromEnv) return fromEnv;
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(dirname(file), { recursive: true });
  const secret = newSecret();
  writeFileSync(file, secret + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return secret;
}

/** Wrong passwords and codes slow the next try from the same address down. */
export const createLoginLimiter = () => createLimiter();
