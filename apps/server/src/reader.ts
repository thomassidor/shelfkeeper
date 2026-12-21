// Reads the photos of new batches in the background, so a person can photograph twenty cans in a
// row without waiting. One Claude call per batch with its photos (keeperkit's LLM; the SDK retries
// up to 3 times with backoff). Whatever happens, the batch is kept: a failed read is saved with
// needs_review for a person to fill in. Batches still "reading" when the server stopped are read
// again at start.
import { Anthropic } from '@anthropic-ai/sdk';
import { eq } from 'drizzle-orm';
import { createLlm, LlmError, type Llm } from 'keeperkit/llm';
import { CAPTURE_SCHEMA, capturePrompt, failedRead, interpretExtraction, type KnownProduct, type ReadResult } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { items, photos } from './db/schema.ts';
import { applyRead, audit, getItem } from './items.ts';
import { readPhoto } from './photos.ts';
import { knownProduct, openFoodFacts } from './products.ts';

export interface ReaderOptions {
  db: Db;
  dataDir: string;
  /** null when no API key is set: every capture is saved for a person to fill in. */
  llm: Llm | null;
  today: () => string;
  openFoodFacts: boolean;
  concurrency?: number;
  fetcher?: typeof fetch;
}

export function createReaderLlm(env: NodeJS.ProcessEnv = process.env): Llm | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return createLlm({ backend: 'api', model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', client: new Anthropic({ maxRetries: 3 }), maxTokens: 4000 });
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
    const before = getItem(db, itemId);
    if (before.capture_status !== 'reading') return;
    const today = this.o.today();
    // "Tilføj én mere" starts from a batch with a barcode: that product is known before reading.
    let known: KnownProduct | null = knownProduct(db, before.barcode);

    if (!llm) {
      applyRead(db, itemId, failedRead('Aflæsning er ikke sat op (ingen API-nøgle)', known), true);
      return;
    }
    const rows = db.select().from(photos).where(eq(photos.item_id, itemId)).all();
    rows.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'front' ? -1 : 1));
    const images = await Promise.all(rows.map(async (p) => ({ mediaType: 'image/jpeg', data: (await readPhoto(dataDir, p.id)).toString('base64') })));

    let read: ReadResult;
    let failed = false;
    try {
      const { system, prompt } = capturePrompt({ today, known, photos: images.length });
      const answer = await llm.ask({ system, prompt, schema: CAPTURE_SCHEMA, images });
      audit(db, null, 'capture.read', itemId, { model: answer.model, usage: answer.usage, costUsd: answer.costUsd, tries: answer.tries });
      const raw = answer.data as { barcode?: string | null } | null;
      // A barcode read off the photo may be one we know.
      if (!known && raw?.barcode) known = knownProduct(db, raw.barcode.replace(/\s/g, ''));
      read = interpretExtraction(answer.data, today, known);
      if (!known && read.barcode && this.o.openFoodFacts) read = await improveFromOpenFoodFacts(read, this.o.fetcher);
    } catch (e) {
      const err = e as LlmError;
      audit(db, null, 'capture.failed', itemId, { code: err.code ?? 'error', message: String(err.message).slice(0, 300), usage: err.usage ?? null, costUsd: err.costUsd ?? 0 });
      read = failedRead('Aflæsning fejlede', known);
      failed = true;
    }
    // A batch made from another one keeps that one's place.
    applyRead(db, itemId, { ...read, ...(before.barcode && !read.barcode ? { barcode: before.barcode } : {}) }, failed);
  }
}

/** Open Food Facts may know a better name or the brand; it never holds a batch up. */
async function improveFromOpenFoodFacts(read: ReadResult, fetcher?: typeof fetch): Promise<ReadResult> {
  const off = await openFoodFacts(read.barcode!, fetcher);
  if (!off) return read;
  return { ...read, brand: read.brand ?? off.brand, name: read.ai_confidence !== null && read.ai_confidence < 0.6 && off.name ? off.name : read.name };
}
