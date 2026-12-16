# 流策更新记录

按发布时间从近到远列出近期正式版本。完整历史、部署包和校验文件见 [GitHub Releases](https://github.com/Rexhu002/flux-demand/releases)。具体部署版本以该环境记录的基线 SHA 为准。

## 本次变更 · 实验报告日期筛选

- 在报告的「统计日期」中设置起止日期、点选多个异常日，再次点选恢复。普通实验与 DID 可分别设置。
- 工作区和外部取数的概览、明细、趋势、下载与引用使用相同的日期条件。保存的引用保留排除日，复查可重现原筛选。
- 日期筛选只改变本次查看的范围。首页、实验目录、需求空间及取数任务仍沿用原分段配置。

## 多人协作 · stable-bfc23d6ef326

- 增加开发入口、架构索引、业务口径、分支与 PR 交付流程、分工记录及 PR 模板。
- 实验调度回归用例按指定时刻验证租约到期前后行为，避免慢启动导致误报。
- 补充外部实验数据源文档中的沿用起点规则。未改动运行代码、数据库结构、适配器协议或权限。

## 2026-12-14

| 稳定版本 | 用户可见变化 | 接入方注意 |
| --- | --- | --- |
| [488cdf728b34](https://github.com/Rexhu002/flux-demand/releases/tag/stable-488cdf728b34) | 普通实验换组时可沿用上一段起点，按新 SID 回查并显示重叠日期 | 默认仍从切换日次日起算。自定义字段白名单需保留沿用信息，DID 窗口不变 |
| [14f4e824e894](https://github.com/Rexhu002/flux-demand/releases/tag/stable-14f4e824e894) | 实验概览增加各组完整日日均，DID 标明生效后日均 | 核对可用天数，尤其是部分版位缺数据时 |
| [76dea8f3eed1](https://github.com/Rexhu002/flux-demand/releases/tag/stable-76dea8f3eed1) | 需求空间状态图标、筛选、列表与看板配色对齐 | 自定义主题可复核悬停、选中和文字对比度 |

## 2026-12-12

| 稳定版本 | 用户可见变化 | 接入方注意 |
| --- | --- | --- |
| [67f17db61615](https://github.com/Rexhu002/flux-demand/releases/tag/stable-67f17db61615) | 修正实验口径、看板及窄屏显示，增加年度规模和四档宽度演练 | 自动检查使用模拟数据，公司数据源需独立验证 |
| [c3c563c956b4](https://github.com/Rexhu002/flux-demand/releases/tag/stable-c3c563c956b4) | SID 明细分存，完善批量分配、会议跟进及汇报选组 | 升级和回退前读 [部署与备份说明](README.md)，在副本上演练 |
| [f6d7cc1887a4](https://github.com/Rexhu002/flux-demand/releases/tag/stable-f6d7cc1887a4) | 保护多人编辑与报告草稿，统一分段引用及撤权处理 | 核对旧草稿、引用和撤权后可见范围 |
| [69ff2e8ab088](https://github.com/Rexhu002/flux-demand/releases/tag/stable-69ff2e8ab088) | 前置实验分段、观察及回收结论，调整需求池和四套主题 | 核对常用屏宽和自定义皮肤 |
| [d24827f2681b](https://github.com/Rexhu002/flux-demand/releases/tag/stable-d24827f2681b) | 改善并发导入、排期撤销和营收对比，减少首屏请求 | 核对并发保存及旧报告重开 |

## 维护方法

发布前汇总本轮用户可见变化和接入影响。新标签确认后，在后续维护时将上一轮内容归入日期和真实标签。机器读取的变更文件、升级基线与新增迁移以对应 Release 的 `stable.json` 为准。
