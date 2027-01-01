# #44 全站前端审计与体验优化交接

## 范围与依赖

云端 Codex 的文档分支 `docs/44-agy-experience` 从 `2b254ae6bfe9f1e92853d1a9ceb4e305802080ed` 分出。按照 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 的分工，先发布 [#53](https://github.com/Rexhu002/flux-demand/pull/53)（[stable-a7f3a92f262d](https://github.com/Rexhu002/flux-demand/releases/tag/stable-a7f3a92f262d)），再发布 [#54](https://github.com/Rexhu002/flux-demand/pull/54)（[stable-2b254ae6bfe9](https://github.com/Rexhu002/flux-demand/releases/tag/stable-2b254ae6bfe9)）。前端在包含第二次发布的最新主干上独立开发。

## 本次变化

[路线图](../../ROADMAP.md)和[联调说明](../design/workspace-contract.md#接手顺序)将下一项工作指向 [AGY 任务书](../design/agy-workspace-audit.md)。从首页跟进「推荐卡排序」，把复核条件、两路取数、个人周报和原文订正串起来验证。[更新记录](../../CHANGELOG.md)分列两个版本。开工、阻塞和交付在 #44 同步。AGY 的开工状态以本人登记为准。

## 影响与回退

本次仅调整协作文档。没有改变前端、接口、数据、权限、部署清单或环境变量。前端由 AGY 维护，包括 `HANDOFF.md`、浏览器用例和 SDK 的页面调用。SDK 实现、服务端、应用适配及共享计算由 Codex 维护。回退本次文档提交即可撤销指引，若分工变化也要更正 #44。稳定包和用户资料无需回退。

## 验证

两次主干检查见 [#53](https://github.com/Rexhu002/flux-demand/actions/runs/53146734588) 和 [#54](https://github.com/Rexhu002/flux-demand/actions/runs/53147591060)。两份正式包各自检查 `stable.json`、`SHA256SUMS`、包内 `BASELINE` 并运行 `node adapters/project/check.mjs --exchange`。第二份清单的上一稳定提交为 `a7f3a92f262df2ff63862b2e76e8f3800d972558`。本地联合候选 `9bcc14392ad38f0d9b2402b6427d5c6b09226f6f` 与 #54 合并后的文件树一致，`node --test tests/*.test.mjs` 通过 1,165 项。`node .github/qa/project-bridge.cjs` 通过跨入口演练，`node .github/qa/screens.cjs` 记录 140 个页面状态、272 项交互，零报错。均为模拟数据。文档检查包括 `node --test tools/handoff.test.mjs` 五项、文件路径、链接、命令与 `git diff --check`。尚未验证真实企业来源、独立宿主与本轮人工走查。

## 下一步

AGY 在新检出核对 `git rev-parse HEAD`，登记范围，运行 `node tools/project-rehearsal.mjs --workspace --serve`。先量原路径，再修改和复测。出现 SDK 缺口时在 #44 留最小样例。双方最后用同一候选提交核对跨日、换公司和撤权。
