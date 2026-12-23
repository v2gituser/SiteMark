# 现场维修日志 AI Field Service Log — 15:00 Report (20 Dec 2026)

Manager: Kai/coordinator. Builder: Codex gpt-6.1-sol via Jarvis, isolated folder only.
Verification: real headless Chrome, phone viewport 390x844, actual clicks, typed data entry, photo upload, GPS emulation, PDF generation, screenshots inspected. No claim below rests on Codex's word alone.

## What was built
Single-file offline MVP at `~/workspace/codex-jarvis/work/index.html` (38 KB) + README + AGENTS.md.
Open index.html in a browser, tap 一键示例数据， then 生成 -> 确认报告 -> 导出/打印.

Working, verified by real run (19/19 checks, zero console errors):
- Capture: big photo/voice buttons, tag chips （维修前/维修后/故障/零件/读数）, transcript/manual note, Save & next, photo preview, GPS toggle.
- Jobs: start capture, 新建工单， job list with date/customer/site/equipment/record count, job-scoped timeline+report (no cross-job contamination, probe-verified).
- Organise: timeline grouped by equipment, HH:mm times, tag chips, thumbnails, edit/delete records (probe-verified, persists).
- Generate: deterministic local extraction, structured JSON with source_ids; key items grouped bilingual （遗留问题/待办/安全事项 with counts); readings （压力 4.2 bar), parts (bearing 6205 x2; multi-part bearing+coupling), negation handled （没有漏油 -> no false issue), missing unit flagged （电压 380 yellow).
- Review: yellow needs-confirmation at top with confirm/edit/delete that mutate data; source chips 来源 HH:mm tap -> timeline highlight (orange, probe-verified); export gated until confirmed.
- Export: print/PDF report with header, key items, readings/parts, photo with watermark stamp (time · GPS coords · equipment · customer/site, PDF-text verified), confirmed footer; JSON download verified; share fallback verified.
- Watermark: live preview on latest photo, position/opacity, on/off + hide-GPS toggles persist.
- Storage: IndexedDB, persists after reload (verified), photo compression, save-error retry UI.

## Iteration history & token spend (approx 722k total)
- Test 6.4k; Iter1 18.4k; Iter2 60.6k; Reviews 12.5k (Codex) + isolated agent; Iter3 P0 69.8k; Iter4 screenshot defects 193.6k; Iter5 attempt 37.4k (no change); 5a watermark 52.1k; 5b jobs/timeline/highlight 52.7k; 5c print 51.3k+133.1k; 5d stamp 34.6k.
- Lesson: Codex runs are token-expensive because index.html has huge minified lines; scoped tasks + AGENTS.md + grep-only instructions reduced but did not eliminate burn (~35-55k/run). Jarvis rejected image input today, so screenshot evidence was text-described.

## Evidence
Screenshots in ~/workspace/review-tools/shots/: final-01-today.png, final-02-capture.png, final-03-worklog.png, final-04-needs-confirmation.png, final-05-watermark.png, final-06-timeline.png, 06-report.pdf, 33-report-photo.pdf, results.json (19/19).
Scripts: real-run.js, probe-p1.js, probe2.js, probe3.js. Log: ~/workspace/codex-jarvis/PROJECT-LOG.md.

## Honest remaining defects / stubs
- No real ASR/LLM: extraction is rule-based local; voice = Web Speech/MediaRecorder + manual transcript (real speech unverified in headless). This is the biggest gap vs spec.
- No server sync, QR/nameplate OCR, customer signature, Service Report template, supervisor view (Phase 2 by design).
- Print photo still flows to page 2 with footer; acceptable but not polished. Watermark stamp text small.
- Photo compression means originals are not truly preserved at full resolution (README states this).
- Safety extraction still keyword-based: 漏油 appears as both open issue and safety item.
- Times in test screenshots show UTC (headless env); on a phone they show local time.
- Not tested on a real phone, real gloves, real noise, or real GPS.

## Recommended next steps
1. Try it on your phone: sample flow, then one real photo + spoken sentence.
2. Decide ASR route (Web Speech stopgap vs cloud ASR with industry vocabulary) — determines pilot viability.
3. Technician interview validation: existing work-order system? mandated report format? burn-in watermark required? language mix? who pays?
4. If pilot proceeds: rebuild on Flutter/RN + SQLite + sync + ASR + LLM JSON pipeline; keep this prototype as clickable spec and extraction test cases.
