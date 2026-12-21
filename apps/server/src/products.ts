// Memory per barcode: the next time the same product is photographed, its name, brand, category
// and size come from here and only the date is read. Optionally Open Food Facts for new barcodes.
import { eq, sql } from 'drizzle-orm';
import type { Item, KnownProduct } from '@shelfkeeper/shared';
import type { Db } from './db/index.ts';
import { products } from './db/schema.ts';

export function knownProduct(db: Db, barcode: string | null | undefined): KnownProduct | null {
  if (!barcode) return null;
  return db.select().from(products).where(eq(products.barcode, barcode)).get() ?? null;
}

/** Called whenever a batch with a barcode is saved (read, edited or approved). */
export function rememberProduct(db: Db, item: Pick<Item, 'barcode' | 'name' | 'brand' | 'category' | 'unit_size' | 'supply_group'>): void {
  if (!item.barcode) return;
  const values = { name: item.name, brand: item.brand, category: item.category, unit_size: item.unit_size, supply_group: item.supply_group };
  db.insert(products)
    .values({ barcode: item.barcode, ...values })
    .onConflictDoUpdate({ target: products.barcode, set: { ...values, updated_at: sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))` } })
    .run();
}

/** Open Food Facts' name and brand for a barcode; null on any failure (it must never hold a batch up). */
export async function openFoodFacts(barcode: string, fetcher: typeof fetch = fetch): Promise<{ name: string | null; brand: string | null } | null> {
  try {
    const res = await fetcher(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name_da,product_name,brands`, {
      headers: { 'user-agent': 'Shelfkeeper (self-hosted pantry app)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: number; product?: { product_name_da?: string; product_name?: string; brands?: string } };
    if (body.status !== 1 || !body.product) return null;
    const name = body.product.product_name_da || body.product.product_name || null;
    const brand = body.product.brands?.split(',')[0]?.trim() || null;
    return { name, brand };
  } catch {
    return null;
  }
}
