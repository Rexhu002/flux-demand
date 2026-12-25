import assert from 'node:assert/strict';
import test from 'node:test';
import '../dist/segment-model.js';
import '../dist/project-docs.js';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/project-update.js';

const row={id:1,title:'推荐卡排序',state:'实验中',prdUrl:'https://invalid.example/prd',logs:[{at:'2026-12-24',text:'旧的变更日志'}]};
const stages=[{number:1,closed:'2026-12-01'},{number:2,start:'2026-12-01'}];
const note=(id,kind,text,attrs={})=>({id,text,kind,segment:2,personal:false,state:'open',version:1,at:'2026-12-20T17:00:00Z',...attrs});
const build=({notes=[],docs=[],feedback=[],tasks=[],...more}={})=>{
  const records=FlowEvidence.gather({row,stages,notes,docs,feedback,tasks});
  return ProjectUpdate.build({row,records,docs,feedback,stages,owner:'林可',...more});
};
test('short team updates are opt-in writing requests, never guesses from an ordinary progress statement',()=>{
  for(const q of ['同步稿','请帮我写一段发群里的进展','整理项目同步稿','写一份发给项目群的进度',
    '起草一版群同步稿','生成项目进展同步稿','给我整理一段项目进展，方便发群','帮我写一段发到如流群里的项目进度']){
    assert.equal(ProjectUpdate.request(q),true,q);
    assert.equal(FlowEvidence.briefQuestion(q),'update',q);
    assert.equal(FlowMemory.classify(q),'ask',q);
  }
  for(const q of ['今天我会发群同步进展','刚发到群里了','群里有什么进展？','同步进展','把需求状态改为暂停',
    '帮我写项目文档','同步稿里写了什么？','把进展发给老板','刚刚生成了同步稿','帮我生成同步稿并改为暂停'])
    assert.equal(ProjectUpdate.request(q),false,q);
});
test('a short update uses the registered stage, reviewed sources and current human statements only',()=>{
  const notes=[note('old','decision','旧决定',{segment:1}),
    note('current','decision','今天先看分层'),note('message','progress','报表延迟',{origin:{kind:'message',label:'内部群原始群名'}}),
    note('bad','blocker','原文档已改',{doc:{id:'d',version:1}}),note('private','blocker','私密',{personal:true}),
    note('gen','hypothesis','模型说一定会涨',{origin:{kind:'agent'}}),note('test','hypothesis','怀疑分配量不齐'),
    note('time','blocker','当前仍缺分区'),note('past','decision','撤回',{state:'withdrawn'}),
    note('system','progress','机器整理',{origin:{kind:'system'}}),
    note('paused','progress','项目已暂停',{origin:{kind:'message'}})];
  const answer=build({notes,sample:true});
  const text=ProjectUpdate.text(answer);
  assert.match(text,/【模拟】推荐卡排序｜实验中 · 第 2 段 · 林可/);
  assert.match(text,/已收录群消息 · 2026-12-21　报表延迟/);
  assert.match(text,/2026-12-21 手记\n决定　今天先看分层\n阻塞　当前仍缺分区/);
  assert.match(text,/当前仍缺分区/);
  assert.doesNotMatch(text,/旧决定|私密|撤回|分配量|内部群原始群名|https|暂停|机器整理|原文档|一定会涨|旧的变更/);
  assert.match(answer.notice,/状态与登记不同/);
  assert.ok(answer.lines.find(l=>l.source.id==='message'&&l.source.version===1));
  for(const fields of [{visibility:'private'},{archived:true}]){
    const blocked=build({row:{...row,...fields},notes});
    assert.equal(blocked.privateOnly,true);assert.equal(blocked.lines.length,0);
  }
});
test('reviewed resolutions, follow-up links, missing sources and limitations stay distinct',()=>{
  const notes=[note('b','blocker','分区缺失',{state:'resolved',result:'数据已补齐',version:2}),
    note('i','progress','补充说明'),note('s','decision','核对 SID 12，https://invalid.example')];
  const task=(id,text,attrs={})=>({id,text,status:'跟进中',demandId:1,...attrs});
  const feedback=[
    task('first','早期版本',{sourceMemory:{id:'b',version:1}}),
    task('second','检查覆盖率',{sourceMemory:{id:'i',version:1}}),
    task('d','私有文档',{sourceDoc:{id:'changed',version:2}}),
    task('other','另一个项目',{demandId:7}),
    task('late','结束事项',{status:'已处理'}),
    task('too-long','明天'.repeat(130)),task('f','整理结论'),task('z','多余待办')];
  const tasks=feedback.map(f=>({text:f.text,date:'2026-12-22',feedback:f}));
  tasks.push({label:'排期',text:'实验结束',date:'2026-12-30'});
  const answer=build({notes,feedback,tasks,partial:true});
  const text=ProjectUpdate.text(answer);
  assert.match(text,/已解决 · 手记.*数据已补齐/);
  assert.match(text,/2026-12-22 · 检查覆盖率/);
  assert.deepEqual(answer.lines.find(r=>r.source.id==='second').basis,{id:'i',version:1});
  assert.match(text,/整理结论/);
  assert.match(text,/近期排期.*2026-12-30 · 实验结束/);
  assert.doesNotMatch(text,/早期版本|私有文档|另一个项目|结束事项|多余待办|明天|SID/);
  assert.match(answer.notice,/最近一页/);
  assert.match(answer.notice,/过长或含链接/);
});

test('late imports and typo fixes cannot become the latest decision, and a resolution has its own source and day',()=>{
  const notes=[
    note('old','decision','初稿决定',{origin:{kind:'message',at:'2026-12-01T00:00:00Z'}}),
    note('fix','decision','更正后的原决定',{created:'2026-12-01',op:'correct',version:2}),
    note('current','decision','按分层复核',{at:'2026-12-07'}),
    note('later','progress','完成观测',{at:'2026-12-16'}),
    note('reply','blocker','缺少分区',{origin:{kind:'message',at:'2026-12-05'},state:'resolved',result:'分区恢复',
      verificationOrigin:{kind:'message',at:'2026-12-17T17:00:00Z'}})];
  const text=ProjectUpdate.text(build({notes}));
  assert.match(text,/决定 · 手记 · 2026-12-07　按分层复核/);
  assert.match(text,/已解决 · 已收录群回复 · 2026-12-18　分区恢复/);
  assert.doesNotMatch(text,/初稿|原决定|完成观测/);
  const manual=ProjectUpdate.text(build({notes:[{...notes.at(-1),verificationOrigin:null,result:''}]}));
  assert.match(manual,/已解决 · 手记 .*原阻塞「缺少分区」已标为解决/);
});
