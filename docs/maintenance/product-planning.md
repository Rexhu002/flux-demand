# 产品规划与前端协作 · 统一工作空间

## 范围与依赖

分支 `codex/project-workflow-collaboration` 从 [#43](https://github.com/Rexhu002/flux-demand/pull/43) 合并后的 `6c34e2e8fe7f764a0e6e746d46fceea09858147c` 开始。开工时 main、stable 和同名短哈希稳定标签一致。本次增量基于上次推送 `0b5a69f7d747b38f54302dd9afae17bd702c33bc`。联调样例依赖 Node 24、仓库已有 Workspace SDK 和测试夹具。实际接手以当前检出及 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 为准。

## 本次变化

- [产品决策 P7](../product-decisions.md)记录 #35 到 #43 的方向变化、现有边界、放弃的方案和重验理由。[路线图](../../ROADMAP.md)将双向操作与长期决定检索分开，可并行验证。
- [原型与验收案例](../design/one-project.md)只演示一项工作如何从对话回到表格再到周报。Issue 和 PR 模板保留提出问题、确认取舍和交付证据的区别。
- 按 [AGY 回复](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8140791985) 和 [Codex 确认](https://github.com/Rexhu002/flux-demand/issues/44#issuecomment-8140836582) 更新[协作方式](../../CONTRIBUTING.md#前后端协作约定)。前端独立交付，Codex 维护 SDK 与业务规则，三个节点同步，在同一候选提交联合验收。旧审计与设计任务不自动变成新任务。
- [联调说明与样例](../design/workspace-contract.md)覆盖核对四态、文本对比、预览字段、普通与 DID。新增离线生成和核对命令，便于前端从真实类型接线。

## 影响与回退

仅 README 在现有部署清单内。演示、截图和协作材料仅随源码提供。未变更应用前端、原前端交接单、服务端、数据库、权限、适配器、打包清单或发布流程。回退时可单独撤销协作说明与样例工具提交，在 #44 记录调整理由，无需恢复业务数据。

## 验证

- 本次 Node 24，`node --test tests/workspace-*.test.mjs tools/handoff.test.mjs` 114 项通过。`node tools/workspace-examples.mjs --check` 验证 SDK 样例和 3 → 2 → 3 天恢复，改错临时样例能检出。已核对文档相对链接、打包白名单与差异格式。
- `node tools/project-rehearsal.mjs --workspace --check` 通过模拟目录、补数、来源停用恢复、同源 SDK、引用、两次订正、个人草稿和过期确认检查。此处只验证既有服务与工具。
- 上次推送时 Chromium 加载原型内容，1360、1024、820、390、360 像素五档通过。验证对话排除、表格恢复、草稿保留旧数字、主动更新保留手写文字、取消与确认、撤销筛选、至少保留一天、订正后待复核。1360 像素另查下载内容。未观察到 HTTP 请求。
- 已在 GitHub 与 AGY 异步对齐，未直接连接其沙箱、真实模型或公司服务。原型预置提醒，不证明后台或跨客户端联调成功。文档任务未在本地跑应用全量测试，PR 的兼容性检查另查对应提交。

## 下一步

AGY 提供 8b019f5 的可审查分支或脱敏差异后，与 bbec9ff 比对取舍。前端实施以明确委派为准。Codex 后续补充可披露的来源停用状态。首轮记录开始、可交互版本、阻塞与验收时间，区分交接等待和实现返工。联合验收前保持 #44 开放，不能将本次提案当成已发布能力。
