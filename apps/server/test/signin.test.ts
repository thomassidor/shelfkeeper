// The limit on guessing at sign-in, by address and by account, as the sign-in routes use it; and
// passwords hashed before the settings got stronger.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { hashPassword } from 'keeperkit/auth';
import { buildApp } from '../src/app.ts';
import { openSignIns, openUsers, type Users } from '../src/auth.ts';
import { openDb, type Db } from '../src/db/index.ts';

const secret = 'test-secret-'.repeat(4);
const PASSWORD = 'hemmelig-kode';
let db: Db;
let app: FastifyInstance;
let users: Users;
let now: number;

beforeEach(async () => {
  now = Date.parse('2026-12-22T12:00:00Z');
  db = openDb(':memory:');
  users = openUsers(db, { secret, trustProxy: true });
  await users.add({ name: 'Anna', login: 'anna@example.com', password: PASSWORD, role: 'admin' });
  await users.add({ name: 'Bo', login: 'bo@example.com', password: 'bos-egen-kode', role: 'member' });
  // behind a proxy, as it is hosted: every request comes from the proxy's address
  const signIns = openSignIns({ secret, trustProxy: true, now: () => now });
  app = await buildApp({ db, users, signIns, config: { webDir: '', trustProxy: true, timeZone: 'UTC', dataDir: '' } });
});
afterEach(async () => {
  await app.close();
});

const post = (url: string, payload: object, from: string, cookie = '') =>
  app.inject({ method: 'POST', url, remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': from, ...(cookie ? { cookie } : {}) }, payload });
const login = (email: string, password: string, from: string, cookie = '') => post('/api/auth/login', { email, password }, from, cookie);
type Answer = Awaited<ReturnType<typeof login>>;
const setCookies = (r: Answer) => ([] as string[]).concat(r.headers['set-cookie'] ?? []);
const cookieNamed = (r: Answer, name: string) => setCookies(r).find((c) => c.startsWith(`${name}=`))!.split(';')[0]!;

/** Wrong passwords for one account, each from an address of its own. */
async function guess(email: string, times: number) {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) statuses.push((await login(email, 'forkert-kode', `198.51.100.${i + 1}`)).statusCode);
  return statuses;
}

describe('the limit on guessing at sign-in', () => {
  it('a right password gives the session and the cookie of a known browser, each in a header of its own', async () => {
    const r = await login('Anna@Example.com', PASSWORD, '203.0.113.1');
    expect(r.statusCode).toBe(200);
    expect(r.json().user.login).toBe('anna@example.com');
    expect(setCookies(r).map((c) => c.split('=')[0])).toEqual(['sk_session', 'sk_known']);
    for (const c of setCookies(r)) expect(c).toMatch(/HttpOnly/);
    expect(cookieNamed(r, 'sk_known')).not.toMatch(/anna/i);
    const me = (cookie: string) => app.inject({ url: '/api/me', headers: { cookie } });
    expect((await me(cookieNamed(r, 'sk_session'))).statusCode).toBe(200);
    // being known signs nobody in
    expect((await me(cookieNamed(r, 'sk_known'))).statusCode).toBe(401);
    expect(setCookies(await login('anna@example.com', 'forkert-kode', '203.0.113.2'))).toEqual([]);
  });

  it('guesses at one account from many addresses are slowed down, and a browser it knows still gets in', async () => {
    const known = cookieNamed(await login('anna@example.com', PASSWORD, '203.0.113.1'), 'sk_known');
    expect(await guess('anna@example.com', 22)).toEqual([...Array(20).fill(401), 429, 429]);

    // someone new must wait, with the right password too, and is told how long
    const late = await login('anna@example.com', PASSWORD, '203.0.113.50');
    expect(late.statusCode).toBe(429);
    expect(late.headers['retry-after']).toBe('30');
    expect(late.json().error).toEqual({ code: 'too_many_attempts', message: 'For mange forkerte forsøg. Prøv igen om 30 s.' });
    // Anna's own browser gets in from a new address, and other accounts aren't touched
    expect((await login('anna@example.com', PASSWORD, '203.0.113.51', known)).statusCode).toBe(200);
    expect((await login('bo@example.com', 'bos-egen-kode', '203.0.113.52')).statusCode).toBe(200);
    // the account is slowed down, never locked
    now += 30_000;
    expect((await login('anna@example.com', PASSWORD, '203.0.113.50')).statusCode).toBe(200);
  }, 60_000);

  it('a name nobody has gets the same answers', async () => {
    expect(await guess('ingen@example.com', 22)).toEqual([...Array(20).fill(401), 429, 429]);
  }, 60_000);

  it('signing in to an account of one\'s own gives no fresh tries at another', async () => {
    const from = '203.0.113.7';
    for (let i = 0; i < 10; i++) {
      expect((await login('anna@example.com', 'forkert-kode', from)).statusCode).toBe(401);
      now += 60_000;
      if (i < 9) expect((await login('bo@example.com', 'bos-egen-kode', from)).statusCode).toBe(200);
    }
    expect((await login('anna@example.com', 'forkert-kode', from)).statusCode).toBe(429);
  }, 60_000);

  it('setup codes: wrong ones slow the address down, a right one makes the browser known', async () => {
    const added = await users.add({ name: 'Cy', login: 'cy@example.com', role: 'member', setup: true });
    expect((await post('/api/auth/setup', { code: 'aaaa-bbbb-cccc' }, '203.0.113.8')).statusCode).toBe(401);
    expect((await post('/api/auth/setup', { code: added.setupCode }, '203.0.113.8')).statusCode).toBe(429);
    const r = await post('/api/auth/setup', { code: added.setupCode }, '203.0.113.9');
    expect(r.statusCode).toBe(200);
    expect(setCookies(r).map((c) => c.split('=')[0])).toEqual(['sk_session', 'sk_known']);
  });
});

describe('passwords hashed before', () => {
  it('still sign in, and are hashed again with the stronger settings', async () => {
    const old = await hashPassword(PASSWORD, { N: 2 ** 15, r: 8, p: 1 });
    const hash = () => (db.$client.prepare('SELECT password_hash FROM users WHERE login = ?').get('anna@example.com') as { password_hash: string }).password_hash;
    db.$client.prepare('UPDATE users SET password_hash = ? WHERE login = ?').run(old, 'anna@example.com');
    const session = cookieNamed(await login('bo@example.com', 'bos-egen-kode', '203.0.113.1'), 'sk_session');

    expect((await login('anna@example.com', 'forkert-kode', '203.0.113.2')).statusCode).toBe(401);
    expect(hash()).toBe(old);
    const first = await login('anna@example.com', PASSWORD, '203.0.113.3');
    expect(first.statusCode).toBe(200);
    expect(hash()).toMatch(/^scrypt:32768:8:3:/);
    expect((await login('anna@example.com', PASSWORD, '203.0.113.4')).statusCode).toBe(200);
    // no session ends by it
    for (const cookie of [session, cookieNamed(first, 'sk_session')]) expect((await app.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(200);
  });
});
