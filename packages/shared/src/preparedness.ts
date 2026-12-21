// Preparedness: what the household should have to manage on its own, and how the stock compares.
// The targets are the authorities' advice for Danish households ("Forberedt på kriser",
// kriseinformation.dk and its calculator, as of December 2026): per person for 3 days, 9 litres of
// drinking water and the food below (drained weight, without packaging), food that keeps outside
// the fridge and the freezer. Children count as whole persons there, as here; their ages decide
// the extras (nappies under 3, infant formula under 1, children's medicine). Pure, so it can be
// tested; the server and the web app both use it.
import { addMonths, daysBetween } from './dates.ts';
import { groupByProduct } from './grouping.ts';
import type { Category, Family, Item, Product, SupplyGroup } from './schemas.ts';

/** The food groups that have a target. */
export const FOOD_GROUPS = ['korn', 'brød', 'tørvarer', 'proteiner', 'grøntsager', 'snacks'] as const;
export type FoodGroup = (typeof FOOD_GROUPS)[number];

/** Litres of drinking water per person per day. */
export const WATER_LITRES_PER_DAY = 3;
/** The days the advice is written for; targets scale with Family.days. */
export const ADVICE_DAYS = 3;

type Diet = Family['diet'];
type Meals = Family['meals'];

/** Grams per person for 3 days, by diet and warm or cold meals: the calculator's numbers. */
const GRAMS: Record<Diet, Record<Meals, Record<FoodGroup, number>>> = {
  ingen: {
    warm: { korn: 500, brød: 500, tørvarer: 500, proteiner: 600, grøntsager: 1500, snacks: 100 },
    cold: { korn: 750, brød: 750, tørvarer: 0, proteiner: 600, grøntsager: 1500, snacks: 100 },
  },
  vegetar: {
    warm: { korn: 500, brød: 500, tørvarer: 500, proteiner: 600, grøntsager: 1500, snacks: 100 },
    cold: { korn: 800, brød: 800, tørvarer: 0, proteiner: 600, grøntsager: 1500, snacks: 100 },
  },
  vegansk: {
    warm: { korn: 500, brød: 500, tørvarer: 500, proteiner: 600, grøntsager: 1500, snacks: 100 },
    cold: { korn: 800, brød: 800, tørvarer: 1600, proteiner: 600, grøntsager: 1500, snacks: 100 },
  },
  pescetar: {
    warm: { korn: 500, brød: 500, tørvarer: 500, proteiner: 600, grøntsager: 1500, snacks: 100 },
    cold: { korn: 800, brød: 800, tørvarer: 0, proteiner: 600, grøntsager: 1500, snacks: 100 },
  },
};

/** The calculator's examples for each group, so a shortfall says what to buy. */
const EXAMPLES: Record<FoodGroup | 'smagsgivere', string> = {
  korn: 'havregryn, müsli',
  brød: 'knækbrød, langtidsholdbart rugbrød',
  tørvarer: 'pasta, nudler, couscous',
  proteiner: 'boller i karry, fisk på dåse, bønner',
  grøntsager: 'hakkede tomater, majs, ærter og gulerødder',
  snacks: 'nødder, grovkiks, tørret frugt, mørk chokolade',
  smagsgivere: 'olie, ketchup, sojasauce, pesto, bouillon, krydderier',
};
const DIET_EXAMPLES: Partial<Record<Diet, Partial<Record<FoodGroup | 'smagsgivere', string>>>> = {
  vegetar: { proteiner: 'kikærter, bønner', smagsgivere: 'olie, sojasauce, pesto, bouillon, krydderier' },
  vegansk: { proteiner: 'kikærter, linser, bønner', tørvarer: 'couscous, bulgur, ris, quinoa, risnudler', snacks: 'nødder, tørret frugt, veganske proteinbarer', smagsgivere: 'kokosmælk, vegansk bouillon, vegansk pesto, sojasauce, krydderier' },
  pescetar: { proteiner: 'fisk på dåse, kikærter, bønner', smagsgivere: 'olie, sojasauce, pesto, bouillon, krydderier' },
};

export function groupExamples(group: FoodGroup | 'smagsgivere', diet: Diet, meals: Meals): string {
  if (meals === 'cold' && group === 'proteiner' && (diet === 'ingen' || diet === 'pescetar')) return 'fisk på dåse, torskerogn';
  if (meals === 'cold' && group === 'grøntsager' && diet !== 'vegansk') return 'majs, ærter og gulerødder';
  return DIET_EXAMPLES[diet]?.[group] ?? EXAMPLES[group];
}

/** Whole months from a birth month (yyyy-mm) to today (yyyy-mm-dd); never negative. */
export function ageInMonths(born: string, today: string): number {
  const [by, bm] = born.split('-').map(Number) as [number, number];
  const [ty, tm] = today.split('-').map(Number) as [number, number];
  return Math.max(0, ty * 12 + tm - (by * 12 + bm));
}

/** "4 mdr.", "2 år". */
export function ageLabel(born: string, today: string): string {
  const months = ageInMonths(born, today);
  return months < 24 ? `${months} mdr.` : `${Math.floor(months / 12)} år`;
}

export const persons = (family: Pick<Family, 'adults' | 'children'>) => family.adults + family.children.length;

export interface Targets {
  persons: number;
  days: number;
  /** Litres. */
  water: number;
  /** Grams by group. */
  food: Record<FoodGroup, number>;
}

/** What the household should have, from the advice: per person, scaled from 3 days to Family.days. */
export function targets(family: Family): Targets {
  const n = persons(family);
  const scale = family.days / ADVICE_DAYS;
  const grams = GRAMS[family.diet][family.meals];
  const food = Object.fromEntries(FOOD_GROUPS.map((g) => [g, Math.round(grams[g] * n * scale)])) as Record<FoodGroup, number>;
  return { persons: n, days: family.days, water: WATER_LITRES_PER_DAY * n * family.days, food };
}

/**
 * The amount in one unit of a package, from its size as read ("400 g", "1,5 L", "6 x 33 cl",
 * "2x125g"): grams for weights, millilitres for volumes. Null when there is no amount to find.
 */
export function parseAmount(size: string | null | undefined): { value: number; unit: 'g' | 'ml' } | null {
  if (!size) return null;
  const s = size.toLowerCase().replace(/\s+/g, ' ').trim();
  const m = /(?:(\d+)\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|kilo|g|gr|gram|mg|l|ltr|liter|litre|dl|cl|ml)\b/.exec(s);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  const n = Number(m[2]!.replace(',', '.')) * count;
  const unit = m[3]!;
  const factor: Record<string, [number, 'g' | 'ml']> = {
    kg: [1000, 'g'], kilo: [1000, 'g'], g: [1, 'g'], gr: [1, 'g'], gram: [1, 'g'], mg: [0.001, 'g'],
    l: [1000, 'ml'], ltr: [1000, 'ml'], liter: [1000, 'ml'], litre: [1000, 'ml'], dl: [100, 'ml'], cl: [10, 'ml'], ml: [1, 'ml'],
  };
  const [f, u] = factor[unit]!;
  const value = Math.round(n * f * 100) / 100;
  return value > 0 ? { value, unit: u } : null;
}

/** A group for a batch nobody has sorted: only where the category says it for certain. */
export function guessSupplyGroup(category: Category): SupplyGroup | null {
  switch (category) {
    case 'vand':
      return 'vand';
    case 'pasta_ris_korn':
      return 'tørvarer';
    case 'snacks':
      return 'snacks';
    case 'frost':
    case 'køl':
    case 'drikkevarer':
      return 'ingen';
    default:
      return null;
  }
}

export const supplyGroupOf = (item: Pick<Item, 'supply_group' | 'category'>): SupplyGroup | null => item.supply_group ?? guessSupplyGroup(item.category);

/** Why a batch doesn't count, or null when it does. */
export function notCounted(item: Item, today: string): 'cold' | 'expired' | 'reading' | null {
  if (item.status !== 'active' || item.capture_status === 'reading') return 'reading';
  if (item.location === 'køleskab' || item.location === 'fryser' || item.category === 'frost' || item.category === 'køl') return 'cold';
  if (item.date_type === 'use_by' && item.expiry_date && daysBetween(today, item.expiry_date) < 0) return 'expired';
  return null;
}

export interface GroupStatus {
  group: 'vand' | FoodGroup | 'smagsgivere';
  /** Grams, or litres for water; 0: no target (smagsgivere, or tørvarer with cold meals). */
  target: number;
  have: number;
  /** have / target, at most 1; 1 when there is no target. */
  coverage: number;
  /** How much of `have` runs out within 3 months: to use, and to buy again. */
  expiringSoon: number;
  products: Product[];
  /** Products in the group whose size isn't known, so they add nothing to `have`. */
  withoutSize: Product[];
  examples: string;
}

export interface PreparednessReport {
  today: string;
  family: Family;
  /** False until the family has at least one person. */
  configured: boolean;
  targets: Targets;
  groups: GroupStatus[];
  /** Over the groups with a target, each counted up to its target. */
  coverage: number;
  /** How many days the water lasts for everyone. */
  waterDays: number;
  /** Products nobody has said what they count towards. */
  unsorted: Product[];
  /** Batches in the fridge or freezer: they don't count (the power may go). */
  coldCount: number;
  /** Batches that count and run out within 3 months. */
  expiringBatches: number;
}

/** The stock against the targets. */
export function preparednessReport(items: Item[], family: Family, today: string): PreparednessReport {
  const t = targets(family);
  const soon = addMonths(today, 3);
  const counted: Item[] = [];
  let coldCount = 0;
  for (const item of items) {
    const why = notCounted(item, today);
    if (why === 'cold') coldCount++;
    if (!why) counted.push(item);
  }
  const byGroup = new Map<SupplyGroup | null, Item[]>();
  for (const item of counted) {
    const g = supplyGroupOf(item);
    byGroup.set(g, [...(byGroup.get(g) ?? []), item]);
  }

  const status = (group: GroupStatus['group'], target: number): GroupStatus => {
    const batches = byGroup.get(group) ?? [];
    let have = 0;
    let expiringSoon = 0;
    const sizeless = new Set<Item>();
    for (const b of batches) {
      const amount = parseAmount(b.unit_size);
      if (!amount) {
        sizeless.add(b);
        continue;
      }
      // water in litres; for food a millilitre weighs about a gram
      const one = group === 'vand' ? amount.value / 1000 : amount.value;
      have += one * b.quantity;
      if (b.expiry_date && b.expiry_date <= soon) expiringSoon += one * b.quantity;
    }
    const products = groupByProduct(batches);
    const round = (n: number) => (group === 'vand' ? Math.round(n * 10) / 10 : Math.round(n));
    return {
      group,
      target,
      have: round(have),
      coverage: target > 0 ? Math.min(1, have / target) : 1,
      expiringSoon: round(expiringSoon),
      products,
      withoutSize: products.filter((p) => p.batches.every((b) => sizeless.has(b))),
      examples: group === 'vand' ? 'vand på flaske eller dunk, eller postevand i rene flasker' : groupExamples(group, family.diet, family.meals),
    };
  };

  const groups = [status('vand', t.water), ...FOOD_GROUPS.map((g) => status(g, t.food[g])), status('smagsgivere', 0)];
  const withTarget = groups.filter((g) => g.target > 0);
  const water = groups[0]!;
  const perDay = WATER_LITRES_PER_DAY * t.persons;
  return {
    today,
    family,
    configured: t.persons > 0,
    targets: t,
    groups,
    coverage: withTarget.length ? withTarget.reduce((n, g) => n + g.coverage, 0) / withTarget.length : 0,
    waterDays: perDay > 0 ? Math.floor((water.have / perDay) * 10) / 10 : 0,
    unsorted: groupByProduct(byGroup.get(null) ?? []),
    coldCount,
    expiringBatches: counted.filter((i) => i.expiry_date && i.expiry_date <= soon).length,
  };
}

export interface ChecklistItem {
  id: string;
  label: string;
  note?: string;
}
export interface ChecklistSection {
  title: string;
  items: ChecklistItem[];
}

/** The rest of the advice, to tick off: what isn't food, and what depends on who lives here. */
export function checklist(family: Family, today: string): ChecklistSection[] {
  const ages = family.children.map((c) => ageInMonths(c.born, today));
  const under = (months: number) => ages.filter((a) => a < months).length;
  const n = persons(family);
  const when = <T>(cond: boolean, item: T): T[] => (cond ? [item] : []);
  return [
    {
      title: 'Mad og vand',
      items: [
        ...when(family.meals === 'warm', { id: 'camping-kitchen', label: 'Stormkøkken, campingkøkken eller grill', note: 'Brug aldrig grill indendørs: det giver kulilte.' }),
        ...when(under(12) > 0, {
          id: 'infant-food',
          label: 'Færdigblandet modermælkserstatning, mad på glas og klemposer',
          note: 'Til børn under et år: mad barnet kan lide, og som passer til alderen.',
        }),
        ...when(family.pets, { id: 'pet-food', label: 'Ekstra mad og vand til dyrene' }),
      ],
    },
    {
      title: 'Medicin og førstehjælp',
      items: [
        { id: 'medicine-adults', label: '1 pakke smertestillende og febernedsættende medicin til voksne' },
        ...when(family.children.length > 0, { id: 'medicine-children', label: '1 pakke smertestillende og febernedsættende medicin til børn' }),
        { id: 'prescription-medicine', label: 'Fast medicin til mindst 7 døgn', note: 'Kun hvis nogen tager medicin hver dag.' },
        { id: 'first-aid-kit', label: 'Førstehjælpskasse', note: 'Plastre, forbindinger, sårrens og desinfektion, termometer.' },
        { id: 'iodine-tablets', label: 'Jodtabletter', note: 'Til personer under 40 år samt gravide og ammende. Tages kun, når myndighederne siger det.' },
      ],
    },
    {
      title: 'Hygiejne',
      items: [
        { id: 'toilet-paper', label: 'Toiletpapir' },
        { id: 'wet-wipes', label: 'Vådservietter' },
        { id: 'sanitizer', label: 'Håndsprit' },
        { id: 'pads', label: 'Bind, tamponer eller andet, I bruger' },
        ...when(under(36) > 0, { id: 'diapers', label: 'Bleer til tre døgn', note: under(36) > 1 ? `Til ${under(36)} børn under 3 år.` : 'Til barnet under 3 år.' }),
        { id: 'toilet-bags', label: 'Solide affaldsposer til toilettet', note: 'Hvis vandet forsvinder: en pose over toiletkummen.' },
      ],
    },
    {
      title: 'Varme, lys og strøm',
      items: [
        { id: 'warm-blankets-clothing', label: 'Tæpper, dyner og varmt tøj' },
        { id: 'flashlight', label: 'Lommelygte' },
        { id: 'batteries', label: 'Batterier til lygte og radio' },
        { id: 'candles', label: 'Stearinlys og tændstikker' },
        { id: 'powerbank', label: 'Opladet powerbank og kabel', note: 'Lad den op, fx hver måned sammen med telefonen.' },
      ],
    },
    {
      title: 'Kommunikation',
      items: [
        { id: 'fm-radio', label: 'FM-radio på batterier, håndsving eller solceller', note: 'Eller bilradioen.' },
        { id: 'phone-list', label: 'Vigtige telefonnumre på papir', note: '112, 114, lægevagten, egen læge, familien.' },
      ],
    },
    {
      title: 'Betaling',
      items: [
        { id: 'payment-cards', label: 'To betalingskort af forskellige mærker', note: 'Husk pinkoderne.' },
        { id: 'cash', label: `Kontanter i mønter og små sedler, ca. ${250 * Math.max(1, n)} kr.`, note: 'Omkring 250 kr. pr. person.' },
      ],
    },
  ].filter((s) => s.items.length > 0);
}

/** "1,2 kg", "500 g", "4,5 L". */
export function formatAmount(value: number, group: GroupStatus['group']): string {
  const da = (n: number, digits: number) => n.toLocaleString('da-DK', { maximumFractionDigits: digits });
  if (group === 'vand') return `${da(value, 1)} L`;
  return value >= 1000 ? `${da(value / 1000, 1)} kg` : `${da(Math.round(value), 0)} g`;
}
