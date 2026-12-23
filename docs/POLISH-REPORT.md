# 现场维修日志 AI Field Service Log — Polish Report (20 Dec 2026, ~11:43–11:52 SGT)

Shiyuan chose "Keep polishing the prototype". Manager: Kai/coordinator. Builder: Codex gpt-6.1-sol via Jarvis, isolated folder only. Every claim verified by really running the app in headless Chrome (390×844, clicks, typed entry, photo upload, PDF, screenshots inspected). Probe script: `~/workspace/review-tools/probe-polish.js`.

## What was polished (3 scoped Codex iterations, 164,510 tokens)

### 1. Print/PDF (44,093 tokens)
- Before: photo alone on page 3, watermark stamp a tiny illegible strip, pale-blue page background.
- After (verified in A4 PDF pages): photo capped ~58–70mm, stamp as legible 11pt high-contrast caption bar (time · GPS/GPS-off · equipment · customer/site), white print background, rows don't split across pages.
- Sample report PDF: 1 page. Long 11-record report: 3 pages, photo+caption+confirmed footer kept together on page 3 (page 2 half-blank — remaining cosmetic issue, see below).

### 2. Extraction (38,552 tokens)
Manager probe entered 8 bilingual sentences; failures fed to Codex; all verified fixed:
- 流量 120 L/min and torque 45 Nm readings now extracted (were missing).
- Follow-ups capture stated due text: 明天跟进复查 · 明天； 下周一复检 · 下周一 (never invented dates).
- 待客户确认停机时间 is now a follow-up with full phrase (was misfiled open issue "停机时间" High).
- 漏气严重，需要紧急处理 → Safety, High (was Low, duplicated). 漏油 deduped: safety section only (was open + safety). 安全隐患：地面有油污 → Medium (was Low).
- No regressions: 温度 85°C, 振动 2.3 mm/s, 电流 12.5 A, seal kit SK-204 ×3, O-ring ×2 + gasket ×1, negation 没有异响了/不需要更换 creates nothing, 电压 380 missing-unit flag, bearing+coupling multi-part.

### 3. Capture/voice UX (81,865 tokens)
- Tag chips 33px → 52px tall, full-chip tappable, clear selected state. Bottom nav 48px → 56px with active-tab indication. Primary buttons remain 74px.
- Voice: while recording the button turns red "停止 / Stop" with 录音中 / Recording Ns timer (screenshot-verified); transcript goes to the editable note field; manual-input fallback message if Web Speech unavailable. **Real speech recognition still unverified** — headless fake media only; needs a real phone test.
- Empty-state guidance for timeline/report; extraction regression 待订密封件 follow-up (lost in iteration 2) restored and verified.

## Verification evidence
- Final regression: `real-run.js` **19/19 checks pass, zero console errors**, IndexedDB persistence, PDF generated.
- Screenshots: `~/workspace/review-tools/shots/polish-final-capture.png`, `polish-voice-state.png` (red Stop state), `polish-final-worklog.png`, `polish-generated.png`, `polish-pdf-1/2/3.png`, `polish-final-report.pdf`.
- App: `~/workspace/codex-jarvis/work/index.html` (39 KB, single file, offline). Log: `PROJECT-LOG.md`.

## Token spend
Polish phase 164,510 (44,093 + 38,552 + 81,865). Project cumulative ≈ 887k. Stopped here: diminishing returns and rising per-run cost.

## Honest remaining stubs / defects
- No real ASR/LLM: rule-based extraction; voice = Web Speech/MediaRecorder + editable transcript, real speech untested.
- Long-report print: photo block can push to a new page leaving previous page half-blank.
- No server sync, QR/nameplate OCR, customer signature, Service Report template, supervisor view (Phase 2 by design).
- Photo compression means originals not preserved at full resolution.
- Not tested on a real phone, gloves, noise, or real GPS.

## Recommended next steps
1. Try on a real phone: sample flow, one real photo + spoken sentence (validates voice/ASR viability).
2. Decide ASR route (Web Speech stopgap vs cloud ASR with industry vocabulary).
3. Technician interview validation before Phase 2 spend.
