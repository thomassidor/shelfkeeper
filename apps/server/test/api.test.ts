import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openSignIns, openUsers, type Users } from '../src/auth.ts';
import { openDb, type Db } from '../src/db/index.ts';
import { createSessions } from 'keeperkit/auth';

const today = '2026-12-21';
let db: Db;
let app: FastifyInstance;
let users: Users;
let cookie = '';

async function req(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  const res = await app.inject({ method, url, payload: payload as object, headers: cookie ? { cookie } : {} });
  return { status: res.statusCode, body: res.json(), res };
}

beforeEach(async () => {
  db = openDb(':memory:');
  users = openUsers(db, { secret: 'test-secret-'.repeat(4), trustProxy: false });
  await users.add({ name: 'Anna', login: 'Anna@Example.com', password: 'hemmelig-kode', role: 'admin' });
  app = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: false }), config: { webDir: '', trustProxy: false, timeZone: 'UTC', dataDir: '' }, today: () => today });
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
  it('checks the route that answers, however the address is written', async () => {
    const made = await req('POST', '/api/items', { name: 'Bønner', category: 'konserves', date_type: 'none' });
    cookie = '';
    for (const url of ['/%61pi/items', '/a%70i/overview', '/%61%70%69/settings', `/%61pi/items/${made.body.item.id}`, '/%61pi/preparedness', '/%61pi/nothing', '/%70hotos/00000000-0000-0000-0000-000000000000']) {
      expect((await req('GET', url)).status, url).toBe(401);
    }
    expect((await req('PATCH', '/%61pi/settings', { notify_time: '03:33' })).status).toBe(401);
    expect((await req('GET', '/%61pi/health')).status).toBe(200);
  });
  it('every API and photo route but sign-in and health needs a session', async () => {
    cookie = '';
    const routes: [string, string][] = [
      ['GET', '/api/me'], ['GET', '/api/users'], ['POST', '/api/users'], ['POST', '/api/users/1/setup-code'], ['POST', '/api/auth/password'], ['POST', '/api/auth/logout'],
      ['GET', '/api/items'], ['POST', '/api/items'], ['GET', '/api/items/x'], ['PATCH', '/api/items/x'], ['POST', '/api/items/x/consume'], ['POST', '/api/items/x/discard'], ['POST', '/api/items/x/duplicate'],
      ['POST', '/api/captures'], ['GET', '/photos/x'], ['HEAD', '/api/items'], ['GET', '/api/overview'], ['GET', '/api/preparedness'],
      ['GET', '/api/push'], ['POST', '/api/push/subscribe'], ['DELETE', '/api/push/subscribe'], ['POST', '/api/push/test'], ['GET', '/api/settings'], ['PATCH', '/api/settings'],
    ];
    for (const [method, url] of routes) expect((await app.inject({ method: method as 'GET', url })).statusCode, `${method} ${url}`).toBe(401);
  });
  it('sets a 90-day httpOnly cookie and refuses a wrong password', async () => {
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'hemmelig-kode' } });
    expect(String(ok.headers['set-cookie'])).toMatch(/HttpOnly/);
    expect(String(ok.headers['set-cookie'])).toMatch(/Max-Age=7776000/);
    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'forkert' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('wrong_credentials');
  });
  it('a session in use gets a fresh cookie once a day, so it lasts 90 days from the last visit', async () => {
    expect((await req('GET', '/api/items')).res.headers['set-cookie']).toBeUndefined();
    // Anna's session, as if it was made two days ago (88 of its 90 days left)
    const [subject, , version] = cookie.split('=')[1]!.split('.');
    const old = createSessions({ secret: 'test-secret-'.repeat(4), cookieName: 'sk_session' }).issue({ headers: {}, socket: {} } as never, { subject: subject!, version: Number(version), days: 88 });
    const r = await app.inject({ url: '/api/items', headers: { cookie: old.split(';')[0]! } });
    expect(r.statusCode).toBe(200);
    expect(String(r.headers['set-cookie'])).toMatch(/^sk_session=.*Max-Age=7776000/);
  });
  it('a session used every day still ends, a year after signing in', async () => {
    const day = 24 * 60 * 60 * 1000;
    const signedIn = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: signedIn });
    try {
      let days = 0;
      for (; days < 500; days++) {
        vi.setSystemTime(signedIn + days * (day + 1000));
        const { status, res } = await req('GET', '/api/items');
        if (status === 401) break;
        const renewed = res.headers['set-cookie'];
        if (renewed) cookie = String(renewed).split(';')[0]!;
      }
      expect(days).toBeGreaterThanOrEqual(364);
      expect(days).toBeLessThanOrEqual(366);
    } finally {
      vi.useRealTimers();
    }
  });
  it('behind the proxy, wrong tries count per visitor, whatever X-Forwarded-For they send', async () => {
    const papp = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: true }), config: { webDir: '', trustProxy: true, timeZone: 'UTC', dataDir: '' }, today: () => today });
    const login = (password: string, xff: string) =>
      papp.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': xff }, payload: { email: 'anna@example.com', password } });
    expect((await login('forkert', '203.0.113.5')).statusCode).toBe(401);
    // the same visitor, with a made-up address in front of the one the proxy added
    expect((await login('hemmelig-kode', '198.51.100.1, 203.0.113.5')).statusCode).toBe(429);
    expect((await login('hemmelig-kode', '203.0.113.6')).statusCode).toBe(200);
    await papp.close();
  });
  it('password checks take turns: one address sending many at once is told to try again, in Danish', async () => {
    const tries = await Promise.all(Array.from({ length: 4 }, () =>
      app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '203.0.113.9', payload: { email: 'anna@example.com', password: 'forkert' } })));
    const busy = tries.filter((r) => r.statusCode === 503);
    expect(busy.length).toBeGreaterThanOrEqual(2);
    expect(busy[0]!.json().error).toMatchObject({ code: 'busy', message: 'For mange logins på én gang. Prøv igen om et øjeblik.' });
  });
  it('the default admin, whose login is no e-mail, signs in with the password they chose', async () => {
    await users.add({ name: 'Admin', login: 'admin', password: 'hemmelig-kode', role: 'admin' });
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'Admin', password: 'hemmelig-kode' } })).statusCode).toBe(200);
  });
  it('logout clears the cookie', async () => {
    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(String(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
  });
  it('first use: the admin signs in with a setup code and must choose a password first', async () => {
    const setup = await users.ensureAdmin({ login: 'bo@example.com', name: 'Admin' });
    expect(setup).toBeNull(); // Anna is an admin with a password already
    const fresh = openDb(':memory:');
    const freshUsers = openUsers(fresh, { secret: 'another-secret-'.repeat(3), trustProxy: false });
    const first = await freshUsers.ensureAdmin({ login: 'bo@example.com', name: 'Admin' });
    expect(first?.setupCode).toBeTruthy();
    const fapp = await buildApp({ db: fresh, users: freshUsers, signIns: openSignIns({ secret: 'another-secret-'.repeat(3), trustProxy: false }), config: { webDir: '', trustProxy: false, timeZone: 'UTC', dataDir: '' } });

    const ok = await fapp.inject({ method: 'POST', url: '/api/auth/setup', payload: { code: first!.setupCode.toUpperCase() } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.mustSetPassword).toBe(true);
    const c = String(ok.headers['set-cookie']).split(';')[0]!;

    const blocked = await fapp.inject({ url: '/api/items', headers: { cookie: c } });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('must_set_password');
    expect((await fapp.inject({ url: '/api/me', headers: { cookie: c } })).json().user.login).toBe('bo@example.com');

    const short = await fapp.inject({ method: 'POST', url: '/api/auth/password', headers: { cookie: c }, payload: { password: 'kort' } });
    expect(short.statusCode).toBe(400);
    const set = await fapp.inject({ method: 'POST', url: '/api/auth/password', headers: { cookie: c }, payload: { password: 'en-lang-kode-1' } });
    expect(set.statusCode).toBe(200);
    expect(set.json().user.mustSetPassword).toBe(false);
    const c2 = String(set.headers['set-cookie']).split(';')[0]!;
    expect((await fapp.inject({ url: '/api/items', headers: { cookie: c2 } })).statusCode).toBe(200);
    // The setup session and the code are spent.
    expect((await fapp.inject({ url: '/api/items', headers: { cookie: c } })).statusCode).toBe(401);
    expect((await fapp.inject({ method: 'POST', url: '/api/auth/setup', payload: { code: first!.setupCode } })).statusCode).toBe(401);
    expect(await freshUsers.ensureAdmin({ login: 'bo@example.com' })).toBeNull();
    await fapp.close();
  });
  it('the admin adds household members with a setup code; members cannot', async () => {
    const r = await req('POST', '/api/users', { name: 'Bo', login: 'Bo@Example.com' });
    expect(r.status).toBe(201);
    expect(r.body.setupCode).toMatch(/^\w{4}-\w{4}-\w{4}$/);
    expect(r.body.user).toMatchObject({ login: 'bo@example.com', role: 'member', hasPassword: false });
    const dup = await req('POST', '/api/users', { name: 'Bo igen', login: 'bo@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toEqual({ code: 'conflict', message: 'Der findes allerede en bruger med den e-mail' });
    const list = (await req('GET', '/api/users')).body.users;
    expect(list.map((u: { login: string }) => u.login)).toEqual(['anna@example.com', 'bo@example.com']);
    expect(JSON.stringify(list)).not.toMatch(/hash|secret/i);
    const again = await req('POST', `/api/users/${r.body.user.id}/setup-code`);
    expect(again.body.setupCode).not.toBe(r.body.setupCode);

    await users.setPassword(r.body.user.id, 'bos-egen-kode');
    const bo = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'bo@example.com', password: 'bos-egen-kode' } });
    cookie = String(bo.headers['set-cookie']).split(';')[0]!;
    expect((await req('GET', '/api/users')).status).toBe(403);
    expect((await req('GET', '/api/items')).status).toBe(200);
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
    const names = Object.fromEntries(body.sections.map((s: { key: string; products: { name: string }[] }) => [s.key, s.products.map((p) => p.name)]));
    expect(names).toEqual({ review: ['Vand'], expired: ['Rugbrød'], still_good: [], soon: ['Mælk'], six_months: ['Pasta'], rest: ['Bønner', 'Salt'] });
    expect(body.sections.map((s: { title: string }) => s.title)).toEqual(['Skal tjekkes', 'Udløbet', 'Over datoen, nok gode endnu', 'Brug snart', 'Inden for 6 måneder', 'Resten']);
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

  it('groups batches of one product, oldest first, in the section of the oldest', async () => {
    const newer = (await add({ name: 'Hvide bønner', quantity: 1, expiry_date: '2027-03-02' })).body.item;
    const older = (await add({ name: 'hvide bønner ', quantity: 3, expiry_date: '2027-01-14' })).body.item;
    await add({ name: 'Majs', barcode: '5701', expiry_date: '2028-01-01' });
    await add({ name: 'Majs, søde', barcode: '5701', expiry_date: '2027-12-01' });
    const flagged = (await add({ name: 'Hvide bønner', expiry_date: '2027-08-01' })).body.item;
    db.$client.prepare('UPDATE items SET needs_review = 1 WHERE id = ?').run(flagged.id);

    const { body } = await req('GET', '/api/overview');
    const at = (key: string) => body.sections.find((s: { key: string }) => s.key === key).products;
    const beans = at('soon')[0];
    expect(beans).toMatchObject({ key: 'n:hvide bønner', quantity: 4 });
    expect(beans.batches.map((b: { id: string }) => b.id)).toEqual([older.id, newer.id]);
    expect(at('review').map((p: { batches: { id: string }[] }) => p.batches[0]!.id)).toEqual([flagged.id]);
    expect(at('rest').map((p: { key: string; batches: unknown[] }) => [p.key, p.batches.length])).toEqual([['b:5701', 2]]);
  });

  it('discards one unit at a time, or the whole batch', async () => {
    const item = (await add({ name: 'Kokosmælk', quantity: 2, expiry_date: '2027-01-01' })).body.item;
    expect((await req('POST', `/api/items/${item.id}/discard`, { count: 1 })).body.item).toMatchObject({ quantity: 1, status: 'active' });
    expect((await req('POST', `/api/items/${item.id}/discard`, { count: 1 })).body.item).toMatchObject({ quantity: 0, status: 'discarded' });
    const other = (await add({ name: 'Ris', quantity: 3, expiry_date: '2027-01-01' })).body.item;
    expect((await req('POST', `/api/items/${other.id}/discard`)).body.item).toMatchObject({ quantity: 0, status: 'discarded' });
    expect((await req('POST', `/api/items/${other.id}/discard`, { count: 0 })).status).toBe(400);
    const log = db.$client.prepare("SELECT detail FROM audit_log WHERE action = 'item.discard' ORDER BY id").all() as { detail: string }[];
    expect(log.map((l) => JSON.parse(l.detail))).toEqual([{ count: 1, from: 2, to: 1 }, { count: 1, from: 1, to: 0 }, { quantity: 3 }]);
  });

  it('discards, duplicates and edits', async () => {
    const item = (await add({ name: 'Kikærter', brand: 'Coop', expiry_date: '2028-01-01' })).body.item;
    const copy = (await req('POST', `/api/items/${item.id}/duplicate`)).body.item;
    expect(copy.id).not.toBe(item.id);
    expect(copy.name).toBe('Kikærter');
    const edited = (await req('PATCH', `/api/items/${copy.id}`, { expiry_date: '2029-03-01', date_precision: 'month' })).body.item;
    expect(edited.expiry_date).toBe('2029-03-31');
    expect((await req('POST', `/api/items/${item.id}/discard`)).body.item.status).toBe('discarded');
    expect((await req('GET', '/api/items')).body.items.map((i: { id: string }) => i.id)).toEqual([copy.id]);
    expect((await req('GET', '/api/items/nope')).status).toBe(404);
    const log = db.$client.prepare('SELECT action, user_id FROM audit_log ORDER BY id').all() as { action: string; user_id: string }[];
    expect(log.map((l) => l.action)).toEqual(['item.create', 'item.duplicate', 'item.update', 'item.discard']);
    expect(log.every((l) => l.user_id)).toBe(true);
  });

  it('lists the active batches, by category and place', async () => {
    const list = async (query: string) => (await req('GET', `/api/items${query}`)).body.items.map((i: { name: string }) => i.name);
    await add({ name: 'Majs', expiry_date: '2028-01-01', location: 'kælder' });
    await add({ name: 'Ris', category: 'tørvarer', expiry_date: '2027-01-01', location: 'kælder' });
    await add({ name: 'Skyr', category: 'køl', expiry_date: '2026-12-01', location: 'køleskab' });
    expect(await list('')).toEqual(['Skyr', 'Ris', 'Majs']);
    // the app sends both, only the chosen ones filled in
    expect(await list('?location=k%C3%A6lder')).toEqual(['Ris', 'Majs']);
    expect(await list('?category=konserves&location=k%C3%A6lder')).toEqual(['Majs']);
    expect((await req('GET', '/api/items?location=garagen')).status).toBe(400);
  });

  it('has no address for reading a capture: the batch itself says how far it is', async () => {
    const item = (await add({ name: 'Majs', expiry_date: '2028-01-01' })).body.item;
    expect((await req('GET', `/api/captures/${item.id}`)).status).toBe(404);
    expect((await req('GET', `/api/items/${item.id}`)).body.item).toMatchObject({ id: item.id, capture_status: null });
  });

  it('settings change the thresholds and the default location', async () => {
    const s = (await req('PATCH', '/api/settings', { use_by_soon_days: 7, default_location: 'kælder' })).body.settings;
    expect(s).toMatchObject({ use_by_soon_days: 7, best_before_soon_days: 60, default_location: 'kælder' });
    expect((await add({ name: 'Øl', date_type: 'use_by', expiry_date: '2026-12-27' })).body.item.location).toBe('kælder');
    const { body } = await req('GET', '/api/overview');
    expect(body.sections.find((x: { key: string }) => x.key === 'soon').products).toHaveLength(1);
    const bad = await req('PATCH', '/api/settings', { use_by_soon_days: 99 });
    expect([bad.status, bad.body.error.message]).toEqual([400, 'Ugyldige data. For stor: forventede tal havde <= 60']);
  });
});

describe('preparedness', () => {
  const add = (body: object) => req('POST', '/api/items', { category: 'konserves', date_type: 'best_before', expiry_date: '2028-01-01', ...body });

  it('the family is a setting, checked whole; a bad birth month is refused in Danish', async () => {
    expect((await req('GET', '/api/settings')).body.settings.family).toMatchObject({ adults: 0, children: [], days: 3 });
    const family = { adults: 2, children: [{ name: 'Ida', born: '2025-06' }], pets: true, meals: 'warm', diet: 'ingen', days: 3 };
    expect((await req('PATCH', '/api/settings', { family })).body.settings.family).toEqual(family);
    const bad = await req('PATCH', '/api/settings', { family: { ...family, children: [{ name: 'Ida', born: '2025-13' }] } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).toContain('Fødselsmåned');
  });

  it('compares the stock with the targets for the family, and keeps what is ticked off', async () => {
    await req('PATCH', '/api/settings', { family: { adults: 2, children: [{ name: '', born: '2025-06' }], pets: false, meals: 'warm', diet: 'ingen', days: 3 }, preparedness_checked: ['fm-radio'] });
    await add({ name: 'Kildevand', category: 'vand', unit_size: '1,5 L', quantity: 6 });
    await add({ name: 'Hakkede tomater', unit_size: '400 g', quantity: 4, supply_group: 'grøntsager' });
    await add({ name: 'Hakket spinat', unit_size: '450 g', location: 'fryser', supply_group: 'grøntsager' });
    await add({ name: 'Noget', category: 'andet' });
    const { body } = await req('GET', '/api/preparedness');
    expect(body.report.targets).toMatchObject({ persons: 3, water: 27 });
    const g = (k: string) => body.report.groups.find((x: { group: string }) => x.group === k);
    expect(g('vand')).toMatchObject({ target: 27, have: 9 });
    expect(g('grøntsager')).toMatchObject({ target: 4500, have: 1600 });
    expect(body.report.coldCount).toBe(1);
    expect(body.report.unsorted.map((p: { name: string }) => p.name)).toEqual(['Noget']);
    expect(body.checklist.flatMap((s: { items: { id: string }[] }) => s.items.map((i) => i.id))).toContain('diapers');
    expect(body.checked).toEqual(['fm-radio']);
  });

  it('the group is kept with the barcode, for the next one of it', async () => {
    const r = await add({ name: 'Bønner', barcode: '5701234567890', unit_size: '400 g', supply_group: 'proteiner' });
    expect(r.body.item.supply_group).toBe('proteiner');
    await req('PATCH', `/api/items/${r.body.item.id}`, { supply_group: 'grøntsager' });
    const known = db.$client.prepare('SELECT supply_group FROM products WHERE barcode = ?').get('5701234567890') as { supply_group: string };
    expect(known.supply_group).toBe('grøntsager');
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
    const web = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: false }), config: { webDir: dir, trustProxy: false, timeZone: 'UTC', dataDir: '' } });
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
