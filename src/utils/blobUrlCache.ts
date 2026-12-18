interface CacheEntry {
  url: string | null;
  refs: number;
  stale: boolean;
  promise?: Promise<string | null>;
}

const entries = new Map<string, CacheEntry>();

function makeKey(id: string, versionKey: string): string {
  return `${id}::${versionKey}`;
}

function revokeIfUnused(key: string, entry: CacheEntry): void {
  if (entry.refs <= 0 && entry.stale) {
    if (entry.url) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Abaikan jika URL sudah dicabut
      }
    }
    entries.delete(key);
  }
}

function markOlderStale(id: string, keepKey: string): void {
  const prefix = `${id}::`;
  for (const [key, entry] of entries.entries()) {
    if (key.startsWith(prefix) && key !== keepKey) {
      entry.stale = true;
      revokeIfUnused(key, entry);
    }
  }
}

/** Menyimpan blob ke cache ObjectURL secara optimistik sebelum/saat DB sinkron. */
export function primeCachedBlobUrl(
  id: string,
  versionKey: string,
  blob: Blob | null
): string | null {
  const key = makeKey(id, versionKey);
  markOlderStale(id, key);

  const existing = entries.get(key);
  if (existing) {
    if (existing.url) {
      try {
        URL.revokeObjectURL(existing.url);
      } catch {
        // Abaikan
      }
    }
    existing.url = blob ? URL.createObjectURL(blob) : null;
    existing.stale = false;
    existing.promise = undefined;
    return existing.url;
  }

  const nextUrl = blob ? URL.createObjectURL(blob) : null;
  entries.set(key, {
    url: nextUrl,
    refs: 0,
    stale: false,
  });
  return nextUrl;
}

/** Menandai seluruh cache ObjectURL untuk id tertentu sebagai kedaluwarsa. */
export function invalidateBlobCacheForId(id: string): void {
  const prefix = `${id}::`;
  for (const [key, entry] of entries.entries()) {
    if (key.startsWith(prefix)) {
      entry.stale = true;
      revokeIfUnused(key, entry);
    }
  }
}

/** Mengambil/menggunakan ObjectURL ter-cache per id+updatedAt dan menambah ref-count. */
export async function acquireCachedBlobUrl(
  id: string,
  versionKey: string,
  loadBlob: () => Promise<Blob | null>
): Promise<string | null> {
  const key = makeKey(id, versionKey);
  let entry = entries.get(key);

  if (entry && !entry.stale) {
    entry.refs += 1;
    if (entry.promise) {
      return entry.promise;
    }
    return entry.url;
  }

  markOlderStale(id, key);

  const newEntry: CacheEntry = {
    url: null,
    refs: 1,
    stale: false,
  };

  newEntry.promise = loadBlob()
    .then((blob) => {
      if (newEntry.stale) {
        return null;
      }
      if (blob) {
        newEntry.url = URL.createObjectURL(blob);
      } else {
        newEntry.url = null;
      }
      newEntry.promise = undefined;
      return newEntry.url;
    })
    .catch(() => {
      newEntry.promise = undefined;
      newEntry.url = null;
      return null;
    });

  entries.set(key, newEntry);
  return newEntry.promise;
}

/** Melepas ref-count ObjectURL; langsung mencabut URL jika sudah kedaluwarsa dan tak terpakai. */
export function releaseCachedBlobUrl(id: string, versionKey: string): void {
  const key = makeKey(id, versionKey);
  const entry = entries.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  revokeIfUnused(key, entry);
}

/** Menghapus dan mencabut seluruh ObjectURL ter-cache (misalnya saat Reset Data). */
export function clearAllBlobCache(): void {
  for (const [key, entry] of entries.entries()) {
    if (entry.url) {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Abaikan
      }
    }
    entries.delete(key);
  }
}
