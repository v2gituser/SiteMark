# Cloud Sync, Login, Connectivity & PDF — Architecture & Runbook

Status: **Implemented and hardened through Migration `0006`**. Cloud sync, organizations, webhooks, REST API, and Remote MCP remain completely optional and inert unless `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` are configured.

## Key Design Decisions

| Topic | Decision | Why |
|---|---|---|
| Login | Optional. Signed-out = full offline app | Offline capture is the core value; zero runtime network requirement |
| Backend | **Supabase** (Auth + Postgres + RLS + Storage + Vault + Edge Functions) | Email OTP, Google/Microsoft OAuth, SAML SSO; RLS enforces multi-tenant isolation; self-hostable |
| Sync | Local-first IndexedDB v2 + atomic outbox + LWW RPCs + tombstones + dead-letter quarantine | Capture never blocks; poisoned ops isolate per row and quarantine at 8 attempts; composite `(server_updated_at, id)` cursors prevent boundary skips |
| Media sync | Two-way Storage upload, `record.media[].path` propagation, automatic remote download, remote delete on purge | Multi-device photo/audio evidence stays consistent without leaking deleted files |
| PDF | Client-side `pdf-lib` with emoji/glyph sanitization + deferred retry on offline font failure + atomic server version RPC (`create_confirmed_report`) | Works offline; concurrent confirmations assign `v1`, `v2` without collision |
| Connectivity | HMAC-SHA256 webhooks (11 formats) with SSRF/DNS/redirect guards + scoped two-way REST API + scope-enforced Remote MCP | Integrates with chat bots, PM/ERP tools, n8n/Zapier, and cloud AI agents |

## File Map

```text
src/lib/db/schema.js                  IndexedDB v2 stores (jobs, records, media, reports, outbox, meta) + v1 migration
src/lib/db/repo.js                    Repository API; tombstones (incl. purged hard-deletes), media path sync, pending-PDF queue, outbox quarantine
src/lib/auth/authClient.js            Optional Supabase auth (email OTP, Google, Microsoft, SAML SSO); lazy SDK import
src/lib/org/orgClient.js              Organizations, hashed invites, roles, scoped API keys, webhooks, and supervisor review queue
src/lib/sync/syncAdapter.js           SyncAdapter contract + noopAdapter
src/lib/sync/supabaseAdapter.js       Supabase LWW RPC push, composite keyset pull, media upload/download/delete, atomic report upload RPC
src/lib/sync/syncEngine.js            Per-row isolated outbox push, media download on pull, pending-PDF retry, backoff & quarantine reporting
src/lib/pdf/pdfReport.js              buildWorkLogPdf / sanitizeTextForPdfFont / downloadPdf / sharePdf / sha256Hex
src/lib/pdf/fontLoader.js             CJK font loader (`public/fonts/NotoSansSC-Regular.ttf`, preserved in `sitemark-fonts-v3` on Web; bundled in Android APK)
src/lib/native/platform.js            Capacitor 9 native share & filesystem bridge (PDF, CSV, Markdown, JSON, photos)
src/lib/integrations/enterpriseAdapters.js  11 webhook formats (sitemark, teams, slack, feishu, dingtalk, wecom, sap_pm, maximo, servicenow, procore, smartsheet) + strict SSRF guard
supabase/migrations/0001_init.sql                          Core tables, RLS, LWW RPCs, storage buckets
supabase/migrations/0002_phase2_org_and_review.sql         Org invites/RPCs, supervisor review queue, AI usage limits, org storage read
supabase/migrations/0003_connectivity_and_automation.sql   Webhook deliveries v2, 11 formats, scoped API keys, assigned jobs, org_archives
supabase/migrations/0004_security_and_assigned_sync.sql    Assigned technician record/sync access + invite email check & non-downgrade
supabase/migrations/0005_sync_authz_and_secret_hardening.sql Supervisor job writes, mutable RPC cols, +5m clock clamp, hashed invite tokens, column-restricted webhook secret
supabase/migrations/0006_report_version_rpc.sql            Atomic `create_confirmed_report` RPC with row-level job lock
supabase/functions/ai-refine          Server-side AI refinement (4,000-char entry cap, daily per-user quota, no client key)
supabase/functions/dispatch-webhook   Fail-closed HMAC-SHA256 webhook dispatcher (11 formats, DNS/IP/redirect SSRF guard, retry_failed)
supabase/functions/archive-pdf        Fail-closed Vault-backed SharePoint/OneDrive & Google Drive PDF archiver
supabase/functions/api                Scoped two-way REST API (composite keyset cursors, input validation, idempotent external_id)
supabase/functions/mcp                Scope-enforced Remote MCP Streamable HTTP endpoint
.env.example                          Client & server environment template
```

## Sync Flow

```mermaid
sequenceDiagram
  participant UI
  participant Repo as Repo (IndexedDB v2)
  participant Engine as Sync Engine
  participant SB as Supabase (Postgres + Storage)

  UI->>Repo: serialized persist() -> saveSnapshot()
  Repo->>Repo: same tx: rows + tombstones + outbox ops
  Note over Engine: online / app visible / every 30s
  Engine->>Repo: peekReadyOutbox(100) [skips backoff & quarantined]
  Engine->>SB: sync_upsert_jobs / sync_upsert_records (per-row fallback on error)
  Engine->>SB: uploadMedia / deleteMedia -> markMediaUploaded updates record.media[].path
  Engine->>SB: uploadReport -> create_confirmed_report() (atomic server version)
  Engine->>Repo: ackOutbox() or bumpOutboxAttempts() (quarantine at 8)
  Engine->>SB: pullRows() via composite (server_updated_at, id) cursor
  Engine->>Repo: applyRemote(LWW) + downloadMedia() for missing remote blobs
```

## Cloud Deployment Runbook

### 1. Apply Migrations in Order
```bash
npx supabase db push
# Or locally:
npx supabase start
npx supabase db reset   # runs 0001 -> 0006 in lexical order
```

### 2. Configure Mandatory Server Secrets
`dispatch-webhook` and `archive-pdf` **fail closed (`HTTP 500`)** if `WEBHOOK_DISPATCH_SECRET` is unset.
```bash
npx supabase secrets set \
  WEBHOOK_DISPATCH_SECRET="$(openssl rand -hex 32)" \
  LLM_API_KEY="sk-..." \
  LLM_MODEL="gpt-4o-mini" \
  LLM_API_URL="https://api.openai.com/v1/chat/completions"

# Optional (only if using Vault-backed archive-pdf for SharePoint / Google Drive):
npx supabase secrets set \
  MS_OAUTH_CLIENT_ID="..." MS_OAUTH_CLIENT_SECRET="..." \
  GOOGLE_OAUTH_CLIENT_ID="..." GOOGLE_OAUTH_CLIENT_SECRET="..."
```

### 3. Deploy Edge Functions
```bash
npx supabase functions deploy ai-refine
npx supabase functions deploy api --no-verify-jwt
npx supabase functions deploy mcp --no-verify-jwt
npx supabase functions deploy dispatch-webhook --no-verify-jwt
npx supabase functions deploy archive-pdf --no-verify-jwt
```
> `--no-verify-jwt` is used on API-key and Database-Webhook functions because they authenticate via `Authorization: Bearer smk_...` or `X-Webhook-Secret` (mode 1 `send_test` in `dispatch-webhook` verifies the caller's Supabase user JWT directly).

### 4. Configure Database Webhooks & Retry Cron
In **Supabase Dashboard → Database → Webhooks**, add header `X-Webhook-Secret: <WEBHOOK_DISPATCH_SECRET>` on each trigger:
1. **`reports` `INSERT`** → `POST /functions/v1/dispatch-webhook` (`report.confirmed` & `issue.flagged`)
2. **`reports` `UPDATE`** (include `old_record`) → `POST /functions/v1/dispatch-webhook` (`report.reviewed`)
3. **`jobs` `INSERT`** → `POST /functions/v1/dispatch-webhook` (`job.created`)
4. **`reports` `INSERT`** (optional cloud archiving) → `POST /functions/v1/archive-pdf`

Schedule failed webhook retries every 2–5 minutes (`pg_cron` or external scheduler):
```bash
curl -X POST "https://<project-ref>.supabase.co/functions/v1/dispatch-webhook" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Secret: $WEBHOOK_DISPATCH_SECRET" \
  -d '{"action":"retry_failed"}'
```

### 5. Provision Vault Secrets for `org_archives` (Optional)
Store an OAuth refresh token in Supabase Vault (`vault.create_secret('<refresh_token>', 'org_<id>_gdrive')`) and insert the returned UUID into `public.org_archives(org_id, provider, root_folder_id, vault_secret_id)`.
