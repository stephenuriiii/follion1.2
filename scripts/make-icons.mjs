import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = process.cwd();
const SRC_ICON = path.join(ROOT, 'assets', 'icon.png');
const OUT_DIR = path.join(ROOT, 'public', 'icons');

/**
 * Mengambil rata-rata warna tepi lingkaran yang buram (opaque) dari ikon sumber
 * sebagai pengisi solid gelap untuk sudut ikon non-transparan.
 */
async function sampleDarkEdgeColor(srcPath) {
  const { data, info } = await sharp(srcPath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const alphaAt = (x, y) => data[(y * w + x) * 4 + 3];

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      if (a < 250) continue;

      if (
        alphaAt(x - 1, y) < 200 ||
        alphaAt(x + 1, y) < 200 ||
        alphaAt(x, y - 1) < 200 ||
        alphaAt(x, y + 1) < 200
      ) {
        sumR += data[idx];
        sumG += data[idx + 1];
        sumB += data[idx + 2];
        count += 1;
      }
    }
  }

  if (count === 0) {
    return { r: 31, g: 26, b: 26 };
  }

  return {
    r: Math.round(sumR / count),
    g: Math.round(sumG / count),
    b: Math.round(sumB / count),
  };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const edgeBg = await sampleDarkEdgeColor(SRC_ICON);

  // Ikon berlatar transparan: hanya resize dari sumber tunggal tanpa padding/latar
  for (const [size, filename] of [
    [32, 'favicon-32.png'],
    [48, 'favicon-48.png'],
    [192, 'icon-192.png'],
    [512, 'icon-512.png'],
  ]) {
    await sharp(SRC_ICON)
      .resize(size, size, { kernel: sharp.kernel.lanczos3 })
      .png()
      .toFile(path.join(OUT_DIR, filename));
  }

  // Ikon non-transparan: memenuhi kanvas 100% tanpa padding, sudut diisi warna tepi gelap
  for (const [size, filename] of [
    [180, 'apple-touch-icon.png'],
    [512, 'icon-maskable-512.png'],
  ]) {
    await sharp(SRC_ICON)
      .resize(size, size, { kernel: sharp.kernel.lanczos3 })
      .flatten({ background: edgeBg })
      .png()
      .toFile(path.join(OUT_DIR, filename));
  }

  console.log(
    `Ikon PWA berhasil dibuat di public/icons (latar tepi solid rgb(${edgeBg.r}, ${edgeBg.g}, ${edgeBg.b}))`
  );
}

main().catch((err) => {
  console.error('Gagal membuat ikon:', err);
  process.exit(1);
});
