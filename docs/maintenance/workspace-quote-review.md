# V3.4 · 复核方案里的实验结果

## 范围与依赖

云端分支 `codex/v34-prd-review` 从 [#40](https://github.com/Rexhu002/flux-demand/pull/40) 合并提交 `b6617f1cb8e182b1157aac3c4ab54f40aea995bc` 开始。依赖 V3.2 原生引用留存和 V3.3 项目核对，二者已在[基线稳定包](https://github.com/Rexhu002/flux-demand/releases/tag/stable-b6617f1cb8e1)中。无需等待本地前端。旧 PR #27、#30、#33、#34 也改过 .github/stable-impact.json，后续单独整合时要保留新增的接入说明。

## 本次变化

- [个人终端与同源 SDK](../../scripts/workspace-v3.md) 可从 check 的 changed 项继续 review。示例 `node adapters/workspace/desk.mjs review 7 plan 5 3`。一次 GET 只读一处已核对的原版和最新入库结果，默认与探索范围分列。不手填分段、版位、分组或排除日期。相同文字只打印一次。
- 服务端复用 workspace-checks、workspace-citations、workspace-quote 和原有报表计算。新视图 analysis-review 只接受定位字段与可选 reviewKey。旧数采用原方案发布时的精度，新数用留存的分析条件重新生成。变化可能仅影响覆盖或数据版本，不能据此认定投放效果发生变化。
- 可附模型名和问题，经 SEND 单轮解读。只发本次问题和两版实验摘要，不附方案其他正文、项目标题、对话历史或个人文件。留存的私人解读不能通过 append-turn 插入方案。普通问答不会自动重放这一轮。
- 可单独加 --confirm 核对更新预览。SAVE 只更新选中的确定性结果，保留备注、决定和历史版。reviewKey 用于确认用户核对的是同一份数据，不能代替权限或确认。变更期间若服务返回 409，丢弃旧预览和确认信息，重查项目。

## 影响与回退

不改 dist、HANDOFF.md、.github/qa 或本地设计任务。沿用原工作助理权限、公司与文档策略、个人会话、模型设置和原有审批。无新表、必填配置、依赖、调度或取数协议变化。未配置模型仍可查看和确认更新。旧页面及不带 reviewKey 的 refresh 保持可用。

回退时停止使用新入口，服务、SDK、终端一起换回 V3.3，保留已备份的完整数据库和 0041。已确认更新是普通方案新版本。若需撤销内容，请按版本预览 restore 并由本人确认，服务降级不会替用户撤销已经保存的内容。

## 验证

- Node 24.22.1，模拟数据。运行 `node --test tests/*.test.mjs` 与解压安装包内 `node --test` 各 1060 项通过。新增 7 项覆盖默认与排除日、DID、多版位外部修订、单轮上下文与再次核对、旧服务降级、访问范围、发送与保存分别确认。
- `node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`node --test tools/*.test.mjs`（11 项）、`node scripts/check-company-contract.mjs`（5 项）通过。`node .github/upgrade-check.mjs` 通过 17 条升级路径。补测 V3.1 纯文本、V3.2 与 V3.3 留存原件在升级、回退和再次升级后的核对行为。
- 在隔离副本运行 `node scripts/build-worker.mjs`、`node --check dist/server/index.js`、`node tools/workspace-smoke.mjs`。本机 HTTP 与模拟 Worker 通过，457 个打包文件逐字节一致（不含生成的 BASELINE）。
- 另下载并核对 GitHub V3.3 正式包的 SHA256SUMS、版本清单与 BASELINE。在临时 SQLite 建立方案并引用第 1 段模拟数据，升级并订正一天消耗。默认范围从 +40% 变为 +50%，排除一天后从 +20% 变为 +35%。只读对照后原文未改，确认后版本从 2 到 3，回退仍可读两版，再升级显示最新。
- 未接公司真实模型和数据，未验证托管 D1，未在网页集成新功能。仓库检查状态见本分支 PR。合入、发版和站点部署须分别核实。

## 下一步

本地 Codex 和 AGY 可在原方案的 changed 条目旁试做「查看变化」。同时检测 item.review 和 ws.reviewPrdAnalysis，旧服务继续使用原预览。先显示默认与探索两组的原引用、当前结果和覆盖说明。只在本人选择后加载一次对照或开始个人解读。分开确认发送和更新，勿在首页批量读取。遇到实验切段、原文编辑或口径变化需回到原文，不自动重选最新段。无需修改前端即可独立验收终端流程。
