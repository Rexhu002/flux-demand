# Workspace 联调与 AGY 独立前端审计

## 范围与依赖

分支 `codex/v35-workspace-trial` 从 [#41](https://github.com/Rexhu002/flux-demand/pull/41) 合并提交 `3ee570943155eee725e831afbcb02c2c439e3327` 开始。V3.4 的[主干检查](https://github.com/Rexhu002/flux-demand/actions/runs/52142901137)和[发布任务](https://github.com/Rexhu002/flux-demand/actions/runs/52143787066)成功。[正式包](https://github.com/Rexhu002/flux-demand/releases/tag/stable-3ee570943155)与 main、stable、标签、清单和包内 BASELINE 一致，核对下载包 SHA-256 后解压运行 103 项 Workspace 测试通过。#41 未包含本次新增的演练工具，也未更新公司部署或公开体验站。

本次只调整本地 Node 服务、联调复制逻辑、模拟演练与文档。没有改动 dist、HANDOFF.md、.github/qa、前端样式和设计稿。并行分支若调整 tools/project-rehearsal.mjs，请保留 allowlist 复制和独立可选的 --workspace。其他在审 PR 无运行依赖。

## 本次变化

- 在 #41 旧演练副本实测，AD-2304 的方案数为 0，登录后读 /api/workspace-client.mjs 连接中断。复制源码时漏掉了客户端，Node 又在读文件前发出了 HTTP 成功状态。
- 临时演练和新生成的 Mac 试用副本只复制后端允许发布的 client.mjs，不带个人终端、凭据或私有设置。Node 缺文件时返回 404，其他页面仍能工作。保留登录检查。Worker 仍从构建包内嵌客户端。
- 从本分支源码运行 `node tools/project-rehearsal.mjs --workspace --scale --serve`。AD-2304 自带模拟负责人、v2 方案、实验引用、私人会话、文件和未完成草稿。用 proof 只读，amend 订正被排除日，correct 订正参与统计的一天，edit 让另一窗口的旧确认失效。初始涨幅 +4% / +4%，顺次订正后为 +14% / +4% 和 +24% / +19%。重复同一订正不会叠加。q 退出清理。不要混用 review 和 correct，前者改变独立的模拟线索分析。
- [给 AGY 的完整交接](../agy-workspace-audit.md)包含双工作树命令、任务、屏效度量、所有弹层和皮肤、异常恢复及证据要求。只交付独立审计，不在此分支接入正式页面。

## 影响与回退

纯演练数据仅写入临时库，不接任何公司系统或模型，无新生产表、权限、必填配置或取数任务。新场景需 V3.4 或以上的配套后端。工具不进入部署包。旧演练参数照常使用，去掉 --workspace 即可不建样例方案。既有 Mac 试用目录不会自动补文件，需从新版源码生成独立新副本，保留原目录。回退可换回 #41 程序和脚本，不删数据库。缺少客户端的旧副本会重新出现读取失败。

## 验证

Node 24.22.1。源码和解压包各 1060 项通过。工具 15 项通过，含 4 项新回归。前端数据库和甘特回归、公司契约 5 项、17 条升级路径通过。Worker 构建、语法、HTTP 与模拟 Worker 工作区演练通过，打包清单 457 个文件逐字节核对一致（不含生成的 BASELINE）。

已跑 `node tools/project-rehearsal.mjs --workspace --check`、增加 --scale --require selected 的演练，以及用 #41 精确源码分别作 --backend 与 --ui 的 25 项目、200 题验证。另用交互终端依次执行 amend、correct、edit、proof、status 和 q，确认结果与退出清理。覆盖同源模块、版本冲突、草稿保留、模拟订正的重复操作及人工覆盖保护。只验证本地模拟和接口，不代表前端入口已经接入。未验证真实 Mac、公司内网或本机未推送的设计。

## 下一步

AGY 独立运行审计，先从推荐卡排序盲走，交付带当前截图的图册、可复现问题和按影响排序的建议。优先确认项目视图是否提供现有服务端能力的可发现入口，区分未接入、缺权限与数据不足。保持本地前端分支原样，先向 Rex 回报。
