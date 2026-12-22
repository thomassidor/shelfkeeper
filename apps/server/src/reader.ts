// Reads the photos of new batches in the background, so a person can photograph twenty cans in a
// row without waiting. One Claude call per batch with its photos (keeperkit's LLM; the SDK retries
// up to 3 times with backoff). Whatever happens, the batch is kept: a failed read is saved with
// needs_review for a person to fill in. Batches still "reading" when the server stopped are read
// again at start.
import { Anthropic } from '@anthropic-ai/sdk';
import { eq } from 'drizzle-orm';
import { createLlm, LlmError, type Llm } from 'keeperkit/llm';
import { byPhotoKind, CAPTURE_SCHEMA, capturePrompt, failedRead, interpretExtraction, type CaptureExtraction, type KnownProduct, type ReadResult } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { items, photos } from './db/schema.ts';
import { applyRead, audit } from './items.ts';
import { readPhoto } from './photos.ts';
import { knownProduct, openFoodFacts } from './products.ts';

export interface ReaderOptions {
  db: Db;
  dataDir: string;
  /** null when reading isn't set up: every capture is saved for a person to fill in. */
  llm: Llm | null;
  today: () => string;
  openFoodFacts: boolean;
  concurrency?: number;
  fetcher?: typeof fetch;
}

export type ReadWith = 'api' | 'claude-code';

/** SHELFKEEPER_READ_WITH: 'api' (an Anthropic API key) or 'claude-code' (the Claude Code CLI on a Claude plan). */
export function readWith(env: NodeJS.ProcessEnv = process.env): ReadWith {
  const v = (env.SHELFKEEPER_READ_WITH || 'api').trim();
  if (v !== 'api' && v !== 'claude-code') throw new Error(`SHELFKEEPER_READ_WITH must be "api" or "claude-code", not "${v}".`);
  return v;
}

/**
 * The model that reads the photos, or null when reading isn't set up (no API key for 'api').
 * Claude Code runs on its own login: CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) on a server,
 * or whoever is signed in to `claude` on a developer's machine. The image keeps its files in
 * /data/claude (CLAUDE_CONFIG_DIR), as the container can only write /data and /tmp.
 */
export function createReaderLlm(env: NodeJS.ProcessEnv = process.env): Llm | null {
  const model = env.SHELFKEEPER_MODEL || 'claude-sonnet-5-5';
  if (readWith(env) === 'claude-code') {
    return createLlm({ backend: 'claude-code', model, command: env.SHELFKEEPER_CLAUDE_COMMAND || 'claude', timeoutSeconds: 180, name: 'shelfkeeper' });
  }
  if (!env.ANTHROPIC_API_KEY) return null;
  return createLlm({ backend: 'api', model, client: new Anthropic({ maxRetries: 3 }), maxTokens: 4000 });
}

export class CaptureReader {
  private queue: string[] = [];
  private running = 0;
  private idle: (() => void)[] = [];
  private readonly o: ReaderOptions;

  constructor(options: ReaderOptions) {
    this.o = options;
  }

  enqueue(itemId: string): void {
    this.queue.push(itemId);
    this.pump();
  }

  /** Batches left "reading" by a restart. */
  resume(): number {
    const pending = this.o.db.select({ id: items.id }).from(items).where(eq(items.capture_status, 'reading')).all();
    for (const p of pending) this.enqueue(p.id);
    return pending.length;
  }

  /** For tests and shutdown: resolves when nothing is queued or being read. */
  whenIdle(): Promise<void> {
    if (!this.running && !this.queue.length) return Promise.resolve();
    return new Promise((resolve) => this.idle.push(resolve));
  }

  private pump(): void {
    while (this.running < (this.o.concurrency ?? 2) && this.queue.length) {
      const id = this.queue.shift()!;
      this.running++;
      this.read(id)
        .catch(() => {})
        .finally(() => {
          this.running--;
          this.pump();
          if (!this.running && !this.queue.length) this.idle.splice(0).forEach((f) => f());
        });
    }
  }

  private async read(itemId: string): Promise<void> {
    const { db, dataDir, llm } = this.o;
    const before = db.select().from(items).where(eq(items.id, itemId)).get();
    if (!before || before.capture_status !== 'reading') return;
    const today = this.o.today();
    // "Tilføj én mere": the product is known before reading, by its barcode or from the batch itself.
    let known: KnownProduct | null = knownProduct(db, before.barcode) ?? (before.product_known ? before : null);

    // What the batch had before the reading stays: the barcode of the batch it was made from, and a
    // count the person gave when saving ("Flere af den samme?"), which wins over a multipack on the photo.
    const keep = (read: ReadResult): ReadResult => ({
      ...read,
      ...(before.barcode ? { barcode: before.barcode } : {}),
      ...(before.quantity_given || before.quantity > 1 ? { quantity: before.quantity } : {}),
    });
    if (!llm) {
      applyRead(db, itemId, keep(failedRead('Aflæsning er ikke sat op', known)), true);
      return;
    }
    const rows = db.select().from(photos).where(eq(photos.item_id, itemId)).all();
    rows.sort(byPhotoKind);

    let read: ReadResult;
    let failed = false;
    try {
      // Inside the try: a photo that can't be read fails the reading, it doesn't leave the batch "reading".
      const images = await Promise.all(rows.map(async (p) => ({ mediaType: 'image/jpeg', data: (await readPhoto(dataDir, p.id)).toString('base64') })));
      const { system, prompt } = capturePrompt({ today, known, photos: rows.map((p) => p.kind) });
      const answer = await llm.ask({ system, prompt, schema: CAPTURE_SCHEMA, images });
      audit(db, null, 'capture.read', itemId, { model: answer.model, usage: answer.usage, costUsd: answer.costUsd, tries: answer.tries });
      const raw = answer.data as Partial<CaptureExtraction> | null;
      // A barcode read off the photo may be one we know.
      if (!known && raw?.barcode) known = knownProduct(db, raw.barcode.replace(/\s/g, ''));
      read = interpretExtraction(answer.data, today, known);
      if (!known && read.barcode && this.o.openFoodFacts) {
        read = await improveFromOpenFoodFacts(read, (raw?.confidence?.product ?? 0) < 0.6, this.o.fetcher);
      }
    } catch (e) {
      const err = e as LlmError;
      audit(db, null, 'capture.failed', itemId, { code: err.code ?? 'error', message: String(err.message).slice(0, 300), usage: err.usage ?? null, costUsd: err.costUsd ?? 0 });
      read = failedRead(err.code === 'not_signed_in' ? 'Aflæsning fejlede: Claude er ikke logget ind' : 'Aflæsning fejlede', known);
      failed = true;
    }
    applyRead(db, itemId, keep(read), failed);
  }
}

/** Open Food Facts may know the brand, or a better name when the product was hard to read; it never holds a batch up. */
async function improveFromOpenFoodFacts(read: ReadResult, unsureProduct: boolean, fetcher?: typeof fetch): Promise<ReadResult> {
  const off = await openFoodFacts(read.barcode!, fetcher);
  if (!off) return read;
  return { ...read, brand: read.brand ?? off.brand, name: unsureProduct && off.name ? off.name : read.name };
}
