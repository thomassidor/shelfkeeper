// How well photos are read: runs every case in a fixtures folder through the same reading as the
// server (shrink, prompt, Claude, interpretExtraction) and prints the hit rate for dates and products.
//   ANTHROPIC_API_KEY=… npm run eval:extraction [-- <folder>]       (default fixtures/captures)
//   SHELFKEEPER_READ_WITH=claude-code npm run eval:extraction       (on the claude CLI's own login)
// The folder holds the photos and expected.json:
//   [{ "files": ["tomater.jpg"] | ["front.jpg", "date.jpg"] | ["front.jpg", "barcode.jpg", "date.jpg"],
//      "kinds": ["front", "date"] (what each photo shows, optional: by default the item, then its
//      barcode if there are three, then its date), "expiry_date": "2028-03-12" | null,
//      "name": "tomat" (a word the name must contain, optional), "category": "konserves" (optional) }]
// Passing (milestone 2): at least 90 % of the dates right or flagged for review, and no wrong date
// unflagged. Exit code 1 if not.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CAPTURE_SCHEMA, capturePrompt, interpretExtraction, todayIn, type PhotoKind, type ReadResult } from '@shelfkeeper/shared';
import { readPhoto, storePhoto } from '../apps/server/src/photos.ts';
import { createReaderLlm } from '../apps/server/src/reader.ts';

interface Case {
  files: string[];
  kinds?: PhotoKind[];
  expiry_date: string | null;
  name?: string;
  category?: string;
}

const dir = resolve(process.argv[2] || 'fixtures/captures');
const cases = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Case[];
const llm = createReaderLlm();
if (!llm) {
  console.error('Set ANTHROPIC_API_KEY, or SHELFKEEPER_READ_WITH=claude-code (and SHELFKEEPER_MODEL to try another model).');
  process.exit(2);
}
if (!cases.length) {
  console.error(`No cases in ${join(dir, 'expected.json')}.`);
  process.exit(2);
}
const today = todayIn();
const work = mkdtempSync(join(tmpdir(), 'sk-eval-'));
let right = 0;
let flagged = 0;
let wrongUnflagged = 0;
let productRight = 0;
let productChecked = 0;
let cost = 0;

for (const c of cases) {
  let read: ReadResult;
  try {
    const images = [];
    for (const f of c.files) {
      const stored = await storePhoto(work, readFileSync(join(dir, f)));
      images.push({ mediaType: 'image/jpeg', data: (await readPhoto(work, stored.id)).toString('base64') });
    }
    const kinds = c.kinds ?? (['front', 'barcode', 'date'] as const).filter((k) => c.files.length === 3 || k !== 'barcode').slice(0, c.files.length);
    const { system, prompt } = capturePrompt({ today, photos: kinds });
    const answer = await llm.ask({ system, prompt, schema: CAPTURE_SCHEMA, images });
    cost += answer.costUsd;
    read = interpretExtraction(answer.data, today);
  } catch (e) {
    // The app saves a failed read for review, so it counts as flagged.
    console.log(`⚑ failed                ${c.files.join(' + ')}: ${(e as Error).message}`);
    flagged++;
    continue;
  }
  let mark: string;
  if (read.expiry_date === c.expiry_date) {
    right++;
    mark = read.needs_review ? '✓ (flagged)' : '✓';
  } else if (read.needs_review) {
    flagged++;
    mark = '⚑ wrong, flagged';
  } else {
    wrongUnflagged++;
    mark = '✗ WRONG, NOT FLAGGED';
  }
  let productNote = '';
  if (c.name || c.category) {
    productChecked++;
    const ok = (!c.name || read.name.toLowerCase().includes(c.name.toLowerCase())) && (!c.category || read.category === c.category);
    if (ok) productRight++;
    else productNote = `  product: got "${read.name}" (${read.category})`;
  }
  const got = `${read.expiry_date ?? 'no date'} "${read.date_raw ?? ''}"`;
  console.log(`${mark.padEnd(22)} ${c.files.join(' + ')}: expected ${c.expiry_date ?? 'no date'}, got ${got}${read.review_reason ? ` [${read.review_reason}]` : ''}${productNote}`);
}

const n = cases.length;
const pct = (x: number, of: number) => `${Math.round((x / of) * 1000) / 10} %`;
console.log(`
Dates right:            ${right}/${n} (${pct(right, n)})
Right or flagged:       ${right + flagged}/${n} (${pct(right + flagged, n)})
Wrong and NOT flagged:  ${wrongUnflagged}
Products right:         ${productChecked ? `${productRight}/${productChecked} (${pct(productRight, productChecked)})` : 'not checked'}
Cost:                   $${cost.toFixed(4)} with ${llm.model}`);
const pass = (right + flagged) / n >= 0.9 && wrongUnflagged === 0;
console.log(pass ? '\nPASS (M2: ≥ 90 % right or flagged, none wrong unflagged)' : '\nFAIL (M2 needs ≥ 90 % right or flagged, and none wrong unflagged)');
process.exit(pass ? 0 : 1);
