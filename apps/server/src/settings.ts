import { DEFAULT_SETTINGS, Settings, type SettingsPatch } from '@shelfkeeper/shared';
import type { z } from 'zod';
import type { Db } from './db/index.ts';
import { settings as table } from './db/schema.ts';

export function getSettings(db: Db): Settings {
  const stored: Record<string, unknown> = {};
  for (const row of db.select().from(table).all()) {
    try {
      stored[row.key] = JSON.parse(row.value);
    } catch {
      /* a broken value falls back to the default */
    }
  }
  const merged = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const one = Settings.shape[key].safeParse(stored[key]);
    if (one.success) (merged as Record<string, unknown>)[key] = one.data;
  }
  return merged;
}

/** The household's time zone: TZ (`fromEnv`), else the one chosen in the app, else the system's. */
export function timeZoneOf(db: Db, fromEnv: string): string {
  return fromEnv || getSettings(db).time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function updateSettings(db: Db, patch: z.output<typeof SettingsPatch>): Settings {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    db.insert(table)
      .values({ key, value: JSON.stringify(value) })
      .onConflictDoUpdate({ target: table.key, set: { value: JSON.stringify(value) } })
      .run();
  }
  return getSettings(db);
}
