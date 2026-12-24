# Cloud Sync, Login & PDF — Architecture Skeleton

Status: **Phase 0, 1, 2 & 3 implemented** (wired into `App.jsx`, `ExportReportView.jsx`, `SettingsView.jsx`, Supabase migrations, and Edge Functions). Cloud sync & company features remain optional and completely inert unless `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` are configured.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Login | Optional. Signed-out = full offline app (current behaviour) | Offline capture is the core value; project rule: no runtime network requirement |
| Backend | **Supabase** (Auth + Postgres + RLS + Storage + Edge Functions) | Google/Microsoft OAuth + email OTP now, SAML SSO later; RLS gives per-company isolation; self-hostable for strict customers |
| Sync | Local-first: IndexedDB is the source of truth, outbox queue, per-row last-writer-wins, tombstones | Records are append-mostly so conflicts are rare; sync never blocks capture |
| PDF | Client-side `pdf-lib`, CJK font lazily cached | Works offline; same bytes uploaded to server (sha256) |
| Company systems | Signed webhooks + read-only REST API with org API keys | Generic; avoids building per-customer connectors up front |
| Swap-ability | UI → repo → sync engine → `SyncAdapter` interface | Supabase can be replaced without touching UI |

## File map

```text
src/lib/db/schema.js            IndexedDB v2 stores (jobs, records, media, reports, outbox, meta) + v1 migration
src/lib/db/repo.js              Repository API; every write stamps updated_at/device_id and enqueues outbox atomically
src/lib/auth/authClient.js      Optional Supabase auth (email OTP, Google, Microsoft, SAML SSO); lazy SDK import
src/lib/org/orgClient.js        Organizations, invites, roles, API keys, webhooks, and supervisor review queue
src/lib/sync/syncAdapter.js     SyncAdapter contract + noopAdapter
src/lib/sync/supabaseAdapter.js Supabase push/pull (LWW RPCs), media upload, and confirmed report PDF upload
src/lib/sync/syncEngine.js      Outbox push (jobs, records, media, reports), cursor pull, LWW conflict resolution, retry backoff
src/lib/pdf/pdfReport.js        buildWorkLogPdf / downloadPdf / sharePdf / sha256Hex
src/lib/pdf/fontLoader.js       Lazy CJK font fetch (`public/fonts/NotoSansSC-Regular.ttf`) + Cache API
src/lib/integrations/enterpriseAdapters.js  SAP PM, IBM Maximo, and ServiceNow webhook payload adapters
supabase/migrations/0001_init.sql                  Tables, RLS, LWW RPCs, storage buckets/policies
supabase/migrations/0002_phase2_org_and_review.sql Org invites/RPCs, supervisor review queue, AI usage limits, webhook formats
supabase/functions/ai-refine         Server-side AI refinement with per-user rate limiting (no client API key)
supabase/functions/dispatch-webhook  HMAC-signed report.confirmed webhooks + retries + SAP PM / Maximo / ServiceNow formats
supabase/functions/api               Paginated read-only REST API for company systems
supabase/functions/mcp               Remote Streamable HTTP MCP endpoint authenticated by org API keys
.env.example                         Client + server configuration
```

## Sync flow

```mermaid
sequenceDiagram
  participant UI
  participant Repo as Repo (IndexedDB)
  participant Engine as Sync engine
  participant SB as Supabase
  UI->>Repo: putRecord() (works offline)
  Repo->>Repo: same tx: row + outbox op
  Note over Engine: online / app visible / every 30s
  Engine->>Repo: peekOutbox()
  Engine->>SB: upsert rows (RLS: owner only)
  SB-->>Engine: ok
  Engine->>Repo: ackOutbox()
  Engine->>SB: select where server_updated_at > cursor
  Engine->>Repo: applyRemote(rows, resolveConflict)
```

## TODO checklist

### Phase 0 — local foundation (no backend)
- [x] `migrateFromV1()` in `schema.js` (single transaction, legacy DB kept as fallback)
- [x] Repo: trash/restore, media blobs, immutable report versions
- [x] Switch `App.jsx` from `storage.js` to repo; keep save-error banner + retry
- [x] Update `agentEngine.js` / MCP to the new record shape (`media` array, `updated_at`)
- [x] PDF: remaining sections (key items, readings/parts, photos), add `public/fonts/NotoSansSC-Regular.ttf`
- [x] Export view: "Download PDF" / "Share PDF" buttons (+ i18n keys in both `zh` and `en`)

### Phase 1 — login + personal sync
- [x] Settings → Account section (shown only when `isCloudConfigured()`)
- [x] Sync status chip (idle / syncing / offline / error / pending count)
- [x] Server-side LWW RPCs (`sync_upsert_*`), media upload ops, retry/backoff
- [x] Sign-out flow that never discards unsynced outbox rows

### Phase 2 — company
- [x] Organizations, invites, roles (technician / supervisor / admin)
- [x] Confirmed report upload (log + PDF + sha256) → webhook dispatch
- [x] API key management UI; `api` function pagination
- [x] Point `aiRefiner.js` at `functions/ai-refine`; remove `VITE_AI_REFINE_KEY`

### Phase 3
- [x] SAML SSO by email domain, supervisor review queue, remote MCP endpoint, SAP PM / Maximo / ServiceNow adapters

## Local setup (when starting Phase 1)

```bash
npx supabase init            # once
npx supabase start           # local stack (Docker)
npx supabase db reset        # applies supabase/migrations
cp .env.example .env.local   # fill VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
npx supabase functions serve
```
