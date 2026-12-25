# SiteMark — Project Engineer Connectivity & Integration Plan

Status: **Implemented & Verified** (Tier 1, Tier 2, and Tier 3 implemented on top of `docs/ARCHITECTURE-SYNC.md`).

## 1. Objective & Design Guardrails

Maximize daily efficiency for **project and field engineers** across construction, MEP, manufacturing, and industrial maintenance by connecting SiteMark's field Work Logs and confirmed reports directly to the spreadsheets, group chats, document hubs, iPaaS automation platforms, and PM/CMMS systems companies already run.

Every integration **must** uphold SiteMark's non-negotiable engineering rules (`AGENTS.md`):
1. **Offline-first, zero runtime lock-in**: Worksheet (`.csv`), PDF, and Markdown exports run 100% offline in the browser with zero external CDNs. Cloud connectors remain strictly optional (`isCloudConfigured()`).
2. **AI & integrations never fabricate**: Unknown units/quantities stay `null`/empty, respect `needs_confirmation` gating, and carry `source_ids` provenance end-to-end.
3. **Single-language UI (`EN` / `中文`)**: Strict `1:1` key parity in `src/lib/i18n.js`; never mix languages side by side or expose raw internal keys (`open_issues`, `med`, internal IDs).
4. **Modern Material Design 3 mobile UX**: Symmetrical touch grids (`>=48px` targets), bottom-sheet ergonomics, Material 3 switches/tiles, and zero horizontal overflow at `360px–430px` viewports.
5. **Originals preserved**: Photo/PDF watermarks remain non-destructive overlays on preview and export only.

---

## 2. Target Ecosystem (Project Engineer Workflows)

| Category | Target Platforms | High-Frequency Engineer Use Case | Integration Mechanism |
|---|---|---|---|
| **Worksheets & Trackers** | Microsoft Excel (M365), Google Sheets, Smartsheet, Airtable | Daily site logs, punch lists, material/parts takeoffs, QA/QC readings | Offline UTF-8 BOM `.csv` (2 grains) + Webhook / iPaaS row append |
| **Company Group Chat & Email** | Microsoft Teams, Outlook / Gmail, WhatsApp, Slack, Feishu / Lark (飞书), DingTalk (钉钉), WeCom (企业微信) | End-of-shift PM/client reporting, instant safety escalations | 1-tap mobile `mailto:` / Share Sheet + Zero-OAuth Incoming Bot Webhooks |
| **Automation & iPaaS** | **n8n**, **Make**, **Zapier**, **Microsoft Power Automate** | Bespoke multi-step company workflows (*SiteMark → ERP + SharePoint + Chat*) | Versioned `v1` flat-friendly Webhooks + Scoped REST API + Reusable templates |
| **Construction & Field PM** | Procore, Autodesk Construction Cloud (ACC), Fieldwire, Raken | Daily Construction Logs, safety observations, photo archives | Structured payload adapters (`procore`, `smartsheet`) + iPaaS blueprints |
| **Industrial CMMS / EAM** | SAP PM, IBM Maximo, ServiceNow FSM *(implemented)*, MaintainX, UpKeep | Measurement documents, spare parts consumption, work order close-out | Native adapters in `src/lib/integrations/enterpriseAdapters.js` |
| **Document & Cloud Archives** | SharePoint / OneDrive, Google Drive, Notion, Obsidian | Auto-filing immutable confirmed PDFs per customer/site/job folder | Mobile File Share + iPaaS recipes (Tier 2) + Vault-backed OAuth (Tier 3) |

---

## 3. Architecture & Data Flow

```mermaid
flowchart LR
  subgraph Field["Field PWA / Local Agents (Offline-First)"]
    UI["Mobile / Web PWA\n(IndexedDB v2)"]
    CLI["Local MCP & CLI\n(agentEngine.js)"]
    LocalExp["Offline Exports\nPDF · Markdown · CSV (BOM)"]
    Share["1-Tap Mobile Share\nOS Sheet · WhatsApp · Email · AI"]
    UI --> LocalExp
    UI --> Share
    CLI --> LocalExp
  end

  subgraph Cloud["Optional Supabase Cloud (Org & Automation)"]
    DB[("Postgres + RLS\njobs · records · reports")]
    Disp["Edge: dispatch-webhook\nHMAC + Bot Signing + SSRF Guard"]
    API["Edge: api (Scoped smk_ Keys)\nGET reports · POST jobs/entries"]
    MCP["Edge: mcp (Streamable HTTP)"]
    UI <-->|"LWW Sync Outbox/Pull"| DB
    DB -->|"Triggers / Events"| Disp
    API <-->|"Idempotent R/W"| DB
    MCP --> DB
  end

  subgraph Targets["Company Systems"]
    Chat["Teams · Slack · Feishu\nDingTalk · WeCom"]
    Auto["n8n · Make · Zapier\nPower Automate"]
    ERP["SAP PM · Maximo · ServiceNow\nProcore · Smartsheet · Drive"]
    Disp --> Chat
    Disp --> Auto
    Disp --> ERP
    Auto <-->|"Two-Way Sync"| API
  end
```

---

## 4. Phased Implementation Specification

### Tier 1 — Zero-Setup Offline Exports & Mobile Shortcuts (Immediate ROI)

#### 1.1 Dual-Grain Worksheet Export (`.csv` with UTF-8 BOM & Formula-Injection Guard)
- **Problem Solved**: Engineers live in Excel, Smartsheet, and Google Sheets. However, mixing entry-level notes with job-level open issues in a single flat table duplicates issues/quantities across rows and breaks Excel `SUM()` / PivotTables. Raw technician text starting with `=`, `+`, `-`, or `@` can also trigger **CSV Formula Injection (CWE-1236)**.
- **Design**:
  - Create `src/lib/worksheet.js` (pure ES module, zero dependencies, shared across Browser + Node CLI/MCP):
    - **UTF-8 BOM (`\uFEFF`)** prepended so Chinese characters open cleanly in Windows/Mac Excel without mojibake.
    - **RFC 4180 escaping** (double-quoting fields containing `,`, `"`, `\r`, `\n`) + **Formula-Injection Sanitization**: any string cell whose trimmed text starts with `=`, `@`, `\t`, `\r`, or non-numeric `+`/`-` (e.g., `=CMD(...)` or `- check valve`, while keeping real negative numbers like `-2.5` numeric) is prefixed with a single quote (`'`) so spreadsheets treat it strictly as text.
    - **Two clean export grains**:
      1. **`entries` (Daily Work Log Sheet — default)**: 1 row per Work Log entry. Columns (localized via `i18n.js` to `EN` or `中文`): `Date`, `Time`, `Job Number`, `Customer`, `Site`, `Equipment ID`, `Equipment Brand/Model`, `Tags`, `Raw Note`, `AI Organized Note`, `Entry Readings`, `Entry Parts Used`, `GPS`, `Source ID`. *(Readings & parts are matched strictly by `source_ids` belonging to that entry—zero double counting).*
      2. **`items` (Punch List, Readings & Parts Takeoff Sheet)**: 1 row per extracted item across `readings`, `parts_used`, `open_issues`, `follow_ups`, and `safety`. Columns: `Date`, `Job Number`, `Customer`, `Site`, `Equipment ID`, `Category`, `Item / Description`, `Value / Qty`, `Unit / Model`, `Severity`, `Due`, `Confirmation Status`, `Confirmed By`, `Source ID`.
    - Browser helpers: `downloadCsv(csv, filename)` and `shareCsvFile(csv, filename, title)` (uses `navigator.canShare({ files })` on iOS/Android to send straight to Excel, Numbers, Google Sheets, Teams, orWeChat, with download fallback).
  - **UI (`src/components/ExportReportView.jsx`)**:
    - Inside the Export & Share bottom sheet under *Work Log Exports*, add two clean Material 3 `.export-action-row` items (enabled whenever `hasRecords` is true):
      - **Export Daily Log (.csv)** (`entries` grain)
      - **Export Punch List & Parts (.csv)** (`items` grain, enabled when `log` exists or auto-runs `generateWorkLog(jobRecords)` on the fly)
  - **Agent Engine (`src/lib/agentEngine.js`)**:
    - Add `export_csv` tool (`{ job_id?, mode: 'entries' | 'items', lang: 'en' | 'zh' }`) so Claude (MCP), Codex/AutoGPT (CLI `sitemark export-csv`), and Browser agents get first-class worksheet output.

#### 1.2 One-Tap Email Daily Report & Symmetrical 3×2 Share Grid
- **Problem Solved**: Engineers email end-of-day summaries to PMs and clients. Adding a 6th shortcut into the current 5-column `.share-app-grid` would create an orphan 1-icon second row on mobile.
- **Design**:
  - Update `src/lib/share.js` — add `shareViaEmail({ job, records, log, lang })`:
    - Subject: `[SiteMark] <Date> · <Customer> · <Site> · #<JobNumber>` (omitting empty segments cleanly).
    - Body: Clean plain-text/Notion-style summary via `workLogToMarkdown(..., target: 'notion')`, capped safely at `1,800` characters before URL-encoding so iOS Mail, Gmail, and Outlook mobile `mailto:` handlers never truncate or silently fail, with a trailing note reminding the user to attach the downloaded PDF if needed.
  - Update `src/index.css` & `src/components/ExportReportView.jsx`:
    - Change `.share-app-grid` from `repeat(5, minmax(0, 1fr))` to a **symmetrical 3×2 mobile grid** (`repeat(3, minmax(0, 1fr))`, `gap: 10px`) housing 6 balanced tiles with generous label width (zero ellipsis even on `320px` screens):
      - Row 1: **Notion** · **Obsidian** · **WhatsApp**
      - Row 2: **Email** · **ChatGPT** · **Gemini**

---

### Tier 2 — Zero-OAuth Group Chat Bots & Two-Way iPaaS Automation

#### 2.1 Company Chat Bot Adapters & Native Bot Signature Support
- **Why**: Teams, Slack, Feishu/Lark, DingTalk, and WeCom allow pasting a single group-bot webhook URL with zero OAuth admin approval.
- **Platform-Specific Requirements (No Shortcuts)**:
  - **Microsoft Teams (`teams`)**: Legacy O365 Connectors are deprecated; emit modern **Teams Workflows Adaptive Card v1.4** (`{ type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: { $schema, type: "AdaptiveCard", version: "1.4", body: [...], actions: [...] } }] }`).
  - **Slack (`slack`)**: Slack Block Kit (`header`, `section` fields for Customer/Site/Asset/Confirmed By, `section` bullets for safety/open issues, `actions` button for signed `pdf_url`).
  - **Feishu / Lark (`feishu`)**: Interactive card (`msg_type: "interactive"`, `card: { header, elements }`). **Native signature support**: when `ep.secret` does not start with `whsec_` (user supplied Feishu's bot signing secret), include `timestamp` (epoch seconds) and `sign: base64(HMAC_SHA256(key = "${timestamp}\n${secret}", msg = ""))` per Feishu's custom bot spec.
  - **DingTalk (`dingtalk`)**: Markdown robot payload (`msgtype: "markdown"`, `markdown: { title, text }`). **Native signature support**: when `ep.secret` does not start with `whsec_`, append `&timestamp=${ms}&sign=${encodeURIComponent(base64(HMAC_SHA256(secret, "${ms}\n${secret}")))}` to the target URL per DingTalk's "加签" spec.
  - **WeCom (`wecom`)**: Group bot markdown (`msgtype: "markdown"`, `markdown: { content }`, capped cleanly under WeCom's 4,096-byte UTF-8 limit).

#### 2.2 Database & Security Upgrades (`supabase/migrations/0003_connectivity_and_automation.sql`)
Auditing `0001_init.sql` and `0002_phase2_org_and_review.sql` identified four schema upgrades required before enabling multi-event webhooks and two-way API writes:
1. **Generalized `webhook_deliveries` for non-report events**:
   - `alter table public.webhook_deliveries alter column report_id drop not null;` (so `job.created`, `issue.flagged`, and `webhook.test` don't violate `report_id NOT NULL`).
   - Add `event_id text not null default gen_random_uuid()::text`, `event_type text not null default 'report.confirmed'`, `payload jsonb`, and `http_status int`.
2. **Expanded `webhook_endpoints` formats & custom headers**:
   - Explicitly `drop constraint if exists webhook_endpoints_format_check;` then add check allowing: `'sitemark'`, `'sap_pm'`, `'maximo'`, `'servicenow'`, `'teams'`, `'slack'`, `'feishu'`, `'dingtalk'`, `'wecom'`, `'procore'`, `'smartsheet'`.
   - Allow user-supplied bot secret (for Feishu/DingTalk) or auto-generated `whsec_...` secret.
3. **Scoped API Keys & Idempotency**:
   - Add `scopes text[] not null default '{reports:read}'` to `public.api_keys` (supported scopes: `reports:read`, `jobs:read`, `jobs:write`, `entries:write`). Existing keys default safely to read-only (`reports:read`).
   - Add `external_id text` (optional) on `public.jobs` and `public.records` with partial unique index `(org_id, external_id) where external_id is not null` so Zapier/Make/n8n retries are strictly idempotent.
4. **Org-Assigned Job Visibility for Field Technicians**:
   - Add `assigned_to uuid references auth.users` on `public.jobs`.
   - Update `jobs_read` / `records_insert` RLS policies so jobs created inbound via `POST /api/jobs` for an organization (where `assigned_to = auth.uid()` or `assigned_to is null` within `is_org_member(org_id)`) sync down to field technicians' phones and accept their field entries!

#### 2.3 Versioned `v1` Flat-Friendly Webhooks, SSRF Protection & "Send Test Event"
- **Versioned `v1` Envelope** (for `format === 'sitemark'`, optimized for n8n / Make / Zapier field pickers without JSONPath):
  ```json
  {
    "schema_version": "1.0",
    "event_id": "evt_...",
    "event": "report.confirmed",
    "occurred_at": "2026-12-25T01:00:00Z",
    "org_id": "...",
    "summary": {
      "job_id": "...",
      "job_number": "WO-2026-088",
      "date": "2026-12-25",
      "customer": "East Mfg",
      "site": "Line 2",
      "equipment_id": "PUMP-01",
      "confirmed_by": "Zhang Wei",
      "readings_count": 3,
      "parts_count": 2,
      "open_issues_count": 0,
      "follow_ups_count": 1,
      "safety_count": 1,
      "has_high_severity": false,
      "review_status": "pending",
      "pdf_url": "https://...",
      "pdf_sha256": "..."
    },
    "report": { "...full structured report with source_ids..." }
  }
  ```
- **Supported Webhook Events**:
  - `report.confirmed` — immutable report confirmed (+ signed PDF link)
  - `report.reviewed` — supervisor approved or requested changes
  - `issue.flagged` — high-severity `safety` or `open_issues` item detected on report/sync (for immediate escalation)
  - `job.created` — new job opened
  - `webhook.test` — manual test ping from Settings UI
- **SSRF Protection (`dispatch-webhook`)**:
  - Enforce `https://` and reject hostnames resolving/matching `localhost`, loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local / cloud metadata (`169.254.0.0/16`), and `.local` / `.internal`.
- **"Send Test Event" Flow**:
  - Handled in `supabase/functions/dispatch-webhook/index.ts` via `POST { action: "send_test", endpoint_id }` authenticated by the **signed-in admin's Supabase JWT** (verifying `org_role_of(ep.org_id) = 'admin'`). Formats a realistic sample report using `ep.format` so admins immediately see a live Adaptive Card / Block Kit / Feishu / DingTalk / n8n test payload in 1 tap!

#### 2.4 Two-Way Inbound REST API (`supabase/functions/api/index.ts`)
Authenticated via `Authorization: Bearer smk_<key>` with scope checks:
- `GET /api/reports` & `GET /api/reports/:id` & `GET /api/reports/:id/pdf` (requires `reports:read`)
- `GET /api/jobs` (requires `jobs:read` or `reports:read`) — paginated org jobs list
- `POST /api/jobs` (requires `jobs:write`) — creates or upserts (by `external_id`) an org job (`customer`, `site`, `job_number`, `date`, `equipment`, `assigned_to`). Sets `owner_id = assigned_to ?? api_key.created_by` and triggers `server_updated_at` so field devices pull it automatically.
- `POST /api/entries` (requires `entries:write`) — appends an entry to an org job (`job_id`, `text`, `tags`, `equipment_id`, `time`, `external_id`) with `source_id = "src-api-..."`, never fabricating extracted fields.

#### 2.5 Reusable iPaaS Templates & Recipes
- `integrations/n8n/sitemark-to-sheets-and-chat.json` — importable n8n workflow (Webhook Trigger + HMAC Verify → Google Sheets / Excel 365 Row Append → Conditional High-Severity Safety Alert to Teams/WhatsApp → Archive PDF to Drive/SharePoint).
- `docs/INTEGRATION-RECIPES.md` — copy-paste guides for **n8n**, **Make**, **Zapier**, **Power Automate**, and Node.js / Python HMAC-SHA256 verification.

#### 2.6 Packaging & Monetization Alignment
| Tier | Capabilities | Purpose |
|---|---|---|
| **Free (Field PWA)** | Offline Work Log, voice/photo/custom watermarks, local extraction, Markdown / dual-grain CSV / PDF export, native mobile Share Sheet + WhatsApp/Email/AI shortcuts, local MCP & CLI | Zero-friction bottom-up adoption by site engineers |
| **Pro / Team (SaaS)** | Multi-device cloud sync, org roles & supervisor review queue, server-side AI refinement, Chat Bot Webhooks, Scoped API keys, n8n/Make/Zapier two-way automation, remote HTTP MCP | Recurring per-seat / per-team SaaS revenue |
| **Workflow Customization** | Done-for-you n8n / Make / Power Automate deployments connecting SiteMark to client ERP, Procore, Smartsheet, SharePoint, or billing | High-margin onboarding & retainer service |

---

### Tier 3 — Construction PM Payload Adapters & Vault-Backed Cloud Archive

#### 3.1 Construction & Worksheet Payload Adapters (`enterpriseAdapters.js`)
*(Designed for webhook delivery into n8n / Make / Power Automate / customer middleware that holds target project OAuth tokens)*:
- `toProcoreDailyLog(report)` — maps confirmed report to Procore Daily Log structure (`date`, `notes_log`, `safety_violation_log`, `visitors_log` / metadata, `pdf_url`, `source_ids`).
- `toSmartsheetRow(report)` — maps summary fields into Smartsheet column-keyed row object + attachment link.

#### 3.2 Cloud Drive Auto-Archive (`supabase/functions/archive-pdf/index.ts`)
- Optional Edge Function triggered on `reports` INSERT for orgs that configure SharePoint/OneDrive (Microsoft Graph) or Google Drive archiving.
- **Security**: OAuth refresh tokens **must** be stored encrypted via **Supabase Vault (`vault.create_secret`)** — never in plaintext columns — and files archive deterministically to `/{Customer}/{Site}/{Job_Number}/sitemark-{date}-v{version}.pdf`. *(Teams using n8n/Make/Power Automate can archive PDFs immediately in Tier 2 without enabling Tier 3 OAuth).*

---

## 5. Step-by-Step Implementation Checklist

### Tier 1 (Offline & Mobile UX)
- [x] Create `src/lib/worksheet.js` (UTF-8 BOM, RFC 4180 escaping, CWE-1236 formula-injection sanitization, `entries` & `items` grains, download + native file share)
- [x] Add `shareViaEmail()` to `src/lib/share.js` (safe `1,800`-char `mailto:` body cap)
- [x] Upgrade `.share-app-grid` to symmetrical **3×2 Material 3 grid** (`Notion`, `Obsidian`, `WhatsApp`, `Email`, `ChatGPT`, `Gemini`) + add dual CSV export rows in `src/components/ExportReportView.jsx`
- [x] Add `export_csv` tool to `src/lib/agentEngine.js` and `export-csv` command to `agent/cli.js`
- [x] Add `zh` & `en` keys in `src/lib/i18n.js` with 100% parity

### Tier 2 (Chat Bots, Webhooks & Two-Way API)
- [x] Add `v1` flat-friendly `sitemark` envelope + `teams`, `slack`, `feishu`, `dingtalk`, `wecom` adapters in `src/lib/integrations/enterpriseAdapters.js`
- [x] Create `supabase/migrations/0003_connectivity_and_automation.sql` (nullable `report_id` + `event_id`/`event_type` on `webhook_deliveries`, expanded `format` constraint, scoped `api_keys`, idempotent `external_id`, org job `assigned_to` RLS)
- [x] Update `supabase/functions/dispatch-webhook/index.ts` (SSRF guard, Feishu/DingTalk bot signing, `send_test` JWT action, multi-event dispatch & retries)
- [x] Update `supabase/functions/api/index.ts` (scope enforcement + `GET /api/jobs`, `POST /api/jobs`, `POST /api/entries` with `external_id` idempotency)
- [x] Upgrade `src/lib/org/orgClient.js` & `src/components/SettingsView.jsx` (API key scopes selector, webhook format & event pills, optional bot secret input, 1-tap **Send Test** button with Material 3 feedback)
- [x] Add `integrations/n8n/sitemark-to-sheets-and-chat.json` and `docs/INTEGRATION-RECIPES.md`

### Tier 3 (Construction PM & Cloud Archive)
- [x] Add `toProcoreDailyLog()` and `toSmartsheetRow()` in `src/lib/integrations/enterpriseAdapters.js`
- [x] Add optional Vault-backed `supabase/functions/archive-pdf/index.ts` specification/function for SharePoint/OneDrive & Google Drive

---

## 6. Verification Bar

1. **Automated Unit & Protocol Tests (`agent/agent.test.js`)**:
   - CSV UTF-8 BOM presence, commas/quotes/newlines/Chinese escaping, **formula-injection neutralization** (`=SUM(A1)` escaped, `-4.2` preserved as number), and strict `source_ids` non-duplication across `entries` and `items` grains.
   - Schema & contract validation for all new adapters: `v1` `sitemark` envelope, `teams` (Adaptive Card v1.4), `slack` (Block Kit), `feishu`, `dingtalk`, `wecom`, `procore`, `smartsheet`.
   - SSRF URL validator unit tests (rejects `http://`, `localhost`, `127.0.0.1`, `10.x`, `192.168.x`, `169.254.169.254`, `[::1]`).
   - `export_csv` via `agentEngine`, CLI, and MCP stdio round-trip.
2. **Localization & Build**:
   - `src/lib/i18n.js` maintains exact `1:1` key count parity between `zh` and `en`.
   - `npm run build` succeeds and `dist/sw.js` contains the injected precache list.
3. **Mobile Visual & Functional QA (`390×844` Viewport)**:
   - Symmetrical 3×2 Share Sheet grid renders cleanly in both `EN` and `中文` with zero label truncation, zero horizontal overflow, and zero console errors.
