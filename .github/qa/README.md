# 自动化走查

`project-change.cjs` 在概览和助理对话接着更新同一条决定，检查切换页签、版本暂时不可见、默认单独记录、取消、来源、选填原因、未改变需求和输入时没有额外请求。

`project-boundary.cjs` 用本机模型替身主动复述输入，检查后一轮、切换模型、移动端、双窗口撤回及没有浏览器通知时的回答和转草稿。不需要模型、IM 或公司凭据。

`project-recall.cjs` 在手记与本地项目对话追问依据和上一版，检查多条选择、项目切换、清空、手机版和未提交的草稿。在 320 像素宽度检查手动滚动、修改菜单、Esc、保留输入和主动使用模板。

`project-decisions.cjs` 覆盖改变方向和更正的区别，检查决定更替前后的日期、分段、当前答复、历史来源、阅读计数、移动界面和重复提交。

`project-matches.cjs` 用同一段文字检查手记、对话、模拟群消息和文档中对当前可见版本的提示。修改文字或类型、取消、单独收录、回查版本，以及移动端显示均在项目记忆走查内。

`project-reply.cjs` 演练多条相近阻塞、原文变更、取消和双击、分开的消息时间与手记版本。另由 `project-inbox.cjs` 用本地模拟如流消息经过适配器、临时数据库和实际确认界面走查，检查重复回调与工作区版本。

`project-resolution.cjs` 覆盖仅记进展、关联解决、多个原阻塞、取消、双击、旧版本冲突、查阅原文、状态筛选、对话确认来源和移动端。两种环境均检查无自动模型请求，SQLite 另外核对工作区版本不变。

`project-reading.cjs` 在模拟与 SQLite 上验证本机阅读标记、刷新后保留、修改与新建的区分、筛选后整理回顾、手机排版和对话重查。检查本地标记不含正文，标记、撤销、清除和问答不会写入项目或请求模型。

`project-sync.cjs` 在同账号的两个窗口验证更正、撤回、草稿、对话重查和联动。模拟与 SQLite 都不依赖真实 IM。检查 12 次通知的合并、前后台切换、其他空间与项目无请求，以及已折叠的摘录面板不取数。

`project-journal.cjs` 随项目记忆回归运行。模拟和 SQLite 各走一次对话确认、取消、类型调整、回查和状态提示。SQLite 测试在写入成功后丢弃一次 HTTP 回执，验证重试复用同一事件，模型替身检查未附带的手记不会自动出站。

`Deployment compatibility` 在主分支推送、合并请求和手动运行时触发。年度数据演练与页面走查、原有全量测试、部署包验证、跨版本演练、Docker 验证都通过，主分支提交才有资格进入稳定版。公开体验版和 Sites 的部署流程独立于 GitHub 的 stable 分支。

## 在源码目录复跑

`project-proof.cjs` 随项目记忆测试执行。公开模拟模式用单版位 DID 锁定分段、分组、引用版本和窗口，SQLite 模式验证探索性排除和原引用更新后的历史版本。均不接真实数据或消息服务。

`project-lessons.cjs` 由项目记忆测试在演示和 SQLite 两种模式调用。覆盖类似项目的正反例、精确主题、无命中、跳转至原复核记录、批量读取和移动端。接口测试另外核对来源与目标的私密切换、跨公司、版本和撤回。

`project-extract.cjs` 随项目记忆测试在演示与本机 SQLite 两种模式执行。选第二条待办、改写后保留出处、确认决定、更正假设、移动原句、正文改版、旧版超出保留范围和出处提醒均有浏览器断言。服务端覆盖多人同时摘录、可见范围改变和伪造摘录。

`project-story.cjs` 由项目记忆测试接续运行，检查手机导航、发生时间与收录时间、换组前后、筛选范围内的回顾草稿、原文跳转，以及已确认来源与待收录摘要的隔离。

项目线索有两条隔离的验证路径。演练模式下从「模拟群消息」收录如流摘要和 AI 待验证假设，断言没有公司 API 请求。自托管模式下 `project-inbox.cjs` 在回环地址用测试凭据把模拟事件送进如流桥接，再经 SQLite 服务完成编辑、收录和重读。两者均没有实际登录如流。

`project-memory.cjs` 会在独立浏览器上下文继续执行 `project-attention.cjs`。后者覆盖共享与私密提醒、问答、跟进复核、延迟补齐、桌面和手机布局。SQLite 走查仅替换外部概览的 GET 结果，用于重现分段变化、刷新失败、真实零值与合并读取。

使用 Node.js 24 和带中文字体的 Chrome 或 Chromium。脚本只使用临时数据库及模拟 Hive 数据。请在未配置生产连接的测试环境执行。页面脚本依赖锁定的 playwright-core，通过系统 Chrome 运行，必要时以 CHROME_BIN 指定路径。此目录不进入公司部署包。

```sh
node --test tests/*.test.mjs
node .github/qa/year.mjs --output outputs/qa/year.json
npm ci --prefix .github/qa --ignore-scripts --no-audit --no-fund
node scripts/build-worker.mjs
node .github/qa/screens.cjs outputs/qa/ui
node .github/qa/project-inbox.cjs outputs/qa/inbox
node .github/qa/project-space.cjs outputs/qa/project-space
node .github/qa/project-memory.cjs outputs/qa/project-memory
node .github/qa/report.mjs outputs/qa
```

打开 `outputs/qa/index.html`，按尺寸展开，点击截图查看原图。可在最后一条命令末尾传入上次的 `year.json` 路径。主分支会尝试下载上一次成功推送的同规模结果，历史缺失时照常执行。GitHub Actions 的 `flowdesk-verification` 保留结果和截图 14 天，`flowdesk-year` 保留测量数据 30 天。首次接入没有历史对照。性能数据受机器与负载影响，仅用于趋势判断。历史文件仅解析已知数值，不能改变测试成败。

## 怎么看结果

- 年度数据包括 2,000 条需求、300 个切组实验、600 个分段、365 天经营、50 名成员、552 份报告和 100 个看板。1 个实验覆盖全年，另外 299 个各 28 天。业务数据通过实际 API 构造，审计记录用 SQL 补足到 10 万。读取、写入、权限、幂等、分页和重开后内容有断言。按接口分别报告新建连接和复用连接的耗时，保留所有测量样本。运行时如需约束资源，Linux 可在年度命令前加 taskset 并选择本机允许的两个逻辑核。
- `tests/experiment-consistency.test.mjs` 验证多版位普通实验与 DID、迟到数据、换组、不可计算的 CPA、跨模块摘要及历史引用。按保存时点核对快照，避免把当前数据回写成过去的报告。
- `tests/experiment-lifecycle.test.mjs`、`tests/collaboration-flow.test.mjs` 和 `tests/workday-boundaries.test.mjs` 覆盖分段、排队与超时、服务重开、结案、多人提交、已提交但丢失响应、撤权及北京时间边界。使用本地模拟的身份与源端响应。
- Chromium 直接读取打包后的 Worker，拒绝非测试来源与非只读请求。4 个宽度分别核对 35 个具名状态，另验证历史 SID 检索、日期排除与恢复、比较组选择、逐日核对、两处 Excel 下载、引用跟进、日会与周报回查、项目搜索与返回。多版位 DID 回查用例在独立内存库预置引用，模拟窗口结束后的数据反转，滚到概览后核对选组、天数与涨幅。浏览器仍只发起读取请求。按状态名称核对四套皮肤下的顶部标签、筛选、列表、看板和甘特图的实际文字色及底色。断言覆盖多选刷新、清空、分析方式和数据源切换、同屏关键指标、弹窗焦点与边界、数据源与调度就绪、皮肤切换。页面异常或断言失败会阻断稳定版。检查控件名称时使用标签和提示等候选信息，不能替代真实读屏测试。小尺寸和疑似裁剪清单供人工复核。截图反映测试视口，未做逐像素图片比对。
- 每个宽度使用独立模拟会话，浏览器使用小型可核对样本。年度压测单独测服务接口。未覆盖公司真实 SSO、Hive、生产并发或实际人手操作时间。
