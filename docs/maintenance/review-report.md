# 所选实验的讨论稿与会前复验

## 范围与依赖

独立分支 `codex/v24-review-report`，基线 `7e346098672a7a25b72e562d05eb9e0c09d81bbe`。依赖已合入的 #22、#24 和 #25。与 [#27](https://github.com/Rexhu002/flux-demand/pull/27) 的目录分析提醒、[#28](https://github.com/Rexhu002/flux-demand/pull/28) 的稳定版查询可分别集成。涉及同一决定读取时保留 #27 的目录批量查询和本次单条历史复核。

本次在 [#30](https://github.com/Rexhu002/flux-demand/pull/30) 的 `50e2021cc7342ab4b69fe987e92dee36f7318efb` 上修正宿主复用输入的问题。服务端和上次的 JSON 兼容，只更新域内客户端即可生效。

## 本次变化

域内宿主在调用 `client.reviewReport` 后可以立即复用选择对象。异步载入工具及刷新期间，只按发起时选中的项目和约定版本核对。用户后续切换项目或在另一份草稿上改选，不会把正在刷新的五日约定换成三日约定。

- [域内 CLI](../../scripts/实验复核汇报.md) 和 `client.reviewReport` 从复核清单或明确的项目编号生成日会及周报的实验讨论稿。选定 1 至 8 个项目时按原顺序返回。不改已读，不转发消息。多条约定先让本人明确选择。会前检查整份材料，另行更新时沿用原约定的精确版本并列变化项目。
- [自托管只读查询](../../server/review-report.mjs) `POST /api/agent/v1/projects/review-report` 仅接收版本和指针。复用单条追溯、草稿、主指标配对、分流和线索证据。一次最终读取复查全部选中项。补到同题中间风险、首份线索回执、撤权等情况都不能继续引用旧稿。公共 Worker 继续拒绝应用凭证。
- [部署清单](../../.dockerignore)包含配套模块、说明和测试。新增 Worker 打包模块后，务必执行 `node --check dist/server/index.js`。独立 Node 模块的同名导出可能在 Worker 中冲突，包隔离用例已纳入这项检查。
- `review-report --check` 复验待选清单或成稿后，只列选项或项目进度、风险和变化位置。保留原 JSON 给 `--pick`、`--refresh` 和 `--verify --text`。签名和变化对照都按相同的对象键顺序处理，数组顺序仍然有效。旧客户端需要用原始 JSON 及其键顺序核对，避免在刷新时误报。

## 影响与回退

没有跟踪的网页资源、前端交接单、迁移、外部取数、模型依赖或新增权限。沿用复核材料专用独立应用，仍由公司决定授予的项目和读取范围。域内保管带签名的 JSON。退回旧服务前停止使用 `review-report`，改用 `review-trace` 逐项复核。原报告、手记与决策无需转换。剪贴板、发布和业务审批不在本命令范围内。

## 验证

本次先用同一份内存对象连续切换项目，再在刷新途中替换一条约定。两项在上次提交上均复现，固定调用入口的输入后连同原有专项共 179 项通过。回退客户端时，宿主应持有独立的输入副本，等调用完成后再复用。

用 Node.js 24.23.0、隔离 SQLite、本地 HTTP 和模拟外部观测运行下列专项测试，177 项通过。先复现过“同题中间风险迟到”和“验稿时才到第一份线索证据”两项错误，修复后旧稿均被拒绝。另用两个项目复现对象键排序后各误报四类变化，修正后无变化，随后只改一项的读数时仅该项需重看。已检查待选与成稿、材料更新、失效、缺少授权及有效线索成本反向。全量、跨分支和 GitHub 检查以对应 SHA 的 PR 回执为准。未连接真实公司和投放平台。

```sh
node --test tests/review-{brief,trace,report,leads,materials,verification,inbox,draft,conditions,priority,events}.test.mjs tests/decision-review.test.mjs tests/project-{cli,bridge}.test.mjs tests/package-isolation.test.mjs
node scripts/build-worker.mjs
node --check dist/server/index.js
```

## 下一步

下游在自托管测试环境从同一项目的三日、五日、研发确认三条约定开始，指定一条后核对全组对比、其他前提及数据水位。修改另一项的证据后确认旧稿被拒绝，显式更新并再次复验。优先反馈缺失的判断依据与误读情况，无需传回项目或令牌。网页接入若有需要，应另行设计按本人权限读取的入口。
