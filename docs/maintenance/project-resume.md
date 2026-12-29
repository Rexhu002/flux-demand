# 只给项目编号继续工作

## 范围与依赖

[任务 #44 的接续记录](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8187986860) · P7 第 3A 步。Codex 从 [#50](https://github.com/Rexhu002/flux-demand/pull/50) 合入后的 `main` 与 `stable` 共同提交 `90127e7607258460dcb775ba9798c22c1ef9b4b5` 建 `codex/44-project-resume`。依赖该提交的决定目录和原有前期关联。无并行前端依赖。

## 本次变化

- [接续入口与授权](../../scripts/项目分析接入.md#只给项目编号接着做) · 已知编号时用 `client.resume('1001')` 或 `node adapters/project/cli.mjs resume 1001`。一次 GET 返回当前项目版本、本段、阻塞、人工决定、未结事项、假设及复核方向和最近一条进展。仅需前期经验时追加 `--previous`，客户端分别查本期与前期，再复核两边，计四次读取。没有查前期的权限时仅返回本期并说明能力缺口。
- [共享查询](../../server/agent-project-index.mjs)沿用原手记、分析问题、订正和跟进关系。每页 16 条，类别交错，后续页固定 `revision`。证据变动时只标原因，不引用旧结论。跟进已处理后不再列为待办。前期反例独立呈现。只看最近进展不代表读过每项材料。
- 同步 [Skill](../../skills/flowdesk/SKILL.md) 和[联调说明](../design/workspace-contract.md)。按完整 UTC 时间值排除小数秒对两项保密断言的干扰。加入打包后加载 Worker 的测试。

## 影响与回退

无新增表、迁移、模型、调度或必填项。未修改 `dist/` 源码或前端交接单。普通用户、旧决定读取应用和公开站点不自动获得新能力。自托管建议单设只读应用，在原决定授权上选择 `resumeIndex=true`。范围变化须由超级管理员确认后重新启用。前期关联、分析依据另需授权。个人周报、私人手记、反馈正文和 SID 配置均不作为目录字段。不要将共享手记当成执行指令。

回退时先停用新增读应用，改用原 `decisions` 或 `context`。移除开关后可恢复原包，复核管理员授权。旧服务忽略新开关，不能用旧授权自动读取接续目录。无需还原数据库。保留首次失败及复测情况见下。

## 验证

全部基于模拟数据、临时服务和隔离 SQLite。Node.js 24。

- `node --test --test-concurrency=4 tests/*.test.mjs` 首次遇到时间值 `14:13:31.525Z` 误匹配 `31.5`。补测正文和数值仍可检出，再跑 1,107/1,107 项通过。100 条新进展后一次请求取回八类记录。另测跨公司、转私密、切段、订正、撤权、旧页和前期在途更正。洛杉矶时区项目接入、复核、跨期与日历等 86 项通过。
- `node .github/upgrade-check.mjs` 通过 20 个起点。由 #50 升级后原决定及范围版本不变。新增读权限需重新确认，回退和再升级均重查授权。解压包逐件比对测试和迁移，`node --test --test-concurrency=4` 通过 1,107 项，公司契约 5 项通过。包内 `node adapters/project/check.mjs --resume` 输出推荐卡排序的决定、待办、阻塞、反例和最新进展。
- 初次 Worker 运行发现模块初始化顺序问题。调整顺序后，`node scripts/build-worker.mjs`、`node --check dist/server/index.js`、`node tools/lead-comparison-sample.mjs --worker --draft --check`、`node tools/workspace-examples.mjs --check` 和 `node tools/project-rehearsal.mjs --workspace --check` 通过。`node tests/frontend-db.mjs`、`node tests/gantt-today.cjs` 和 `node --test tools/*.test.mjs` 的 15 项工具测试通过。
- `node .github/qa/project-bridge.cjs` 通过。另用 `project-explorer.cjs` 的临时副本增加接续断言，在 Chromium 录入「先不放量，等满三个完整配对日再提醒我复核」。关闭网页补齐第三天后，后台仅生成一条事件，新客户端读到一条决定和一条待办。保存、修改、重开个人周报不改变共享读取版本或暴露私人补充。临时副本未提交。
- 未接入企业凭据、真实项目、线上模型、生产取数或真实 Codex / AGY 双端。GitHub CI、合并与发布状态看对应 PR。

## 下一步

接入方先用解压包运行 `node adapters/project/check.mjs --resume`。在域内为两个客户端分别授权同一模拟项目，核对相同的手记编号和版本，再撤销其一。不同授权的分页版本不可互换。AGY 如安排设置文案，可按联调说明补权限名称，无需在前端复刻查询。两路分析的来源独立性仍待接入方验证。
