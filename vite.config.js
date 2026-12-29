import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Offline-first Service Worker precache plugin:
 *  - Eagerly precaches the core app shell and icons so the app opens reliably
 *    with zero connectivity.
 *  - Excludes large lazy-loaded chunks (`/assets/lazy-*`) and `/fonts/` from
 *    eager install so poor field connections don't re-download ~1.5 MB on every
 *    deploy; `public/sw.js` runtime-caches those assets on first use.
 *  - Uses a deterministic SHA-256 content hash of precached files as the cache
 *    name so unchanged builds preserve existing device caches.
 */
function offlinePrecachePlugin() {
  return {
    name: 'offline-precache-sw',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assets = [];
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            const rel = '/' + path.relative(distDir, full).replace(/\\/g, '/');
            if (
              rel !== '/sw.js' &&
              !rel.endsWith('.map') &&
              !rel.startsWith('/fonts/') &&
              !rel.startsWith('/assets/lazy-')
            ) {
              assets.push(rel);
            }
          }
        }
      };
      walk(distDir);
      assets.sort();

      const hasher = crypto.createHash('sha256');
      for (const rel of assets) {
        const filePath = path.join(distDir, rel.slice(1));
        hasher.update(rel);
        hasher.update('\0');
        hasher.update(fs.readFileSync(filePath));
      }
      const version = `sitemark-${hasher.digest('hex').slice(0, 12)}`;

      let sw = fs.readFileSync(swPath, 'utf8');
      sw = sw.replace('__CACHE_NAME__', version);
      sw = sw.replace('/*__PRECACHE_URLS__*/[]', JSON.stringify(['/', ...assets], null, 2));
      fs.writeFileSync(swPath, sw, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), offlinePrecachePlugin()],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 8192,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@pdf-lib/fontkit')) return 'lazy-fontkit';
          if (id.includes('pdf-lib')) return 'lazy-pdf';
          if (id.includes('@supabase/')) return 'lazy-supabase';
          return undefined;
        },
      },
    },
  },
});
