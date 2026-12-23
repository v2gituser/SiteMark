# 现场维修日志 / AI Field Service Log — project rules

Single-file offline MVP: index.html + README.md only. No network, no packages, no build step. Work only in this folder.

Principles:
- AI only organises, never fabricates. Unknown values stay unknown/null and become needs_confirmation. Every generated item carries source_ids.
- Bilingual Chinese/English UI. Never show raw keys (open_issues, follow_ups, med) or internal ids to technicians.
- Field use: big tap targets (>=64px primary), camera/voice first, metadata never blocks capture.
- Offline-first: IndexedDB persistence, visible save errors, never silently lose records.
- Originals preserved; watermark is overlay on export/preview only.

Verification bar (manager re-tests in real headless Chrome with clicks, data entry, screenshots):
- node --check extracted JS; extraction harness in /tmp only (do not leave verification/ files in this folder).
- Sample flow must work: 示例数据 -> 生成 -> 处理待确认 -> 确认报告 -> 导出/打印.
- Known tricky sentence must extract correctly: 电压 380 (missing unit flagged), 换了 bearing 6205 和 coupling 两个 (both parts), 没有漏油了不用跟进 (no false open issue/follow-up).

Efficiency: read only the sections you need, make surgical edits, keep final message short with pass/fail per item. Do not rewrite the whole file unless necessary.
