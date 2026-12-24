import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/memory-context.js';
import '../dist/project-docs.js';
const story=globalThis.FlowStory;
const row={id:51,title:'排序',created:'2026-12-01T16:00:00.000Z',logs:[
  {text:'新建项目文档「讨论」',at:'2026-12-02'},{text:'项目暂停',at:'2026-12-06'}]};
const when='2026-12-06T12:00:00+08:00';
const note={id:'a',author:'记录人',at:when,created:when,state:'open',kind:'blocker',version:1,seq:4,
  segment:1,text:'需要对账',origin:{label:'如流',kind:'message',at:'2026-12-02T23:00:45Z',edited:true}};
const stages=[
  {number:1,start:'2026-12-02',closed:'2026-12-04',closedAt:'2026-12-12T03:18:00Z',switchReason:'补充对照',conclusion:'保留原方案'},
  {number:2,start:'2026-12-04',experimentDecisions:[{at:when,outcome:'先检查样本',reason:'缺一天'}]}];
function timeline(extra={}){
  const records=FlowEvidence.gather({row,stages,notes:[note],...extra});
  return story.build({row,stages,records});
}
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
