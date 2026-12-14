# 流策 · 给开发 Agent 的入口

这里是媒体广告策略团队的工作台。需求、排期、分段实验、取数、跟进和报告共享数据。修改一个页面前，先找出同一字段的写入者、读取者和历史快照。

## 接任务

1. 在仓库根目录运行 `git status -sb`、`git remote` 和 `git rev-parse HEAD`。辨认当前是 GitHub 开发副本还是 Sites 发布副本，保留他人未提交的改动。
2. 读 [协作流程](CONTRIBUTING.md) 和 [任务看板](ROADMAP.md)。开发任务默认从 GitHub 最新 `main` 建独立分支。多人同时开发时用独立目录或 worktree，记录基线 SHA、拟修改的模块和验收例子。
3. 按 [架构索引](ARCHITECTURE.md) 找代码和测试。涉及数据口径、权限、历史记录时先核对 [业务规则](BUSINESS_RULES.md)。近期变化见 [更新记录](CHANGELOG.md)。
4. 发现其他 PR 修改同一段逻辑时，先核对对方改动和依赖次序。不要用整文件替换、重置他人工作区或强推解决分歧。

## 开发与验证

- Node.js 24。直接维护 `dist/` 中受 Git 跟踪的前端源码。保留脚本加载顺序，生成的 `dist/server/`、`dist/.openai/` 和 `outputs/` 不提交。
- 用模拟数据和独立的 `DATA_DIR`。公开仓库、截图、测试和 PR 不放公司真实 SID、人员、域名、密钥、数据库或内部补丁。
- 新增部署文件要核对 `.dockerignore` 的逐文件清单。新增服务端模块还要检查自托管与 Worker 两个入口。公司差异优先使用已有策略、适配器和环境配置。
- 先跑相关用例。完整本地回归用 `node --test tests/*.test.mjs`、`node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`。界面、打包、升级的追加检查见 [协作流程](CONTRIBUTING.md)。交付时区分实际通过、失败、未验证。
- 默认交付开发分支和 PR，由发布维护者集成。没有推送权限时交付提交或补丁及验证结果。开发任务不直接推送 `main`、`stable`，不自行部署。按任务授权区分开发和发布。

## 工作台源码同步（发布维护者）

每次发布工作台更新时，记录 Sites 发布成功的完整提交 SHA，并运行 `bash scripts/sync-github.sh <SHA>`。以脚本核对的 GitHub main 提交为同步结果。GitHub 暂时不可用时，分别报告站点发布与源码同步状态。恢复后用相同提交重试，若已有更新版本则同步最新发布的提交。公开源码镜像为 `Rexhu002/flux-demand`，仓库名记录于 `.github/mirror-repository`。新检出直接使用该目标。

同步使用提交中的源码和数据库迁移定义。数据库实例、业务备份、环境凭据和构建产物保留在部署环境。
