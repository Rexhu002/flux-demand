# 自动化走查

## 项目实验与个人周报联合验收

从仓库根目录使用 Node 24，按本页现有步骤安装 Chromium 和 Playwright。执行 `node scripts/build-worker.mjs` 后可单跑 `node .github/qa/project-explorer.cjs outputs/qa/explorer`。`project-bridge.cjs` 末尾也会执行此用例。全程只允许访问临时实例，结束后移除模拟数据库。截图只含合成项目。

- AD-2304「推荐卡排序」从 2 个配对日关闭网页，补到 3 天，后台只记 1 条。独立只读客户端按项目号找回原决定。
- 故意延迟第一条响应，连续排除两天，剩 1 天。仅改起止日选择后两天也标探索。试算中锁定旧引用，恢复默认后提醒依据不变。
- 保存个人周报，重开后比较两路有效 CPA，短暂 503 后重试原两条回执恢复复制，撤权后旧数字不再显示或复制。订正另存后仍可读原稿。PRD 经确认升至 v3。
- 1360、1024、390、320 像素检查容器和指标表内部宽度。保存 1360 与 390 两档的范围、周报与两路依据截图。
- `node .github/qa/project-workspace-experience.cjs outputs/qa/audit-after` 覆盖全局概览与需求池进入项目的滚动和焦点折返、概览首屏原生方案内联预览与复核约定摘要、`ws.leadChecks` 跨页问题清单（含多来源手动选择、`recentChange` 单路订正提示与 409 重读）、挂两路线索的个人周报在上游订正后的前后变化对照与保留手写补充、获分配只读成员出数状态、四套皮肤和 125% / 200% 字号无横向溢出，以及 PR #57 审查返工回归：慢网 `reviewPlan` 绑定（`3.8s` 等待期锁定编辑与提醒开关并校验请求/落库/界面一致、取消后迟到响应零写入、`>5s` 超时解锁重试保留原文及显式「仅记录，不提醒」）、9 题 `waiting`/`choose` 目录翻页与 `503` 保留 `<select>` 选择、计划分流比例（`50/50`、`20/80`、`0/100`、`null/50`）、倒序分组名核验与不匹配/跨版本回退拦截，以及来源登记提示去重。

## 连续复核、草稿选题与跟进中断

使用临时 SQLite、模拟项目、独立的浏览器登录态和内存剪贴板。在仓库根目录运行下列命令，按实际环境配置 Chrome 和 Playwright。窄窗和放大字号是桌面浏览器模拟。

- `node .github/qa/project-day-locate.cjs` 验证从原题进入单项目日会，核对默认题和第 22 题，手动补入、预览和两次浏览器往返。检查迟到响应不抢焦点、过期回执不定位、周报不显示日会专用操作、预览不复制。
- `node .github/qa/project-single-pick.cjs` 在桌面和 320 像素放大窗口检查「只选此项」、重复触发、改选、返回焦点、项目转私密和退出。
- `node .github/qa/project-today-width.cjs` 检查窄窗、平板和放大字号下的项目说明宽度、操作边界及遮挡。
- `node .github/qa/project-continuous-review.cjs` 在首批和全部已核对范围内依次打开待复核分析题，检查同项目多题、跨页返回、双击、撤销授权、旧回执、跨日和迟到响应。可用 `--out 目录` 留截图。
- `node .github/qa/project-review-width.cjs` 用长标题和连续标识核对项目名、进度、操作和返回焦点。
- `node .github/qa/project-brief-questions.cjs` 验证日会与周报从默认四题补入第 24、25 题，撤销、重选、预览及确认复制。覆盖中途切换身份、来源停用、回执变化、读取失败、旧版服务和拒绝访问。
- `node .github/qa/project-brief-focus.cjs` 验证勾选后控件可见，分页迟到时不抢焦点，预览返回后可继续核对。
- `node .github/qa/project-brief-multi.cjs` 验证 25 项跨批草稿中不同项目的同名题独立，取消项目后只核对保留项，取消复制时不写入剪贴板。
- `node .github/qa/project-follow-recovery.cjs` 覆盖保存中后退、断网、丢失回执、原文恢复、来源冲突和迟到比对。检查服务端写入次数、请求体与幂等键、编辑内容、可见焦点和下一次 Tab。

## 项目空间与既有工作流

`node .github/qa/project-metric-fit.cjs` 使用临时登录态从「今日」进入待复核的线索有效率，再核对第 25 题的上次结果。320、390 和 1360 CSS 像素下检查两组名称、口径、完整数字和单位，无需横向滚动。逐字测量可见区域和遮挡，检查返回焦点、历史与当前结果隔离。可在命令后指定截图目录。

`node .github/qa/project-inspections.cjs` 从今日单题进入全部题，切换普通实验、逐日依据和 DID。在 320 像素宽、100% 与 125% 根字号下，向右读完和向左回看分别检查。每个数值至少要在一个停点完整可见。再开独立临时实例，在 320 和 324 像素的「记决定与下一步」里展开依据，核对长金额同列的多行标题。页面不写入工作区。本机可用 `CHROME_BIN` 指定 Chrome。

`node .github/qa/project-note-focus.cjs` 从今日用键盘打开「记决定与下一步」，输入后模拟切回前台，核对单次共享读取、草稿内容、Esc 取消零写入、确认保存单次写入、完成后回到原入口以及返回今日的项目焦点。覆盖 390 × 844 和 320 × 480 放大字号。可在命令后指定截图目录。分析更新后被拒、核对新回执和在手记内往返新旧版本的可见焦点由 `project-analysis-notes.cjs` 验证。

以下三项使用临时项目和合成数据。按键后检查实际焦点所在区域与可见性，测试过程不替用户聚焦提交后的目标。

- `node .github/qa/project-note-destination.cjs` 在编辑中送达新回执，核对并保存后分别确认「转为跟进」和「加入周报」。在 320 和 1360 像素检查原题回执、跟进来源版本、周报条目和归档完成，待重绘后再按一次 Tab。末尾可加 `follow` 或 `week` 单独运行。
- `node .github/qa/project-note-return.cjs` 从「今日」的待复核和等数据直达第 24、25 题。保存跟进后验证原题焦点、保存提示遮挡、回执与写入次数，按「返回今日」核对原分组及项目。
- `node .github/qa/project-late-question.cjs` 在窄屏放大字号，延迟返回原题的分析读取，主动将焦点移到「项目记忆」。恢复读取后，链接应保留焦点并留在视口内。

`node .github/qa/project-attention-index.cjs` 用[本机联调工具](../../tools/项目联调.md)在 25 个项目、200 道题中核对「今日」的实际项目集合。9 项待复核、12 项等数据、4 项重合，合计 17 个项目。进入第 25 题只读取指定回执，检查返回时的分组与键盘焦点、来源撤权后原链接失效。仅使用临时服务和模拟数据。

`node .github/qa/project-receipt.cjs` 模拟旧版服务、回执更新、授权变化及浏览器前进和恢复前台，检查链接仍指向原来的分析。若无法核实，应明确提示失效，避免将其他题目的数据带入决定。

个人复核的「查看依据」另由 `project-decision-review.cjs` 验证。从「今日」进入仅有一条待复核决定的项目，检查原始依据已展开、决定仍待本人核对，返回后再从常规提醒入口进入时保留折叠状态。

`node .github/qa/project-brief-scope.cjs` 使用本机模拟数据与内存剪贴板，检查草稿在切换角色或账号、项目撤权、读取中断和返回 403 时的已选数、跨页选择及复制范围，验证旧角色的迟到结果无法生成预览或完成复制。另检查读取时已移动的键盘焦点，以及两个位置链接到同一证据时的原位返回。

`node .github/qa/project-brief-batches.cjs` 使用临时 SQLite 和内存剪贴板，选择 14 项后，分别在首批请求和最后一次工作区复核时暂停响应。核对窄屏重复点击不会误入其他页面，按 Esc 或点击「取消核对」后仍保留 14 项，迟到响应不触发复制。再次确认时在第二批读取期间归档第一批的一个项目，核对旧稿停止复制，重新读取后只保留 13 个有效项目，确认新稿才写入一次。

`project-space.cjs` 还会在窄屏展开长项目名，从最近打开横条和弹窗进入详情，核对返回时的焦点和目录搜索词。另在宽 320 像素的独立会话把长卡滑出视野，检查横条高度恢复，再滑回核对全称仍然展开。

`node .github/qa/project-decision-review.cjs outputs/qa/bridge` 也随 `project-bridge.cjs` 运行。合成分析中有 3 条未关联线索。记下决定并退出 Chromium 后由本地客户端回传 0 条和核查通过，验证同一提醒的原始、触发、最新和个人核对版本。检查约定拆分与撤销、过期点击、忽略后的恢复、授权撤销，以及 1360、390、320px 布局。截图在 `outputs/qa/bridge/decision/`。

运行 `node scripts/build-worker.mjs` 后执行 `node .github/qa/project-review.cjs outputs/qa/reviews`。临时服务从两天 SID 观测出发，在 Chromium 分项确认决定和待办，完全退出浏览器后通过 HTTP 补齐第三天。只读连接先确认事件已落库，再重启服务，新会话核对目录计数、DID 基线、风险、暂缓、忽略和恢复。另在本地 SQLite 上调用构建后的 Worker 两次 `scheduled`，核对唯一事件和撤权。未连接托管 D1。

先执行 `node scripts/build-worker.mjs`。`node .github/qa/project-bridge.cjs outputs/qa/bridge` 用本地 SQLite 验证生成的 Worker 读取问题和历史并拒绝应用令牌，再在回环地址演练本地分析与如流接入。检查授权项目、重放、独立分析、早间简报、待收录隔离、复制前回执变化、同项目多问题切换、同口径与其他口径历史、1360、390 和 320 像素布局、长问题名和撤权及演示环境无连接器请求。仅跑接口可执行 `node adapters/project/check.mjs`。

上面的 `project-bridge.cjs` 还会另起临时实例执行 `project-analysis-notes.cjs`。可单独运行 `node .github/qa/project-analysis-notes.cjs outputs/qa/bridge`。覆盖 1360px 登录用户从分析到手记、跟进、周报和回查，390px 与 320px 仅本机演练。检查零值、新回传冲突、待产出、手记更正、已有草稿、历史版本、复制、下载、撤权和取消。所有数据均为模拟。

`project-sense.cjs` 随项目记忆演练运行。用同一句话核对桌面和 375px 手机的分项、取消、回执、同次记录、相反决定、无问号查询、线索转跟进与同步稿。在模拟 DID 里验证 2/2 天不满足三天约定。`project-materials.cjs` 同时检查按问题排序不会勾选材料或请求模型。

`project-memory.cjs` 在两个临时服务、两个独立浏览器与数据库中分别运行模拟版和 SQLite 走查，截图输出到各自的 `demo/` 和 `sqlite/` 子目录。保留同一浏览器从模拟版切换到登录版的场景。任何一组失败都会让整个命令失败。内存受限时在命令末加 `--serial`，单核环境自动串行执行。新增场景先加入 `scenarios`，仅适合单种环境时再加入 `demoOnly` 或 `sqliteOnly`。

群回复和聊天回执的「核对跟进」分别通过 `project-reply.cjs`、`project-inbox.cjs`、`project-reconcile.cjs` 走查。如流桥接演练用两个模拟群成员分别提排期和报进展，沿用现有频率限制。

`project-reconcile.cjs` 在公开模拟和临时 SQLite 中检查已解决阻塞、假设复核和独立跟进的关系。检查按版本核对、撤销选择、手记重新打开、保留跟进草稿和手机布局。通过 `project-memory.cjs` 运行。

材料选择的回归还会逐字比对「预览材料」和本地模型桩收到的快照，检查精简时的 SID、对话隔离及文案改写。超长分组和版位由 `tests/project-model-turn.test.mjs` 覆盖。

`project-materials.cjs` 使用临时 SQLite 和本地模拟模型。覆盖两段实验、35 条更新后的早期决定、跨页勾选与原文预览、切换模型、仅本轮携带、手机宽度和固定操作区。随 `project-memory.cjs` 运行。

群消息起草跟进的验证分两条路径。`project-inbox.cjs` 在临时 SQLite 中演练如流收录、修改摘要、按决定版本起草、解决时取消起草和确认后只写入一条跟进。`project-convert.cjs` 在模拟队列中切换消息和 AI 线索，检查草稿保留、选择隔离、关闭与忽略。

`project-convert.cjs` 在公开版模拟与临时 SQLite 中，从对话手记回执起草跟进、改写文字并找到原任务。检查未发出的对话草稿、手机端、待验证标识、编辑途中撤回或更正，确保没有额外任务和外部调用。由 `project-memory.cjs` 调用。

`project-proof.cjs` 同时走读本地追问与转草稿，检查普通实验旧版与 DID 引用，核对原组、窗口、排除日、探索性标记和版本链接，不发起新的取数。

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

`project-replacement.cjs` 检查群决定的独立收录默认值、切换消息保留编辑、双击、旧版本、手机及历史来源。自托管 `project-inbox.cjs` 用本机如流事件模拟器在真实 API 中核对两次决定、关联的版本、重复投递及工作区版本未变。

`project-browse.cjs` 从本地提问和项目对话查看第 2 段的复核，核对 36 条记录的翻页、分段、关键词、刷新、草稿、下载、320 与 390 像素布局。

`project-long.cjs` 随项目记忆测试运行。在演练和独立 SQLite 中，用 103 条进展覆盖首屏，核对早期两条复核、未验证想法和独立决定。检查每次提问只读一页，不调用模型、IM 或实验取数。实际下载并核对筛选记录。SQLite 中在第二页读取前插入一条新记录，验证旧下载会中止。

`project-proof.cjs` 随项目记忆测试执行。公开模拟模式用单版位 DID 锁定分段、分组、引用版本和窗口，SQLite 模式验证探索性排除和原引用更新后的历史版本。均不接真实数据或消息服务。

`project-lessons.cjs` 由项目记忆测试在演示和 SQLite 两种模式调用。覆盖类似项目的正反例、精确主题、无命中、跳转至原复核记录、批量读取和移动端。接口测试另外核对来源与目标的私密切换、跨公司、版本和撤回。

`project-recency.cjs` 核对本人明确记录的状态在 45 条无关进展后仍可见，后续新状态会使旧提醒消失。检查完整页复用和长项目最多一次补读。模拟设备间没有广播，在旧页面核对状态，验证概览、手记和对话都保留输入并停止过期预填。对话替换前先确认，带入后用手记版本复核，覆盖断网重试、关闭窗口、过期预览、忽略、重新提出、确认以及两条处理记录回到各自的手记版本。

`project-switching.cjs` 在项目 A 和 B 保留未发文字与手记预填，核对两个项目、全部项目及模型输入的边界。不写入浏览器存储。刷新后清除。

`project-recency.cjs` 还会确认同一条状态变更在脉络只出现一次，在时间线保留一个正式节点，依据撤回后仍能回到对应的历史版本。原始操作记录不删除。SQLite 环境额外构造 23 条随后忽略的建议，再从手记、项目脉络和对话回到原确认及当时的手记。检查无跨项目、无逐页搜索。

`project-present.cjs` 核对两个输入入口对「项目状态」给出相同的登记、手记和待确认区分。在选定公司模型时也应本地查阅。检查恢复不猜新状态、手记原文定位、建议变化、权限或版本变化、读取失败与移动端。点击「状态」后可直接带入有依据的状态。覆盖窄屏、未发送文字、重新核对和跨设备更新。

`project-minutes.cjs` 在概览和项目助理输入混合纪要，核对跨越原先 1,000 和 2,000 字边界的真实文本输入、3 万字符限制、草稿保留、手机操作、资料出处、未确认行、手记与跟进，验证原需求和实验未被改变。`project-boundary.cjs` 另核对选择模型后输入仍留在本地。

`project-extract.cjs` 随项目记忆测试在演示与本机 SQLite 两种模式执行。选第二条待办、改写后保留出处、确认决定、更正假设、移动原句、正文改版、旧版超出保留范围和出处提醒均有浏览器断言。服务端覆盖多人同时摘录、可见范围改变和伪造摘录。

`project-story.cjs` 由项目记忆测试接续运行，检查手机导航、发生时间与收录时间、换组前后、筛选范围内的回顾草稿、原文跳转，以及已确认来源与待收录摘要的隔离。

项目线索有两条隔离的验证路径。演练模式下从「模拟群消息」收录如流摘要和 AI 待验证假设，断言没有公司 API 请求。自托管模式下 `project-inbox.cjs` 在回环地址用测试凭据把模拟事件送进如流桥接，再经 SQLite 服务完成编辑、收录和重读。两者均没有实际登录如流。

`project-queue.cjs` 从已收录摘要追问待处理数量，按来源打开线索，检查忽略与收录后重查、草稿保留、手机布局和变更建议入口。`project-inbox.cjs` 核对本地 API 只在用户打开核对框时取正文。`project-boundary.cjs` 在公司模型模式下核对数量查询和群消息回顾不请求模型。

`project-trail.cjs` 在早期决定上确认一次调整，再写入 103 条日常进展。检查按分段和来源回顾、旧决定与撤回、延迟响应、清空筛选、阅读标记和窄屏链接。确认每个范围问题只读取一页记录。

`project-handoff.cjs` 通过项目页面录入三条跟进，检查日期缺失、独立排期、短句提问、交接入口、已保存文档与指定跟进之间的跳转。手记页可见时不预读建议正文。移动端检查已处理跟进仍可从旧链接回查。演练和临时 SQLite 都要通过。

`project-citations.cjs` 同时检查项目概览、文档目录、问答的核对范围，同篇并列新旧版本不误报，预览和侧栏共用一次请求。保存交接文档，再改变决定、复核假设并撤回阻塞。检查旧版和最新链接、文档引用去向、撤回前提示、在手记里按序号追问、旧词显式查找、撤回后问答和草稿不再复述旧文档摘录、文档预览、移动窄屏、下载正文、只读批量查询、不同项目链接、服务失败重试和另一端改项目后重读保留草稿。`project-handoff.cjs` 另检查已处理跟进的原始引用。

`project-versions.cjs` 在临时 SQLite 里模拟两台设备，关闭窗口间通知。在项目记忆、对话、项目脉络上分别复现撤回、更正、更新跟进，检查新草稿生成前按版本复核，并验证重查、慢请求取消、保留输入和搜索范围。仅用本地临时账号。

`project-memory.cjs` 会在独立浏览器上下文继续执行 `project-attention.cjs`。后者覆盖共享与私密提醒、问答、跟进复核、延迟补齐、桌面和手机布局。SQLite 走查仅替换外部概览的 GET 结果，用于重现分段变化、刷新失败、真实零值与合并读取。

使用 Node.js 24 和带中文字体的 Chrome 或 Chromium。脚本只使用临时数据库及模拟 Hive 数据。请在未配置生产连接的测试环境执行。页面脚本依赖锁定的 playwright-core，通过系统 Chrome 运行，必要时以 CHROME_BIN 指定路径。此目录不进入公司部署包。

```sh
node --test tests/*.test.mjs
node .github/qa/year.mjs --output outputs/qa/year.json
npm ci --prefix .github/qa --ignore-scripts --no-audit --no-fund
node scripts/build-worker.mjs
node .github/qa/screens.cjs outputs/qa/ui
node .github/qa/project-review.cjs outputs/qa/reviews
node .github/qa/project-inbox.cjs outputs/qa/inbox
node .github/qa/project-space.cjs outputs/qa/project-space
node .github/qa/project-memory.cjs outputs/qa/project-memory
node .github/qa/report.mjs outputs/qa
```

打开 `outputs/qa/index.html`，按尺寸展开，点击截图查看原图。可在最后一条命令末尾传入上次的 `year.json` 路径。主分支会尝试下载上一次成功推送的同规模结果，历史缺失时照常执行。GitHub Actions 的 `flowdesk-verification` 保留结果和截图 14 天，`flowdesk-year` 保留测量数据 30 天。首次接入没有历史对照。性能数据受机器与负载影响，仅用于趋势判断。历史文件仅解析已知数值，不能改变测试成败。

## 项目承接、复核与公司隔离

先运行 `node scripts/build-worker.mjs`。沿用上文的 Chromium 环境，在独立目录运行。仅使用内置模拟身份、临时 SQLite 和回环服务。Worker 演练使用构建产物与本机 SQLite 模拟 D1。实际托管定时触发仍需部署方核对。

```sh
node .github/qa/project-review.cjs outputs/qa/reviews
node .github/qa/project-bridge.cjs outputs/qa/bridge
node .github/qa/project-editions.cjs outputs/qa/editions
node .github/qa/project-lineage.cjs outputs/qa/lineage
node .github/qa/project-lineage-refresh.cjs
node .github/qa/project-corrections.cjs outputs/qa/corrections
node .github/qa/project-materials-receipt.cjs outputs/qa/materials
node .github/qa/project-portability.cjs outputs/qa/preferences
FLOWDESK_HISTORY_SCALE=320 node --test tests/project-history-scale.test.mjs
node .github/qa/project-upgrade.mjs
node .github/qa/project-upgrade.mjs 799efa1
node .github/qa/project-upgrade.mjs 8a3e866
```

V2.2 走查使用 Node 24 和临时数据库。`project-review` 在 1440 和 375 像素下检查关页补数、草稿、跟进和工作报告。编辑途中订正原始观测，核对旧数字只读、上次补充可找回、保存后能从原约定跳回分析。`project-lineage-refresh` 验证在途撤权和切回前台。`project-corrections` 核对三期版本链、订正、撤回与历史报告不被改写。加入 `8a3e866` 基线可验证不替旧提醒补造快照。

`project-bridge` 验证按题分析、分页、决定与回执。`project-upgrade` 使用已提交的 HEAD 和本地 Git 历史，默认从 `f6a57ac` 演练。第二条路径需要本地有含 `799efa1` 的 V2 草稿历史。新旧版本分别启动，停用新增能力后核对旧数据及回退。不要把未提交的工作树改动计入该测试。

## 怎么看结果

- 年度数据包括 2,000 条需求、300 个切组实验、600 个分段、365 天经营、50 名成员、552 份报告和 100 个看板。1 个实验覆盖全年，另外 299 个各 28 天。业务数据通过实际 API 构造，审计记录用 SQL 补足到 10 万。读取、写入、权限、幂等、分页和重开后内容有断言。按接口分别报告新建连接和复用连接的耗时，保留所有测量样本。运行时如需约束资源，Linux 可在年度命令前加 taskset 并选择本机允许的两个逻辑核。
- `tests/experiment-consistency.test.mjs` 验证多版位普通实验与 DID、迟到数据、换组、不可计算的 CPA、跨模块摘要及历史引用。按保存时点核对快照，避免把当前数据回写成过去的报告。
- `tests/experiment-lifecycle.test.mjs`、`tests/collaboration-flow.test.mjs` 和 `tests/workday-boundaries.test.mjs` 覆盖分段、排队与超时、服务重开、结案、多人提交、已提交但丢失响应、撤权及北京时间边界。使用本地模拟的身份与源端响应。
- Chromium 直接读取打包后的 Worker，拒绝非测试来源与非只读请求。4 个宽度分别核对 35 个具名状态，另验证历史 SID 检索、日期排除与恢复、比较组选择、逐日核对、两处 Excel 下载、引用跟进、日会与周报回查、项目搜索与返回。多版位 DID 回查用例在独立内存库预置引用，模拟窗口结束后的数据反转，滚到概览后核对选组、天数与涨幅。浏览器仍只发起读取请求。按状态名称核对四套皮肤下的顶部标签、筛选、列表、看板和甘特图的实际文字色及底色。断言覆盖多选刷新、清空、分析方式和数据源切换、同屏关键指标、弹窗焦点与边界、数据源与调度就绪、皮肤切换。页面异常或断言失败会阻断稳定版。检查控件名称时使用标签和提示等候选信息，不能替代真实读屏测试。小尺寸和疑似裁剪清单供人工复核。截图反映测试视口，未做逐像素图片比对。
- 每个宽度使用独立模拟会话，浏览器使用小型可核对样本。年度压测单独测服务接口。未覆盖公司真实 SSO、Hive、生产并发或实际人手操作时间。

`project-sharing.cjs` 在共享项目概览、随手记、问助理里核对同步稿的时间和来源，覆盖另一个设备静默更正、放弃修改、复制被拒、手机与模型模式。模型与剪贴板均在隔离浏览器中模拟，编辑的同步稿不进入请求、项目或本地存储。

`project-measurement.cjs` 在演练模式用推荐卡排序的模拟 DID 补齐事件，临时 SQLite 则单独替代汇总 GET。核对可用组、有效天数、口径变化、读失败、授权变化、显式选用新版本和剪贴板被禁用时的全文。核对操作不触发上游取数或改变项目。

`project-recent.cjs` 核对目录中保存的手记、更新版本、撤回后的回退、文档与状态变更定位，以及手机和桌面键盘导航。临时 SQLite 用 65 个同类项目检查按可见区域合批，模拟一次读失败和另一个客户端改动项目。`project-sync.cjs` 同时检查第二个窗口新写的阻塞与版本链接一致。

`project-feed.cjs` 核对同一条来源在目录和概览的链接。包含按收录时间排序的旧群消息、更正与撤回、带版本的文档、同次保存的操作记录去重、未提交输入、原文转义、临时故障与手机布局。

`project-period.cjs` 从随手记、概览和对话发起本周、上周查询。核对快捷切换、输入保留、来源链接、跨设备改动后草稿复核、选中公司模型时仍在本地查询、多种来源混合翻页、项目变化时阻止旧页拼接及窄屏显示。

`project-snapshot.cjs` 在复制项目摘要前，模拟另一设备静默撤回、更正和新增跟进，含同一更新时间的正文变更。核对一次校验、当前页输入保留、窄屏、校验暂不可用、系统剪贴板被拒、慢请求期间重复点击和离开项目。

`project-visit.cjs` 先打开概览，再登记进展。回目录后重进，核对登记信息和手记版本、撤回后的提示、快捷入口、对话、窄屏、个人阅读标记和本机保存范围。概览不会因对照再发一次读取请求。

`project-model-fresh.cjs` 用临时 SQLite 项目和本地模拟模型核对不附手记的提问。覆盖项目静默变化、刷新后保留输入、响应期间变化、旧回答转文档和手机界面。服务端回归另验版本撤销、跨公司及上游请求体。

`project-paper.cjs` 用模拟版和临时 SQLite 打开含长段讨论的纪要，核对当前文档问答、直接定位原文、已完成事项、窄屏、输入保留与手动重查。另验未保存稿、旧版本、另一设备静默改版、公司模型开启时仍用本地查阅。

`project-paper-follow.cjs` 在文档中完成第二条跟进，改写措辞，回看原文和关联状态。覆盖手机表单、两次点击、准确定位、输入保留和另一端先登记时刷新重查。

`project-paper-pages.cjs` 以同一份 13 项纪要验证分页、待办状态筛选、移动端滚动和查阅时另一端先处理。草稿注明当前筛选和覆盖范围，保留逐条来源。

`project-library.cjs` 从项目概览和助理按原句找资料。覆盖命中放量字样、单行定位、手机宽度、模拟公司模型零调用、异端变更后手动重查、翻页和退出旧版。

`project-directory.cjs` 在另一篇稿件未保存时搜索、键盘浏览、跳转原文、回到暂存稿。验证窄屏、切换后清空、搜索词不持久化和无远端写操作。

`project-passage.cjs` 只在临时 SQLite 中运行。用浏览器拦截的本地模拟模型验证正文筛选、切换后取消勾选、三行上限、窄屏预览与真实请求体逐字比对、后续历史隔离、转草稿出处、另一端编辑后不发送旧摘录。
