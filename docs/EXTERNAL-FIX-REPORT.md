# External-review fixes — report, 20 Dec 2026

Authorised by Shiyuan 13:03 SGT. Sources: Duck.ai (GPT-6 Luna) accurate review;
Arena Review 2 hallucinated the source and was rejected (see EXTERNAL-REVIEW-ANALYSIS.md).
Builder: Codex gpt-6.1-sol, isolated folder. Verification: real headless Chrome,
forced IndexedDB failure, clicks, typed entry, downloads parsed, screenshots inspected.

## Fixed and verified
P0 data-loss (51,270 tokens):
- save() returns explicit success/failure; capture form clears only after durable write.
  Forced-failure probe: note/photo kept, 保存失败 banner + Retry shown.
- Confirm/export/print/share blocked while pending/storage unavailable.
- localStorage migration deletes old copy only after confirmed IDB success
  (seeded old copy survived forced failure).
- Web Speech vendor-service disclosure in UI/README; offline claim qualified.

P1 (189,637 tokens across 4 runs incl. one 31,740 no-op):
- Watermark preview respects enabled setting.
- Blank equipment_id -> 未分配/Unassigned separate groups, not collapsed.
- 报告 JSON relabelled; 完整备份/Full backup downloads full state
  (field-service-backup.json parsed: jobs, records, log, settings).
- Media limits: >15MB image rejected bilingual, note kept (verified 16MB file);
  audio 5-min auto-stop (300000ms in code; not waited out in test).
- Confirm snapshot: technician name + time in footer; post-confirm edit blocks export (stale).
- Empty key items: 未检测到/Not detected instead of 无/None.
- Storage warning banner persistent across views from load.

Extraction: 没问题，运行正常 -> no open issue. Negation/multi-part/missing-unit regressions pass.

## Verification totals
- probe-extfix.js (forced failure): 6/6
- probe-p1b.js (wording/confirm/backup/stale): 4/4
- real-run.js regression: 19/19, zero console errors
- Screenshots: shots/extfix-storage-fail.png, extfix-form-kept.png,
  extfix-confirmed.png, extfix-stale.png, extfix-oversize.png, extfix-negation.png

## Tokens
Phase total 240,907 (51,270 + 31,740 no-op + 30,180 + 56,252 + 71,465).
Project cumulative approx 1.128M.

## Remaining
- No real ASR/LLM (rule-based extraction), no sync/QR-OCR/signature/Service Report.
- syncMeta retroactive metadata rewrite (Duck.ai P1) not addressed — design decision.
- esc() in inline onclick handlers (Duck.ai P1 security) not addressed.
- EXIF GPS strip on export (Arena valid point) not implemented; canvas re-encode likely
  strips EXIF but unverified with a real EXIF photo.
- Not tested on real phone/gloves/GPS/speech.
- Pilot boundary still: supervised, non-critical, paper/existing process as record of truth.
