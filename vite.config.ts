import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function readPngDimensions(buf: Buffer): string | null {
  if (buf.length < 24) return null;
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf.toString('ascii', 12, 16) === 'IHDR';
  if (!isPng) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) return null;
  return `${width}x${height}`;
}

async function syncPrimaryIcon(): Promise<void> {
  const root = process.cwd();
  const srcIconPath = path.join(root, 'assets', 'icon.png');
  const publicIconPath = path.join(root, 'public', 'icon.png');
  const manifestPath = path.join(root, 'public', 'manifest.json');

  const srcBytes = await fs.readFile(srcIconPath);

  let publicBytes: Buffer | null = null;
  try {
    publicBytes = await fs.readFile(publicIconPath);
  } catch {
    publicBytes = null;
  }

  if (!publicBytes || !srcBytes.equals(publicBytes)) {
    await fs.copyFile(srcIconPath, publicIconPath);
  }

  const dims = readPngDimensions(srcBytes);
  try {
    const rawManifest = await fs.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(rawManifest) as {
      icons?: Array<{ src?: string; sizes?: string; type?: string; purpose?: string }>;
      [key: string]: unknown;
    };
    const nextIcons = [
      {
        src: '/icon.png',
        sizes: dims ?? 'any',
        type: 'image/png',
        purpose: 'any',
      },
    ];
    const nextManifest = `${JSON.stringify({ ...parsed, icons: nextIcons }, null, 2)}\n`;
    if (rawManifest !== nextManifest) {
      await fs.writeFile(manifestPath, nextManifest, 'utf8');
    }
  } catch (err) {
    console.warn('Gagal menyinkronkan ukuran ikon ke public/manifest.json:', err);
  }
}

function syncPrimaryIconPlugin(): Plugin {
  return {
    name: 'follion-sync-primary-icon',
    async buildStart() {
      await syncPrimaryIcon();
    },
    async configureServer(server) {
      await syncPrimaryIcon();
      const srcIconPath = path.join(process.cwd(), 'assets', 'icon.png');
      server.watcher.add(srcIconPath);
      const onIconChange = (changedPath: string) => {
        if (path.resolve(changedPath) === path.resolve(srcIconPath)) {
          void syncPrimaryIcon();
        }
      };
      server.watcher.on('add', onIconChange);
      server.watcher.on('change', onIconChange);
    },
  };
}

function injectSwPrecachePlugin(): Plugin {
  return {
    name: 'follion-sw-precache',
    apply: 'build',
    async closeBundle() {
      const root = process.cwd();
      const distDir = path.join(root, 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const swPath = path.join(distDir, 'sw.js');
      const indexPath = path.join(distDir, 'index.html');
      const srcIconPath = path.join(root, 'assets', 'icon.png');
      const distIconPath = path.join(distDir, 'icon.png');

      try {
        await fs.copyFile(srcIconPath, distIconPath);

        const [files, swContent, indexContent, iconBytes] = await Promise.all([
          fs.readdir(assetsDir),
          fs.readFile(swPath, 'utf8'),
          fs.readFile(indexPath, 'utf8'),
          fs.readFile(srcIconPath),
        ]);

        const precacheAssets = files
          .filter(
            (name) =>
              (name.endsWith('.js') ||
                name.endsWith('.mjs') ||
                name.endsWith('.css') ||
                name.endsWith('.woff2')) &&
              !name.startsWith('xlsx-') &&
              !name.includes('pdf') &&
              !name.startsWith('PdfReaderScreen-')
          )
          .sort()
          .map((name) => `/assets/${name}`);

        const buildHash = crypto
          .createHash('sha256')
          .update(indexContent)
          .update(iconBytes)
          .update(JSON.stringify(precacheAssets))
          .digest('hex')
          .slice(0, 10);

        const updatedSw = swContent
          .replace('__BUILD_HASH__', buildHash)
          .replace(
            'const BUILD_ASSETS = [];',
            `const BUILD_ASSETS = ${JSON.stringify(precacheAssets)};`
          );
        await fs.writeFile(swPath, updatedSw, 'utf8');
      } catch (err) {
        console.warn('Gagal menyuntikkan daftar aset ke dist/sw.js:', err);
      }
    },
  };
}

export default defineConfig({
  plugins: [syncPrimaryIconPlugin(), react(), tailwindcss(), injectSwPrecachePlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
