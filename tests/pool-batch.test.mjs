import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {workbenchApi} from '../server/member-access.mjs';
import {openDatabase} from '../server/sqlite.mjs';

const clock='2026-12-13T03:00:00.000Z';
const demand=id=>({id,title:'评审 '+id,state:'开发中',owner:'',cat:'广告体验',priority:'P2 中',logs:[],created:'2026-12-12',updated:'2026-12-12'});
const copy=x=>JSON.parse(JSON.stringify(x));
function page(){
  const store=new Map();
  const ctx=vm.createContext({demoMode:false,companyId:'default',defaultExperimentScope:'实验中',reportToday:()=>clock.slice(0,10),
    view:{nav:'需求空间',layout:'list'},prs:['P0 紧急','P1 高','P2 中','P3 低'],document:{addEventListener(){}},
    localStorage:{getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)},
    workspaceState:{access:{managementRole:'system:admin',assignmentPeople:[
      {id:'pm',label:'产品',assignableAs:['owners']},{id:'rd',label:'研发',assignableAs:['engineers']},
      {id:'gone',label:'已到期',until:1}
    ]}}});
  for(const file of ['team-policy','team-admin','workflow','pool']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx,{filename:file});
  }
  return ctx;
}

test('batch edits append allowed people, preserve history and ignore unchanged and unselected demands',()=>{
  const ctx=page(),records=[
    {...demand(1),owner:'旧人员甲、旧人员乙',engineers:['历史研发'],reportReferences:[{owner:'旧人员甲'}],visibility:'private'},
    {...demand(2),owner:'pm',owners:['pm'],engineers:['rd'],priority:'P1 高'},demand(3)
  ];
  const original=copy(records);
  const plan=ctx.poolBatchPlan(records,[1,2],['pm'],['rd'],'P1 高');
  const updated=ctx.poolBatchRecords(records,plan,clock);
  assert.deepEqual(records,original);
  assert.equal(updated[0].owner,'旧人员甲、旧人员乙、pm');
  assert.deepEqual(copy(updated[0].owners),['旧人员甲','旧人员乙','pm']);
  assert.deepEqual(copy(updated[0].engineers),['历史研发','rd']);
  assert.deepEqual(updated[0].reportReferences,records[0].reportReferences);
  assert.equal(updated[0].visibility,'private');
  assert.equal(updated[0].logs.length,1);
  assert.match(updated[0].logs[0].text,/追加负责人.*追加研发.*优先级/);
  assert.equal(updated[0].priority,'P1 高');
  assert.equal(updated[1],records[1]);
  assert.equal(updated[2],records[2]);
});

test('batch selection respects admin, personnel and live assignment scopes',()=>{
  const ctx=page(),records=[demand(1),{...demand(2),archived:true}],access=ctx.workspaceState.access;
  assert.equal(ctx.poolBatchAllowed(),true);
  for(const role of ['system:member','observer','engineer',null]){
    access.managementRole=role;assert.equal(ctx.poolBatchAllowed(),false);
  }
  access.managementRole='system:super';
  for(const flag of ['restricted','publicReadOnly']){
    access[flag]=true;assert.equal(ctx.poolBatchAllowed(),false);delete access[flag];
  }
  for(const id of ['rd','gone','未登记'])assert.throws(()=>ctx.poolBatchPlan(records,[1],[id],[],''),/成员名单/);
  assert.throws(()=>ctx.poolBatchPlan(records,[1],[],['pm'],''),/成员名单/);
  assert.throws(()=>ctx.poolBatchPlan(records,[1,2],[],[],'P1 高'),/所选需求/);
  assert.throws(()=>ctx.poolBatchPlan(records,[1,3],[],[],'P1 高'),/所选需求/);
  assert.throws(()=>ctx.poolBatchPlan(records,[1],[],[],'未知值'),/优先级/);
  access.canEditDemandPersonnel=false;
  assert.throws(()=>ctx.poolBatchPlan(records,[1],['pm'],[],''),/成员名单/);
  assert.equal(ctx.poolBatchPlan(records,[1],[],[],'P1 高')[0].patch.priority,'P1 高');
});

test('new Hive sessions have simulated members and a saved empty or customized roster remains authoritative',()=>{
  const ctx=page();
  Object.assign(ctx,{demoMode:true,hiveFixture:{},names:['林可','陈昊']});
  assert.equal(ctx.assignmentPeople().length,6);
  const saved=ctx.teamDemoState();
  saved.config.members=[];
  ctx.localStorage.setItem(ctx.teamDemoKey(),JSON.stringify(saved));
  assert.equal(ctx.assignmentPeople().length,0);
  saved.config.members=[{id:'member',subject:'new',displayName:'自定义'}];
  ctx.localStorage.setItem(ctx.teamDemoKey(),JSON.stringify(saved));
  assert.deepEqual(copy(ctx.assignmentPeople()),[{id:'new',label:'自定义'}]);
  ctx.companyId='other';
  assert.equal(ctx.assignmentPeople().length,6);
  ctx.demoMode=false;
  assert.deepEqual(copy(ctx.assignmentPeople().map(p=>p.id)),['pm','rd']);
});

test('a conflicting batch has no partial writes, and the fresh batch commits in one revision',async t=>{
  const ctx=page(),db=openDatabase(':memory:');t.after(()=>db.close());
  const owner={issuer:'sites',subject:'admin',owner:true};
  const call=body=>workbenchApi(new Request('https://test.local/api/workspace',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}),db,{},'',owner);
  const snapshot=async()=>await (await call()).json();
  const apply=(revision,records)=>call({revision,changes:records.map(v=>({c:'demands',k:String(v.id),v}))});
  const original=[demand(1),demand(2),demand(3)];
  assert.equal((await apply(0,original)).status,200);
  const plan=ctx.poolBatchPlan(original,[1,2],[],[],'P1 高');
  const changed=ctx.poolBatchRecords(original,plan,clock).slice(0,2);
  assert.equal((await apply(1,[{...demand(3),title:'并发修改'}])).status,200);
  const prior=await snapshot();
  assert.equal((await apply(1,changed)).status,409);
  assert.deepEqual(await snapshot(),prior);
  assert.equal((await apply(2,changed)).status,200);
  const final=await snapshot();
  assert.equal(final.revision,3);
  const records=final.records.demands.sort((a,b)=>a.id-b.id);
  assert.deepEqual(records.slice(0,2),copy(changed));
  assert.equal(records[2].title,'并发修改');
});

test('oversized bulk edits explain how to retry before sending or mutating any demand',async()=>{
  let calls=0;
  const ctx=vm.createContext({Blob,fetch:async()=>{calls++;},document:{addEventListener(){}}});
  vm.runInContext(readFileSync(new URL('../dist/database.js',import.meta.url),'utf8'),ctx);
  const v={notes:'日'.repeat(1400000)};
  await assert.rejects(ctx.workspaceRequest('POST',{changes:[{v},{v}]}),e=>e.status===413&&/尚未提交.*分批保存/.test(e.message));
  assert.equal(calls,0);
});
