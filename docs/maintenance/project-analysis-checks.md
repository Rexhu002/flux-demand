# 按项目编号接续本段两路分析

## 范围与依赖

云端 Codex 开发分支 `codex/44-project-analysis-checks`，起点为 [#53](https://github.com/Rexhu002/flux-demand/pull/53) 的 `7d46ad18cafaf5d538929a1d13379f6204504d46`。接续 [P7](../product-decisions.md) 和 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 的 3B、3C。开发时主干与稳定版均为 #52。先集成 #53，再复核本次增量。两次交付的实际合入与发布状态请查 GitHub。

同一 [#54](https://github.com/Rexhu002/flux-demand/pull/54) 的订正追踪增量起点为 `51c3487d032feb31e1c51b867c03a716825211c6`。在原有清单中补充同一路的前后变化，沿用 #44 协作分工。

整段双端核对从 `ab2f3827b29957d8281b64527d8b06937881972f` 继续，仍在 #54 交付。只读用户已授权的本期共享目录和本段普通实验分析。

全段差异定位增量从 `8101fadca09f159a89337216e8a37ba8e7977d0c` 继续。服务端和独立客户端由 Codex 维护。两个宿主在各自的授权范围内读同一项目，沿用现有核对单，AGY 无需修改前端。

## 本次变化

- 新宿主只拿项目编号即可用 [`resume 1001 --checks`](../../scripts/双端联调.md#从项目编号查本段差异) 找回共享进度、待补数据、逐日差异和回执。只看问题时用 `lead-checks 1001`。仍要核对两个宿主的读取范围时使用 `handoff`。
- `server/analysis-questions.mjs` 和 `server/lead-comparison.mjs` 新增 `view=lead-checks`，复用逐题比较、当前分段、现行授权和来源登记。先按题分组，再按接收顺序每页读 8 题。每题恰好两条当前回执才计算，旧逐日信息可用于识别题目和回查变化，不能补作当前值。
- `adapters/project/` 在一次接续中最多查看 32 题，优先提示差异。用 `checked / total` 和 `partial` 标明覆盖。翻页核对当前应用、项目、分段、来源配置和各题最新回执。记忆版本与数据版本分别验证。`counts` 与 `pathCounts` 分别统计核对结果和两份回执的路径登记，均不授权业务动作。
- 订正追踪在同一授权快照里，每路最多取一份曾生效的前值。按实际到达顺序回看同一分段、问题、统计范围和方法，避免把两路各自的旧值拼成从未存在的组合。仅跳过一次另一路同值重报，迟到时已经过期的回执不参与。翻页版本也覆盖候选前值。
- [`recentChange` 的读法](../../scripts/双端联调.md#如何看出哪一路改了数)包括首个变动日、来源、前后值、有效 CPA 相对对照组的前后涨幅。只在当前可比较时提供。`changeCounts` 单独汇总变化类型。历史指针不参与当前比较或修改用户决定。
- 本轮在 [`handoff 1001 --checks`](../../scripts/双端联调.md#一次核对整段取数) 一次核对整份可见回执清单。另一应用用 `handoff 1001 --verify` 从标准输入验证。`adapters/project/handoff.mjs` 单独说明项目、实验段、手记、分析依据的变化。`--checks` 核对单不含问题编号、原文、指标值、SID、回执编号或分页版本。
- 服务端用 `view=lead-checks&withIndex=1` 在第一页提供当前回执、相邻依据和相关登记的跨读端摘要。核对前后重读目录和分析首页。两端沿用各自权限与翻页版本。客户端复用 `resume --checks` 的前 32 题统计。`partial=true` 不能推断后续问题数值相符。`same_view` 和取数有差异可以并存。

- [`lead-checks 1001 --all`](../../scripts/双端联调.md#核对全段并回到原始依据) 与 `client.leadChecksAll('1001')` 可找出前 32 题以外的逐日差异、缺口和订正。输出最多 8 个样例，给出各类问题的数量和原页码，回查时绑定原版本与两份回执。`attention` 按问题去重，各类不能直接相加。相同结果或相同视图均不代表两路独立。
- 模拟两路日消耗各自落在 1,400 元上下一个浮点间隔，复现逐日基础量一致却提示有效 CPA 方向相反。现在只用这一对实验臂的逐日消耗与有效线索差异判断反向，沿用原金额容差，保留原始比例。回退旧服务将失去该修正。遇到矛盾或缺失摘要，`INVALID_LEAD_SUMMARY` 标明须回查的原页，不能继续使用这轮统计。
- 普通清单仍为每页 8 题。服务应用可用 `span=4` 一次读四页，多批时最后复核起始页。每轮最多读 32 批。`partial=true` 时检查实际范围与 `next`，不得把一部分视作全部。遇到撤权、换段、订正或读取失败时丢弃本轮结果。仅查当前段普通实验，不混入 DID 或个人探索范围。

## 影响与回退

- AGY 的页面、样式、交接单和浏览器脚本不变。同源 SDK 可选 [`ws.leadChecks`](../design/workspace-contract.md#两路有效线索核对)，查看用户筛选结果仍用 `ws.compareLeads({report, question, receipts})`。旧版 SDK 继续使用原入口。
- 沿用 `project.analysis.read` 与原项目授权，读取接续目录还需原记忆授权。`server/agent.mjs` 仅向已获分析权限的应用标示 `features.leadChecks`。遇旧服务的 403 或 422，先查能力，避免误报需要扩大权限。当前服务明确拒绝时不返回组合结果。
- 不增加表、迁移、必填配置、模型调用和外部取数。回退时停用新参数并切回原服务及客户端，已有材料、历史回执和原有 `resume`、`compare-leads` 继续使用。
- 订正追踪增量只加可选字段和客户端校验，旧服务可省略。回退到 `51c3487` 后仍可查看当前差异，但须自行查回执历史。没有更改同源客户端、`dist/` 或 `HANDOFF.md`。
- 整段核对只供同一个自托管实例里同时具备 `project.resume.read` 和 `project.analysis.read` 的独立应用使用。`capabilities.features.checkHandoff` 标示支持情况。没有改动同源 SDK 或 AGY 文件。回退至 `ab2f382` 时停用 `handoff --checks`，按需要生成共享目录或单题核对单，不得删字段降级验证。无需迁移或新增部署文件。

- 全段差异定位只需原项目与 `project.analysis.read` 授权。`features.leadCheckScan` 标明支持四页合读。仅支持基础清单的旧服务仍可每次读一页。更早版本提示 `LEAD_CHECKS_UNAVAILABLE`。复制独立客户端时带同版 `lead-scan.mjs`，缺模块按 `MISSING_READER_MODULE` 消息补齐。退回 `8101fad` 时停用 `--all`，继续使用逐页核对和整段核对单。不改同源 SDK、浏览器请求、表结构、部署参数和审批流程。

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

### 全段差异定位增量

- `node --test tests/lead-comparison.test.mjs tests/lead-paths.test.mjs tests/project-handoff.test.mjs tests/project-lead-checks.test.mjs tests/project-lead-scan.test.mjs tests/project-cli.test.mjs` 通过 66 项。含[按页定位与跨批校验](../../tests/project-lead-scan.test.mjs)及独立复制客户端、缺少可选模块后补齐的测试。`node adapters/project/check.mjs --exchange` 让两端在订正前后分别核对，不传分析正文与读端分页版本。
- 临时实例用 41 个问题、82 份模拟回执复测。前 32 题都匹配，整段双端核对显示两端所见相同。全段查询在第 6 页发现唯一的反向变化，有效 CPA 变化为 −5.50% 和 +26.00%。按原页逐次读 6 次 GET，四页合读含末次复核共 3 次 GET。复核增加了响应字节，节省的是往返和查找步骤。
- 另用 SQLite 预置模拟历史。1,000 题在第 125 页定位唯一差异。1,031 题分两次读 1,024 和 7 题，续读第 129 页定位唯一差异。按原版本重开和逐题回查的第一处变化一致，读前读后写入计数相同。#52、#53、#54 前三次提交和本次代码组成六版服务与六版客户端，在本地复核 36 种组合。
- 单独回放 6 种金额尺度、48 题三臂模拟数据的 96 对比较。18 题匹配、6 题缺基数、24 题有差异，含 18 题有效 CPA 反向。逐题、普通分页和全段统计相符。用例另核对同源 SDK、探索范围、仅深转化变化以及单组尾差与另一组真实反向共存。
- 本地 `node --test tests/*.test.mjs` 和解压包 `node --test` 各通过 1,165 项，均无跳过。`node --test tools/*.test.mjs` 15 项、`node scripts/check-company-contract.mjs` 5 项、`node .github/upgrade-check.mjs` 的 22 个旧版起点及包内双端演练通过。逐个比对包内 198 个测试与迁移文件。复跑前述前端数据库、甘特、Worker 两种来源登记、Workspace 样例和 Chromium 联调。限于临时库与模拟数据。

## 下一步

接入方在授权域内用两个独立应用分别读取同一项目。先按[两个宿主的任务](../../scripts/双端联调.md#给-codex-的任务)在域内传递最小核对单。若首轮统计未覆盖全部，分别用本端授权核对剩余问题，只在域内查看详情。先核对一题的分段、口径、数据水位、去重键与上游，再用同范围订正核对变化方向、回执指针和原手记，验证旧回执被拒绝。真实 Codex、AGY 宿主与公司数据源尚未联调，模拟结果不能证明独立性。只回传通过项和错误码。
