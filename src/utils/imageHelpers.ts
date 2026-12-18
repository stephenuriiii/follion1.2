const MAX_INPUT_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_SIDE_PX = 600;
const COMPRESS_QUALITY = 0.8;

const MAX_AVATAR_BYTES = 10 * 1024 * 1024; // 10 MB
const AVATAR_SIZE_PX = 256;
const AVATAR_QUALITY = 0.85;
const AVATAR_FALLBACK_BG = '#E5D3C5';

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageValidationError';
  }
}

function loadImageElement(srcUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new ImageValidationError('File gambar tidak dapat dibaca atau rusak.'));
    img.src = srcUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Mengompres gambar sampul di sisi klien lewat canvas (sisi terpanjang maks 600px,
 * format WebP atau fallback JPEG kualitas ~0.8) menjadi Blob siap simpan di IndexedDB.
 */
export async function compressCoverImage(file: Blob): Promise<Blob> {
  if (!file || !file.type.startsWith('image/')) {
    throw new ImageValidationError(
      'Format file tidak didukung. Pilih file gambar (JPG, PNG, atau WebP).'
    );
  }

  if (file.size > MAX_INPUT_BYTES) {
    throw new ImageValidationError(
      'Ukuran gambar terlalu besar (maksimal 15 MB). Pilih gambar yang lebih kecil.'
    );
  }

  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(tempUrl);
    const { naturalWidth, naturalHeight } = img;
    if (naturalWidth <= 0 || naturalHeight <= 0) {
      throw new ImageValidationError('Dimensi gambar tidak valid.');
    }

    const scale = Math.min(1, MAX_SIDE_PX / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageValidationError('Gagal menyiapkan kanvas pemrosesan gambar.');
    }

    ctx.drawImage(img, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', COMPRESS_QUALITY);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', COMPRESS_QUALITY);
    }

    if (!blob) {
      throw new ImageValidationError('Gagal mengompres gambar sampul.');
    }

    return blob;
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

function isLikelyImageFile(file: File | undefined | null): file is File {
  if (!file) return false;
  if (file.type) return file.type.startsWith('image/');
  return /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
}

/**
 * Memproses foto profil: validasi tipe dan ukuran (maks 10 MB), menghormati orientasi EXIF,
 * memotong persegi dari tengah 256x256 px di atas latar beige, lalu mengompres WebP/JPEG (~0.85).
 */
export async function compressAvatar(file: File): Promise<Blob> {
  if (!isLikelyImageFile(file)) {
    throw new ImageValidationError(
      'Berkas harus berupa gambar (JPG, PNG, atau WebP).'
    );
  }

  if (file.size > MAX_AVATAR_BYTES) {
    throw new ImageValidationError(
      'Ukuran foto terlalu besar (maksimal 10 MB). Pilih foto yang lebih kecil.'
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE_PX;
  canvas.height = AVATAR_SIZE_PX;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new ImageValidationError('Gagal menyiapkan kanvas pemrosesan foto.');
  }

  const beigeBg =
    typeof document !== 'undefined'
      ? getComputedStyle(document.documentElement)
          .getPropertyValue('--beige')
          .trim() || AVATAR_FALLBACK_BG
      : AVATAR_FALLBACK_BG;

  ctx.fillStyle = beigeBg;
  ctx.fillRect(0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);

  let bitmap: ImageBitmap | null = null;
  let tempUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {
          imageOrientation: 'from-image',
        });
      } catch {
        bitmap = null;
      }
    }

    if (bitmap) {
      const { width: srcW, height: srcH } = bitmap;
      if (srcW <= 0 || srcH <= 0) {
        throw new ImageValidationError('Dimensi foto tidak valid.');
      }
      const side = Math.min(srcW, srcH);
      const sx = Math.floor((srcW - side) / 2);
      const sy = Math.floor((srcH - side) / 2);
      ctx.drawImage(
        bitmap,
        sx,
        sy,
        side,
        side,
        0,
        0,
        AVATAR_SIZE_PX,
        AVATAR_SIZE_PX
      );
    } else {
      tempUrl = URL.createObjectURL(file);
      const img = await loadImageElement(tempUrl);
      const { naturalWidth: srcW, naturalHeight: srcH } = img;
      if (srcW <= 0 || srcH <= 0) {
        throw new ImageValidationError('Dimensi foto tidak valid.');
      }
      const side = Math.min(srcW, srcH);
      const sx = Math.floor((srcW - side) / 2);
      const sy = Math.floor((srcH - side) / 2);
      ctx.drawImage(
        img,
        sx,
        sy,
        side,
        side,
        0,
        0,
        AVATAR_SIZE_PX,
        AVATAR_SIZE_PX
      );
    }

    let blob = await canvasToBlob(canvas, 'image/webp', AVATAR_QUALITY);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', AVATAR_QUALITY);
    }

    if (!blob) {
      throw new ImageValidationError('Gagal mengompres foto profil.');
    }

    return blob;
  } finally {
    bitmap?.close();
    if (tempUrl) {
      URL.revokeObjectURL(tempUrl);
    }
  }
}

const activeObjectUrls = new Set<string>();

export function createManagedObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  activeObjectUrls.add(url);
  return url;
}

export function revokeManagedObjectUrl(url: string | null | undefined): void {
  if (!url) return;
  if (activeObjectUrls.has(url)) {
    URL.revokeObjectURL(url);
    activeObjectUrls.delete(url);
  }
}

export function revokeAllManagedObjectUrls(): void {
  for (const url of activeObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeObjectUrls.clear();
}
