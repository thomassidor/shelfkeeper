// Danish words for the enums, for the UI and the CSV export.
import type { Category, DatePrecision, DateType, Family, Location, PhotoKind, SupplyGroup } from './schemas.ts';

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

export const PHOTO_KIND_LABELS: Record<PhotoKind, string> = {
  front: 'Varen',
  barcode: 'Stregkoden',
  date: 'Datoen',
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

export const SUPPLY_GROUP_LABELS: Record<SupplyGroup, string> = {
  vand: 'Drikkevand',
  korn: 'Korn og morgenmad',
  brød: 'Brød og knækbrød',
  tørvarer: 'Pasta, ris og tørvarer',
  proteiner: 'Proteiner',
  grøntsager: 'Grøntsager',
  snacks: 'Snacks og søde sager',
  smagsgivere: 'Smagsgivere',
  ingen: 'Tæller ikke med',
};

export const DIET_LABELS: Record<Family['diet'], string> = {
  ingen: 'Spiser alt',
  vegetar: 'Vegetar',
  vegansk: 'Vegansk',
  pescetar: 'Pescetar',
};

export const MEALS_LABELS: Record<Family['meals'], string> = {
  warm: 'Varm mad',
  cold: 'Kold mad',
};
