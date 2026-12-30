# 流策架构与改动入口

[协作流程](CONTRIBUTING.md) · [业务规则](BUSINESS_RULES.md) · [部署手册](README.md)

### V2.3 无浏览器复核与项目感知

| 入口 | 数据边界与改动位置 | 模拟验收 |
| --- | --- | --- |
| 多项目事项清单 | `digest` 复用项目目录、`view=attention` 和单项目检查代码。应用显式获 `project.attention.read` 后分批读取，复核目录、可见范围及版本 | `tests/project-cli.test.mjs`、`tests/project-bridge.test.mjs` |
| 本地单项目核对 | `adapters/project/inspect.mjs` 组合既有授权 GET 接口。检查缺口、翻页和读取期间的变更，不接管业务判断 | `tests/project-cli.test.mjs`、`tests/project-bridge.test.mjs` |
| 当前问题 `view=attention` | `server/analysis-questions.mjs` 同源识别问题与口径。按分段、授权和读取版本翻页，与最近四题简报分开 | `tests/project-bridge.test.mjs`、`tests/project-cli.test.mjs` |
| 提前复查 | `drizzle/0038_project_review_signals.sql` 合并近期变动，`server/review-events.mjs` 在原扫描内复核、去重和确认消费 | `tests/review-priority.test.mjs`、`tests/review-events.test.mjs` |
| 逐日线索核对 | `server/review-checks.mjs` 核对公司绑定。`server/review-leads.mjs` 校验区间与逐日基础量。`server/lead-review.mjs` 统一计算。`server/review-draft.mjs` 呈现证据 | `tests/review-leads.test.mjs`、`tests/lead-review.test.mjs` |
| 跨期核对 | `server/reference-checks.mjs` 复用 `server/project-lineage.mjs` 的显式路径、版本和订正状态。共用 Web 与 Agent 授权过滤后的项目集 | `tests/project-impact.test.mjs`、`tests/agent-evidence.test.mjs`、`tests/project-corrections.test.mjs` |

接入细节见[项目感知与复核](scripts/项目感知与复核.md)。部署前核对 Worker 打包清单和 0038 迁移。上述只读接口均不发起外部取数。

### V2.1 从项目首屏到人工复核

- [今日工作台](dist/project-today.js)复用项目进度、个人提醒和结项收件箱。`summary=projects` 与 `count=projects` 仅多给项目和计数。沿用原有已读、暂缓和撤权过滤，订正按最近 100 个项目显示，按需进收件箱。浏览器隐藏时清空，不另建任务库。
- [简报](dist/project-brief.js)以项目版本、手记与跟进标记、回执和草稿内容核对选定项目。`view=attention&brief=1` 仅返回简报所需的授权投影，一批最多 12 项。复制动作复查，不发布消息。
- [应用证据](server/agent-evidence.mjs)复用承接、引用权限，逐跳截断。[回执](server/analysis-questions.mjs)按问题和方法区分历史，沿用[实验算法](dist/experiment-core.js)和[普通实验有效线索核对](server/lead-review.mjs)。[上游订正](server/correction-candidates.mjs)独立授权，验签后仍走现有人工订正事务。
- 集成验证包括[今日目录](.github/qa/project-space.cjs)、[多选草稿](.github/qa/project-brief-drafts.cjs)、[两期与线索](.github/qa/project-inspections.cjs)、[订正](.github/qa/project-corrections.cjs)及[三十日回放](tests/project-replay.test.mjs)。自托管和 Worker 复用同一业务代码，Worker 不接受外部服务 Bearer。

### V2 项目承接与复核

用户路径、接口示例、启停与升级见[接入与演练说明](scripts/项目承接与复核.md)。新增功能继续复用一个 Node 服务、Worker 入口和数据库。没有并行取数作业或额外的模型服务。

| 要改的行为 | 核心与入口 | 关键验证 |
| --- | --- | --- |
| 约定拆分、配对日与核查前提 | [条件](dist/project-focus.js) / [拆句](dist/project-sense.js) / [批准的复核条件](server/review-checks.mjs) / [后台提醒](server/review-events.mjs) | [核查匹配](tests/review-verification.test.mjs)与[后台生命周期](tests/review-events.test.mjs) |
| 固定文档与可见性 | [历史入口](server/project-history.mjs) / [版本保存](server/project-editions.mjs) / [版本与资料展示](dist/project-history.js) | [文档留存](tests/project-editions.test.mjs) |
| PRD 阅读范围 | [资料回执](server/project-materials.mjs) / [授权应用客户端](adapters/project/client.mjs) | [材料版本与撤权](tests/project-materials.test.mjs) |
| 项目关系与引用 | [承接](server/project-lineage.mjs) / [跨期展示](dist/project-lineage.js) / [本项目引用](dist/project-citations.js) | [多跳权限](tests/project-lineage.test.mjs)与[规模演练](tests/project-history-scale.test.mjs) |
| 结项依据变化 | [订正及人工决定](server/project-corrections.mjs) / [预览与核对](dist/project-corrections.js) | [并发与历史](tests/project-corrections.test.mjs) |
| 个人工作偏好 | [浏览器白名单与预览](dist/preferences.js) | [跨公司迁移](tests/portable-preferences.test.mjs) |

`/api/project-memory` 的历史视图通过 `member-access` 核验管理身份，复用可见共享项目集合。浏览器用原手记版本、文档版及回执定位证据。文内普通链接只作本项目跳转。跨项目引用另需明确关系，文档已有本地核对请求时捎带一位可见性标记，有引用再取经授权的摘要。过期或撤权的证据不进入模型上下文。

### V2 本地分析与早间简报

[服务入口](server/agent.mjs)绑定公司、启用批次和项目范围。[项目通道](server/agent-projects.mjs)按应用授权开放项目快照、复核和分析回执，对管理用户提供本段汇总与历史。[日期窗口](server/experiment-sources.mjs)和原外部取数共用分组及完整日规则。写入[独立分析表](drizzle/0032_project_analysis.sql)前重查权限和版本。分析与[早间简报](dist/project-brief.js)不改变项目或实验结论。

[按问题读取](server/analysis-questions.mjs)复用不可变回执、项目版本和有效来源授权。按生成时间和入库序号选择每个问题的最新回传。简报只取当前页的必要字段。单项目读取还可定位上次同口径的完整回执。Agent 和网页通过相同的查询核对依据。未指定问题的旧回传按 Skill 分组，不改写数据库。[命令行](adapters/project/cli.mjs)与 [Skill](skills/flowdesk/SKILL.md)使用现有项目客户端，[命令行测试](tests/project-cli.test.mjs)在独立子进程中执行。

[决定与引用](dist/project-analysis-notes.js)将人工确认的文字交给[手记模型](dist/memory-model.js)和[项目记忆](server/project-memory.mjs)。`analysisReceipt` 只定位一份回传。保存时与问题列表使用同样的排序和授权，读原文或切换最新时分别校验。原有复核、跟进和[周报](dist/reports.js)沿手记编号与版本回查，周报只保存人工文字和指针。[浏览器回归](.github/qa/project-analysis-notes.cjs)覆盖提交冲突、原版回读、周报草稿、导出与撤权。

项目通道的 `sharedMemory` 同时处理最近 5 条和指定版本的单条查询。后者独立授权，使用复核或周报中的 `id` 和 `version`。两者在最后一条查询中核对项目版本、可见性及读取应用的授权。关联分析另行核对来源。

[接入说明](scripts/项目分析接入.md) · [本地客户端与校验](adapters/project/client.mjs) · [隔离演练](adapters/project/check.mjs) · [接口测试](tests/project-bridge.test.mjs) · [浏览器验证](.github/qa/project-bridge.cjs)

### V2 项目提醒

- [决定复核](server/decision-review.mjs)与[分析问题列表](server/analysis-questions.mjs)共用授权、问题标识、最新回执与范围比较。只读 API 与后台共用同一判断。后台仅把原始和触发回执的内部编号写入事件，展示时重新查权并取回两个确切版本。个人核对另存核对时的回执，避免后续版本被标为已读。见[增量迁移](drizzle/0034_decision_reviews.sql)、[两进程与权限测试](tests/decision-review.test.mjs)和[闭页演练](.github/qa/project-decision-review.cjs)。
- [后台核对](server/review-events.mjs) 从 [0033](drizzle/0033_project_reviews.sql) 的游标分批读取当前约定，按公司、项目、原作者合并，使用 [同一只读复核](server/experiment-review.mjs)。Node 启动时和周期运行，Worker 复用 `scheduled`。不创建取数任务。写入前同条 SQL 复核授权、手记头版本、项目、跟进、数据版本和来源，唯一键为手记版本的 `seq`。删除项目使手记脱离时删除相关提醒。
- [提醒列表](dist/project-attention.js)和[个人提醒读取](dist/project-reviews.js)按账号与公司合并服务端事件和其他本地提示。项目目录仅读数量，单项目没有开放约定时复用已有概览。用 `GET /api/project-memory?view=reviews` 取回历史依据和仍可见的原文，个人处理通过事件版本比较后更新。见 [后台复核接口](scripts/项目分析接入.md#后台复核与站内提醒)、[并发测试](tests/review-events.test.mjs)和[关闭浏览器演练](.github/qa/project-review.cjs)。

- [输入与范围](dist/project-sense.js)识别可分开的短句、待办草稿和需复核的放量决定。[核对框](dist/project-capture.js)由手记和对话复用，确认后通过 [store](dist/memory-store.js) 调用 [同一命令模型](dist/memory-model.js)。服务端 [project-memory](server/project-memory.mjs) 用一次带版本与权限校验的批量插入和同事务审计。使用原表和幂等键，无新增迁移。公开演练一次写入本地存储。
- `POST /api/project-memory?id=…` 的 `op=capture` 接受 `demandVersion`、`eventId`、可选 `via=chat`、1 至 6 个 `parts`。每项仅含 `kind` 与 `text`，每项最多 500 字，合计最多 2,000 字。回执 `items` 按确认顺序，各有独立版本。新增本地手记类型 `action`，公司 IM 的 `memory.propose` 仍使用原类型集合。
- `GET /api/project-memory?id=…&view=capture&thread=…&version=…` 核对当前项目可见范围与指定手记最新版本。按需读取同次仍有效的记录。分页首屏在决定可能缺失时可附加一对 `decisionPair`，补查最多 32 条本段相关放量决定。分页游标、筛选导出和历史版本不混入补查内容。
- [实验计算](dist/experiment-core.js)提供工作区 SID、日观测与指标组聚合、分流检查、配对和日期窗口。[外部概览](server/experiment-sources.mjs)沿用数据库聚合，普通比率同时统计每日分母有效天数。
- [复核规则](dist/project-focus.js)从以上两种概览组装相同的复核证据。网页的[文档读取](dist/project-writer.js)只添加图文、引用和历史签名。[服务端只读操作](server/experiment-review.mjs)读取当前分段、有效手记、同次决定与已有跟进，使用调用方的授权查询范围，返回前重查项目、记忆、数据和授权版本。无需浏览器和模型。
- [本地客户端](adapters/project/client.mjs)的 `readReview(demandId)` 对应 `GET /api/agent/v1/projects/{id}/review`。使用单独的 `project.review.read`，详见[复核接入](scripts/项目分析接入.md#读取实验复核)。原始分天与授权回归在 [experiment-review.test.mjs](tests/experiment-review.test.mjs)。

[短追问](dist/project-recall.js) 只针对紧邻的本项目手记回答。通过现有 `history + revision` 按权限重读，查上一决定需复核当前版与前版的头版本一致。草稿、文字和选择不写入业务存储。入口在 `memory-panel.js` 和 `project-chat.js`，模拟站点复用同一只读路径。

`POST /api/project-memory` 的 `op=supersede` 在同一手记上追加新决定，沿用原作者、项目版本、手记版本、可见范围、幂等和审计校验。传 `id`、`baseVersion`、`demandVersion`、`eventId` 和 `text`，可选 `reason`、`doc`。来自对话可传 `via: "chat"`，与 `doc` 互斥。`dist/project-decision.js` 复用已取回的可见手记，提交时仍校验所选版本。`GET /api/project-memory?id=…&view=story` 从版本记录中按页读取当前可见手记与每次更换决定前的版本。旧版有 `replacedBy`，只供回顾，不进入默认查阅。文档摘录依据首版关联。数据库无需额外迁移。

[相同表述](dist/memory-matches.js) 按类型和原文建立当前可见版本索引。`memoryAssociations` 在记录读取的项目和权限范围内匹配已保存的候选，不接受查询者传入的文本。`view=extracts` 可选返回 `matches[{line,related}]`，人工核对群消息的列表可包含 `related`。仅提供记录定位和展示字段。原文档行的已收录关系优先。

[恢复判断](dist/memory-recovery.js)在浏览器、服务端和 Worker 共用。[线索确认](server/agent-memory.mjs)只在显式关联时追加原线程的核对版本，使用原手记版本检查、审核人的当前权限和来源授权。回执与插入通过本次事件的随机标识关联。未关联时保留原有幂等键。Web 入口先加载判断规则再加载选择控件。

[阻塞关联](dist/project-resolution.js) 由随手记、对话共用。GET `/api/project-memory?id=…&kind=blocker&state=open` 也支持 `resolved`，`kind=hypothesis` 支持 `open`、`supported` 和 `refuted`。按最新版本筛选后分页。写入沿用 `verify` 和 `baseVersion`，仅有明确解决说明的对话确认可加 `via=chat`，作为解决方式保留，不覆盖原始出处。

[个人阅读位置](dist/project-reading.js) 按当前工作区、账号与项目隔离。只在浏览器保存时间与最多 1024 对记录、版本摘要值。对照时先匹配未变版本再匹配更新，避免相同时间戳覆盖。项目脉络与本地对话共用当前权限下的记录投影，不从标记还原正文。

`dist/project-focus.js` 负责纯规则，`dist/project-attention.js` 统一组装目录、概览和本地问答。复用 `project-progress.js` 的到期和跟进、`project-inbox.js` 的待确认计数、`project-writer.js` 的分段快照与 `project-docs.js` 的文档依据。展示键只用来识别本地忽略项，不能作为授权凭据。服务端的紧凑投影与演练共用同一组筛选规则。改动请跑 `tests/project-focus.test.mjs`、`tests/project-memory.test.mjs`、`tests/project-agent.test.mjs` 和项目记忆浏览器走查。

## 项目空间 V2.2

| 可操作的入口 | 事实与计算 | 边界 |
| --- | --- | --- |
| [按项目编号接续](scripts/项目分析接入.md#只给项目编号接着做) | [共用索引](server/agent-project-index.mjs) → [客户端](adapters/project/client.mjs) | 同一次读取核验授权、当前共享记录、跟进状态和依据，按类别交错分页。可另查[前期交接](server/project-lineage.mjs)并复核两边版本。无新存储或模型调用。 |
| [双端接续与两路取数](scripts/双端联调.md) | 授权目录摘要 → [Node 客户端](adapters/project/handoff.mjs)按需复读问题 → [取数路径](server/lead-paths.mjs)与[同源比较](server/lead-comparison.mjs)。共用原应用授权和分析回执。`view=lead-checks` 先按问题分页，复用同一比较函数。`resume --checks` 合并前复验共享目录版本。`handoff --checks` 复用其逐题统计，用 `withIndex=1` 对齐完整回执清单。应用[全段核对](adapters/project/lead-scan.mjs)通过 `span=4` 连读原页码，按同一版本统计并复验 | [按问题接续](tests/project-lead-checks.test.mjs)、[双端](tests/project-handoff.test.mjs)、[来源](tests/lead-paths.test.mjs) |
| [带回项目材料](scripts/项目分析接入.md#把本轮工作交回项目) | [本地选取](adapters/project/capture.mjs) → [服务端批量接收](server/agent-capture.mjs) → [已有收件与收录](server/agent-memory.mjs) → 项目接续 | 重用 `project_inbox`，一次核对授权与项目版本并整组写入。写入方只能读本应用回执。收录与共享读取独立授权。[集成测试](tests/project-capture.test.mjs) |
| 项目决定目录 | [决定查询](server/agent-project-index.mjs) → [当前手记与订正](server/project-lineage.mjs) + [同题分析](server/analysis-questions.mjs) | 独立授权，按项目编号读取本段及项目级共享人工决定。按手记当前版分页，证据失效时只显示待核对。旧版上下文仍只取近期五条 |
| 单条约定的依据 | [追溯](server/review-trace.mjs) → [共享复核材料与精确手记](server/agent-projects.mjs) + [关联分析](server/decision-review.mjs) | 选择单个约定，复用全部比较。返回前共同核验项目、手记、跟进、分析版本及授权。见[单项测试](tests/review-trace.test.mjs)与[关联分析测试](tests/decision-review.test.mjs)。 |
| 域内待看清单 | [读者处理状态](adapters/project/review-inbox.mjs) → [共享变化](adapters/project/review-changes.mjs) → [当前简报](adapters/project/review-daily.mjs) | [可选本机存储](adapters/project/review-local.mjs)仅保存签名进度，乐观并发检查。复核目录补充天数目标与配对缺口，沿用原授权和材料。见 [生命周期验证](tests/review-inbox.test.mjs)。 |
| 每日实验简报 | [域内简报](adapters/project/review-daily.mjs) → [一次完整读取](adapters/project/review-changes.mjs) → [按版本读取材料](adapters/project/client.mjs) | 预览按风险、订正、人工前提、可复核和等待排序。结束前核对目录版本与时效。只有宿主持有检查点，不在流策部署调度或发送任务。 |
| 复核变化 | [可选的本地比较](adapters/project/review-changes.mjs) → [复核清单](server/review-brief.mjs) | 显式 track=1 返回按业务含义分开的摘要。宿主保管检查点，每轮核验当前授权和所有页。引用仍用严格的单项目版本。 |
| 跨项目复核清单 | [清单查询](server/review-brief.mjs) → [项目复核读取](server/agent-projects.mjs) | 仅扫描获准在跑项目，先筛掉无共享待办或假设的项目，逐项复用材料版本。交付前在一次 SQLite 查询里核验本页权限和证据。 |
| 共享复核材料 | [项目读取](server/agent-projects.mjs) → [实验复核](server/experiment-review.mjs) → [确定性草稿](server/review-draft.mjs) | 自托管专用应用按当前共享约定读取。重用个人草稿的计算和文字，返回前复查项目、授权、核查来源及跟进。无个人事件读写。 |
| 复核草稿 | [实验复核](server/experiment-review.mjs) → [确定性草稿](server/review-draft.mjs) → [个人事件](server/review-events.mjs) | 只在已有复核通过时保留主指标数字、比较序号和风险。事件和快照一起写入，不新增后台轮询或模型。读取时重验原作者、来源和当前约定 |
| 带入编辑 | [预览](dist/project-reviews.js) → [文档编辑](dist/project-writer.js) → [同一快照标识](dist/project-docs.js) | 触发时和重算版分开。仅当前可比版能带入。暂存按标签页、公司、用户和项目隔离，显式保存后走已有项目文档流程 |
| 上期经验 | [显式承接](server/project-lineage.mjs) → [分组排序](server/project-handover.mjs) → [建项和写方案](dist/project-handover.js) | 一次查询按类别交错分页，终态跟进不作为待办。历史分析适用范围优先真实引用，配置仅作补充。私密、脱离和撤权记录不能作为跨期桥梁 |
| 引用影响 | [方向与确切版本](server/project-lineage.mjs) → [查去向](server/project-impact.mjs) → [统一面板](dist/project-impact.js) | 项目关系、文档引用、正文的本期版本链接是三种不同依据。跨期只沿未关闭的明确引用继续。原件和处理结果分别展示 |
| 独立应用 | [只读路由](server/agent-projects.mjs) → [授权裁剪](server/agent-evidence.mjs) → [客户端](adapters/project/client.mjs) | 与人共用业务查询，新增权限单独申请。对应用只给获批范围，不开放个人草稿、跟进正文或已存周报 |

模块进入 Node 与 Worker 构建，沿用 `0037` 数据库。检验新入口用 [主指标草稿](tests/review-draft.test.mjs)、[引用影响](tests/project-impact.test.mjs)、[长链和分页](tests/project-history-scale.test.mjs)、[独立应用](tests/agent-evidence.test.mjs)。部署与演练见[从复核到下一期](scripts/项目承接与复核.md)。

## 项目空间 V2

[手记更新](dist/project-sync.js)在同一浏览器、账号与公司之间转发项目编号。自托管用 BroadcastChannel，演练复用浏览器已有的存储变化。只发送失效通知。目录、脉络、手记、摘录和引用仍由接收端各自授权读取。切页释放订阅，重查只走本地问答分支。

[对话手记](dist/project-journal.js)只识别用户输入并提供本地预览。[项目对话](dist/project-chat.js)在模型分流前处理预览，用户确认后复用 `FlowMemoryStore` 与手记的版本检查。变更指令、IM 线索与助理答复各有独立路径。手记预览不提交建议，也不把确认的文字混进模型历史。

[复核引用规则](dist/memory-proof.js)对服务端工作区已有的 `reportReferences` 校验项目内版本及分段。[复核界面](dist/project-proof.js)复用原报告的明细渲染和链接。复核时的 `verificationRef` 指向引用 ID 和当时时间，保留必要范围及内容变化标记，不保存第二份原始实验数据。有效性由需求版本和服务端对原引用的校验保障，短标记只用于展示变化。

[类似项目回查](dist/memory-lessons.js)按已知版位、业务类别、主指标和提问中的主题选择候选，复用[记忆读取层](dist/memory-store.js)在同一个数据库快照校验目标和来源的共享权限。正文及查询词留在当前工作台，批量请求只发送项目编号。按需求版本匹配后在本地合并人工结论、实验决策和手记的限长摘录，结果只读。

[文档摘录规则](dist/memory-extract.js)供前端、SQLite 和 Worker 共用。[文档整理区](dist/project-extract.js)按需读取当前版本已关联的手记，复用跟进表单和手记命令。[服务端](server/project-memory.mjs)在需求版本、文档版本、行号、类型和原文均吻合时才允许摘录。写入时在同一可见范围内去重，按手记最新状态检测，不以浏览器的短标记作为写入凭据。文档链接可带版本号，用于从手记、跟进和助理草稿复查出处。

[状态记录](dist/project-transitions.js)复用需求时间线的两种状态日志格式。仅在当前项目内，操作人、精确时刻、来源、状态前后值和取数截止日唯一匹配时，将已确认建议与操作记录合成一条脉络，保留原始日志、处理记录和手记版本入口。缺页、无权限或匹配不唯一时不推断关联。

[脉络规则](dist/memory-story.js)把项目可读记录按北京时间的发生日期投影到[项目脉络](dist/project-story.js)。`ProjectContext.story` 从现有工作区和手记分页取数，回顾只查已处理建议中的生效项。提问与草稿复用同一套筛选，来源链接由工作台生成。原变更与排期保留在 `#projects/<编号>/history/changes`。回归见 `tests/project-story.test.mjs` 和 `.github/qa/project-story.cjs`。

[如流桥接](adapters/infoflow/bridge.mjs)仅解析授权的显式命令。其他集成复用[服务端线索协议](server/agent-memory.mjs)。[核对弹窗](dist/project-intake.js)读取待处理摘要，[项目接入](dist/project-inbox.js)复用授权和按项目的计数。线索和变更建议分开处理。确认收录时，手记、审计与回执在同一数据库事务提交。`0031_project_inbox.sql` 负责待收录数据及撤权、私密、删除触发器。升级时验证 `tests/project-agent.test.mjs`、`.github/qa/project-inbox.cjs` 与 `.github/qa/project-memory.cjs`。

[项目路由与页面](dist/project-space.js)使用 `#projects/<需求编号>/<栏目>`，文档可追加文档 ID。复用[项目进展](dist/project-progress.js)、[实验摘要](dist/experiment-summary.js)、原有实验报告、会议反馈与需求编辑器。维持同一组需求及权限边界。

[文档引用](dist/project-citations.js)只核对当前项目内的版本链接和反馈跟进。复用项目记忆的 `view=versions` 查询，不读外链、其他需求或手记内容。显示状态依赖当前可见版本，未写进 Markdown。测试见[引用规则](tests/project-citations.test.mjs)与[文档核对](.github/qa/project-citations.cjs)。

[编辑器](dist/project-writer.js)将可选的 `projectDocs` 写入需求，并通过原工作区版本检查持久化。[文档结构校验](dist/project-docs.js)在浏览器、Node 和 Worker 共用。首页精简投影省略正文，受限成员接口沿用原字段白名单。测试见[接口](tests/project-space.test.mjs)与[浏览器走查](.github/qa/project-space.cjs)。

「用当前结果写分析」复用 `referenceSummary` 并写入项目文档草稿，项目卡使用同一概览的对比数据。选组与上次查看的快照仅保留在当前页面内存，按公司、用户、需求、分段及配置核对。保存的 Markdown 记录取数口径及当时结果，不随数据刷新。草稿使用当前标签页的 sessionStorage，正式文档沿用需求保存。跟进复用 feedback 的可选 `sourceDoc: {id,version}` 关联文档，沿用同一项目可见范围，文档更新后在入口标注版本变化。

[项目记忆](dist/memory-panel.js)管理概览输入、来源、版本与复核。[共享命令](dist/memory-model.js)校验操作和版本。[读取层](dist/memory-store.js)在演练时使用浏览器本机副本，正式环境经 [workbenchApi](server/member-access.mjs) 校验当前公司管理权限，交给 [projectMemoryApi](server/project-memory.mjs) 读写独立日志。目录可见行合并读取，不逐项目加载正文。

[问答和草稿](dist/memory-context.js)从原始记录、任务、当前分段实验和文档整理项目简报。使用同一套 [来源链接](dist/memory-evidence.js) 定位手记、已保存文档和跟进。转文档前，`view=versions` 在一个 SQLite 读取快照中核对可见项目、被引用的手记和跟进。窗口通知用于及时提示，其他设备的变更以服务端复核为准。

[项目上下文](dist/memory-context.js)按需组织当前用户可读的项目文档、实验概览、建议、跟进和手记。[本地查阅](dist/memory-evidence.js)处理关键词、明确的来源匹配与窗口说明。不会把回答回写为人工手记。新领域差异优先维护在现有取数适配器和 IM 连接器中。

## 项目助理

[收件箱](dist/project-inbox.js)和[变更识别](dist/agent-intent.js)共用[建议协议](server/agent.mjs)。[如流桥接](adapters/infoflow/bridge.mjs)是可选的公司侧进程，核心服务不导入 SDK。应用只在自托管端通过受限服务路由提交建议。用户确认经 member-access 和 workspaceApi，版本校验与回执和业务修改同事务提交。服务端和实验配置表单共用[分段模型](dist/segment-model.js)。参考[接入说明](scripts/项目助理.md)、[跨公司回归](tests/project-agent.test.mjs)和[浏览器验收](.github/qa/project-inbox.cjs)。

## 两个运行入口

| 层次 | 公司自托管 | Sites 工作台 |
| --- | --- | --- |
| 前端 | [页面和脚本顺序](dist/index.html)，[资源处理](scripts/web-assets.mjs) | 同一套前端源码，构建时打入 Worker |
| 服务 | [Node 24 HTTP 服务](server/local.mjs)，[本机登录或公司身份](server/local-auth.mjs) | [构建脚本](scripts/build-worker.mjs) 生成 Worker 的 fetch 和 scheduled 入口 |
| 数据 | [SQLite 封装](server/sqlite.mjs)，数据库位于 `DATA_DIR` | D1 绑定 `DB` |
| 共用路径 | [请求与成员范围](server/member-access.mjs) → [工作区 API](server/api.mjs) | 共用 API 和 [SQL 迁移](drizzle/)，部署环境及数据库各自独立 |

自托管的公司策略、集成导入、身份代理有专用入口。改路由时核对两端实际注册范围。公开体验版另有独立的部署和模拟数据，不能用它验证公司登录或生产取数。

## 从一个动作追到数据

**保存需求。** [app.js](dist/app.js) 组织表单和页面，[database.js](dist/database.js) 处理读写、版本和恢复。服务端先核对身份、公司和可见性，再校验工作区变更。批量写使用工作区版本，单条需求可使用需求版本。遇到冲突要保留用户输入并重读最新记录，避免用旧快照覆盖别人的修改。写入时还需考虑 [审计](server/audit.mjs)、[SID 分页存储](server/sid-storage.mjs) 和实验配置版本。

**调整实验。** [segments.js](dist/segments.js) 维护表单、分段快照和首日规则。保存事务登记取数配置，服务端 [experiment-sources.mjs](server/experiment-sources.mjs) 在事务外按租约调用已登记适配器，结果进入 `experiment_days`。读取时按公司、需求、分段和当前配置版本定位，检查可见性。页面重读由 [experiment-refresh.js](dist/experiment-refresh.js) 协调。修改日期、版位或分组时，一起核对首日计算、历史快照、调度水位和摘要。

**看数与引用。** 工作区数据从手填、日报和 SID 记录读取，外部结果从 `/api/experiment-data` 读取。普通实验与 DID 共用报告组件，但样本窗口不同。浏览器侧 [概览](dist/segment-overview.js) 与服务端 `segmentOverviews` 分别聚合，需用同一夹具核对。首页、实验目录、需求池共用 [摘要](dist/experiment-summary.js)。[引用](dist/report-reference.js) 将当时的筛选、日期和数值带进跟进与工作报告。

## 按任务找文件

下表中的测试文件均在 [tests](tests/) 下，可用 `node --test tests/experiment-consistency.test.mjs` 这样的命令单独运行。

| 任务 | 主要入口 | 建议先跑 |
| --- | --- | --- |
| 需求、筛选、甘特图、时间线 | [需求池](dist/pool.js)、[筛选](dist/pool-filters.js)、[排期](dist/workflow.js)、[拖拽](dist/drag.js)、[时间线](dist/demand-timeline.js) | [排期](tests/review-planning.test.mjs)、[时间线](tests/demand-timeline.test.mjs)、[工作日](tests/workday-boundaries.test.mjs) |
| 分组、普通实验、DID | [实验页](dist/experiments.js)、[指标](dist/group-report.js)、[DID](dist/did.js)、[自定义对照](dist/manual-tracking.js) | [分段](tests/experiment-integrity.test.mjs)、[一致性](tests/experiment-consistency.test.mjs)、[生命周期](tests/experiment-lifecycle.test.mjs) |
| 报告筛选和 Excel 导出 | [日期](dist/report-dates.js)、[分流与逐日核对](dist/report-review.js)、[实验明细与对比](dist/report-data.js)、[看板](dist/data-board.js)、[工作簿](dist/sheet-export.js) | [导出与重访](tests/report-data.test.mjs)、[跨页取数](tests/experiment-sources.test.mjs) |
| 外部数据与调度 | [报告](dist/experiment-report.js)、[数据管理](dist/data-admin.js)、[调度](dist/scheduling.js)、[适配器协议](scripts/实验数据源.md) | [取数](tests/experiment-sources.test.mjs)、[刷新](tests/experiment-refresh.test.mjs)、[外部 DID](tests/external-did.test.mjs) |
| 首页、日会、日报与周报 | [首页](dist/home.js)、[项目进展](dist/project-progress.js)、[日会](dist/standup.js)、[需求日报](dist/demand-daily.js)、[报告与历史](dist/reports.js) | [首页引用](tests/home-citation.test.mjs)、[项目跟进](tests/home-inbox.test.mjs)、[报告](tests/reports-workflow.test.mjs)、[快照](tests/report-snapshot-storage.test.mjs) |
| 收入、看板与公司数据 | [经营数据](dist/revenue.js)、[探索器](dist/board-explorer.js)、[Hive 查询](server/hive-board.mjs)、[集成导入](server/ingest.mjs) | [经营口径](tests/revenue-readout.test.mjs)、[数据集](tests/hive-board.test.mjs)、[容量](tests/ingest-capacity.test.mjs) |
| 成员、权限与公司策略 | [角色](dist/team-policy.js)、[授权](server/team-access.mjs)、[可见性](server/visibility.mjs)、[公司策略](server/company-policy.mjs) | [普通成员](tests/member-api.test.mjs)、[隐私](tests/demand-privacy.test.mjs)、[接入契约](tests/company-access-validation.test.mjs) |
| 工作助理与 IM | [助理](dist/assistant.js)、[模型](server/assistant-ai.mjs)、[机器人](server/assistant-im.mjs) | [规则](tests/assistant-rules.test.mjs)、[模型](tests/assistant-ai.test.mjs)、[机器人](tests/assistant-im.test.mjs) |
| 数据恢复与多人编辑 | [工作区](server/api.mjs)、[恢复](server/restore.mjs)、[迁移](drizzle/) | [协作](tests/collaboration-flow.test.mjs)、[恢复](tests/backup-restore.test.mjs)、[SID 恢复](tests/sid-restore.test.mjs) |

## 新增文件容易漏掉的地方

- 前端使用普通脚本及全局函数。先确认 [页面加载顺序](dist/index.html)，再检查 [资源分组](scripts/web-assets.mjs) 和测试中独立加载脚本的场景。
- [Worker 构建](scripts/build-worker.mjs) 按模块清单拼接并处理导入行。检查新模块的顺序、跨文件同名声明和 Node 专用依赖，再对输出执行 `node --check dist/server/index.js`。
- [部署清单](.dockerignore) 默认排除所有文件。[打包程序](scripts/package.mjs) 和 Docker 按 [逐项清单](scripts/release-files.mjs) 选取文件。新增运行文件、SQL 迁移、随包测试时补齐清单，再从解压目录复测。仓库协作文档和内部配置无需加入运行包。
- 修改持久化结构时以新迁移承接老数据，在 [升级演练](.github/upgrade-check.mjs) 覆盖旧版本读写。公司专有扩展优先查阅 [策略接入](scripts/公司策略接入.md) 和 [数据源协议](scripts/实验数据源.md)。
