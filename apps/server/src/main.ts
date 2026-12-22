import { join } from 'node:path';
import { buildApp } from './app.ts';
import { todayIn } from '@shelfkeeper/shared';
import { CaptureReader, createReaderLlm } from './reader.ts';
import { loadSecret, openSignIns, openUsers } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db/index.ts';
import { Jobs } from './jobs.ts';
import { Push, vapidFromEnv } from './push.ts';

const config = loadConfig();
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const signing = { secret: loadSecret(config.secret, join(config.dataDir, 'session.secret')), trustProxy: config.trustProxy };
const users = openUsers(db, signing);
const signIns = openSignIns(signing);
const llm = createReaderLlm();
const openFoodFacts = process.env.SHELFKEEPER_OPEN_FOOD_FACTS === 'true';
const reader = new CaptureReader({ db, dataDir: config.dataDir, llm, today: () => todayIn(config.timeZone), openFoodFacts });
const push = new Push(db, vapidFromEnv(process.env, config.adminLogin));
const app = await buildApp({ db, users, signIns, reader, push, config, logger: true });
if (!push.enabled) app.log.warn('SHELFKEEPER_VAPID_PUBLIC_KEY/PRIVATE_KEY are not set: push notifications are off (npm run push:keys makes a pair).');
const backup = { db, dataDir: config.dataDir, dir: config.backupDir, keep: config.backupDays };
const jobs = new Jobs({ db, push, timeZone: config.timeZone, backup, log: (msg) => app.log.info(msg) });
if (!config.backupDays) app.log.warn('SHELFKEEPER_BACKUP_DAYS=0: no nightly backups.');
if (!llm) app.log.warn('ANTHROPIC_API_KEY is not set: photos are saved, but not read (each batch waits for a person).');
else if (llm.backend === 'claude-code') {
  // Said once at start, so a missing sign-in shows in the log before the first photo.
  llm.status().then(
    (s) => s?.loggedIn
      ? app.log.info(`Photos are read with Claude Code${s.who ? ` as ${s.who}` : ''}`)
      : app.log.warn('Claude Code is not signed in: set CLAUDE_CODE_OAUTH_TOKEN (made with `claude setup-token`).'),
    () => app.log.warn('Could not ask Claude Code whether it is signed in.'),
  );
}
const resumed = reader.resume();
if (resumed) app.log.info(`Reading ${resumed} capture(s) left from before the restart`);

// Until the admin has chosen a password, every start makes a fresh one-time code (the last one
// logged is the one that works).
const setup = await users.ensureAdmin({ login: config.adminLogin, name: 'Admin' });
if (setup) {
  app.log.warn(
    `First sign-in for ${config.adminLogin}: setup code ${setup.setupCode} (valid until ${setup.expiresAt}). ` +
      'Use it on the sign-in page ("Jeg har en engangskode") to choose the password.',
  );
}

const shutdown = async () => {
  jobs.stop();
  await app.close();
  await Promise.race([reader.whenIdle(), new Promise((r) => setTimeout(r, 5000))]);
  db.$client.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: config.host, port: config.port });
jobs.start();
