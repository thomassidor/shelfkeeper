// The shapes the API and the AI reading share. The server validates with them; the web app uses
// the inferred types.
import { z } from 'zod';
import { CATEGORIES, DATE_PRECISIONS, DATE_TYPES, DIETS, ITEM_STATUSES, LOCATIONS, MEALS, MIN_PASSWORD_LENGTH, PHOTO_KINDS, SUPPLY_GROUPS } from './constants.ts';
import { isTimeZone } from './dates.ts';

export const PhotoKind = z.enum(PHOTO_KINDS);
export type PhotoKind = z.infer<typeof PhotoKind>;

export const Category = z.enum(CATEGORIES);
export type Category = z.infer<typeof Category>;

export const Location = z.enum(LOCATIONS);
export type Location = z.infer<typeof Location>;

export const DateType = z.enum(DATE_TYPES);
export type DateType = z.infer<typeof DateType>;

/** What a batch counts towards in the preparedness advice; null: not chosen (guessed from the category). */
export const SupplyGroup = z.enum(SUPPLY_GROUPS);
export type SupplyGroup = z.infer<typeof SupplyGroup>;

export const DatePrecision = z.enum(DATE_PRECISIONS);
export type DatePrecision = z.infer<typeof DatePrecision>;

export const ItemStatus = z.enum(ITEM_STATUSES);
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

/** A batch entered by hand. */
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
  supply_group: SupplyGroup.nullish().transform((v) => v ?? null),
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
    supply_group: SupplyGroup.nullable(),
    /** Approving in the review queue clears the flag. */
    needs_review: z.literal(false),
    /** Undo of "Brugt én" or "Kasseret" sets it back to active. */
    status: ItemStatus,
  })
  .partial();
export type ItemPatch = z.input<typeof ItemPatch>;

export const ItemQuery = z.object({
  category: Category.optional(),
  location: Location.optional(),
});

export const ConsumeBody = z.object({ count: z.number().int().min(1).max(9999).default(1) });
/** Without a count the whole batch is discarded; with one, that many units. */
export const DiscardBody = z.object({ count: z.number().int().min(1).max(9999).optional() });

export const LoginBody = z.object({
  // an email, or the admin's login as SHELFKEEPER_ADMIN has it ("admin" by default)
  email: z.string().trim().toLowerCase().min(1, 'Skriv din e-mail').max(200),
  password: z.string().min(1, 'Skriv din adgangskode').max(500),
});

/** A phone's push subscription, as PushSubscription.toJSON() gives it. */
export const PushSubscriptionBody = z.object({
  endpoint: z.string().url().startsWith('https://').max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export const PushEndpointBody = z.object({ endpoint: z.string().max(1000) });

/** The fields that come with the photos of a capture (multipart, so all text). */
export const CaptureFields = z.object({
  /** Made on the phone, one per capture: sent again after a lost answer, it isn't saved twice. */
  id: z.string().min(8).max(64).optional(),
  /** The batch this is one more of ("Tilføj én mere"). */
  like: z.string().max(64).optional(),
  /** "Flere af den samme?" on the phone. */
  quantity: z.coerce.number().int().min(1).max(99).optional(),
  /** How many of each date, "2,1,3" (one number without a date photo). Sent when the person chose; it wins over the photo. */
  quantities: z
    .string()
    .regex(/^\d{1,2}(,\d{1,2})*$/)
    .transform((s) => s.split(',').map(Number))
    .refine((l) => l.every((n) => n >= 1), 'Antal skal være mindst 1')
    .optional(),
  location: Location.optional(),
});

export const SetupCodeBody = z.object({ code: z.string().trim().min(4, 'Skriv engangskoden').max(64) });

const email = z.string().trim().toLowerCase().email('Skriv en gyldig e-mailadresse').max(100);

export const PasswordBody = z.object({
  password: z.string().min(MIN_PASSWORD_LENGTH, `Adgangskoden skal være mindst ${MIN_PASSWORD_LENGTH} tegn`).max(500),
  /** The first admin's own e-mail, when mustChooseLogin. */
  login: email.optional(),
  /** The phone's time zone: the household's, when the first admin sets the app up. */
  timeZone: z.string().max(100).optional(),
});

/** An Anthropic API key or a Claude Code token. */
export const ReadingBody = z.object({ key: z.string().trim().min(1, 'Skriv nøglen').max(1000) });

export const UserCreate = z.object({
  name: z.string().trim().min(1, 'Skriv et navn').max(80),
  login: email,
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
  /** The first admin, whose login isn't set on the server: chooses an e-mail with the password. */
  mustChooseLogin: boolean;
  disabled: boolean;
}

/** How long a product usually keeps after its best before, and what shows that it has gone off (keeping.ts). */
export const Keeping = z.object({
  /** Days after the date it is usually still as good as new. */
  good_days: z.number().int(),
  /** Days after the date most people would find it too old. */
  limit_days: z.number().int(),
  why: z.string(),
  look: z.string(),
  smell: z.string().nullable(),
  taste: z.string().nullable(),
});
export type Keeping = z.infer<typeof Keeping>;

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
  supply_group: SupplyGroup.nullable(),
  status: ItemStatus,
  needs_review: z.boolean(),
  review_reason: z.string().nullable(),
  ai_confidence: z.number().nullable(),
  capture_status: z.enum(['reading', 'failed']).nullable(),
  /** Photos of the batch: the item, its barcode, its date (as many as were taken). */
  photos: z.array(z.object({ id: z.string(), kind: PhotoKind })),
  created_by: z.number().int().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  closed_at: z.string().nullable(),
  /** Only on a best before, once Claude has been asked about the product. */
  keeping: Keeping.nullable(),
});
export type Item = z.infer<typeof Item>;

/** A child, by birth month (yyyy-mm), so the age keeps itself up to date. The name is only for the list. */
export const Child = z.object({
  name: z.string().trim().max(40).default(''),
  born: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Fødselsmåned skrives åååå-mm'),
});
export type Child = z.infer<typeof Child>;

/** Who the stock has to feed, and how: the preparedness targets are worked out from it. */
export const Family = z.object({
  adults: z.number().int().min(0).max(12),
  children: z.array(Child).max(12),
  pets: z.boolean(),
  /** Warm meals need a camping stove; cold ones more bread and grain, no pasta. */
  meals: z.enum(MEALS),
  diet: z.enum(DIETS),
  /** The authorities say 3 days. */
  days: z.number().int().min(1).max(30),
});
export type Family = z.infer<typeof Family>;

export const Settings = z.object({
  /** "Brug snart" this many days before a use_by date. */
  use_by_soon_days: z.number().int().min(0).max(60),
  /** "Brug snart" this many days before a best_before date. */
  best_before_soon_days: z.number().int().min(0).max(730),
  /** Daily notification, HH:MM in the household's time zone. */
  notify_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  weekly_summary: z.boolean(),
  default_location: Location,
  /** The household's time zone, taken from the phone that set the app up; TZ on the server wins over it. */
  time_zone: z.string().max(100).refine(isTimeZone, 'Ukendt tidszone').nullable(),
  family: Family,
  /** Ids of the preparedness checklist that are in the house. */
  preparedness_checked: z.array(z.string().max(40)).max(100),
});
export type Settings = z.infer<typeof Settings>;
export const SettingsPatch = Settings.partial();

export const DEFAULT_SETTINGS: Settings = {
  use_by_soon_days: 3,
  best_before_soon_days: 60,
  notify_time: '08:00',
  weekly_summary: true,
  default_location: 'forrådskammer',
  time_zone: null,
  family: { adults: 0, children: [], pets: false, meals: 'warm', diet: 'ingen', days: 3 },
  preparedness_checked: [],
};

/** What the model returns for a capture. */
export const CaptureExtraction = z.object({
  name: z.string().min(1),
  brand: z.string().nullable(),
  category: Category,
  unit_size: z.string().nullable(),
  quantity_visible: z.number().int(),
  barcode: z.string().nullable(),
  supply_group: SupplyGroup.nullable(),
  date_type: DateType,
  date_raw: z.string().nullable(),
  expiry_date: z.string().nullable(),
  date_precision: DatePrecision.nullable(),
  // Out-of-range numbers are clamped by interpretExtraction rather than failing the whole read.
  confidence: z.object({ product: z.number(), date: z.number() }),
  notes: z.string().nullable(),
});
export type CaptureExtraction = z.infer<typeof CaptureExtraction>;

export type OverviewSectionKey = 'review' | 'expired' | 'still_good' | 'soon' | 'six_months' | 'rest';
/** Batches of one product (same barcode, else same name), oldest first. */
export interface Product {
  /** "b:<barcode>" or "n:<name in lower case>"; the product page's address. */
  key: string;
  name: string;
  brand: string | null;
  category: Item['category'];
  unit_size: string | null;
  supply_group: Item['supply_group'];
  /** Units in all its batches. */
  quantity: number;
  batches: Item[];
}

export interface Overview {
  today: string;
  /**
   * Each product sits in the section of its oldest batch, or in still_good when all that is past its
   * date probably still is; a batch to check stands on its own.
   */
  sections: { key: OverviewSectionKey; title: string; products: Product[] }[];
}
