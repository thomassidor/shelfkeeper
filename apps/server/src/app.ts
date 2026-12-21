// The HTTP server: the JSON API under /api, and in production the built web app.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { ConsumeBody, ItemCreate, ItemPatch, ItemQuery, LoginBody, SettingsPatch, todayIn } from '@shelfkeeper/shared';
import { ZodError, type ZodType } from 'zod';
import { checkRequest } from 'keeperkit/http';
import { createLoginLimiter, SESSION_COOKIE, SESSION_DAYS, login, logout, sessionUser, type SessionUser } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import { ApiFailure } from './errors.ts';
import { buildOverview, consumeItem, createItem, discardItem, duplicateItem, getItem, listItems, updateItem } from './items.ts';
import { getSettings, updateSettings } from './settings.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
  }
}

export interface AppOptions {
  db: Db;
  config: Pick<Config, 'webDir' | 'trustProxy' | 'timeZone'>;
  logger?: boolean;
  /** For tests: a fixed "today". */
  today?: () => string;
}

const parse = <T extends ZodType>(schema: T, value: unknown) => schema.parse(value ?? {}) as ReturnType<T['parse']>;
const PUBLIC_API = new Set(['/api/auth/login', '/api/health']);

export async function buildApp({ db, config, logger = false, today }: AppOptions) {
  const app = Fastify({ logger, trustProxy: config.trustProxy, bodyLimit: 1_000_000 });
  const todayNow = today ?? (() => todayIn(config.timeZone));
  const limiter = createLoginLimiter();

  await app.register(cookie);
  app.decorateRequest('user', null);

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ApiFailure) return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first?.path.length ? `${first.path.join('.')}: ` : '';
      return reply.status(400).send({ error: { code: 'invalid', message: `Ugyldige data. ${where}${first?.message ?? ''}`.trim() } });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    return reply.status(status).send({ error: { code: status >= 500 ? 'server_error' : 'bad_request', message: status >= 500 ? 'Der skete en fejl på serveren' : 'Forkert forespørgsel' } });
  });

  // Every /api route but login and health needs a session.
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0]!;
    if (!path.startsWith('/api/') && !path.startsWith('/photos/')) return;
    const refused = checkRequest(req.raw, { trustProxy: config.trustProxy });
    if (refused) return reply.status(403).send({ error: { code: 'cross_site', message: 'Forespørgsler fra andre sider afvises' } });
    req.user = sessionUser(db, req.cookies[SESSION_COOKIE]);
    if (!req.user && !PUBLIC_API.has(path)) {
      return reply.status(401).send({ error: { code: 'unauthorized', message: 'Du er ikke logget ind' } });
    }
  });

  const user = (req: FastifyRequest) => req.user!;
  const setCookie = (req: FastifyRequest, reply: FastifyReply, token: string, maxAge: number) =>
    reply.setCookie(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge });

  app.get('/api/health', async () => ({ ok: true }));

  app.post('/api/auth/login', async (req, reply) => {
    const wait = Math.ceil(limiter.wait(req.ip) / 1000);
    if (wait > 0) throw new ApiFailure(429, 'too_many_attempts', `For mange forkerte forsøg. Prøv igen om ${wait} s.`);
    const body = parse(LoginBody, req.body);
    const result = await login(db, body.email, body.password);
    if (!result) {
      limiter.fail(req.ip);
      throw new ApiFailure(401, 'wrong_credentials', 'Forkert e-mail eller adgangskode');
    }
    limiter.ok(req.ip);
    setCookie(req, reply, result.token, SESSION_DAYS * 86_400);
    return { user: result.user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    logout(db, req.cookies[SESSION_COOKIE]);
    setCookie(req, reply, '', 0);
    return { ok: true };
  });

  app.get('/api/me', async (req) => ({ user: user(req) }));

  app.get('/api/items', async (req) => ({ items: listItems(db, parse(ItemQuery, req.query)), today: todayNow() }));

  app.post('/api/items', async (req, reply) => {
    const item = createItem(db, user(req).id, parse(ItemCreate, req.body), getSettings(db));
    return reply.status(201).send({ item });
  });

  app.get<{ Params: { id: string } }>('/api/items/:id', async (req) => ({ item: getItem(db, req.params.id) }));

  app.patch<{ Params: { id: string } }>('/api/items/:id', async (req) => ({
    item: updateItem(db, user(req).id, req.params.id, parse(ItemPatch, req.body)),
  }));

  app.post<{ Params: { id: string } }>('/api/items/:id/consume', async (req) => ({
    item: consumeItem(db, user(req).id, req.params.id, parse(ConsumeBody, req.body).count),
  }));

  app.post<{ Params: { id: string } }>('/api/items/:id/discard', async (req) => ({ item: discardItem(db, user(req).id, req.params.id) }));

  app.post<{ Params: { id: string } }>('/api/items/:id/duplicate', async (req, reply) =>
    reply.status(201).send({ item: duplicateItem(db, user(req).id, req.params.id) }),
  );

  app.get('/api/overview', async () => buildOverview(listItems(db, { status: 'active' }), todayNow(), getSettings(db)));

  app.get('/api/settings', async () => ({ settings: getSettings(db) }));
  app.patch('/api/settings', async (req) => ({ settings: updateSettings(db, parse(SettingsPatch, req.body)) }));

  app.all('/api/*', async () => {
    throw new ApiFailure(404, 'not_found', 'Findes ikke');
  });

  // The web app: files as they are, and index.html for every other path (client-side routes).
  if (config.webDir && existsSync(join(config.webDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      index: false,
      setHeaders: (res, path) => {
        // Hashed assets never change; everything else is checked each time.
        res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.get('/', (_req, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'));
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET' || req.url.startsWith('/api/') || req.url.startsWith('/assets/')) {
        return reply.status(404).send({ error: { code: 'not_found', message: 'Findes ikke' } });
      }
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    });
  }

  return app;
}
