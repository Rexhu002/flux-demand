# 多人和多 Agent 协作

开发者在 GitHub 分支上提交 PR。发布维护者把审查通过的提交整合到 Sites 源码，发布后同步相同的提交到 GitHub。公司部署方从稳定版独立升级。三方可以由同一个人承担，交付时请说明完成到了哪一步。

## 从提案到交付

| 什么时候 | 在哪里更新 | 写什么 |
| --- | --- | --- |
| 发现问题、提出新方向 | [新建 Issue](https://github.com/Rexhu002/flux-demand/issues/new/choose) 或接续已有讨论 | 写一条用户操作、具体断点和预期。讨论后留下采用、试行、暂缓或放弃的理由及复议条件 |
| 产品负责人确认新取舍 | [产品决策](docs/product-decisions.md) | 记录编号、日期、依据、影响、替代关系和需要重验的流程。涉及优先级时才调整[路线图](ROADMAP.md) |
| 认领任务和联调 | 对应 Issue 和开发 PR | 一人负责一个可验收的结果，注明共享文件与依赖。讨论只留一份，各 PR 反向引用。规划 PR 合入后保留实施跟踪单 |
| 交付和回退 | PR、维护记录和发布说明 | 按提交写实测与缺口。产品验收通过后再关闭跟踪单。合并、稳定包、体验站、公司部署四项分别核实 |

小修复可以直接提 PR。无需为每次样式微调登记产品决策。所有示例限模拟或已公开内容。

## 接续已有任务

仓库根目录的 [AGENTS.md](AGENTS.md) 是本地 Codex、云端 Codex 与 Antigravity 共用入口。若工具没有自动加载，显式要求它先读该文件。确认实际分支和版本后再开工。用 [HANDOFF.md](HANDOFF.md) 交接一项正在推进的工作，用 [ROADMAP.md](ROADMAP.md) 安排依赖，用[产品决策](docs/product-decisions.md)保存会反复用到的约束和理由。不要另存整份聊天记录。

| 在仓库根目录运行 | 输出与用途 |
| --- | --- |
| `node tools/handoff.mjs` | 本地检出状态和当前交接单。核查提交与功能基线，离线不判断远端版本 |
| `node tools/handoff.mjs maintenance` | 输出 JSON。包含当前检出提交、是否有本地变化、前端交接单位置和各模块已提交的维护信息 |
| `node tools/handoff.mjs check <完整基线 SHA> <记录路径>` | 提交后、推送前核对指定记录，核对成功时输出本次变更的基线、提交与维护记录 |
| `node tools/handoff.mjs design` | 仅打印已经提交的[模拟设计任务](docs/design/today.md)。在仓库外启动 AGY 时显式带上这份上下文，先核对公开范围 |
| `node tools/handoff.mjs review` | 从干净的检出生成绑定完整 SHA 的复查说明。只有目标环境也能读取同一提交时才可交接 |

这些命令只读取本地文件和 Git。不会提交、联网、调用模型或授予权限。仅靠本地文件无法唤醒另一台机器。用获得授权的候选分支和 PR，或把脱敏补丁随基线交给下一位。云端任务回传后按原 SHA 对照，不能把旧回归算在新实现上。

### 试行分工 · 前端直接交付

适用于明确交由 AGY 实现的前端任务。仅委派设计或审计时，仍在原阶段结束。以 [#44](https://github.com/Rexhu002/flux-demand/issues/44) 为例，先对齐一个操作样例和共用字段，再各自推进。

| 负责人 | 可独立推进 | 需要协调的时点 |
| --- | --- | --- |
| AGY | 用户路径、Stitch 方案、页面实现、相关浏览器回归和前端 PR。使用 Stitch 时只提交脱敏输入，核实真实出稿 | 需要新增接口、修改共用计算或权限、其他分支已在改同一入口时，给出最小输入、现有输出和预期 |
| Codex | 服务端、适配器、客户端接口、权限与计算测试。独立复验同一 SHA 时反馈可复现问题 | 先约定字段含义、缺失状态和兼容策略。不要同时重写 AGY 负责的页面或私自覆盖其工作树 |
| 产品与发布维护者 | 确认业务取舍、解决分歧和集成发布 | 未授权前保持开发分支与 PR。接手集成时核对提交、测试和回退 |

同一人可以承担多种角色。前端负责人可直接交付 PR。离线交付时保留基线和受限补丁，无法推送时由有权限的维护者接手。无需另一 Agent 常驻轮询、逐条转述或逐屏批准。首次试行把开始、等待外部结果、首个可操作版本与验收时间记到同一 Issue，区分设计生成、实际开发、交接等待与返工。没有观测就写未知。

维护交接工具时运行 `node --test tools/handoff.test.mjs`。前端负责人交付时更新交接单顶部与可核实的功能基线，保留 `**功能基线**` 后的完整提交编号供工具识别。`design` 只打印已提交的 `docs/design/today.md`，当前为旧版 UI-01。#44 请直接读取[同一项目交互样例](docs/design/one-project.md)。切换任务时不要把上一轮的设计当作本轮授权。

### 每次推送前核对维护记录

前端主控沿用 `HANDOFF.md`，保留可核对的功能基线。其他并行开发按模块维护 `docs/maintenance/<模块>.md`，文件名只用小写英文字母、数字和连字符。接手已有工作时更新原记录，保留历史在 Git 中。用一级标题说明模块，以下五个二级标题各写一段。可参考[协作工具的记录](docs/maintenance/agent-tools.md)。

| 二级标题 | 至少说明 |
| --- | --- |
| 范围与依赖 | 任务范围、起点 SHA、相关 PR 和合入顺序 |
| 本次变化 | 用户现在能做什么，入口和涉及的模块 |
| 影响与回退 | 前端是否要跟改，接口、权限、数据或部署差异，如何回退。无影响时明确写出 |
| 验证 | 实际运行的命令和结果，失败、未覆盖项与模拟数据边界 |
| 下一步 | 下一位能直接做的第一件事，剩余依赖或阻塞 |

提交前核实目标分支的上一次远端提交。新分支记录它真正分出的提交。不要用更早的起点掩盖最近一次更新缺失。以下命令中的 `before` 由调用方填入已核对的 40 位提交号。

```sh
node tools/handoff.mjs maintenance
node tools/handoff.mjs check "$before" docs/maintenance/agent-tools.md
# 前端主控改用自己的交接文件
node tools/handoff.mjs check "$before" HANDOFF.md
```

只运行自己负责的记录对应的检查。工具要求干净检出、基线为当前提交的祖先以及本次对应的记录有实际文本变化。工具不会检查远端、改写内容或判断测试结论是否属实。前端主控或开发 Agent 在推送后把对应 SHA、记录链接、未覆盖项和最新 CI 状态补到 PR。若复测发现问题需要再次改动代码，下次推送同步修订记录。合并和发版以发布维护者核实的实际结果更新 PR、更新记录和发布说明。

`maintenance` 只从当前检出提交读取模块正文。`head` 是本地版本，`notes[].commit` 是在可见 Git 历史中最后修改该文件的提交。`shallow=true` 时先补全相关历史再判断。`handoff` 仅给出交接单位置、提交和标题。人员、真实项目、内部链接、未公开设计、令牌及日志原文不进入记录，维护记录不随 `design` 命令发送。

## 给第二个 Codex 的任务

把下面这段连同具体需求交给新会话即可。

> 请先读 Rexhu002/flux-demand 本次检出中的 AGENTS.md 和 HANDOFF.md，运行 `node tools/handoff.mjs maintenance`，核对任务依赖后开独立开发分支。每次推送开发分支时同步维护记录。核对相关 PR 和业务规则，说明涉及哪些模块，再完成开发与模拟数据验证。交付 PR 链接或提交、基线 SHA、测试结果、未覆盖项和部署影响。不要直接合并到 main、发布 Sites、修改公司环境或上传真实业务数据。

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

1. 同步[维护记录](#每次推送前核对维护记录)。对照基线检查 `git diff --stat origin/main...HEAD` 和 `git status -sb`。逐个暂存任务文件，并用 `git diff --cached --check`、`git diff --cached` 核对实际提交内容。
2. 提交后执行上述 `check`，将授权的开发分支推到自己的远端，例如 `git push -u origin codex/experiment-window`。没有可写远端时，可在干净的 GitHub 开发分支中用 `git format-patch --stdout origin/main..HEAD > ../flowdesk-change.patch` 导出已提交的改动，交付前检查内容。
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
