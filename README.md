# SiteMark

Mobile-first, offline-first **Work Log** PWA and native **Android** app (React 19 + Vite + Capacitor 9).

Capture **voice, photos, and quick notes** on site with poor or zero connectivity to build a structured **Work Log**, refine entries with AI in the background when online, and export directly to **Obsidian**, **Notion**, **Excel/Sheets CSV**, or **offline PDF** (including Chinese CJK support).

## Project Flow

```text
Jobs / Projects  →  Work Log (voice, photo, note)  →  Export & Report (PDF / CSV / Obsidian / Notion)
```

## Quick Start (Requires Node ≥ 24)

```bash
npm ci
npm test          # Runs all 19 unit, extraction, i18n-parity, IndexedDB repo & sync tests
npm run dev       # Local development server
npm run build     # Production build + deterministic content-hash SW precache injection
npm run preview   # Preview production build
```

## Features

- **Mobile-first Material 3 UI + Themes**:
  - Frosted sticky app bar & bottom navigation bar, safe-area insets, thumb-friendly capture, `>=16px` inputs (no iOS zoom), and compact dropdown Settings.
  - **5 visual themes** (**Ocean**, **Graphite**, **Emerald**, **Amber**, **Midnight Dark** with automatic Android status bar icon sync) plus **Outdoor High-Contrast Mode** (WCAG AAA).
  - **Semantic tinted entry tags** (`Reading`, `Parts`, `Fault`, `After`, `Before`) and **Multi-Profile support** (`Personal`, `Company`, `Job`) for technicians working across multiple employers or projects.
- **Single-language UI (`EN` / `中文`)**: Only one language is rendered at a time (`363/363` key parity enforced by CI). Updates UI, exports, PDFs, and speech recognition locale.
- **Offline-first Work Log**:
  - Photo capture (resized to `1600px` JPEG `0.8`, `15 MB` cap), voice recording (`10 MB` cap, appends dictation to typed text, cleans up mic tracks on close), tags, and GPS.
  - Deterministic local extraction (`src/lib/extraction.js`) runs offline with `source_ids` traceability and confirmation gating (`needs_confirmation`).
  - Optional background AI refinement (`src/lib/aiRefiner.js` + `supabase/functions/ai-refine`) never overwrites raw technician text and skips stale results if edited mid-flight.
- **Export & Report**:
  - **Offline PDF** (`pdf-lib` + bundled `NotoSansSC-Regular.ttf`, glyph/emoji sanitization, custom photo/PDF watermark overlays preserving originals).
  - **Dual-grain Worksheet CSV** (UTF-8 BOM + RFC 4180 + CWE-1236 formula-injection protection) for Excel, Google Sheets, Smartsheet, and Airtable.
  - **Obsidian** (`.md` with safe YAML frontmatter), **Notion** (`.md`), 1-tap native Share Sheet (Android & iOS), WhatsApp, Email, ChatGPT, and Gemini.
  - **Backup & Restore**: JSON backup with deep validation, GPS sanitization, duplicate deduplication, and **Merge** or **Replace all**.
- **Poor-network resilience**:
  - IndexedDB v2 repository (`src/lib/db/repo.js`) with atomic outbox, serialized persistence, tombstones, and explicit save-error recovery.
  - Content-hashed Service Worker (`vite.config.js` + `public/sw.js`) that eagerly precaches only the core shell (~470 KB), runtime-caches lazy chunks (`pdf-lib`, `fontkit`, `@supabase`), and preserves `sitemark-fonts-*` across deploys.

## Android App (Capacitor 9)

SiteMark wraps `dist/` in a native Capacitor 9 Android app (`com.sitemark.app`, `minSdk 26`, `targetSdk 37`) with:
- Native `@capacitor/filesystem` & `@capacitor/share` bridges for PDF, CSV, Markdown, JSON, and photo exports
- `@capacitor/app` hardware/gesture Back button navigation (closes modals/sheets/drawer before exiting)
- Custom SVG-derived Android adaptive vector launcher icon (`ic_launcher_background.xml` / `ic_launcher_foreground.xml`)
- `android:allowBackup="false"` so sensitive site photos and GPS logs are excluded from cloud backup

### Build Debug APK
Requires **Node ≥ 24** and **Android SDK** (`ANDROID_HOME`). Gradle 9.8 automatically provisions JDK 21 via Foojay toolchain resolution.
```bash
npm run build
npx cap sync android

# Windows (PowerShell):
cd android
.\gradlew.bat assembleDebug --no-daemon
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Build Signed Release APK / AAB
Configure signing strictly via environment variables (never commit keystores or passwords):
```bash
export SITEMARK_KEYSTORE_PATH="/path/to/sitemark-release.jks"
export SITEMARK_KEYSTORE_PASSWORD="..."
export SITEMARK_KEY_ALIAS="sitemark"
export SITEMARK_KEY_PASSWORD="..."
export SITEMARK_VERSION_CODE="2"
export SITEMARK_VERSION_NAME="1.0.1"

npm run build && npx cap sync android
cd android && ./gradlew bundleRelease --no-daemon
```

## Optional Cloud Sync, Connectivity & Enterprise Integrations

Leave `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` empty to run 100% offline. When configured, SiteMark supports:
- Two-way IndexedDB ↔ Supabase sync (LWW RPCs, composite keyset cursors, two-way media sync, outbox quarantine, atomic server report versions)
- Organizations, hashed email-bound invites, supervisor review queue, and SAML SSO
- 11 fail-closed HMAC-SHA256 webhook adapters (`sitemark`, Teams, Slack, Feishu, DingTalk, WeCom, SAP PM, IBM Maximo, ServiceNow, Procore, Smartsheet) with SSRF/DNS/redirect guards
- Scoped two-way REST API (`/functions/v1/api`), Remote MCP (`/functions/v1/mcp`), and Vault-backed SharePoint/Google Drive PDF archiving (`/functions/v1/archive-pdf`)

See detailed guides:
- [docs/ARCHITECTURE-SYNC.md](docs/ARCHITECTURE-SYNC.md) — sync architecture, migrations `0001`–`0006`, and full Cloud Deployment Runbook
- [docs/PLAN-CONNECTIVITY.md](docs/PLAN-CONNECTIVITY.md) — connectivity tiers and adapter schemas
- [docs/INTEGRATION-RECIPES.md](docs/INTEGRATION-RECIPES.md) — n8n, Zapier, Make, Power Automate, and webhook verification examples
- [docs/CODE-REVIEW-AUDIT.md](docs/CODE-REVIEW-AUDIT.md) — security & architecture audit tracker

## AI Agent Operation (Claude, Codex, AutoGPT & Browser Agents)

SiteMark exposes a **shared headless domain engine** (`src/lib/agentEngine.js`) via three zero-dependency interfaces plus a portable skill (`skills/sitemark/SKILL.md`):

### 1. Local MCP Server (Claude Desktop, Claude Code, Cursor, Antigravity)
```json
{
  "mcpServers": {
    "sitemark": {
      "command": "node",
      "args": ["agent/mcp-server.js", "--data", "./sitemark-data.json"]
    }
  }
}
```

### 2. Agent CLI
```bash
npm run cli -- --help
npm run cli -- create-job --customer "East Mfg" --site "Line 2" --equipment-id "PUMP-01"
npm run cli -- add-entry "pressure 4.2 bar normal" --tags "读数"
npm run cli -- generate
npm run cli -- confirm --by "Codex"
npm run cli -- export-md --target obsidian --lang en --out report.md
```

### 3. Live Browser Bridge
```js
await window.SiteMarkAgent.call('get_overview');
await window.SiteMarkAgent.call('add_entry', { text: '电压 380' });
window.SiteMarkAgent.navigate('export');
```

## Next Steps / Backlog
- Smart Work Log photo sizing & aspect-ratio normalization (`4:3` card previews, `1280px` adaptive downscaling, uniform PDF photo frames — see [`docs/ROADMAP-NEXT-STAGE.md`](docs/ROADMAP-NEXT-STAGE.md))
- Pre-subset CJK font (~1.5 MB GB2312 + common symbols) to shrink Web/APK font payload
- Rasterized PNG `192×192`, `512×512`, and `180×180` `apple-touch-icon` alongside `public/icon.svg`
- Extract `usePersist`, `useSync`, and `useAiRefine` hooks from `src/App.jsx`
