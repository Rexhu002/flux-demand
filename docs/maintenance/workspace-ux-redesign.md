# 前端审计与体验重构 · 引用核对、CPA 极性与小屏屏效

## 范围与依赖

开发分支 `agy/workspace-ux-redesign` 从 [#41](https://github.com/Rexhu002/flux-demand/pull/41) 合并提交 `3ee570943155eee725e831afbcb02c2c439e3327` 开始。仅修改前端静态源码（`dist/project-writer.js`、`dist/project-paper.js`、`dist/group-report.js`、`dist/experiment-summary.js`、`dist/project-brief.js`、`dist/feedback.js`、`dist/project-space.css`），不新增数据库迁移、服务端路由、权限模型或外部模型调用。

## 本次变化

- **方案页接入 Workspace V3.4 实验引用核对与前后对照（P0）**：[文档读写](../../dist/project-writer.js)在已保存且未归档的项目文档工具栏新增「核对实验引用」入口，并在文档包含「数据版本」标记时按需调用同源 `/api/workspace-client.mjs` 的 `checkPrdAnalyses`。检测到 `changed` 时展示浅琥珀色提醒条，展开 `reviewPrdAnalysis` 默认范围与探索性筛选新旧对比，支持独立的「预览更新正文」与「确认保存为新版本」两步人工确认，409 冲突时丢弃旧预览并提示重新核对。旧服务缺失同源客户端时平滑降级。
- **修复「问助理 → 核对引用」误报安全（P0）**：[文档问答](../../dist/project-paper.js)在 `mode === 'sources'` 且文档含「数据版本」标记时，优先核对同源 `checkPrdAnalyses`，存在数据修订变化时明确提示变更行数与更新入口，不再误报「没有带版本的项目内引用」。
- **修正 CPA / 成本类指标涨跌色极性与方向提示（P0）**：[实验报告](../../dist/group-report.js)与[实验摘要](../../dist/experiment-summary.js)对 `CPA` / `ACP` / `转化成本` 翻转正向/风险着色极性，并附加 `↓ 成本下降` / `↑ 成本上升` 方向标签，避免与消耗/转化类指标冲突，提升色弱可辨性。
- **修复撤销分析来源后实验页静默消失（P1）**：[项目分析](../../dist/project-brief.js)在分析来源停用或撤权后保留 `Agent 分析` 标题并显示明确原因卡与「前往接入管理」链接。
- **快捷跟进、1280×720 屏效、表单与无障碍修复（P1–P2）**：[跟进表单](../../dist/feedback.js)增加 `3 个完整日后` 快捷日期；[项目空间样式](../../dist/project-space.css)压缩 1280×720 下实验页顶部壳层高度、统一 `<select>` 下拉箭头防止折行与双箭头、加深 `.meta`/`.msub`/`.muted`/`footer`/`.daily-link` 对比度至 WCAG AA（≥ 4.5:1）、保证搜索框与拖拽柄最小 `24px` 点击目标，并限制 `≤420px` 窄屏顶栏公司选框宽度。

## 影响与回退

未改动服务端、Worker 入口、数据库结构、取数调度或权限边界。回退时可直接丢弃本分支或还原上述 7 个 `dist/` 文件至 `3ee570943155eee725e831afbcb02c2c439e3327`。

## 验证

- Node.js `v24.19.0`。`node --test tests/*.test.mjs` 通过 **1059 / 1060** 项（仅 `tests/package-isolation.test.mjs` 因本机 macOS BSD `tar` 不支持 `--quoting-style=literal` 失败，需 GNU tar 复跑）。
- `node tests/frontend-db.mjs`、`node tests/gantt-today.cjs`、`git diff --check` 全部通过。
- 未验证：真机移动设备、读屏软件、公司生产 SSO 与线上发布环境。

## 下一步

请在带 GNU tar 的环境或 GitHub Actions CI 中复核 `tests/package-isolation.test.mjs`，并用 `codex/v35-workspace-trial` 演练工具执行 `amend` / `correct` / `off` 走查确认页面交互后，由发布维护者评估合入 `main`。
