// The HTTP server: the JSON API under /api, and in production the built web app.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { ConsumeBody, ItemCreate, ItemPatch, ItemQuery, LoginBody, PasswordBody, SettingsPatch, SetupCodeBody, todayIn, UserCreate, type PublicUser } from '@shelfkeeper/shared';
import { ZodError, type ZodType } from 'zod';
import { checkRequest } from 'keeperkit/http';
import { createLoginLimiter, type User, type Users } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import { ApiFailure } from './errors.ts';
import { buildOverview, consumeItem, createItem, discardItem, duplicateItem, getItem, listItems, updateItem } from './items.ts';
import { getSettings, updateSettings } from './settings.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export interface AppOptions {
  db: Db;
  users: Users;
  config: Pick<Config, 'webDir' | 'trustProxy' | 'timeZone'>;
  logger?: boolean;
  /** For tests: a fixed "today". */
  today?: () => string;
}

const parse = <T extends ZodType>(schema: T, value: unknown) => schema.parse(value ?? {}) as ReturnType<T['parse']>;
const PUBLIC_API = new Set(['/api/auth/login', '/api/auth/setup', '/api/health']);
// While a user signed in with a setup code still has to choose a password, these are all they may use.
const SETUP_API = new Set(['/api/me', '/api/auth/password', '/api/auth/logout']);

export const publicUser = (u: User): PublicUser => ({
  id: u.id,
  name: u.name,
  login: u.login,
  role: u.role,
  hasPassword: u.hasPassword,
  hasSetupCode: u.hasSetupCode,
  setupExpiresAt: u.setupExpiresAt,
  mustSetPassword: u.mustSetPassword,
  disabled: Boolean(u.disabledAt),
});

/** keeperkit throws errors with an HTTP status and an English message; the API speaks Danish. */
function userFailure(e: unknown): never {
  const status = (e as { status?: number }).status;
  if (status === 409) throw new ApiFailure(409, 'conflict', 'Der findes allerede en bruger med den e-mail');
  if (status === 404) throw new ApiFailure(404, 'not_found', 'Brugeren findes ikke');
  if (status === 400) throw new ApiFailure(400, 'invalid', 'Ugyldige data');
  throw e;
}

export async function buildApp({ db, users, config, logger = false, today }: AppOptions) {
  const app = Fastify({ logger, trustProxy: config.trustProxy, bodyLimit: 1_000_000 });
  const todayNow = today ?? (() => todayIn(config.timeZone));
  const limiter = createLoginLimiter();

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
    req.user = users.fromRequest(req.raw);
    if (!req.user && !PUBLIC_API.has(path)) {
      return reply.status(401).send({ error: { code: 'unauthorized', message: 'Du er ikke logget ind' } });
    }
    if (req.user?.mustSetPassword && !SETUP_API.has(path) && !PUBLIC_API.has(path)) {
      return reply.status(403).send({ error: { code: 'must_set_password', message: 'Vælg en adgangskode først' } });
    }
  });

  const user = (req: FastifyRequest) => req.user!;
  const admin = (req: FastifyRequest) => {
    if (req.user?.role !== 'admin') throw new ApiFailure(403, 'forbidden', 'Kun for administratorer');
    return req.user;
  };
  const tooMany = (req: FastifyRequest) => {
    const wait = Math.ceil(limiter.wait(req.ip) / 1000);
    if (wait > 0) throw new ApiFailure(429, 'too_many_attempts', `For mange forkerte forsøg. Prøv igen om ${wait} s.`);
  };

  app.get('/api/health', async () => ({ ok: true }));

  app.post('/api/auth/login', async (req, reply) => {
    tooMany(req);
    const body = parse(LoginBody, req.body);
    const user = await users.signInWithPassword(body.email, body.password);
    if (!user) {
      limiter.fail(req.ip);
      throw new ApiFailure(401, 'wrong_credentials', 'Forkert e-mail eller adgangskode');
    }
    limiter.ok(req.ip);
    reply.header('set-cookie', users.cookieFor(req.raw, user));
    return { user: publicUser(user) };
  });

  // A one-time setup code: signs in only to choose a password.
  app.post('/api/auth/setup', async (req, reply) => {
    tooMany(req);
    const user = await users.signInWithSetupCode(parse(SetupCodeBody, req.body).code);
    if (!user) {
      limiter.fail(req.ip);
      throw new ApiFailure(401, 'wrong_code', 'Koden er forkert eller udløbet');
    }
    limiter.ok(req.ip);
    reply.header('set-cookie', users.cookieFor(req.raw, user));
    return { user: publicUser(user) };
  });

  app.post('/api/auth/password', async (req, reply) => {
    const me = user(req);
    const { password } = parse(PasswordBody, req.body);
    await users.setPassword(me.id, password).catch(userFailure);
    const signedIn = me.login ? await users.signInWithPassword(me.login, password) : null;
    if (!signedIn) throw new ApiFailure(500, 'server_error', 'Adgangskoden er gemt, men log ind igen');
    reply.header('set-cookie', users.cookieFor(req.raw, signedIn));
    return { user: publicUser(signedIn) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    reply.header('set-cookie', users.clearCookie(req.raw));
    return { ok: true };
  });

  app.get('/api/me', async (req) => ({ user: publicUser(user(req)) }));

  // The household: the admin adds people, each with a one-time code to choose a password.
  app.get('/api/users', async (req) => {
    admin(req);
    return { users: users.list().map(publicUser) };
  });

  app.post('/api/users', async (req, reply) => {
    const by = admin(req);
    const body = parse(UserCreate, req.body);
    const added = await users.add({ name: body.name, login: body.login, role: body.role, setup: true }, by.actor).catch(userFailure);
    return reply.status(201).send({ user: publicUser(added.user), setupCode: added.setupCode, expiresAt: added.expiresAt });
  });

  app.post<{ Params: { id: string } }>('/api/users/:id/setup-code', async (req) => {
    admin(req);
    const issued = (() => {
      try {
        return users.issueSetupCode(Number(req.params.id));
      } catch (e) {
        return userFailure(e);
      }
    })();
    return { user: publicUser(issued.user), setupCode: issued.setupCode, expiresAt: issued.expiresAt };
  });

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
