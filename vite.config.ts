import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function injectSwPrecachePlugin(): Plugin {
  return {
    name: 'follion-sw-precache',
    apply: 'build',
    async closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const assetsDir = path.join(distDir, 'assets');
      const swPath = path.join(distDir, 'sw.js');
      const indexPath = path.join(distDir, 'index.html');

      try {
        const [files, swContent, indexContent] = await Promise.all([
          fs.readdir(assetsDir),
          fs.readFile(swPath, 'utf8'),
          fs.readFile(indexPath, 'utf8'),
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
  plugins: [react(), tailwindcss(), injectSwPrecachePlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
