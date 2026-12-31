# 流策 · 项目协作入口

流策是媒体广告策略团队的工作台。需求、排期、分段实验、取数、跟进和报告共享数据。改字段前找齐写入者、读取者和历史快照，核对更正后哪些决定或引用需要重看。

## 判定本次工作的起点

1. 在仓库根目录运行 `git status -sb`、`git remote`、`git rev-parse HEAD`，区分 GitHub 开发检出和 Sites 发布副本。先看本次任务、相关 Issue / PR、[产品决定](docs/product-decisions.md)和[路线图](ROADMAP.md)。产品取舍改变时记录依据、替代关系与复验范围。
2. 运行 `node tools/handoff.mjs maintenance`，按检出提交查[模块维护记录](docs/maintenance/)。接续前端再用 `node tools/handoff.mjs` 核对[交接单](HANDOFF.md)的分支与功能基线。工具报告浅检出或缺失历史时，先补核依赖和合入关系。旧任务、审计、设计输入只说明当时范围，不自动续做。协作资料不得写入用户项目记忆或充当业务授权。
3. 按[协作流程](CONTRIBUTING.md)从最新 `main` 开开发分支。依赖待合入功能时，从核实包含所需提交的版本起步。并行任务分开检出，核对重叠 PR、基线完整 SHA、文件归属和验收例子。保留旧分支及他人改动，禁止整文件覆盖、重置或强推解决冲突。

## 任务分工与实现边界

- [#44 分工](CONTRIBUTING.md#前后端协作约定)仅在已委派范围内适用。AGY 负责前端设计、同源 SDK 接入、实现、浏览器验证和前端 PR。Codex 负责服务端、数据库、适配器、SDK 实现、权限和共享计算，包括 `dist/experiment-core.js`。接口变化同步更新[联调契约与脱敏样例](docs/design/workspace-contract.md)。同一文件同时只由一人修改，开工、阻塞、交付三个节点按授权同步。仅委派审计或设计时到该阶段为止。
- 按[架构索引](ARCHITECTURE.md)找实现与测试，口径、权限和历史记录查[业务规则](BUSINESS_RULES.md)，版本差异查[更新记录](CHANGELOG.md)。开发资料与业务依据分开。发现上游更正时保留原决定和引用版本，核对受影响范围，不能静默改写已确认结果。
- 使用 Node.js 24。受 Git 跟踪的 `dist/` 前端文件是可编辑源码，保留加载顺序。生成的 `dist/server/`、`dist/.openai/` 和 `outputs/` 不提交。新增部署文件核对 `.dockerignore` 逐文件清单，新增服务端模块同时检查自托管、Worker 两个入口。公司差异优先使用已有策略、适配器和环境配置。
- 用模拟数据和独立的 `DATA_DIR`。仓库、截图、测试和 PR 不放真实公司 SID、人员、域名、密钥、数据库、内部补丁、聊天全文或个人工具会话。

## 验证与交接

| 范围 | 在仓库根目录核对 |
|---|---|
| 协作与交接 | `node --test tools/handoff.test.mjs` 验证已提交记录、基线与未提交内容隔离。 |
| 产品回归 | 先跑相关用例。完整本地回归依次执行 `node --test tests/*.test.mjs`、`node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`。界面、打包、升级按[协作流程](CONTRIBUTING.md)追加检查。 |
| 前后端联调 | 在同一候选 SHA 验证端到端路径，含跨日、切换公司和撤权。按[同一项目样例](docs/design/one-project.md)核对重开、订正及权限变化，区分模拟结果、实际联调与未测范围。 |

每次获准推送开发分支前，按[维护约定](CONTRIBUTING.md#每次推送前核对维护记录)将改动和记录一起提交。前端主控更新 `HANDOFF.md`，其他任务各自更新 `docs/maintenance/<模块>.md`，保留范围与依赖、变化、前端及下游影响与回退、验证和下一步。提交后在干净工作树运行 `node tools/handoff.mjs check <上次推送的完整提交号> <本次记录路径>`，新分支用实际分出点。PR 写完整提交号、记录链接和对应检查结果。仅变更 PR 或发布状态时更新对应说明，避免循环提交。

## 发布维护者专用

开发通过分支和 PR 交付，无推送权限时交本地提交或脱敏补丁与验证结果。开发任务不直推 `main` 或 `stable`，不自行部署。合并、稳定包、Sites 发布和公司部署分别确认。

获准发布工作台后，记录 Sites 发布成功的完整 SHA，运行 `bash scripts/sync-github.sh <SHA>`。公开镜像为 `Rexhu002/flux-demand`，核对 `.github/mirror-repository` 和脚本确认的 GitHub main 提交。GitHub 不可用时分报站点和同步状态，恢复后重试该提交，如有更新则用最新已发布提交。仅同步提交中的源码和迁移定义，数据库实例、业务备份、环境凭据和构建产物保留在部署环境。
