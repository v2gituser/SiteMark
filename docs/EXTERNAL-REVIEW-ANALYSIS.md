# External review analysis — Arena vs Duck.ai, 20 Dec 2026

Arena Agent mode (Max Router, model not revealed), chat https://arena.ai/agent/01a291d3-5a54-77aa-85c2-a6f23f7cf948
Uploads: screenshots + README + index-source.txt (identical md5 to index.html, verified by Kai).

## Arena Review 2 is largely INVALID — hallucinated source
Claims no persistence, analyzeText() canned PUMP-01 result, voice inserts fixed sentence,
reportConfirmed boolean, unescaped innerHTML, no compression. Verified against actual source:
IndexedDB present (persist/init/save), generateWorkLog real extraction, esc() used,
compress() present, no analyzeText/reportConfirmed symbols exist. Do NOT feed these to Codex.
Likely Arena agent truncated/misread the 40KB minified file.

## Arena valid generic points (keep)
- Shadow pilot only, paper fallback, pilot success/kill criteria, data-loss plan.
- EXIF GPS in photos: strip/check metadata on export.
- Confirm should be snapshot with who/when; edits create new version (Duck.ai similar).
- Thumb-reach, sunlight contrast, undo delete, draft autosave.
- Storage eviction/quota health indicator, export/backup (aligns Duck.ai P0/P1).
- Negation substring risk （没问题 contains 问题） — test case worth adding.

## Duck.ai review stands as accurate (see EXTERNAL-REVIEW-DUCKAI.md)
P0 save() swallows failures; migration deletes old copy; Web Speech network disclosure;
confirm scope; extraction not-detected vs confirmed-none.
P1 JSON not full backup; blank equipment grouping; syncMeta rewrite; watermark preview
ignores enabled; media size limits; esc() in inline handlers.

## Feed to Codex (authorised by Shiyuan 13:03 SGT)
Combined verified P0+P1 list above, scoped iterations, real-run verification incl.
forced storage failure. Reject Arena hallucinated items explicitly in task context.
