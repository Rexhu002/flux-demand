# 两份逐日线索回执的只读核对

## 范围与依赖

[#44](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8175640259) 中「推荐卡排序」的数值核对，起点为 #45 合入后的 `main` 提交 `1604d14214d7cd9a1105b493bd9cc3f7c7006862`。云端 Codex 维护 `codex/44-lead-source-check`。不依赖 #46、#47、#48。三者与本分支有相邻改动，集成时保留各方增量并重跑样例。#44 的页面筛选和浏览器断言仍由 AGY 跟进，第二步联合验收未关闭。

## 本次变化

- 之前需分别找回两份回执、核实最新尝试、逐日对齐，再重新计算排除日期后的有效 CPA。现在 `compare-leads 项目编号` 可一次只读查询完成核对。多份候选需指定问题或一对当前回执。
- `server/analysis-questions.mjs` 复用现有项目权限、授权版本、问题分组和质量状态。`server/lead-comparison.mjs` 只读当前实验段。复用 `leadMeasures`、`leadReview` 与金额容差。保留原范围与探索结果，逐日列出差异。更新待产出、分组改变或授权失效时不引用过期结果。
- [同源 SDK](../design/workspace-contract.md#两路有效线索核对) 直接接收该公司 `analyzeExperiment` 返回的普通实验报告。独立客户端、CLI 和 [Skill](../../skills/flowdesk/SKILL.md) 使用同一 [HTTP 视图](../../adapters/project/lead-review.md#同一问题的两路回执)。[稳定样例](../design/lead-comparison-sample.json)仅含模拟结果节选。

## 影响与回退

交付只读 `GET /api/agent/v1/analysis-results?view=lead-comparison`。应用仍需显式的项目范围、上下文与分析读取授权。SDK 给本地报告带上公司标识，跨公司、旧报告缺标识或不兼容范围请重开分析。无数据库、环境变量、上报协议、取数调度和业务写入变化。Worker 和自托管清单同步。前端不强制接入。旧服务不支持新视图时保留原报告，停止调用新方法或回退本次提交即可。发布维护者合并接入方影响时可在 `contracts` 列出新增可选视图。

## 验证

- Node 24.22.1，临时 SQLite、模拟来源。`node --test --test-concurrency=4 tests/*.test.mjs` 通过 1,080 项，`node --test --test-concurrency=2 tools/*.test.mjs` 通过 15 项。`tests/lead-comparison.test.mjs` 另在非北京时区通过 12 项。独立试算 40 组模拟输入的原范围与探索范围，核对 480 项按臂合计和成本、320 项相对变化。用第二个 SQLite 连接在权限读取与比对语句之间变更提交者、读者授权或回执状态，固定旧回执时均未返回旧值。
- `node scripts/build-worker.mjs`、`node --check dist/server/index.js`、`node tools/lead-comparison-sample.mjs --worker --check`、`node tools/workspace-smoke.mjs`、`node tools/workspace-examples.mjs --check` 通过。前端数据库与甘特图脚本通过。`node .github/upgrade-check.mjs` 通过 18 个基准。核对包内新增服务端与测试文件，解压后 `node --test --test-concurrency=4` 通过 1,080 项。`node scripts/check-company-contract.mjs` 源码和包内各 5 项通过。
- 安装包的一次回归中，原手记测试将时间 `05:53:23.197Z` 误认成指标 `23.1`。只在测试中忽略完整 ISO 时间值，增加回归断言，确认正文和数字里的指标仍能检出。
- 本地叠加 #46 `2d95d32`、#47 `eeaa9a7`、#48 `b60a3e2`，无内容冲突。联合候选 Node 测试 1,096 项通过。构建后运行 `node tools/lead-comparison-sample.mjs --worker --draft --check`，恢复 2 日筛选，订正后旧回执返回 409，原周报和手写意见保留。本轮没有重跑 #47 浏览器流程，也没有接入企业数仓、真实线索、外部模型、真实环境或发布站点。

## 下一步

第二步优先复验 [#44 的两个筛选问题](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8174979057) 和[浏览器断言](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8175442604)。后续如实测需要在周报中引用此核对，先约定如何保留两条回执和当时的范围，再验证订正、撤权以及原文保留。当前 #48 只保存原有报告，未持久化这对回执。域内适配者负责核实线索定义、归因与来源独立性。
