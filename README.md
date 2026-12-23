# 现场维修日志 / AI Field Service Log

> 设备维修技师拍一张照片、说一句话，App 自动归集到当天工单，整理成可确认、可导出的 Work Log。
> Maintenance technicians take a photo and say one sentence; the app files it into today's work order and organises it into a confirmable, exportable Work Log.

**状态 / Status:** MVP 原型，pilot-demo 质量。适合受监督、非关键场景的试用；还不能作为安全关键工作的唯一记录。
MVP prototype at pilot-demo quality. Suitable for a supervised, non-critical pilot; not yet the sole record for safety-critical work.

## 核心原则 / Principles

- **AI 只整理，不编造** — 未知值保持未知，进入「待确认」，绝不猜测。
  AI only organises, never fabricates. Unknowns stay unknown and become needs-confirmation items.
- **每条输出可溯源** — 生成内容带 `source_ids`，可点回原始照片/语音/记录。
  Every generated item carries `source_ids` back to the original capture.
- **现场优先** — 大按钮（≥64px）、拍照/语音优先、戴手套单手可用、弱网离线可用。
  Field-first: big tap targets, camera/voice first, glove-friendly, offline-first.
- **原件保留** — 水印是导出/预览叠加层，不破坏原始照片。
  Originals preserved; watermark is an export/preview overlay.

## 快速开始 / Quick start

无需安装、无需构建。直接用现代浏览器打开 `index.html`：

```text
index.html  →  一键示例数据  →  生成  →  处理待确认  →  确认报告  →  导出/打印
```

No install, no build step. Open `index.html` in a modern browser and try the sample flow above.

## 功能 / Features

- **采集 Capture** — 拍照（维修前/维修后/故障/零件/读数标签）、语音录制与转写（Web Speech，见隐私说明）、手动笔记、GPS 开关
- **工单 Jobs** — 新建/切换工单，按客户/现场/设备归集，工单间数据隔离
- **整理 Organise** — 按设备分组的时间线，标签、缩略图、编辑/删除记录
- **生成 Generate** — 本地规则抽取（中英混合）：遗留问题 / 待办 / 安全事项、读数、零件（含型号与数量）、待确认项；否定句处理（如「没有漏油了，不用跟进」不误报）
- **确认 Review** — 黄色待确认项置顶，确认/编辑/删除直接改数据；来源芯片点击高亮原记录；未确认不能导出
- **导出 Export** — 打印/PDF 报告（含照片水印：时间 · GPS · 设备 · 客户）、报告 JSON、完整备份下载、系统分享
- **水印 Watermark** — 实时预览、位置/透明度、开关与隐藏 GPS
- **存储 Storage** — IndexedDB 持久化，保存失败有明确报错与重试，不静默丢数据

## 技术说明 / Technical notes

- 单文件离线 App：`index.html` 一个文件，无网络请求、无第三方包、无构建步骤。
  Single-file offline app. No network requests, no packages, no build step.
- 照片压缩至最大 1600px、JPEG 0.8 后存入 IndexedDB；这不保留全分辨率原图。
  Photos are resized (max 1600px, JPEG 0.8) before storage; full-resolution originals are not preserved.
- 抽取是本地确定性规则，**不是 LLM**；语音转写依赖浏览器 Web Speech。
  Extraction is deterministic local rules, **not an LLM**; transcription uses the browser's Web Speech API.

## 隐私 / Privacy

- 数据只存在本机浏览器 IndexedDB；清除浏览器数据、换设备或丢手机都可能导致记录丢失，请定期用「完整备份」导出。
  Data lives only in this browser's IndexedDB. Export a full backup regularly.
- 浏览器语音识别可能把音频发送到浏览器厂商的在线服务；介意时请用手动笔记或只录音。
  Browser speech recognition may send audio to a vendor online service; use manual notes or recording-only if that is unacceptable.
- 导出时可隐藏 GPS；分享去向由系统分享面板决定。
  GPS can be hidden on export; share destination is chosen by the user in the system share sheet.

## 已知限制 / Known limitations

试点前待修（Tier 1，详见 `docs/CODEX-REVIEW-TIERS.md`）：

- GPS 无时间戳、换工单不清空，旧坐标可能写进水印
- 备份可导出但尚无恢复/导入入口
- 修改工单信息会回写历史记录元数据
- 确认不是不可变快照，重新生成会覆盖已确认报告
- 空记录可以保存
- 全状态单对象存储（含照片），多标签页可能互相覆盖

尚未实现（Phase 2）：真实 ASR + LLM 抽取、服务器同步、QR/铭牌 OCR、客户签名、Service Report 模板、主管视图。未在真实手机上测试（手套、噪声、真实 GPS）。

Not yet implemented (Phase 2): real ASR + LLM extraction, sync, QR/nameplate OCR, customer signature, Service Report template, supervisor view. Not yet tested on a real phone.

## 项目文档 / Project docs

| 文档 | 内容 |
| --- | --- |
| `docs/PROJECT.md` | 项目管理手册 / manager playbook |
| `docs/PROJECT-LOG.md` | 迭代日志与 token 消耗 / iteration log |
| `docs/REPORT-1500.md` | 首轮交付报告 / first delivery report |
| `docs/POLISH-REPORT.md` | 打磨轮报告 / polish round report |
| `docs/EXTERNAL-REVIEW-DUCKAI.md` | 外部 AI 审查（Duck.ai） |
| `docs/EXTERNAL-REVIEW-ANALYSIS.md` | 外部审查分析（含 Arena 幻觉条目拒绝记录） |
| `docs/EXTERNAL-FIX-REPORT.md` | 外部审查 P0/P1 修复报告 |
| `docs/CODEX-REVIEW-TIERS.md` | Tier 1/2/3 分级审查与真跑验证 |
| `tasks/` | 每轮 builder 任务原文 / builder task files |
| `AGENTS.md` | 项目规则（builder 必读）/ project rules |

## 验证 / Verification

每轮修改都由项目管理者在 headless Chrome（手机尺寸 390×844）真跑验证：实际点击、输入中英混合数据、上传照片、模拟 GPS、生成 PDF、截图检查。当前回归 19/19 通过，零 console 错误；存储失败路径用强制故障注入验证（表单不清空、导出被拦截、迁移旧副本保留）。

Each iteration is verified by really running the app in headless Chrome at phone size — actual clicks, bilingual data entry, photo upload, GPS emulation, PDF export, screenshots. Current regression: 19/19, zero console errors; storage-failure paths verified by fault injection.
