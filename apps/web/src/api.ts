// The server's JSON API. Errors arrive as { error: { code, message } } with a Danish message.
import type { ChecklistSection, Item, ItemCreate, ItemPatch, Overview, PreparednessReport, PublicUser, Settings } from '@shelfkeeper/shared/web';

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
    throw new ApiError(0, 'offline', 'Ingen forbindelse til serveren');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized.current();
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Fejl ${res.status}`);
  }
  return data as T;
}

export type User = PublicUser;
interface WithCode {
  user: User;
  setupCode: string;
  expiresAt: string;
}

export const api = {
  me: () => call<{ user: User }>('GET', '/api/me'),
  login: (email: string, password: string) => call<{ user: User }>('POST', '/api/auth/login', { email, password }),
  setup: (code: string) => call<{ user: User }>('POST', '/api/auth/setup', { code }),
  setPassword: (password: string) => call<{ user: User }>('POST', '/api/auth/password', { password }),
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
  settings: () => call<{ settings: Settings }>('GET', '/api/settings'),
  saveSettings: (patch: Partial<Settings>) => call<{ settings: Settings }>('PATCH', '/api/settings', patch),
};
