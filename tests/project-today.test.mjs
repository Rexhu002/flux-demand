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
    corrections:[{demandId:'2',count:1}],cards:[card(1),card(1,'pending'),card(5,'ready')]});
  assert.deepEqual(result.map(i=>i.row.id),[2,1]);
  assert.equal(result[1].signals.length,4);
  assert.match(result[1].signals[0].text,/1 条决定.*2 条实验/);
  assert.equal(result[1].signals[2].path,'follow/f-case-1');
  assert.equal(result[1].signals[3].type,'wait');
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
