# AGY 前端审计与 Workspace V3.2/V3.3 体验优化

## 范围与依赖

工作树路径 `/home/antigravity/flux-agy-ux`，分支 `agy/workspace-ux`，真实工作基线为最新 `origin/main` 提交 `b6617f1cb8e182b1157aac3c4ab54f40aea995bc`（已合入 #39 V3.2 `fe75c3d60847016462360d23cac5c8919a9c5121` 与 #40 V3.3 `dd42be3`）。仅修改受 Git 跟踪的前端文件 `dist/project-writer.js`、`dist/project-space.js`、`dist/project-inbox.js`、`dist/project-space.css` 及本交接记录；未改动 `server/`、`drizzle/`、`adapters/`、发布清单、工作流、共享实验计算公式或本地 Codex 的 `HANDOFF.md`。不新增部署文件，可直接交给本地 Codex 复验集成。

设计阶段因远程环境未接入 Stitch CLI/插件，已按任务边界说明使用虚构文案产出方案 B 视觉参考，并直接基于既有 CSS 主题变量与组件体系落地实现。

## 本次变化

- **项目文档内嵌 V3.2/V3.3 工作区面板（`dist/project-writer.js`、`dist/project-space.css`）**：按 `/api/account` 的 `workAssistant` 权限与同源 `/api/workspace-client.mjs` 能力探测按需启用，缺接口或演示/只读/私密模式下保留原有 V2 流程。
  - **单行改写**：在方案正文上方内嵌选行与改写面板，支持直接修订或调用已授权公司模型建议（先调用 `ws.preview` 展示实际发送内容，确认后才 `ws.ask`）；写回前经 `ws.previewPrd` 展示原句与新句差异、目标版本号及截断全文展开，仅在人工确认后以稳定幂等键 `eventId` 调用 `ws.applyPrd`，遇 `409` 保留本地输入并提示刷新。
  - **版本对比与恢复**：调用 `ws.listPrdVersions` 展示所有留存版，支持任意两版 `ws.comparePrdVersions`（截断时可读两版全文）以及任意历史版 `ws.previewPrd(restore)` → 确认恢复生成新版本，历史版本仍可追溯。
  - **实验引用核对与刷新**：优先探测 V3.3 `ws.checkPrdAnalyses`（支持分页、revision 与 409 重读，且支持文档侧栏按需触发全项目检查），旧服务端自动回退至 V3.2 `ws.listPrdAnalyses`。清晰区分 `changed`（可预览更新）、`current`（已是最新）、`waiting`（数据不足/配对与缺口）与 `manual`（需人工核对，不自动覆盖）；`changed` 项经 `ws.previewPrd(refresh)` 展示前后数据版本与差异，确认后写入。
- **项目内嵌实验探索与写入方案（`dist/project-space.js`、`dist/project-writer.js`）**：在「实验与分析」页签新增可展开的只读探索面板，支持普通实验 / DID、版位、组别（保留 `armVersion`）、日期范围、排除异常日与「恢复默认」，左右对照「默认结果 vs 探索结果」（涨红配 `↑ +`、跌绿配 `↓ -`，保留真实 0、待产出、缺失与不可比提示），并可预览将分析结果直接追加到当前项目未归档方案中（核对 `dataVersion`）。
- **弹窗残留、切公司隔离与坪效视觉优化（`dist/project-inbox.js`、`dist/project-space.js`、`dist/project-space.css`）**：`#project-inbox` 弹窗在非提交态发生 `hashchange` 时自动关闭，避免拦截侧栏与页面点击；切公司/账号调用 `ProjectWriter.resetWorkspace()` 清理缓存客户端并使迟到响应失效；修正今日工作台 `.vt-quick` 刺眼的浏览器默认纯蓝链接色为统一主题色；收紧项目详情空态简报卡片 `.v-priority` 与提醒条内边距以提升首屏坪效。

## 影响与回退

无服务端、数据库、权限模型、环境变量或部署清单（`.dockerignore`）变化。旧版服务端未部署 `/api/workspace-client.mjs` 或缺少部分 V3 方法时，前端给出明确说明并保留原编辑/报告路径，无伪成功提示。

回退方式：在集成前可直接丢弃或回滚本分支提交，或用 `git checkout b6617f1cb8e182b1157aac3c4ab54f40aea995bc -- dist/project-writer.js dist/project-space.js dist/project-inbox.js dist/project-space.css` 成组还原以上 4 个前端文件。与其他分支潜在冲突点集中在 `dist/project-writer.js`（`reader` 工具栏、侧栏按钮与底部 V3 模块）、`dist/project-space.js`（`clearTransient`、`experiments` 页签槽位与挂载）及 `dist/project-space.css` 末尾样式段。

## 验证

环境：Linux 远程沙箱，Node.js `v24.24.0`，Google Chrome（Playwright 模拟桌面/窄屏/放大字号），全部使用独立临时 SQLite 与模拟数据，未接入真实公司模型、真实账号、广告平台或生产库。

- **通过项**：
  - 语法与格式：`node --check dist/project-writer.js dist/project-space.js dist/project-inbox.js` 与 `git diff --check` 通过。
  - 全量单元测试：`node --test tests/*.test.mjs` **1053/1053 通过**（0 失败、0 跳过）。
  - 前端核心回归：`node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`node scripts/build-worker.mjs` 均通过。
  - 官方浏览器走查：`project-day-locate.cjs`、`project-single-pick.cjs`、`project-today-width.cjs`、`project-space.cjs` 全部通过。
  - 新增 V3.2/V3.3 端到端与多视口自动化验收（独立 `server/local.mjs` + Chromium）：实测 `#project-inbox` 切路由关闭、PRD 单行改写取消→确认（v1→v2）、项目内实验探索排除日对照（+40.00% vs +20.00%）并写入方案（v3）、模拟修订原始消耗后 `checkPrdAnalyses` 检出 `changed` 并预览刷新（v4，+20.00%→+35.00%）、对比 v3/v4 差异、预览恢复 v1 为 v5 且历史可追溯；在 `1360×840`、`1024×768`、`390×844`、`320×640` 及 `125%`/`200%` 根字号缩放下横向溢出均为 `0px`，无新增未处理控制台/页面错误。改动前盲测截图保存在本地 `outputs/qa/agy-blind/`，改动后对照截图保存在本地 `outputs/qa/agy-after/`（均未提交 Git）。
- **未验证与环境缺口**：
  - 未在真机移动端、屏幕阅读器、真实公司 One API 模型网关或正式多端并发环境下验收；公司模型单行改写分支已按 SDK 契约实现预览与确认链路，但在无可用模型网关的本地临时库中仅验证了降级提示与直接改写路径。
  - 发现一处联调工具缺口：`tools/project-rehearsal.mjs` 生成的临时副本未复制 `adapters/workspace/client.mjs`，在该联调模式下访问 `/api/workspace-client.mjs` 会导致子进程报错（独立运行 `server/local.mjs` 与 Worker 构建版均正常）；因不修改 `tools/`，留待主控或云端补齐。

## 下一步

1. 本地 Codex 审阅本分支提交并按需与正在进行的前端改动合并，重点核对 `dist/project-writer.js` 与 `dist/project-space.js` 的挂载点。
2. 建议在 `tools/project-rehearsal.mjs` 临时联调副本中补复制 `adapters/workspace/client.mjs`，以便后续联调直接演练 V3.2/V3.3 前端链路；并按 #40 补充说明在 `.github/qa/project-space.cjs` 固定单日夹具日期以区分跨日待办与离线分析回执。
3. 接入真实测试模型网关后，复测「单行改写 → 助理建议 → 预览发送内容 → 确认发送 → 预览方案差异 → 确认保存」及 DID 双期样本与 409 多标签并发场景。
