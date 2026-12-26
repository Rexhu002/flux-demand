import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,member,doc,date} from './history-fixture.mjs';
const graph='view=lineage',refs='view=citations';
async function prepare(t){
  const h=await historyFixture(t);
  const link=async(child,parent,status,company)=>h.call(child,graph,{op:'link',parent:String(parent),
    parentVersion:await h.version(parent,company),demandVersion:await h.version(child,company)},status,company);
  for(const id of [1,2,3,4])await h.save(project(id));
  return {...h,link};
}
test('explicit phases span opposite placements, diamonds are unique, cycle fences are independent of read limits',async t=>{
  const {link,call,note,save,version,select}=await prepare(t);
  const n=await note(1,'hypothesis','降低填写成本会获得更多有效线索');
  await call(1,'',{op:'verify',id:n.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID(),
    result:'有效 CPA 恶化，未获支持',state:'refuted'});
  await save(project(1,{placements:['表单'],state:'已结束'}));
  await save(project(3,{placements:['地图'],cat:'流量策略'}));
  const original=await link(2,1);
  assert.deepEqual(await link(2,1),{version:await version(2),archived:false,edge:original.edge,replayed:true});
  await link(3,2);await link(4,1);await link(3,4);
  await link(1,3,409);await link(3,3,409);
  assert.equal(select('SELECT count(*) n FROM project_links')[0].n,4);
  const r=await call(3,graph);
  assert.equal(r.total,3);
  assert.deepEqual(r.items.map(x=>[x.id,x.depth]),[['2',1],['4',1],['1',2]]);
  assert.equal(r.items.at(-1).notes[0].state,'refuted');
  assert.match(r.items.at(-1).notes[0].result,/未获支持/);
  assert.equal((await call(1,graph+'&direction=children')).total,3);
  await call(3,graph,null,403,'default',member);
  await save(project(2,{visibility:'private'}));
  assert.deepEqual((await call(3,graph)).items.map(x=>x.id),['4','1']);
  await save(project(4,{visibility:'private'}));
  assert.deepEqual((await call(3,graph)).items,[]);
  await save(project(2,{visibility:'workspace'}));
  assert.equal((await call(3,graph)).total,0);
});
test('the next phase preview describes just its shared origin, including an old counterexample without copying evidence',async t=>{
  const {link,call,note,version,save}=await prepare(t);
  await link(2,1);
  await note(1,'decision','不属于本期');
  const finding=await note(2,'hypothesis','当前入口能否复用');
  await call(2,'',{op:'verify',id:finding.id,baseVersion:1,demandVersion:await version(2),eventId:crypto.randomUUID(),
    result:'本期入口未复现收益',state:'refuted'});
  for(let i=0;i<5;i++)await note(2,'action','核验队列 '+i);
  const view=graph+'&direction=origin';
  const result=await call(2,view);
  assert.equal(result.total,1);
  assert.equal(result.next,null);
  const [origin]=result.items;
  assert.equal(origin.depth,0);
  assert.equal(origin.id,'2');
  assert.equal(origin.noteCount,6);
  assert.equal(origin.notes.length,3);
  assert.ok(origin.notes.some(n=>n.id===finding.id&&n.state==='refuted'&&n.version===2));
  assert.doesNotMatch(JSON.stringify(origin),/不属于本期/);
  await call(2,view+'&page=2',null,400);
  await call(2,view,null,403,'default',member);
  await save(project(2,{visibility:'private'}));
  await call(2,view,null,404);
});

test('one exact note is cited, independently authorized on both sides, invalidated on withdrawal and never rebound to a reused id',async t=>{
  const {link,note,call,version,save,select}=await prepare(t);
  const from=project(1),to=project(2);
  await save(project(1),'west');await save(project(2),'west');
  const signed=await note(1,'decision','仅在原入口保留');
  const {edge}=await link(2,1);
  const cite={op:'cite',edge,parentVersion:await version(1),demandVersion:await version(2),
    thread:signed.id,version:1,doc:'plan',edition:1};
  const hint='view=versions&citationDoc=plan&citationRevision=1';
  assert.equal((await call(2,hint)).hasCitations,false);
  await call(2,hint+'&citationRevision=1',null,400);
  await call(2,hint+'&shared=1',null,400);
  await call(2,'view=versions&citationRevision=1',null,400);
  await call(2,refs,{...cite,edition:2},409);
  await call(2,refs,{...cite,version:2},409);
  await call(2,refs,cite,409,'west');
  await call(2,refs,cite,403,'default',member);
  assert.equal((await call(2,refs,cite)).replayed,false);
  assert.equal((await call(2,refs,cite)).replayed,true);
  assert.equal((await call(2,hint)).hasCitations,true);
  assert.equal((await call(2,hint.slice(0,-1)+'2')).hasCitations,false);
  assert.equal((await call(2,hint,null,200,'west')).hasCitations,false);
  assert.equal((await call(2,'view=versions')).hasCitations,undefined);
  await call(2,hint,null,403,'default',member);
  assert.equal((await call(1,refs+'&direction=out')).items[0].documentTitle,doc.title);
  assert.equal((await call(2,refs+'&doc=plan')).items[0].original,signed.text);
  assert.equal((await call(2,refs,null,200,'west')).total,0);
  for(const body of ['改版二','改版三']){
    to.projectDocs=ProjectDocs.put(to.projectDocs,{...to.projectDocs[0],body},date);
    await save(to);
  }
  assert.equal((await call(2,'view=editions&doc=plan&revision=1')).edition.body,doc.body);
  await call(1,'',{op:'withdraw',id:signed.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID()});
  const after=await call(2,refs);
  assert.equal(after.items[0].state,'withdrawn');
  assert.ok(!JSON.stringify(after).includes(signed.text));
  await save(from,'default',200,true);await save(project(1));
  assert.equal((await call(2,refs)).total,0);
  assert.equal((await call(2,graph)).total,0);
  assert.equal(select('SELECT count(*) n FROM project_citations')[0].n,0);
});
test('paging counts only accessible parents and an old unlink cannot remove a newly authorized edge',async t=>{
  const {link,version,call,save,env}=await prepare(t);
  for(let id=2;id<=19;id++){
    if(id>4)await save(project(id));
    await link(1,id);
  }
  const a=await call(1,graph),b=await call(1,graph+'&page=2');
  assert.equal(a.items.length,16);
  assert.equal(a.total,18);assert.equal(b.items.length,2);
  assert.equal(new Set([...a.items,...b.items].map(x=>x.id)).size,18);
  const body={op:'unlink',edge:a.items[0].edge,demandVersion:await version(1)};
  await call(1,graph,body);await link(1,2);await call(1,graph,body,409);
  assert.equal((await call(1,graph)).total,18);
  env.FLOWDESK_HISTORY_POLICY=JSON.stringify({default:{links:false}});
  assert.equal((await call(1,graph)).enabled,false);
  await call(1,graph,body,403);
});

test('handover interleaves early counterexamples with decisions and unresolved questions without pinning a stale branch',async t=>{
  const {link,call,note,version,save,select,env}=await prepare(t);
  await save(project(1,{placements:['表单'],analysisMetric:'cost'}));
  const risk=await note(1,'hypothesis','简化表单应能改善效率');
  await call(1,'',{op:'verify',id:risk.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID(),
    state:'refuted',result:'没有获得更多优质咨询'});
  const old=await note(2,'decision','仅保留原入口');
  await call(2,'',{op:'supersede',id:old.id,baseVersion:1,demandVersion:await version(2),eventId:crypto.randomUUID(),
    text:'先不拓展',reason:'量级还小'});
  await note(1,'hypothesis','入口是主要影响因素吗');
  await note(2,'blocker','等待新客回传');
  for(let i=0;i<18;i++)await note(2,'action','核对样本分层 '+i);
  const before=select('SELECT count(*) n FROM audit_events');
  const preview='view=handover&origin=1',view='view=handover';
  assert.equal((await call(3,view)).total,0);
  assert.equal((await call(2,preview)).projects,1);
  assert.deepEqual(select('SELECT count(*) n FROM audit_events'),before);
  await link(2,1);await link(3,2);await link(4,1);await link(3,4);
  const origin=await call(2,preview),first=await call(3,view),last=await call(3,view+'&page=2');
  assert.deepEqual(origin.items.map(n=>n.thread),first.items.map(n=>n.thread));
  assert.equal(first.projects,3);
  assert.equal(first.total,22);
  assert.deepEqual(first.items.slice(0,5).map(n=>n.category),['counterexample','blocker','decision','question','action']);
  assert.equal(first.items[0].id,'1');assert.equal(first.items[0].depth,2);assert.equal(first.items[0].revision,2);
  assert.deepEqual(first.items[0].scope,{basis:'project',placements:['表单'],analysisMetric:'cost'});
  assert.equal(first.items[2].reason,'量级还小');
  assert.equal(first.next,2);
  assert.equal(last.next,null);
  assert.equal(new Set([...first.items,...last.items].map(n=>n.thread)).size,22);
  assert.doesNotMatch(JSON.stringify(first),/仅保留原入口|projectDocs|sidDaily|experimentArms/);
  await call(1,'',{op:'reopen',id:risk.id,baseVersion:2,demandVersion:await version(1),eventId:crypto.randomUUID()});
  assert.doesNotMatch(JSON.stringify(await call(3,view)),/没有获得更多|counterexample/);
  await save(project(2,{visibility:'private'}));
  assert.equal((await call(3,view)).total,2);
  await save(project(4,{visibility:'private'}));
  assert.equal((await call(3,view)).projects,0);
  await call(3,view,null,403,'default',member);
  await call(3,view,{demandVersion:await version(3)},405);
  for(const q of ['page=0','origin=0','origin=1&origin=1','title=hidden'])await call(3,view+'&'+q,null,400);
  env.FLOWDESK_HISTORY_POLICY={default:{links:false}};
  assert.equal((await call(1,preview)).enabled,false);
});
test('handover only carries open follow-ups, revokes closed tasks, and keeps company-scoped IDs isolated',async t=>{
  const {link,call,note,save,api,select}=await prepare(t);
  const company='west';
  for(const id of [1,2])await save(project(id),company);
  await link(2,1);await link(2,1,200,company);
  await note(1,'action','本地待办');
  const n=await note(1,'action','核对延迟数据',{},company);
  const write=async status=>api('/api/workspace',{revision:select('SELECT revision FROM company_profiles WHERE id=?',company)[0].revision,
    changes:[{c:'feedback',k:'track',v:{id:'track',demandId:1,text:'不跨项目携带的跟进内容',owner:'',dueDate:'',meetingDate:'2026-12-04',
      meeting:'',status,createdAt:date,updatedAt:date,updates:[],sourceMemory:{id:n.id,version:n.version}}}]},200,company);
  const read=()=>call(2,'view=handover',null,200,company);
  await write('待跟进');
  assert.equal((await read()).items[0].category,'followup');
  assert.doesNotMatch(JSON.stringify(await read()),/不跨项目|本地待办/);
  await write('已处理');
  assert.equal((await read()).total,0);
  assert.equal((await call(2,'view=handover')).items[0].text,'本地待办');
});
