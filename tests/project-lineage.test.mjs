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
