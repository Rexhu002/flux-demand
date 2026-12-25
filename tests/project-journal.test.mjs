import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/agent-intent.js';
import '../dist/segment-model.js';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/project-chat.js';
import '../dist/project-journal.js';

const project={id:1001,title:'推荐卡排序 · 实验二',state:'实验中'};
const capture=(text,manual)=>ProjectJournal.candidate(text,project,manual);
const day='2026-12-03T03:12:00.000Z';

test('only parked, visible drafts survive a project change in this account and tab',()=>{
  const buffer=FlowProjectChat.draftBuffer(),projects=[{id:9,created:'2026-11-10'}];
  const park=()=>buffer.save('9',projects[0].created,'状态改为暂停',{
    id:'origin',version:1,demandId:'9',status:'暂停',quote:'handwritten',answers:['company']});
  buffer.sync('a',projects);park();
  assert.deepEqual(buffer.take('9').prepared,{id:'origin',version:1,demandId:'9',status:'暂停',stale:false});
  assert.equal(buffer.take('9'),undefined);
  for(const change of [{visibility:'private'},{archived:true},{id:10},{created:'2026-12-10'}]){
    park();buffer.sync('a',[{...projects[0],...change}]);assert.equal(buffer.has('9'),false);
  }
  park();buffer.save('',null,'temporary');buffer.sync('b',projects);
  assert.equal(buffer.has('9')||buffer.has(''),false);
  buffer.save('10',null,'other',{id:'origin',version:1,demandId:'9',status:'暂停'});
  assert.equal(buffer.take('10').prepared,null);
  for(let i=0;i<20;i++)buffer.save(String(i+1),null,'memo');
  assert.equal(buffer.has('8'),false);
  assert.equal(buffer.has('9'),true);
  buffer.save('9',null,'  ');
  assert.equal(buffer.has('9'),false);
});

test('local answers and company model snapshots distinguish switching, observation settings and the A/B start',()=>{
  const data={...project,sidStart:'2026-12-08',expStart:'2026-12-08',placements:['a','b'],trackingPlacements:['b']};
  const current=FlowProjectChat.facts(data);
  assert.match(current,/12-08 切换 · 普通实验统计起点 2026-12-09/);
  assert.match(current,/版位 b$/);
  assert.match(FlowProjectChat.facts({...data,launchDate:'2026-12-10'}),/起点 2026-12-11/);
  assert.match(FlowProjectChat.facts({...data,expStart:'2026-12-16'}),/起点 2026-12-16/);
  const inherited=FlowProjectChat.facts({...data,expStartMode:'inherit',expStart:'2026-12-01'});
  assert.match(inherited,/起点 2026-12-01\n沿用上一段.*本段 SID.*切换日除外/);
  assert.doesNotMatch(current,/已产出|已统计|起观察/);
});

test('journal offers local previews for specific observations, preserving uncertainty and respecting named categories',()=>{
  for(const [kind,text] of [
    ['progress','研发已经开始开发'],['progress','项目已暂停'],['progress','昨天完成了联调'],
    ['decision','会上大家决定先不放量'],['decision','今天决定继续观察两个完整日'],['blocker','目前卡在数据回填'],
    ['hypothesis','我怀疑回传有延迟'],['hypothesis','我觉得展示位变化有影响'],['hypothesis','今天决定可能还要复核']
  ])assert.deepEqual(capture(text),{text,kind});
  for(const [kind,text,expected] of [
    ['progress','帮我记一下：今天完成联调','今天完成联调'],
    ['decision','AD-1001 记决定 暂时维持分组','暂时维持分组'],
    ['hypothesis','请记一下 AD-1001 可能缺分区','可能缺分区'],
    ['blocker','推荐卡排序 记阻塞：缺开发权限','缺开发权限'],
    ['hypothesis','记下：是否要增加对照组？','是否要增加对照组？'],
    ['progress','记一笔，状态改为暂停','状态改为暂停']
  ])assert.deepEqual(capture(text),{text:expected,kind});
  assert.deepEqual(capture('已有新素材',true),{text:'已有新素材',kind:'progress'});
  assert.equal(capture('今天决定要再等几天？',true).kind,'hypothesis');
});

test('ordinary questions, model prompts and operational intents never enter the journal automatically',()=>{
  for(const text of ['卡在哪里？','我觉得缺了分区，会不会影响结果','实验已经结束了吗','我怀疑有问题，请你分析一下',
    '请总结目前的阻塞','项目进展','我们最近决定了什么','今天要关注哪些','今天决定怎么做？',
    '昨天的会议纪要','如流群里说了哪些内容？','对话里记了什么？','记得之前的分组吗？','用户资料',
    'AD-1001 状态改为暂停','研发排期 12月3日至12月8日','今天 策略 C SID改为t2','第1段 2026-12-11 实验组 流量改为40%'])assert.equal(capture(text),null,text);
  assert.equal(FlowProjectChat.resolve('AD-1001 状态改为暂停',[project],'','2026-12-02').intent.values.state,'暂停');
  assert.equal(FlowProjectChat.resolve('AD-1001 AD-1002 记进展 今天决定调研',[project],'','2026-12-02').row,undefined);
});

test('a chat handnote is an attributed user statement and cannot claim to be an external source or a verified fact',()=>{
  const input={op:'add',eventId:'take',via:'chat',kind:'progress',text:'项目已暂停',demandVersion:'original'};
  const meta={at:day,author:'Rex',segment:4,personal:false};
  const first=FlowMemory.evolve(null,FlowMemory.command(input),meta);
  assert.equal(FlowMemory.sourceName(first),'对话手记');
  assert.equal(first.state,'open');assert.equal(first.origin,undefined);assert.equal(first.segment,4);
  assert.equal(FlowMemory.statusHint(first,'实验中'),'暂停');
  const change={op:'correct',id:first.id,eventId:'c',baseVersion:1,demandVersion:'next',kind:'hypothesis',text:'还在确认'};
  const edit=FlowMemory.evolve(first,FlowMemory.command(change),{...meta,segment:5});
  assert.equal(edit.via,'chat');assert.equal(edit.segment,4);
  assert.equal(FlowMemory.statusHint(edit,'实验中'),'');
  for(const c of [{...input,origin:{kind:'message'}},{...input,via:'agent'},{...input,via:null},{...input,doc:{id:'a',version:1}},
    {...change,via:'chat'},{...input,state:'supported'}])assert.throws(()=>FlowMemory.command(c));
  assert.equal(FlowStory.filters('对话里记下了什么？',[]).origin,'chat');
  const source=[{item:edit},{item:{...edit,via:null}},{item:{origin:{kind:'message'}}}];
  assert.deepEqual(FlowStory.select(source,{origin:'chat'}),[source[0]]);
});

test('literal status statements for every project stage offer a journal preview without an immediate change',()=>{
  for(const state of FlowProjectStates){
    const text='当前项目状态是'+state;
    assert.equal(FlowProjectChat.resolve(text,[project],'1001','2026-12-01').intent,undefined);
    assert.deepEqual(capture(text),{kind:'progress',text},text);
    assert.equal(FlowMemory.statusHint({text,state:'open',kind:'progress'},''),state,text);
    assert.equal(FlowMemory.statusHint({text,state:'open',kind:'progress'},state),'');
  }
  assert.equal(FlowProjectChat.resolve('状态改为暂停',[project],'1001','2026-12-01').intent.values.state,'暂停');
  assert.equal(ProjectJournal.candidate('状态改为暂停',project,false,true),null);
});
