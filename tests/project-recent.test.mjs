import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/memory-story.js';
import '../dist/demand-timeline.js';
import '../dist/project-recent.js';

const {latest,display}=ProjectRecent;
const row={id:1,created:'2026-11-01',updated:'2026-12-02'};
const at='2026-12-01T16:06:00.700Z',later='2026-12-01T16:06:00.710Z';
const note={id:'one',version:1,kind:'progress',op:'add',at,state:'open',text:'不出现在列表的文字',author:'Rex'};

test('the recorded time outranks the post time and date-only updates start at Beijing midnight',()=>{
  const accepted=FlowMemory.pointer({...note,origin:{kind:'message',at:'2026-11-24T00:00:00Z',text:'不发原文'}});
  const r=latest(row,{note:accepted,feedback:[{id:'f',demandId:1,updatedAt:'2026-12-01',dueDate:'2030-05-01'}]});
  assert.deepEqual(r.source,{type:'memory',id:'one',version:1});
  assert.equal(r.label,'群消息收录');
  assert.equal(latest(row,{note:FlowMemory.pointer({...note,kind:'action'})}).label,'待办线索');
  assert.equal(r.stamp,'2026-12-02 00:06:00');
  assert.equal(display(r.stamp,'2026-12-02'),'今天 00:06');
  assert.equal(display(r.stamp,'2026-12-03'),'12/02');
  assert.equal(display(r.stamp,'2027-12-03'),'2026/12/02');
  assert.doesNotMatch(JSON.stringify([accepted,r]),/不出现在|Rex|原文|11-24/);
  assert.equal(latest(row,{note:FlowMemory.pointer({...note,origin:{kind:'document',via:'company'}})}).label,'AI 假设');
  assert.equal(latest(row,{note:{...note,state:'withdrawn'}}).source.type,'history');
  const fixed=latest(row,{note:{...accepted,op:'correct',version:2}});
  assert.equal(fixed.label,'手记更正');assert.equal(fixed.source.version,2);
});
test('choose the specific edition over its generic save log, without inferring a transition from written content',()=>{
  const log={at,text:'更新项目文档 · 方案中决定进入实验中'};
  const docs=[{id:'one',updated:at,kind:'实验分析',version:2,body:'正文'},{id:'archive',updated:later,version:2,archived:true}];
  const project={...row,updated:at,logs:[log]};
  assert.equal(latest(project).label,'项目更新');
  assert.equal(latest({...project,logs:[{at,text:'状态由「开发中」调整为「实验中」'}]}).label,'状态变更');
  const result=latest(project,{docs});
  assert.equal(result.label,'实验分析');assert.deepEqual(result.source,{type:'docs',id:'one',version:2});
  assert.equal(latest(project,{docs,note:{...note,at:later}}).source.type,'memory');
  assert.equal(latest(project,{note,docs:[{...docs[0],updated:later}]}).source.type,'docs');
  assert.equal(latest(project,{docs:[{...docs[0],assistant:'company'}]}).label,'助理文档');
  assert.equal(latest(row,{note:{...note,id:'../other'}}).source.type,'history');
});
test('use saved follow-up and decision timestamps, ignore due dates, unsaved conclusions, other projects and private follow-ups',()=>{
  const feedback=[{demandId:2,id:'other',updatedAt:'2026-12-04'},{demandId:1,id:'a',updatedAt:at,status:'已处理'}];
  const refs=[{id:'b',at:later,lines:['快照']}];
  const project={...row,conclusion:'结论',collected:'2026-12-10',expEnd:'2026-12-11'};
  assert.equal(latest(project,{feedback}).label,'跟进已完成');
  assert.deepEqual(latest(project,{feedback,refs}).source,{type:'follow',task:'review',id:'b'});
  assert.equal(latest({...row,visibility:'private'},{feedback,refs}).source.type,'history');
  assert.equal(latest({...project,experimentDecisions:[{outcome:'继续',at:later}]},{feedback}).label,'实验决策');
  assert.equal(latest({...project,segmentHistory:[{closedAt:later}]},{feedback}).label,'分段切换');
  assert.equal(latest({...project,conclusionChangeAt:later},{feedback}).label,'实验结论');
  assert.equal(latest({updated:'not a date'}),undefined);
});

test('the overview and directory agree on the latest retained note, not the latest posting date',()=>{
  const approved={...note,id:'approved',seq:4,origin:{kind:'message',at:'2026-11-01T11:32:44Z',quote:'省略原消息'},segment:2};
  const other={...note,id:'older',seq:2,text:'同时记录'};
  const mine={...note,id:'private',seq:5,at:later,personal:true,text:'私有内容'};
  const removed={...note,id:'x',seq:6,at:later,version:2,state:'withdrawn'};
  const notes=[approved,other,mine,{...note,id:'x',seq:3},removed];
  const events=ProjectRecent.feed(row,{notes});
  const top=latest(row,{note:FlowMemory.pointer(approved)});
  assert.deepEqual(events[0].source,top.source);
  assert.deepEqual(events.slice(0,2).map(x=>x.source.id),['approved','older']);
  assert.equal(events[0].label,'群消息收录');
  assert.equal(events[0].origin,'第 2 段 · 原消息 2026-11-01 19:32');
  assert.doesNotMatch(JSON.stringify(events),/私有内容|Rex|省略原消息/);
  const privateFeed=ProjectRecent.feed({...row,visibility:'private'},{notes});
  assert.equal(privateFeed[0].source.id,'private');assert.equal(privateFeed.filter(e=>e.source.type==='memory').length,1);
});

test('a document and its exact update appear once, without eating unrelated simultaneous log entries',()=>{
  const docs=[{id:'one',title:'素材计划',updated:at,version:3,body:'原始文案'}];
  const logs=[{at,text:'更新项目文档「素材计划」'},{at,text:'更新项目文档「产品校验」'},{at,text:'状态由「开发中」调整为「实验中」'}];
  const entries=ProjectRecent.feed({...row,logs,updated:at},{docs});
  assert.equal(entries[0].source.id,'one');
  assert.deepEqual(entries.map(e=>e.preview),['素材计划','开发中 → 实验中','更新项目文档「产品校验」','']);
  assert.doesNotMatch(JSON.stringify(entries),/原始文案/);
  const latest={...note,id:'block',version:2,kind:'blocker',state:'resolved',op:'verify',result:'回传已恢复',
    verificationOrigin:{kind:'message',at:'2026-12-01T08:18:00Z'},seq:2};
  const solved=ProjectRecent.feed(row,{notes:[latest]})[0];
  assert.equal(solved.label,'阻塞已解决');assert.equal(solved.preview,latest.result);
  assert.equal(solved.origin,'原消息 2026-12-01 16:18');
});
