import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-today.js';
const {rank}=globalThis.ProjectToday;
const records=[{id:1,state:'实验中'},{id:2,state:'已结束'},{id:3,state:'实验中',archived:true},
  {id:4,state:'实验中',visibility:'private'},{id:5,state:'实验中'}];
const due={row:records[0],due:true,lead:{date:'2026-10-05',feedback:{id:'case-1'},text:'核对口径'}};
const card=(id,status='needs_review')=>({key:'q',demandId:String(id),question:{label:'有效 CPA'},
  status,latestAttempt:{qualityChecks:[],coveredDays:2,eligibleDays:3,provenance:{coverage:'partial'}}});
test('today groups a project once, combines receipt pages and preserves each destination',()=>{
  const result=rank([due],records,'2026-10-06',{reviews:[{demandId:'1',decisions:1,experiments:0},{demandId:'1',decisions:0,experiments:2}],
    corrections:[{demandId:'2',count:1}],cards:[card(1),{...card(1,'pending'),key:'clicks'},card(5,'ready')]});
  assert.deepEqual(result.map(i=>i.row.id),[2,1]);
  assert.equal(result[1].signals.length,4);
  assert.match(result[1].signals[0].text,/1 条决定.*2 条实验/);
  assert.equal(result[1].signals[2].path,'follow/f-case-1');
  assert.equal(result[1].signals[3].type,'wait');
  assert.equal(result[1].signals[3].path,'experiments/q-clicks');
});
test('an indexed question and its brief card share a destination only within one project',()=>{
  const hit={demandId:'1',key:'q',kind:'wait',question:{label:'点击变化'},status:'pending'};
  const result=rank([],records,'2026-10-06',{signals:[hit,hit],cards:[card(1,'pending'),card(5)]});
  assert.equal(result.length,2);
  for(const {row,signals} of result){
    assert.equal(signals.length,1);
    assert.equal(signals[0].type,row.id===1?'wait':'review');
    assert.equal(signals[0].path,'experiments/q-q');
  }
});
test('today rejects unrelated, private, archived and past analyses; keeps risk even with complete coverage',()=>{
  const a=card(5,'ready');a.latestAttempt.leadReview={attention:true,summary:'有效成本反向'};
  const past=card(1);past.latestAttempt.historical=true;
  const result=rank([],records,'2026-10-06',{cards:[a,past,card(2),card(3),card(4),card(6)]});
  assert.deepEqual(result.map(i=>i.row.id),[5]);
  assert.match(result[0].signals[0].text,/有效成本反向/);
});
test('triage distinguishes the two DID windows when only baseline coverage is incomplete',()=>{
  const c=card(1,'partial');
  Object.assign(c.latestAttempt,{scope:{did:{}},baseline:{coveredDays:2,eligibleDays:3},coveredDays:3});
  const result=rank([],records,'2026-10-06',{cards:[c]});
  assert.match(result[0].signals[0].text,/DID .*空转 2\/3 天 · 干预后 3\/3 天/);
});
const signal=c=>rank([],records,'2026-10-06',{cards:[c]})[0].signals[0];
test('triage keeps a measured zero separate from an unknown check and a pending partition',()=>{
  const c=card(1);
  c.latestAttempt.qualityChecks=[{status:'review',label:'无法关联',value:0,unit:'条'}];
  assert.match(signal(c).text,/无法关联 0 条/);
  c.latestAttempt.qualityChecks[0].status='unknown';
  assert.match(signal(c).text,/无法关联 · 暂不能判断/);
  assert.doesNotMatch(signal(c).text,/0 条/);
  const waiting=card(1,'pending');
  Object.assign(waiting.latestAttempt,{coveredDays:0,eligibleDays:1,provenance:{coverage:'pending'}});
  assert.match(signal(waiting).text,/本次待产出 · 0\/1 天可用/);
  waiting.latestAttempt.provenance.coverage='no_data';
  assert.match(signal(waiting).text,/已产出无数据/);
  assert.doesNotMatch(signal(waiting).text,/待产出/);
});
test('triage mentions an earlier result only when a distinct same-scope receipt is supplied',()=>{
  const c=card(1,'pending');
  Object.assign(c.latestAttempt,{id:'new',coveredDays:0,provenance:{coverage:'pending'}});
  c.attemptCount=2;
  for(const ref of [null,{}, {id:'new'}]){
    c.latestValidResult=ref;
    assert.equal(signal(c).priorNote,'');
  }
  c.latestValidResult={id:'previous',facts:[{value:932}]};
  assert.match(signal(c).priorNote,/上次有结果，未代入本次/);
  assert.doesNotMatch(JSON.stringify(signal(c)),/932/);
  c.otherScopeResult={id:'other'};
  assert.equal(signal(c).priorNote,'');
});
test('a skill question uses the chosen projected lead and keeps its original deep link',t=>{
  const c=card(1);
  c.question={origin:'skill',label:'skill name'};
  c.latestAttempt.facts=[{label:'消耗'}];
  const prefs=globalThis.FlowPreferences;
  t.after(()=>{if(prefs)globalThis.FlowPreferences=prefs;else delete globalThis.FlowPreferences;});
  globalThis.FlowPreferences={analysisView:(a,projected)=>{
    assert.equal(a,c.latestAttempt);assert.equal(projected,true);
    return {lead:{label:'线索有效率'}};
  }};
  const chosen=signal(c);
  assert.equal(chosen.subject,'线索有效率');
  assert.equal(chosen.path,'experiments/q-q');
});
