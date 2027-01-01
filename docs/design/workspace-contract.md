# #44 前端与服务端联调

[协作约定](../../CONTRIBUTING.md#前后端协作约定) · [联合验收路径](one-project.md) · [SDK 返回样例](workspace-samples.json) · [讨论与进度](https://github.com/Rexhu002/flux-demand/issues/44)

## 接手顺序

**当前任务**　见 [AGY 全站审计与体验优化](agy-workspace-audit.md)。从包含 [#54 合并提交](https://github.com/Rexhu002/flux-demand/commit/2b254ae6bfe9f1e92853d1a9ceb4e305802080ed) 的最新主干起步，先用模拟项目验证用户路径。核对当前选择时用下方[两路有效线索核对](#两路有效线索核对)，不把原始问题清单当成筛选后的报告。

### 前期集成记录

以下分支已完成当时的交接，保留作历史对照。

1. [开工通知](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141637690)采用 [#45 合入后的 main](https://github.com/Rexhu002/flux-demand/commit/1604d14214d7cd9a1105b493bd9cc3f7c7006862)，已含 #42 的联调修复与 #43 的应用代码。实际开工前核对最新 main，在 #44 登记实际起点、分支和文件范围。
2. [AGY 已确认分工、应用起点与展示边界](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141350055)。[bbec9ff](https://github.com/Rexhu002/flux-demand/commit/bbec9ff84403384ab737b202a82c023f24755022) 与 [8b019f5](https://github.com/Rexhu002/flux-demand/commit/8b019f5ebe301874d8a52891ac8d8d8c4b680769) 均已推送，作为只读对照。两者改动重叠在 `dist/project-writer.js` 和 `dist/project-space.css`。由 AGY 在唯一前端集成分支选择性移植，不直接合入旧分支。候选项包括 PRD 面板、探索分析、路由切换时关闭弹窗、清理缓存与主题适配。各分支的验证结论只适用于对应提交。
3. AGY 负责项目空间的对话、表格、周报串联，PRD 修订、版本对比恢复、实验引用核对与 Playwright。重点协调 `dist/project-writer.js`、`dist/project-space.js`。Codex 负责 `server/`、`drizzle/`、`adapters/`、`dist/experiment-core.js` 等共用能力。发布清单由发布维护者协调。

4. [#44 本轮修复认领](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8176377937)由 Codex 在独立联合分支接续 #46 至 #49。AGY 原分支保留。[联合维护记录](../maintenance/workspace-integration.md)说明本轮文件与验收边界。

## 现有接口与可复验样例

在含本资料的完整源码检出中使用 Node.js 24。第一条用 [SDK](../../adapters/workspace/client.mjs) 调用内存库上的真实服务端逻辑并断言恢复前后结果一致。第二条跑工作区专项。第三条可在应用基线上本机交互终端单独运行，使用临时模拟项目。保持临时登录信息在本机。

```sh
node tools/workspace-examples.mjs --check
node --test tests/workspace-*.test.mjs
node tools/project-rehearsal.mjs --workspace --serve
```

[JSON](workspace-samples.json) 按方法和场景索引，只保留渲染所需的返回片段。原型演示两路有效线索核对，SDK 样例只验证分段内消耗分析与日期操作。合成数据、替代日期和数据版本占位符仅供展示，不含可提交的审批或复核凭证。接口变化时用 [生成器](../../tools/workspace-examples.mjs) 输出到临时文件，核对差异与敏感信息后同步样例和测试，勿把真实业务回包提交到仓库。

| 方法 | 样例与使用约定 |
| --- | --- |
| `checkPrdAnalyses({projectId})` | 四个案例分别摘取一次返回的 `items[0]`。按 `next` 继续取页，携带首屏 `revision`。按目标文档及版本汇总。仅在核对完毕、非空且全部 `current` 时称「已是最新」。分别呈现 `changed`（有更新）、`waiting`（等数据）、`manual`（人工核对）的数量和原因。空、未知、部分失败或版本变化都不能称最新 |
| `reviewPrdAnalysis(item.review)` | 使用当前 `changed` 条目的真实定位信息。遍历 `comparison.ranges[]`，每项的 `before` 和 `after` 是多行**字符串**。区分 `default` 与 `exploratory`，按纯文本显示 |
| `previewPrd(input)` | `replace`、`restore`、`refresh` 的 `preview.body` 是字符串，`preview.diff` 是**对象**。其中 `removed`、`added` 是字符串，`removedLines`、`addedLines` 是行数。检查 `truncated`。只读预览不自动写入。本人确认后沿用原输入、匹配的 approval 与稳定 eventId。409 留草稿，重新核对 |
| `analyzeExperiment({projectId, selection})` | 普通默认读 `analysis.coverage`。探索读 `analysis.selectedCoverage`，同时保留 `analysis.defaultAnalysis`。DID 分开核对 `baselineDays` 和干预后 `pairedDays`。样例中干预后虽满 3 天，缺基线仍为 `waiting`。零值正常显示，`allocation: unknown` 时不从曝光反推入组 |

## 跨会话找回个人周报

[联合复验](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8174979057)发现临时周报和手写补充随页面关闭而消失。联合分支已在项目「实验与分析」接入显式保存和重开。[输入和回看示例](../../scripts/workspace-v3.md#保存和核对个人实验周报) · [脱敏结果](workspace-samples.json) 的 `saveAnalysisDraft` 项。

1. 用户点击「保存到我的草稿」时，取生成这一份草稿时的完整 `analyzeExperiment` 返回。草稿创建及用户确认接受更新时都保留 `projectId`、`projectVersion`、`selection`、`analysis`、`markdown`。不能从当前筛选栏、另一次试算或手工拼出的数据替代。只改日期、方法、版位或组也可能产生探索范围，以 `analysis.state === 'exploratory'` 为准。
2. 仅在 `typeof client.saveAnalysisDraft === 'function'` 时提供保存。调用 `client.saveAnalysisDraft({report, draft: note, eventId})`。每次本人确认创建一个编号，同一次请求重试保持内容和编号。成功只返回会话编号、版本和重试标识。不要自动发布到项目，不要在后台调用模型。
3. 按项目使用 `listAnalysisDrafts({projectId, limit: 5, offset: 0})` 找回本人未归档周报。按首条保存依据定位，手动改名仍能找回。用 `resumeThread({id,before:2,limit:1})` 取首条。若 `turns[0]?.evidence?.kind === 'analysisDraft'`，从 `evidence.markdown` 和 `evidence.analysis` 读当时依据，从 `thread.work.draft` 读可编辑的个人判断。只用转义文本或安全的 Markdown 展示。改字复用 `updateThread` 和当前会话版本。
4. `live.draftCheck.state` 为 `changed` 时，保留原稿，另列 `live.draftCheck.markdown`。原日期若随完整日向前推进，文案写「同口径有新数据」。`scope_changed`、`waiting`、`unavailable` 或无法核对时不显示「更新为最新」按钮。切换公司、账号或被撤权后清空旧界面，丢弃迟到响应。遇到 409 保留手写补充，重新核对后由本人决定。

联调时让默认 3 天、排除后 2 天共享同一个项目。保存后关闭，改变一天的模拟观测再从同公司本人账号打开。旧值、两套覆盖和补充都应保留。切段后不能将新段解释为旧段的订正。运行 `node tools/workspace-examples.mjs --check` 核对可渲染的五种状态。

## 实验卡片的数值验收

按[服务端比较结构](../../server/review-draft.mjs)读取 `analysis.summary.comparisons[]`。`control` 和 `treatment` 是各角色内从 1 开始的组序号。名称用当前结果的 `groupOptions` 按 `role`、`index` 匹配，缺名称时显示角色和序号。两列指标按分析方法读取。`relative` 已是百分数，保留真实的 0，空值显示不可比。

| SDK 样例 | 数值字段 | 渲染断言 |
| --- | --- | --- |
| ordinary | `controlValue`、`treatmentValue` | 对照 18 元、实验 27 元、+50% |
| exploratory | 与该次分析方法一致，本例是普通实验 | 排除一天后，对照 12 元、实验 21 元、+75% |
| did | `reference`、`effect` | 推算日均 6 元、净变化 0 元、相对净变化 0% |

[归档版核对记录](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141454786)中三种情形的涨幅正常，两列都误显为 1。集成时同时断言组别、两列数值与涨幅。刷新引用时沿用 `reviewPrdAnalysis(item.review)` 返回的 `target.reviewKey`。试算结果与写入预览的 `dataVersion` 不一致时先重新核对，再让用户确认。

## 两路有效线索核对

可选的只读 `await ws.leadChecks({projectId: 1001})` 按项目当前段的普通实验列问题，使用现有管理授权。旧 SDK 继续走 `compareLeads`。本次无必改页面。新入口只反映源回执原范围。**不可用问题摘要替代用户当前筛选后的实验表或周报**。

```js
const {items, next, revision} = await ws.leadChecks({projectId: 1001});
const issue = items.find(i => i.state === 'different');
if (issue) {
  const receipts = issue.sources.map(s => s.receipt);
  const result = await ws.compareLeads({report, question: issue.question.id, receipts});
}
```

模拟样例的 `issue.original` 含三天、三处差异，`examplePair` 的两侧有效 CPA 涨幅为 −5.5% 与 +26%。真实范围按返回值，不能写死方向或天数。`choose` 不替用户选来源，`waiting` 保留水位。更多结果用 `ws.leadChecks({projectId: 1001, page: next, revision})`。`409` 时重读本题，禁止复用旧数字。详见[读端范围与状态](../../scripts/双端联调.md#从项目编号查本段差异)。

`issue.recentChange` 可选。`issue.original.firstChange` 表示两路当前的首处差异，`issue.recentChange.firstChange` 表示同一路前后变化。后者用 `issue.sources[issue.recentChange.sourceIndex]` 找到来源，用 `examplePair.beforePct` 和 `afterPct` 显示该路同一实验组相对对照组的有效 CPA 涨幅，缺基数时留空。若为 `unavailable` 则仅显示 `message`。旧服务可省略整个字段。重开比较始终用当前 `issue.sources`。详见[订正记录](../../scripts/双端联调.md#如何看出哪一路改了数)。

在已有普通实验报告上调用一次 `await ws.compareLeads({report})`。`report` 为 `ws.analyzeExperiment` 的返回值。新版 SDK 自动给报告带上公司标识。跨公司或无标识的旧报告请先在原公司重开。沿用项目、起止日和排除日，仅传编号和筛选参数。返回后再核对项目版本、分段、版位、分组和配对天数。也可用 `ws.compareLeads({projectId:1})` 直接检查两份回执的原范围。两者均为只读操作。

- 先显示来源和水位。`choose` 时可从同题 `sources` 选两条，以 `receipts:[left.receipt,right.receipt]` 固定左右顺序。不要根据涨幅选回执。
- `original` 留在原范围。仅当有 `exploration` 时，另列临时选择。用 `pairs[].leftPct/rightPct` 显示有效 CPA 的相对变化，`changes` 定位日期和实验臂。`null` 不显示成 0。两路一致仅代表指定字段逐日相符。
- `waiting`、`needs_review`、`not_comparable` 时显示 `message` 与可用来源，不补数字。`scope_mismatch`、409 或 422 时重新检查报告与回执。数据源撤权或切段后丢弃旧结果。旧部署不支持该查询时仍可照常看原报告。
- 此接口核对同范围的两份分析回执。没有核实两路上游独立、没有核验报告自身的每项数据。本人可以点「连同两路依据写周报」，核对后主动保存。原选择和两条引用随个人草稿留存，回看和复制时重新核对。当前不自动将结果写入文档、决定、复核或模型上下文。

[模拟返回值节选](lead-comparison-sample.json)使用推荐卡排序，日期固定在模拟库。运行 `node tools/lead-comparison-sample.mjs --check`。构建 Worker 后可加 `--worker` 复测同源权限。联合版本可加 `--draft`，验证保存个人周报、重启、恢复原选择、订正后拒绝旧回执及保留手写内容。接口只保存两条索引。重开时查 `live.leadCheck`，只有 `current` 可使用其 `comparison`。`needs_review` 保留实验原稿和补充，隐藏旧的线索数值，不自动改用新回执。完整条件见[线索接口](../../adapters/project/lead-review.md#同一问题的两路回执)。

### 可选的取数路径说明

沿用 `ws.compareLeads`。未配置的部署与上面的原样例一致。登记后返回[模拟字段](lead-source-sample.json)中的 `lineage.check`（JSON 的 `check` 项）。`agent` 和 `code` 两项仅供部署演练。执行 `node tools/lead-comparison-sample.mjs --registered --worker --draft --check` 验证与授权 Agent 读取结果相同，先构建 Worker。

- AGY 可继续显示 `lineage.message` 和顶层 `message`。`check.routes` 与 `sources` 同序，允许单侧为空，`check.dataThrough` 是两侧较早水位，未知留空。未登记沿用已有文案。`independence` 始终是 `unknown`。
- `not_comparable / lead_rules`、`needs_review / lead_registration` 走现有无数值分支。即使有 `matched` 也只表示当期逐日基础量一致。两端读到同一份结果时仍可有两路差异。
- [核对单](../../scripts/双端联调.md)仅由获准的自托管客户端使用。网页仍走同源登录，无需向浏览器下发服务令牌、注册信息或新增一套流程。

## 共享选择与验收目标

下列规则已纳入[联合演练](../../.github/qa/project-explorer.cjs)。沿用[分析选择校验](../../server/workspace-analysis.mjs)、[对话入口](../../dist/project-experiment-turn.js)与[报告日期组件](../../dist/report-dates.js)。用已有授权的同源客户端，无需新增一套筛选 API 或共享管理员身份。

```js
// 已授权客户端，合成项目 1。原型的 12/09–12/11 对应测试的 01/05–01/07。
const input = {projectId: 1, selection: {method: 'ordinary'}}
const initial = await client.analyzeExperiment(input)
const filtered = await client.analyzeExperiment({
  projectId: input.projectId,
  selection: {...initial.selection, excluded: ['2025-01-06']}
})
const restored = await client.analyzeExperiment({
  projectId: input.projectId,
  selection: {...filtered.selection, excluded: filtered.selection.excluded.filter(d => d !== '2025-01-06')}
})
```

- 本人当前页面按公司、用户、项目、分段隔离。以服务端返回的 `selection` 为准，保留方法、指标、来源、版位、组、窗口与排除日。日期起止成对，组沿用 `arm-N` 和适用的 `armVersion`，不拿 SID 代替组。切段或组定义变化后重验。仅撤销本次排除，其他条件保留。
- 对话排除中间一天，表格同步 3 → 2 天并标探索。表格恢复后对话和周报引用 3 天。对话与表格共用一次选择更新，丢弃过期请求结果。周报引用选定时的范围、版本与证据，后续订正标待核对并保留用户文字。历史证据不随临时筛选改写。
- 此处只读取已有结果。后台复核继续使用原确认条件。临时选择不自动传播到另一客户端、项目共享记忆或模型。跨端接续使用授权后明确保存的引用。
- 涨红跌绿配箭头与正负号。CPA 另写「成本下降（正向）」或「成本上升（风险）」。日历跟进写「3 天后（MM-DD）」，实验复核写「满 3 个完整配对日」。

## 只给项目编号换会话

Web 上照常记录共享手记、人工复核假设、把待办转为跟进。无需复制会话或另写交接。自托管的 Codex / AGY 可按[接入说明](../../scripts/项目分析接入.md#只给项目编号接着做)读取同一批记录。

```js
const current = await client.resume('1001')
const withHistory = await client.resume('1001', {includePrevious:true})
```

- 首次只读本期共享记录。核对 `demandVersion` 和 `segment` 后，先看阻塞、决定和未结事项，再看假设及复核方向。仅保留最近一条进展。`counts` 统计完整索引，`next` 非空时还有记录。`needs_review` 只说明需要重新核对，不能恢复旧正文。
- 前期仅在主动选择、有明确关联且授权允许时另列于 `earlier`。前期反例不能直接推断本期。若前期被修订或本期被改动，客户端丢弃拼接结果，收到 409 时从第一页重新读取。
- 这是部署侧应用接口。无需给浏览器传应用凭据，也不增加页面写入。权限列表可将 `project.decisions.read` 标为「查找共享决定」，`project.resume.read` 标为「读取项目待办与复核记录」。名称留给前端统一维护。
- 可在无凭据环境运行 `node adapters/project/check.mjs --resume`，核对模拟项目「推荐卡排序」的阻塞、决定、待办、反例和最新进展。个人草稿、反馈正文、未确认的群消息不进入结果。

## 从本轮工作带回候选

用户在 Codex 或 AGY 写方案、跑分析、讨论风险后，可以由宿主就地选取一至四条短句。使用[接入说明](../../scripts/项目分析接入.md#把本轮工作交回项目)里的独立应用和部署侧 Node 客户端。浏览器继续用登录用户的「项目记忆 → 待收录」。无需新增收件页或在前端保管令牌。

```js
const basis = await reader.resume('1001')
const draft = await writer.prepareCapture('1001', {
  demandId:'1001', type:'discussion', basis,
  risk:'归因延迟可能影响线索完整性', next:'按版位核对未匹配的线索'
})
// 先让用户核对 draft.title、segment 和 parts。获准发送后执行下一行。
const receipt = await writer.submitCapture('1001', draft)
```

1. 预览只读取项目表头。已读版本可用 `basis` 核对，项目变化或切段后须重新确认。发送只带所选短句和版本、来源校验信息。一起提交，逐条人工核对。
2. `writer.captureStatus('1001', receipt.ref)` 只读本应用的处理回执。`scope: "intake_only"` 下的 `accepted` 只表示当时收录，不能由回执恢复已撤回或改写的正文。
3. 管理员改写风险并收录，忽略建议。另一个有权限的宿主重新 `resume`，只能看到收录版本。下为该条目的字段节选，`tag` 是供人核对的短标识，不能用来取数或授权。

```json
{"state":"recorded","category":"hypothesis","generated":true,"text":"复核最近一天是否有归因延迟","capture":{"type":"discussion","slot":"risk","tag":"a43db95602e6","editedAtIntake":true}}
```

收录后仍标为 AI 推断、待验证。指定 `next` 不会创建跟进，提到放量不会执行操作。用 `node adapters/project/check.mjs --capture` 在隔离环境验证。浏览器实测见[项目交回用例](../../.github/qa/project-capture.cjs)。

## 缺口与安全降级

[单项目问题目录](../../scripts/项目分析接入.md#页面怎样识别分析来源停用)的服务端可选返回片段如下。适用 `GET /api/agent/v1/analysis-results?view=questions&demandId=1001`，与上方个人 Workspace 的 `analyzeExperiment` 分开。

```json
{"enabled":false,"items":[],"next":null,"sourceState":"disabled"}
```

展示时先校验公司、项目与请求仍有效，在普通空态隐藏逻辑前判断 `sourceState === "disabled"`。只有收到这个明确标记才原位显示「分析来源已停用」。明确从未启用时可隐藏。撤权、切换公司或旧服务无法判定时清除旧展示和缓存，必要时给中性提示，不能用空列表或本地历史推断接入情况。项目不可见时一并移除项目内容。
