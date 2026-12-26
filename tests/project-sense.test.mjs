import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-sense.js';
import '../dist/memory-model.js';
import '../dist/project-docs.js';
import '../dist/project-focus.js';
import '../dist/memory-evidence.js';
const input='安卓回传已恢复，iOS 还卡在归因，先不放量，周五小王复核 CPA';
test('review drafts reuse the split and timing rules, preserve an entered next step and reject ambiguous or conditional intentions',()=>{
  const raw='这个实验先不放量，等干预后满三个完整日再提醒我复核。';
  assert.deepEqual(ProjectSense.reviewParts(raw,''),{decision:'这个实验先不放量',action:'等干预后满三个完整日再提醒我复核'});
  assert.equal(ProjectSense.reviewParts(raw,'已有安排'),undefined);
  for(const text of ['暂缓放量，等三个工作日再看','决定：别提醒我，等满三个完整日再看','等满三个完整日再看',
    '暂缓放量，等满三个完整日再看？','暂缓放量，等未关联线索核实后再决定。','如果补齐就考虑放量，等满三个完整日再看'])
    assert.equal(ProjectSense.reviewParts(text,''),undefined,text);
});
test('separate only independent observations and leave qualified changes intact',()=>{
  assert.deepEqual(ProjectSense.split(input),[
    {kind:'progress',text:'安卓回传已恢复'},{kind:'blocker',text:'iOS 还卡在归因'},
    {kind:'decision',text:'先不放量'},{kind:'action',text:'周五小王复核 CPA'}]);
  assert.deepEqual(ProjectSense.split('安卓回传还没齐，先不放量，周五小王复核 CPA').map(i=>i.kind),['blocker','decision','action']);
  for(const s of ['如果安卓回传已恢复，iOS 还卡在归因，先不放量','我怀疑是素材，先不放量','项目已暂停，等待素材补齐','已恢复，周五复核吗？','条件没满足，先不放量','上次决定先不放量，今天已恢复','状态改为暂停，周五复核','决定先不放量，等本段数据齐全再复核','“先不放量”，周五复核','已恢复，暂不放量，明天再考虑'])
    assert.deepEqual(ProjectSense.split(s),[],s);
});
test('conversational queries do not require a question mark',()=>{
  for(const text of ['为啥还没放量','现在为啥还没放量','这项目啥情况','什么时候可以放量','明天我要看啥','接下来谁来跟','谁负责复核','项目卡在哪','这项目咋样了'])
    assert.equal(FlowMemory.classify(text),'ask',text);
  for(const text of ['我怀疑素材有问题，先不放量','今天决定不放量','明天讨论为啥还没放量','研发已恢复','进展：为啥没放量已确认'])
    assert.notEqual(FlowMemory.classify(text),'ask',text);
});

test('only explicit independent commitments suggest assignment, and only as an unconfirmed draft',()=>{
  const people=[{id:'one',label:'小王'},{id:'two',label:'小郑'}];
  const fill=(text,over={},list=people)=>ProjectSense.followDefaults({kind:'action',text,at:'2026-12-31T16:20:00Z',...over},list,'2027-01-01');
  assert.equal(FlowMemory.classify('周五小王复核 CPA'),'action');
  assert.deepEqual(fill('周五小王复核 CPA'),{owner:'one',dueDate:''});
  assert.deepEqual(fill('明天小王复核 CPA'),{owner:'one',dueDate:'2027-01-02'});
  assert.deepEqual(fill('明天小王复核 CPA',{},[...people,{id:'three',label:'小王'}]),{owner:'',dueDate:'2027-01-02'});
  assert.deepEqual(fill('2027-02-28 小郑负责排查'),{owner:'two',dueDate:'2027-02-28'});
  for(const text of ['2027-02-29 其他人复核','2025-12-31复核小王的代码','下周一小王和小郑复核','周五再核对小王的实验'])
    assert.deepEqual(fill(text),{owner:'',dueDate:''},text);
  for(const attrs of [{kind:'decision'},{origin:{kind:'message'}},{personal:true}])
    assert.deepEqual(fill('明天小王复核 CPA',attrs),{owner:'',dueDate:''});
});
const row={id:101,state:'实验中',title:'推荐卡排序',created:'2026-12-01'};
const base={id:'n1',kind:'decision',segment:2,mine:true,personal:false,version:1,state:'open',seq:1,at:'2026-12-24T10:00:00Z'};
const stage={number:2};
const signals=(notes,extra={})=>ProjectFocus.detect({row,stage,today:'2026-12-24',
  notes:ProjectFocus.projectNotes(notes,{segment:2,personal:false}).items,...extra});
test('opposing decisions require shared scope, live sources and an actual direction',()=>{
  const a={...base,text:'决定周五放量，先看推荐卡排序策略 B。'};
  const b={...base,id:'n2',mine:false,seq:2,text:'决定周五先不放量，等 iOS 归因修复。',origin:{kind:'message'}};
  const conflict=signals([a,b]).find(i=>i.kind==='conflict');
  assert.equal(conflict.note.id,b.id);assert.equal(conflict.other.id,a.id);
  assert.equal(signals([{...a,mine:false},b]).length,1);
  assert.deepEqual(signals([a,{...b,id:a.id}]),[]);
  assert.equal(ProjectSense.conflicts([{...a,segment:null},{...b,segment:null}],null).length,1);
  for(const override of [{personal:true},{state:'withdrawn'},{segment:1},{kind:'progress'},{replacedBy:{}},{origin:{kind:'agent'}}])
    assert.deepEqual(signals([a,{...b,...override}]),[],JSON.stringify(override));
  for(const text of ['决定下周一先不放量','周五要不要放量','预计周五先不放量','未决定是否暂停放量','如果周五下雨先不放量','听说周五先不放量','上次决定先不放量','“先不放量”','先不放量再放量'])
    assert.deepEqual(signals([a,{...b,text}]),[],text);
  for(const [left,right] of [['决定安卓放量','iOS 先不放量'],['决定策略 B 放量','策略 C 暂不放量']])
    assert.deepEqual(signals([{...a,text:left},{...b,text:right}]),[]);
});
test('a confirmed task supersedes the suggestion, including after completion',()=>{
  const cue={...base,kind:'action',text:'周五小王复核 CPA'};
  const task={id:'note-task',sourceMemory:{id:cue.id,version:1},demandId:row.id};
  assert.equal(signals([cue])[0].kind,'action');
  for(const work of [{recorded:[{feedback:task}]},{completed:[task]}])
    assert.deepEqual(signals([cue],{work}),[]);
  assert.deepEqual(signals([{...cue,segment:1}]),[]);
});
test('a clear minimum is distinct from a future duration, an ambiguous requirement or no wait at all',()=>{
  for(const text of ['先不放量，等够三天再看','先不放量等满3天再看','先不放量，等本段满三个完整日再看']){
    const parts=ProjectSense.split(text);
    assert.deepEqual(parts.map(p=>p.kind),['decision','action'],text);
    assert.deepEqual(ProjectFocus.waitRule(parts[1].text),{days:3,postOnly:false});
  }
  assert.equal(ProjectFocus.waitRule('等本段满十二个完整日后再复核').days,12);
  assert.equal(ProjectFocus.waitRule('等本段满两天再看').days,2);
  assert.equal(ProjectFocus.waitRule('不用等数据齐全，今天先核对'),null);
  for(const text of ['等数据齐全且干预后满0天再看','等数据齐全后再观察3天','等数据齐全且干预后满3.5天再看',
    '等数据齐全且满三天且 CPA 达标再看','等数据齐全且连续3天再看','等数据齐全，明天再复核',
    '等数据齐全，基线满5天，干预后满3天再看','等数据齐全后等到下周一','等数据齐全且至少再多3个完整日再看'])
    assert.equal(ProjectFocus.waitRule(text)?.manual,true,text);
});
const snap={segment:2,overviewKey:'s1',pairedThrough:'2026-12-24',method:'did',source:'external',
  versions:['cfg1'],coverage:['策略 B 对比基线 · 干预后 2 天'],analysisMetric:'cost',lines:['示例'],incomplete:false,pairedDays:2};
test('DID checks use the lowest actual metric post coverage, never pre days or a sum across comparisons',()=>{
  const {pairedDays}=ProjectFocus;
  const groups=[{pre:8,post:3,n:4},{pre:8,post:3,n:5,metricDays:{cost:{pre:8,post:2,n:3}}}];
  assert.equal(pairedDays(groups,'cost','did'),2);
  assert.equal(pairedDays(groups,'cost','ordinary'),3);
  for(const value of [undefined,null,'3',-1,1.5,Infinity])assert.equal(pairedDays([{post:value}],'cost','did'),null);
  assert.equal(pairedDays([],'cost','ordinary'),null);
  const waiting={...base,kind:'hypothesis',text:'我怀疑'+('素材影响'.repeat(32))+'，等数据齐全且干预后满三个完整日再复核'};
  const query=(data,edit={})=>signals([{...waiting,...edit}],{snapshot:{...snap,...data}}).filter(i=>i.kind==='review');
  assert.match(ProjectFocus.pendingChecks(row,2,ProjectFocus.projectNotes([waiting]).items,snap)[0].message,/已配对 2\/3 天，还差 1 天/);
  assert.deepEqual(query({}),[]);
  const hit=query({pairedDays:3})[0];
  assert.match(hit.reason,/达到 3 天/);
  assert.equal(query({overviewKey:'day4',pairedDays:4})[0].id,hit.id);
  for(const part of [{incomplete:true},{segment:3},{failed:true},{pairedDays:null},{pairedDays:undefined},{method:'ordinary'}])
    assert.deepEqual(query({pairedDays:3,...part}),[]);
  for(const edit of [{segment:1},{state:'supported'},{mine:false},{personal:true},{watchKey:'before'}])
    assert.deepEqual(query({pairedDays:3,watchKey:'after'},edit),[]);
  const cue={...waiting,kind:'action',text:'等够三天再看'};
  assert.ok(!signals([cue],{snapshot:snap}).some(t=>t.kind==='action'));
  const ready=days=>signals([cue],{snapshot:{...snap,pairedDays:days,overviewKey:'day'+days}}).find(t=>t.kind==='action');
  const due=ready(3);
  assert.equal(due.action,'核对实验');
  assert.match(due.reason,/第 2 段干预后已配对 3 天，达到 3 天/);
  assert.doesNotMatch(due.reason,/人名|指派/);
  assert.equal(due.snapshot.pairedDays,3);
  const ordinary=signals([cue],{snapshot:{...snap,method:'ordinary',pairedDays:3}}).find(t=>t.kind==='action');
  assert.match(ordinary.reason,/第 2 段已配对 3 天/);
  assert.equal(ready(4).id,due.id);
  const answer=ProjectFocus.reply([due],{single:true,muted:new Map()});
  assert.match(answer.lines[0].text,/干预后已配对 3 天/);
});
test('changed field definitions suspend the watch. New observations or reordered arms do not',()=>{
  const config={sidStart:'2026-12-01',analysisMetric:'cost',placements:['feed','note'],experimentArms:[
    {role:'control',sid:'c1,c2',share:20},{role:'treatment',sid:'t1',share:30}]};
  const mark=ProjectFocus.watchKey(config);
  const note={...base,kind:'hypothesis',text:'我怀疑素材有影响，等够三天再看',watchKey:mark};
  const same={...config,title:'改标题',dailyMeasurements:[{}],placements:['note','feed'],
    experimentArms:[config.experimentArms[1],{...config.experimentArms[0],name:'新名称',sid:'c2,c1'}]};
  assert.equal(ProjectFocus.watchKey(same),mark);
  for(const diff of [{sidStart:'2026-12-02'},{analysisMetric:'ctr'},{placements:['note']},{didWindows:[{intervention:'2026-12-01'}]},
    {experimentArms:config.experimentArms.map(a=>({...a,share:25}))}]){
    const now=ProjectFocus.watchKey({...config,...diff});
    assert.notEqual(now,mark);
    assert.match(ProjectFocus.condition(note,2,{...snap,pairedDays:4,watchKey:now}).message,/口径已变/);
  }
});

test('direct checks are read-only, including a standalone cumulative wait without the word review',()=>{
  assert.deepEqual(ProjectFocus.waitRule('等干预后满三个完整日'),{days:3,postOnly:true});
  assert.equal(FlowMemory.classify('等干预后满三个完整日'),'action');
  for(const q of ['本段复核条件','离复核还差几天','还差几天能复核','什么时候可以复核？']){
    assert.equal(FlowMemory.reviewQuestion(q),true);
    assert.equal(FlowMemory.classify(q),'ask');
  }
  for(const t of ['周五小王复核','要复核主指标','决定等满 3 天再复核','上次为什么复核？'])
    assert.equal(FlowMemory.reviewQuestion(t),false,t);
  assert.equal(FlowEvidence.briefQuestion('这个项目谁负责'),'owner');
  assert.equal(FlowEvidence.briefQuestion('接下来谁来跟'),'actions');
});
test('local material ranking stays in this segment and leaves confirmation and model selection alone',async()=>{
  await import('../dist/project-attachments.js');
  const a={...base,text:'决定周五放量'};
  const b={...base,id:'b',seq:2,text:'周五先不放量'};
  const other={...base,id:'c',kind:'blocker',seq:3,text:'iOS 还卡在归因'};
  const bad=[{personal:true},{segment:1},{state:'withdrawn'},{state:'resolved'},{origin:{kind:'agent'}},{doc:{id:'gone',version:4}}];
  const items=bad.map((override,i)=>({...other,id:'x'+i,seq:i+10,...override}));
  const page={items:[...items,other,a],heads:[b]};
  const before=JSON.stringify(page);
  const find=q=>[...ProjectAttachments.recommend(page,q,2)];
  assert.deepEqual(find('目前为什么还没放量'),[['b','方向待核对'],['n1','方向待核对'],['c','问题相关']]);
  assert.deepEqual(find('iOS 卡在哪'),[['c','问题相关']]);
  assert.deepEqual(find('上一段 iOS 卡在哪'),[]);
  assert.deepEqual(find(''),[]);
  assert.equal(JSON.stringify(page),before);
});
