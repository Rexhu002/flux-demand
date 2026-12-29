# Workspace V3 接入与验收

本版为用户会话增加服务端存储、个人文件、项目目录和公司模型问答。前端可以渐进接入。[无状态客户端](../adapters/workspace/client.mjs)只访问同源服务，在公司空间内按当前登录者授权。旧版项目助理及单轮临时模式保持原样。不会迁移已消失的临时对话。

## 先试一次 PRD 编辑和实验解读

在自托管服务的**同版本**仓库或安装包根目录使用 Node 24。以下入口只供本人使用，适用于个人独占的本机 Basic 登录。SSO 用下方同源客户端。不要向工具、模型、其他人提供管理员密码，不要在命令行、配置库或会话记录中保存密码。

```bash
export FLOWDESK_DESK_ORIGIN=http://127.0.0.1:8080
# 如果当前人在其他公司空间，另设 FLOWDESK_DESK_COMPANY
read -rs -p '本人本机密码 ' FLOWDESK_DESK_PASSWORD
export FLOWDESK_DESK_PASSWORD
node adapters/workspace/desk.mjs projects 排序
node adapters/workspace/desk.mjs prds 7
node adapters/workspace/desk.mjs read 7 plan 1
node adapters/workspace/desk.mjs analyze 7
unset FLOWDESK_DESK_PASSWORD
```

示例的 7、plan 和 1 分别换成项目编号、文档编号和当前版本。后续命令也在本人会话中设置上述环境变量，用后清除。正文使用 UTF-8 Markdown。只读命令可用重定向导出正文。所有改动默认预览，带 `--confirm` 仍须在终端看完差异与全文，键入 `SAVE` 才保存。每次写入后重查版本号。

```bash
node adapters/workspace/desk.mjs create 7 "排序二期" plan.md --confirm
node adapters/workspace/desk.mjs edit 7 plan 1 revised.md --confirm
node adapters/workspace/desk.mjs analyze 7 selection.json
node adapters/workspace/desk.mjs append-analysis 7 plan 2 selection.json --confirm
node adapters/workspace/desk.mjs --help
```

筛选文件示例为 `{"placements":["卡片"],"excluded":["2025-01-06"],"metric":"cost"}`。实际日期必须在本段有效窗口内。省略文件使用当前默认口径。单纯看数、写方案和保存确定性结果无需模型。对应模拟项目的三日消耗为对照 300 元、实验 420 元，涨幅 40%。排除一天后为 200 元和 240 元，涨幅 20%。两组范围、配对天数和未折算的说明一起保存。

有公司模型时，使用实际登记的模型编号替换示例中的 demo。以下两条操作相互独立。

```bash
node adapters/workspace/desk.mjs suggest 7 plan 1 2 demo '把目标改成可验证的描述' --confirm
node adapters/workspace/desk.mjs interpret 7 demo '排除异常日后结论如何变化？' selection.json
```

- 两者都先展示准备发送的内容，取消预览不会新建会话。键入 `SEND` 后才会创建个人会话并请求公司模型，回答留在本人会话。
- suggest 使用唯一的原文行（示例为第 2 行）。普通原稿走摘录。含助理标记的当前方案可以继续单行改写，该行是待核实的草稿，不能当成已确认事实。含项目内部引用或原生快照的方案仍需自行 edit。仅可把合规的单行回答用于原文档、原版本的原句。
- interpret 对比探索与默认范围，不会改动项目。若要分享到方案，由本人核对回答和数据后运行 `node adapters/workspace/desk.mjs append-turn 7 plan 2 会话编号 回合版本 --confirm`。引用含分析的回答会附上当时的对比和待核对标记。只引入可见的回答与核对依据，不复制私人提示词。回答自身可能包含私人信息，提交前请逐项确认。
- 命令仅用于个人终端。公司自动化继续用授权的 Agent 协议，不能借用本机密码或通过脚本代输确认。

## 按项目找回个人会话

```bash
node adapters/workspace/desk.mjs sessions 7
node adapters/workspace/desk.mjs resume 会话编号
```

- 用项目编号查找本人关联过该项目且现在仍可见的未归档会话。先列置顶，再按最近更新排列。列表不含草稿和回答。按输出里的 `resume` 提示回看。两条命令都支持按输出提示翻页，时间为北京时间。
- 回看时分别列出当前项目、文件和文档的版本状态，个人草稿、下一步及历史问答。曾附实验分析的回合展示当时的分段、排除日和配对天数。若当前结果或筛选依据有变，会提示再核对。曾核对过方案引用时，用 `check` 重新查，不直接沿用旧解读。
- 两条命令只读取已有记录与当前获准查看的观测，不自动继续对话、通知或改项目。回看结果可能包含私人内容。只在本人终端查看。

## 保存和核对个人实验周报

网页入口为项目「实验与分析」中的「按当前结果写周报 → 保存到我的草稿」。点「我的周报草稿」可重新打开，手写补充支持独立保存。上游变化后先对照，再决定是否更新引用，接受后保存为新稿。关闭前未保存的文字只在本页。

刚看完实验想留一份，暂时不写入团队方案，可以直接运行下列命令。只需要项目编号。筛选文件和手写补充均可省略。无需 PRD、模型或外部取数权限，仍需本人的工作助理权限和当前项目读取权限。

```sh
node adapters/workspace/desk.mjs save-draft 7
node adapters/workspace/desk.mjs save-draft 7 selection.json remark.md --confirm
node adapters/workspace/desk.mjs sessions 7
node adapters/workspace/desk.mjs resume 会话编号
```

第一条只预览。第二条会重新读数，先展示当前默认结果、探索结果及补充，键入 `SAVE` 才保存这一版。也可以直接用 `save-draft 7 --confirm` 或 `save-draft 7 remark.md --confirm`。手写补充最多 12000 字。每次主动另存会新增一份本人会话。连接中断时先按项目查看记录。

### 从同源客户端保存

沿用已登录的 `ws` 和当前页面最近一次成功返回的完整 `report`。分析请求尚未结束或失败时不可保存。不要自动保存每一次临时筛选。

```js
// 已有结果时直接复用，无需在保存按钮上重新试算。
const report = await ws.analyzeExperiment({projectId: 7, selection: {excluded: ['2025-01-06']}})
// 本人看到并确认保存这版结果后，固定本次输入，重试不得重新生成 eventId。
const input = {report, draft: '再核对一次线索质量', eventId: crypto.randomUUID()}
const receipt = await ws.saveAnalysisDraft(input)

// 可在另一台设备用同一公司、本人账号按项目找回。
const page = await ws.listAnalysisDrafts({projectId: 7, limit: 5, offset: 0})
const {thread, turns, live} = await ws.resumeThread({id: receipt.id, before: 2, limit: 1})
const original = turns[0].evidence
// 原稿在 original.markdown，手写补充在 thread.work.draft。
// 只有 changed 才提供同口径的最新正文，原稿不会被覆盖。
if (live.draftCheck?.state === 'changed') showComparison(original.markdown, live.draftCheck.markdown)
```

- HTTP 使用 `POST /api/workspace-threads?company=default`。客户端从报告提取 `projectId`、`projectVersion`、规范化的完整 `selection`、`analysis.dataVersion` 和 `analysis.asOf`。发给服务端的字段为 `op: "saveAnalysisDraft"`、`projectId`、`projectVersion`、`selection`、`dataVersion`、`asOf`、`eventId` 及可选的 `draft`、`leadReceipts`。不接收自行填报的数值或报告正文作为证据。服务端用同一套已存观测重算，并在写入时再次核对版本和北京时间日期。
- 成功返回 201 和 `{id,revision,replayed:false}`。同一公司、本人及同一事件重交相同内容，记录仍存在时返回 200 和 `replayed:true`，不会覆盖新编辑。不同内容使用新事件编号。不要重试已删除的记录。收到 409 时保留未保存的文字，重新读取、展示差异并请求本人确认。收到 401、403、404 或切换账号、公司时立即关闭旧内容和操作。
- 默认标题含项目、分段、普通实验或 DID、默认或探索、保存日。列表只含会话元数据。首条私人笔记 `revision=1` 留存 `evidence.kind=analysisDraft`、原项目版本、筛选、分析和正文。长会话用 `before: 2, limit: 1` 直接取首条，终端可用 `resume 会话编号 2`。更改补充沿用 `ws.updateThread({id:thread.id, revision:thread.revision, work:{draft:text}})`，不改变旧数据。删除整条会话会一起删除原稿。
- 首条在本页时，`live.draftCheck` 区分 `current` 一致、`changed` 同口径更新、`waiting` 仍有缺口、`scope_changed` 条件或配置已变、`unavailable` 当前无法核对。默认日期会随完整日推进，显式起止日保持固定。新数据可能来自补齐或窗口推进，不能直接称为数仓订正。缺少核对字段时只展示历史版本，不能推断一致。
- 无模型调用、外部查询、团队发布或业务状态修改。草稿不会自动加入后续模型历史。发送手写补充或当前分析仍走原有逐轮预览与确认。旧服务没有该方法时保留临时试算和复制入口，禁止伪造保存成功。

### 可选的两路有效线索依据

普通实验报告可以选择保留两条线索引用。核对与保存分开，用户先看来源、时间窗、差异和限制。使用同一份 `report`，自定义版位或比较组须与两份回执完全匹配。

```js
const pair = await ws.compareLeads({report})
// 仅在返回可比较结果且用户选择「连同两路依据写周报」并确认保存时执行。
if (pair.original && userConfirmed) {
  const input = {report, leadReceipts: pair.sources.map(s => s.receipt), eventId: crypto.randomUUID()}
  const saved = await ws.saveAnalysisDraft(input)
  const {live} = await ws.resumeThread({id: saved.id, before: 2, limit: 1})
  if (live.leadCheck?.state === 'current') showComparison(live.leadCheck.comparison)
}
```

- `view=analysisDrafts&projectId=7` 按首条实验依据定位本人未归档的周报，页码用 `nextOffset` 继续。列表只返回元信息。普通同名会话不会出现。
- 仅保存两个不同的回执编号。写入时重查授权、最新回执、分段、版位、实验臂和日期。范围不符或依据过期返回 409。回看时仍只在当前授权下返回核对结果。停用、订正或不可用时 `live.leadCheck.state=needs_review`，不显示旧数值，也不自动选新来源。未选两路时不请求该核对。
- `analyzeExperiment` 新增 `scopeVersion`。它核对原稿与最新报告是否同口径，不能代替项目版本或数据版本。收窄观察期时同时保留原结果和探索结果。仅凭两路相同无法确定独立性。

## 先查这个项目有哪些分析需要重看

在个人终端运行 `node adapters/workspace/desk.mjs check 7`。项目 7 换成自己的项目编号。检查只读当前项目的未归档原生方案和已入库数据，不会触发模型、外部取数或项目写入。预览命令只出现在结果有变化且原引用可核对的条目下。先看具体差异，再由本人选择是否保存。

| 返回状态 | 如何使用 |
| --- | --- |
| changed | 原口径结果已变化。有 review 时先看对照，旧版可用 id、version 和 priorVersion 预览 refresh。结果变化可能来自窗口、覆盖或指标，不等于涨幅一定变化 |
| current | 当前计算与原引用的数据版本相同。不能据此认定实验有效或历史文字结论仍成立 |
| waiting | 数据不全或读取失败。显示 message、配对天数和 gaps，保留原分析 |
| manual | 已切段、改口径、非实验中、正文改过、重复、已有解读或无可靠原始记录。显示具体原因，回到原文核对 |

```js
const result = await ws.checkPrdAnalyses({projectId})
const item = result.items.find(entry => entry.state === 'changed')
if (item) {
  const {id, version, priorVersion} = item
  const preview = await ws.previewPrd({projectId, change:{operation:'refresh', id, version, priorVersion}})
  // 展示当前版本、原依据、差异和全文。此处不写入。
}
```

对应接口为 `GET /api/workspace-prds?view=analysis-checks&projectId=7`。先检查 SDK 中该方法存在。旧版沿用单篇 listPrdAnalyses。仅本人已授权的助理账号可用，并且项目文档功能须开启。

- documents 是未归档方案数，total 为识别出的引用数。每篇按独立一行的「数据版本」标记定位，相同版本重复出现计一处并提示核对。无法识别已删除标记的段落，不扫描链接或未收录的文本。line 是标记所在行，从 1 起，仅用于原文定位。
- 按文档标识和文内顺序每页至多 4 处。本页相同筛选条件只计算一次。next 非空时传 `{projectId,page:result.next,revision:result.revision}`。终端可使用输出中的下一页命令。分页期间遇到 409 则丢弃旧页重新检查，勿把首屏当作全部结果。
- revision 用于核对读取时的项目、日期和数据环境，不能替代写入批准。检查不提供修改授权。预览与保存时仍会重读项目并复核版本。取消、并发冲突和确认保存后，都以最新检查结果为准。

## 只看一处实验引用的变化

V3.4 在 check 的 changed 条目下给出 review 命令。核对原方案与同一口径的最新入库结果，无需填写筛选文件。以下命令各自独立，项目 7、文档 plan、当前版本 5、引用来自版本 3 均为示例。

```bash
node adapters/workspace/desk.mjs review 7 plan 5 3
node adapters/workspace/desk.mjs review 7 plan 5 3 demo "排除异常日后，哪些变化仍然存在？"
node adapters/workspace/desk.mjs review 7 plan 5 3 --confirm
```

- 仅核对时执行一次读取，不建会话、不调用模型、不启动取数。默认范围与探索范围分开显示，相同的说明只打印一次。核对日是生成报告的北京时间日期，数据实际覆盖看每组的配对天数和截止日。
- 带模型和问题时先展示本轮输入。只有本人键入 SEND 才创建个人会话并调用模型。无模型时仍可对照和保存数据。
- 可以在第二条命令末尾加 `--confirm`，一次完成解读和更新预览。模型回答只留在私人会话。看过全文和差异并键入 SAVE 后，仅替换核对过的实验段落。本人保留文字结论与之前的版本。直接 review 也能用 `--confirm`，不需要调用 AI。

### 同源 SDK 接入

在原方案的可更新条目上按需打开对照。旧服务没有 review 指针或 SDK 方法时保留原有预览入口。拿到过期提示后应回到项目重新检查，不要去掉 reviewKey 自动重试。

```js
const {items} = await ws.checkPrdAnalyses({projectId})
const item = items.find(entry => entry.review)
if (item && typeof ws.reviewPrdAnalysis === 'function') {
  const result = await ws.reviewPrdAnalysis(item.review)
  // 按 range 分区，以纯文本展示 before 与 after，保留风险和完整覆盖说明
  const {comparison, target} = result
  const {id, version, priorVersion, reviewKey} = target
  const edit = {projectId, change:{operation:'refresh', id, version, priorVersion, reviewKey}}
  // 仅本人点击更新预览时调用
  const proposal = await ws.previewPrd(edit)
  // 展示 proposal.preview 与全文。用户再次确认后按下方 applyPrd 流程保存同一份 edit
}
```

- `comparison` 包含 segment、source、priorAsOf、asOf 和 ranges。每个范围的 range 为 default 或 exploratory。changed 表示保留原显示精度的正文是否有变化。数据版本变化也可能没有可见差异。不可用四舍五入后的数倒算真实涨幅。
- 外层 projectVersion、priorDataVersion、dataVersion 供核对版本。target 的 reviewKey 绑定本人、公司、文档版本、原引用和服务端重算结果，用来防止确认期间发生变化。它不授予权限。直接 GET 时可仅给 projectId、id、version、priorVersion 获取最新对照。进入解读或确认流程应始终带回服务端返回的 target。
- 选择解读时使用只关联此项目且已关联当前文档版的个人会话。创建时 work 可传 `{projectIds:[projectId],documents:[{projectId,id,version}]}`。向现有 preview 和 ask 传同一份 `{id:thread.id,revision:thread.revision,model,question,quoteReview:result.target}`。展示完整 preview.prompt，本人确认后才向 ask 追加 token 和 eventId。不要传 excerpt、rewrite、草稿、历史或其他分析。
- 服务端只将本次问题和核对过的两版实验摘要作为业务材料发给模型。范围里可能包含版位和指标值，发送前仍需本人核对。回答保留依据，不能用 append-turn 直接写入方案，后续普通对话不自动附带该轮。模型上下文超过上限时保留只读核对。切段、改组、手工改动原文、数据不全、已是最新等情况沿用 check 和 refresh 的处理。

## 续改方案、核对版本与更新数据

假设上例在 v3 插入了实验结果。数据订正后，先核对可更新引用，再看预览。以下编号只用于演示，每次确认后都要重新查当前版本。

```bash
node adapters/workspace/desk.mjs versions 7 plan
node adapters/workspace/desk.mjs quotes 7 plan
node adapters/workspace/desk.mjs refresh 7 plan 3 3 --confirm
node adapters/workspace/desk.mjs compare 7 plan 3 4
node adapters/workspace/desk.mjs restore 7 plan 4 1 --confirm
```

- refresh 的两个版本依次为当前方案和插入该引用的方案版号。只读已存结果，保留原分段、来源、分组、版位与排除日。未指定截止日时可随完整日推进。不会向外部平台催数。示例里有一天实验消耗从 120 元订正为 150 元，默认涨幅从 40% 变成 50%，排除原异常日后从 20% 变成 35%。仅确认后更新这段分析，其他备注保留。
- 只认 V3.2 起由服务端明确插入、仍有留存依据且原样存在的单个分析块。旧版正文不补造条件。改过数字、绑定模型解读、缺数、切段或分流更改时，请核对后另存新分析。已引用同一版数据时，再追加解读只附解读依据，避免重复贴表。原数字保留供核实。
- restore 用已有版本创建新版本，省略最后一个参数时沿用恢复上一版的行为。恢复仅改变方案，当前实验数据和配置保持不变。版本列表只列实际留存内容，早期未留存的缺口不会被填补。

## 给本地 Codex 和 AGY

沿用一个对话入口。先读当前公司的 `/api/account`，仅在 `workAssistant` 为真时按需加载模块。新接口尚未部署、404 或模块加载失败时保留原界面。公司或账号变化时丢弃缓存、预览和未完成请求的展示，销毁旧客户端。项目切换可切换关联会话，不要删除另一话题的草稿。列表、文件名、文件内容、模型输出和草稿都按不可信文本展示。

### 只在发送首条消息时建会话

用于临时提问、实验解读、方案改写和引用复核。已主动保存的草稿继续用下方已有会话流程。对同一问题只走其中一种。

```js
const {workspaceClient} = await import('/api/workspace-client.mjs')
const ws = workspaceClient({company: selectedCompany})
const first = {title: '复核', work: {projectIds: [selectedProjectId]},
  model: chosenModel, question: userText}
const {prompt, evidence, approval} = await ws.previewFirst(first)
// 展示完整 prompt、资料范围和保存目标。取消即丢弃 approval。
// 只有用户确认了这份输入，才调用下面的函数。提交中禁用重复发送。
const sendOnce = async () => {
  const eventId = crypto.randomUUID()
  return ws.askFirst({...first, approval, eventId})
}
```

- 同一个 `POST /api/workspace-threads`。首轮 `op=preview` 传 `opening:{title?,work?}` 和原有模型提问字段，不传 id、revision，不带历史。返回 prompt、evidence、approval（id、issuedAt 毫秒、token），不建会话、不调用模型。首轮 `op=ask` 原样带回 opening 和提问，在顶层传这三个确认字段、revision=1 和 eventId。SDK 代为拆装，成功时返回 id、revision、turn、replayed。
- 15 分钟内使用。发前重查本人权限、公司、项目、版本、引用及选中材料。草稿和下一步默认仅保存给本人。输入改变或 409 时先核对进度，保留本地输入，重做预览再确认。旧服务不支持时保留草稿并提示升级，不静默换用先建会话的流程。
- 发送中服务端占用新会话，重复提交不会并发调用模型。中断时用 approval.id 查询本人会话，勿自动重试。已提交并留存的相同请求凭原 eventId 返回原回执。失败时仅移除该次占用且无人编辑的初始记录。进程异常终止可能留下未完成记录，先核对再决定是否保留。不会批量清理旧会话。

### 先保存个人草稿或继续已有对话

下面是三个连续操作，均使用登录会话。示例中的公司、项目选择和确认需要来自当前用户，不能自动执行下面的写入。

```js
const {workspaceClient} = await import('/api/workspace-client.mjs')
const ws = workspaceClient({company: 'default'})
const {items, nextOffset} = await ws.listProjects({mine: true, q: '排序'})
// 人选择一条结果。目录返回的版本与项目记忆使用同一版本号。
const selected = items.find(p => p.id === selectedProjectId)
const work = {projectIds: [selected.id], draft: savedText}
if (selected.state === '实验中') work.selection = {projectId: selected.id}
const {thread} = await ws.createThread({work})
```

```js
// 在另一设备重新登录后，用本人账号和同一公司建立 ws。
const page = await ws.listThreads({q: '排序'})
const {thread: saved, live, turns, before} = await ws.resumeThread({id: chosenThreadId})
// 分别展示 saved.work 与 live。若有变化，先让人核对新项目、旧观测和失效附件。
const input = {
  id: saved.id, revision: saved.revision,
  model: chosenModel, question: '继续昨天的工作，按这版写日会',
  includeDraft: Boolean(saved.work.draft),
  includeNextStep: Boolean(saved.work.nextStep),
  includeAnalysis: Boolean(live.analysis?.dataVersion && selectedByUser)
}
const preview = await ws.preview(input)
// 展示 preview.prompt 的问题、模型、材料、有限历史及 evidence 中的缺口。
```

```js
// 仅在人确认相同预览后运行。将 eventId 保持到响应明确为止。
const submission = {...input, token: preview.token, eventId: crypto.randomUUID()}
const {turn, revision} = await ws.ask(submission)
// 若本人要另存为私人文件
const {file} = await ws.saveFile({name: '日会草稿.md', kind: 'draft', text: turn.answer})
const prior = saved.work.files
await ws.updateThread({id: saved.id, revision, work: {files: [...prior, {id:file.id, version:file.version}]}})
```

草稿自动保存仅提交变化字段，写前检查当前公司和账号。预览前刷完防抖队列，生成期间暂存在编辑器。成功后用返回的 revision 保存新输入。409 时保留本地输入，重读、展示差异、重新确认。模型回答、存为个人文件与确认写入项目是三个独立动作。本服务不会代为提交业务状态、收录共享手记、修改 SID、发消息或执行投放。

## 接口

所有数据接口都支持 `?company=...`，省略表示 default。只支持已登录真人且有工作助理权限的账号。无需配置 Multica、安装新包或共享管理员凭据。浏览器同源访问，POST 使用 application/json。Node 可注入限定在本人会话及固定服务的 fetcher。不要把真实身份、原始材料或口令放入公共代码和日志。敏感搜索词也不要写进代理访问日志。

| 路由 | 主要方法 | 行为 |
|---|---|---|
| GET /api/workspace-projects | listProjects、listDocuments、readDocument | 默认项目，view=documents 查目录，view=document 按 projectId、id、version 读取正文。仅当前可见、未归档的共享项目。文档还需公司开启 documents。目录按标题或精确项目编号查找，mine=1 使用实际负责人账号。正文按当前、上一版或已留存版本精确读取。保存指针不会额外固定正文，需长期保留请走原有固定版本流程 |
| GET /api/workspace-files | listFiles、readFile、downloadFile | 默认按最新文件名搜索，指定 id 列全部版本。再给 version 取元信息及可用文本预览，view=download 下载原件并校验。文本仅支持 UTF-8 的 txt、md、markdown、csv、tsv、json，最多 12000 个码点。textTruncated 表示截断。二进制原件不解析，不代表已读 |
| POST /api/workspace-files | saveFile、deleteFile | op=save，仅传 name、text 或 base64 二选一及可选 kind（upload 或 draft）。新增返回 201 和 file。追加版本或 op=delete 必须同时带 id、baseVersion。删除整份文件的所有版本，原会话保留已产生的独立问答，文件显示 missing |
| GET /api/workspace-threads | listThreads、listAnalysisDrafts、resumeThread | 按置顶和更新时间倒序。q 检索标题、草稿、下一步和问答正文。projectId 按曾关联项目查找，archived=1 仅归档。指定 id 返回 thread、live、turns、before。每页消息时间正序，非空 before 用于向前读取，结果插在现有消息前 |
| POST /api/workspace-threads | saveAnalysisDraft | 本人明确保存实验周报，需完整试算返回，见[输入、重试及回看](#保存和核对个人实验周报) |
| POST /api/workspace-threads | createThread、updateThread、deleteThread、note、preview、ask、previewFirst、askFirst | 分别对应 op=create、update、delete、note、preview、ask。create 可空，返回 201 和 thread。首轮提问使用上方 opening 规则，已有会话需 id、revision。update 可改 title、pinned、archived 或 work。归档后先取消归档再新增。delete 物理删除本人会话和所有轮次，保留独立文件。note 仅追加用户输入 question，不等同项目手记 |
| GET /api/assistant/models | 复用原模型列表 | 读取本公司 One API 的已授权模型。未接网关仍能保存、搜索、恢复、记录个人输入、预览以及查看实验材料 |

目录及会话分页用 limit（默认 20、最多 50）、offset，返回 items、nextOffset。个人文件默认 50、最多 100，返回 files、total、limit、offset。当前公司空间内的单个登录身份最多 500 个文件版本，原件总计 100 MiB，单文件 5 MiB，JSON 传输上限 8 MiB。文件按版本独立保存，删除前单独确认。服务端文件库不自动复制到项目或其他公司。

## 工作进度与历史

- work 是局部更新。projectIds 最多 8 个本轮项目，每条会话累计最多关联 32 个。files 最多 12 个 {id,version}，documents 最多 8 个 {projectId,id,version}，关联的项目也需在 projectIds 内。传数组替换该项，空数组解除当前引用。draft 最多 12000 字，nextStep 最多 500 字。可仅保存草稿。返回的 work.projects 为服务端快照，不将整个 work 回传。
- live.projects 的 changed 提示变化。以重新选择 projectIds 确认当前项目版本。项目已有变化且有观察条件时必须同时重选 selection 或传 null。文档改版和文件改版显示 updated 并保持原版本。已丢失或校验失败的版本显示 missing。外部 PRD 链接不当正文处理。
- selection 只需 projectId，默认复用当前实验分段、主指标、普通或 DID 方法及来源。可选 segment、method（ordinary 或 did）、metric、source（workspace 或 external）、placements、groups（如 arm-1）、start 与 through、excluded。日期按完整自然日。保存筛选不改变实际实验。
- live.analysis.state 为 current 时仍需检查 coverage 的配对日、截止日、缺口、基线、数据源及分流证据。仅完整可比时提供 summary，所有对比共同返回，规模为未折算原值，变化 relative 以百分数表示，DID 给 reference、effect，风险说明见 caveats。dataVersion 是本次概览结果指纹。纳入模型的分析保留当时的摘要，重开时与 live 分开看。
- exploratory 表示手选条件。V3.1 返回 selectedCoverage 和 defaultAnalysis，选中值在顶层 summary。旧服务端或缺少固定分组版本的书签可能只有提示，请重新选组或回原报告核对，不能拿默认结果代替。stale 表示切段或口径不兼容。unavailable 表示暂不可核对。未收到 SID 入组证据时不能把分流未知解读为通过。
- 会话归属为公司和经验证的 issuer、subject。项目移出当前选择后仍核对历史授权。切私密、删除项目或移除被引用文档会隔离相关会话，即使复用编号也不重新接回。归档和策略关闭期间隐藏。unavailable=1 只列本人的不可用会话编号和版本，供确认删除。不向其他人展示标题、问答或命中片段。

## 同一个会话入口管理 PRD 与分析

先检查 `typeof ws.previewPrd === 'function'` 及 `typeof ws.analyzeExperiment === 'function'`。旧版保持原编辑与报告路径。原生 PRD 指项目里的「方案」。仅登记外部链接时不读取链接正文，不回写公司知识库。

| 路径 | 客户端 | 返回或操作 |
|---|---|---|
| GET /api/workspace-prds | listPrds({projectId,q}) | 当前项目方案含归档，q 对标题或正文做字面匹配，目录不含正文。精确读版仍用 readDocument，归档后先恢复 |
| GET /api/workspace-prds?view=versions | listPrdVersions({projectId,id,before,limit}) | 降序版本元信息。limit 默认 20，最多 50。下页传返回的 before，空值表示结束 |
| GET /api/workspace-prds?view=compare | comparePrdVersions({projectId,id,from,to}) | 版本元信息和正文差异。截断时按版号读取全文 |
| GET /api/workspace-prds?view=analysis-review | reviewPrdAnalysis(item.review) | 单处引用的新旧结果及核对标识。不可修改筛选或提交自算数值 |
| GET /api/workspace-prds?view=analysis-checks | checkPrdAnalyses({projectId,page,revision}) | 当前项目未归档方案的实验引用核对，page 与 revision 在翻页时提供 |
| GET /api/workspace-prds?view=analyses | listPrdAnalyses({projectId,id}) | 当前文档 version 和可核对引用 items，含原引用版号、selection 和 dataVersion，不保证当前结果可更新 |
| POST /api/workspace-prds | previewPrd({projectId,change,source}) | op 为 preview，返回 preview、approval、evidence。展示旧标题、目标正文和 diff。差异为连续变更区间，truncated 为真时必须展开全文 |
| POST /api/workspace-prds | applyPrd({...原输入,approval,confirmed:true,eventId}) | op 为 apply。先显示项目与影响范围，用户明确确认后才发送。返回 id、version、revision。eventId 沿用同一次请求，网络中断时先查版本 |
| POST /api/workspace-analysis | analyzeExperiment({projectId,selection}) | 只读。返回规范化 selection、analysis、markdown 和项目版本。仅当前可访问的实验中分段，仅读已存结果。不会触发适配器 |

```js
const {items: plans} = await ws.listPrds({projectId})
const {id,version} = plans.find(d => d.id === chosenId && !d.archived)
const {document} = await ws.readDocument({projectId,id,version})
const change = {operation:'replace',id,version,before:uniqueOriginal,after:approvedText}
const edit = {projectId,change}
const plan = await ws.previewPrd(edit)
// 显示 plan.preview 和来源。只绑定在本人确认操作上，禁止由模型自行调用。
const save = {...edit,approval:plan.approval,confirmed:true,eventId:crypto.randomUUID()}
const receipt = await ws.applyPrd(save)
```

```js
const result = await ws.analyzeExperiment({projectId,selection:{excluded:chosenDates}})
const input = {projectId,change:{operation:'append',id,version},
  source:{type:'analysis',selection:result.selection}}
const quote = await ws.previewPrd(input)
// 展示 quote.preview。若 quote.evidence.dataVersion 与 result.analysis.dataVersion 不同，先重读核对。
```

- 先检查相应客户端方法存在。指定历史版本用 `change={operation:'restore',id,version,priorVersion}`。原口径更新用 `change={operation:'refresh',id,version,priorVersion:item.version}`，不传 source 或替换正文。两者均经 previewPrd 和本人确认后的 applyPrd。更新预览的 evidence 给出前后数据版本。并发或依据冲突时保留原稿。
- change 支持 create（version 为 0，标题 title、正文 body，可省略 id），edit（body 必填，可改 title），append（text），replace（before 必须唯一，after 可为空），rename（title），archive、unarchive 和 restore。除 create 外必填 id 和当前文档 version。归档切换标记，restore 用上一版生成新版本。写入时留存本次变更前后的原生版本，不补造更早的缺失版本。新增内部项目链接走原项目编辑器。
- source 可省略。create、append、replace 可用服务端重新解析的 source 替代正文参数。分析使用上例，回答使用 `{type:'turn',threadId,revision:turn.revision}`。只接受本人的同一项目、当前版本、未归档的完整模型回答，拒绝跨项目和个人文件摘录。若该轮使用了实验分析，引用前会复核数据版本。保存模型回答不代替用户做决定。
- 预览 15 分钟内有效。approval 绑定公司、本人、项目版本、变更、内容与依据，只用于防止误交旧稿。写请求重新校验权限、当前版本及公司策略。409 时保留本地草稿，重新比较。成功后重读项目和文档，并由人选择是否更新会话引用。公司关闭 documents、私密项目、成员或服务身份不能通过此入口修改。
- 日期同时给 start 与 through，按北京时间含首尾，排除日用 excluded。分组选本次 groupOptions 的 id（含对照、实验），条件回传时保留 armVersion。不得用 SID 或自行猜测组序。默认分析可用结果在 summary，多版位不全或跨组不可比时展示缺口。手选范围的指标、分组与日期可能不同，分别标明每套口径。dataVersion 指对比结果与条件的指纹，项目并发版本另用 projectVersion。正文修改不会使相同分析数字改版。无入组量不能断言分流正常，不将探索结果当正式结论。

## 模型和权限

- preview 和 ask 参数为 id、revision、model、question（最多 1000 字），以及可选的 includeHistory、includeDraft、includeNextStep、includeAnalysis、excerpt、rewrite。preview 只在本地服务器生成 prompt、evidence、token，不联系模型。ask 需相同参数加 token 和 eventId。token 是预览内容校验值，不能替代登录或业务审批。preview.prompt 只包含本轮实际选中的业务输入，发送前再次校验，返回后也会核对。
- 对已关联当前方案的单项目会话，可传 `rewrite:{projectId,id,version,line}`，行号从 1 起，选中一行唯一的普通正文。不得同时使用 excerpt 或任何 include 选项，不重放到后续模型历史。预览待发内容后由本人确认，返回内容另走 replace 的预览与确认。旧版没有该能力时保留手工编辑。
- excerpt 只选一份当前材料，如 {type:'document',projectId:1,id:'plan',version:1,lines:[2]} 或 {type:'file',id,version,lines:[1,2]}。从 1 开始，最多三行、600 字。沿用原文检查，跳过不适合发送的内容。无附件正文自动发送。历史消息中的 evidence.files 和 documents 是当时工作引用，并不表示模型已读取，仅 excerpt 标记送出的行。个人文字及模型回答可能包含引文，删除原件不会反向编辑这些对话。
- 开启 includeHistory 只带相同项目版本、相同模型、相邻最多三轮普通问答，每条最多 600 字。单轮材料、草稿、下一步、实验数据及相关问答不自动重放。切模型后从当前项目与本人选择的草稿、下一步继续。解释 historyStatus、historyStop、historyTruncated 和 answerTruncated，避免误解。模型输出本地保存上限 12000 字。临时提问继续沿用 V2 原入口，不写入新历史。
- note 和 ask 用 eventId 做幂等，重复请求必须保留同一输入。最多一轮在途，生成占用上限 90 秒。409、网络中断或 503 时先找已保存轮次，不能自动重发。进程中断时可能已访问模型但尚未保存答案，不能承诺上游恰好一次。401/403 停止访问并清理界面，404 提示来源不可用，413 提示大小或配额。未接入可用模型时保留草稿。

## 部署

备份整个数据目录。Node.js 24 启动时应用 0039 和 0040。D1 先应用两项迁移再更新 Worker。个人资料和会话不进通用业务 JSON 导出，数据库备份含私人内容，按敏感数据保管。首版原件按块存 SQLite/D1，Base64 会增加约三分之一体积。大文件和企业对象存储可后续换实现。回退先关闭新入口，切回旧服务，保留新增表及备份。服务端和新前端适配独立交付。

源库验收运行 `node --test tests/workspace-*.test.mjs`，再运行 `node scripts/build-worker.mjs && node --check dist/server/index.js && node tools/workspace-smoke.mjs`。最后一项用安装包启动本机回环服务、模拟 Worker 和 SQLite，验证重启、公司隔离、文件及会话。不使用真实网关、生产 D1 或公司数据。
