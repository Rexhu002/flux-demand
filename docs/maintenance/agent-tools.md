# Agent 协作 · 开发入口与版本核对

## 范围与依赖

从 `d94e164dea9a58f6eb1d21c16d5b8ff07a442b03` 开出文档分支。仅修改 [AGENTS.md](../../AGENTS.md) 和本记录。沿用 [#44 协作约定](../../CONTRIBUTING.md#前后端协作约定) 与已有交接工具。

## 本次变化

按任务起点、分工、验证和发布维护者职责重排入口。明确同一检出和已委派范围，区分历史交接、当前开发及业务授权。保留在 Git 中直接维护的前端源码、共享计算归属和发布同步边界。

接手先运行 `node tools/handoff.mjs maintenance`。检查 `head`、`clean`、`shallow` 和 `warnings`，按模块读取已提交的维护记录。浅检出无法单凭本地历史证明早期依赖已合入。开发分支推送前按[维护约定](../../CONTRIBUTING.md#每次推送前核对维护记录)验证当前记录，前端主控仍只维护自己的交接单。

## 影响与回退

前端、服务、数据库、部署包和接口均无变化。回退时仅撤回本次两处文档变更，保留后续协作记录。交接工具只读本地文件和 Git，不核实业务结论或远端状态。

## 验证

Node.js 24 下运行 `node --test tools/handoff.test.mjs`，5 项通过。运行 `node tools/handoff.mjs maintenance` 核对记录入口。只验证文档和交接工具，未在本机重跑业务全量、浏览器及升级流程。

## 下一步

在文档分支的干净提交上，用本节所述分支起点和 `docs/maintenance/agent-tools.md` 运行 `node tools/handoff.mjs check`。把实际结果和完整提交号记入 PR。后续接手以已合入版本及当次任务为准。
