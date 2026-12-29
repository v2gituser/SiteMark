/**
 * Lazy CJK font loader for PDF export.
 *
 * Latin-only reports use the built-in Helvetica (zero download). When a report
 * contains CJK text, the bundled OFL font at `public/fonts/NotoSansSC-Regular.ttf`
 * is loaded:
 *   - On Capacitor Android: served directly from the local APK bundle offline.
 *   - On Web PWA: fetched once and persisted in `sitemark-fonts-v3` (preserved
 *     across Service Worker updates in `public/sw.js`).
 */

export const CJK_FONT_URL = '/fonts/NotoSansSC-Regular.ttf';
const FONT_CACHE = 'sitemark-fonts-v3';

export function needsCjkFont(text) {
  return /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(String(text || ''));
}

export async function loadCjkFontBytes() {
  if ('caches' in globalThis) {
    const cache = await caches.open(FONT_CACHE);
    const hit = await cache.match(CJK_FONT_URL);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
    const res = await fetch(CJK_FONT_URL);
    if (!res.ok) throw new Error(`CJK font download failed (HTTP ${res.status})`);
    await cache.put(CJK_FONT_URL, res.clone());
    return new Uint8Array(await res.arrayBuffer());
  }
  const res = await fetch(CJK_FONT_URL);
  if (!res.ok) throw new Error(`CJK font download failed (HTTP ${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}
