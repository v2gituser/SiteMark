# SiteMark — Verified Code Review & Engineering Audit

**Audit Basis:** Line-by-line verification of the 20 external review claims against the actual repository (`main` @ `074c272`), SQL migrations (`0001`–`0003`), Supabase Edge Functions, Vite/PWA pipeline, and Capacitor 9 Android build.  
**Current Baseline:** `npm run test:agent` passes (`5/5`), `zh`/`en` i18n key parity holds (`362/362` keys).

---

## 1. Executive Scorecard (Fact-Check of All 20 Claims)

| # | Original Claim | Verdict | Real Severity | Fact-Check Notes |
|---|---|---|---|---|
| **5** | Deleted photos/audio resurrect; orphan blobs leak | **Confirmed** | **P0 Critical (All Users)** | Hits **100% of users offline & online**. `saveSnapshot` never deletes from `media` store; `loadSnapshot` re-attaches by `record_id`. |
| **13** | Empty `equipment_id` splits records into N duplicate groups | **Confirmed** | **P0 High (All Users)** | `equipmentId ? find(...) : null` creates a separate equipment section per entry whenever a job has no equipment ID. |
| **2** | `WEBHOOK_DISPATCH_SECRET` fails open when unset | **Confirmed** | **P0 Critical (Cloud)** | `if (expectedSecret && ...)` skips auth when unset. Public `VITE_SUPABASE_ANON_KEY` passes Supabase's gateway JWT check, exposing `service_role` paths. |
| **3** | Org-assigned jobs (`0003`) fail to sync entries/edits | **Confirmed (+Worse)** | **P0 Critical (Cloud)** | `records_read` wasn't widened, LWW RPC silently drops non-owner edits while client acks outbox, **plus** tech-created entries create split-brain ownership. |
| **4** | `supabaseAdapter` plain-upsert fallback defeats LWW | **Confirmed (Nuanced)** | **P1 High (Cloud)** | RLS still blocks cross-user overwrites, **but** same-user multi-device sync silently clobbers newer server rows if the RPC errors. |
| **11** | `accept_org_invite` ignores invited email | **Confirmed (+Worse)** | **P1 High (Cloud)** | Ignores `org_invites.email` **and** `ON CONFLICT DO UPDATE SET role = excluded.role` silently **demotes an existing admin** who clicks a technician link. |
| **7** | Sync pull & AI refinement state/persist races | **Confirmed** | **P1 High** | `saveSnapshot` runs inside a `setState` updater (double-invoked in `StrictMode`); `ai_status: 'error'` is never persisted, causing infinite paid LLM retries across reloads. |
| **8** | CJK PDF font wiped on SW update & not precached | **Partial (Web Only)** | **P1 High (Web PWA)** | **True on Web PWA** (`sw.js` purges `sitemark-*`, wiping `sitemark-fonts-v3`). **False on Android APK** (SW is disabled; font is bundled locally and verified offline). |
| **1** | Webhook SSRF guard bypass + redirect following + no DNS check | **Confirmed (Overstated)** | **P1 High (Cloud)** | `[::ffff:7f00:1]` bypasses guard and `fetch` follows `302` HTTPS→HTTP redirects. However, it is **blind SSRF** (`res.text()` is never read/stored) on Deno Deploy. |
| **6** | Confirmed PDF failure saves permanent `null` PDF; export bytes differ | **Partial** | **P1 Medium-High** | Catch branch silently syncs `pdf_blob: null` forever (real bug). On-demand export differing when user toggles watermark overlay is intentional by design. |
| **9** | `saveSnapshot` field-diff blind spots (`org_id`, `gps`, `time`, `equipment_id`) | **Confirmed** | **P2 Medium-High** | Subset field comparison silently skips both IndexedDB writes and outbox queueing if those fields are edited post-creation. |
| **12** | Markdown export crashes on null `time` & weak YAML escaping | **Confirmed** | **P2 Medium** | `a.time.localeCompare` throws if `time` is null/missing; frontmatter only escapes `"`, breaking on `\` or newlines. |
| **16** | Only 5 tests; no `npm test`, no IDB/sync/RLS tests, no CI | **Confirmed** | **P1 High Leverage** | Highest-leverage enabler. Must land **before** refactoring monolith components (#18). Also move `mcp` shared import into `supabase/functions/_shared/`. |
| **10** | Backup restore lacks deep validation & file size cap | **Partial (Trap!)** | **P2 Medium** | Deep validation & ID deduping are needed, **but** adding a small file-size cap would **break real backups** (photos/audio export as inline base64 `data:` URLs, legitimately 50–100+ MB). |
| **15** | Edge Function gaps (`signedUrl` crash, LLM text cap, CORS `*`) | **Partial** | **P2 Medium** | `data!.signedUrl` null-crash (`api/index.ts:84`) and missing per-entry text length cap in `ai-refine` are real. `Access-Control-Allow-Origin: *` with Bearer headers does **not** leak browser credentials. |
| **20** | Android `allowBackup="true"`, `versionCode 1`, ProGuard rules | **Partial** | **P2 Medium (Release)** | `allowBackup="false"` is a must for sensitive site photos/GPS. Capacitor 9 AARs **do** bundle `consumer-rules.pro` (verified in Gradle), though `assembleRelease` still needs smoke testing. |
| **19** | `tx()` race, `makeId()`, `dataUrlToBlob()`, EXIF orientation | **Partial (1 False)** | **P3 Low-Medium** | `crypto.randomUUID()`, `tx()` promise barrier, and audio byte cap are good. **EXIF rotation claim is false/outdated**: modern WebViews/browsers auto-orient `drawImage` (`from-image`); manual rotation double-rotates photos. |
| **17** | Stale docs & missing cloud/Android deployment runbooks | **Confirmed** | **P3 Medium** | `README.md`, `ARCHITECTURE-SYNC.md`, and `fontLoader.js` comment lag behind Phase 2/3 & Capacitor 9 Android setup. |
| **18** | Monolith components (`App.jsx`, `SettingsView`, `ExportReportView`) & unused repo methods | **Confirmed** | **P3 Low (After #16)** | Real maintainability debt, but refactoring 1,000-line views before adding test coverage (#16) invites regressions. |
| **14** | `window.SiteMarkAgent` unauthenticated browser bridge | **Misdiagnosed** | **P4 Low (Hygiene)** | **Wrong threat model:** XSS or extensions with host access already read/write `window.indexedDB` directly, and Same-Origin Policy blocks cross-origin pages. Gate behind a flag for namespace tidy-up only. |

---

## 2. Tier 1 — Critical Bugs & Security Boundaries (Fix First)

### 2.1 [Local Data Integrity — #5] Deleted Photos/Audio Resurrect & Orphan Blobs Leak Quota
- **Where:** `src/lib/db/repo.js:198-211, 244-275, 368-388`, `src/components/WorkLogEditorView.jsx:129-135`
- **Verified Behavior:**
  1. `handleRemovePhoto()` sets `image: null`, leaving old `rec.media` references intact (and even if `rec.media` were emptied, `saveSnapshot` has **zero `mediaStore.delete(...)` calls** anywhere in `repo.js`).
  2. `loadSnapshot()` re-hydrates `rec.image` and `rec.audio` by scanning `allMedia` matching `m.record_id` (`repo.js:198`), ignoring whether the record still references that media item — so deleted photos/voice notes reappear after reload.
  3. Hard-deleting a trashed record (`recordsStore.delete(prev.id)` at `repo.js:368`) orphans its `media` rows forever.
  4. Replacing a photo only checks `prev.blob?.size !== m.blob.size` (`repo.js:374`).
- **Fix:**
  - When `image` (or `audio`) is `null` on save, strip `{ kind: 'image' }` (or `'audio'`) from `rec.media`.
  - In `saveSnapshot`, delete any `existingMedia` row whose `record_id` no longer exists or whose `id` is no longer in its parent record's `media` array.
  - In `loadSnapshot`, only hydrate media IDs explicitly listed in `rec.media` (falling back to `record_id` lookup only during v1 migration).
  - Track a lightweight content hash or timestamp/generation on new `data:` URLs instead of `blob.size` alone.

### 2.2 [Local Extraction Bug — #13] Unspecified Equipment Fragments Into One Section Per Entry
- **Where:** `src/lib/extraction.js:146-159`
- **Verified Behavior:**
  ```js
  let eq = equipmentId
    ? out.equipment.find((x) => x.equipment_id === equipmentId)
    : null;
  ```
  When a technician creates a job without filling `equipment.id` (very common in quick field capture), `equipmentId` is `""`. Every entry creates a separate `{ equipment_id: "" }` group, producing duplicate `## Unspecified equipment` headings across the Summary UI, PDF report, Markdown export, and CSV takeoff.
- **Fix:** Match existing groups consistently: `let eq = out.equipment.find((x) => x.equipment_id === equipmentId);`. Add a regression test in `agent/agent.test.js`.

### 2.3 [Cloud Security — #2] `dispatch-webhook` and `archive-pdf` Fail Open When Secret Is Unset
- **Where:** `supabase/functions/dispatch-webhook/index.ts:189-191`, `supabase/functions/archive-pdf/index.ts:24-26`
- **Verified Behavior:** Both check `if (expectedSecret && req.headers.get('X-Webhook-Secret') !== expectedSecret)`. Because `VITE_SUPABASE_ANON_KEY` is a valid Supabase-signed JWT shipped to clients, an attacker can pass the Supabase gateway using the public `anon` key and invoke Modes 2–5 (`service_role` client) if an operator forgets to set `WEBHOOK_DISPATCH_SECRET`.
- **Fix:** Fail closed with constant-time comparison:
  ```ts
  if (!expectedSecret) return json({ error: 'Server misconfigured: WEBHOOK_DISPATCH_SECRET missing' }, 500);
  if (!timingSafeEqualStr(req.headers.get('X-Webhook-Secret') ?? '', expectedSecret)) {
    return new Response('Unauthorized', { status: 401 });
  }
  ```

### 2.4 [Cloud Sync Data Loss — #3] Broken Owner Boundary on Org-Assigned Jobs (`0003`)
- **Where:** `supabase/migrations/0003_connectivity_and_automation.sql:52-60`, `supabase/migrations/0001_init.sql:129,165,235-249`, `supabase/functions/api/index.ts:137,195`, `src/lib/sync/syncEngine.js:51-53`
- **Verified Three-Way Failure:**
  1. **Invisible seeded entries:** `0003` widened `jobs_read` for `assigned_to`, but `records_read` still requires `owner_id = auth.uid()` or `supervisor`/`admin` — assigned technicians pull the job with **0 entries**.
  2. **Silent edit drop:** `sync_upsert_jobs` / `sync_upsert_records` filter `WHERE owner_id = auth.uid()` and return `void`. Edits by an assigned technician to an API-created job/record match 0 rows, return HTTP 200, get `ackOutbox`'d locally, and are **permanently lost from the server**.
  3. **Split-brain ownership (missed by external review):** New entries added by the technician pass `records_insert` with `owner_id = tech_uid` while the parent job has `owner_id = admin_uid`.
- **Fix:** Write migration `0004_assigned_job_sync.sql`:
  - Helper `can_access_org_job(p_job_id text)` returning true when caller owns the job, is org `supervisor`/`admin`, or is an org member matching `jobs.assigned_to` (`assigned_to = auth.uid()` or `assigned_to is null`).
  - Widen `records_read`, `jobs_update`, `records_update`, `sync_upsert_jobs`, and `sync_upsert_records` to authorize via `can_access_org_job` without overwriting the original `owner_id`.

### 2.5 [Cloud Sync Integrity — #4] Remove Unconditional `.upsert()` Fallback in `supabaseAdapter`
- **Where:** `src/lib/sync/supabaseAdapter.js:37-41`
- **Verified Behavior:** Falling back to `sb.from(entity).upsert(cleaned, { onConflict: 'id' })` on any RPC error bypasses the server-side `excluded.updated_at > updated_at` LWW guard for same-owner rows and masks schema/RPC failures.
- **Fix:** Delete the fallback and throw `error` so `syncEngine` increments `attempts` and retries with exponential backoff.

### 2.6 [Cloud Access Control — #11] Bind `accept_org_invite` to Email & Prevent Admin Demotion
- **Where:** `supabase/migrations/0002_phase2_org_and_review.sql:48-75`
- **Verified Behavior:**
  1. `org_invites.email` is `NOT NULL`, yet `accept_org_invite` never checks it against `auth.jwt() ->> 'email'`.
  2. **Newly found bug (`0002:70`):** `ON CONFLICT (org_id, user_id) DO UPDATE SET role = excluded.role` overwrites an existing member's role — an org `admin` clicking a `technician` invite link demotes themselves to `technician`.
- **Fix:** Verify `lower(coalesce(auth.jwt() ->> 'email', '')) = lower(v_inv.email)` and prevent role downgrades (`ON CONFLICT (org_id, user_id) DO NOTHING` or greatest-privilege retention).

---

## 3. Tier 2 — High-Value Reliability & Security Hardening

### 3.1 [State & Paid API Loop — #7] Fix AI Refiner & Sync Pull Persistence Races
- **Where:** `src/App.jsx:392-401, 502-545`
- **Fixes:**
  1. Move `repoRef.current.saveSnapshot(...)` **out** of the `setState` updater function (read latest `stateRef.current`, compute `next`, call `persist(next)`).
  2. Persist `ai_status: 'error'` (or `'local'` after max attempts) to IndexedDB so reloading the app does not re-queue failed entries and loop paid LLM calls.
  3. In `syncEngine` `onStatus`, update `stateRef.current` alongside `setState` and skip clobbering if an edit is actively in flight.

### 3.2 [Web PWA Offline PDF — #8] Protect Font Cache From SW Purge
- **Where:** `public/sw.js:15`, `src/lib/pdf/fontLoader.js:15`
- **Calibration:** Android APK is unaffected (assets are local inside the APK and SW is disabled in `src/main.jsx`). On Web PWA, `sw.js` deletes every cache starting with `sitemark-` except `CACHE_NAME`, wiping `sitemark-fonts-v3` on every deploy.
- **Fix:** In `public/sw.js`, explicitly preserve `FONT_CACHE` (`key.startsWith('sitemark-shell-')` or `key !== 'sitemark-fonts-v3'`), and optionally ship a ~1.5 MB GB2312 + common symbols subset TTF so Web PWA can precache it on first install.

### 3.3 [Webhook SSRF Hardening — #1] Block Redirects, Mapped IPv6, and Private DNS Resolution
- **Where:** `src/lib/integrations/enterpriseAdapters.js:48-89`, `supabase/functions/dispatch-webhook/index.ts:102`
- **Calibration:** `deliverPayload` never reads or stores response bodies (`res.text()`), so this is blind SSRF rather than direct credential readout. Still worth closing completely:
  1. Pass `redirect: 'error'` to `fetch()` in `dispatch-webhook/index.ts:102`.
  2. Normalize and block IPv4-mapped IPv6 (`::ffff:...`), IPv6 loopback/unspecified/link-local/ULA (`::1`, `::`, `fe80::/10`, `fc00::/7`), carrier-grade NAT (`100.64.0.0/10`), multicast/broadcast (`224.0.0.0/4`, `255.255.255.255`), and port restrictions (`443` only unless explicitly allowed).
  3. In `dispatch-webhook` (Deno runtime), resolve hostname A/AAAA records via `Deno.resolveDns` and validate every resolved IP against the private-IP blocklist before calling `fetch`.

### 3.4 [Report Confirmation & Snapshot Diffs — #6, #9, #12]
- **#6 Confirmed PDF retry/warning (`src/App.jsx:845-873`):** Surface a visible toast/warning if `buildWorkLogPdf` fails during confirmation instead of silently swallowing `.catch(() => {})`, and allow regenerating/uploading missing `pdf_blob` before `uploadReport` commits a `pdf_path: null` row.
- **#9 Full-field change detection (`src/lib/db/repo.js:311-359`):** Include `org_id`, `external_id`, `assigned_to` on jobs and `job_id`, `time`, `gps`, `equipment_id` on records in `saveSnapshot`'s `changed` check so no field update is silently dropped.
- **#12 Safe Markdown sorting & YAML scalars (`src/lib/markdown.js:35-39, 123`):** Use `(a.time || '').localeCompare(b.time || '')` and serialize YAML string scalars with `JSON.stringify(String(val))` (valid YAML 1.2 double-quoted scalar that safely escapes `\`, `"`, `\n`, `\r`, and control characters).

---

## 4. Tier 3 — Calibrated Medium/Low Items (Avoid Traps)

- **#10 Backup Restore Validation (`src/lib/backup.js`, `src/components/SettingsView.jsx`):**
  - **Do:** Validate `trash` items, deduplicate `jobs`/`records`/`trash` by `id`, ensure `record.job_id` references an existing job (or quarantine orphan records cleanly), and normalize missing `record.time` to `""`.
  - **Do NOT add a small file-size limit:** Because `loadSnapshot` hydrates IndexedDB media blobs into base64 `data:` URLs for JSON export, a real field backup with 40–80 photos is legitimately **40–120 MB**. Cap only extreme sizes (e.g. `> 200 MB`) with a clear localized error message.
- **#15 Edge Functions (`supabase/functions/api/index.ts:83`, `ai-refine/index.ts`):**
  - Guard `const { data, error } = await admin.storage.from('reports').createSignedUrl(...)` and return `404` if `!data?.signedUrl` instead of crashing on `data!.signedUrl`.
  - Cap per-entry `text` length in `ai-refine` (e.g., `4,000` chars per entry) and skip inserting `ai_refine_usage` when upstream JSON parsing fails completely.
- **#20 Android Release Hardening (`android/app/src/main/AndroidManifest.xml`):**
  - Set `android:allowBackup="false"` so confidential customer site photos and GPS coordinates are not silently backed up to personal Google cloud storage.
  - Before Play Store distribution, configure release signing via environment variables / untracked `keystore.properties` and run `./gradlew assembleRelease` to verify R8 minification end-to-end.
- **#19 Utilities (`src/lib/format.js`, `src/lib/db/repo.js`):**
  - Upgrade `makeId()` to prefer `globalThis.crypto?.randomUUID?.()` with fallback.
  - Make `tx()` await `fn(t)` resolution alongside `t.oncomplete`.
  - Cap recorded voice memo blob size (e.g. `10 MB`) in `WorkLogEditorView.jsx`.
  - **Skip manual EXIF rotation in `compressImage()`** — modern Chromium WebView / Safari / Firefox already honor EXIF orientation automatically in `drawImage()`.
- **#14 `window.SiteMarkAgent` (`src/App.jsx:451`):**
  - Not an XSS/extension escalation vector (same-origin scripts already have raw `indexedDB` access). Optionally gate behind `import.meta.env.DEV || localStorage.getItem('sitemark-agent') === '1'` purely for production `window` cleanliness.

---

## 5. Recommended Execution Order

1. **Phase A — Safety Net & Tests (#16 + #13 + #12):**
   - Add `"test": "node --test agent/agent.test.js test/*.test.js"` in `package.json`.
   - Add automated tests for `zh`/`en` i18n parity (`362/362`), empty-`equipment_id` grouping (#13), null-time/YAML Markdown export (#12), SSRF IPv6/mapped-IPv4 vectors (#1), and `fake-indexeddb` tests for `repo.js` media deletion (#5) + `syncEngine.js`.
2. **Phase B — Local Offline Data Integrity (#5, #9, #7, #6, #10):**
   - Fix media deletion & orphan blob cleanup in `repo.js` (#5), full-field diffing (#9), React StrictMode/AI error persistence (#7), PDF confirmation failure visibility (#6), and deep backup validation (#10).
3. **Phase C — Cloud Security & Multi-User Sync (#2, #3, #4, #11, #1, #15):**
   - Fail-closed `WEBHOOK_DISPATCH_SECRET` (#2), migration `0004` for assigned-job RLS/LWW symmetry & invite email/role-downgrade protection (#3, #11), remove plain-upsert fallback (#4), harden SSRF + `redirect: 'error'` + DNS check (#1), fix `signedUrl` null-check & `ai-refine` input caps (#15), and move shared Edge imports into `supabase/functions/_shared/`.
4. **Phase D — Web PWA Font Cache, Android Release Flag & Runbooks (#8, #20, #17, #18):**
   - Exclude `sitemark-fonts-v3` from SW cache purge (#8), set `android:allowBackup="false"` (#20), update `README.md` / `ARCHITECTURE-SYNC.md` (#17), and only then extract hooks from `App.jsx` (#18) under green tests.
