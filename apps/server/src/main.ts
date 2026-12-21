import { join } from 'node:path';
import { buildApp } from './app.ts';
import { seedUsers } from './auth.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db/index.ts';

const config = loadConfig();
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const seeded = seedUsers(db, config.seedUsers);
const app = await buildApp({ db, config, logger: true });
if (seeded) app.log.info(`${seeded} user(s) from SHELFKEEPER_USERS created or updated`);

const shutdown = async () => {
  await app.close();
  db.$client.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: config.host, port: config.port });
