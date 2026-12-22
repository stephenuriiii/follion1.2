import { blobToDataUrl } from './imageHelpers';

const dataUrlCache = new Map<string, string>();
const inflightLoads = new Map<string, Promise<string | null>>();

function makeKey(id: string, versionKey: string): string {
  return `${id}::${versionKey}`;
}

function deleteKeysForId(id: string, keepKey?: string): void {
  const prefix = `${id}::`;
  for (const key of Array.from(dataUrlCache.keys())) {
    if (key.startsWith(prefix) && key !== keepKey) {
      dataUrlCache.delete(key);
    }
  }
}

/**
 * Menyimpan data URL sampul ke cache memori per id+versionKey setelah validasi/penulisan.
 * Tidak memakai ObjectURL sehingga tidak ada pencabutan URL yang memutus komponen lain.
 */
export async function primeCachedBlobUrl(
  id: string,
  versionKey: string,
  blob: Blob | null
): Promise<string | null> {
  const key = makeKey(id, versionKey);
  if (!blob || blob.size <= 0) {
    deleteKeysForId(id);
    return null;
  }

  try {
    const dataUrl = await blobToDataUrl(blob);
    deleteKeysForId(id, key);
    dataUrlCache.set(key, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

/** Menghapus seluruh cache sampul untuk id tertentu. */
export function invalidateBlobCacheForId(id: string): void {
  deleteKeysForId(id);
}

/**
 * Mengambil data URL sampul ter-cache per id+versionKey.
 * Hasil kosong (null) atau gagal TIDAK pernah di-cache.
 */
export async function acquireCachedBlobUrl(
  id: string,
  versionKey: string,
  loadBlob: () => Promise<Blob | null>
): Promise<string | null> {
  const key = makeKey(id, versionKey);
  const cached = dataUrlCache.get(key);
  if (cached) {
    return cached;
  }

  const pending = inflightLoads.get(key);
  if (pending) {
    return pending;
  }

  const promise = loadBlob()
    .then(async (blob) => {
      if (!blob || blob.size <= 0) {
        return null;
      }
      const dataUrl = await blobToDataUrl(blob);
      deleteKeysForId(id, key);
      dataUrlCache.set(key, dataUrl);
      return dataUrl;
    })
    .catch(() => null)
    .finally(() => {
      inflightLoads.delete(key);
    });

  inflightLoads.set(key, promise);
  return promise;
}

/** Dipertahankan sebagai no-op untuk kompatibilitas pemanggil; data URL tidak perlu dicabut. */
export function releaseCachedBlobUrl(_id: string, _versionKey: string): void {
  // Sengaja kosong: data URL tidak pernah di-revoke.
}

/** Menghapus seluruh cache data URL (misalnya saat Reset Data atau Impor). */
export function clearAllBlobCache(): void {
  dataUrlCache.clear();
  inflightLoads.clear();
}
