# #44 项目实验、个人周报和有效线索联合验收

## 范围与依赖

[任务 #44](https://github.com/Rexhu002/flux-demand/issues/44) 沿用[决策 P7](../product-decisions.md)。主干起点 `1604d14214d7cd9a1105b493bd9cc3f7c7006862`。由云端 Codex 在 `codex/44-workspace-integration-fixes` 接手本次修复，未向 AGY 分支写入。

| 依赖 | 固定提交 |
| --- | --- |
| [#46 项目决定](https://github.com/Rexhu002/flux-demand/pull/46) | `2d95d3204ac5fcbcd484460ddb5a3305677d678a` |
| [#47 AGY 前端](https://github.com/Rexhu002/flux-demand/pull/47) | `eeaa9a7a679b832d93fc3ef0b0085c92db81f204` |
| [#48 个人周报](https://github.com/Rexhu002/flux-demand/pull/48) | `b60a3e2d06c9eef854a41601090183e05d0c414b` |
| [#49 两路线索](https://github.com/Rexhu002/flux-demand/pull/49) | `6325036ec32d0008f2a260a62f521d7a85c27b43` |

四份改动在本轮修复的父提交中集成，联合提交为 `85338023d7a98d952413efcd6446a0402202e044`，其文件树为 `913d1000d912fba9c5c4f21c636accd7cab117cc`。建议只集成最终候选一次。可在本分支运行 `git diff 85338023d7a98d952413efcd6446a0402202e044 HEAD` 单独审查增量。

## 本次变化

- 项目「实验与分析」沿用同一个只读报告。只改日期、版位或实验臂也读服务端状态。保留未结束的勾选，迟到响应无法改变新选择。待试算、失败和失效时停止新引用，重试沿用最新输入。明确停用来源只显示说明和重读入口，旧服务未给原因时隐藏空区块。
- 周报分开保存实验原稿与手写补充。「我的周报草稿」按本人、公司和首条实验依据查找，改名、后续会话或同名普通笔记不影响定位。旧稿始终按原范围显示。同口径更新先看差异再另存，原稿、已确认复核、团队 PRD 互不覆盖。
- 普通实验可核对两个已授权来源。本人显式选择后只附加两条回执索引。复用 `server/analysis-questions.mjs` 的可见性、最新回执检查和 `server/lead-comparison.mjs` 的差异计算。重开、复制和保存均复核权限和范围。撤权或回执过期不展示旧数值，不自动换来源。
- [客户端契约和样例](../design/workspace-contract.md)、[使用说明](../../scripts/workspace-v3.md)已更新。`dist/project-writer.js`、`dist/project-space.css`、同源客户端、服务端会话与 Worker 一起检查。

## 影响与回退

无新表、迁移、定时任务或必填环境变量。数据源协议和取数调度不变。使用本人身份和既有工作助理权限。服务账号按已有授权读取当前项目决定，不能读取个人周报。无主动取数、模型调用或自动执行。

可选新增 `scopeVersion`、`listAnalysisDrafts`、`saveAnalysisDraft.leadReceipts` 和 `live.leadCheck`。旧个人草稿无需转换。回退时成套还原页面、SDK 和服务端，保留数据库。回退至主干起点后原有会话仍在，旧版没有专用的重开核对和两路提示，不应从旧会话推断线索仍有效。恢复本版后以实时授权核对。

## 验证

本地 Node 24、临时 SQLite、Chromium 和合成数据。复验命令在仓库根目录运行。

- `node scripts/build-worker.mjs`、`node --check dist/server/index.js`、`node tools/lead-comparison-sample.mjs --worker --draft --check`。两路接口和 Worker 身份边界通过，样例有效 CPA 变化分别为 −5.50% 和 +26.00%。订正后原回执不可复用。
- `node .github/qa/project-explorer.cjs outputs/qa/explorer`。模拟「推荐卡排序」第 1 段，按 3 个北京时间完整日看单版位。关闭浏览器前 2/3 天，补齐后 1 条提醒。在新客户端仅用项目号回查「先不放量」。排除、恢复和引用过程中，项目、分段、版位各重选 0 次。3 天只选后两天标探索，快速排除两天剩 1 天。订正前 +4%，确认后新稿 +14%，补充保留，另行确认 PRD v2 → v3。浏览器的另一组模拟线索为 −22.00% 与 +24.80%。1360、1024、390、320 像素检查页面和卡片内部宽度。
- `node --test tests/*.test.mjs`、`node --test tools/*.test.mjs`、`node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`node tools/workspace-smoke.mjs`、`node tools/workspace-examples.mjs --check`。业务测试 1098 项、工具 15 项。美西时区下另验日期和工作区相关 187 项。
- 解压部署包后 `node --test` 和 `node scripts/check-company-contract.mjs` 通过。`node .github/upgrade-check.mjs` 验证仓库中 19 个历史起点。最新候选的运行结果、截图与 CI 见 PR。

### 首轮后的失败重试

首个可操作 PR 提交为 `86b09f10de65319857cc6175210b887b14abcb2b`。从 #44 认领到 PR 创建相隔 25 分 21 秒，仅为两条 GitHub 记录间隔。后续模拟复制期间接口返回 503，发现重读成功后复制仍禁用。在同一 PR 补充原回执恢复逻辑，重试中禁用重复操作。使用 `node .github/qa/project-explorer.cjs` 先复现禁用问题，再验证重试前后请求地址完全一致、同一份补充保留，之后撤权仍无法复制。只有页面、回归和维护信息调整，接口与回退方式不变。

## 下一步

先审查此候选和 #44 联合证据。真实公司数据、两路结果的物理独立性、归因规则、登录环境、生产升级和公开体验版均未验证。仅当接入方在域内确认这些前提后，才能把两路核对用于实际判断。下一位前端开发者从[交接单](../../HANDOFF.md)确认实际分支和负责范围。
