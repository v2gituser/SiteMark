# SiteMark

Mobile-first, offline-first **Work Log** PWA built with React + Vite.

Capture **voice, photos, and quick notes** on site with poor or zero connectivity to build a structured **Work Log**, refine entries with AI in the background when online, and export directly to **Obsidian**, **Notion**, or **PDF**.

## Project Flow

```text
Jobs / Projects  →  Work Log (voice, photo, note)  →  Export & Report (Obsidian / Notion / PDF)
```

## Quick Start

```bash
npm install
npm run dev       # Local development server
npm run build     # Production build + injects offline Service Worker precache list
npm run preview   # Preview production build
```

## Features

- **Mobile-first PWA UI**: Sticky app bar, frosted icon bottom tab bar, safe-area inset support, thumb-zone Photo + Voice capture grid, pill tag chips, bottom-sheet dialogs, and `>=16px` inputs (no iOS zoom on focus).
- **Single-language toggle (`EN` / `中文`)**: Only one language appears at a time. Preference is saved in `localStorage` and updates UI, Markdown export, and speech recognition locale.
- **Jobs / Projects**: Create, switch, and track entry counts for any maintenance job or project; load sample data; clear data.
- **Backup & Restore**: Export full JSON backups and restore with schema validation, item count preview, and **Merge** (skip duplicate IDs) or **Replace all**.
- **Offline-first Work Log**:
  - Photo capture (resized to 1600px / JPEG 0.8, 15MB limit), voice recording with optional Web Speech transcription, manual notes, tags, and GPS (cleared when switching jobs/projects).
  - Deterministic local extraction runs immediately offline with `source_ids` traceability.
  - Pluggable background AI refinement adapter (`src/lib/aiRefiner.js`): when `VITE_AI_REFINE_ENDPOINT` is configured and the device is online, queued entries are refined in the background without overwriting raw text.
- **Export & Report**:
  - **Obsidian** (`.md` with YAML frontmatter) & **Notion** (clean `.md`) export/copy directly from the Work Log.
  - **Summary / PDF** report generated from the Work Log, with confirmation gating, watermark overlay controls (preview/export only; originals preserved), Report JSON export, and system Share.
- **Poor-network resilience**:
  - Build-time `offlinePrecachePlugin` in `vite.config.js` injects all built assets into `dist/sw.js`.
  - IndexedDB storage (`src/lib/storage.js`) with explicit save-error banner and retry.
  - Zero external CDN or font dependencies.

## AI Agent Operation (Claude, Codex, AutoGPT & Browser Agents)

SiteMark uses a **shared headless domain engine** (`src/lib/agentEngine.js`) exposed through three zero-dependency agent interfaces plus a portable skill (`skills/sitemark/SKILL.md`). All agent interfaces enforce SiteMark's core rules (`needs_confirmation` gating, `source_ids` traceability, no fabrication) and read/write the native `sitemark-backup.json` format for seamless sync with the mobile PWA.

### 1. MCP Server (Claude Desktop, Claude Code, Cursor, Antigravity)

Add to your MCP client configuration (e.g., `claude_desktop_config.json` or `.mcp.json`):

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

### 2. Agent CLI (Codex, AutoGPT, Shell Agents & Scripts)

```bash
npm run cli -- --help
npm run cli -- create-job --customer "East Mfg" --site "Line 2" --equipment-id "PUMP-01"
npm run cli -- add-entry "pressure 4.2 bar normal" --tags "读数"
npm run cli -- generate
npm run cli -- confirm --by "Codex"
npm run cli -- export-md --target obsidian --lang en --out report.md

# Universal JSON tool invocation & OpenAI/AutoGPT schema dump:
npm run cli -- tools
npm run cli -- call add_entry '{"text":"replaced bearing 6205 2 pcs"}'
```

### 3. Live Browser Bridge (Playwright, Claude in Chrome, AutoGPT Browser)

When the PWA is open in a browser, `window.SiteMarkAgent` exposes the same toolset directly against live React state + IndexedDB:

```js
await window.SiteMarkAgent.call('get_overview');
await window.SiteMarkAgent.call('add_entry', { text: '电压 380' });
window.SiteMarkAgent.navigate('export');
```

## Roadmap

- Google Drive & Notion OAuth cloud connectors
- Live ASR + LLM backend for background AI refinement
- Per-job immutable report version history
