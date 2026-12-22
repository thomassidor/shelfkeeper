// Settings from the environment. None is needed: what is left out has a default, is made by the
// server or is asked for in the app. Defaults suit `npm run dev`; the container sets its own.
import { accessSync, constants, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isTimeZone } from '@shelfkeeper/shared';
import { SetupProblem } from './problem.ts';

export interface Config {
  dataDir: string;
  host: string;
  port: number;
  /** Serve the built web app from here (production); empty in development (Vite serves it). */
  webDir: string;
  /** Trust X-Forwarded-* from a reverse proxy in front (Caddy, a tunnel). */
  trustProxy: boolean;
  /** The admin's login (an email); empty: chosen in the app at the first sign-in. */
  adminLogin: string;
  /** Signs the session cookies; when empty, one is made and kept in the data folder. */
  secret: string;
  /** TZ, the time zone "today" and the scheduled jobs use; empty: the household's setting (timeZoneOf). */
  timeZone: string;
  /** The app's address, when it is known (SHELFKEEPER_DOMAIN): for the message at the first start. */
  url: string;
  /** Where the nightly backups go. */
  backupDir: string;
  /** How many nightly backups are kept; 0 turns them off. */
  backupDays: number;
}

/** The settings, or a SetupProblem that says everything that is wrong with them at once. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const dataDir = resolve(env.SHELFKEEPER_DATA || 'data');
  const days = Number(env.SHELFKEEPER_BACKUP_DAYS || 30);
  if (!Number.isInteger(days) || days < 0) problems.push(`SHELFKEEPER_BACKUP_DAYS must be a whole number of days (0 for none), not "${env.SHELFKEEPER_BACKUP_DAYS}".`);
  const port = Number(env.SHELFKEEPER_PORT || 4323);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push(`SHELFKEEPER_PORT must be a port number such as 4323, not "${env.SHELFKEEPER_PORT}".`);
  const timeZone = env.TZ || '';
  if (timeZone && !isTimeZone(timeZone)) problems.push(`TZ must be a time zone such as Europe/Oslo, not "${timeZone}". Without it, the app uses the time zone of the phone that sets it up.`);
  const secret = env.SHELFKEEPER_SECRET || '';
  if (secret && secret.length < 16) problems.push('SHELFKEEPER_SECRET must be at least 16 characters. Without it, the server makes one and keeps it.');
  const readWith = (env.SHELFKEEPER_READ_WITH || '').trim();
  if (readWith && readWith !== 'api' && readWith !== 'claude-code') problems.push(`SHELFKEEPER_READ_WITH must be "api" or "claude-code", not "${readWith}".`);
  const subject = env.SHELFKEEPER_VAPID_SUBJECT?.trim();
  if (subject && !/^(mailto:|https:)/.test(subject)) problems.push(`SHELFKEEPER_VAPID_SUBJECT must start with mailto: or https:, not "${subject}".`);
  if (problems.length) throw new SetupProblem(problems);
  // the domain as Caddy takes it; an address pasted whole is fine too
  const domain = (env.SHELFKEEPER_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return {
    dataDir,
    host: env.SHELFKEEPER_HOST || '127.0.0.1',
    port,
    webDir: env.SHELFKEEPER_WEB_DIR ? resolve(env.SHELFKEEPER_WEB_DIR) : '',
    trustProxy: env.SHELFKEEPER_TRUST_PROXY === '1' || env.SHELFKEEPER_TRUST_PROXY === 'true',
    adminLogin: (env.SHELFKEEPER_ADMIN || '').trim().toLowerCase(),
    secret,
    timeZone,
    url: domain ? `https://${domain}` : '',
    backupDir: env.SHELFKEEPER_BACKUP_DIR ? resolve(env.SHELFKEEPER_BACKUP_DIR) : resolve(dataDir, 'backups'),
    backupDays: days,
  };
}

/** Makes the data folder if it is missing, and says what to do when the server can't write in it. */
export function checkDataDir(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (e) {
    const uid = process.getuid?.();
    const fix =
      uid === undefined
        ? 'Give the user it runs as access to the folder.'
        : `If it is a folder on the host (such as ./data), give it to that user: sudo chown -R ${uid}:${process.getgid?.()} ./data. Or use a Docker volume, as compose.yaml in the README does.`;
    throw new SetupProblem(`The data folder ${dir} can't be written to${uid === undefined ? '' : ` by the user the server runs as (${uid})`}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}. ${fix}`);
  }
}
