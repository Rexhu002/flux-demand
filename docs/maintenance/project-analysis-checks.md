# 按项目编号接续本段两路分析

## 范围与依赖

云端 Codex 开发分支 `codex/44-project-analysis-checks`，起点为 [#53](https://github.com/Rexhu002/flux-demand/pull/53) 的 `7d46ad18cafaf5d538929a1d13379f6204504d46`。接续 [P7](../product-decisions.md) 和 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 的 3B、3C。开发时主干与稳定版均为 #52。先集成 #53，再复核本次增量。两次交付的实际合入与发布状态请查 GitHub。

同一 [#54](https://github.com/Rexhu002/flux-demand/pull/54) 的订正追踪增量起点为 `51c3487d032feb31e1c51b867c03a716825211c6`。在原有清单中补充同一路的前后变化，沿用 #44 协作分工。

整段双端核对从 `ab2f3827b29957d8281b64527d8b06937881972f` 继续，仍在 #54 交付。只读用户已授权的本期共享目录和本段普通实验分析。

## 本次变化

- 新宿主只拿项目编号即可用 [`resume 1001 --checks`](../../scripts/双端联调.md#从项目编号查本段差异) 找回共享进度、待补数据、逐日差异和回执。只看问题时用 `lead-checks 1001`。仍要核对两个宿主的读取范围时使用 `handoff`。
- `server/analysis-questions.mjs` 和 `server/lead-comparison.mjs` 新增 `view=lead-checks`，复用逐题比较、当前分段、现行授权和来源登记。先按题分组，再按接收顺序每页读 8 题。每题恰好两条当前回执才计算，旧逐日信息可用于识别题目和回查变化，不能补作当前值。
- `adapters/project/` 在一次接续中最多查看 32 题，优先提示差异。用 `checked / total` 和 `partial` 标明覆盖。翻页核对当前应用、项目、分段、来源配置和各题最新回执。记忆版本与数据版本分别验证。`counts` 与 `pathCounts` 分别统计核对结果和两份回执的路径登记，均不授权业务动作。
- 订正追踪在同一授权快照里，每路最多取一份曾生效的前值。按实际到达顺序回看同一分段、问题、统计范围和方法，避免把两路各自的旧值拼成从未存在的组合。仅跳过一次另一路同值重报，迟到时已经过期的回执不参与。翻页版本也覆盖候选前值。
- [`recentChange` 的读法](../../scripts/双端联调.md#如何看出哪一路改了数)包括首个变动日、来源、前后值、有效 CPA 相对对照组的前后涨幅。只在当前可比较时提供。`changeCounts` 单独汇总变化类型。历史指针不参与当前比较或修改用户决定。
- 本轮在 [`handoff 1001 --checks`](../../scripts/双端联调.md#一次核对整段取数) 一次核对整份可见回执清单。另一应用用 `handoff 1001 --verify` 从标准输入验证。`adapters/project/handoff.mjs` 单独说明项目、实验段、手记、分析依据的变化。`--checks` 核对单不含问题编号、原文、指标值、SID、回执编号或分页版本。
- 服务端用 `view=lead-checks&withIndex=1` 在第一页提供当前回执、相邻依据和相关登记的跨读端摘要。核对前后重读目录和分析首页。两端沿用各自权限与翻页版本。客户端复用 `resume --checks` 的前 32 题统计。`partial=true` 不能推断后续问题数值相符。`same_view` 和取数有差异可以并存。

## 影响与回退

- AGY 的页面、样式、交接单和浏览器脚本不变。同源 SDK 可选 [`ws.leadChecks`](../design/workspace-contract.md#两路有效线索核对)，查看用户筛选结果仍用 `ws.compareLeads({report, question, receipts})`。旧版 SDK 继续使用原入口。
- 沿用 `project.analysis.read` 与原项目授权，读取接续目录还需原记忆授权。`server/agent.mjs` 仅向已获分析权限的应用标示 `features.leadChecks`。遇旧服务的 403 或 422，先查能力，避免误报需要扩大权限。当前服务明确拒绝时不返回组合结果。
- 不增加表、迁移、必填配置、模型调用和外部取数。回退时停用新参数并切回原服务及客户端，已有材料、历史回执和原有 `resume`、`compare-leads` 继续使用。
- 订正追踪增量只加可选字段和客户端校验，旧服务可省略。回退到 `51c3487` 后仍可查看当前差异，但须自行查回执历史。没有更改同源客户端、`dist/` 或 `HANDOFF.md`。
- 整段核对只供同一个自托管实例里同时具备 `project.resume.read` 和 `project.analysis.read` 的独立应用使用。`capabilities.features.checkHandoff` 标示支持情况。没有改动同源 SDK 或 AGY 文件。回退至 `ab2f382` 时停用 `handoff --checks`，按需要生成共享目录或单题核对单，不得删字段降级验证。无需迁移或新增部署文件。

## 验证

### #54 初次提交

- `node --test tests/*.test.mjs` 通过 1,138 项，含 [9 项新增验证](../../tests/project-lead-checks.test.mjs)。9 题 18 份模拟回执里，旧候选只显示 12 份，新接续用 4 次 GET 读完并优先呈现第 9 题的相反方向。33 题时首轮明确标记只读 32 题，第 5 页可继续读取。并发订正、更换分段、撤权、跨公司、DID 隔离均覆盖。
- 本机用 #52、#53 的 Git 归档各自启动服务，与当前客户端双向复测。原项目目录一致，旧服务显示 `unsupported`。本版无可见回执显示 `no_visible_evidence`，只获接续权限显示 `missing_grant`。`node adapters/project/check.mjs --exchange` 在临时实例复验第二端只凭项目编号读到已收录的假设和同一差异，订正后旧回执失效。
- `node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`node --test tools/*.test.mjs`、`node scripts/check-company-contract.mjs`、`node scripts/build-worker.mjs`、`node --check dist/server/index.js` 和 `node tools/lead-comparison-sample.mjs --worker --registered --draft --check` 通过。未登记路径、Workspace 样例和演练同样通过。
- `node .github/upgrade-check.mjs` 通过 22 个历史起点。解压包 `node --test` 通过 1,138 项，包内双端演练与 5 项公司契约均通过。`node .github/qa/project-bridge.cjs` 覆盖周报、跨页选择、订正和撤权。对应提交与维护检查结果见 PR。仅使用独立临时库、模拟取数和本地 Chromium。

### 订正追踪增量

- `node --test tests/project-lead-checks.test.mjs tests/lead-comparison.test.mjs tests/lead-paths.test.mjs tests/project-handoff.test.mjs` 通过 42 项，含 7 项新增用例。覆盖多实验臂、缺基数、两路先后重算、同值重报、晚到、同一生成时间、切换口径、撤权和旧分页失效。
- 本地另行回放 32 组独立模拟历史，各 10 次报送。按实际接收顺序单独保存每次可见的组合，288 次双路读取与记录一致。仅为合成样例。1,000 个模拟问题的首屏 8 题只执行 1 次清单查询。
- 源码和解压包各通过 1,145 项，工具测试 15 项，公司契约 5 项。复跑上述前端数据库、甘特图、Worker、Workspace、浏览器和 22 个升级起点。Worker 模拟请求在重启后重新绑定当前临时数据库，登记与未登记路径均复验。#52、#53、#54 初次提交与新客户端分别交叉读取，原接续内容保持一致。
- `node adapters/project/check.mjs --exchange` 复验第二端只给项目编号即可看见模拟查询侧中间日有效线索 24 → 32、三日有效 CPA 涨幅 +3.09% → −5.50%。旧引用失效，手记原样保留。未连接真实业务系统。

### 整段双端核对增量

- `node --test tests/project-handoff.test.mjs tests/project-lead-checks.test.mjs tests/lead-comparison.test.mjs tests/lead-paths.test.mjs` 通过 49 项。新增 7 项覆盖同分段多题、隐含的第三份候选、空数据、权限、旧服务、读取中变更和切段。第 33 题撤掉一个候选后，前 32 题全部原样，核对仍标明 `analysis` 变化。
- `node adapters/project/check.mjs --exchange` 验证两个独立 CLI 进程的整段核对。额外用 9 题、每题两条回执的本地示例测得，已知全部问题编号时逐题核对每端 36 次 GET、共 9 份核对单。整段核对每端 5 次 GET、共 1 份 641 字节的核对单。SQLite 写入计数不变。33 题每端 7 次 GET，明确只统计前 32 题。
- 用同一临时 SQLite 库复测 #52、#53、#54 的 `51c3487`、`ab2f382` 和本轮代码，五版服务与五版客户端组合。验证授权内的原项目目录、旧版不支持时明确退出、重启回退后旧回执仍失效。
- 源码 `node --test tests/*.test.mjs`、解压包 `node --test` 各 1,152 项通过，均无跳过。原前端数据库、甘特、工具 15 项、公司契约 5 项、Worker 构建与样例、Workspace 演练、`node .github/qa/project-bridge.cjs` 及 22 个历史升级起点通过。包内 `--exchange` 和公司契约均复验。仅为本地模拟，未连接真实宿主或业务源。

## 下一步

接入方在授权域内用两个独立应用分别读取同一项目。先按[两个宿主的任务](../../scripts/双端联调.md#给-codex-的任务)在域内传递最小核对单。先核对一题的分段、口径、数据水位、去重键与上游，再用同范围订正核对变化方向、回执指针和原手记，验证旧回执被拒绝。真实 Codex、AGY 宿主与公司数据源尚未联调，模拟结果不能证明独立性。只回传通过项和错误码。
