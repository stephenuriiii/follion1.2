import { compressCoverImage } from './imageHelpers';

export const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
const COVER_TARGET_WIDTH_PX = 480;
const COVER_EXPORT_QUALITY = 0.8;

export class PdfValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfValidationError';
  }
}

export function formatPdfSizeId(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1).replace('.', ',')} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${Math.round(bytes)} B`;
}

type PdfJsModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
export type PdfDocumentProxy = Awaited<
  ReturnType<PdfJsModule['getDocument']>['promise']
>;
export type PdfPageProxy = Awaited<ReturnType<PdfDocumentProxy['getPage']>>;
export type PdfRenderTask = ReturnType<PdfPageProxy['render']>;

let pdfJsPromise: Promise<PdfJsModule> | null = null;

export async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.mjs',
        import.meta.url
      ).toString();
      return mod;
    });
  }
  return pdfJsPromise;
}

export function mapPdfOpenError(err: unknown): string {
  if (err instanceof PdfValidationError) return err.message;
  const errObj = err as { name?: string; message?: string } | null;
  if (errObj?.name === 'PasswordException') {
    return 'Berkas PDF dilindungi kata sandi dan tidak dapat dibuka.';
  }
  if (
    errObj?.name === 'InvalidPDFException' ||
    errObj?.name === 'MissingPDFException' ||
    errObj?.name === 'UnexpectedResponseException'
  ) {
    return 'Berkas PDF rusak atau tidak valid.';
  }
  return 'Gagal membaca berkas PDF.';
}

async function hasPdfMagicBytes(blob: Blob): Promise<boolean> {
  if (blob.size < 5) return false;
  const headerBuf = await blob.slice(0, 5).arrayBuffer();
  const bytes = new Uint8Array(headerBuf);
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export async function validatePdfFile(file: File): Promise<void> {
  if (!file) {
    throw new PdfValidationError('Pilih berkas PDF terlebih dahulu.');
  }

  if (file.size > MAX_PDF_BYTES) {
    throw new PdfValidationError(
      `Ukuran ${formatPdfSizeId(file.size)} melebihi batas 15 MB.`
    );
  }

  if (file.type !== 'application/pdf') {
    throw new PdfValidationError(
      'Format berkas tidak didukung. Pilih berkas PDF (application/pdf).'
    );
  }

  const validHeader = await hasPdfMagicBytes(file);
  if (!validHeader) {
    throw new PdfValidationError(
      'Berkas tidak dikenali sebagai PDF yang valid (%PDF-).'
    );
  }
}

export async function openPdfDocument(blob: Blob): Promise<PdfDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
  });
  try {
    return await loadingTask.promise;
  } catch (err) {
    throw new PdfValidationError(mapPdfOpenError(err));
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

async function renderFirstPageCover(pdf: PdfDocumentProxy): Promise<Blob> {
  const page = await pdf.getPage(1);
  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const scale = COVER_TARGET_WIDTH_PX / Math.max(1, baseViewport.width);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width * dpr));
    canvas.height = Math.max(1, Math.round(viewport.height * dpr));

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new PdfValidationError('Gagal menyiapkan kanvas sampul PDF.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvas,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      background: 'rgb(255, 255, 255)',
    });
    await renderTask.promise;

    let rawBlob = await canvasToBlob(canvas, 'image/webp', COVER_EXPORT_QUALITY);
    if (!rawBlob || rawBlob.type !== 'image/webp') {
      rawBlob = await canvasToBlob(canvas, 'image/jpeg', COVER_EXPORT_QUALITY);
    }
    if (!rawBlob) {
      throw new PdfValidationError('Gagal mengekspor sampul dari halaman pertama PDF.');
    }

    return await compressCoverImage(rawBlob);
  } finally {
    page.cleanup();
  }
}

export async function destroyPdfDocument(
  pdf: PdfDocumentProxy | null | undefined
): Promise<void> {
  if (!pdf) return;
  try {
    await pdf.cleanup();
  } catch {
    // Abaikan error cleanup
  }
  try {
    await pdf.loadingTask.destroy();
  } catch {
    // Abaikan error destroy
  }
}

export async function inspectPdfAndExtractCover(file: File): Promise<{
  totalPages: number;
  coverBlob: Blob;
}> {
  await validatePdfFile(file);
  const pdf = await openPdfDocument(file);
  try {
    const totalPages = pdf.numPages;
    if (!Number.isInteger(totalPages) || totalPages < 1) {
      throw new PdfValidationError('Berkas PDF tidak memiliki halaman.');
    }
    const coverBlob = await renderFirstPageCover(pdf);
    return { totalPages, coverBlob };
  } finally {
    await destroyPdfDocument(pdf);
  }
}
