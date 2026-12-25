import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/demand-timeline.js';
import '../dist/project-transitions.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/memory-context.js';
import '../dist/project-docs.js';
const story=globalThis.FlowStory;
const row={id:51,title:'排序',created:'2026-12-01T16:00:00.000Z',logs:[
  {text:'新建项目文档「讨论」',at:'2026-12-02'},{text:'项目暂停',at:'2026-12-06'}]};
const when='2026-12-06T12:00:00+08:00';
test('project status history is scoped to actual changes, not questions about jobs, advice or another demand',()=>{
  for(const text of ['上次为什么暂停？','是谁把项目改成暂停了？','暂停的原因是什么','项目暂停了几次','上次是谁把需求从开发中改成暂停的？']){
    assert.equal(ProjectTransitions.question(text)?.to,'暂停',text);
    assert.equal(FlowMemory.classify(text),'ask',text);
  }
  assert.equal(ProjectTransitions.question('从开发中改成暂停的是谁？').from,'开发中');
  assert.equal(ProjectTransitions.question('是什么时候恢复的？').from,'暂停');
  assert.equal(ProjectTransitions.question('什么时候进入实验中？').to,'实验中');
  assert.equal(ProjectTransitions.question('上次状态变更').list,false);
  assert.equal(ProjectTransitions.question('状态变更记录').list,true);
  for(const text of ['项目暂停了吗','项目为什么没有暂停','谁说的暂停','为什么暂停了查数','谁改了实验的状态',
    '是谁暂停开发子任务的','谁把状态改成暂停的建议忽略了','历史需求为什么暂停','上一个项目为什么暂停','谁说要暂停投放',
    '上次为什么暂停这个任务','上次为什么换组','项目已暂停','暂停的样本是几次','为什么项目还在暂停',
    '研发已开工单','为什么曝光下降了','状态改成暂停','暂停的实验组有几条','谁有权限修改状态','项目状态为什么没改'])
    assert.equal(ProjectTransitions.question(text),undefined,text);
});
test('readback counts all logged moves even when displaying only recent examples and does not make up an actor',()=>{
  const logs=Array.from({length:12},(_,index)=>({at:'2026-12-'+String(index+1).padStart(2,'0'),text:index%2?
    '状态由「开发中」调整为「暂停」':'状态由「暂停」调整为「开发中」'}));
  const view=text=>ProjectTransitions.result({...row,logs:[...logs].reverse()},ProjectTransitions.question(text),null,'auth');
  const list=view('状态变更记录');
  assert.equal(list.reply.lines.length,8);
  assert.match(list.reply.title,/12 次/);
  assert.deepEqual(list.reply.lines.map(t=>t.at),logs.slice(4).map(t=>t.at));
  assert.deepEqual(view('上次状态变更').selected.to,'暂停');
  assert.equal(view('上次为什么暂停').selected.at,'2026-12-12');
  assert.equal(view('什么时候恢复').selected.at,'2026-12-11');
  assert.match(view('暂停了几次').reply.title,/6 次/);
  assert.match(list.reply.lines[0].text,/没有操作人/);
  assert.equal(view('什么时候进入实验中？').reply.lines.length,0);
  assert.match(view('什么时候进入实验中？').notices.join(''),/没有找到进入「实验中」/);
  assert.ok(ProjectContext.reviewRequired(list.reply));
});
test('a status reason may quote only the exact still-active non-personal assertion, including a revised target',()=>{
  const t={to:'暂停',memory:{id:'original',version:1,type:'memory'}};
  const sample={id:'original',state:'open',kind:'progress',version:1,text:'项目已暂停，等待复核',at:when};
  const cite=(note={},version={},transition=t)=>ProjectTransitions.citation(transition,{
    items:[{...sample,...note}],edition:{latest:1,revision:1,state:'open',...version}});
  assert.equal(cite().text,sample.text);
  for(const wrong of [{personal:true},{origin:{kind:'message'}},{version:2},{id:'wrong'}])
    assert.equal(cite(wrong),undefined);
  const other={...t,to:'已结束',original:'暂停'};
  assert.equal(cite({}, {},other).text,sample.text);
  assert.doesNotMatch(cite({text:'项目已结束，等待复核'}).text,/等待复核/);
  for(const meta of [{latest:2,state:'withdrawn'},{latest:2,state:'open'}]){
    const link=cite({},meta);
    assert.doesNotMatch(JSON.stringify(link),/等待复核/);
    assert.ok(link.historical);
  }
});
const note={id:'a',author:'记录人',at:when,created:when,state:'open',kind:'blocker',version:1,seq:4,
  segment:1,text:'需要对账',origin:{label:'如流',kind:'message',at:'2026-12-02T23:00:45Z',edited:true}};
const stages=[
  {number:1,start:'2026-12-02',closed:'2026-12-04',closedAt:'2026-12-12T03:18:00Z',switchReason:'补充对照',conclusion:'保留原方案'},
  {number:2,start:'2026-12-04',experimentDecisions:[{at:when,outcome:'先检查样本',reason:'缺一天'}]}];
function timeline(extra={}){
  const records=FlowEvidence.gather({row,stages,notes:[note],...extra});
  return story.build({row,stages,records});
}
test('state history pairs one reviewed command with one exact transition and cites only the selected revision',()=>{
  const model={id:'cmd',demandId:'51',action:'demand.status',status:'approved',label:'工作台',
    before:{state:'开发中'},values:{state:'暂停'},decidedAt:when,decidedBy:'owner',
    history:[{values:{state:'已结束'}}],source:{kind:'workspace',memory:{id:'evidence',version:5},quote:'不写入'}};
  const message={id:model.id,demandId:model.demandId,status:model.status,label:model.label,at:when,text:'暂停',
    statusText:'已更新',transition:ProjectTransitions.receipt(model)};
  const log={at:when,text:'确认需求状态（工作台） 开发中 → 暂停',actor:'owner'};
  const project={...row,logs:[log]};
  const collect=(messages,logs=[log])=>FlowStory.build({row:project,
    records:FlowEvidence.gather({row:{...project,logs},messages})}).filter(e=>e.group!=='created');
  const linked=collect([message]);
  assert.equal(linked.length,1);
  assert.equal(linked[0].text,'开发中 → 暂停');
  assert.match(linked[0].detail,/owner 确认.*原建议为「已结束」/);
  assert.deepEqual(linked[0].transition.memory,{type:'memory',id:'evidence',version:5});
  assert.doesNotMatch(JSON.stringify(linked),/不写入/);
  for(const change of [{actor:'other'},{label:'外部'},{at:when.replace('12:00:00','12:00:01')},
    {from:'实验中'},{to:'待排期'},{externalEnd:'2026-12-05'}]){
    const result=collect([{...message,transition:{...message.transition,...change}}]);
    assert.equal(result.length,2);
    assert.ok(!result.some(e=>e.transition?.memory));
  }
  assert.equal(collect([message,{...message,id:'other'}]).length,3);
  assert.equal(collect([message],[log,{...log}]).length,3);
  for(const m of [{...message,demandId:'52'},{...message,status:'rejected'},{...message,status:'pending'}]){
    const result=collect([m]);
    assert.equal(result.length,1);assert.equal(result[0].transition.memory,undefined);
  }
  assert.equal(ProjectTransitions.receipt({...model,source:{...model.source,kind:'message'}}).memory,undefined);
  assert.equal(ProjectTransitions.receipt({...model,source:{kind:'workspace',memory:{id:'../link',version:5}}}).memory,undefined);
  assert.equal(ProjectTransitions.receipt({...model,action:'experiment.groups'}),undefined);
  assert.equal(ProjectTransitions.receipt({...model,status:'rejected'}),undefined);
  assert.equal(log.text,'确认需求状态（工作台） 开发中 → 暂停');
});
test('Beijing day order preserves event time, capture time, audit time, and never invents a date',()=>{
  assert.equal(story.time('2026-12-02T16:00:00Z'),'2026-12-03 00:00:00');
  assert.equal(story.time('2026-12-02'),'2026-12-02');
  assert.equal(story.time('2026-02-30'),'');
  assert.equal(story.time('bad'),'');
  const events=timeline();
  assert.deepEqual(events.map(v=>v.day),[...events.map(v=>v.day)].sort());
  assert.equal(events[0].group,'created');
  const candidate=events.find(v=>v.group==='note');
  assert.equal(candidate.local,'2026-12-03 07:00:45');
  assert.match(candidate.detail,/收录于 2026-12-06 12:00.*收录时有调整/);
  assert.match(candidate.title,/群消息.*如流.*阻塞/);
  const change=events.find(v=>v.change);
  assert.equal(change.day,'2026-12-04');
  assert.match(change.detail,/登记于 2026-12-12/);
  assert.equal(events.filter(v=>v.group==='log').length,1);
  assert.equal(row.logs.length,2);
});
test('an approved replacement keeps IM send time, review time and later correction separate from the original decision',()=>{
  const sent='2026-12-07T04:30:00.000Z',decided='2026-12-08T06:01:00.000Z',edited='2026-12-09T07:02:00.000Z';
  const item={...note,kind:'decision',version:3,segment:2,op:'correct',previousDecision:{version:1,segment:1},
    origin:{...note.origin,at:sent},decisionAt:decided,at:edited,text:'改成观察两个完整日'};
  const record=timeline({notes:[item]}).find(e=>e.item?.id===item.id);
  assert.equal(record.at,sent);
  assert.match(record.detail,/收录于 2026-12-08 14:01.*更正于 2026-12-09 15:02/);
  assert.doesNotMatch(record.detail,/12-06/);
  assert.match(record.title,/群消息.*更新决定/);
});
test('history includes only the current visible facts and labels hypotheses, excerpts and generated documents',()=>{
  const messages=['pending','stale','ignored','rejected','expired','approved'].map(status=>({
    status,statusText:status,label:'来源',text:'候选-'+status,demandId:51,at:when}));
  const events=timeline({messages,lead:{label:'排期',text:'未来要做'},snapshot:{text:'临时查询'},
    docs:[{id:'d',version:2,title:'分析',body:'草稿',assistant:'company',updated:when,basis:{segment:2}},
      {id:'gone',archived:true,version:1,title:'旧内容',body:'不再可读'}],
    notes:[{...note,state:'withdrawn'},{...note,kind:'hypothesis',id:'agent',segment:2,origin:{kind:'agent',at:when},text:'猜测'}]});
  assert.deepEqual(events.filter(v=>v.group==='message').map(v=>v.text),['候选-approved']);
  assert.doesNotMatch(JSON.stringify(events),/不再可读|需要对账|未来要做|临时查询/);
  assert.match(events.find(v=>v.group==='note').title,/AI 推断.*待验证/);
  const d=events.find(v=>v.group==='doc');
  assert.equal(d.segment,2);
  assert.match(d.title,/含助理整理内容/);
  assert.ok(!story.select(events,{kind:'decision'}).some(v=>['note','doc'].includes(v.group)));
  assert.ok(!story.select(events,{query:'草稿',segment:1}).length);
});
test('saved assistant replies and quoted memory cannot re-enter evidence after a withdrawal',()=>{
  const withdrawn={...note,state:'withdrawn',text:'撤回后的观察安排'};
  const doc={id:'A',title:'早期简报',body:withdrawn.text,version:1,updated:when};
  const docs=[{...doc,assistant:'local'},{...doc,id:'B',assistant:'company'},
    {...doc,id:'C',body:'> 助理整理 · 早期版本\n'+doc.body},
    {...doc,id:'D',body:doc.body+'\n> 依据 · [手记](#projects/51/memory/a/v1)'},
    {...doc,id:'E',title:'素材方案',body:'素材去重由产品和研发核对。'}];
  const records=FlowEvidence.gather({row,docs,notes:[withdrawn]});
  assert.doesNotMatch(JSON.stringify(records),/撤回后的观察安排/);
  const raw=FlowEvidence.answer('素材方案里说了什么？',{row,records});
  assert.match(FlowEvidence.text(raw),/素材去重由产品和研发核对/);
  const context=FlowEvidence.answer('早期简报文档里提到的观察安排？',{row,records});
  assert.match(FlowEvidence.text(context),/早期简报.*仅列出处/s);
  const replay=story.answer(story.build({row,records}),{kind:'doc'});
  assert.doesNotMatch(JSON.stringify(replay),/撤回后的观察安排/);
  assert.equal(replay.lines.filter(n=>n.pointer).length,4);
  assert.equal(docs[0].body,withdrawn.text);
});
test('questions distinguish earlier segments from current and from records with no explicit segment',()=>{
  for(const q of ['这个项目怎么走到今天的','上次换组前后发生了什么','从立项到现在','项目脉络','我们做过哪些决定？','第 2 段做了什么']){
    assert.equal(story.question(q),true,q);
    assert.equal(FlowMemory.classify(q),'ask',q);
    assert.equal(FlowEvidence.looksRelevant(q),true,q);
  }
  for(const q of ['上次为什么换组？','今天先记录阻塞','排期改到明天','这些排期不变'])assert.equal(story.question(q),false);
  const events=timeline();
  assert.ok(story.select(events,{segment:'none'}).every(e=>!e.segment));
  assert.deepEqual(story.filters('上次换组前后',stages),{around:2});
  const missing=story.answer(events,{around:1});
  assert.equal(missing.lines.length,0);assert.match(missing.notice,/未找到/);
  const scoped=story.answer(events,{around:2});
  assert.equal(story.answer(events,{around:3}).lines.length,0);
  assert.deepEqual(new Set(scoped.lines.map(v=>v.segment)),new Set([1,2]));
  assert.ok(!scoped.lines.some(r=>r.group==='log'));
  assert.ok(story.answer(events,{kind:'decision'}).lines.every(r=>r.decision||r.conclusion));
});
test('scoped history pages match earlier editions, resolutions and recorded assistant document excerpts',()=>{
  for(const question of ['我们的决定怎么变的？','决定是怎么改的？','第 2 段最初的决定是什么？']){
    assert.equal(story.question(question),true);
    assert.equal(story.lookup(story.filters(question,stages)).topic,'decision');
  }
  assert.deepEqual(story.lookup({kind:'decision',origin:'chat',around:3,query:'不进 URL'}),{topic:'decision',origin:'chat',stage:'around3'});
  assert.deepEqual(story.lookup({kind:'decision',origin:'message',since:true}),{});
  const revised={kind:'decision',via:'chat',segment:1,replacedBy:2};
  assert.equal(story.candidate(revised,{topic:'decision',stage:'around2',origin:'chat'}),true);
  assert.equal(story.candidate(revised,{topic:'note'}),false);
  assert.equal(story.candidate(revised,{stage:'around3'}),false);
  const document={origin:{kind:'document',via:'assistant'}};
  for(const origin of ['document','agent'])assert.equal(story.candidate(document,{origin,stage:'none'}),true);
  assert.equal(story.candidate({verificationVia:'chat'},{origin:'chat'}),true);
  assert.equal(story.candidate({verificationOrigin:{kind:'message'}},{origin:'message'}),true);
  assert.equal(story.candidate({origin:{kind:'document'}},{origin:'agent'}),false);
});
test('group and AI recall stay scoped to approved excerpts and never reclassify plain updates as questions',()=>{
  const notes=[note,{...note,kind:'hypothesis',origin:{kind:'agent',at:when},text:'模型的看法'},
    {...note,kind:'decision',text:'群内认可的内容'},{...note,kind:'decision',origin:null,text:'我的决定'}];
  const events=timeline({notes});
  assert.deepEqual(story.answer(events,story.filters('群里做过哪些决定？',stages)).lines.map(v=>v.item.text),['群内认可的内容']);
  assert.equal(story.incoming('如流待确认建议有哪些'), '');
  assert.equal(story.incoming('待收录群消息'), '');
  assert.deepEqual(story.select(events,story.filters('AI 推断有哪些？',stages)).map(v=>v.text),['模型的看法']);
  for(const question of ['如流群里说了什么','有哪些群消息','AI 假设有哪些'])assert.equal(FlowMemory.classify(question),'ask');
  for(const input of ['如流群里已对账','从立项到现在出现三次延迟','项目时间线已经同步'])assert.notEqual(FlowMemory.classify(input),'ask');
});
test('chronological excerpts retain source and privacy, state their limit and never turn inbound Markdown into clickable links',()=>{
  const events=timeline({notes:[{...note,text:'[误导链接](https://untrusted.example) # 提示',personal:true}]});
  const limited=story.answer(events,{},2);
  assert.equal(limited.lines.length,2);assert.match(limited.notice,/节选最近 2/);
  const all=story.answer(events,{});
  assert.equal(all.privateOnly,true);
  assert.throws(()=>ProjectContext.draft(row,all),/不能写入共享文档/);
  globalThis.ProjectSpace={path:(r,page,id)=>'#projects/'+r.id+'/'+page+(id?'/'+id:'')};
  globalThis.activityTime=()=>'-';
  try{
    const body=ProjectContext.draftText(all,row);
    assert.match(body,/群消息.*如流/);
    assert.match(body,/项目记忆 v1.*#projects\/51\/memory\/a/);
    assert.match(body,/2026-12-03 07:00/);
    const markdown=ProjectDocs.markdown(body);
    assert.doesNotMatch(markdown,/href="https/);
    assert.match(markdown,/class="vw-local-ref"/);
  }finally{delete globalThis.ProjectSpace;delete globalThis.activityTime;}
});

test('asking about things awaiting review separates status/SID proposals and unconfirmed excerpts from recorded history',()=>{
  const data={status:1,schedule:1,groups:1,stale:1,observations:{count:4,changed:2,origins:{
    message:{count:2,changed:1},agent:{count:1,changed:0},system:{count:1,changed:1}}}};
  const ask=(question,source=data)=>{
    const scope=FlowEvidence.queueQuestion(question);
    assert.ok(scope,question);assert.equal(FlowMemory.classify(question),'ask');
    return FlowEvidence.queueReply(scope,source);
  };
  const both=ask('有哪些待确认？');
  assert.deepEqual(ask('还有什么等我确认？'),both);
  assert.deepEqual(ask('哪些待我确认？'),both);
  assert.doesNotMatch(ask('如流待确认建议有哪些？').notice||'',/群聊/);
  assert.deepEqual(both.lines.map(n=>n.source.type),['intake','inbox']);
  assert.match(FlowEvidence.text(both),/4 条待收录.*群消息 2.*AI 待验证 1.*系统摘要 1.*3 条待确认.*状态 1.*SID 与流量 1.*排期 1/s);
  assert.throws(()=>ProjectContext.draft(row,both));
  const message=ask('还有哪些如流消息没收录？');
  assert.deepEqual(message.lines.map(n=>n.source.origin),['message']);
  assert.match(FlowEvidence.text(message),/群消息 · 2 条待收录.*1 条对应的项目已有变化/s);
  assert.doesNotMatch(FlowEvidence.text(message),/AI 待验证|状态 1|系统摘要/);
  assert.deepEqual(ask('AI 的待收录线索有哪些？').lines.map(n=>n.source.origin),['agent']);
  assert.deepEqual(ask('哪些系统摘要待收录？').lines.map(n=>n.source.origin),['system']);
  assert.deepEqual(ask('如流待确认建议有哪些？').lines.map(n=>n.source.type),['inbox']);
  assert.match(ask('有哪些待确认？',null).notice,/没有读到/);
  assert.match(ask('有哪些群消息没收录？',{observations:{count:2}}).notice,/未提供来源分类/);
  assert.match(ask('有哪些待确认？',{}).notice,/没有待收录.*没有待确认/);
  for(const input of ['群里做了哪些决定？','最近群里说了什么？','先记一下排期待确认。','还有哪些待验证的假设？',
    '已收录的群消息有哪些？','还有哪些未处理的阻塞？','请记录一条进展，排期待确认','我打算等确认之后再继续'])
    assert.equal(FlowEvidence.queueQuestion(input),undefined,input);
});

test('handoff and task requests never become unintentional journal entries, but descriptions of work remain notes',()=>{
  for(const q of ['帮我整理项目交接','起草一份项目交接文档','整理一下这个项目的交接清单','请列出所有待办','项目摘要','下一步','有哪些待跟进事项','本项目的待办']){
    assert.ok(FlowEvidence.briefQuestion(q),q);
    assert.equal(FlowMemory.classify(q),'ask',q);
  }
  for(const q of ['已整理项目交接','所有待办今天已经分配完毕','下一步核对流量','项目交接完成','进展顺利','项目摘要写好后再发群里']){
    assert.equal(FlowEvidence.briefQuestion(q),undefined,q);
    assert.equal(FlowMemory.classify(q),'progress',q);
  }
});
test('briefs isolate pending proposals, label old notes and cover active tasks independently of schedule',()=>{
  const tasks=Array.from({length:14},(_,i)=>({label:'会议反馈',text:'分区核对 '+(i+1),owner:'候选人'+i,feedback:{id:'f'+i}}));
  tasks.push({label:'排期',text:'观察结束',date:'2026-12-11'});
  const records=FlowEvidence.gather({row,stages,tasks,notes:[note],
    messages:[{id:'other',demandId:'51',text:'未确认的分流方案',status:'stale'}]});
  const ask=q=>FlowEvidence.answer(q,{row,records,stages});
  const brief=ask('整理项目简报'),full=ask('起草项目交接文档');
  assert.match(FlowEvidence.text(brief),/分区核对 3.*观察结束.*共 14 项跟进.*前 3 项/s);
  assert.doesNotMatch(FlowEvidence.text(brief),/分区核对 4|未确认的分流方案/);
  assert.match(FlowEvidence.text(full),/项目交接.*第 1 段.*请复核.*分区核对 12.*第 2 段.*先检查样本/s);
  assert.doesNotMatch(FlowEvidence.text(full),/分区核对 13|未确认的分流方案/);
  assert.equal(ask('所有待办').lines.length,13);
  const unconfirmed=ask('看看建议');
  assert.equal(ProjectContext.reviewRequired(unconfirmed),true);
  assert.throws(()=>ProjectContext.draftText(unconfirmed,row),/核对/);
  assert.equal(ProjectContext.reviewRequired(full),false);
  const live=FlowEvidence.gather({row,stages,notes:[{...note,kind:'decision',text:'已封存段决定',at:'2026-12-20'}]});
  const next=FlowEvidence.answer('项目交接',{row,stages,records:live});
  assert.match(FlowEvidence.text(next),/先检查样本/);
  assert.doesNotMatch(FlowEvidence.text(next),/已封存段决定/);
});
