# SiteMark — Project Rules

Mobile-first, offline-first **Work Log** React + Vite PWA (Service Worker precache + IndexedDB). Zero external CDNs or runtime network requirements after first load.

## Product Objectives
1. **Work Log first**: Primary workflow is **Jobs / Projects → Work Log → Export & Report**. Capture voice, photos, and quick notes effortlessly on mobile with poor or zero connectivity.
2. **Offline local engine + background AI refinement**: Deterministic local extraction (`src/lib/extraction.js`) always runs immediately offline. When online and configured (`VITE_AI_REFINE_ENDPOINT`), background AI refinement (`src/lib/aiRefiner.js`) enriches entries without overwriting raw text or dropping `source_ids`.
3. **Downstream exports from Work Log**: Export clean Markdown for **Obsidian** / **Notion** (zero-backend MVP), generate **Summary / PDF** reports with watermark overlay, and support **Backup & Restore** (Merge or Replace all). Future phase adds Google Drive / Notion OAuth connectors.

## Engineering & UX Rules
- **AI only organises, never fabricates**: Unknown values stay `null`/unknown and enter `needs_confirmation`. Every generated item carries `source_ids`.
- **Single-language UI at a time**: Use `src/lib/i18n.js` (`EN` / `中文` toggle persisted in `localStorage`). Never show both languages side by side in the UI.
- **Mobile-first design**: Sticky header, bottom icon tab bar, safe-area insets, thumb-friendly tap targets, `>=16px` inputs to avoid iOS zoom, bottom-sheet dialogs on narrow screens, and clean print/PDF media styles.
- **Offline-first data safety**: Service Worker precache + IndexedDB persistence with visible save errors and retry. Never silently lose records.
- **Originals preserved**: Watermarks are overlays on preview/export only.
- **Never expose raw internal keys** (`open_issues`, `follow_ups`, `med`) or internal IDs to users.

## Verification Bar
- `npm run build` succeeds and `dist/sw.js` contains the precached asset list.
- `src/lib/i18n.js` maintains key parity between `zh` and `en`.
- Known tricky sentence extracts correctly:
  - `电压 380` (missing unit flagged in `needs_confirmation`)
  - `换了 bearing 6205 和 coupling 两个` (both parts extracted)
  - `没有漏油了不用跟进` (no false open issue / follow-up / safety item)
- Backup `mergeBackup` / `replaceWithBackup` and `workLogToMarkdown` (`obsidian` / `notion`) work cleanly.
