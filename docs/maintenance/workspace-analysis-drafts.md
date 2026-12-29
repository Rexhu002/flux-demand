# 个人实验周报草稿和依据核对

## 范围与依赖

云端 Codex 在 `codex/44-private-experiment-drafts` 接续 [#44 联合验收](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8174979057)。基线为 main 和 stable 同指的 `1604d14214d7cd9a1105b493bd9cc3f7c7006862`。个人服务、SDK 和命令行可独立审查，不等待 #46 或 #47，不修改 AGY 的界面、前端交接或分支。与 #46 集成时保留双方的发布影响及联调约定。

## 本次变化

原来临时周报引用与手写补充随页面关闭而消失。现在能在本人确认时用 [save-draft 和同源 SDK](../../scripts/workspace-v3.md#保存和核对个人实验周报) 保留当时的默认与探索结果。按项目查会话，首条笔记存不可改写的分析依据，手写补充另存为可编辑的个人草稿。重开时区分同一口径的新结果、数据缺口、口径变化和暂时无法核对。不采用模型，不重新调度取数。

`server/workspace-threads.mjs` 和 `workspace-context.mjs` 复用本人会话权限和重开流程。与 PRD 共用 `workspace-report.mjs` 的报告生成和落库版本检查，以及 `workspace-quote.mjs` 的可比范围判定。接入方只传识别信息、筛选和可选补充。实际数值由服务端重算，写入不推进团队项目版本。

## 影响与回退

无新表、权限、适配器或环境变量。部署清单新增专项测试。首版服务不可用时隐藏保存入口，仍可复制草稿。回退至基线版本可读个人笔记和编辑补充，旧界面不会显示新核对结果。保留原数据库。删除会话会同步删除其依据。公司、本人、当前项目可见性及项目转私密时的隔离规则继续生效。

## 验证

- Node 24.22.1，模拟原始 SID 观测和临时 SQLite。源码与解压部署包各执行 `node --test --test-concurrency=4 tests/*.test.mjs`，各 1075 项通过。含普通、DID、指定日期、多个组和版位、并发、断线、撤权、切段和写入时的外部观测变化。美西时区跨日相关子集 176 项通过。
- `node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`node scripts/check-company-contract.mjs`、`node --test tools/*.test.mjs`、`node tools/workspace-examples.mjs --check` 和 `node tools/project-rehearsal.mjs --workspace --check` 通过。
- `node scripts/build-worker.mjs`、`node --check dist/server/index.js`、`node tools/workspace-smoke.mjs` 通过。测试覆盖本地 HTTP 与生成的 Worker 入口、重复提交、重启和订正。原稿默认 +40%、筛选 +20%，订正后分别为 +50% 和 +35%。`node .github/upgrade-check.mjs` 的 19 个起点通过，含从基线升级、回退后编辑补充、再升级核对。
- 叠加 #46 和 #47 的模拟试用，从 1360 宽度的实际周报取完整返回，通过同源 SDK 明确保存。关闭后从 390 宽度的新浏览器会话按项目找回。保留 3 天与 2 天的原结果和手写补充。此步直接调用 SDK，尚未验证页面保存按钮、线上 Worker/D1、实际账号或内网数据。

## 下一步

AGY 可按[联调约定](../design/workspace-contract.md#跨会话找回个人周报)接入本人保存和回看。先保留产生草稿时完整的 report，尤其是项目版本，再验证 409、切账号、变更口径和断线重试。#47 中仅按日期筛选时的范围标签、连续勾选两天的累计问题仍由页面侧处理。是否合入、发布、部署看 GitHub 实时状态。
