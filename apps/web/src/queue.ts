// Photos taken without a network wait here (IndexedDB, on the phone) and are sent when it is back:
// when the app opens, comes to the front or goes online. iOS has no background sync, so they wait
// until the app is opened again.
export interface Pending {
  id: string;
  front: Blob | null;
  barcode?: Blob | null;
  /** Kept by versions before several dates; read as `dates`. */
  date?: Blob | null;
  /** One product, several dates: a batch for each. */
  dates?: Blob[];
  quantities?: number[];
  location?: string;
  like?: string;
  likeName?: string;
  created: string;
}

const DB = 'shelfkeeper';
const STORE = 'uploads';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = run(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

export const queue = {
  add: (p: Omit<Pending, 'id' | 'created'>) => tx('readwrite', (s) => s.put({ ...p, id: crypto.randomUUID(), created: new Date().toISOString() })),
  all: async () => ((await tx('readonly', (s) => s.getAll())) as Pending[]).sort((a, b) => a.created.localeCompare(b.created)),
  remove: (id: string) => tx('readwrite', (s) => s.delete(id)),
  clear: () => tx('readwrite', (s) => s.clear()),
};
