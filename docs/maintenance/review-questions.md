# 日会前核对同段分析问题

## 范围与依赖

分支 `codex/v24-review-questions` 基于 [#30](https://github.com/Rexhu002/flux-demand/pull/30) 的 `9095d9cc2a8f64db8af075d8071d2015b1bc98e3`。审阅新增部分时相对该提交查看。合入时先保留 #30 的提交历史，再将本分支与当时的主干核对。与 #27 的同题风险提醒、#28 的稳定清单各自独立。

## 本次变化

模拟项目原决定只引用转化趋势。同一段另有有效线索质量风险和供给结果待产出，旧稿复验依然通过。独立问题未改变所选决定的依据，不能把原稿的“可复核”理解为整个项目已通过检查。

域内 [CLI 和 SDK](../../scripts/实验复核汇报.md#同时核对本段的分析问题) 支持在已选稿上加 `--questions`。复用[单项目检查](../../adapters/project/inspect.mjs)及原有事项接口，按原稿项目顺序列出各题的风险、待补范围及读取覆盖。每项先查至多 8 页，另有续读位置。先后核对整稿与问题版本，最多并行 2 个项目。提示放在首行，详稿保留完整实验数字，附录不混入题目数值、自由文本或上游作业引用。JSON 另有按需核对单题的回执及问题键。

## 影响与回退

只需域内配套客户端及 #30 服务，不新增服务端路由、授权、数据写入或部署设置。不改前端、工作流和数据库。测试用例已列入打包清单。原命令不增加请求。未授予 `project.analysis.read` 时说明未核对，不访问问题目录。已选项目检查途中失效时停止本次输出。核对不是跨接口事务，收到异常或过段时间再引用时从原文件重新检查。回退时去掉 `--questions`，恢复 #30 客户端，旧稿继续按原版本复验。

## 验证

Node.js 24.23.0、临时 SQLite、本机 HTTP 及合成观测。专项 188 项通过。含同项目不同问题、DID 待产出、已确认空数据、无权限或无来源、晚到修订、撤权、调用者切换项目、8 个项目保序和失败时停止追加。本地 3 个来源的 193 个问题中，第 193 个风险在第 9 页。首轮提示只查到 192 题，携带首次范围版本继续读到该风险。模拟每请求额外延迟 50 毫秒，8 个单页项目各 3 次，串行和双并发中位耗时分别为 1398 与 869 毫秒，均为 19 个请求。没有验证公司网络或真实线索。

```sh
node --test --test-concurrency=4 tests/review-{questions,brief,trace,report,leads,materials,verification,inbox,draft,conditions,priority,events}.test.mjs tests/decision-review.test.mjs tests/project-{cli,bridge}.test.mjs tests/package-isolation.test.mjs
```

## 下一步

用同一份域内模拟稿分别运行 `review-report --check`、`review-report --check --questions` 和 `review-report --verify --text --questions`。关注先出现再恢复的风险、当前仍在等待的问题，以及空态。全量、打包、组合与 GitHub 记录按 PR 的完整提交号核实。
