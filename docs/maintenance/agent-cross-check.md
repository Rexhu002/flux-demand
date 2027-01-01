# 双端接续和两路取数核对

## 范围与依赖

云端 Codex，分支 `codex/44-agent-cross-check`，基线 `d94e164dea9a58f6eb1d21c16d5b8ff07a442b03`。接续 [P7](../product-decisions.md) 和 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 的 3A、3B。已按序发布 [#51](https://github.com/Rexhu002/flux-demand/releases/tag/stable-3c39a70e7adc) 及 [#52](https://github.com/Rexhu002/flux-demand/releases/tag/stable-d94e164dea9a)。新开发分支的集成状态请查其 PR。

## 本次变化

- 项目接续授权下的 `GET /api/agent/v1/projects/:id/resume?exchange=1` 只读全目录摘要，保留每个应用独立的版本校验。Node 客户端 `handoff` 可按问题复读当前两路回执，核对单不带标题、正文、SID、翻页版本、回执号或数值。状态分别说明两端是否同步、取数是否有差异。
- 自托管取数应用可登记 `leadSource`。服务端在已有回执内记录匹配时的版本摘要。改变登记不会为旧回执补贴新标签。展示、草稿与 Agent 共用已有两路比较。口径冲突或登记变更时不返回可比数值。
- [操作手册](../../scripts/双端联调.md)、[前端约定](../design/workspace-contract.md#可选的取数路径说明)、[来源样例](../design/lead-source-sample.json)和 [Skill](../../skills/flowdesk/SKILL.md) 已同步。未修改 AGY 的页面、样式、浏览器脚本、`HANDOFF.md` 或分支。

## 影响与回退

不新增表、权限、模型、后台任务或必填配置。无登记的原有两路结果和普通目录保持原格式。跨端只读仍需分别启用读应用，附指定问题时需分析读取权。真实项目数据、配置和核对单均留在授权环境。无需前端阻塞配合。

回退前保留原包、配置和数据库备份。先停用新命令和依赖来源登记的比较，移除可选登记，再按原部署流程回退。旧版本不执行新来源检查，继续用 `resume` 阅读。保留原回执与人工文稿，无需反向数据库迁移。两路取数依赖核实前请保留人工复核。

## 验证

- 两个正式包均核对 SHA-256、包内版本和前一稳定版。相同临时库从 #51 升级 #52、回退再升级，收录、忽略、重放与原决定一致。新增 [升级断言](../../.github/upgrade-check.mjs)覆盖 #51、#52 的客户端与新旧服务交错读取。
- [端到端](../../tests/project-handoff.test.mjs)和[来源](../../tests/lead-paths.test.mjs)专项使用模拟数据。`node adapters/project/check.mjs --exchange` 启动独立临时实例和两个真实 CLI 进程。模拟查询与固定代码的有效 CPA 为 +3.09% 和 −5.50%，能定位到中间一天、保留原始差异、识别新回执及撤权。12 项专项检查分别通过 Asia/Shanghai 和 America/Los_Angeles 两个时区验证。
- `node scripts/build-worker.mjs` 后执行 `node tools/lead-comparison-sample.mjs --worker --draft --check`，再追加 `--registered`。原样例与登记样例均通过。同源工作台、授权客户端与 Worker 对照一致。临时浏览器演练验证原始与探索范围、周报重开、订正和停用来源。
- Node.js 24.22.1 的源码和解压包各 1,129 项通过，公司契约 5 项、开发工具 15 项通过。前端数据库与甘特图回归通过。提交级检查结果见 PR。未连接公司内网、实际 AGY 宿主或在线模型，未在真实库或生产站点执行。

## 下一步

接入方在同一自托管入口给 Codex、AGY 分别授权。先只给项目编号跑两端核对，再为同一问题各取一份当前结果，核对实际源表依赖、口径和水位。只回报通过项与错误码。AGY 可独立验证已有来源说明的可读性，继续使用同源 SDK。请勿把核对单当作权限凭证、业务确认或放量指令。
