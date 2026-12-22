// The HTTP server: the JSON API under /api, and in production the built web app.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { CaptureFields, checklist, ConsumeBody, MAX_DATES, PHOTO_KINDS, type PhotoKind, PushEndpointBody, PushSubscriptionBody, DiscardBody, ItemCreate, ItemPatch, ItemQuery, LoginBody, PasswordBody, preparednessReport, ReadingBody, isTimeZone, SettingsPatch, SetupCodeBody, todayIn, UserCreate, type Item, type PublicUser } from '@shelfkeeper/shared';
import { z, ZodError, type ZodType } from 'zod';
import { checkRequest } from 'keeperkit/http';
import { FIRST_ADMIN, type SignInLimit, type User, type Users } from './auth.ts';
import type { Config } from './config.ts';
import type { Db } from './db/index.ts';
import { ApiFailure } from './errors.ts';
import { buildOverview, consumeItem, createCaptureItem, createItem, discardItem, duplicateItem, getItem, itemsOfCapture, listItems, updateItem } from './items.ts';
import { readPhoto, removePhoto, storePhoto } from './photos.ts';
import type { CaptureReader } from './reader.ts';
import type { Push } from './push.ts';
import type { Reading } from './reading.ts';
import { eq } from 'drizzle-orm';
import { photos as photosTable } from './db/schema.ts';
import { getSettings, timeZoneOf, updateSettings } from './settings.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export interface AppOptions {
  db: Db;
  users: Users;
  /** The limit on guessing at sign-in. */
  signIns: SignInLimit;
  /** Reads captures in the background; without one, captures stay "reading" (tests). */
  reader?: CaptureReader | null;
  /** The key that reads the photos, for Indstillinger. */
  reading?: Reading | null;
  /** Web push; without one (or without VAPID keys) push is off. */
  push?: Push | null;
  config: Pick<Config, 'webDir' | 'trustProxy' | 'timeZone' | 'dataDir'> & Partial<Pick<Config, 'adminLogin'>>;
  logger?: boolean;
  /** For tests: a fixed "today". */
  today?: () => string;
}

// zod's own messages reach the user too, so they are in Danish.
z.config(z.locales.da());

const parse = <T extends ZodType>(schema: T, value: unknown) => schema.parse(value ?? {}) as ReturnType<T['parse']>;
const PUBLIC_API = new Set(['/api/auth/login', '/api/auth/setup', '/api/auth/state', '/api/health']);
// While a user signed in with a setup code still has to choose a password, these are all they may use.
const SETUP_API = new Set(['/api/me', '/api/auth/password', '/api/auth/logout']);

/**
 * Sent with every answer. The app loads everything from its own address, so the policy allows only
 * that, and what the camera needs: `blob:` for the photos just taken, `mediastream:` for the
 * viewfinder (Safari). Installed apps keep index.html with the headers it came with, so a change
 * here also needs a new number in the comment in apps/web/index.html.
 */
const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob:",
    "media-src 'self' blob: mediastream:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  // not no-referrer: that can make a browser send "Origin: null", which checkRequest refuses
  'referrer-policy': 'same-origin',
};

const toPublic = (u: User): Omit<PublicUser, 'mustChooseLogin'> => ({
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

/** keeperkit's errors in Danish, by their code (the login name is the e-mail address here). */
function userFailure(e: unknown): never {
  const { status, code, min, max } = e as { status?: number; code?: string; min?: number; max?: number };
  const danish: Record<string, string> = {
    no_user: 'Brugeren findes ikke',
    login_taken: 'Der findes allerede en bruger med den e-mail',
    login_missing: 'Brugeren mangler en e-mail',
    bad_login: 'Det er ikke en gyldig e-mail',
    name_missing: 'Skriv et navn',
    name_too_long: `Et navn kan højst være ${max} tegn`,
    bad_role: 'Ukendt rolle',
    password_too_short: `Adgangskoden skal være mindst ${min} tegn`,
    setup_expired: 'Koden er udløbet',
    busy: 'For mange logins på én gang. Prøv igen om et øjeblik.',
  };
  if (status && code && danish[code]) {
    throw new ApiFailure(status, status === 409 ? 'conflict' : status === 404 ? 'not_found' : code, danish[code]);
  }
  if (status === 400) throw new ApiFailure(400, 'invalid', 'Ugyldige data');
  throw e;
}

export async function buildApp({ db, users, signIns, reader = null, reading = null, push = null, config, logger = false, today }: AppOptions) {
  const app = Fastify({ logger, trustProxy: config.trustProxy, bodyLimit: 1_000_000 });
  const todayNow = today ?? (() => todayIn(timeZoneOf(db, config.timeZone)));
  // The first admin has a stand-in for a login until they choose their own, unless SHELFKEEPER_ADMIN names it.
  const mustChooseLogin = (u: User) => !config.adminLogin && u.role === 'admin' && !u.hasPassword && u.login === FIRST_ADMIN;
  const publicUser = (u: User): PublicUser => ({ ...toPublic(u), mustChooseLogin: mustChooseLogin(u) });
  /** A new installation: no admin has a password yet, so only the setup code in the log signs in. */
  const isNew = () => !users.list().some((u) => u.role === 'admin' && u.hasPassword);

  app.decorateRequest('user', null);
  // First of the hooks, so refusals and errors carry the headers too.
  app.addHook('onRequest', async (_req, reply) => {
    reply.headers(SECURITY_HEADERS);
  });
  // The photos of the item, its barcode and up to MAX_DATES dates, at most ~1600 px from the phone;
  // the raw camera file if the browser couldn't shrink it.
  await app.register(multipart, { limits: { files: 2 + MAX_DATES, fileSize: 15_000_000, fields: 6 } });

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ApiFailure) return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: { code: 'invalid', message: `Ugyldige data. ${error.issues[0]?.message ?? ''}`.trim() } });
    }
    if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(413).send({ error: { code: 'too_large', message: 'Billedet er for stort' } });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    return reply.status(status).send({ error: { code: status >= 500 ? 'server_error' : 'bad_request', message: status >= 500 ? 'Der skete en fejl på serveren' : 'Forkert forespørgsel' } });
  });

  // Every /api route but login and health needs a session, and so do the photos. Decided by the route
  // that will answer, never by req.url: the router decodes the address before it picks one.
  app.addHook('onRequest', async (req, reply) => {
    const path = req.routeOptions.url ?? '';
    if (!path.startsWith('/api/') && !path.startsWith('/photos/')) return;
    const refused = checkRequest(req.raw, { trustProxy: config.trustProxy });
    if (refused) return reply.status(403).send({ error: { code: 'cross_site', message: 'Forespørgsler fra andre sider afvises' } });
    req.user = users.fromRequest(req.raw);
    // a session in use gets a fresh cookie once a day, so it lasts 90 days from the last visit
    if (req.user && !req.user.mustSetPassword && !path.startsWith('/api/auth/')) {
      const renewed = users.renewCookie(req.raw);
      if (renewed) reply.header('set-cookie', renewed);
    }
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
  /**
   * One try at signing in, within the limit on guessing. `login` is the name typed, or null for a
   * setup code, which names no account.
   */
  const signIn = async (req: FastifyRequest, reply: FastifyReply, login: string | null, check: (key: string) => Promise<User | null>, wrong: ApiFailure) => {
    const { who, wait, cookies } = await signIns.run(req.raw, login, check);
    if (wait) {
      const seconds = Math.ceil(wait / 1000);
      reply.header('retry-after', seconds);
      throw new ApiFailure(429, 'too_many_attempts', `For mange forkerte forsøg. Prøv igen om ${seconds} s.`);
    }
    if (!who) throw wrong;
    reply.header('set-cookie', [users.cookieFor(req.raw, who), ...cookies]);
    return { user: publicUser(who) };
  };

  // asked every half minute by Docker: not in the log
  app.get('/api/health', { logLevel: 'warn' }, async () => ({ ok: true }));

  // For the sign-in page: on a new installation it asks for the setup code first.
  app.get('/api/auth/state', async () => ({ isNew: isNew() }));

  app.post('/api/auth/login', async (req, reply) => {
    const { email, password } = parse(LoginBody, req.body);
    // password checks take turns (keeperkit's cap), by the visitor's address (key); too many at once: 503 busy
    const check = (key: string) => users.signInWithPassword(email, password, { key }).catch(userFailure);
    return signIn(req, reply, email, check, new ApiFailure(401, 'wrong_credentials', 'Forkert e-mail eller adgangskode'));
  });

  // A one-time setup code: signs in only to choose a password.
  app.post('/api/auth/setup', async (req, reply) => {
    const { code } = parse(SetupCodeBody, req.body);
    return signIn(req, reply, null, async () => users.signInWithSetupCode(code), new ApiFailure(401, 'wrong_code', 'Koden er forkert eller udløbet'));
  });

  app.post('/api/auth/password', async (req, reply) => {
    const me = user(req);
    const { password, login, timeZone } = parse(PasswordBody, req.body);
    const first = isNew() && me.role === 'admin';
    if (mustChooseLogin(me)) {
      if (!login) throw new ApiFailure(400, 'invalid', 'Skriv din e-mail');
      try {
        users.update(me.id, { login });
      } catch (e) {
        userFailure(e);
      }
    }
    // the new password ends every session of theirs, this one too: sign them in again
    const signedIn = await users.setPassword(me.id, password).catch(userFailure);
    if (first && timeZone && isTimeZone(timeZone) && !getSettings(db).time_zone) updateSettings(db, { time_zone: timeZone });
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

  app.post<{ Params: { id: string } }>('/api/items/:id/discard', async (req) => ({
    item: discardItem(db, user(req).id, req.params.id, parse(DiscardBody, req.body).count),
  }));

  app.post<{ Params: { id: string } }>('/api/items/:id/duplicate', async (req, reply) =>
    reply.status(201).send({ item: duplicateItem(db, user(req).id, req.params.id) }),
  );

  // Photos: "+" on the phone. The batch is saved at once and read in the background (202). One
  // product with several dates sends several date photos: a batch for each, all with the photos of
  // the item and its barcode.
  app.post('/api/captures', async (req, reply) => {
    const me = user(req);
    const shared: { kind: 'front' | 'barcode'; buffer: Buffer }[] = [];
    const dates: Buffer[] = [];
    const fields: Record<string, string> = {};
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const kind = part.fieldname as PhotoKind;
        if (!PHOTO_KINDS.includes(kind) || (kind !== 'date' && shared.some((f) => f.kind === kind))) throw new ApiFailure(400, 'invalid', 'Ukendt billedfelt');
        if (kind === 'date' && dates.length === MAX_DATES) throw new ApiFailure(400, 'invalid', `Højst ${MAX_DATES} datoer ad gangen`);
        const buffer = await part.toBuffer();
        if (kind === 'date') dates.push(buffer);
        else shared.push({ kind, buffer });
      } else if (['id', 'like', 'quantity', 'quantities', 'location'].includes(part.fieldname)) {
        fields[part.fieldname] = String(part.value);
      }
    }
    const { id: captureId, like, quantity, quantities, location } = CaptureFields.parse(fields);
    // Sent again because the answer got lost on the way: the batches are there already.
    const answer = (made: Item[]) => reply.status(202).send({ itemId: made[0]!.id, itemIds: made.map((i) => i.id), item: made[0] });
    const already = () => (captureId ? itemsOfCapture(db, captureId) : []);
    if (already().length) return answer(already());
    // "Tilføj én mere" knows the product already: a photo of the date is enough.
    const source = like ? getItem(db, like) : null;
    if ((!shared.length && !dates.length) || (!source && !shared.some((f) => f.kind === 'front'))) throw new ApiFailure(400, 'invalid', 'Der mangler et billede af varen');
    if (quantities && quantities.length !== Math.max(1, dates.length)) throw new ApiFailure(400, 'invalid', 'Antallet passer ikke til datoerne');
    const batches = dates.length ? dates.map((date, i) => ({ date, quantity: quantities?.[i] ?? quantity })) : [{ date: null, quantity: quantities?.[0] ?? quantity }];

    const stored: { id: string; path: string }[] = [];
    const store = async (buffer: Buffer) => {
      const p = await storePhoto(config.dataDir, buffer);
      stored.push(p);
      return p;
    };
    const removeStored = () => Promise.all(stored.map((p) => removePhoto(config.dataDir, p.id)));
    const photosOf: { id: string; path: string; kind: PhotoKind }[][] = [];
    try {
      for (const b of batches) {
        const list = [];
        for (const f of shared) list.push({ ...(await store(f.buffer)), kind: f.kind });
        if (b.date) list.push({ ...(await store(b.date)), kind: 'date' as const });
        photosOf.push(list);
      }
    } catch (e) {
      await removeStored();
      throw e;
    }
    // The same capture may have been saved while these photos were being stored.
    if (already().length) {
      await removeStored();
      return answer(already());
    }
    const defaultLocation = getSettings(db).default_location;
    const made = batches.map((b, i) => createCaptureItem(db, me.id, photosOf[i]!, { defaultLocation, like: source, location, quantity: b.quantity, captureId }));
    for (const item of made) reader?.enqueue(item.id);
    return answer(made);
  });

  app.get<{ Params: { itemId: string } }>('/api/captures/:itemId', async (req) => {
    const item = getItem(db, req.params.itemId);
    return { status: item.capture_status === 'reading' ? 'reading' : item.capture_status === 'failed' ? 'failed' : 'done', item };
  });

  // Photos only for someone signed in (the onRequest hook checks /photos/ too).
  app.get<{ Params: { id: string }; Querystring: { size?: string } }>('/photos/:id', async (req, reply) => {
    const id = req.params.id.replace(/\.jpg$/, '');
    if (!/^[0-9a-f-]{36}$/.test(id) || !db.select({ id: photosTable.id }).from(photosTable).where(eq(photosTable.id, id)).get()) {
      throw new ApiFailure(404, 'not_found', 'Billedet findes ikke');
    }
    const data = await readPhoto(config.dataDir, id, req.query.size === 'thumb').catch(() => null);
    if (!data) throw new ApiFailure(404, 'not_found', 'Billedet findes ikke');
    return reply.type('image/jpeg').header('cache-control', 'private, max-age=31536000, immutable').send(data);
  });

  app.get('/api/overview', async () => buildOverview(listItems(db, { status: 'active' }), todayNow(), getSettings(db)));

  // The stock against the authorities' advice for the family, and the rest of the advice to tick off.
  app.get('/api/preparedness', async () => {
    const { family, preparedness_checked } = getSettings(db);
    const today = todayNow();
    return { report: preparednessReport(listItems(db, { status: 'active' }), family, today), checklist: checklist(family, today), checked: preparedness_checked };
  });

  // Push: the key a phone subscribes with, its subscription, and a test to see it arrive.
  const pushOn = () => {
    if (!push?.enabled) throw new ApiFailure(503, 'push_off', 'Notifikationer er ikke sat op på serveren');
    return push;
  };
  app.get('/api/push', async (req) => ({ publicKey: push?.vapid?.publicKey ?? null, devices: push?.count(user(req).id) ?? 0 }));

  app.post('/api/push/subscribe', async (req, reply) => {
    pushOn().subscribe(user(req).id, parse(PushSubscriptionBody, req.body));
    return reply.status(201).send({ ok: true });
  });

  app.delete('/api/push/subscribe', async (req) => {
    pushOn().unsubscribe(parse(PushEndpointBody, req.body).endpoint);
    return { ok: true };
  });

  app.post('/api/push/test', async (req) => {
    const me = user(req);
    const p = pushOn();
    if (!p.count(me.id)) throw new ApiFailure(400, 'no_subscription', 'Ingen af dine enheder har slået notifikationer til');
    const r = await p.send({ title: 'Shelfkeeper', body: 'Det virker: notifikationer når frem.', url: '/#/indstillinger', tag: 'test' }, [me.id]);
    if (!r.sent) throw new ApiFailure(502, 'push_failed', 'Notifikationen kunne ikke sendes. Slå dem til igen på telefonen.');
    return r;
  });

  // timeZone: the one in use; it can't be chosen in the app when the server sets TZ.
  const settingsAnswer = () => ({ settings: getSettings(db), timeZone: timeZoneOf(db, config.timeZone), timeZoneFixed: Boolean(config.timeZone) });
  app.get('/api/settings', async () => settingsAnswer());
  app.patch('/api/settings', async (req) => {
    updateSettings(db, parse(SettingsPatch, req.body));
    return settingsAnswer();
  });

  // What reads the photos: whether there is a key and where it is from, never the key.
  const theReading = () => {
    if (!reading) throw new ApiFailure(404, 'not_found', 'Findes ikke');
    return reading;
  };
  app.get('/api/reading', async (req) => {
    admin(req);
    return theReading().state();
  });
  app.put('/api/reading', async (req) => {
    const by = admin(req);
    await theReading().set(parse(ReadingBody, req.body).key, (msg) => app.log.warn(msg));
    app.log.info(`Photos are now read with the key user ${by.id} entered (${theReading().state().with}).`);
    return theReading().state();
  });
  app.delete('/api/reading', async (req) => {
    admin(req);
    theReading().forget();
    return theReading().state();
  });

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
