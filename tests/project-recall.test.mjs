import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/project-docs.js';
import '../dist/memory-proof.js';
import '../dist/project-proof.js';
import '../dist/project-recall.js';

const {read,parse,plan,prompt}=ProjectRecall;
const row={id:1},time='2026-12-22T16:13:00Z';
const first={id:'r',version:1,kind:'decision',text:'先不放量',segment:1,state:'open',created:time,at:time,
  author:'记录人',op:'add',origin:{kind:'message',label:'讨论群',at:time}};
const next={id:'r',version:2,kind:'decision',text:'保留策略 B',previousDecision:{version:1,segment:1},reason:'配对完整日不足',
  state:'open',op:'supersede',segment:2,created:time,author:'记录人',decisionAt:'2026-12-23T16:50:00Z',at:'2026-12-23T16:50:00Z'};
const current={...next,version:3,op:'correct',text:'保留策略 B，一周后复核',at:'2026-12-24T14:20:00Z'};
const answer={lines:[FlowEvidence.note(current)]};
function mock(t,opts={}){
  const prior=globalThis.FlowMemoryStore,requests=[];
  t.after(()=>{globalThis.FlowMemoryStore=prior;});
  globalThis.FlowMemoryStore={open(target){
    assert.equal(target,row);
    return {current:()=>true,expected:'row1',async load(q){
      requests.push(q);
      const n=(opts.notes||[first,next,current]).find(v=>v.id===q.history&&v.version===q.revision);
      const latest=opts.heads?.[requests.length-1]||3;
      return {version:'row1',items:n?[n]:[],edition:{revision:q.revision,latest,state:'open'},...opts.reply};
    }};
  }};
  return requests;
}
test('short follow-up intent is exact, no changes or implicit company prompts',()=>{
  for(const [input,action,order] of [
    ['这条手记被哪些文档引用了？','uses'],['哪些文档引用了这个决定？','uses'],['第二条的引用去向','uses',2],
    ['为什么？','why'],['那为什么呢','why'],['这条的依据是什么','why'],['第二条怎么解决的？','why',2],
    ['上个决定呢？','before'],['第一条的来源呢','source',1],['上一版呢','revision'],['第 2 条',undefined,2],
    ['看复核数据','proof'],['这条复核用了哪份数据？','proof'],['第二条当时看的实验报告呢','proof',2],
    ['当时的口径呢','proof'],['看看原引用','proof']]){
    const p=parse(input);
    assert.equal(p?.action,action,input);assert.equal(p?.order,order,input);
  }
  for(const s of ['AD-2 来源呢？','决定改成放量','把状态改为暂停','第一条原文发给群里','按这个执行','为什么要调整流量','今天更新了决定',
    '调整复核数据','刷新实验数据','引用到报告','今天的实验数据','现在的实验报告呢'])
    assert.equal(parse(s),undefined,s);
  assert.deepEqual(prompt(answer),['上个决定呢？','为什么？']);
  assert.equal(plan(row,'第一条',answer),undefined);
  assert.equal(plan(row,'为什么',null).missing,true);
});
test('prior decision skips corrections, exact prior edition includes them, subsequent explanation stays pinned',async t=>{
  const calls=mock(t);
  const before=await read(row,plan(row,'上个决定呢',answer));
  assert.equal(before.lines[0].source.version,1);assert.match(before.notice,/历史/);
  const explain=await read(row,plan(row,'为什么',before));
  assert.match(explain.lines[0].text,/没有单独记录/);assert.doesNotMatch(explain.lines[0].text,/配对/);
  const source=await read(row,plan(row,'来源呢',explain));
  assert.match(source.lines[0].text,/群消息.*讨论群/);
  const edit=await read(row,plan(row,'上一版呢',answer));
  assert.equal(edit.lines[0].source.version,2);
  const why=await read(row,plan(row,'为什么？',answer));
  assert.match(why.lines[0].text,/配对完整日不足/);
  const cited=await read(row,plan(row,'来源呢',why));
  assert.match(cited.lines[0].text,/更新决定于.*2026-12-24 00:50/);
  assert.doesNotMatch(cited.lines[0].text,/讨论群|2026-12-23/);
  assert.ok(calls.every(c=>Object.keys(c).sort().join(',')==='history,revision'));
});
test('when several records are shown, prompt for an explicit choice without reading or saving content',async t=>{
  const calls=mock(t);
  const list={lines:[{...FlowEvidence.note(first),phase:'former'},FlowEvidence.note(current)]};
  const req=plan(row,'为什么',list);
  assert.doesNotMatch(JSON.stringify(req),/保留|讨论|配对|放量/);
  const choose=await read(row,req,list);
  assert.equal(choose.choices.length,2);
  assert.equal(choose.lines.length,0);assert.deepEqual(calls,[]);
  const invalid=await read(row,plan(row,'第 9 条',choose));
  assert.equal(invalid.lines.length,0);assert.deepEqual(calls,[]);
  const picked=await read(row,plan(row,'第2条',choose));
  assert.equal(picked.lines[0].source.version,3);
  assert.match(picked.lines[0].text,/配对完整日不足/);
  assert.deepEqual(calls,[{history:'r',revision:3}]);
});
test('stale, withdrawn, account, demand and interleaved edition changes never return a stale answer',async t=>{
  const request=plan(row,'上个决定呢',answer);
  for(const opts of [{heads:[4]},{heads:[3,4]},{reply:{version:'other'}},{reply:{items:[]}},
    {reply:{edition:{revision:3,state:'withdrawn',latest:4}}}]){
    mock(t,opts);
    const result=await read(row,request);
    assert.deepEqual(result.lines,[]);assert.doesNotMatch(JSON.stringify(result),/讨论群|配对完整日|保留策略/);
  }
  const calls=mock(t);
  assert.equal((await read({id:2},request)).lines.length,0);
  assert.deepEqual(calls,[]);
});
test('review reasons and personal restrictions are preserved. An unverified AI idea has no invented support',async t=>{
  const note={...first,version:3,kind:'hypothesis',personal:true,origin:{kind:'agent',label:'模拟模型',at:time}};
  mock(t,{notes:[note]});
  const result=await read(row,plan(row,'依据呢？',{lines:[FlowEvidence.note(note)]}));
  assert.equal(result.privateOnly,true);assert.match(result.lines[0].text,/尚未复核/);
  assert.match(ProjectRecall.explain({...note,state:'refuted',result:'换组前后的样本不同'},'why').text,/复核记录 · 换组/);
});

test('a proof follow-up reads the precise edition, excludes current data and degrades when that version is gone',async t=>{
  const source={id:'proof',at:time,date:'2026-12-23',segment:2,places:['推荐卡'],method:'ordinary',
    source:'workspace',lines:['根据原版回查','原值变化 +2%']};
  const next={...source,at:'2026-12-24T06:00:00Z',lines:['新版未采用的数据'],previous:[source]};
  const pending={...current,kind:'hypothesis',text:'素材有影响',segment:2};
  const reviewed={...pending,state:'refuted',result:'原判断未获支持',verificationRef:FlowProof.attach([source],pending,source)};
  const original=globalThis.demandReferences;
  const refs=[next];globalThis.demandReferences=()=>refs;
  t.after(()=>{globalThis.demandReferences=original;});
  const calls=mock(t,{notes:[reviewed]});
  const answer={lines:[FlowEvidence.note(reviewed)]};
  assert.equal(prompt(answer)[0],'看复核数据');
  const request=plan(row,'当时看的数据呢？',answer);
  const originalAnswer=await read(row,request);
  assert.deepEqual(calls,[{history:'r',revision:3}]);
  assert.match(originalAnswer.lines[0].text,/未获支持.*\n.*历史版本.*第 2 段.*工作区数据.*推荐卡/s);
  assert.deepEqual(originalAnswer.lines[0].measurement,source.lines);
  assert.doesNotMatch(JSON.stringify(originalAnswer),/新版未采用/);
  next.previous=[{...source,lines:['内容被就地替换']}];
  const changed=await read(row,request);
  assert.equal(changed.lines[0].measurement,undefined);
  assert.match(changed.notice,/原引用版本不可用/);
  next.previous=[];
  const missing=await read(row,request);
  assert.doesNotMatch(JSON.stringify(missing),/新版未采用|内容被就地替换/);
  assert.match(missing.notice,/原引用版本不可用/);
  assert.deepEqual(originalAnswer.lines[0].measurement,source.lines);
  assert.match(ProjectProof.recall(row,pending).notice,/尚未复核/);
  assert.match(ProjectProof.recall(row,{...reviewed,personal:true}).notice,/未关联/);
  assert.equal(ProjectProof.recall({...row,visibility:'private'},reviewed).lines,undefined);
});
