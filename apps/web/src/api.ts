// The server's JSON API. Errors arrive as { error: { code, message } } with a Danish message.
import type { ChecklistSection, Item, ItemCreate, ItemPatch, Overview, PreparednessReport, PublicUser, Settings } from '@shelfkeeper/shared/web';
import { API_CACHE, PHOTO_CACHE } from './offline-caches.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Set by App: called when the server says the session is gone. */
export const onUnauthorized = { current: () => {} };

/**
 * Offline: when the last answer came from the service worker's store, the time it was saved (an
 * ISO string, or '' if unknown); null while the server answers. Screens show a banner.
 */
let offlineSince: string | null = null;
const offlineListeners = new Set<(since: string | null) => void>();
export const offline = {
  get: () => offlineSince,
  subscribe(fn: (since: string | null) => void) {
    offlineListeners.add(fn);
    return () => void offlineListeners.delete(fn);
  },
};
function setOffline(since: string | null) {
  if (since === offlineSince) return;
  offlineSince = since;
  offlineListeners.forEach((fn) => fn(since));
}

/** Signing out: nothing of the household stays in the phone's offline store. */
export async function forgetOfflineData(): Promise<void> {
  if (!('caches' in window)) return;
  await Promise.all([API_CACHE, PHOTO_CACHE].map((c) => caches.delete(c)));
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    if (method !== 'GET') setOffline(offlineSince ?? '');
    throw new ApiError(0, 'offline', 'Ingen forbindelse til serveren');
  }
  const saved = res.headers.get('x-shelfkeeper-offline');
  if (method === 'GET') setOffline(saved);
  else if (saved === null) setOffline(null);
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized.current();
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Fejl ${res.status}`);
  }
  return data as T;
}

export type User = PublicUser;
export interface SettingsAnswer {
  settings: Settings;
  /** The time zone in use, and whether the server sets it (TZ). */
  timeZone: string;
  timeZoneFixed: boolean;
}
export interface ReadingState {
  /** Where the key is from: the server's environment, the app, or there is none. */
  source: 'env' | 'app' | null;
  with: string | null;
}
interface WithCode {
  user: User;
  setupCode: string;
  expiresAt: string;
}

export const api = {
  me: () => call<{ user: User }>('GET', '/api/me'),
  login: (email: string, password: string) => call<{ user: User }>('POST', '/api/auth/login', { email, password }),
  setup: (code: string) => call<{ user: User }>('POST', '/api/auth/setup', { code }),
  /** On a new installation nobody has a password yet. */
  authState: () => call<{ isNew: boolean }>('GET', '/api/auth/state'),
  /** The login only for the first admin (mustChooseLogin); the phone's time zone becomes the household's when it is new. */
  setPassword: (password: string, login?: string) =>
    call<{ user: User }>('POST', '/api/auth/password', { password, login, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  users: () => call<{ users: User[] }>('GET', '/api/users'),
  addUser: (name: string, login: string) => call<WithCode>('POST', '/api/users', { name, login }),
  newSetupCode: (id: number) => call<WithCode>('POST', `/api/users/${id}/setup-code`, {}),
  logout: () => call<{ ok: true }>('POST', '/api/auth/logout'),
  overview: () => call<Overview>('GET', '/api/overview'),
  items: (query: Record<string, string> = {}) =>
    call<{ items: Item[]; today: string }>('GET', `/api/items?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`),
  item: (id: string) => call<{ item: Item }>('GET', `/api/items/${encodeURIComponent(id)}`),
  create: (input: ItemCreate) => call<{ item: Item }>('POST', '/api/items', input),
  update: (id: string, patch: ItemPatch) => call<{ item: Item }>('PATCH', `/api/items/${encodeURIComponent(id)}`, patch),
  consume: (id: string, count = 1) => call<{ item: Item }>('POST', `/api/items/${encodeURIComponent(id)}/consume`, { count }),
  /** Without a count the whole batch. */
  discard: (id: string, count?: number) => call<{ item: Item }>('POST', `/api/items/${encodeURIComponent(id)}/discard`, count ? { count } : {}),
  duplicate: (id: string) => call<{ item: Item }>('POST', `/api/items/${encodeURIComponent(id)}/duplicate`, {}),
  preparedness: () => call<{ report: PreparednessReport; checklist: ChecklistSection[]; checked: string[] }>('GET', '/api/preparedness'),
  push: () => call<{ publicKey: string | null; devices: number }>('GET', '/api/push'),
  subscribePush: (subscription: PushSubscriptionJSON) => call<{ ok: true }>('POST', '/api/push/subscribe', subscription),
  unsubscribePush: (endpoint: string) => call<{ ok: true }>('DELETE', '/api/push/subscribe', { endpoint }),
  testPush: () => call<{ sent: number }>('POST', '/api/push/test', {}),
  settings: () => call<SettingsAnswer>('GET', '/api/settings'),
  saveSettings: (patch: Partial<Settings>) => call<SettingsAnswer>('PATCH', '/api/settings', patch),
  /** What reads the photos (admins only). */
  reading: () => call<ReadingState>('GET', '/api/reading'),
  setReadingKey: (key: string) => call<ReadingState>('PUT', '/api/reading', { key }),
  forgetReadingKey: () => call<ReadingState>('DELETE', '/api/reading'),
};
