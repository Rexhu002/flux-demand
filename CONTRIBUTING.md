# 多人和多 Agent 协作

开发者在 GitHub 分支上提交 PR。发布维护者把审查通过的提交整合到 Sites 源码，发布后同步相同的提交到 GitHub。公司部署方从稳定版独立升级。三方可以由同一个人承担，交付时请说明完成到了哪一步。

## 给第二个 Codex 的任务

把下面这段连同具体需求交给新会话即可。

> 请在 Rexhu002/flux-demand 的最新 main 上开独立开发分支，先读 AGENTS.md。核对相关 PR 和业务规则，说明涉及哪些模块，再完成开发与模拟数据验证。交付 PR 链接或提交、基线 SHA、测试结果、未覆盖项和部署影响。不要直接合并到 main、发布 Sites、修改公司环境或上传真实业务数据。

## 1. 建立独立工作区

在 Codex 选择 [Rexhu002/flux-demand](https://github.com/Rexhu002/flux-demand) 的 main 作为任务起点。已经有独立任务分支时可以直接使用。手工开发可从下面两种做法中选一种，示例中的分支名和目录按任务替换。

**新电脑或新目录**

```sh
git clone https://github.com/Rexhu002/flux-demand.git
cd flux-demand
git switch -c codex/experiment-window
git rev-parse HEAD
```

**同机两个会话**，在已有的 GitHub 克隆中执行。先确认 origin 指向上游 GitHub 仓库，Sites 副本的 origin 指向另一处。

```sh
git fetch origin main
git worktree add -b codex/experiment-window ../flowdesk-experiment origin/main
cd ../flowdesk-experiment
git status -sb
git rev-parse HEAD
```

不同工作目录各用自己的数据库、端口和输出目录。公开仓库允许读取。写入开发分支需要相应仓库权限，也可从个人 fork 发起 PR。无需交换登录密码或令牌。

## 2. 定范围并运行

先看 [待办与分工](ROADMAP.md) 和 [开放的 PR](https://github.com/Rexhu002/flux-demand/pulls)。在任务说明或草稿 PR 写明目标、主要文件、共享字段和验收例子。两项任务都需要改 `dist/app.js` 或 `server/api.mjs` 时，约定由谁处理共用入口，其他改动尽量放到各自模块。

Node.js 24 自带 SQLite。常规开发可直接启动，无需在根目录安装 npm 依赖。以下命令使用临时空库，端口冲突时换一个本机空闲端口。

```sh
node --version
export DATA_DIR="$(mktemp -d)"
printf '测试目录 %s\n' "$DATA_DIR"
HOST=127.0.0.1 PORT=3101 node server/local.mjs
```

在本机打开 `http://127.0.0.1:3101/?demo=hive` 体验模拟数据。默认本地账户为 `owner`，初始密码保存在刚才打印的目录下的 `owner-password`，仅供本机使用。验证持久化时去掉演示参数，在普通工作区保存，重启服务并用原测试目录复查。远程开发可转发回环端口。

## 3. 验证改动

从 [架构索引](ARCHITECTURE.md) 选择专项测试。修复缺陷时保留能复现原问题的用例。提交前按实际影响执行并记录结果。

| 改动 | 验证方法 |
| --- | --- |
| 仓库协作文档 | 核对文件路径、命令、发布标签和相对链接，运行 `git diff --check` |
| 常规功能 | 执行下方三项本地回归，关注重开、切公司、空数据和权限不足 |
| 页面与交互 | 按 [浏览器演练说明](.github/qa/README.md) 验证相关状态，说明实际操作步骤和宽度，仅附脱敏截图 |
| 服务端与部署包 | 执行 `node scripts/build-worker.mjs`、`node --check dist/server/index.js`，核对包中确有新增文件 |
| 数据迁移与公司扩展 | 完整 Git 历史下执行 `node .github/upgrade-check.mjs`，另运行 `node scripts/check-company-contract.mjs`。真实副本由接入方在公司域内验证 |

```sh
node --test tests/*.test.mjs
node tests/frontend-db.mjs
node tests/gantt-today.cjs
```

## 4. 交付 PR

1. 对照基线检查 `git diff --stat origin/main...HEAD` 和 `git status -sb`。逐个暂存任务文件，并用 `git diff --cached --check`、`git diff --cached` 核对实际提交内容。
2. 提交后将授权的开发分支推到自己的远端，例如 `git push -u origin codex/experiment-window`。没有可写远端时，可在干净的 GitHub 开发分支中用 `git format-patch --stdout origin/main..HEAD > ../flowdesk-change.patch` 导出已提交的改动，交付前检查内容。
3. 在 GitHub 以 `main` 为目标创建 PR，按 [模板](.github/pull_request_template.md) 填结果。把 PR 链接和最新提交 SHA 交给维护者。PR 会运行 [兼容性检查](.github/workflows/compatibility.yml)，不会自动发布站点。
4. 若其他任务先发布，刷新 main，将最新变更合入自己的开发分支，复查冲突和共用字段语义，再跑受影响测试。合并后没有文本冲突也要检查概览、详情、历史快照是否仍一致。

## 5. 维护者集成与发布

- 在已授权的 Sites 源码副本核对两边 main。若 GitHub 已领先或发生分叉，先查明差异并保留两边历史。单独点击 GitHub 的合并按钮不会把代码带回 Sites。
- 可用下列命令取回 PR 并审查。将示例编号换成真实 PR 号。确认 `FETCH_HEAD` 是刚审查的提交。外部贡献的测试与脚本在隔离环境检查，避免交给未审查代码发布凭据。

```sh
git fetch https://github.com/Rexhu002/flux-demand.git refs/pull/123/head
git rev-parse FETCH_HEAD
git log --oneline HEAD..FETCH_HEAD
git diff --stat HEAD...FETCH_HEAD
git diff HEAD...FETCH_HEAD
```

- 在干净的集成分支合入已审查的提交，保留 PR 历史。重新验证最终合并结果，核对 [接入方影响](.github/stable-impact.json) 和 [更新记录](CHANGELOG.md)。避免多个会话同时发布。
- 通过既有 Sites 流程将集成提交发布到原站点，保持访问范围。成功后按 [AGENTS.md](AGENTS.md) 同步 GitHub 并核对完整 SHA。同步被拒时检查远端分叉，不强推。
- [稳定版工作流](.github/workflows/stable.yml) 在主仓库 main 的推送或手动兼容检查成功后运行，发布脚本复核 main 仍指向该提交。核对 [Release](https://github.com/Rexhu002/flux-demand/releases) 中的 `stable.json`、`SHA256SUMS` 和 `flowdesk.tar.gz`。向接入方报告站点、GitHub main 和稳定版各自的实际状态。
- 公司服务器升级与公开体验版发布各自独立，只在相应任务下操作。接入方按 [公司更新检查](scripts/公司更新检查.md) 验证基准、备份、试升及回退。
