# SiteMark — Project Engineer Connectivity & Integration Plan

Status: **Planned** (next implementation phase after `docs/ARCHITECTURE-SYNC.md`).

## Goal

Maximize SiteMark's connectivity and daily efficiency for **project engineers** in construction, engineering, MEP, manufacturing, and field-service companies by connecting field Work Logs and confirmed reports directly to the worksheets, chat channels, document archives, and PM/CMMS platforms companies already run.

All additions must preserve SiteMark's core rules:
- **Offline-first**: Export formats (CSV/Excel, PDF, Markdown) work 100% offline with zero external CDNs.
- **No fabrication**: Unknown values remain empty/`null` and carry `source_ids` traceability.
- **Single-language UI (`EN` / `中文`)** with full `src/lib/i18n.js` key parity.
- **Originals preserved**: Watermarks stay overlays on preview/export only.

---

## Target Ecosystem (Project Engineer Workflows)

| Category | Platforms | Primary Use Case |
|---|---|---|
| **Worksheets & Project Tracking** | Excel (M365), Smartsheet, Google Sheets, Airtable | Daily site logs, punch lists, material/parts takeoffs, QA/QC inspection tables |
| **Construction & Field PM** | Procore, Autodesk Construction Cloud (ACC / Build), Fieldwire (Hilti), Raken | Formal Daily Logs, RFIs, punch lists, safety observations, site photo archives |
| **Industrial CMMS / EAM** | SAP PM, IBM Maximo, ServiceNow FSM *(already adapted)*, MaintainX, UpKeep, Fiix | Equipment readings, spare parts consumption, work order close-out |
| **Company Chat & Email** | Microsoft Teams, Outlook / Gmail, WhatsApp, Slack, Lark / Feishu (飞书), DingTalk (钉钉), WeCom (企业微信) | End-of-day PM/client reporting, safety escalations, subcontractor updates |
| **Document & Task Hubs** | SharePoint / OneDrive, Google Drive, OneNote, Notion, Jira / Asana / Monday.com | Archiving confirmed PDFs per project folder; tracking `follow_ups` & `open_issues` |

---

## Phased Implementation Plan

### Tier 1 — Zero-Setup Offline Exports & Mobile Shortcuts (Immediate ROI)

#### 1.1 Structured Worksheet Export (`.csv` + Excel-compatible UTF-8 BOM)
- **Why**: Almost every engineering/construction firm maintains a master Excel, Smartsheet, or Google Sheets daily log / punch list.
- **Files to add/update**:
  - `src/lib/worksheet.js` — pure ES module exporting:
    - `workLogToCsv({ job, records, log, lang })`: UTF-8 with BOM (`\uFEFF`) so Chinese characters open cleanly in Microsoft Excel without garbling.
    - Structured columns: `Date`, `Time`, `Job Number`, `Customer`, `Site`, `Equipment`, `Tags`, `Raw Note`, `AI Organized`, `Readings`, `Parts Used`, `Open Issues`, `Follow-ups`, `Safety`, `Confirmed By`, `Source ID`.
    - `downloadCsv(csv, filename)` and `shareCsvFile(csv, filename)` (via Web Share API on mobile so users can send `.csv` directly to Excel, Google Sheets, Teams, or Outlook).
  - `src/components/ExportReportView.jsx` — add **Export Worksheet (.csv)** row under the Export & Share bottom sheet (enabled whenever `hasRecords` is true).
  - `src/lib/agentEngine.js` — add `export_csv` tool so MCP/CLI/browser agents can also export worksheets.

#### 1.2 One-Tap Email Daily Report Shortcut
- **Why**: Project engineers email daily work log summaries + PDFs to PMs, supervisors, and clients every evening.
- **Files to update**:
  - `src/lib/share.js` — add `shareViaEmail({ job, records, log, lang })` using `mailto:?subject=...&body=...` (with clean length cap and structured subject `[SiteMark] <Date> · <Customer> · <Site> · #<JobNumber>`).
  - `src/components/ExportReportView.jsx` — add **Email** tile to the Share Sheet app grid alongside Notion, Obsidian, WhatsApp, ChatGPT, and Gemini.

---

### Tier 2 — Zero-OAuth Company Chat Bots & iPaaS Automation (Biggest Efficiency Leap)

#### 2.1 Company Group Chat Bot Webhook Adapters
- **Why**: Teams, Slack, Lark/Feishu, DingTalk, and WeCom all support a single **Incoming Webhook URL** (zero OAuth setup). Pasting a project channel's bot URL lets every confirmed work log automatically post a structured card + signed PDF link to the project group.
- **Files to update**:
  - `src/lib/integrations/enterpriseAdapters.js` — add pure payload formatters:
    - `toTeamsAdaptiveCard(report)` — Microsoft Teams Incoming Webhook / Workflow Adaptive Card (summary, safety/issues highlights, readings/parts counts, "Open PDF" action button).
    - `toSlackBlockKit(report)` — Slack Block Kit payload.
    - `toFeishuCard(report)` — Lark / Feishu (飞书) interactive message card (`msg_type: "interactive"`).
    - `toDingTalkMarkdown(report)` — DingTalk (钉钉) markdown robot payload (`msgtype: "markdown"`).
    - `toWeComMarkdown(report)` — WeCom (企业微信) group bot markdown payload (`msgtype: "markdown"`).
  - `supabase/migrations/0003_connectivity_formats.sql` — extend `webhook_endpoints.format` check constraint to include `'teams'`, `'slack'`, `'feishu'`, `'dingtalk'`, `'wecom'`, `'procore'`, `'smartsheet'`.
  - `supabase/functions/dispatch-webhook/index.ts` — automatically routes new formats through `formatWebhookPayload()`.
  - `src/components/SettingsView.jsx` — add the new formats to the Webhook format selector dropdown.

#### 2.2 First-Class n8n, Make & Zapier Automation Platform (Monetization & Custom Workflow Services)
- **Why**: Supporting **n8n**, **Make**, and **Zapier** natively turns SiteMark into an extensible automation hub and unlocks two revenue streams:
  1. **SaaS Pro / Team tier** (paid webhooks, API keys, two-way automation triggers/actions).
  2. **Workflow Customization Services** (building and maintaining bespoke client workflows—e.g. *SiteMark → n8n → ERP / SharePoint / Excel / Teams / WhatsApp / Billing*—using reusable templates).
- **Platform Capabilities to Build**:
  1. **Versioned, Flat-Friendly Webhook Events** (`v1` envelope with `event_id` for idempotency + flattened top-level summary fields so non-technical Zapier/Make/n8n users can map fields without writing JSONPath):
     - `report.confirmed` — confirmed work log + readings/parts/issues + signed `pdf_url` + `pdf_sha256`
     - `report.reviewed` — supervisor approved or requested changes
     - `issue.flagged` — immediate trigger when a high-severity `safety` or `open_issues` item is recorded (for instant WhatsApp/Teams/SMS escalation)
     - `job.created` — new job opened on site
  2. **"Send Test Event" Button in Settings UI**:
     - Lets n8n (`Webhook` node), Make (`Custom Webhook`), and Zapier (`Catch Hook`) capture a realistic sample payload in 1 click for instant field mapping.
  3. **Two-Way Inbound Action Endpoints** in `supabase/functions/api/index.ts` (authenticated by org `Bearer smk_...` API key):
     - `POST /api/jobs` — auto-create a SiteMark job when a work order is created in Procore, SAP, ServiceNow, CRM, or Google Calendar.
     - `POST /api/entries` — append automated notes/readings from IoT or external forms.
     - Existing `GET /api/reports`, `GET /api/reports/:id`, `GET /api/reports/:id/pdf` for pulling confirmed reports & PDFs.
  4. **Reusable Connector Packages & Client Templates** (`integrations/automation/`):
     - **n8n** (highest margin for custom client services & self-hosting): community node spec (`n8n-nodes-sitemark`: Trigger + Create Job + Get Report) + importable `.json` workflow templates.
     - **Make (Integromat)**: importable scenario blueprints (SiteMark → Google Sheets/Smartsheet + Drive + Slack/Teams).
     - **Zapier**: Zapier Platform CLI app definition (Triggers: *Report Confirmed*, *Safety Issue Flagged*; Actions: *Create Job*, *Add Entry*) + Webhook Catch Hook quick-start.
     - **Microsoft Power Automate**: HTTP trigger schema + SharePoint/Excel/OneDrive recipe.
- **Files to add/update**:
  - `supabase/functions/api/index.ts` — add `POST /api/jobs`, `POST /api/entries`, and `POST /api/webhooks/test` (send sample event).
  - `supabase/functions/dispatch-webhook/index.ts` — emit versioned `v1` envelope with `event_id` and flattened summary fields (`customer`, `site`, `job_number`, `equipment_id`, `open_issues_count`, `safety_count`, `pdf_url`).
  - `src/components/SettingsView.jsx` — add **Send Test Event** button on each webhook tile + event-type checkboxes (`report.confirmed`, `report.reviewed`, `issue.flagged`).
  - `integrations/n8n/` — reusable importable n8n workflow JSON templates + `n8n-nodes-sitemark` starter spec.
  - `docs/INTEGRATION-RECIPES.md` — copy-paste setup guides for **n8n**, **Make**, **Zapier**, **Power Automate**, and HMAC-SHA256 signature verification (Node.js & Python).

#### 2.3 Monetization Packaging Model
| Tier | Included Capabilities | Revenue Model |
|---|---|---|
| **Free (Field PWA)** | Offline Work Log, voice/photo/watermark, local extraction, Markdown/CSV/PDF export, native mobile Share Sheet | Acquisition & bottom-up adoption by engineers |
| **Pro / Team (SaaS)** | Cloud sync, multi-device web/mobile, org roles & supervisor review, server-side AI refinement, Webhooks, API keys, n8n/Make/Zapier triggers & actions, remote MCP | Monthly per-seat or per-org subscription |
| **Workflow Customization Service** | Done-for-you n8n / Make / Zapier workflows connecting SiteMark to client's ERP, Procore, Smartsheet, SharePoint, Excel, WhatsApp/Teams, or invoicing | Fixed setup fee + optional monthly workflow hosting & support retainer |

---

### Tier 3 — Direct Construction & Cloud Archive Connectors

#### 3.1 Construction Daily Log Adapters (Procore & Autodesk Construction Cloud)
- **Files to update**:
  - `src/lib/integrations/enterpriseAdapters.js` — add:
    - `toProcoreDailyLog(report)` — maps SiteMark job, entries, safety, and manpower/notes to Procore Daily Log (`notes_log`, `safety_violation_log`, attachments).
    - `toSmartsheetRow(report)` — maps confirmed report fields into a Smartsheet Add-Rows API payload.
  - `supabase/functions/dispatch-webhook/index.ts` — support `procore` and `smartsheet` formats.

#### 3.2 Cloud Drive Auto-Archive (OneDrive / SharePoint & Google Drive)
- **Scope**: Optional OAuth connector (Edge Function `archive-pdf`) triggered on `reports` INSERT that uploads the confirmed PDF into `/{Customer}/{Site}/{Job_Number}/sitemark-{date}-v{version}.pdf` in the company's SharePoint/OneDrive or Google Drive folder.

---

## Implementation Checklist

### Tier 1
- [ ] Create `src/lib/worksheet.js` (UTF-8 BOM CSV export + mobile share)
- [ ] Add `shareViaEmail()` to `src/lib/share.js`
- [ ] Wire Worksheet (.csv) export & Email tile into `ExportReportView.jsx`
- [ ] Add `export_csv` tool to `src/lib/agentEngine.js`
- [ ] Add `zh` & `en` i18n keys in `src/lib/i18n.js`

### Tier 2
- [ ] Add `teams`, `slack`, `feishu`, `dingtalk`, `wecom` formatters in `enterpriseAdapters.js`
- [ ] Add `supabase/migrations/0003_connectivity_formats.sql`
- [ ] Update Webhook format selector + **Send Test Event** button + event selector in `SettingsView.jsx`
- [ ] Add versioned `v1` flat-friendly webhook envelope (`event_id`, summary fields) and `issue.flagged` / `report.reviewed` events
- [ ] Add two-way inbound API endpoints (`POST /api/jobs`, `POST /api/entries`) in `supabase/functions/api/index.ts`
- [ ] Create starter n8n workflow `.json` templates (`integrations/n8n/`) and `n8n-nodes-sitemark` / Zapier / Make connector specs
- [ ] Write `docs/INTEGRATION-RECIPES.md` (n8n, Make, Zapier, Power Automate, HMAC verification)

### Tier 3
- [ ] Add `toProcoreDailyLog()` and `toSmartsheetRow()` adapters in `enterpriseAdapters.js`
- [ ] Add optional `archive-pdf` Edge Function for SharePoint/OneDrive & Google Drive auto-archiving

## Verification Bar (When Implementing)
- Unit tests in `agent/agent.test.js` covering:
  - UTF-8 BOM CSV escaping (commas, quotes, newlines, Chinese text)
  - All new webhook adapters (`teams`, `slack`, `feishu`, `dingtalk`, `wecom`, `procore`, `smartsheet`)
  - `export_csv` agent tool
- `src/lib/i18n.js` 100% key parity between `zh` and `en`.
- `npm run build` succeeds with clean `dist/sw.js` precache manifest.
