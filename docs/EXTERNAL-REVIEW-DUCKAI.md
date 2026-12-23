# External AI review — Duck.ai (GPT-6 Luna), 20 Dec 2026

Arena.ai required login in all modes; index.html rejected as upload type.
Duck.ai accepted screenshots, then source+README as PDFs (Chinese strings placeholdered).
Framed explicitly as MVP. Full text in main chat handoff 12:19 SGT.

Verdict: supervised non-critical usability pilot OK; not sole record for safety-critical work.

P0:
- save() swallows IndexedDB failures; callers clear form / confirm / export as if saved. Fix: save returns/rejects, gate clear/confirm/export on durable write, persistent unsaved warning.
- localStorage migration deletes old copy after await save() even if IDB write failed.
- Web Speech API may send audio to vendor service; "no network requests" claim unsafe.
- Confirm only blocks needs_confirmation; doesn't require reviewing safety/readings/parts.
- Regex extraction false neg/pos; distinguish not-detected vs confirmed-none.

P1:
- JSON export is report only, not full backup (no photos/audio/tags/GPS).
- Blank equipment_id collapses records into one group.
- syncMeta retroactively rewrites metadata on existing records.
- Watermark preview ignores enabled setting.
- No pre-decode image size limit; audio no duration/size cap.
- esc() used in inline onclick JS strings; persisted settings interpolated unescaped.

P2: IDB abort/blocked/versionchange, multi-tab overwrite, destructive clear/sample warnings, pilot metrics.
