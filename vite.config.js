import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Minimal offline-first plugin: after Vite writes dist/, inject the exact
 * list of built assets into dist/sw.js so the Service Worker precaches the
 * entire app shell and works reliably on poor or zero connectivity.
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
            if (rel !== '/sw.js' && !rel.endsWith('.map') && !rel.startsWith('/fonts/')) {
              assets.push(rel);
            }
          }
        }
      };
      walk(distDir);

      const version = `sitemark-${Date.now().toString(36)}`;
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
  },
});
