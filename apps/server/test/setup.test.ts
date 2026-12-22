// The first start and the first sign-in: what is checked, who can claim a new installation, and the
// key that reads the photos, entered in the app.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { LlmError, type Llm } from 'keeperkit/llm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { FIRST_ADMIN, openSignIns, openUsers, type Users } from '../src/auth.ts';
import { checkDataDir, loadConfig } from '../src/config.ts';
import { openDb, type Db } from '../src/db/index.ts';
import { KeyStore } from '../src/keys.ts';
import { Reading, type MakeLlm } from '../src/reading.ts';
import { timeZoneOf } from '../src/settings.ts';
import { welcome } from '../src/welcome.ts';

const secret = 'test-secret-'.repeat(4);
const API_KEY = `sk-ant-api03-${'x'.repeat(30)}`;
const TOKEN = `sk-ant-oat01-${'y'.repeat(30)}`;

describe('the settings at start', () => {
  it('nothing is needed', () => {
    expect(loadConfig({})).toMatchObject({ adminLogin: '', timeZone: '', url: '', port: 4323, backupDays: 30 });
  });

  it('says everything that is wrong at once, and what to write instead', () => {
    const wrong = { TZ: 'Danmark', SHELFKEEPER_SECRET: 'short', SHELFKEEPER_READ_WITH: 'claude', SHELFKEEPER_PORT: 'x', SHELFKEEPER_BACKUP_DAYS: '-1', SHELFKEEPER_VAPID_SUBJECT: 'me' };
    let message = '';
    try {
      loadConfig(wrong);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message.split('\n')).toHaveLength(6);
    expect(message).toMatch(/TZ must be a time zone such as Europe\/Oslo, not "Danmark"/);
  });

  it('takes the domain with or without https://', () => {
    for (const d of ['shelf.example.com', 'https://shelf.example.com/', ' shelf.example.com ']) expect(loadConfig({ SHELFKEEPER_DOMAIN: d }).url).toBe('https://shelf.example.com');
  });

  it.skipIf(process.getuid?.() === 0)('a data folder it can’t write in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-ro-'));
    chmodSync(dir, 0o500);
    expect(() => checkDataDir(dir)).toThrow(/can't be written to by the user the server runs as.*chown/);
  });

  it('the log names the address and the code', () => {
    const text = welcome({ url: 'https://shelf.example.com', port: 4323, setupCode: 'abcd-efgh-jkmn', expiresAt: '2026-12-23T14:54:02.293Z' });
    expect(text).toContain('Open:        https://shelf.example.com');
    expect(text).toContain('Setup code:  abcd-efgh-jkmn');
    expect(text).toContain('2026-12-23 14:54 UTC');
  });
});

let db: Db;
let users: Users;
let app: FastifyInstance;
let keys: KeyStore;
let dataDir: string;
let cookie = '';

async function req(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) {
  const res = await app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const set = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('sk_session='));
  if (set) cookie = set.split(';')[0]!;
  return { status: res.statusCode, body: res.json() };
}

async function start({ adminLogin = '', timeZone = '', reading = null as Reading | null } = {}) {
  app = await buildApp({ db, users, signIns: openSignIns({ secret, trustProxy: false }), reading, config: { webDir: '', trustProxy: false, timeZone, dataDir, adminLogin } });
}

beforeEach(() => {
  cookie = '';
  dataDir = mkdtempSync(join(tmpdir(), 'sk-setup-'));
  keys = new KeyStore(dataDir);
  db = openDb(':memory:');
  users = openUsers(db, { secret, trustProxy: false });
});
afterEach(async () => {
  await app?.close();
});

describe('the first sign-in', () => {
  it('the code from the log, then an e-mail, a password and the phone’s time zone', async () => {
    await start();
    const { setupCode } = (await users.ensureAdmin({ login: FIRST_ADMIN }))!;
    expect((await req('GET', '/api/auth/state')).body).toEqual({ isNew: true });
    const signedIn = await req('POST', '/api/auth/setup', { code: setupCode });
    expect(signedIn.body.user).toMatchObject({ mustSetPassword: true, mustChooseLogin: true });

    // without an e-mail, or with one that isn't one, nothing is taken
    expect((await req('POST', '/api/auth/password', { password: 'hemmelig-kode' })).status).toBe(400);
    expect((await req('POST', '/api/auth/password', { password: 'hemmelig-kode', login: 'anna' })).status).toBe(400);
    expect((await req('GET', '/api/auth/state')).body).toEqual({ isNew: true });

    const done = await req('POST', '/api/auth/password', { password: 'hemmelig-kode', login: 'Anna@Example.com', timeZone: 'Europe/Oslo' });
    expect(done.body.user).toMatchObject({ login: 'anna@example.com', role: 'admin', mustSetPassword: false, mustChooseLogin: false });
    expect(timeZoneOf(db, '')).toBe('Europe/Oslo');
    expect(timeZoneOf(db, 'UTC')).toBe('UTC');
    expect((await req('GET', '/api/auth/state')).body).toEqual({ isNew: false });
    cookie = '';
    expect((await req('POST', '/api/auth/login', { email: 'anna@example.com', password: 'hemmelig-kode' })).status).toBe(200);
    // a restart neither makes a second admin nor another code
    expect(await users.ensureAdmin({ login: FIRST_ADMIN })).toBeNull();
    expect(users.list()).toHaveLength(1);
  });

  it('nobody claims a new installation without the code', async () => {
    await start();
    await users.ensureAdmin({ login: FIRST_ADMIN });
    expect((await req('POST', '/api/auth/setup', { code: 'aaaa-aaaa-aaaa' })).status).toBe(401);
    expect((await req('POST', '/api/auth/password', { password: 'hemmelig-kode', login: 'evil@example.com' })).status).toBe(401);
    // 429 when the wrong code just before already slows this address down
    expect([401, 429]).toContain((await req('POST', '/api/auth/login', { email: FIRST_ADMIN, password: 'hemmelig-kode' })).status);
    expect((await req('PUT', '/api/reading', { key: API_KEY })).status).toBe(401);
    expect((await req('GET', '/api/auth/state')).body).toEqual({ isNew: true });
  });

  it('SHELFKEEPER_ADMIN still names the login, and a wrong time zone is ignored', async () => {
    await start({ adminLogin: 'bo@example.com' });
    const { setupCode } = (await users.ensureAdmin({ login: 'bo@example.com' }))!;
    expect((await req('POST', '/api/auth/setup', { code: setupCode })).body.user.mustChooseLogin).toBe(false);
    const done = await req('POST', '/api/auth/password', { password: 'hemmelig-kode', login: 'other@example.com', timeZone: 'Danmark' });
    expect(done.body.user.login).toBe('bo@example.com');
    expect((await req('GET', '/api/settings')).body.settings.time_zone).toBeNull();
  });

  it('a new person’s phone doesn’t change the household’s time zone', async () => {
    await start();
    await users.add({ name: 'Anna', login: 'anna@example.com', password: 'hemmelig-kode', role: 'admin' });
    const bo = await users.add({ name: 'Bo', login: 'bo@example.com', role: 'member', setup: true });
    await req('POST', '/api/auth/setup', { code: bo.setupCode! });
    await req('POST', '/api/auth/password', { password: 'bos-egen-kode', timeZone: 'Asia/Tokyo' });
    expect((await req('GET', '/api/settings')).body.settings.time_zone).toBeNull();
  });

  it('the time zone can be changed in the app, but not to nonsense, and TZ is said to win', async () => {
    await start({ timeZone: 'UTC' });
    await users.add({ name: 'Anna', login: 'anna@example.com', password: 'hemmelig-kode', role: 'admin' });
    await req('POST', '/api/auth/login', { email: 'anna@example.com', password: 'hemmelig-kode' });
    expect((await req('PATCH', '/api/settings', { time_zone: 'Danmark' })).status).toBe(400);
    expect((await req('PATCH', '/api/settings', { time_zone: 'Asia/Tokyo' })).body).toMatchObject({ timeZone: 'UTC', timeZoneFixed: true, settings: { time_zone: 'Asia/Tokyo' } });
  });
});

describe('the key that reads the photos', () => {
  let answer: () => Promise<unknown>;
  const make: MakeLlm = ({ with: backend, key }, env) => {
    if (backend === 'claude-code' && key) env.CLAUDE_CODE_OAUTH_TOKEN = key;
    return { backend, ask: () => answer() } as unknown as Llm;
  };
  async function signedIn(reading: Reading, role = 'admin') {
    await start({ reading });
    await users.add({ name: 'Anna', login: 'anna@example.com', password: 'hemmelig-kode', role });
    await req('POST', '/api/auth/login', { email: 'anna@example.com', password: 'hemmelig-kode' });
  }
  beforeEach(() => {
    answer = async () => ({ text: 'OK' });
  });

  it('is tried, kept in a file only the server reads, and never shown', async () => {
    const reading = new Reading(keys, {}, make);
    await signedIn(reading);
    expect((await req('GET', '/api/reading')).body).toEqual({ source: null, with: null });
    const r = await req('PUT', '/api/reading', { key: ` ${API_KEY}\n` });
    expect(r.body).toEqual({ source: 'app', with: 'api' });
    expect(reading.llm?.backend).toBe('api');
    for (const url of ['/api/reading', '/api/settings', '/api/me']) expect(JSON.stringify((await req('GET', url)).body)).not.toContain('sk-ant');
    expect(JSON.parse(readFileSync(join(dataDir, 'keys.json'), 'utf8')).reading).toEqual({ with: 'api', key: API_KEY });
    // still there after a restart
    expect(new Reading(new KeyStore(dataDir), {}, make).state()).toEqual({ source: 'app', with: 'api' });
    expect((await req('DELETE', '/api/reading')).body).toEqual({ source: null, with: null });
    expect(new KeyStore(dataDir).get().reading).toBeUndefined();
  });

  it('a wrong key, or an account without credit, is not kept, and the answer says which', async () => {
    const env: NodeJS.ProcessEnv = {};
    await signedIn(new Reading(keys, env, make));
    expect((await req('PUT', '/api/reading', { key: 'my key' })).body.error.code).toBe('bad_key');
    answer = async () => {
      throw new LlmError('not_signed_in', 'Claude API: 401 invalid x-api-key');
    };
    expect((await req('PUT', '/api/reading', { key: TOKEN })).body.error.message).toMatch(/afviste nøglen/);
    answer = async () => {
      throw new LlmError('failed', 'Claude API: 400 Your credit balance is too low to access the Anthropic API.');
    };
    expect((await req('PUT', '/api/reading', { key: API_KEY })).body.error.message).toMatch(/ingen kredit/);
    expect(keys.get().reading).toBeUndefined();
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });

  it('a key in the environment wins, and can’t be changed in the app', async () => {
    keys.set({ reading: { with: 'claude-code', key: TOKEN } });
    await signedIn(new Reading(keys, { ANTHROPIC_API_KEY: 'sk-env' }, make));
    expect((await req('GET', '/api/reading')).body).toEqual({ source: 'env', with: 'api' });
    expect((await req('PUT', '/api/reading', { key: API_KEY })).status).toBe(409);
    expect((await req('DELETE', '/api/reading')).status).toBe(409);
    // a token alone says how to read, unless SHELFKEEPER_READ_WITH says otherwise
    const none = new KeyStore(mkdtempSync(join(tmpdir(), 'sk-setup-')));
    expect(new Reading(none, { CLAUDE_CODE_OAUTH_TOKEN: TOKEN }, make).state().with).toBe('claude-code');
    expect(new Reading(none, { CLAUDE_CODE_OAUTH_TOKEN: TOKEN, SHELFKEEPER_READ_WITH: 'api' }, make).state().with).toBeNull();
  });

  it('is only for an admin', async () => {
    await signedIn(new Reading(keys, {}, make), 'member');
    expect((await req('GET', '/api/reading')).status).toBe(403);
    expect((await req('PUT', '/api/reading', { key: API_KEY })).status).toBe(403);
  });

  it('a damaged keys.json is explained', () => {
    writeFileSync(join(dataDir, 'keys.json'), '{');
    expect(() => new KeyStore(dataDir)).toThrow(/keys\.json can't be read/);
  });
});
