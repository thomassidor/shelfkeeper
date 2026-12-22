// Turning the model's reading of a photo into a batch: check the answer against the schema, clean
// the date, and decide whether a person should look at it. Pure, so it can be tested without a
// model; the server's reader calls it.
import { z } from 'zod';
import { reviewReasons, normalizeExpiry, daysBetween } from './dates.ts';
import { CaptureExtraction, IsoDate, SupplyGroup, type Category, type DatePrecision, type DateType, type PhotoKind } from './schemas.ts';

/**
 * The JSON schema the model answers in (structured output), from the zod schema. Structured output
 * takes no numeric or length limits, and every object must be closed, so those are left out here;
 * zod checks the limits on the answer.
 */
export const CAPTURE_SCHEMA = modelSchema(z.toJSONSchema(CaptureExtraction, { target: 'draft-07' }) as Record<string, unknown>);

function modelSchema(node: unknown): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'format'].includes(k)) continue;
    if (k === 'properties') out[k] = Object.fromEntries(Object.entries(v as object).map(([p, q]) => [p, modelSchema(q)]));
    else if (k === 'items' || k === 'anyOf') out[k] = Array.isArray(v) ? v.map(modelSchema) : modelSchema(v);
    else out[k] = v;
  }
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}

/** A product known before reading: what its barcode remembers (table products), or the batch this is one more of. */
export interface KnownProduct {
  /** null for one more of a batch without a barcode. */
  barcode: string | null;
  name: string;
  brand: string | null;
  category: Category;
  unit_size: string | null;
  supply_group: SupplyGroup | null;
}

export interface ReadResult {
  name: string;
  brand: string | null;
  category: Category;
  unit_size: string | null;
  quantity: number;
  barcode: string | null;
  supply_group: SupplyGroup | null;
  date_type: DateType;
  date_raw: string | null;
  expiry_date: string | null;
  date_precision: DatePrecision | null;
  ai_confidence: number | null;
  needs_review: boolean;
  review_reason: string | null;
}

/** A batch that could not be read at all: saved anyway, for a person to fill in. */
export function failedRead(reason = 'Aflæsning fejlede', known?: KnownProduct | null): ReadResult {
  return {
    name: known?.name ?? 'Ukendt vare',
    brand: known?.brand ?? null,
    category: known?.category ?? 'andet',
    unit_size: known?.unit_size ?? null,
    quantity: 1,
    barcode: known?.barcode ?? null,
    supply_group: known?.supply_group ?? null,
    date_type: 'best_before',
    date_raw: null,
    expiry_date: null,
    date_precision: null,
    ai_confidence: null,
    needs_review: true,
    review_reason: reason,
  };
}

// A group the model got wrong (or an answer from before groups) must not fail the whole read.
const Answer = CaptureExtraction.extend({ supply_group: SupplyGroup.nullish().catch(null) });

/** A barcode as read, without spaces; null unless it is an EAN/UPC whose check digit fits, so one misread digit is caught. */
export function validBarcode(read: string | null | undefined): string | null {
  const code = read?.replace(/\s/g, '') ?? '';
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return null;
  // from the right, the digits before the check digit weigh 3, 1, 3, …
  const sum = [...code.slice(0, -1)].reverse().reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === Number(code.at(-1)) ? code : null;
}

/** A two-digit year in what was read ("12.03.27", "03/27"), as opposed to a four-digit one. */
const twoDigitYear = (raw: string | null) => !!raw && /(^|[^\d])\d{1,2}[./\-\s]\d{2}([^\d]|$)/.test(raw) && !/\d{4}/.test(raw);

/**
 * The model's answer → the batch to save. An answer that doesn't fit the schema is a failed read.
 * A known product wins over what the model made of the package, its barcode too, so only the date
 * comes from the photo.
 */
export function interpretExtraction(raw: unknown, today: string, known?: KnownProduct | null): ReadResult {
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) return failedRead('Aflæsningen gav et ugyldigt svar', known);
  const x = parsed.data;
  const reasons: string[] = [];

  // The date: a real yyyy-mm-dd, normalised to the end of its month or year.
  let expiry: string | null = null;
  let precision: DatePrecision | null = null;
  if (x.date_type !== 'none' && x.expiry_date) {
    if (IsoDate.safeParse(x.expiry_date).success) {
      precision = x.date_precision ?? 'day';
      expiry = normalizeExpiry(x.expiry_date, precision);
    } else {
      reasons.push('Datoen kunne ikke tolkes');
    }
  }
  if (expiry && twoDigitYear(x.date_raw) && daysBetween(expiry, today) > 365) {
    reasons.push('Årstallet er måske læst forkert');
  }

  const product = known ?? null;
  const barcode = product ? product.barcode : validBarcode(x.barcode);
  const category = product?.category ?? x.category;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const confidence = { product: product ? 1 : clamp(x.confidence.product), date: clamp(x.confidence.date) };

  for (const r of reviewReasons({ category, date_type: x.date_type, expiry_date: expiry, confidence }, today)) {
    if (!(r === 'Datoen kunne ikke læses' && reasons.includes('Datoen kunne ikke tolkes'))) reasons.push(r);
  }
  if (x.date_type !== 'none' && !x.expiry_date && !reasons.includes('Datoen kunne ikke læses')) reasons.push('Datoen kunne ikke læses');

  return {
    name: product?.name ?? x.name.trim().slice(0, 120),
    brand: product ? product.brand : x.brand?.trim() || null,
    category,
    unit_size: product ? product.unit_size : x.unit_size?.trim() || null,
    quantity: Math.min(Math.max(1, x.quantity_visible), 99),
    barcode,
    supply_group: product?.supply_group ?? x.supply_group ?? null,
    date_type: x.date_type,
    date_raw: x.date_raw?.slice(0, 120) ?? null,
    expiry_date: expiry,
    date_precision: expiry ? precision : null,
    ai_confidence: Math.round(Math.min(confidence.product, confidence.date) * 100) / 100,
    needs_review: reasons.length > 0,
    review_reason: reasons.length ? reasons.join(' · ') : null,
  };
}

/** The instructions for reading a package. Danish and Nordic date formats, and what not to mistake for one. */
export function capturePrompt(options: { today: string; known?: KnownProduct | null; photos: PhotoKind[] }): { system: string; prompt: string } {
  const system = `Du aflæser madvarer fra fotos til en dansk husstands forrådsliste. Svar kun med det angivne JSON-format.

Produkt:
- name: kort, genkendeligt navn på dansk, fx "Hakkede tomater", "Kildevand", "Havregryn". Ikke mærket i navnet.
- brand: mærket, hvis det står der, ellers null.
- category: én af kategorierne. vand er drikkevand på flaske/dunk; drikkevarer er alt andet at drikke. køl er varer der skal på køl, frost er frostvarer.
- unit_size: mængde pr. enhed som på pakken, fx "400 g", "1,5 L", ellers null.
- quantity_visible: antal enheder i en multipak (fx 4 ved en 4-pak), ellers 1.
- barcode: EAN-cifrene under stregkoden, kun hvis hvert ciffer kan læses sikkert, ellers null.
- supply_group: hvad varen tæller som i et beredskabslager (myndighedernes grupper): vand (drikkevand), korn (havregryn, müsli, cornflakes), brød (knækbrød, langtidsholdbart rugbrød, skibskiks), tørvarer (pasta, ris, nudler, couscous, bulgur, quinoa, mel), proteiner (fisk og kød på dåse, boller i karry, bønner, kikærter, linser, torskerogn, peanutbutter), grøntsager (grøntsager og frugt på dåse, glas eller karton, fx hakkede tomater, majs, ærter og gulerødder), snacks (nødder, kiks, tørret frugt, chokolade, proteinbarer), smagsgivere (olie, ketchup, sojasauce, pesto, bouillon, krydderier, kokosmælk), ingen (alt andet: drikkevarer der ikke er vand, køle- og frostvarer, varer der ikke er mad).

Dato:
- date_type: best_before for "Bedst før", "Bedst før udgangen af", "Mindst holdbar til", "Best before (end)", "BBE", "BF", "Bäst före", "Best før", "Parasta ennen", "Mindestens haltbar bis", "À consommer de préférence avant". use_by for "Sidste anvendelsesdato", "Anvendes senest", "Use by", "Förbrukas senast", "Siste forbruksdag", "Viimeinen käyttöpäivä", "Zu verbrauchen bis". none hvis der ikke er nogen udløbsdato (fx salt, sukker).
- date_raw: datoteksten præcis som den står, med præfiks, fx "BF 12.03.27" eller "Best før: 03/2028".
- expiry_date: datoen som yyyy-mm-dd. Datoer skrives dag-måned-år (12.03.27 er 12. marts 2027), med punktum, skråstreg, bindestreg eller mellemrum. To-cifret år er 20xx. Står der kun måned og år, brug den 1. i måneden og date_precision "month"; kun år: 1. januar og "year". Ellers "day".
- Prikprintede (dot-matrix) eller prægede datoer er ofte svage: læs dem omhyggeligt, og sæt confidence.date lavt, hvis du er i tvivl om et ciffer.
- Forveksl ikke udløbsdato med produktionsdato ("Prod.", "Pakket", "Packed", "Tillverkad"), batch- eller lotnumre ("L", "LOT", "Batch") eller klokkeslæt ved siden af datoen. Hvis kun sådanne står der, er expiry_date null.
- Hvis datoen ikke kan ses eller læses, er expiry_date null, og date_type er stadig den type pakken normalt har.

confidence: product og date mellem 0 og 1: hvor sikker du er på hhv. produktet og datoen. Vær ærlig: lav sikkerhed sender varen til en person, der tjekker den; en forkert dato med høj sikkerhed er det værste.
notes: kort bemærkning, hvis noget er usikkert, ellers null.`;
  const parts = [`I dag er ${options.today}.`];
  parts.push(photoLayout(options.photos));
  if (options.known) {
    const k = options.known;
    parts.push(
      `Kendt produkt${k.barcode ? ' (fra stregkoden)' : ''}: ${k.name}${k.brand ? `, ${k.brand}` : ''}, kategori ${k.category}${k.unit_size ? `, ${k.unit_size}` : ''}${k.supply_group ? `, beredskabsgruppe ${k.supply_group}` : ''}. Brug disse produktdata, og læg vægten på at aflæse datoen.`,
    );
  }
  return { system, prompt: parts.join('\n') };
}

const SHOWS: Record<PhotoKind, string> = { front: 'varen', barcode: 'stregkoden', date: 'datoen' };

/** Which photo shows what, and where to look for what has no photo of its own. */
export function photoLayout(kinds: PhotoKind[]): string {
  const lines =
    kinds.length === 1 ? [`Billedet viser ${SHOWS[kinds[0]!]}.`] : [kinds.map((k, i) => `billede ${i + 1} viser ${SHOWS[k]}`).join(', ') + '.'];
  lines[0] = lines[0]!.charAt(0).toUpperCase() + lines[0]!.slice(1);
  const elsewhere = (['barcode', 'date'] as const).filter((k) => !kinds.includes(k)).map((k) => SHOWS[k]);
  if (elsewhere.length) lines.push(`${elsewhere.join(' og ').replace(/^./, (c) => c.toUpperCase())} står måske på ${kinds.length === 1 ? 'samme billede' : 'et af billederne'}.`);
  return lines.join(' ');
}
