import { useEffect, useRef, useSyncExternalStore } from 'react';

export type DbStoreName =
  | 'books'
  | 'covers'
  | 'pdfs'
  | 'readerState'
  | 'progressLogs'
  | 'notes'
  | 'settings';

const ALL_STORES: readonly DbStoreName[] = [
  'books',
  'covers',
  'pdfs',
  'readerState',
  'progressLogs',
  'notes',
  'settings',
];

const storeVersions: Record<DbStoreName, number> = {
  books: 0,
  covers: 0,
  pdfs: 0,
  readerState: 0,
  progressLogs: 0,
  notes: 0,
  settings: 0,
};

const listenersByStore: Record<DbStoreName, Set<() => void>> = {
  books: new Set(),
  covers: new Set(),
  pdfs: new Set(),
  readerState: new Set(),
  progressLogs: new Set(),
  notes: new Set(),
  settings: new Set(),
};

const CHANNEL_NAME = 'follion-db-sync';
let channel: BroadcastChannel | null = null;

function ensureChannel(): BroadcastChannel | null {
  if (channel) return channel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { stores?: unknown } | null;
      if (!data || !Array.isArray(data.stores)) return;
      const valid = data.stores.filter((s): s is DbStoreName =>
        ALL_STORES.includes(s as DbStoreName)
      );
      if (valid.length > 0) {
        applyStoreBump(valid, false);
      }
    });
  } catch {
    channel = null;
  }
  return channel;
}

if (typeof window !== 'undefined') {
  ensureChannel();
}

function applyStoreBump(stores: readonly DbStoreName[], broadcast: boolean): void {
  const unique = Array.from(new Set(stores));
  const toNotify = new Set<() => void>();

  for (const store of unique) {
    storeVersions[store] += 1;
    for (const cb of listenersByStore[store]) {
      toNotify.add(cb);
    }
  }

  for (const cb of toNotify) {
    cb();
  }

  if (broadcast) {
    const ch = ensureChannel();
    if (ch) {
      try {
        ch.postMessage({ stores: unique });
      } catch {
        // Abaikan jika channel sudah ditutup
      }
    }
  }
}

/** Mengirim notifikasi ringan per store setelah transaksi IndexedDB sukses. */
export function emitStoreChanges(stores: readonly DbStoreName[]): void {
  if (stores.length === 0) return;
  applyStoreBump(stores, true);
}

export function subscribeStores(
  stores: readonly DbStoreName[],
  listener: () => void
): () => void {
  for (const store of stores) {
    listenersByStore[store].add(listener);
  }
  return () => {
    for (const store of stores) {
      listenersByStore[store].delete(listener);
    }
  };
}

export function getStoreVersion(store: DbStoreName): number {
  return storeVersions[store];
}

/** Hook useSyncExternalStore untuk berlangganan perubahan satu store IndexedDB. */
export function useStoreVersion(store: DbStoreName): number {
  return useSyncExternalStore(
    (cb) => subscribeStores([store], cb),
    () => storeVersions[store],
    () => storeVersions[store]
  );
}

/** Memanggil callback setiap kali salah satu store yang dipantau berubah (termasuk dari tab lain). */
export function useOnStoresChange(
  stores: readonly DbStoreName[],
  callback: () => void
): void {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;
  const storesKey = stores.join('|');

  useEffect(() => {
    const targetStores = storesKey.split('|').filter(Boolean) as DbStoreName[];
    if (targetStores.length === 0) return;
    return subscribeStores(targetStores, () => {
      callbackRef.current();
    });
  }, [storesKey]);
}
