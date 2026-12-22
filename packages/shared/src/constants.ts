// The enums' values, without zod, so the web app can use them cheaply.
export const CATEGORIES = [
  'konserves',
  'tørvarer',
  'pasta_ris_korn',
  'drikkevarer',
  'vand',
  'frost',
  'køl',
  'snacks',
  'baby',
  'andet',
] as const;

export const LOCATIONS = ['forrådskammer', 'køleskab', 'fryser', 'kælder', 'andet'] as const;

/** The photos of a capture, in the order they are taken and shown: the item, its barcode, its date. */
export const PHOTO_KINDS = ['front', 'barcode', 'date'] as const;

/** Sorts a batch's photos as PHOTO_KINDS orders them. */
export const byPhotoKind = (a: { kind: (typeof PHOTO_KINDS)[number] }, b: { kind: (typeof PHOTO_KINDS)[number] }) =>
  PHOTO_KINDS.indexOf(a.kind) - PHOTO_KINDS.indexOf(b.kind);

export const DATE_TYPES = ['best_before', 'use_by', 'none'] as const;
export const DATE_PRECISIONS = ['day', 'month', 'year'] as const;
export const ITEM_STATUSES = ['active', 'consumed', 'discarded'] as const;

/**
 * The groups of the authorities' preparedness advice (kriseinformation.dk's calculator): what a
 * batch counts towards on the Beredskab page. "ingen" counts towards nothing (cleaning, spices in
 * the fridge, …).
 */
export const SUPPLY_GROUPS = ['vand', 'korn', 'brød', 'tørvarer', 'proteiner', 'grøntsager', 'snacks', 'smagsgivere', 'ingen'] as const;

export const DIETS = ['ingen', 'vegetar', 'vegansk', 'pescetar'] as const;
export const MEALS = ['warm', 'cold'] as const;

/** Date photos in one capture: one product with this many dates at most. */
export const MAX_DATES = 10;

export const MIN_PASSWORD_LENGTH = 10;
