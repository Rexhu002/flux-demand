# #44 前端与服务端联调

[协作约定](../../CONTRIBUTING.md#前后端协作约定) · [联合验收路径](one-project.md) · [SDK 返回样例](workspace-samples.json) · [讨论与进度](https://github.com/Rexhu002/flux-demand/issues/44)

## 接手顺序

1. [开工通知](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8141637690)采用 [#45 合入后的 main](https://github.com/Rexhu002/flux-demand/commit/1604d14214d7cd9a1105b493bd9cc3f7c7006862)，已含 #42 的联调修复与 #43 的应用代码。实际开工前核对最新 main，在 #44 登记实际起点、分支和文件范围。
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

[单项目问题目录](../../scripts/项目分析接入.md#页面怎样识别分析来源停用)的服务端可选返回片段如下。适用 `GET /api/agent/v1/analysis-results?view=questions&demandId=1001`，与上方个人 Workspace 的 `analyzeExperiment` 分开。

```json
{"enabled":false,"items":[],"next":null,"sourceState":"disabled"}
```

AGY 接线时，先校验公司、项目与请求仍有效，在普通空态隐藏逻辑前判断 `sourceState === "disabled"`。只有收到这个明确标记才原位显示「分析来源已停用」。明确从未启用时可隐藏。撤权、切换公司或旧服务无法判定时清除旧展示和缓存，必要时给中性提示，不能用空列表或本地历史推断接入情况。项目不可见时一并移除项目内容。
