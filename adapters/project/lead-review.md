# 普通实验回执中的线索质量核查

沿用 `POST /api/agent/v1/analysis-results` 的权限、分段、时区、配置版本、幂等和字节上限。原有应用可继续只提交区间指标。有效 CPA 为元 / 去重有效线索，普通 CPA 为元 / 深转化，线索有效率为去重有效线索数除以深转化数。仅适用于有效线索属于深转化子集、同一归因口径的场景。适配器负责在公司域中完成去重、归因和回流检查，禁止回传可识别线索或用户的原始记录。

## 已有区间指标

同一回执主口径提供 `cpa` 与 `valid-cpa` 或 `valid_cpa`，单位为元。线索有效率用 `valid-rate` 或 `valid_rate`，单位为 `%`，80 表示 80%，兼容原有 `valid` 百分数。每个指标只用一个键。组间 CPA 按相对变化比较，线索有效率用百分点差。基数为零时不计算相对变化。仅供区间对照，不推断逐日变化，也不从另一条分析、DID、审计口径或普通深转化数量补算有效 CPA。

## 可选逐日证据

普通实验回执增加顶层 `leadDays`。每个实际覆盖日一行，最多 31 天，逐行覆盖 `scope.armIds` 中的所有臂。下面是单日示例。

```json
{
  "leadDays": [
    {
      "date": "2025-01-05",
      "groups": {
        "arm-1": {"spend": 520, "deep": 10, "valid": 8},
        "arm-2": {"spend": 572, "deep": 20, "valid": 8}
      },
      "unlinked": 0,
      "duplicates": 0,
      "conflicts": 0
    }
  ]
}
```

- `spend` 为人民币元，`deep`、`valid` 为非负整数。跨日去重后每条有效线索只能归属一天、一组。三项质量计数依次为当天未关联、残余重复和跨组归属冲突，未知须填 null 并写入 limitations，禁止用 0 占位。
- 仅接受 `group_sum` 或 `pooled_weighted` 的可加总原始量。`dataThrough` 须同时覆盖消耗、深转化和有效线索回流。缺失天数按 partial 提供实际 coveredDates，不加入排除日或水位后日期。组均值及 SID 宏平均沿用区间指标。
- 逐日量先加总再求比率。如同时提供同名指标，数值应与逐日合计一致，兼容保留两位小数。未具备逐日证据时省略整个字段，其余分析照常提交。

## 读取与边界

`view=questions` 的最新尝试和 `view=history` 的回执可带 `leadReview`。批量简报只含 attention、summary。详细页提供各实验组与各对照组的相对变化和当前核查结果，超过 32 对优先展示风险，pairCount 保留总数。历史尝试仅供回看。每次读取按当前权限复核，分析原件、放量计划与投放均不改写。

仅有工作助理权限的人在已配置本段有效 CPA 护栏时可看到当前规则核查。要求单版位、全部实验臂、完整覆盖、质量检查无缺口，且截至北京时间昨天有足够连续完整日。逐组按计划比较每日成本变化，达到阈值计入越线。遇到排除日、零消耗、零有效线索、样本不足或质量存疑时保留可用对照并提示缺口。多版位合计不能证明任何单版位越线。所有提示仍需人工判断。

## 同一问题的两路回执

例如问「报表上的有效 CPA 在下降，另一份结果为什么上涨？」先用项目编号找回两路**已经提交**的回执，定位到哪一天、哪一组、哪个基础量有差异。核对只读取流策，不能说明两路一定独立，也不归因或发起新的取数。需要核实归因窗口或去重定义时，回到接入方查证。

```sh
node adapters/project/cli.mjs compare-leads 1001
node adapters/project/cli.mjs compare-leads 1001 --question quality --exclude 2025-01-06
node adapters/project/cli.mjs compare-leads 1001 --receipts "$LEFT,$RIGHT" --range 2025-01-06,2025-01-07
```

同样支持 `await client.compareLeads('1001',{question:'quality',excluded:['2025-01-06']})`。独立应用沿用 `project.context.read` 和 `project.analysis.read` 及项目名单。同源网页沿用当前用户的管理与可见范围。每次读取复查公司、项目和两路提交者的当前授权。仅限实验中、非私密、未归档的单个项目。无迁移、配置或 v1 上报字段变化。

```http
GET /api/agent/v1/analysis-results?company=default&view=lead-comparison&demandId=1001&question=quality&exclude=2025-01-06
```

- 两个生产者需约定同一 `question.id` 和业务定义，提交同一分段的普通实验 `leadDays`。每个应用授权、Skill 编号和问题只认最新尝试，先按生成时间、再按入库顺序。新尝试未完成时不回填旧数字。默认候选限至少一方有逐日回执的问题。指定 `question` 可检查没有逐日数据的题目。DID 分开处理。
- 查询参数 `receipts` 为按左右顺序排列的两个当前回执 UUID，以逗号分隔。收到 `choose` 时按 `sources` 中的同题回执选择，最多展示 12 条，`more` 为真时可先指定问题，或用 `questions` 分页找回编号。旧编号、失效授权或被订正的回执无法固定时返回 409。没有匹配的项目或失去可见性时不可读取。更换范围或上游订正后需重查，不能沿用旧比较。
- `start` 和 `through` 同传，按北京时间、含首尾，只能缩小范围。`exclude` 为逗号分隔的日期，最多 31 个，不能排空。可重用回执已有的排除日。两侧应用同一条件，不能补回源端排除的日期。客户端用 `start`、`through` 字符串及 `excluded`、`receipts` 数组。参数错误返回 422。
- 起止日、排除日、主指标、版位集合、实验臂、角色、计划分流和聚合口径须一致。只比较 `group_sum` 或 `pooled_weighted` 的完整配对数据，最多 31 个有效日和 64 对对照与实验组。多版位只比较同一版位集合的合计。不能将 SID 宏均值或组均值当总量。未验证真实入组、线索定义或两路上游独立性。

| 状态 | 使用方式 |
| --- | --- |
| `waiting` / `choose` | 查看缺口或指定两份回执。`sources` 保留可见的来源、回执编号、生成时间、接收时间、水位、范围和覆盖情况 |
| `not_comparable` / `needs_review` | 范围或聚合不一致、质量检查不通过、有局限等情形只显示原因，不做差值 |
| `different` / `matched` | 按日期与实验臂逐项比较消耗、深转化、去重有效线索。消耗复用复核模块的浮点容差。总量相等也可能存在逐日差异 |
| `missing_base` | 基础量一致但部分成本或变化无分母。若同时有差异，状态保留 `different`。缺失的涨幅及方向用 `null` |

顶层 `state` 指向原回执范围。`original` 和可选的 `exploration` 分别给出配对天数、排除日、两边按臂合计、各对有效 CPA 相对变化百分数、方向是否相反以及逐日差异。`delta` 为右侧减左侧。有效 CPA 使用该范围内合计消耗除以合计有效线索。`lineage.relation` 区分同作业、同来源、同应用或未知，`independence` 始终为 `unknown`。同一上游可能由不同应用转交。`requiresHumanDecision` 始终为真。参见[同源 SDK 的复验方法](../../docs/design/workspace-contract.md#两路有效线索核对)。

## 可选的来源核对

部署方按[双端联调说明](../../scripts/双端联调.md#如何登记取数路径)登记 `leadSource`。登记与回执的匹配在服务端完成，提交方不传登记字段。若有 `lineage.check`，按左右顺序读 `routes`，按较早水位读 `dataThrough`。`not_comparable / lead_rules` 表示有效线索定义或归因规则不同，`mismatch` 列出不同项。`needs_review / lead_registration` 表示登记错误或已变。两者均无数值对照。未登记部署保留原结构。
