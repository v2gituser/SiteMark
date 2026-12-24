/**
 * Lazy CJK font loader for PDF export (Phase 0).
 *
 * Latin-only reports use the built-in Helvetica (zero download). The first
 * time a report contains CJK text, a self-hosted font is fetched once and kept
 * in the Cache API so later exports work offline. Self-hosted on purpose:
 * no external CDNs (project rule).
 *
 * TODO(phase-0): add the font file at public/fonts/NotoSansSC-Regular.otf
 *   (OFL licensed; pdf-lib/fontkit needs TTF/OTF, not WOFF2). Consider a
 *   pre-subset GB2312 + common-symbols build (~1–2 MB) instead of the full face.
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
