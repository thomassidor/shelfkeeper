// Settings from the environment. Defaults suit `npm run dev`; the container sets its own.
import { resolve } from 'node:path';

const env = process.env;

export interface Config {
  dataDir: string;
  host: string;
  port: number;
  /** Serve the built web app from here (production); empty in development (Vite serves it). */
  webDir: string;
  /** Trust X-Forwarded-* from a reverse proxy in front (Caddy, a tunnel). */
  trustProxy: boolean;
  /** Users to create or update at start: "email:hash,email:hash" (hash from `npm run user:hash`). */
  seedUsers: string;
  /** The time zone "today" and the scheduled jobs use. */
  timeZone: string;
}

export function loadConfig(): Config {
  return {
    dataDir: resolve(env.SHELFKEEPER_DATA || 'data'),
    host: env.SHELFKEEPER_HOST || '127.0.0.1',
    port: Number(env.SHELFKEEPER_PORT || 4323),
    webDir: env.SHELFKEEPER_WEB_DIR ? resolve(env.SHELFKEEPER_WEB_DIR) : '',
    trustProxy: env.SHELFKEEPER_TRUST_PROXY === '1' || env.SHELFKEEPER_TRUST_PROXY === 'true',
    seedUsers: env.SHELFKEEPER_USERS || '',
    timeZone: env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
