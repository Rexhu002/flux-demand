# 流策需求空间 · 公司服务器部署

工作台使用单个共享数据库。需求、绝对优先级、排期、实验数据、SID 历史、变更日志、经营日报和工具链接写入服务器。列宽仍按浏览器保存。经营监控在空库时展示标注为模拟的经营数据，覆盖截至昨日的近 60 天。导入首批经营日报后自动使用真实数据。正式工作报告仅使用已导入的经营数据。模拟 Hive 数据可在演示模式中查看。

## 部署

从工作台的「常用工具箱 → 下载公司部署包」取得 tar.gz 压缩包，在公司服务器解压。构建镜像时会生成同一份可下载部署包。

在解压目录运行以下命令。需要 Docker Compose 和可用的 Node 24 基础镜像。

```sh
docker compose up -d --build
```

在服务器本机访问 `http://127.0.0.1:8080`。首次启动会在数据卷生成管理员密码，用户名为 `owner`。管理员可在服务器执行 `docker compose exec flowdesk cat /app/data/owner-password` 查看密码，或在启动前通过 `FLOWDESK_OWNER_PASSWORD` 指定密码。SQLite 文件与本地登录密码保存在命名卷 `flowdesk-data`。Compose 默认只对回环地址发布端口。多人使用请在公司 HTTPS 反向代理接入 SSO 并按下文配置成员。

已安装 Node.js 24 的服务器也可直接运行，无需安装 npm 依赖。

```sh
DATA_DIR=./data HOST=127.0.0.1 PORT=8080 node server/local.mjs
```

直接运行时本地管理员密码文件位于 DATA_DIR/owner-password。该方式将 SQLite 文件保存到 `DATA_DIR/flowdesk.sqlite`。部署后首次启动自动应用 `drizzle/` 里的版本化 SQL。公司部署的业务数据保存在公司服务器，页面和接口均由同一服务提供。

## 原数据与备份

1. 用之前录入数据的浏览器打开原工作台，点击「导入此浏览器旧数据」。也可从「常用工具箱」进入。旧记录保留在原浏览器。
2. 在「常用工具箱」点击「导出数据库备份」。把 JSON 文件带到公司部署的工作台，选择「导入备份」。备份含历史分段和归档记录。
3. 导入会跳过相同记录。出现相同编号、日期场景或工具 ID 但内容不同时，整批回滚并提示冲突。云端和公司服务器各自维护数据，需要迁移时再导出、导入。

大备份按包暂存，传齐后在一个事务内写入。中断后可重新选择同一文件，未完成的恢复不会出现在业务库中。

日常可导出 JSON 保存业务快照。要在服务器备份 SQLite，使用 SQLite 的在线 backup 命令，或先停止应用再备份整个数据目录（含可能存在的 WAL 文件）。恢复数据库文件前停止服务，保留原卷的副本。不要使用删除卷的方式更新镜像。

## 工作报告与历史版本

「工作报告」的日报默认与上周同日比较，周报默认与上周同期比较。自定义周报对比时选择截止日，工作台自动取相同天数。尚未结束的一周只对齐本周已纳入报告的日期。

打开或生成报告会自动保存当时的正文、报告范围和对比日期。可在「报告历史」按报告期展开各个版本，也可选择过去的日期，用现有数据补生成一版。旧版本保留原文，查看历史不会使用最新数据重算。正式部署使用公司空间数据库，模拟 Hive 演练的报告保存在当前浏览器。

## 接口与维护

`GET /api/workspace` 返回版本号和当前空间的数据集。`POST /api/workspace` 提交基础版本号及增量记录。保存成功后才确认写入；版本冲突返回 HTTP 409，刷新后重新提交。报告快照可通过同一接口发送 `{appendReport: record}` 幂等追加，返回首次保存的记录。归档不会推进业务版本号。每项需求的实验、分段和日志作为完整记录一起提交。单次写入上限 8 MiB，单条记录上限 900 KB。当前按工作区快照加载，适合单团队工作台。

本地 Node 服务使用内置 SQLite。托管版使用 Sites D1。两者共用 SQL 表结构、读写接口及前端。源代码中 `server/api.mjs` 实现 API，`server/sqlite.mjs` 提供本地事务与迁移，`dist/` 顶层文件是可直接部署的前端资源。

运行回归测试：

```sh
node --test tests/database.test.mjs
node tests/gantt-today.cjs
```

## 公司工作说明与 Agent

顶部公司选择器可新建或切换空间。在「公司与 Agent」按「分析规则」「数据表与字段」「Agent 接入」直接维护配置，保存后写入数据库。初始配置来自 `dist/workspace.md`。可在公司页导出当前说明或打开 Agent 读取地址。

在「Agent 接入」中填写部署反向代理的同源路径后，点击「保存并试跑」会发送 JSON POST，包含 question、date、companyId、configVersion、workspace 和 evidence。接口返回 `{"summary":"分析结论"}`。凭据由代理注入。也可以使用「复制给个人 AI」带出同一份上下文。

文件头采用单层 YAML 标量。primary_metric 使用 cost、imp、click、ctr、deep、cvr 或 cpa。followup_change_pct 是触发复核的相对变化百分比。当前日报以 Asia/Shanghai 划分完整自然日。表名和字段名用于向企业适配器描述查询来源，建立 Hive 连接仍需配置服务端。正文记录公司业务口径。

现有经营诊断适配器在 input.workspace 读取完整说明。注册 `window.FlowdeskDiagnostics.registerFollowup(async ({question,date,workspace,evidence}) => ({summary}))` 可接入实验跟进分析。evidence 包含统计日生效的需求、实验段、配对 SID、指标数值与数据状态。真实数据保留在需求与实验记录中。使用演练入口可在模拟 Hive 上验证零消耗、延迟分区与 SID 换组。

## 工作助理接入公司 One API

工作助理使用同源服务端代理读取 OpenAI 兼容网关的模型列表。用户在「工作助理」选择模型并点击「AI 整理」时，只向网关发送本次提醒的标题和原因（最多 20 项）；新建、延期、完成提醒均由工作台处理。模型偏好按浏览器和公司空间保存。未配置网关时可使用内置规则。

在公司内网部署时，通过运行环境或 Compose 的本机 `.env` 注入以下变量，修改后重新启动服务。网关密钥保留在服务器，勿随仓库、备份或公司 Markdown 分发。

| 环境变量 | 用途 |
|---|---|
| `ONE_API_BASE_URL` | 默认公司空间的网关 API 根地址，例如 `https://one-api.company.example/v1` |
| `ONE_API_KEY` | 默认公司空间可访问所需模型的令牌 |
| `ONE_API_COMPANIES` | 可选，按公司空间 ID 指定独立网关的 JSON 对象。格式为 `{"公司空间ID":{"baseUrl":"https://one-api.company.example/v1","key":"该空间的网关令牌"}}` |

自建空间的 ID 可从其页面地址的 `company` 参数取得；自建空间只使用自己条目中的凭据。部署的用户访问控制沿用上文的公司 SSO 与反向代理。

同源接口 `GET /api/assistant/models?company=<ID>` 读取上游的 `GET /models`；`POST /api/assistant/summary?company=<ID>` 校验所选模型后调用 `POST /chat/completions`。网关需允许该令牌列出模型并使用聊天补全。接入后可点击「刷新模型」并用一条测试提醒验证。此入口独立于「公司与 Agent」里的专项实验分析接口。

## 成员授权与公司身份接入

工作台的全部业务 API 在服务端验证身份。部署所有者可以管理所有空间。研发仅可查看明确指派给自己的需求、PRD 和排期，并可修改其研发开始及结束日期。业务负责人只接收获授权范围内的按日收入合计。成员页面和返回的 JSON 使用相同范围。原始收入、报告历史、备份、配置和模型调用限部署所有者使用。「成员与权限」保留了其他角色的设计预览。

### 公司 SSO 部署

1. 在 HTTPS 反向代理验证公司会话，从身份系统取得稳定的用户 ID。代理丢弃客户端传入的 `X-Flowdesk-Subject` 和 `X-Flowdesk-Proxy-Key`，向工作台重新写入经过验证的用户 ID 及代理共享密钥。后端只对该代理开放。务必使用 HTTPS 或受保护的回环链路。
2. 在后端注入相同的高强度 `FLOWDESK_PROXY_KEY`，并通过 `FLOWDESK_OWNER_SUBJECT` 指定部署所有者的用户 ID。SSO 模式停用本地管理员密码登录。
3. 按需将成员的授权列表保存到 `FLOWDESK_MEMBERS`。下面的两个用户 ID 和需求编号均为示例。需求范围匹配记录的 workstreamId，旧记录使用策略方向 cat。收入范围匹配经营记录的 workstreamId，旧记录使用广告场景 scene。替换成实际记录值，并将 companyId 设为 default 或对应公司空间编号。expiresAt 可选，使用 ISO 时间。

```json
[
  {"subject":"dev-123","companyId":"default","role":"engineer","workstreams":["广告体验"],"demandIds":[1001]},
  {"subject":"lead-456","companyId":"default","role":"executive","workstreams":["周边推荐卡"]}
]
```

4. 更新运行环境后重新启动服务。移除成员条目或令授权过期即可撤销访问。成员列表使用服务端配置，目前通过部署配置维护。工作台不会根据浏览器传来的角色决定权限。

Sites 主站读取平台已验证的访问者身份。部署所有者由服务器环境中的 FLOWDESK_SITE_OWNER_EMAIL 或 FLOWDESK_OWNER_SUBJECT 指定。其他用户必须先获得站点访问权，再按 Sites 的用户 ID 分配成员授权。公开演示站使用独立数据库和测试数据。

[授权方案](dist/access-design.md)

## 操作记录与使用情况

在「需求空间」打开一条需求，「操作记录」会展示保存时间、操作人、变更字段，以及实验分组的生效日或数据更新涉及的统计日。已有的历史文本继续显示，来源标为「操作人未核实」。研发成员只能读到已授权需求的创建、状态和排期记录。通过公司 SSO 登录可区分实际操作人，成员配置的 `displayName` 可用于显示姓名。多人共用本地 `owner` 账号时，记录统一归到该账号。人工导入按执行导入的登录账号记录。

管理员进入「公司与 Agent → 使用情况」可切换近 7 天、近 30 天，查看活跃人数、使用人数与次数，以及日会草稿打开后成功复制的比例。活跃成员指期间内至少触发一种已记录动作的去重成员。草稿采用率按同一成员、同一份草稿去重，分子与分母都在选择的北京时间周期内统计。正式统计从本版本开始。模拟 Hive 演练展示标明来源的示例统计。

自托管 SQLite 的 `audit_events` 按公司和需求保留变更记录。`workspace_write_receipts` 用于识别重复保存。`usage_events` 记录功能动作、成员标识、对象编号和时间，`usage_monthly` 保存长期汇总。行为明细按 90 个自然日滚动保留，过期月份先汇总再清理。自托管服务在启动和每日执行清理，托管版本在请求使用统计接口时也会分批清理。工作台 JSON 备份只包含业务内容，迁移完整审计与用量记录请备份 SQLite 数据库。GitHub 仅保存源码和建表迁移。
