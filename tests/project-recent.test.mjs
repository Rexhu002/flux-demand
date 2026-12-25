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
