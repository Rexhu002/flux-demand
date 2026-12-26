import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,doc,date,member} from './history-fixture.mjs';
import {editionReferences} from '../server/project-editions.mjs';
const view='view=editions&doc=plan';
function revise(row,body){
  const current=row.projectDocs.find(d=>d.id==='plan');
  row.projectDocs=ProjectDocs.put(row.projectDocs,{...current,body},date);
}
test('a retained v1 survives v3, keeps its exact body, never accepts a client substitute or a private-to-public round trip',async t=>{
  const {save,call,version,select}=await historyFixture(t);
  const row=project(),west=project(1,{projectDocs:[{...doc,body:'另一个公司'}]});
  await save(row);await save(west,'west');
  const pin={revision:1,demandVersion:await version(1)};
  await call(1,view,{...pin,body:'伪造内容'},400);
  await call(1,view,pin,403,'default',member);
  assert.equal((await call(1,view,pin)).replayed,false);
  assert.equal((await call(1,view,pin)).replayed,true);
  assert.equal(select("SELECT detail FROM audit_events WHERE detail LIKE '%固定文档%'").length,1);
  await call(1,view+'&revision=1',null,404,'west');
  assert.deepEqual((await call(1,view,null,200,'west')).items,[]);
  await save({...row,projectDocs:[{...doc,body:'覆盖原文'}]},'default',409);
  revise(row,'第二版');await save(row);
  await call(1,view,pin,409);
  revise(row,'第三版');await save(row);
  assert.deepEqual((await call(1,view+'&revision=1')).edition,doc);
  assert.deepEqual((await call(1,'view=editions&match=plan.1,plan.2')).items,['plan.1']);
  await call(1,'view=editions&match=plan.0',null,400);
  await call(1,view+'&revision=2',null,404);
  assert.equal(JSON.stringify(await call(1,view)).includes(doc.body),false);
  await save({...row,visibility:'private'});
  await call(1,view,null,404);
  await save({...row,visibility:"workspace"});
  assert.deepEqual((await call(1,view)).items,[]);
  assert.equal(select('SELECT count(*) n FROM project_editions')[0].n,0);
});
test('references from saved prose, hand notes and previous editions pin in the same commit, with per-company opt out',async t=>{
  const {save,note,version,call,env,select}=await historyFixture(t);
  const row=project();
  await save(row);
  row.projectDocs.push({...doc,id:'memo',body:'[核对旧方案](#projects/1/docs/plan/v1)'});
  await save(row);
  assert.equal((await call(1,view+'&revision=1')).reason,'reference');
  revise(row,'第二版');await save(row);
  await note(1,'decision','继续核查',{doc:{id:'plan',version:2}});
  revise(row,'第三版');await save(row);
  revise(row,'第四版');await save(row);
  assert.equal((await call(1,view+'&revision=2')).edition.body,'第二版');
  await call(1,view,{revision:3,demandVersion:await version(1)});
  assert.equal((await call(1,view+'&revision=3')).edition.body,'第三版');
  assert.equal((await call(1,view+'&before=3')).items[0].revision,2);
  assert.equal(select('SELECT count(*) n FROM project_editions')[0].n,3);
  env.FLOWDESK_HISTORY_POLICY=JSON.stringify({west:{documents:false}});
  await save(project(),'west');
  await note(1,'decision','继续核查',{doc:{id:'plan',version:1}},'west');
  assert.equal((await call(1,view,null,200,'west')).enabled,false);
  await call(1,view,{revision:1,demandVersion:await version(1,'west')},403,'west');
  assert.equal(select("SELECT count(*) n FROM project_editions WHERE company='west'")[0].n,0);
  await save(row,'default',200,true);
  await save(project());
  await call(1,view+'&revision=1',null,404);
});
test('only exact local references are retained, never inferred from document names',()=>{
  const row=project(3,{projectDocs:[{...doc,body:'[跨项目](#projects/1/docs/plan/v1)\\n[无版本](#projects/3/docs/plan)'}]});
  assert.deepEqual(editionReferences([{c:'demands',k:'3',v:row}]),[]);
  assert.deepEqual(editionReferences([{c:'feedback',v:{demandId:3,sourceDoc:{id:'plan',version:1}}}]),[['3','plan',1]]);
});

test('reviewing a hypothesis retains its verification document even when the original note has none',async t=>{
  const {note,call,save,version}=await historyFixture(t);
  const row=project();
  await save(row);
  const n=await note(1,'hypothesis','可回收更多有效线索');
  await call(1,'',{op:'verify',id:n.id,baseVersion:1,state:'refuted',result:'未获支持',
    demandVersion:await version(1),eventId:crypto.randomUUID(),doc:{id:'plan',version:1}});
  revise(row,'第二版');await save(row);
  revise(row,'第三版');await save(row);
  assert.deepEqual((await call(1,view+'&revision=1')).edition,doc);
});
test('an edition read cannot cross a same-ID delete and recreation between the two SQL reads',async t=>{
  const {save,version,call,db}=await historyFixture(t);
  const row=project();
  const pin=async()=>call(1,view,{revision:1,demandVersion:await version(1)});
  await save(row);await pin();
  const prepare=db.prepare;
  let swapped=false;
  db.prepare=sql=>{
    if(swapped||!sql.includes('SELECT version,coalesce('))return prepare(sql);
    swapped=true;
    return {bind:(...args)=>({all:async()=>{
      const target=prepare(sql).bind(...args).all();
      await save(row,'default',200,true);
      await save(project(1,{projectDocs:[{...doc,body:'重新创建的不同项目'}]}));await pin();
      return target;
    }})};
  };
  await call(1,view+'&revision=1',null,404);
  assert.equal(swapped,true);
});
