# V2.4 · 实验复核与依据追溯

## 范围与依赖

本记录对应开发分支 `codex/v24-review-trace`。集成顺序为 [#22 每日简报](https://github.com/Rexhu002/flux-demand/pull/22) → [#24 待看清单](https://github.com/Rexhu002/flux-demand/pull/24) → [#25 单条追溯](https://github.com/Rexhu002/flux-demand/pull/25)。后者已包含前者的提交，集成时保留祖先关系，不要把三份差异分别重复应用。

- 主干对照为 `7058a4548f7fafe742662effe2d15992da0806ca`，含前端 A7。#25 的开发基线为 `0e5b3861346e3fdafd15894afae65b3849ab8b97`。
- 本次仅更新候选分支。用 `git rev-parse HEAD` 锁定检出。是否合入、是否发布及能否在下游使用，分别核对 PR、[稳定包](https://github.com/Rexhu002/flux-demand/releases)与目标实例。

## 本次变化

[域内客户端](../../adapters/project/client.mjs) 从待看条目的 `demandId`、该项 `revision` 和用户选定的 `note` 读取 [单条复核依据](../../server/review-trace.mjs)。三天、五天、研发确认各自判断。同题最新、期间风险和当前实验窗口分开。仅满足条件的选中约定有草稿，复制草稿时保留其他前提、关联分析的水位及缺口。原文只在明确要求且获准时读取，不进入复制稿。

## 影响与回退

- 前端无需同步改动。未改 `dist/`、界面走查或前端交接单。复核逻辑仍与 `dist/project-focus.js`、`dist/experiment-core.js` 共用。改变配对天数、DID 窗口或复核条件时，需要双方联测。
- `GET /api/agent/v1/projects/{id}/review?view=trace` 仅供有复核材料授权的自托管独立应用。浏览器不能持有服务凭据。无新表、模型、必填环境变量或取数任务。详见[接入与复查](../../scripts/项目感知与复核.md#追溯一条复核约定)。
- 只有数字材料的 `revision` 不足以证明后续分析未变。引用前带 `traceRevision` 及原参数重验，409 时重新选择，撤权立即停止。旧服务端继续使用 `materials`，只能说明当前材料，不能声称已追溯。停用新命令即可回退。

## 验证

`node --test tests/review-trace.test.mjs tests/decision-review.test.mjs tests/project-cli.test.mjs` 可重跑核心流程。当前调整后包含上述文件的 148 项专项用例已通过。模拟覆盖双版位、多臂、连续修订、跨公司、撤权、重启及过期引用。变更前 `f6e53a87adf7d905ce381c5a3c10dfe98fe4ee1f` 的回归仅作历史对照。最终全量结果与 GitHub 检查见 [#25](https://github.com/Rexhu002/flux-demand/pull/25) 对应提交。

## 下一步

维护者核对合入顺序和目标服务版本。若前端要提供「查看原约定」，先设计使用本人授权的读取方式，禁止借用域内 Agent 凭据。真实公司数据、生产权限和第三方消息投递未验证。
