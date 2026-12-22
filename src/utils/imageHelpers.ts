const MAX_INPUT_BYTES = 20 * 1024 * 1024; // 20 MB
const COVER_MAX_SIDE_PX = 600;
const AVATAR_MAX_SIDE_PX = 256;
const COMPRESS_QUALITY = 0.85;
const MIN_OUTPUT_BYTES = 500;
const SAMPLE_SIZE_PX = 16;

const GENERIC_PROCESS_ERROR =
  'Gambar tidak bisa diproses, coba JPG atau PNG lain.';

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageValidationError';
  }
}

interface DecodedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

interface CompressOptions {
  maxSidePx: number;
  cropSquare: boolean;
}

function isLikelyImageFile(file: Blob | undefined | null): file is Blob {
  if (!file || file.size <= 0) return false;
  if (file.type) {
    return file.type.startsWith('image/');
  }
  const maybeNamed = file as Partial<File>;
  if (typeof maybeNamed.name === 'string') {
    return /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(maybeNamed.name);
  }
  return false;
}

async function decodeWithBitmap(file: Blob): Promise<DecodedSource> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('createImageBitmap tidak tersedia.');
  }
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  });
  if (bitmap.width <= 0 || bitmap.height <= 0) {
    bitmap.close();
    throw new Error('Dimensi bitmap tidak valid.');
  }
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    cleanup: () => bitmap.close(),
  };
}

async function decodeWithImageElement(file: Blob): Promise<DecodedSource> {
  const tempUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = tempUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Gagal memuat elemen gambar.'));
    });
    if (typeof img.decode === 'function') {
      await img.decode();
    }
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      throw new Error('Dimensi gambar tidak valid.');
    }
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(tempUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(tempUrl);
    throw err;
  }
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

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function detectNonWhitePixels(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  requireOpaqueCheck: boolean
): boolean {
  const sample = document.createElement('canvas');
  sample.width = SAMPLE_SIZE_PX;
  sample.height = SAMPLE_SIZE_PX;
  try {
    const ctx = sample.getContext('2d');
    if (!ctx) return false;
    ctx.clearRect(0, 0, SAMPLE_SIZE_PX, SAMPLE_SIZE_PX);
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, SAMPLE_SIZE_PX, SAMPLE_SIZE_PX);
    const data = ctx.getImageData(0, 0, SAMPLE_SIZE_PX, SAMPLE_SIZE_PX).data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const a = data[i + 3]!;
      if (requireOpaqueCheck && a <= 8) continue;
      if (r < 252 || g < 252 || b < 252) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    releaseCanvas(sample);
  }
}

async function decodeForVerification(blob: Blob): Promise<DecodedSource> {
  try {
    return await decodeWithBitmap(blob);
  } catch {
    return await decodeWithImageElement(blob);
  }
}

async function validateEncodedBlob(
  blob: Blob | null,
  sourceHasNonWhite: boolean
): Promise<Blob> {
  if (!blob || blob.size <= MIN_OUTPUT_BYTES) {
    throw new Error('Hasil kompresi gambar kosong atau terlalu kecil.');
  }

  const redecoded = await decodeForVerification(blob);
  try {
    if (redecoded.width <= 0 || redecoded.height <= 0) {
      throw new Error('Hasil decode ulang memiliki dimensi nol.');
    }
    if (sourceHasNonWhite) {
      const outputHasNonWhite = detectNonWhitePixels(
        redecoded.source,
        0,
        0,
        redecoded.width,
        redecoded.height,
        false
      );
      if (!outputHasNonWhite) {
        throw new Error('Hasil kompresi gambar tampak putih kosong.');
      }
    }
    return blob;
  } finally {
    redecoded.cleanup();
  }
}

async function runCompressAttempt(
  decoded: DecodedSource,
  options: CompressOptions
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  try {
    const { width: srcW, height: srcH, source } = decoded;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    let targetW: number;
    let targetH: number;

    if (options.cropSquare) {
      const side = Math.min(srcW, srcH);
      sx = Math.floor((srcW - side) / 2);
      sy = Math.floor((srcH - side) / 2);
      sw = side;
      sh = side;
      targetW = Math.max(1, Math.min(options.maxSidePx, side));
      targetH = targetW;
    } else {
      const scale = Math.min(1, options.maxSidePx / Math.max(srcW, srcH));
      targetW = Math.max(1, Math.round(srcW * scale));
      targetH = Math.max(1, Math.round(srcH * scale));
    }

    const sourceHasNonWhite = detectNonWhitePixels(source, sx, sy, sw, sh, true);

    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal menyiapkan kanvas pemrosesan gambar.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);

    // Lepas sumber decode segera setelah digambar ke kanvas target
    decoded.cleanup();

    let blob = await canvasToBlob(canvas, 'image/jpeg', COMPRESS_QUALITY);
    if (!blob || blob.size <= MIN_OUTPUT_BYTES) {
      const webpBlob = await canvasToBlob(canvas, 'image/webp', COMPRESS_QUALITY);
      if (webpBlob && webpBlob.type === 'image/webp') {
        blob = webpBlob;
      }
    }

    return await validateEncodedBlob(blob, sourceHasNonWhite);
  } finally {
    decoded.cleanup();
    releaseCanvas(canvas);
  }
}

async function compressImageShared(
  file: Blob,
  options: CompressOptions
): Promise<Blob> {
  if (!isLikelyImageFile(file)) {
    throw new ImageValidationError(
      'Format berkas tidak didukung. Pilih file gambar (JPG, PNG, atau WebP).'
    );
  }

  if (file.size > MAX_INPUT_BYTES) {
    throw new ImageValidationError(
      'Ukuran gambar terlalu besar (maksimal 20 MB). Pilih gambar yang lebih kecil.'
    );
  }

  try {
    const bitmapDecoded = await decodeWithBitmap(file);
    return await runCompressAttempt(bitmapDecoded, options);
  } catch {
    // Lanjutkan ke jalur cadangan HTMLImageElement
  }

  try {
    const imgDecoded = await decodeWithImageElement(file);
    return await runCompressAttempt(imgDecoded, options);
  } catch {
    throw new ImageValidationError(GENERIC_PROCESS_ERROR);
  }
}

/**
 * Mengompres gambar sampul lewat pipeline bersama (maks sisi terpanjang 600px,
 * tidak membesarkan gambar kecil, JPEG 0.85, dan tervalidasi non-kosong).
 */
export async function compressCoverImage(file: Blob): Promise<Blob> {
  return compressImageShared(file, {
    maxSidePx: COVER_MAX_SIDE_PX,
    cropSquare: false,
  });
}

/**
 * Mengompres foto profil lewat pipeline bersama (potong tengah persegi,
 * maks sisi 256px tanpa pembesaran, JPEG 0.85, dan tervalidasi non-kosong).
 */
export async function compressAvatar(file: Blob): Promise<Blob> {
  return compressImageShared(file, {
    maxSidePx: AVATAR_MAX_SIDE_PX,
    cropSquare: true,
  });
}

/** Mengubah Blob gambar valid menjadi Data URL base64 untuk tampilan/ekspor. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  if (!blob || blob.size <= 0) {
    return Promise.reject(new Error('Data gambar kosong.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (!result.startsWith('data:') || commaIdx < 0 || commaIdx === result.length - 1) {
        reject(new Error('Hasil pembacaan gambar tidak valid.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(blob);
  });
}

/** Mengubah Data URL gambar kembali menjadi Blob valid (atau null jika rusak/kosong). */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(',');
    const header = parts[0];
    const body = parts[1];
    if (!header || !body) return null;
    const match = /^data:(image\/[a-z0-9.+-]+);base64$/i.exec(header);
    if (!match || !match[1]) return null;
    const bin = atob(body);
    if (bin.length === 0) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: match[1] });
  } catch {
    return null;
  }
}
