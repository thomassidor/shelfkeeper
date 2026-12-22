// Photos on their way to the server are kept here (IndexedDB, on the phone) until it has them, so
// none are lost when iOS closes the app or there is no network. What is left is sent when the app
// opens, comes to the front or goes online: iOS has no background sync.
export interface Pending {
  /** Goes with the upload: the server saves a capture sent twice only once. */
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

/** An id for a capture; randomUUID is there over HTTPS only. */
export const newId = (): string =>
  crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export const queue = {
  add: (p: Omit<Pending, 'created'>) => tx('readwrite', (s) => s.put({ ...p, created: new Date().toISOString() })),
  all: async () => ((await tx('readonly', (s) => s.getAll())) as Pending[]).sort((a, b) => a.created.localeCompare(b.created)),
  remove: (id: string) => tx('readwrite', (s) => s.delete(id)),
  clear: () => tx('readwrite', (s) => s.clear()),
};
