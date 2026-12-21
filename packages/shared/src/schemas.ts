// The shapes the API and the AI reading share. The server validates with them; the web app uses
// the inferred types.
import { z } from 'zod';
import { CATEGORIES, DATE_TYPES, LOCATIONS } from './constants.ts';

export { CATEGORIES, DATE_TYPES, LOCATIONS };

export const Category = z.enum(CATEGORIES);
export type Category = z.infer<typeof Category>;

export const Location = z.enum(LOCATIONS);
export type Location = z.infer<typeof Location>;

export const DateType = z.enum(DATE_TYPES);
export type DateType = z.infer<typeof DateType>;

export const DatePrecision = z.enum(['day', 'month', 'year']);
export type DatePrecision = z.infer<typeof DatePrecision>;

export const ItemStatus = z.enum(['active', 'consumed', 'discarded']);
export type ItemStatus = z.infer<typeof ItemStatus>;

/** yyyy-mm-dd that is a real calendar date. */
export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datoen skal skrives som åååå-mm-dd')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'Datoen findes ikke');

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

/** A batch entered by hand (M1) or confirmed after reading. */
export const ItemCreate = z.object({
  name: text(120),
  brand: optionalText(120),
  category: Category,
  quantity: z.number().int().min(1).max(9999).default(1),
  unit_size: optionalText(40),
  location: Location.optional(),
  date_type: DateType,
  expiry_date: IsoDate.nullish().transform((v) => v ?? null),
  date_precision: DatePrecision.nullish().transform((v) => v ?? null),
  date_raw: optionalText(120),
  barcode: optionalText(32),
});
export type ItemCreate = z.input<typeof ItemCreate>;

export const ItemPatch = z
  .object({
    name: text(120),
    brand: optionalText(120),
    category: Category,
    quantity: z.number().int().min(0).max(9999),
    unit_size: optionalText(40),
    location: Location,
    date_type: DateType,
    expiry_date: IsoDate.nullable(),
    date_precision: DatePrecision.nullable(),
    date_raw: optionalText(120),
    barcode: optionalText(32),
    /** Approving in the review queue clears the flag. */
    needs_review: z.literal(false),
    /** Undo of "Brugt én" or "Kasseret" sets it back to active. */
    status: ItemStatus,
  })
  .partial();
export type ItemPatch = z.input<typeof ItemPatch>;

export const ItemQuery = z.object({
  status: ItemStatus.optional(),
  category: Category.optional(),
  location: Location.optional(),
  q: z.string().trim().max(120).optional(),
});

export const ConsumeBody = z.object({ count: z.number().int().min(1).max(9999).default(1) });
/** Without a count the whole batch is discarded; with one, that many units. */
export const DiscardBody = z.object({ count: z.number().int().min(1).max(9999).optional() });

export const LoginBody = z.object({
  email: z.string().trim().toLowerCase().email('Skriv en gyldig e-mailadresse').max(200),
  password: z.string().min(1, 'Skriv din adgangskode').max(500),
});

export const SetupCodeBody = z.object({ code: z.string().trim().min(4, 'Skriv engangskoden').max(64) });

export const PasswordBody = z.object({
  password: z.string().min(10, 'Adgangskoden skal være mindst 10 tegn').max(500),
});

export const UserCreate = z.object({
  name: z.string().trim().min(1, 'Skriv et navn').max(80),
  login: z.string().trim().toLowerCase().email('Skriv en gyldig e-mailadresse').max(100),
  role: z.enum(['member', 'admin']).default('member'),
});

/** A user as the API shows them (no secrets). */
export interface PublicUser {
  id: number;
  name: string;
  login: string | null;
  role: string;
  hasPassword: boolean;
  hasSetupCode: boolean;
  setupExpiresAt: string | null;
  mustSetPassword: boolean;
  disabled: boolean;
}

export const Item = z.object({
  id: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  category: Category,
  quantity: z.number().int(),
  unit_size: z.string().nullable(),
  location: Location,
  date_type: DateType,
  expiry_date: z.string().nullable(),
  date_precision: DatePrecision.nullable(),
  date_raw: z.string().nullable(),
  barcode: z.string().nullable(),
  status: ItemStatus,
  needs_review: z.boolean(),
  review_reason: z.string().nullable(),
  ai_confidence: z.number().nullable(),
  capture_status: z.enum(['reading', 'failed']).nullable(),
  /** Photos of the batch, newest first (front, then date). */
  photos: z.array(z.object({ id: z.string(), kind: z.enum(['front', 'date']) })),
  created_by: z.number().int().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  closed_at: z.string().nullable(),
});
export type Item = z.infer<typeof Item>;

export const Settings = z.object({
  /** "Brug snart" this many days before a use_by date. */
  use_by_soon_days: z.number().int().min(0).max(60),
  /** "Brug snart" this many days before a best_before date. */
  best_before_soon_days: z.number().int().min(0).max(730),
  /** Daily notification, HH:MM in the server's time zone. */
  notify_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekly_summary: z.boolean(),
  default_location: Location,
});
export type Settings = z.infer<typeof Settings>;
export const SettingsPatch = Settings.partial();

export const DEFAULT_SETTINGS: Settings = {
  use_by_soon_days: 3,
  best_before_soon_days: 60,
  notify_time: '08:00',
  weekly_summary: true,
  default_location: 'forrådskammer',
};

/** What the model returns for a capture (M2). */
export const CaptureExtraction = z.object({
  name: z.string().min(1),
  brand: z.string().nullable(),
  category: Category,
  unit_size: z.string().nullable(),
  quantity_visible: z.number().int(),
  barcode: z.string().nullable(),
  date_type: DateType,
  date_raw: z.string().nullable(),
  expiry_date: z.string().nullable(),
  date_precision: DatePrecision.nullable(),
  // Out-of-range numbers are clamped by interpretExtraction rather than failing the whole read.
  confidence: z.object({ product: z.number(), date: z.number() }),
  notes: z.string().nullable(),
});
export type CaptureExtraction = z.infer<typeof CaptureExtraction>;

export type OverviewSectionKey = 'review' | 'expired' | 'soon' | 'six_months' | 'rest';
/** Batches of one product (same barcode, else same name), oldest first. */
export interface Product {
  /** "b:<barcode>" or "n:<name in lower case>"; the product page's address. */
  key: string;
  name: string;
  brand: string | null;
  category: Item['category'];
  unit_size: string | null;
  /** Units in all its batches. */
  quantity: number;
  batches: Item[];
}

export interface Overview {
  today: string;
  /** Each product sits in the section of its oldest batch; a batch to check stands on its own. */
  sections: { key: OverviewSectionKey; title: string; products: Product[] }[];
}

export interface ApiError {
  error: { code: string; message: string };
}
