import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openSignIns, openUsers, type Users } from '../src/auth.ts';
import { openDb, type Db } from '../src/db/index.ts';
import { Jobs } from '../src/jobs.ts';
import { KeyStore } from '../src/keys.ts';
import { Push, vapidKeys, type Sender, type Subscription } from '../src/push.ts';

const vapid = { publicKey: 'BPublicKey', privateKey: 'private', subject: 'mailto:admin@example.com' };
let db: Db;
let users: Users;
let app: FastifyInstance;
let cookie = '';
let sent: { sub: Subscription; message: { title: string; body: string; url: string } }[] = [];
let gone = new Set<string>();

const sender: Sender = async (sub, payload) => {
  if (gone.has(sub.endpoint)) throw Object.assign(new Error('gone'), { statusCode: 410 });
  sent.push({ sub, message: JSON.parse(payload) });
  return { statusCode: 201 };
};
const sub = (n: number) => ({ endpoint: `https://push.example.com/send/${n}`, keys: { p256dh: `key-${n}`, auth: `auth-${n}` } });

async function req(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, payload: payload as object, headers: cookie ? { cookie } : {} });
  return { status: res.statusCode, body: res.json() };
}

async function start(push: Push | null) {
  app = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: false }), push, config: { webDir: '', trustProxy: false, timeZone: 'UTC', dataDir: '' }, today: () => '2026-12-21' });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'hemmelig-kode' } });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;
}

beforeEach(async () => {
  sent = [];
  gone = new Set();
  db = openDb(':memory:');
  users = openUsers(db, { secret: 'test-secret-'.repeat(4), trustProxy: false });
  await users.add({ name: 'Anna', login: 'anna@example.com', password: 'hemmelig-kode', role: 'admin' });
});
afterEach(async () => {
  await app?.close();
});

describe('push settings', () => {
  it('the modules load in plain Node, as in production (vitest is laxer about CommonJS and ESM)', () => {
    const src = new URL('../src/', import.meta.url).href;
    const code = `await import('${src}push.ts'); await import('${src}jobs.ts'); await import('${src}app.ts');`;
    expect(() => execFileSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'pipe' })).not.toThrow();
  });

  it('makes its own keys once and keeps them; keys in the environment win', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sk-push-'));
    const own = vapidKeys({}, new KeyStore(dir), () => []);
    expect(own.publicKey).toMatch(/^[\w-]{80,}$/);
    // after a restart the same ones, or every phone would have to turn notifications on again
    expect(vapidKeys({}, new KeyStore(dir), () => []).publicKey).toBe(own.publicKey);
    expect(statSync(join(dir, 'keys.json')).mode & 0o777).toBe(0o600);
    expect(vapidKeys({ SHELFKEEPER_VAPID_PUBLIC_KEY: 'a', SHELFKEEPER_VAPID_PRIVATE_KEY: 'b' }, new KeyStore(dir), () => [])).toMatchObject({ publicKey: 'a', privateKey: 'b' });
  });

  it('the subject is the setting, else the admin’s address, else the app’s', () => {
    const keys = new KeyStore(mkdtempSync(join(tmpdir(), 'sk-push-')));
    const contacts: (string | null)[] = ['admin', null, 'https://shelf.example.com'];
    const own = vapidKeys({}, keys, () => contacts);
    expect(own.subject).toBe('https://shelf.example.com');
    contacts[0] = 'anna@example.com';
    expect(own.subject).toBe('mailto:anna@example.com');
    expect(vapidKeys({ SHELFKEEPER_VAPID_SUBJECT: 'mailto:x@example.com' }, keys, () => contacts).subject).toBe('mailto:x@example.com');
    expect(vapidKeys({}, keys, () => ['admin']).subject).toMatch(/^https:/);
  });
});

describe('push API', () => {
  it('without keys: no public key, and subscribing says push is off, in Danish', async () => {
    await start(new Push(db, null, sender));
    expect((await req('GET', '/api/push')).body).toEqual({ publicKey: null, devices: 0 });
    const r = await req('POST', '/api/push/subscribe', sub(1));
    expect(r.status).toBe(503);
    expect(r.body.error.message).toBe('Notifikationer er ikke sat op på serveren');
  });

  it('subscribes a phone, sends it a test, and unsubscribes', async () => {
    await start(new Push(db, vapid, sender));
    expect((await req('POST', '/api/push/test')).body.error.code).toBe('no_subscription');
    expect((await req('POST', '/api/push/subscribe', sub(1))).status).toBe(201);
    expect((await req('POST', '/api/push/subscribe', sub(1))).status).toBe(201); // again: no duplicate
    expect((await req('GET', '/api/push')).body).toEqual({ publicKey: 'BPublicKey', devices: 1 });
    expect((await req('POST', '/api/push/test')).body).toMatchObject({ sent: 1 });
    expect(sent[0]!.message.body).toBe('Det virker: notifikationer når frem.');
    await req('DELETE', '/api/push/subscribe', { endpoint: sub(1).endpoint });
    expect((await req('GET', '/api/push')).body.devices).toBe(0);
  });

  it('refuses a subscription that is not an https endpoint', async () => {
    await start(new Push(db, vapid, sender));
    expect((await req('POST', '/api/push/subscribe', { ...sub(1), endpoint: 'http://push.example.com/x' })).status).toBe(400);
  });

  it('a subscription the push service has forgotten is deleted', async () => {
    const push = new Push(db, vapid, sender);
    push.subscribe(1, sub(1));
    push.subscribe(1, sub(2));
    gone.add(sub(2).endpoint);
    expect(await push.send({ title: 't', body: 'b', url: '/', tag: 'x' })).toEqual({ sent: 1, removed: 1, failed: 0 });
    expect(push.count()).toBe(1);
  });
});

describe('scheduled notifications', () => {
  const add = (body: object) => req('POST', '/api/items', { category: 'konserves', date_type: 'best_before', ...body });
  // 2026-12-21 is a Monday; 08:00 in UTC
  const at = (iso: string) => new Date(iso);

  it('daily at notify_time, once, only about what is new; nothing remembered while no phone listens', async () => {
    const push = new Push(db, vapid, sender);
    await start(push);
    const jobs = new Jobs({ db, push, timeZone: 'UTC' });
    await add({ name: 'Mælk', date_type: 'use_by', expiry_date: '2026-12-23' });
    await add({ name: 'Pasta', expiry_date: '2028-01-01' });

    await jobs.tick(at('2026-12-21T07:59:00Z'));
    await jobs.tick(at('2026-12-21T08:00:00Z')); // nobody subscribed yet
    expect(sent).toHaveLength(0);

    push.subscribe(1, sub(1));
    await jobs.tick(at('2026-12-22T09:30:00Z')); // a day later, after a restart at 9:30
    expect(sent.map((s) => s.message.title)).toEqual(['Brug snart: Mælk']);
    await jobs.tick(at('2026-12-22T10:00:00Z'));
    expect(sent).toHaveLength(1);

    await add({ name: 'Bønner', expiry_date: '2027-01-15' });
    await jobs.tick(at('2026-12-23T08:00:00Z'));
    expect(sent.map((s) => s.message.body).at(-1)).toBe('1 vare over sidste anvendelsesdato · 1 nærmer sig bedst før');
    await jobs.tick(at('2026-12-24T08:00:00Z'));
    expect(sent).toHaveLength(2);
  });

  it('a database that cannot be written fails the job, not the server, and the same one is not sent every minute', async () => {
    const push = new Push(db, vapid, sender);
    await start(push);
    push.subscribe(1, sub(1));
    const log: string[] = [];
    const jobs = new Jobs({ db, push, timeZone: 'UTC', log: (m) => log.push(m) });
    db.$client.exec("CREATE TRIGGER full BEFORE INSERT ON job_runs BEGIN SELECT RAISE(FAIL, 'disk full'); END");
    for (const minute of ['01', '02', '03', '04']) await jobs.tick(at(`2026-12-27T10:${minute}:00Z`));
    expect(sent.filter((s) => s.message.title === 'Ugens overblik')).toHaveLength(1);
    expect(log.join()).toContain('scheduled jobs failed');
  });

  it('weekly on Sunday at 10 when turned on', async () => {
    const push = new Push(db, vapid, sender);
    await start(push);
    push.subscribe(1, sub(1));
    const jobs = new Jobs({ db, push, timeZone: 'UTC' });
    await jobs.tick(at('2026-12-27T09:00:00Z'));
    expect(sent.filter((s) => s.message.title === 'Ugens overblik')).toHaveLength(0);
    await jobs.tick(at('2026-12-27T10:01:00Z'));
    expect(sent.filter((s) => s.message.title === 'Ugens overblik')).toHaveLength(1);
    await req('PATCH', '/api/settings', { weekly_summary: false });
    await jobs.tick(at('2027-01-03T10:01:00Z'));
    expect(sent.filter((s) => s.message.title === 'Ugens overblik')).toHaveLength(1);
  });
});
