import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-docs.js';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/memory-context.js';
import '../dist/project-reading.js';

const E=ProjectReading,when='2026-12-09T13:00:00.000Z',day='2026-12-08T09:00:00.000Z';
const row={id:64,title:'测试项目',created:'2026-11-29',logs:[]};
const paper={id:'plan',version:1,title:'策略方案',kind:'方案',body:'绝不能写入阅读位置的文档正文',updated:day};
const makeNote=(id,version=1)=>({id,seq:version,version,author:'作者姓名',at:day,created:day,segment:2,
  kind:'progress',op:'add',state:'open',text:'绝不能出现在阅读位置的手记内容',result:''});
function context({notes=[],docs=[],feedback=[],stages=[],messages=[]}={}){
  const records=FlowEvidence.gather({row,notes,docs,feedback,stages,messages});
  return {events:FlowStory.build({row,records,stages})};
}
test('project reading checkpoint retains fingerprints, never prose, and notices late capture and corrections of old versions',()=>{
  const note=makeNote('initial');
  const original=context({notes:[note],docs:[paper]});
  const point=E.create(row,original,when);
  assert.equal(E.valid(point,row),true);
  assert.ok(!E.valid(point,{...row,visibility:'private'}));
  assert.ok(!E.valid(point,{...row,id:66}));
  assert.ok(!E.valid(point,{...row,created:'2026-12-20'}));
  assert.doesNotMatch(JSON.stringify(point),/测试项目|策略方案|作者姓名|绝不能|initial|plan/);
  assert.equal(E.compare(context({notes:[note],docs:[paper]}),point).count,0);
  const oldMessage={...makeNote('intake'),origin:{kind:'message',label:'如流',at:'2026-12-01T12:00:00.000Z'}};
  const after=context({notes:[{...note,op:'correct',version:2,text:'更正后'},oldMessage],docs:[{...paper,version:2}]});
  const delta=E.compare(after,point);
  assert.equal(delta.count,3);
  assert.equal(delta.events[0].item.id,'intake');
  assert.equal(delta.events[0].delta,'新记录');
  assert.equal(delta.events.filter(e=>e.delta==='有更新').length,2);
  assert.deepEqual(E.compare(context({notes:[{...note,state:'withdrawn'}]}),point),
    {missing:2,count:0,events:[],partial:false});
  assert.ok(!JSON.stringify(E.describe(point,{missing:2})).includes('绝不能'));
  assert.equal(original.events.some(e=>e.delta),false);
});
test('same timestamp, different events, follow-up edits, actual switch and pending suggestion use authorized current evidence only',()=>{
  const one={demandId:64,id:'f1',updatedAt:day,text:'回收指标',status:'待跟进'};
  const two={...one,id:'f2',text:'确认排期'};
  const suggestion={id:'mock',demandId:'64',status:'pending',text:'不要收录',at:day};
  const prior=context({feedback:[one,two]});
  const point=E.create(row,prior,when);
  const after=context({feedback:[two,{...one,updatedAt:when,status:'已处理'}],messages:[suggestion],
    stages:[{number:1,start:'2026-12-02',closed:'2026-12-05',switchReason:'加入对照'},{number:2,start:'2026-12-05'}]});
  const diff=E.compare(after,point);
  assert.equal(diff.count,3);assert.equal(diff.missing,0);
  assert.ok(diff.events.some(e=>e.delta==='有更新'&&e.text==='回收指标'));
  assert.ok(diff.events.some(e=>e.change&&e.effective==='2026-12-05'));
  assert.doesNotMatch(JSON.stringify(diff),/不要收录|确认排期/);
  const duplicates={events:[...prior.events,prior.events.at(-1)]};
  assert.equal(E.compare(duplicates,point).count,1);
  assert.equal(E.compare(prior,E.create(row,duplicates,when)).missing,1);
  assert.equal(E.compare(duplicates,E.create(row,duplicates,when)).count,0);
});
test('reading-related questions, filtering and an assistant draft share a scope without promoting private or unavailable data',()=>{
  const before=context({docs:[paper]});
  const point=E.create(row,before,when);
  const after=context({docs:[paper],notes:[{...makeNote('a'),via:'chat',personal:true},{...makeNote('b'),kind:'decision'}]});
  after.point=point;
  for(const q of ['上次阅读后有什么变化？','自从我上次查看后都有哪些新进展','我上次看到哪了？','上次之后有哪些决定？']){
    assert.equal(E.question(q),true,q);
    assert.equal(FlowMemory.classify(q),'ask',q);
    assert.equal(FlowStory.filters(q,[]).since,true,q);
  }
  for(const q of ['上次为什么换组？','上次换组后发生了什么？','上次看完后决定再观察两天','请记住今天的决定'])
    assert.equal(E.question(q),false,q);
  const scoped=ProjectContext.recap(after,{since:true,kind:'decision'});
  assert.equal(scoped.lines.length,1);assert.equal(scoped.privateOnly,false);
  assert.match(scoped.title,/上次阅读后/);assert.match(scoped.notice,/2026-12-09 21:00/);
  assert.match(scoped.lines[0].title,/新记录/);
  const chat=ProjectContext.recap(after,{since:true,origin:'chat'});
  assert.equal(chat.privateOnly,true);assert.throws(()=>ProjectContext.draft(row,chat),/仅自己/);
  assert.equal(ProjectContext.recap(after,{}).lines.length,after.events.length);
  assert.equal(ProjectContext.recap({...after,point:null},{since:true}).lines.length,0);
  assert.match(ProjectContext.recap({...after,point:null},{since:true}).notice,/还没标记/);
});
test('no successful baseline on partial failures, bounded storage and clear qualifications on older pagination',()=>{
  const before=context({notes:[makeNote('existing')]});
  assert.throws(()=>E.create(row,{...before,failed:true}),/刷新/);
  const prior=E.create(row,{...before,notice:'部分手记尚未加载'},when);
  const newPage=context({notes:[makeNote('older'),makeNote('existing')]});
  assert.equal(E.compare(newPage,prior).events[0].delta,'本次可见');
  for(const mixed of [null,{...prior,at:'invalid'},{...prior,items:[['unsafe',null]]},{...prior,partial:1}])assert.ok(!E.valid(mixed,row));
  const big=context({notes:Array.from({length:1600},(_,i)=>makeNote(String(i)))});
  const limited=E.create(row,big,when);
  assert.equal(limited.items.length,1024);assert.ok(limited.partial);
  assert.equal(E.compare(big,limited).count,0);assert.ok(JSON.stringify(limited).length<=60000);
});

test('opening and resolving an issue follow the two actual dates and versions, a reading delta counts one update',()=>{
  const old={...makeNote('problem'),kind:'blocker',version:2,via:'chat',text:'审批卡住',created:'2026-12-05T03:15:00.000Z'};
  const opening=context({notes:[old]});
  const resolution={...old,op:'verify',state:'resolved',version:3,result:'审批已打通',at:'2026-12-09T17:30:00.000Z',
    verificationOrigin:{at:'2026-12-08T17:00:00.000Z',kind:'message',label:'原群',id:'m2',edited:false}};
  const total=context({notes:[resolution]});
  const all=total.events.filter(e=>e.group==='note');
  assert.deepEqual(all.map(e=>[e.day,e.phase,e.source.version]),[['2026-12-05','issue',2],['2026-12-09','resolution',3]]);
  assert.equal(all[0].text,old.text);assert.doesNotMatch(all[0].text,/已打通/);
  assert.equal(all[1].text,resolution.result);
  assert.match(all[1].detail,/审批卡住.*确认于 2026-12-10 01:30/);
  assert.deepEqual(FlowStory.select(all,{origin:'message'}),[all[1]]);
  assert.deepEqual(FlowStory.select(all,{origin:'chat'}),[all[0]]);
  const delta=E.compare(total,E.create(row,opening,when));
  assert.equal(delta.count,1);assert.equal(delta.missing,0);
  assert.equal(delta.events[0].phase,'resolution');assert.equal(delta.events[0].delta,'有更新');
  const next=E.create(row,total,when);
  assert.equal(E.compare(total,next).count,0);
  const reopened=context({notes:[{...old,op:'reopen',version:4}]});
  assert.equal(E.compare(reopened,next).count,1);
  assert.equal(FlowStory.select(reopened.events,{origin:'message'}).length,0);
});

test('an explicit change has its own effective date and source, a typo correction and reading catch-up do not double count it',()=>{
  const previous={...makeNote('decision'),kind:'decision',text:'先不放量，只看素材',segment:1,
    origin:{kind:'message',at:'2026-12-02T18:00:00Z',label:'项目群'}};
  const next={...makeNote('decision',3),kind:'decision',op:'correct',text:'继续观察两天',created:day,
    previousDecision:{version:1,segment:1},decisionAt:'2026-12-09T12:00:00Z',at:'2026-12-12T12:00:00Z',reason:'数据已补齐'};
  const before=context({notes:[previous]});
  const records=FlowEvidence.gather({row,notes:[next]});
  const full={events:FlowStory.build({row,records,previous:[{...previous,replacedBy:2}]})};
  const decisions=FlowStory.select(full.events,{kind:'decision'});
  assert.deepEqual(decisions.map(e=>[e.day,e.segment,e.source.version]),[['2026-12-03',1,1],['2026-12-09',2,3]]);
  assert.deepEqual(FlowStory.select(full.events,{origin:'message'}),[decisions[0]]);
  assert.match(decisions[0].title,/已被 v2 替代/);assert.match(decisions[1].text,/数据已补齐/);
  assert.match(decisions[1].detail,/更正于 2026-12-12/);
  const current=FlowEvidence.answer('现在的决定是什么？',{row,records});
  assert.equal(current.lines.length,1);assert.doesNotMatch(JSON.stringify(current),/先不放量|项目群/);
  const diff=E.compare(full,E.create(row,before,when));
  assert.equal(diff.count,1);assert.equal(diff.events[0].source.version,3);
  assert.equal(diff.events[0].delta,'有更新');assert.equal(diff.missing,0);
  assert.equal(E.compare(full,E.create(row,full,when)).count,0);
  for(const q of ['我们为什么改了决定？','决定是怎么变化的？','之前的决定是什么？']){
    assert.equal(FlowStory.question(q),true,q);assert.equal(FlowMemory.classify(q),'ask');
    const result=FlowStory.answer(full.events,FlowStory.filters(q,[]));
    assert.deepEqual(result.lines.map(r=>r.source.version),[1,3]);
  }
  assert.equal(FlowStory.question('今天改了决定，继续观察两天'),false);
  const q='第 1 段的决定是什么？';
  assert.equal(FlowStory.question(q),true);
  assert.deepEqual(FlowStory.answer(full.events,FlowStory.filters(q,[])).lines.map(n=>n.source.version),[1]);
});
