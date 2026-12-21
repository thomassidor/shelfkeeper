// Danish words for the enums, for the UI and the CSV export.
import type { Category, DatePrecision, DateType, Location } from './schemas.ts';

export const CATEGORY_LABELS: Record<Category, string> = {
  konserves: 'Konserves',
  tørvarer: 'Tørvarer',
  pasta_ris_korn: 'Pasta, ris og korn',
  drikkevarer: 'Drikkevarer',
  vand: 'Vand',
  frost: 'Frost',
  køl: 'Køl',
  snacks: 'Snacks',
  baby: 'Baby',
  andet: 'Andet',
};

export const LOCATION_LABELS: Record<Location, string> = {
  forrådskammer: 'Forrådskammer',
  køleskab: 'Køleskab',
  fryser: 'Fryser',
  kælder: 'Kælder',
  andet: 'Andet',
};

export const DATE_TYPE_LABELS: Record<DateType, string> = {
  best_before: 'Bedst før',
  use_by: 'Sidste anvendelsesdato',
  none: 'Ingen dato',
};

export const PRECISION_LABELS: Record<DatePrecision, string> = {
  day: 'Dag',
  month: 'Måned',
  year: 'År',
};
