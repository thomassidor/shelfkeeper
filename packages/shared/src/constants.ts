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

export const DATE_TYPES = ['best_before', 'use_by', 'none'] as const;

/**
 * The groups of the authorities' preparedness advice (kriseinformation.dk's calculator): what a
 * batch counts towards on the Beredskab page. "ingen" counts towards nothing (cleaning, spices in
 * the fridge, …).
 */
export const SUPPLY_GROUPS = ['vand', 'korn', 'brød', 'tørvarer', 'proteiner', 'grøntsager', 'snacks', 'smagsgivere', 'ingen'] as const;

export const DIETS = ['ingen', 'vegetar', 'vegansk', 'pescetar'] as const;
export const MEALS = ['warm', 'cold'] as const;
