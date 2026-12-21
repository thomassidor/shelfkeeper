// Prints an argon2 hash of a password, for SHELFKEEPER_USERS ("email:hash"). The password is read
// from stdin, so it isn't left in the shell's history: `npm run user:hash` and type it.
import { createInterface } from 'node:readline/promises';
import { hashPassword } from '../src/auth.ts';

const rl = createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
const password = (await rl.question('Adgangskode: ')).trim();
rl.close();
if (password.length < 8) {
  console.error('Adgangskoden skal være mindst 8 tegn.');
  process.exit(1);
}
console.log(await hashPassword(password));
