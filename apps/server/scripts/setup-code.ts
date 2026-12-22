// A new one-time setup code for a user who forgot their password (their old password keeps working
// until they choose a new one): npm run user:setup-code -- <login>
// Uses the database in SHELFKEEPER_DATA (default data/). On a server, an admin does the same in
// Indstillinger → Husstand, and for the admin's own:
//   docker compose exec shelfkeeper node scripts/setup-code.ts <login>
import { join } from 'node:path';
import { loadSecret, openUsers } from '../src/auth.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db/index.ts';
import { orExplain } from '../src/problem.ts';

const login = process.argv[2]?.trim().toLowerCase();
if (!login) {
  console.error('Brug: npm run user:setup-code -- <login>');
  process.exit(1);
}
const config = await orExplain('No code was made:', () => loadConfig());
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const users = openUsers(db, { secret: loadSecret(config.secret, join(config.dataDir, 'session.secret')), trustProxy: false });
const user = users.list().find((u) => u.login === login);
if (!user) {
  console.error(`Ingen bruger med login ${login}.`);
  process.exit(1);
}
const { setupCode, expiresAt } = users.issueSetupCode(user.id);
console.log(`Engangskode til ${login}: ${setupCode} (gyldig til ${expiresAt})`);
db.$client.close();
