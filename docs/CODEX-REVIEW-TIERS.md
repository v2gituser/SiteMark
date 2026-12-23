# Code Review + Tier 1/2/3 升级建议 — AI Field Service Log MVP
日期：2026-12-23（SGT）

## 模型测试结果（如实）
- 用户说的「GPT 6.2 兽」名称不明确；Jarvis 指南只列 gpt-6.1-sol / gpt-6.3-astra / gpt-6-astra，无 6.2。
- 实测 `gpt-6.2-sol`：503，贾维斯维护中（提示下个月初重新上线，余额保留）。
- 实测 `gpt-6.3-astra`：同样 503 全站维护。未再试第三个，避免无谓消耗。
- 结论：Codex 本轮无法运行（与模型名无关，服务停机）。以下审查由 Kai 直接核源码完成（grep/逐函数读，行号为 index.html 当前版 42,094 bytes），不是 Codex 模型输出，不冒充。恢复后可用 `task-review-tiers.txt` 原样重跑 Codex 复核。
- Token：两次测试均 503，未报告 token 消耗。

## 已知且不重复计入新发现
无真实 ASR/LLM（规则抽取）、无同步/QR-OCR/签名/Service Report；P0 保存失败吞错、迁移删旧副本已修复并强制失败验证；水印预览、空设备分组、备份下载、15MB 限制、确认页脚、未检测到措辞已修复。

## Tier 1 — 试点前必须修
1. **GPS 可能过期/串现场**（requestGPS L52, addRecord L51）：gps 是全局变量，无时间戳、无精度门槛、从不清空；开一次定位后数小时/换工单仍写入旧坐标，水印随之错误。修：每次采集重新定位或记录 gps_time+accuracy，超 2 分钟/精度差标记待确认。工作量 S。不修风险：报告位置造假（非故意），信任崩塌。
2. **备份能导出不能恢复**（downloadBackup L92，无 import）：完整备份 JSON 没有恢复入口，换手机/清浏览器后备份等于废纸。修：导入恢复+校验+覆盖确认。S-M。风险：试点数据丢失无退路。
3. **syncMeta 回写历史记录**（L46）：改工单客户/现场/设备会改写该工单全部旧记录的元数据，破坏采集时溯源。修：记录保留采集时快照，工单字段与记录字段分离，或记录变更历史。M。风险：审计/争议时原始上下文不可信。
4. **确认不是快照**（confirmReview L86, generate L71）：确认只是 confirmed_at/by 字段；重新 generate 直接覆盖已确认 log，无版本/哈希/旧版保留。修：确认生成不可变快照，修改产生新版本并标注。M。风险：已导出报告与系统内不一致。
5. **空记录可保存**（addRecord L51）：无文字/照片/录音也能存，生成空条目污染报告。修：至少一项内容才可保存。S。
6. **单对象全量存储**（persist L37, openDB L36）：整个 S（含照片 dataURL）一个对象全量写入；无 tx.onabort/onblocked/versionchange 处理；多标签页互相覆盖；记录多了每次保存都重写全部照片。修：分 store（jobs/records/media Blob）、补 abort/blocked、单标签锁或合并策略。M-L。风险：配额/性能/并发丢数据。

## Tier 2 — 试点打磨
1. **esc() 用在 inline onclick JS 字符串**（sourceChip L73 等）：HTML 转义≠JS 字符串转义；内部 ID 目前安全，但持久化状态被篡改/迁移旧数据时是注入边界。修：addEventListener+dataset。M。
2. **水印设置未校验插值**（renderWatermark L95）：settings.position/opacity 直接进 class/style，存量状态不可信。修：枚举+数值范围校验。S。
3. **语音转写覆盖笔记**（voice L53）：onresult 全量覆盖 textarea，用户手改内容会被冲掉；语言固定 zh-CN，中英混说无置信度提示；5 分钟 timeout 未清理。修：追加模式/保留手改、语言切换、低置信标记。M。
4. **抽取覆盖窄**（generateWorkLog L66-70, extractParts L63）：安全只认漏电/漏油/漏气/防护类词；「异响/过热/冒烟/松动」不进关键事项；零件只认换了/replace 类动作词。修：扩词表+真实技师语料回归集（每加一词配否定用例）。M，持续。
5. **照片原图不保留**（compress L49）：canvas 重编码 1600px JPEG，EXIF 实际被剥离（好），但原图分辨率丢失且无提示；方向依赖浏览器 decode。修：明示「压缩副本」或保留原图选项+方向测试。S-M。
6. **删除/清空无撤销**（deleteRecord L57, clearData L97, sample L96）：confirm 后不可恢复，sample 替换全部数据。修：软删除/撤销窗口，清空前强制导出提示。S。
7. **index-source.txt 已过期**（39,877 vs index.html 42,094 bytes）：外部审查若用旧副本会误判（Arena 教训）。修：删除副本或生成时同步。S。

## Tier 3 — Phase 2 / 以后
1. 真实 ASR（中英混说+行业词表+置信度）与 LLM 结构化抽取，保留 source_ids 与「只整理不编造」护栏+评测集。L。试点成败关键。
2. 同步与多用户：冲突解决、身份权限、主管视图；签名与 Service Report 模板；QR/铭牌 OCR。L。
3. PWA 化：service worker 离线保证、安装到主屏、存储持久化申请（navigator.storage.persist）+配额健康指示。M。
4. 设备历史/模板库/CMMS-ERP 对接、防篡改哈希+时间戳、试点指标看板（保存失败率、修正率、生成到提交时长）。L。
5. 代码结构：单文件 101 行巨行已到维护上限；拆模块+抽取/存储自动化测试进 CI，再谈多人协作。M。

## 验证说明
以上每条均对当前源码逐行核对（函数名+行号）。行为类结论（GPS 复用、空记录、备份无恢复、确认可覆盖）由代码路径直接确立；未做新的浏览器实跑（本轮重点是模型测试+审查，且既有 19/19 回归在案）。Arena 式幻觉条目（无持久化/假 AI）已在 EXTERNAL-REVIEW-ANALYSIS.md 明确拒绝，不在此重复。

## 实跑验证补记 — 2026-12-23 上午（Kai，headless Chrome 真跑）
按「review 必须真跑 App」标准补验 Tier 1 行为类结论（探针 `~/workspace/review-tools/probe-tier1-verify.js`，真实点击/输入/定位模拟，截图 `~/workspace/review-tools/shots/tier1-verify-2026-12-23.png`，零 console 错误）。**5/5 全部证实**：
1. **GPS 串现场证实**：新加坡定位（1.3521, 103.8198）后新建工单、设备位置已变为吉隆坡，未重新定位保存的记录仍写入新加坡坐标；gps 字段只有 lat/lng/accuracy，无时间戳。
2. **备份无恢复证实**：有备份下载按钮，无任何导入/恢复按钮；全 App 唯一文件输入是照片。
3. **syncMeta 回写证实**：记录采集时客户 "Customer A"，改工单表单为 "Renamed Customer A" 保存后，旧记录客户名被改写。
4. **确认非快照证实**：确认后（confirmed_at 已生成）新增一条记录即把已确认 log 置空，重新生成后 confirmed_at 消失，无 version/history 字段保留旧版。
5. **空记录可保存证实**：无文字/照片/录音点击保存，记录数 0→1，存入空记录。
6. 单对象全量存储为架构结论，源码核对成立，未做行为探针。
结论：Tier 1 清单可直接作为修复任务依据，无需等 Codex 复核才成立；Codex/Claude Code 谁来修仍待 Shiyuan 决定。
