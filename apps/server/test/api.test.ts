import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { hashPassword, seedUsers, upsertUser } from '../src/auth.ts';
import { openDb, type Db } from '../src/db/index.ts';

const today = '2026-12-21';
let db: Db;
let app: FastifyInstance;
let cookie = '';

async function req(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, payload: payload as object, headers: cookie ? { cookie } : {} });
  return { status: res.statusCode, body: res.json(), res };
}

beforeEach(async () => {
  db = openDb(':memory:');
  upsertUser(db, 'Anna@Example.com', await hashPassword('hemmelig-kode'), 'Anna');
  app = await buildApp({ db, config: { webDir: '', trustProxy: false, timeZone: 'UTC' }, today: () => today });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'hemmelig-kode' } });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;
});
afterEach(async () => {
  await app.close();
});

describe('sign-in', () => {
  it('refuses the API without a session, in Danish', async () => {
    cookie = '';
    const r = await req('GET', '/api/items');
    expect(r.status).toBe(401);
    expect(r.body.error.message).toBe('Du er ikke logget ind');
    expect((await req('GET', '/api/health')).status).toBe(200);
  });
  it('sets a 90-day httpOnly cookie and refuses a wrong password', async () => {
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'hemmelig-kode' } });
    expect(String(ok.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(String(ok.headers['set-cookie'])).toMatch(/Max-Age=7776000/);
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'forkert' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('wrong_credentials');
  });
  it('logout ends the session', async () => {
    await req('POST', '/api/auth/logout');
    expect((await req('GET', '/api/me')).status).toBe(401);
  });
  it('seeds users from SHELFKEEPER_USERS once', async () => {
    const hash = await hashPassword('en-anden-kode');
    expect(seedUsers(db, `bo@example.com:${hash}`)).toBe(1);
    expect(seedUsers(db, `bo@example.com:${hash}`)).toBe(0);
    expect(() => seedUsers(db, 'bo@example.com:plain')).toThrow(/user:hash/);
  });
});

describe('items', () => {
  const add = (body: object) => req('POST', '/api/items', { category: 'konserves', date_type: 'best_before', ...body });

  it('creates with defaults and normalises a month date', async () => {
    const r = await add({ name: 'Hakkede tomater', quantity: 4, expiry_date: '2028-12-01', date_precision: 'month' });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ location: 'forrådskammer', expiry_date: '2028-12-31', status: 'active', quantity: 4, needs_review: false });
    expect(r.body.item.created_by).toBeTruthy();
  });

  it('rejects bad input with a Danish message', async () => {
    const r = await add({ name: '', expiry_date: '2027-02-30' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('invalid');
  });

  it('puts five batches in the right overview sections', async () => {
    await add({ name: 'Mælk', category: 'køl', date_type: 'use_by', expiry_date: '2026-12-23' });
    await add({ name: 'Rugbrød', date_type: 'use_by', expiry_date: '2026-12-21' });
    await add({ name: 'Pasta', expiry_date: '2027-05-01' });
    await add({ name: 'Bønner', expiry_date: '2029-01-01' });
    const salt = (await add({ name: 'Salt', date_type: 'none' })).body.item;
    const flagged = (await add({ name: 'Vand', expiry_date: '2027-01-15' })).body.item;
    db.$client.prepare('UPDATE items SET needs_review = 1 WHERE id = ?').run(flagged.id);

    const { body } = await req('GET', '/api/overview');
    const names = Object.fromEntries(body.sections.map((s: { key: string; items: { name: string }[] }) => [s.key, s.items.map((i) => i.name)]));
    expect(names).toEqual({ review: ['Vand'], expired: ['Rugbrød'], soon: ['Mælk'], six_months: ['Pasta'], rest: ['Bønner', 'Salt'] });
    expect(body.sections.map((s: { title: string }) => s.title)).toEqual(['Skal tjekkes', 'Udløbet', 'Brug snart', 'Inden for 6 måneder', 'Resten']);
    expect(salt.expiry_date).toBeNull();
  });

  it('consumes one at a time and closes the batch at zero; undo reopens it', async () => {
    const item = (await add({ name: 'Majs', quantity: 2, expiry_date: '2028-01-01' })).body.item;
    expect((await req('POST', `/api/items/${item.id}/consume`, {})).body.item.quantity).toBe(1);
    const last = (await req('POST', `/api/items/${item.id}/consume`, { count: 1 })).body.item;
    expect(last).toMatchObject({ quantity: 0, status: 'consumed' });
    expect(last.closed_at).toBeTruthy();
    expect((await req('GET', '/api/items')).body.items).toHaveLength(0);
    const undone = (await req('PATCH', `/api/items/${item.id}`, { quantity: 1, status: 'active' })).body.item;
    expect(undone).toMatchObject({ quantity: 1, status: 'active', closed_at: null });
  });

  it('discards, duplicates, edits and searches', async () => {
    const item = (await add({ name: 'Kikærter', brand: 'Coop', expiry_date: '2028-01-01' })).body.item;
    const copy = (await req('POST', `/api/items/${item.id}/duplicate`)).body.item;
    expect(copy.id).not.toBe(item.id);
    expect(copy.name).toBe('Kikærter');
    const edited = (await req('PATCH', `/api/items/${copy.id}`, { expiry_date: '2029-03-01', date_precision: 'month' })).body.item;
    expect(edited.expiry_date).toBe('2029-03-31');
    expect((await req('POST', `/api/items/${item.id}/discard`)).body.item.status).toBe('discarded');
    expect((await req('GET', '/api/items?q=coop')).body.items.map((i: { id: string }) => i.id)).toEqual([copy.id]);
    expect((await req('GET', '/api/items?status=discarded')).body.items).toHaveLength(1);
    expect((await req('GET', '/api/items/nope')).status).toBe(404);
    const log = db.$client.prepare('SELECT action, user_id FROM audit_log ORDER BY id').all() as { action: string; user_id: string }[];
    expect(log.map((l) => l.action)).toEqual(['item.create', 'item.duplicate', 'item.update', 'item.discard']);
    expect(log.every((l) => l.user_id)).toBe(true);
  });

  it('settings change the thresholds and the default location', async () => {
    const s = (await req('PATCH', '/api/settings', { use_by_soon_days: 7, default_location: 'kælder' })).body.settings;
    expect(s).toMatchObject({ use_by_soon_days: 7, best_before_soon_days: 60, default_location: 'kælder' });
    expect((await add({ name: 'Øl', date_type: 'use_by', expiry_date: '2026-12-27' })).body.item.location).toBe('kælder');
    const { body } = await req('GET', '/api/overview');
    expect(body.sections.find((x: { key: string }) => x.key === 'soon').items).toHaveLength(1);
  });
});

describe('requests from elsewhere and the web app', () => {
  it('refuses a cross-site POST', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/items', headers: { cookie, origin: 'https://evil.example', host: 'localhost' }, payload: {} });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe('cross_site');
  });
  it('serves index.html for client routes and 404 JSON for unknown API paths', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'sk-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Shelfkeeper</title>');
    writeFileSync(join(dir, 'assets', 'a.js'), 'console.log(1)');
    const web = await buildApp({ db, config: { webDir: dir, trustProxy: false, timeZone: 'UTC' } });
    expect((await web.inject('/')).body).toContain('Shelfkeeper');
    expect((await web.inject('/lager')).body).toContain('Shelfkeeper');
    const js = await web.inject('/assets/a.js');
    expect(js.headers['content-type']).toMatch(/javascript/);
    expect(js.headers['cache-control']).toMatch(/immutable/);
    expect((await web.inject('/assets/missing.js')).statusCode).toBe(404);
    expect((await web.inject({ url: '/api/nope', headers: { cookie } })).statusCode).toBe(404);
    await web.close();
  });
});
