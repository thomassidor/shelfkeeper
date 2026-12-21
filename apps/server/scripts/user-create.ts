// Creates a user, or sets a new password for an existing one:
//   npm run user:create -- <email> [name]      (the password is read from stdin)
// Uses the database in SHELFKEEPER_DATA (default data/).
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { hashPassword, upsertUser } from '../src/auth.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db/index.ts';

const [email, ...nameParts] = process.argv.slice(2);
if (!email || !email.includes('@')) {
  console.error('Brug: npm run user:create -- <email> [navn]');
  process.exit(1);
}
const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
const password = (await rl.question('Adgangskode: ')).trim();
rl.close();
if (password.length < 8) {
  console.error('Adgangskoden skal være mindst 8 tegn.');
  process.exit(1);
}
const config = loadConfig();
const db = openDb(join(config.dataDir, 'shelfkeeper.db'));
const result = upsertUser(db, email, await hashPassword(password), nameParts.join(' ') || undefined);
console.log(result === 'created' ? `Oprettet: ${email}` : `Ny adgangskode sat: ${email}`);
db.$client.close();
