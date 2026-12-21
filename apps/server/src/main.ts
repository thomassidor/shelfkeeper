import { join } from 'node:path';
import { buildApp } from './app.ts';
import { todayIn } from '@shelfkeeper/shared';
import { CaptureReader, createReaderLlm } from './reader.ts';
import { loadSecret, openUsers } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db/index.ts';

const config = loadConfig();
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const users = openUsers(db, { secret: loadSecret(config.secret, join(config.dataDir, 'session.secret')), trustProxy: config.trustProxy });
const llm = createReaderLlm();
const reader = new CaptureReader({ db, dataDir: config.dataDir, llm, today: () => todayIn(config.timeZone), openFoodFacts: process.env.OFF_ENABLED === 'true' });
const app = await buildApp({ db, users, reader, config, logger: true });
if (!llm) app.log.warn('ANTHROPIC_API_KEY is not set: photos are saved, but not read (each batch waits for a person).');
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
  await app.close();
  await Promise.race([reader.whenIdle(), new Promise((r) => setTimeout(r, 5000))]);
  db.$client.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: config.host, port: config.port });
