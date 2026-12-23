# PROJECT LOG — AI Field Service Log

Manager: Kai / coordinator subagent. Builder: Codex gpt-6.1-sol via Jarvis, isolated folder only.
Verification rule: real headless-Chrome run, clicks, data entry, screenshots. No bluff.

## History before 11:07 SGT 20 Dec 2026
- Test gpt-6.1-sol: 6,354 tokens, OK. gpt-6.3-astra paused by site.
- Iteration 1: 18,375 tokens. Single-file prototype.
- Iteration 2: 60,585 tokens. Extraction types, confirmation workflow.
- Reviews: Codex self-review 12,453 tokens + isolated agent review. Agreed P0 list.
- Iteration 3: 69,813 tokens. P0 fixes. Real-run 12/12, PDF 145KB, IndexedDB persists, no console errors. Defects: multi-part extraction fail, key-item raw labels/duplication, job metadata lost on new record, native file widget, ISO timestamps, button layout, raw source ids, timeline sparse, empty needs-confirmation heading, internal sample id in header.
- Iteration 4: started 11:03 SGT, fixing 9 real-run defects.
- Token total before iter4: ~167.6k.

## 11:07 SGT coordinator takeover
- Extended real-run.js: multi-part coupling check, raw-key check, negation count, header blank/sample check, metadata preservation, timeline ISO check, photo upload + thumbnail check.

## Iteration 4 (193,606 tokens)
- Codex claims 9/9 fixed, harness 25/25 + UI 16/16. Manager real-run: 19/19 PASS (extended script), PDF 205KB clean 1 page, screenshots reviewed. Multi-part now extracts bearing+coupling qty1 each with shared-total note. Key items grouped bilingual. Header metadata preserved.
- Remaining: watermark screen no preview; source tap no visible highlight; timeline no delete/edit; no new-job creation.
- Note: Jarvis rejects image input ("今天暂时不能发图片") so -i screenshot evidence not usable today; text evidence only.
- Added AGENTS.md durable rules; removed Codex verification/ folder from work dir.

## Iteration 5 attempt (37,360 tokens, no changes) then split
- 5a watermark preview: 52,124 tokens. Real-run 19/19, screenshot shows live preview with stamp 定位未开启·PUMP-01. Stamp text small.
- Probe P1: source tap no highlight, timeline buttons none, start capture continues current job.
- 5b jobs/timeline/highlight: 52,651 tokens. Probe verified: source-highlight orange outline+bg, timeline 编辑/删除 buttons, 新建工单 scopes report (no cross-job contamination). Full real-run regression 19/19, no console errors.
- Token total approx: 167.6k + 193.6k + 37.4k + 52.1k + 52.7k = ~503k. Codex runs are token-expensive due to huge minified lines; scoped tasks + grep-only instructions help but still ~50k/run.

## Iteration 5c/5d print + stamp
- 5c first attempt 51,326 tokens partial; 5c2 133,074 tokens claimed pass but manager PDF check: photo tiny page2, stamp only 现场照片. Claim vs reality gap documented.
- 5d stamp fix 34,597 tokens. Verified: PDF text stamp "03:23 · 1.35210, 103.81980 · PUMP-01 · 华东制造 / Line 2", GPS coords in timeline, photos in report=1, full real-run 19/19.
- Probe3: JSON download work-log.json valid structured output with source_ids; share fallback dialog works; voice button clickable with fake media (real ASR unverified in headless).
- Final real-run 19/19, no console errors. Pilot-demo quality reached 11:24 SGT; stopping iterations to avoid token burn. Total approx 722k tokens.

## Polish phase (Shiyuan chose "Keep polishing" 11:43 SGT)
- Baseline real-run 19/19. Probe-polish.js added: 8 bilingual sentences, button sizes, voice state, print-with-photo.
- Probe findings: tag chips 33px, nav 48px (glove-small); voice recording indicator present but button label unchanged; extraction misses 流量120 L/min, torque 45 Nm, 下周一复检 follow-up+date, 明天 due date not shown; 待客户确认停机时间 misfiled as open issue "停机时间" High; 漏气严重/紧急 severity Low + duplicated safety; 漏油 duplicated open+safety; 安全隐患 severity Low. Print: 3 pages, photo alone p3, stamp illegible.
- Polish1 print (44,093 tokens): verified photo now p2 capped ~70mm, caption legible 11pt black bar, white print bg. Remaining: confirmed footer orphans alone on p3.
- Polish2 extraction+print footer (38,552 tokens): verified all 7 cases fixed — 流量120 L/min, torque 45 Nm, 明天/下周一 due shown, 待客户确认停机时间 follow-up full phrase, 漏气 High safety-only, 漏油 safety-only dedupe, 安全隐患 Medium; PDF 2 pages. Regression spotted: 待订密封件 follow-up lost.
- Polish3 capture/voice UX + 待订 fix (81,865 tokens): verified tag chips 52px, nav 56px, voice button red 停止/Stop + recording timer screenshot, 待订密封件 restored (follow-ups 4). Long-report PDF back to 3 pages: photo+caption+footer kept together on p3, p2 half-blank. Sample-only PDF 1 page.
- Final regression real-run 19/19, zero console errors. Stopping: diminishing returns, token cost rising.
- Polish token total: 44,093 + 38,552 + 81,865 = 164,510. Project cumulative approx 722k + 164.5k = ~887k.

## External-review fixes (authorised 13:03 SGT 20 Dec 2026)
- Arena Review 2 hallucinated source; rejected. Duck.ai review used. See EXTERNAL-REVIEW-ANALYSIS.md.
- ExtFix1 P0 (51,270 tokens): save() explicit result, form clears only after durable write, confirm/export/print/share blocked while pending, migration keeps localStorage on failure, Web Speech disclosure. Manager forced-IDB-failure probe: form kept, export blocked, old copy survives. Regression 19/19.
- ExtFix2 combined P1 attempt (31,740 tokens): Codex no-op, no changes. Split.
- ExtFix2a (30,180 tokens): watermark preview respects enabled, blank equipment -> 未分配/Unassigned separate groups, 未检测到/Not detected wording, init warning (initially hidden-view defect).
- ExtFix2b (56,252 tokens): partial — export labels + backup button + tech name field; manager probe found backup no download, confirm footer missing name, stale-after-edit export block OK.
- ExtFix2c (71,465 tokens): persistent cross-view storage banner, working full-backup download (jobs/records/log/settings verified parsed), confirm footer who+when, media limits (15MB reject verified with 16MB file, note kept; audio 300000ms auto-stop in code).
- Final verification: probe-extfix 6/6, probe-p1b 4/4, real-run regression 19/19, zero console errors. 没问题 negation passes.
- Phase token total: 240,907. Cumulative approx 887k + 241k = ~1.128M.

## 2026-12-23 Codex 模型测试 + Tier 审查
- 用户要求试「GPT 6.2 兽」跑 Codex agent 做 code review + Tier 1/2/3 建议。Jarvis 指南无 6.2 模型。
- 实测 gpt-6.2-sol 与 gpt-6.3-astra：均 503 贾维斯维护中（下个月初恢复），未报告 token。Codex 本轮无法运行。
- Kai 直接核源码完成分级审查：CODEX-REVIEW-TIERS.md；恢复后重跑任务已备：task-review-tiers.txt。

## 2026-12-23 03:38 SGT gpt-6.1-sol 实测
- Shiyuan 要求用 gpt-6.1-sol 跑 Code Review + Tier 1/2/3。run_test.py 实测一次：503 Service Unavailable，贾维斯维护中（与此前 gpt-6.2-sol / gpt-6.3-astra 相同，全站停机）。按指示停止，未重试，未跑审查任务，未报告 token 消耗。task-review-tiers.txt 已备好，恢复后可原样重跑。

## 2026-12-23 上午 Tier 1 实跑验证
- Kai 用 headless Chrome 真跑补验 Tier 1 行为结论（probe-tier1-verify.js）：5/5 证实（GPS 串现场、备份无恢复、syncMeta 回写、确认非快照、空记录可保存），零 console 错误。补记已写入 CODEX-REVIEW-TIERS.md。修复由谁执行（等 Jarvis/Codex 或连 Claude Code）仍待 Shiyuan 决定，未催。
