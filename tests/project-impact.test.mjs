import test from 'node:test';
import assert from 'node:assert/strict';
import {project,historyFixture,date,doc,member} from './history-fixture.mjs';

const exact={id:doc.id,version:1};
async function chain(t,company='default'){
  const h=await historyFixture(t),{note,call,save,version,select}=h;
  const getVersion=id=>version(id,company);
  const request=(id,p,data,status)=>call(id,p,data,status,company);
  const record=(id,kind,text,data)=>note(id,kind,text,data,company);
  for(let id=1;id<=4;id++)await save(project(id),company);
  const cite=async(parent,child,n,edition=1)=>{
    const parentVersion=await getVersion(parent),demandVersion=await getVersion(child);
    const {edge}=await request(child,'view=lineage',{op:'link',parent:String(parent),parentVersion,demandVersion});
    const {citation}=await request(child,'view=citations',{op:'cite',edge,parentVersion,demandVersion,
      doc:doc.id,edition,thread:n.id,version:n.version});
    return {citation,edge};
  };
  const update=async(id,n,op,more={})=>(await request(id,'',{id:n.id,baseVersion:n.version,op,
    eventId:crypto.randomUUID(),demandVersion:await getVersion(id),...more})).item;
  const first=await record(1,'decision','限原入口观察');
  const direct=await cite(1,2,first);
  const second=await record(2,'decision','在列表复验',{doc:exact});
  const indirect=await cite(2,3,second);
  await record(3,'blocker','原始记录不外发',{doc:exact});
  const updated={...doc,version:2,title:'同名修订稿',previous:{...doc}};
  delete updated.previous.id;
  await save(project(2,{projectDocs:[updated]}),company);
  const wrong=await record(2,'decision','不同的版本',{doc:{id:doc.id,version:2}});
  await cite(2,4,wrong);
  const params='view=impact&thread='+first.id+'&version=1';
  const read=(extra='',status=200)=>request(1,params+extra,null,status);
  const follow=async(id,source)=>{
    const revision=select(company==='default'?'SELECT revision FROM workspace_head':"SELECT revision FROM company_profiles WHERE id='west'")[0].revision;
    const task={id,demandId:2,owner:'',text:'后续任务内容',status:'跟进中',meetingDate:'2026-12-01',
      dueDate:'',meeting:'',updates:[],createdAt:date,updatedAt:date,...source};
    return h.api('/api/workspace',{revision,changes:[{c:'feedback',k:id,v:task}]},200,company);
  };
  return {...h,first,second,direct,indirect,request,getVersion,record,params,read,update,follow,cite};
}

test('impact follows exact PRD editions into a third phase and its old decision without modifying records',async t=>{
  const {first,second,read,select,update,follow,request,getVersion,indirect}=await chain(t);
  await follow('linked',{sourceDoc:exact,sourceMemory:{id:second.id,version:second.version}});
  await follow('other',{sourceDoc:{id:doc.id,version:2}});
  const before=select('SELECT count(*) n FROM audit_events');
  const data=await read();
  assert.deepEqual(data.items.map(x=>[x.id,x.depth,x.type]),[
    ['2',1,'document'],['2',1,'record'],['2',1,'followup'],['3',2,'document'],['3',2,'record']]);
  assert.equal(data.items[1].thread,second.id);
  assert.equal(data.items[2].task,'linked');
  assert.equal(data.items[4].kind,'blocker');
  assert.equal(data.items[0].documentTitle,doc.title);
  assert.equal(data.source.status,'current');
  assert.doesNotMatch(JSON.stringify(data),/同名修订稿|后续任务内容|在列表复验|原始记录不外发|限原入口观察|不同的版本/);
  assert.deepEqual(select('SELECT count(*) n FROM audit_events'),before);
  assert.equal((await request(3,'view=citations')).items[0].upstream,undefined);
  await update(1,first,'supersede',{text:'停止推广'});
  const warning=(await request(3,'view=citations')).items[0];
  assert.equal(warning.state,'current','a change two phases ago does not revoke the immediate decision');
  assert.equal(warning.upstream.id,'1');assert.equal(warning.upstream.status,'changed');
  assert.equal(warning.upstream.revision,1);assert.equal(warning.upstream.thread,first.id);
  assert.deepEqual((await request(3,'view=handover')).items.find(n=>n.thread===second.id).upstream,warning.upstream);
  assert.equal((await request(4,'view=citations')).items[0].upstream,undefined);
  assert.equal((await read()).source.status,'changed');
  await update(2,second,'withdraw');
  const withdrawn=await read();
  assert.equal(withdrawn.items[1].status,'withdrawn');
  assert.equal(withdrawn.items[1].head,2);
  assert.equal(withdrawn.total,5);
  await request(3,'view=citations',{op:'remove',citation:indirect.citation,demandVersion:await getVersion(3)});
  assert.equal((await read()).total,3);
});

test('impact has no ambient grant, revoked hops disappear and a reused ID cannot restore old pointers',async t=>{
  const {call,read,params,version,save,env,first,update}=await chain(t);
  await call(1,params,null,403,'default',member);
  await read('&page=0',400);await read('&version=1',400);await read('&all=1',400);
  await call(1,params,{demandVersion:await version(1)},405);
  await call(1,'view=impact&version=1&thread=unknown',null,404);
  await call(2,params,null,404);
  await call(1,params,null,404,'west');
  env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  assert.equal((await read()).enabled,false);
  delete env.FLOWDESK_HISTORY_POLICY;
  await update(1,first,'withdraw');
  assert.equal((await read()).source.status,'withdrawn');
  assert.equal((await call(3,'view=citations')).items[0].upstream.status,'withdrawn');
  await save(project(2,{visibility:'private'}));
  assert.equal((await call(3,'view=citations')).total,0);
  assert.equal((await read()).total,0);
  await save(project(2));assert.equal((await read()).total,0);
  await save(project(1),'default',200,true);await save(project(1));
  await read('',404);
});

test('alternate workspace, paging and exact pointer counts with multiple attachments to the same document',async t=>{
  const {record,read,follow}=await chain(t,'west');
  await follow('only-here',{sourceDoc:exact});
  for(let i=0;i<16;i++)await record(3,'progress','进展 '+i,{doc:exact});
  const first=await read(),rest=await read('&page=2');
  assert.equal(first.total,21);assert.equal(first.next,2);
  assert.equal(rest.next,null);assert.equal(rest.items.length,5);
  const all=[...first.items,...rest.items];
  assert.equal(new Set(all.filter(x=>x.type==='record').map(x=>x.thread)).size,18);
  assert.equal(all.find(x=>x.type==='followup').task,'only-here');
  assert.equal((await read('&page=3')).items.length,0);
});

test('archive drill-down uses the displayed revision, current project chain and all-project visibility, never a keyword or a body',async t=>{
  const {api,first,second,read,save,update}=await chain(t);
  const marker=(id,n,version=1)=>'[核对决定 · v1](#projects/'+id+'/memory/'+n.id+'/v'+version+')';
  const add=async(id,demandIds,markdown)=>api('/api/workspace',{
    appendReport:{id,mode:'week',savedAt:date,scope:'全部',start:'2026-11-30',end:'2026-12-06',
      through:'2026-12-06',comparison:{kind:'previous',start:'2026-11-23',end:'2026-11-29'},
      markdown:'模拟周报原文\n'+markdown,demandIds}},201);
  await add('one',[1],marker(1,first));await add('two',[2],marker(2,second));
  await add('wrong-version',[1],marker(1,first,2));
  await add('not-a-link',[1],'摘录 '+marker(1,first));
  await add('wrong-project',[2],marker(2,first));
  await add('two-projects',[1,4],marker(1,first));
  await update(1,first,'supersede',{text:'纠正后的决定'});
  const archived=()=>read('&reports=1');
  const data=await archived();
  assert.deepEqual(data.items.map(n=>[n.report,n.depth]),[['one',0],['two',1],['two-projects',0]]);
  assert.doesNotMatch(JSON.stringify(data),/原文|核对决定|纠正|memory|链接/);
  await save(project(4,{visibility:'private'}));
  assert.deepEqual((await archived()).items.map(n=>n.report),['one','two']);
  await save(project(2,{visibility:'private'}));
  assert.deepEqual((await archived()).items.map(n=>n.report),['one']);
  await read('&reports=maybe',400);
});

test('reference checks expose every relevant version upstream, separate counterexamples, and retain the original edition',async t=>{
  const {first,second,record,select,update,request,cite,save}=await chain(t);
  const another=await record(1,'decision','原入口决定二');
  await cite(1,2,another,2);
  const prior=await record(1,'hypothesis','原入口预计提升');
  const refuted=await update(1,prior,'verify',{state:'refuted',result:'首期假设未获支持'});
  const other=await record(1,'decision','跨期调整');
  const old=await record(2,'decision','绑定二版',{doc:{id:doc.id,version:2}});
  await cite(1,2,other,2);await cite(2,3,old);
  await update(1,first,'correct',{kind:'decision',text:'上期修正'});
  await update(1,another,'withdraw');
  await update(1,other,'correct',{kind:'decision',text:'修复依据'});
  const q='view=reference-checks';
  const read=()=>request(3,q);
  const before=select('SELECT total_changes() n')[0].n;
  const list=await read();
  assert.deepEqual(list.items.map(i=>i.status),['withdrawn','changed','changed','current','current','current']);
  assert.equal(list.changes,3);assert.equal(list.total,6);
  assert.equal(list.counterexamples,1);assert.equal(list.citations,5);
  assert.deepEqual(list.items.filter(i=>i.relation==='direct').map(i=>i.source.thread).sort(),[second.id,old.id].sort());
  assert.equal(list.items.find(i=>i.source.thread===refuted.id).relation,'context');
  assert.equal(list.items[0].action,'stop_reuse');
  assert.equal(list.items[0].document.edition,1);
  assert.equal(list.items[0].document.currentVersion,1);
  assert.equal(list.items[0].document.state,'current');
  assert.equal(list.items[0].source.version,1);
  assert.equal(list.items[0].source.currentVersion,2);
  assert.equal(list.items[0].depth,2);
  assert.doesNotMatch(JSON.stringify(list),/原入口|上期修正|未获支持|修复依据|按素材核对线索|原始记录|nonce|private_to/);
  assert.equal(select('SELECT total_changes() n')[0].n,before);
  // A different current PRD never inherits an old edition's citations.
  const next={...doc,version:2,previous:{...doc},body:'新一版方案'};
  delete next.previous.id;
  await save(project(3,{projectDocs:[next],placements:['新入口']}));
  const revised=await read();
  assert.notEqual(revised.revision,list.revision);
  assert.equal(revised.items[0].document.currentVersion,2);
  assert.equal(revised.items[0].document.state,'changed');
  assert.equal(revised.items[0].document.edition,1);
  assert.equal(revised.items[0].source.thread,another.id);
  assert.equal(revised.counterexamples,1);
  await request(3,q+'&revision='+list.revision,null,409);
  await request(3,q+'&page=2',null,400);
  await request(3,q+'&doc='+doc.id,null,400);
  await request(3,q,{demandVersion:revised.version},405);
  await save(project(3,{projectDocs:[{...next,archived:true}]}));
  const archived=await read();
  assert.equal(archived.items[0].document.currentVersion,2);
  assert.equal(archived.items[0].document.state,'archived');
  assert.equal(archived.items[0].document.edition,1);
  await save(project(3,{projectDocs:[{...next,archived:false}]}));
  assert.equal((await read()).items[0].document.state,'changed');
  await save(project(2,{visibility:'private'}));
  const hidden=await read();
  assert.deepEqual(hidden.items,[]);assert.equal(hidden.reason,'no_visible_citations');
  assert.equal(hidden.truncated,false);
});
