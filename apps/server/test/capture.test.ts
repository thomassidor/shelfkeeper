import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createLlm, LlmError, type Llm } from 'keeperkit/llm';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { openSignIns, openUsers } from '../src/auth.ts';
import { openDb, type Db } from '../src/db/index.ts';
import { loadConfig } from '../src/config.ts';
import { CaptureReader } from '../src/reader.ts';
import { llmFromEnv } from '../src/reading.ts';

const today = '2026-12-21';
let db: Db;
let app: FastifyInstance;
let reader: CaptureReader;
let cookie = '';
let dataDir = '';

const reading = (over: Record<string, unknown> = {}) => ({
  name: 'Hakkede tomater',
  brand: 'Mutti',
  category: 'konserves',
  unit_size: '400 g',
  quantity_visible: 1,
  barcode: '8005110060106',
  supply_group: 'grøntsager',
  date_type: 'best_before',
  date_raw: 'BF 12.03.28',
  expiry_date: '2028-03-12',
  date_precision: 'day',
  confidence: { product: 0.95, date: 0.93 },
  notes: null,
  ...over,
});

/** An LLM that answers from a list, and records what it was asked. */
function scripted(answers: (object | Error)[]) {
  const asked: { prompt: string; images: number }[] = [];
  const llm: Llm = {
    ...createLlm({ backend: 'fake', answer: {} }),
    async ask(req) {
      asked.push({ prompt: req.prompt, images: req.images?.length ?? 0 });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { data: (next ?? null) as never, text: JSON.stringify(next), model: 'claude-sonnet-5-5', usage: { input_tokens: 1500, output_tokens: 200 }, costUsd: 0.0075, tries: 1 };
    },
  };
  return { llm, asked };
}

const jpeg = (w = 2400, h = 1800) => sharp({ create: { width: w, height: h, channels: 3, background: '#c33' } }).jpeg().toBuffer();

async function capture(files: Record<string, Buffer>, fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(files)) form.append(k, new Blob([v], { type: 'image/jpeg' }), `${k}.jpg`);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return app.inject({ method: 'POST', url: '/api/captures', payload: form, headers: { cookie } });
}

async function setup(llm: Llm | null) {
  dataDir = mkdtempSync(join(tmpdir(), 'sk-data-'));
  db = openDb(':memory:');
  const users = openUsers(db, { secret: 'test-secret-'.repeat(4), trustProxy: false });
  await users.add({ name: 'Anna', login: 'anna@example.com', password: 'hemmelig-kode', role: 'admin' });
  reader = new CaptureReader({ db, dataDir, llm, today: () => today, openFoodFacts: false });
  app = await buildApp({ db, users, signIns: openSignIns({ secret: 'test-secret-'.repeat(4), trustProxy: false }), reader, config: { webDir: '', trustProxy: false, timeZone: 'UTC', dataDir }, today: () => today });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'anna@example.com', password: 'hemmelig-kode' } });
  cookie = String(login.headers['set-cookie']).split(';')[0]!;
}

afterEach(async () => {
  await reader.whenIdle();
  await app.close();
});

const get = async (id: string) => (await app.inject({ url: `/api/items/${id}`, headers: { cookie } })).json().item;
const patch = (id: string, payload: object) => app.inject({ method: 'PATCH', url: `/api/items/${id}`, headers: { cookie }, payload });

/** An LLM that answers only when told to, to do something while a photo is being read. */
function held(answer: object) {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { llm } = scripted([answer]);
  return { llm: { ...llm, ask: async (req: Parameters<Llm['ask']>[0]) => (await gate, llm.ask(req)) } as Llm, release };
}

describe('captures', () => {
  let script: ReturnType<typeof scripted>;
  beforeEach(async () => {
    script = scripted([reading()]);
    await setup(script.llm);
  });

  it('saves at once (202, reading), then fills the batch in from the photos', async () => {
    const r = await capture({ front: await jpeg() });
    expect(r.statusCode).toBe(202);
    const { itemId, item } = r.json();
    expect(item).toMatchObject({ capture_status: 'reading', name: 'Ny vare' });
    expect(item.photos).toHaveLength(1);

    const during = await app.inject({ url: '/api/overview', headers: { cookie } });
    expect(during.json().sections[0].products.map((p: { batches: { id: string }[] }) => p.batches[0]!.id)).toEqual([itemId]);

    await reader.whenIdle();
    const done = (await app.inject({ url: `/api/captures/${itemId}`, headers: { cookie } })).json();
    expect(done.status).toBe('done');
    expect(done.item).toMatchObject({ name: 'Hakkede tomater', expiry_date: '2028-03-12', needs_review: false, capture_status: null, ai_confidence: 0.93 });
    expect(script.asked[0]).toMatchObject({ images: 1 });

    // Tokens are logged for the cost; the product is remembered by its barcode.
    const usage = db.$client.prepare("SELECT detail FROM audit_log WHERE action = 'capture.read'").get() as { detail: string };
    expect(JSON.parse(usage.detail)).toMatchObject({ usage: { input_tokens: 1500, output_tokens: 200 }, costUsd: 0.0075 });
    expect(db.$client.prepare('SELECT name FROM products WHERE barcode = ?').get('8005110060106')).toEqual({ name: 'Hakkede tomater' });
  });

  it('stores photos upright, at most 1600 px, with a thumbnail, only for someone signed in', async () => {
    const { item } = (await capture({ front: await jpeg(), date: await jpeg(800, 600) })).json();
    expect(item.photos.map((p: { kind: string }) => p.kind)).toEqual(['front', 'date']);
    const big = await app.inject({ url: `/photos/${item.photos[0].id}`, headers: { cookie } });
    expect(big.headers['content-type']).toBe('image/jpeg');
    const meta = await sharp(big.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([1600, 1200]);
    const thumb = await sharp((await app.inject({ url: `/photos/${item.photos[0].id}?size=thumb`, headers: { cookie } })).rawPayload).metadata();
    expect(thumb.width).toBe(320);
    expect((await app.inject({ url: `/photos/${item.photos[0].id}` })).statusCode).toBe(401);
    expect((await app.inject({ url: '/photos/../../etc/passwd', headers: { cookie } })).statusCode).toBe(404);
  });

  it('takes the item, its barcode and its date as three photos, with how many and where', async () => {
    const r = await capture({ date: await jpeg(), front: await jpeg(), barcode: await jpeg() }, { quantity: '3', location: 'køleskab' });
    expect(r.statusCode).toBe(202);
    const { itemId, item } = r.json();
    expect(item.photos.map((p: { kind: string }) => p.kind)).toEqual(['front', 'barcode', 'date']);
    expect(item).toMatchObject({ quantity: 3, location: 'køleskab' });
    await reader.whenIdle();
    expect(script.asked[0]).toMatchObject({ images: 3 });
    expect(script.asked[0]!.prompt).toContain('billede 2 viser stregkoden, billede 3 viser datoen');
    // the count given on the phone wins over what the photo shows
    const done = (await app.inject({ url: `/api/captures/${itemId}`, headers: { cookie } })).json();
    expect(done.item).toMatchObject({ quantity: 3, location: 'køleskab', name: 'Hakkede tomater' });
  });

  it('makes a batch per date photo of one product, each with its own count, all with the item and barcode', async () => {
    script = scripted([reading(), reading({ expiry_date: '2028-06-01', date_raw: 'BF 01.06.28' })]);
    await setup(script.llm);
    const form = new FormData();
    const add = async (k: string) => form.append(k, new Blob([await jpeg()], { type: 'image/jpeg' }), `${k}.jpg`);
    await add('front');
    await add('barcode');
    await add('date');
    await add('date');
    form.append('quantities', '2,3');
    form.append('location', 'kælder');
    const r = await app.inject({ method: 'POST', url: '/api/captures', payload: form, headers: { cookie } });
    expect(r.statusCode).toBe(202);
    const { itemIds } = r.json();
    expect(itemIds).toHaveLength(2);
    await reader.whenIdle();
    const items = await Promise.all(itemIds.map(async (id: string) => (await app.inject({ url: `/api/captures/${id}`, headers: { cookie } })).json().item));
    expect(items.map((i) => [i.quantity, i.location, i.photos.map((p: { kind: string }) => p.kind)])).toEqual([
      [2, 'kælder', ['front', 'barcode', 'date']],
      [3, 'kælder', ['front', 'barcode', 'date']],
    ]);
    // each batch has its own copies of the photos, so deleting one leaves the other whole
    expect(new Set(items.flatMap((i) => i.photos.map((p: { id: string }) => p.id))).size).toBe(6);
    expect(items.map((i) => i.expiry_date).sort()).toEqual(['2028-03-12', '2028-06-01']);
    expect(script.asked).toHaveLength(2);
  });

  it('refuses counts that do not match the dates', async () => {
    const form = new FormData();
    for (const k of ['front', 'date', 'date']) form.append(k, new Blob([await jpeg()], { type: 'image/jpeg' }), `${k}.jpg`);
    form.append('quantities', '2');
    expect((await app.inject({ method: 'POST', url: '/api/captures', payload: form, headers: { cookie } })).statusCode).toBe(400);
  });

  it('the count given for each date wins over a multipack on the photo, also when it is 1', async () => {
    await setup(scripted([1, 2, 3].map(() => reading({ quantity_visible: 4 }))).llm);
    const form = new FormData();
    for (const k of ['front', 'date', 'date', 'date']) form.append(k, new Blob([await jpeg()], { type: 'image/jpeg' }), `${k}.jpg`);
    form.append('quantities', '1,2,1');
    const { itemIds } = (await app.inject({ method: 'POST', url: '/api/captures', payload: form, headers: { cookie } })).json();
    await reader.whenIdle();
    expect(await Promise.all(itemIds.map(async (id: string) => (await get(id)).quantity))).toEqual([1, 2, 1]);
  });

  it('a capture sent again (its answer got lost) is saved once', async () => {
    const id = 'c0a80101-0000-4000-8000-000000000001';
    const first = (await capture({ front: await jpeg() }, { id })).json();
    await reader.whenIdle();
    const again = await capture({ front: await jpeg() }, { id });
    expect(again.statusCode).toBe(202);
    expect(again.json().itemIds).toEqual(first.itemIds);
    const [a, b] = await Promise.all([capture({ front: await jpeg() }, { id: `${id}-2` }), capture({ front: await jpeg() }, { id: `${id}-2` })]);
    expect(a.json().itemIds).toEqual(b.json().itemIds);
    await reader.whenIdle();
    expect(db.$client.prepare('SELECT count(*) AS n FROM items').get()).toEqual({ n: 2 });
    // no photos left behind by the ones not saved
    expect(readdirSync(join(dataDir, 'photos'))).toHaveLength(4);
  });

  it('refuses half a photo and one that is too large, in Danish, and keeps nothing of them', async () => {
    const noisy = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).jpeg().toBuffer();
    const half = await capture({ front: noisy.subarray(0, noisy.length >> 1) });
    expect([half.statusCode, half.json().error.code]).toEqual([400, 'bad_image']);
    const large = await capture({ front: Buffer.alloc(15_500_000) });
    expect([large.statusCode, large.json().error.message]).toEqual([413, 'Billedet er for stort']);
    expect(readdirSync(join(dataDir, 'photos'))).toEqual([]);
  });

  it('takes a multipack count from the photo when none was given', async () => {
    script.asked.length = 0;
    await setup(scripted([reading({ quantity_visible: 4 })]).llm);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    expect((await app.inject({ url: `/api/captures/${itemId}`, headers: { cookie } })).json().item.quantity).toBe(4);
  });

  it('refuses two photos of the item, a made-up kind and a bad count or place', async () => {
    const twice = new FormData();
    for (const _ of [1, 2]) twice.append('front', new Blob([await jpeg()], { type: 'image/jpeg' }), 'f.jpg');
    expect((await app.inject({ method: 'POST', url: '/api/captures', payload: twice, headers: { cookie } })).statusCode).toBe(400);
    expect((await capture({ back: await jpeg() })).statusCode).toBe(400);
    expect((await capture({ front: await jpeg() }, { quantity: '0' })).statusCode).toBe(400);
    expect((await capture({ front: await jpeg() }, { location: 'garagen' })).statusCode).toBe(400);
  });

  it('refuses a capture without a photo of the item, and a file that is not an image', async () => {
    expect((await capture({ date: await jpeg() })).statusCode).toBe(400);
    const bad = await capture({ front: Buffer.from('not an image') });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('bad_image');
  });
});

describe('when reading goes wrong', () => {
  it('keeps the count given on the phone when reading fails or is off', async () => {
    await setup(scripted([new LlmError('failed', 'overloaded')]).llm);
    const failed = (await capture({ front: await jpeg() }, { quantity: '3' })).json().itemId;
    await reader.whenIdle();
    expect((await app.inject({ url: `/api/captures/${failed}`, headers: { cookie } })).json().item).toMatchObject({ quantity: 3, needs_review: true });
    await app.close();
    await setup(null);
    const off = (await capture({ front: await jpeg() }, { quantities: '4' })).json().itemId;
    await reader.whenIdle();
    expect((await app.inject({ url: `/api/captures/${off}`, headers: { cookie } })).json().item.quantity).toBe(4);
  });

  it('a failed call saves the batch for review', async () => {
    await setup(scripted([new LlmError('failed', 'overloaded')]).llm);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    const { status, item } = (await app.inject({ url: `/api/captures/${itemId}`, headers: { cookie } })).json();
    expect(status).toBe('failed');
    expect(item).toMatchObject({ needs_review: true, review_reason: 'Aflæsning fejlede', name: 'Ukendt vare' });
    expect(db.$client.prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'capture.failed'").get()).toEqual({ n: 1 });
  });

  it('a photo that cannot be read fails the reading instead of leaving it "reading"', async () => {
    await setup(scripted([reading()]).llm);
    const again = new CaptureReader({ db, dataDir, llm: scripted([reading()]).llm, today: () => today, openFoodFacts: false });
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    db.$client.prepare("UPDATE items SET capture_status = 'reading'").run();
    rmSync(join(dataDir, 'photos'), { recursive: true, force: true });
    again.resume();
    await again.whenIdle();
    const item = (await app.inject({ url: `/api/items/${itemId}`, headers: { cookie } })).json().item;
    expect(item).toMatchObject({ capture_status: 'failed', needs_review: true, review_reason: 'Aflæsning fejlede' });
  });

  it('approving a failed reading makes it a batch like any other; a copy of it has no reading state', async () => {
    await setup(null);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    const copyWhileFailed = (await app.inject({ method: 'POST', url: `/api/items/${itemId}/duplicate`, headers: { cookie } })).json().item;
    expect(copyWhileFailed).toMatchObject({ capture_status: null, needs_review: true, photos: [] });
    const approved = (
      await app.inject({ method: 'PATCH', url: `/api/items/${itemId}`, headers: { cookie }, payload: { name: 'Majs', expiry_date: '2028-01-01', needs_review: false } })
    ).json().item;
    expect(approved).toMatchObject({ capture_status: null, needs_review: false, review_reason: null });
  });

  it('a batch still being read cannot be copied', async () => {
    await setup(null);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    db.$client.prepare("UPDATE items SET capture_status = 'reading'").run();
    const r = await app.inject({ method: 'POST', url: `/api/items/${itemId}/duplicate`, headers: { cookie } });
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('still_reading');
  });

  it('a batch being read cannot be edited or used (the reading would overwrite it); discarded, it stays discarded', async () => {
    const h = held(reading());
    await setup(h.llm);
    const { itemId } = (await capture({ front: await jpeg() }, { quantity: '2' })).json();
    expect((await patch(itemId, { name: 'Mit navn' })).json().error.code).toBe('still_reading');
    expect((await app.inject({ method: 'POST', url: `/api/items/${itemId}/consume`, headers: { cookie }, payload: {} })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/items/${itemId}/discard`, headers: { cookie }, payload: {} })).statusCode).toBe(200);
    h.release();
    await reader.whenIdle();
    expect(await get(itemId)).toMatchObject({ status: 'discarded', quantity: 0, capture_status: null });
  });

  it('is not approved without a date, unless it has none', async () => {
    await setup(null);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    const r = await patch(itemId, { needs_review: false });
    expect([r.statusCode, r.json().error.message]).toEqual([400, 'Vælg en dato, eller sæt datotypen til "Ingen dato".']);
    expect((await patch(itemId, { needs_review: false, date_type: 'none' })).statusCode).toBe(200);
  });

  it('without an API key the photos are kept for a person to fill in', async () => {
    await setup(null);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    const item = (await app.inject({ url: `/api/items/${itemId}`, headers: { cookie } })).json().item;
    expect(item).toMatchObject({ needs_review: true, capture_status: 'failed' });
    expect(item.review_reason).toBe('Aflæsning er ikke sat op');
  });

  it('an unsure date goes to the review queue; approving it remembers the product', async () => {
    await setup(scripted([reading({ confidence: { product: 0.9, date: 0.5 } })]).llm);
    const { itemId } = (await capture({ front: await jpeg() })).json();
    await reader.whenIdle();
    const item = (await app.inject({ url: `/api/items/${itemId}`, headers: { cookie } })).json().item;
    expect(item).toMatchObject({ needs_review: true, review_reason: 'Datoen er usikkert aflæst' });
    expect(db.$client.prepare('SELECT count(*) AS n FROM products').get()).toEqual({ n: 0 });
    await app.inject({ method: 'PATCH', url: `/api/items/${itemId}`, headers: { cookie }, payload: { needs_review: false, expiry_date: '2028-03-15' } });
    expect(db.$client.prepare('SELECT name FROM products').get()).toEqual({ name: 'Hakkede tomater' });
  });
});

describe('known products', () => {
  it('"Tilføj én mere" sends the known product with the photo, and the new batch keeps it', async () => {
    const script = scripted([reading(), reading({ name: 'Tomater i dåse', category: 'andet', barcode: null, expiry_date: '2029-01-31', date_raw: 'BF 31.01.29' })]);
    await setup(script.llm);
    const first = (await capture({ front: await jpeg() })).json().itemId;
    await reader.whenIdle();
    const second = (await capture({ date: await jpeg(), front: await jpeg() }, { like: first })).json().itemId;
    await reader.whenIdle();
    expect(script.asked[1]!.prompt).toContain('Kendt produkt (fra stregkoden): Hakkede tomater');
    const item = (await app.inject({ url: `/api/items/${second}`, headers: { cookie } })).json().item;
    expect(item).toMatchObject({ name: 'Hakkede tomater', category: 'konserves', barcode: '8005110060106', expiry_date: '2029-01-31' });
  });

  it('"Tilføj én mere" of a batch without a barcode keeps its product; only the date is read', async () => {
    const script = scripted([reading({ name: 'Konservesdåse', brand: null, category: 'andet', unit_size: null, confidence: { product: 0.2, date: 0.95 } })]);
    await setup(script.llm);
    const jam = (await app.inject({ method: 'POST', url: '/api/items', headers: { cookie }, payload: { name: 'Mormors syltetøj', category: 'konserves', unit_size: '500 g', date_type: 'best_before', expiry_date: '2027-05-01' } })).json().item;
    const { itemId } = (await capture({ date: await jpeg() }, { like: jam.id })).json();
    await reader.whenIdle();
    expect(script.asked[0]!.prompt).toContain('Kendt produkt: Mormors syltetøj');
    expect(await get(itemId)).toMatchObject({ name: 'Mormors syltetøj', category: 'konserves', unit_size: '500 g', barcode: null, expiry_date: '2028-03-12', needs_review: false });
  });

  it('"Tilføj én mere" keeps the barcode of the batch it is one more of, whatever is read', async () => {
    await setup(scripted([reading(), reading({ barcode: '96385074' })]).llm);
    const first = (await capture({ front: await jpeg() })).json().itemId;
    await reader.whenIdle();
    const { itemId } = (await capture({ date: await jpeg() }, { like: first })).json();
    await reader.whenIdle();
    expect((await get(itemId)).barcode).toBe('8005110060106');
    expect(db.$client.prepare('SELECT barcode FROM products').all()).toEqual([{ barcode: '8005110060106' }]);
  });

  it('a corrected name stays with the barcode when an older batch with the old name is used and undone', async () => {
    await setup(scripted([reading({ name: 'Tomater' }), reading()]).llm);
    const old = (await capture({ front: await jpeg() })).json().itemId;
    await reader.whenIdle();
    const newer = (await capture({ front: await jpeg() })).json().itemId;
    await reader.whenIdle();
    await patch(newer, { name: 'Hakkede tomater' });
    await app.inject({ method: 'POST', url: `/api/items/${old}/consume`, headers: { cookie }, payload: {} });
    await patch(old, { quantity: 1, status: 'active' });
    await patch(old, { name: 'Tomater', location: 'kælder' });
    expect(db.$client.prepare('SELECT name FROM products').get()).toEqual({ name: 'Hakkede tomater' });
  });

  it('Open Food Facts gives a name only when the product was hard to read, not the date', async () => {
    const fetcher = (async () => new Response(JSON.stringify({ status: 1, product: { product_name: 'Polpa', brands: 'Mutti' } }))) as typeof fetch;
    for (const [product, date, name] of [[0.98, 0.4, 'Hakkede tomater'], [0.4, 0.98, 'Polpa']] as const) {
      await setup(null);
      const id = (await capture({ front: await jpeg() })).json().itemId;
      await reader.whenIdle();
      db.$client.prepare("UPDATE items SET capture_status = 'reading'").run();
      const again = new CaptureReader({ db, dataDir, llm: scripted([reading({ confidence: { product, date } })]).llm, today: () => today, openFoodFacts: true, fetcher });
      again.resume();
      await again.whenIdle();
      expect((await get(id)).name).toBe(name);
    }
  });

  it('a barcode read off the photo that is already known gives the product', async () => {
    await setup(scripted([reading(), reading({ name: 'Noget andet', brand: null })]).llm);
    await capture({ front: await jpeg() });
    await reader.whenIdle();
    const id = (await capture({ front: await jpeg() })).json().itemId;
    await reader.whenIdle();
    expect((await app.inject({ url: `/api/items/${id}`, headers: { cookie } })).json().item).toMatchObject({ name: 'Hakkede tomater', brand: 'Mutti' });
  });

  it('resumes batches left reading by a restart', async () => {
    await setup(scripted([reading()]).llm);
    const r = await app.inject({ method: 'POST', url: '/api/captures', headers: { cookie }, payload: await (async () => {
      const f = new FormData(); f.append('front', new Blob([await jpeg()], { type: 'image/jpeg' }), 'f.jpg'); return f;
    })() });
    await reader.whenIdle();
    db.$client.prepare("UPDATE items SET capture_status = 'reading'").run();
    const again = new CaptureReader({ db, dataDir, llm: scripted([reading({ name: 'Igen' })]).llm, today: () => today, openFoodFacts: false });
    expect(again.resume()).toBe(1);
    await again.whenIdle();
    // Read again; its barcode is known by now, so the product comes from memory, not from 'Igen'.
    expect((await app.inject({ url: `/api/items/${r.json().itemId}`, headers: { cookie } })).json().item).toMatchObject({ name: 'Hakkede tomater', capture_status: null });
  });
});

describe('how photos are read (SHELFKEEPER_READ_WITH)', () => {
  it('the API needs a key; without one reading is off', () => {
    expect(llmFromEnv({})).toBeNull();
    expect(llmFromEnv({ ANTHROPIC_API_KEY: 'sk-test' })?.backend).toBe('api');
  });

  it('claude-code uses the CLI on its own login, with the model given', () => {
    const llm = llmFromEnv({ SHELFKEEPER_READ_WITH: 'claude-code', SHELFKEEPER_MODEL: 'claude-haiku-5-5' });
    expect(llm).toMatchObject({ backend: 'claude-code', model: 'claude-haiku-5-5' });
  });

  it('an unknown value stops the start rather than quietly not reading', () => {
    expect(() => loadConfig({ SHELFKEEPER_READ_WITH: 'claude' })).toThrow(/api.*claude-code/);
  });
});
