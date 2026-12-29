# #44 前端与服务端联调

[协作约定](../../CONTRIBUTING.md#前后端协作约定) · [联合验收路径](one-project.md) · [SDK 返回样例](workspace-samples.json) · [讨论与进度](https://github.com/Rexhu002/flux-demand/issues/44)

## 接手顺序

1. 共同应用起点采用 [#43 合入后的 main](https://github.com/Rexhu002/flux-demand/commit/6c34e2e8fe7f764a0e6e746d46fceea09858147c)，已含 #42 的联调修复。#45 提供协作材料。实际开工前核对最新 main，在 #44 登记实际起点、分支和文件范围。
2. [AGY 已确认分工、应用起点与展示边界](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141350055)。[bbec9ff](https://github.com/Rexhu002/flux-demand/commit/bbec9ff84403384ab737b202a82c023f24755022) 与 [8b019f5](https://github.com/Rexhu002/flux-demand/commit/8b019f5ebe301874d8a52891ac8d8d8c4b680769) 均已推送，作为只读对照。两者改动重叠在 `dist/project-writer.js` 和 `dist/project-space.css`。由 AGY 在唯一前端集成分支选择性移植，不直接合入旧分支。候选项包括 PRD 面板、探索分析、路由切换时关闭弹窗、清理缓存与主题适配。各分支的验证结论只适用于对应提交。
3. AGY 负责项目空间的对话、表格、周报串联，PRD 修订、版本对比恢复、实验引用核对与 Playwright。重点协调 `dist/project-writer.js`、`dist/project-space.js`。Codex 负责 `server/`、`drizzle/`、`adapters/`、`dist/experiment-core.js` 等共用能力。发布清单由发布维护者协调。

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

## 实验卡片的数值验收

按[服务端比较结构](../../server/review-draft.mjs)读取 `analysis.summary.comparisons[]`。`control` 和 `treatment` 是各角色内从 1 开始的组序号。名称用当前结果的 `groupOptions` 按 `role`、`index` 匹配，缺名称时显示角色和序号。两列指标按分析方法读取。`relative` 已是百分数，保留真实的 0，空值显示不可比。

| SDK 样例 | 数值字段 | 渲染断言 |
| --- | --- | --- |
| ordinary | `controlValue`、`treatmentValue` | 对照 18 元、实验 27 元、+50% |
| exploratory | 与该次分析方法一致，本例是普通实验 | 排除一天后，对照 12 元、实验 21 元、+75% |
| did | `reference`、`effect` | 推算日均 6 元、净变化 0 元、相对净变化 0% |

[归档版核对记录](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141454786)中三种情形的涨幅正常，两列都误显为 1。集成时同时断言组别、两列数值与涨幅。刷新引用时沿用 `reviewPrdAnalysis(item.review)` 返回的 `target.reviewKey`。试算结果与写入预览的 `dataVersion` 不一致时先重新核对，再让用户确认。

## 两路有效线索核对

在已有普通实验报告上调用一次 `await ws.compareLeads({report})`。`report` 为 `ws.analyzeExperiment` 的返回值。新版 SDK 自动给报告带上公司标识。跨公司或无标识的旧报告请先在原公司重开。沿用项目、起止日和排除日，仅传编号和筛选参数。返回后再核对项目版本、分段、版位、分组和配对天数。也可用 `ws.compareLeads({projectId:1})` 直接检查两份回执的原范围。两者均为只读操作。

- 先显示来源和水位。`choose` 时可从同题 `sources` 选两条，以 `receipts:[left.receipt,right.receipt]` 固定左右顺序。不要根据涨幅选回执。
- `original` 留在原范围。仅当有 `exploration` 时，另列临时选择。用 `pairs[].leftPct/rightPct` 显示有效 CPA 的相对变化，`changes` 定位日期和实验臂。`null` 不显示成 0。两路一致仅代表指定字段逐日相符。
- `waiting`、`needs_review`、`not_comparable` 时显示 `message` 与可用来源，不补数字。`scope_mismatch`、409 或 422 时重新检查报告与回执。数据源撤权或切段后丢弃旧结果。旧部署不支持该查询时仍可照常看原报告。
- 此接口核对同范围的两份分析回执。没有核实两路上游独立、没有核验报告自身的每项数据。网页接入、周报保存两路依据仍需另行联调。当前不自动将结果写入文档、决定、复核或模型上下文。

[模拟返回值节选](lead-comparison-sample.json)使用推荐卡排序，日期固定在模拟库。运行 `node tools/lead-comparison-sample.mjs --check`。构建 Worker 后可加 `--worker` 复测同源权限。与 #48 在同一候选版本时可加 `--draft`，验证保存个人周报、重启、恢复原选择、订正后拒绝旧回执及保留手写内容。该演练由脚本另存两个回执编号。完整条件见[线索接口](../../adapters/project/lead-review.md#同一问题的两路回执)。

## 共享选择与验收目标

以下是两个入口应遵循的操作规则，实际串联待联合验收。沿用[分析选择校验](../../server/workspace-analysis.mjs)、[对话入口](../../dist/project-experiment-turn.js)与[报告日期组件](../../dist/report-dates.js)。用已有授权的同源客户端，无需新增一套筛选 API 或共享管理员身份。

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

## 缺口与安全降级

「分析来源已停用」的可披露状态由服务端负责补充，当前样例没有该字段。仅当有权知道且能明确判定停用时，才原位显示停用提示。明确从未启用时可隐藏。撤权、切换公司或旧服务无法判定时清除旧展示和缓存，必要时给中性提示，不能用空列表或本地历史推断接入情况。项目不可见时一并移除项目内容。
