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
