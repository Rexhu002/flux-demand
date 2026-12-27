# Agent 协作 · GitHub 更新与接手

## 范围与依赖

基于 `7058a4548f7fafe742662effe2d15992da0806ca`。仅涉及仓库协作，开发分支 `codex/agent-maintenance` 独立于 V2.4 业务功能。使用 Node.js 24 和完整 Git 检出。

## 本次变化

先读 [AGENTS.md](../../AGENTS.md) 和[协作约定](../../CONTRIBUTING.md#每次推送前核对维护记录)。运行 `node tools/handoff.mjs maintenance` 取得当前检出版本、前端交接单位置、各模块最近一次记录的提交和正文。只读本地 Git，结果中的 `warnings` 列出缺少章节等问题。若 `clean=false`，先了解未提交的工作。

每次推送开发分支前同步负责模块的记录。用 `node tools/handoff.mjs check "$before" docs/maintenance/agent-tools.md` 核对本模块。其他模块换成对应路径。首次使用分支起点，随后使用已核实的上次推送 SHA。CI 和线上状态写入相应提交的 PR 或发布说明。

## 影响与回退

原有 [前端交接单](../../HANDOFF.md) 和设计输入保持独立。前端主控只维护自己的交接单，无需再填一份模块记录。没有改动网站、数据库、部署或业务权限。旧分支尚无新命令时直接读取相应 Markdown 和 Git 历史。新命令不会联网、推送、合并或部署。

## 验证

`node --test tools/handoff.test.mjs tools/project-rehearsal.test.mjs` 的 9 项测试通过，覆盖独立临时仓库、遗漏更新、错误基线、未提交内容隔离及原有模拟项目联调。工具不核实记录中的业务结论，也无法判断远端是否已发布。

## 下一步

接手者先核对 `head` 和自己负责的模块。只读到本分支时，不能把其他分支尚未合入的功能当成已发布。合入后在下一个开发分支复用该约定。
