// The security headers, on every kind of answer.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { openSignIns, openUsers } from '../src/auth.ts';
import { openDb } from '../src/db/index.ts';

let app: FastifyInstance;
let webDir: string;

beforeEach(async () => {
  webDir = mkdtempSync(join(tmpdir(), 'shelfkeeper-web-'));
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><title>Shelfkeeper</title>');
  writeFileSync(join(webDir, 'sw.js'), '// service worker');
  writeFileSync(join(webDir, 'assets', 'index-abc.js'), '// app');
  const db = openDb(':memory:');
  const users = openUsers(db, { secret: 'test-secret-'.repeat(4), trustProxy: false });
  app = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: false }), config: { webDir, trustProxy: false, timeZone: 'UTC', dataDir: '' } });
});
afterEach(async () => {
  await app.close();
  rmSync(webDir, { recursive: true, force: true });
});

const directives = (csp: unknown) => new Map(String(csp).split('; ').map((d) => [d.split(' ')[0]!, d.split(' ').slice(1)]));

describe('security headers', () => {
  it.each([
    ['the page', '/', 200],
    ['a client-side route', '/lager', 200],
    ['the service worker', '/sw.js', 200],
    ['an asset', '/assets/index-abc.js', 200],
    ['a missing asset', '/assets/nothing.js', 404],
    ['the API', '/api/health', 200],
    ['a refusal without a session', '/api/items', 401],
    ['a photo without a session', '/photos/00000000-0000-0000-0000-000000000000', 401],
  ])('are sent with %s', async (_what, url, status) => {
    const res = await app.inject({ method: 'GET', url });
    expect(res.statusCode).toBe(status);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(directives(res.headers['content-security-policy']).get('default-src')).toEqual(["'none'"]);
  });

  it('are sent with a request that fails', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{' });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allow the camera, its photos, the service worker and the manifest, and nothing inline or from elsewhere', async () => {
    const csp = directives((await app.inject({ method: 'GET', url: '/' })).headers['content-security-policy']);
    expect(csp.get('img-src')).toEqual(["'self'", 'blob:']);
    expect(csp.get('media-src')).toContain('mediastream:');
    for (const d of ['script-src', 'style-src', 'font-src', 'connect-src', 'worker-src', 'manifest-src', 'form-action']) expect(csp.get(d), d).toEqual(["'self'"]);
    for (const d of ['base-uri', 'frame-ancestors']) expect(csp.get(d), d).toEqual(["'none'"]);
  });
});
