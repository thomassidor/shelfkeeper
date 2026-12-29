import { join } from 'node:path';
import { todayIn } from '@shelfkeeper/shared';
import { buildApp } from './app.ts';
import { FIRST_ADMIN, loadSecret, openSignIns, openUsers } from './auth.ts';
import { checkDataDir, loadConfig } from './config.ts';
import { openDb } from './db/index.ts';
import { Jobs } from './jobs.ts';
import { KeepingAsker } from './keeping.ts';
import { KeyStore } from './keys.ts';
import { orExplain, SetupProblem } from './problem.ts';
import { Push, vapidKeys } from './push.ts';
import { CaptureReader } from './reader.ts';
import { Reading } from './reading.ts';
import { timeZoneOf } from './settings.ts';
import { welcome } from './welcome.ts';

const CANT_START = "Shelfkeeper can't start. Fix this and start it again:";
const { config, keys } = await orExplain(CANT_START, () => {
  const config = loadConfig();
  checkDataDir(config.dataDir);
  return { config, keys: new KeyStore(config.dataDir) };
});
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const signing = { secret: loadSecret(config.secret, join(config.dataDir, 'session.secret')), trustProxy: config.trustProxy };
const users = openUsers(db, signing);
const signIns = openSignIns(signing);
const reading = new Reading(keys);
const openFoodFacts = process.env.SHELFKEEPER_OPEN_FOOD_FACTS === 'true';
const reader = new CaptureReader({
  db,
  dataDir: config.dataDir,
  // asked for at each batch: an admin can enter the key while the server runs
  get llm() {
    return reading.llm;
  },
  today: () => todayIn(timeZoneOf(db, config.timeZone)),
  openFoodFacts,
});
const keeping = new KeepingAsker({
  db,
  get llm() {
    return reading.llm;
  },
  today: () => todayIn(timeZoneOf(db, config.timeZone)),
  log: (msg) => app.log.info(msg),
});
const adminLogins = () => users.list().filter((u) => u.role === 'admin' && !u.disabledAt).map((u) => u.login);
const push = new Push(db, vapidKeys(process.env, keys, () => [config.adminLogin, ...adminLogins(), config.url]));
const app = await buildApp({ db, users, signIns, reader, reading, push, config, logger: true });
if (!process.env.SHELFKEEPER_VAPID_PUBLIC_KEY !== !process.env.SHELFKEEPER_VAPID_PRIVATE_KEY) {
  app.log.warn('Only one of SHELFKEEPER_VAPID_PUBLIC_KEY and SHELFKEEPER_VAPID_PRIVATE_KEY is set: notifications use the pair in the data folder instead.');
}
const backup = { db, dataDir: config.dataDir, dir: config.backupDir, keep: config.backupDays };
const jobs = new Jobs({ db, push, timeZone: config.timeZone, backup, log: (msg) => app.log.info(msg) });
if (!config.backupDays) app.log.warn('SHELFKEEPER_BACKUP_DAYS=0: no nightly backups.');
if (!reading.llm) app.log.warn('Photos are saved, but not read yet: an admin enters a key in the app (Indstillinger → Aflæsning af billeder), or it is set as ANTHROPIC_API_KEY.');
else if (reading.llm.backend === 'claude-code') {
  // Said once at start, so a missing sign-in shows in the log before the first photo.
  reading.llm.status().then(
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
const setup = await users.ensureAdmin({ login: config.adminLogin || FIRST_ADMIN, name: 'Admin' });

const shutdown = async () => {
  jobs.stop();
  keeping.stop();
  await app.close();
  await Promise.race([Promise.all([reader.whenIdle(), keeping.whenIdle()]), new Promise((r) => setTimeout(r, 5000))]);
  db.$client.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await orExplain(CANT_START, () =>
  app.listen({ host: config.host, port: config.port }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'EADDRINUSE') throw new SetupProblem(`Something else already uses port ${config.port}. Stop it, or choose another port with SHELFKEEPER_PORT.`);
    throw e;
  }),
);
jobs.start();
keeping.start();
// Last, so it is at the end of the log.
if (setup) console.log(welcome({ url: config.url, port: config.port, ...setup }));
