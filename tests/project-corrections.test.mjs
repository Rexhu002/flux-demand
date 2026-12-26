import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day,reviewRoster} from './review-fixture.mjs';
import {project,doc} from './history-fixture.mjs';
import {agentApi,agentSources} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/project-memory?id=1&view=corrections',inbox='/api/project-memory?view=corrections&inbox=1';
const endpoint='/api/agent/v1/connectors',person={issuer:'company-sso',subject:'colleague'};
async function linked(t,beforeClose){
  const source={id:'provider',company:'default',label:'模拟授权来源',demandIds:['1'],token:crypto.randomUUID(),
    actions:['project.context.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([source]),FLOWDESK_HISTORY_POLICY:'{"default":{"corrections":true}}'}});
  const row=experiment({did:false});row.sidDaily=[];
  await h.save(row);await h.save(project(2));
  await json(h.call(endpoint,{connector:source.id,enabled:true,generation:''}));
  const client=projectClient({...source,url:'https://workspace.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const context=await client.context('1'),e=context.experiment;
  const values=(a,b)=>Object.fromEntries(e.arms.map((g,i)=>[g.id,i?b:a]));
  const receipt=await client.analysis(context,{schemaVersion:1,analysisId:'initial',demandId:'1',segment:e.segment,
    generatedAt:new Date(Date.now()-60000).toISOString(),configVersion:e.configVersion,skill:{id:'mock',version:'1.0'},
    question:{id:'lead-quality',label:'获客质量'},scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'pooled_weighted'},
    provenance:{provider:'fixture',jobRef:'batch-1',coverage:'complete',dataThrough:day(7)},
    facts:[{key:'valid-cpa',label:'有效 CPA',unit:'元',values:values(100000/692,102000/775)},
      {key:'cpa',label:'普通 CPA',unit:'元',values:values(100000/954,102000/926)}],
    qualityChecks:[{key:'dedup',label:'去重核查',value:0,unit:'条',status:'ok'}],
    inferences:[],limitations:[],recommendations:[]});
  const note=(await h.command({op:'capture',analysisReceipt:receipt.id,parts:[{kind:'decision',text:'仅在原入口保留方案'}]})).items[0];
  const v=async id=>(await json(h.call('/api/project-memory?id='+id+'&view=versions'))).version;
  const parentVersion=await v(1),child=await v(2);
  const {edge}=await json(h.call('/api/project-memory?id=2&view=lineage',{op:'link',parent:'1',parentVersion,demandVersion:child}));
  const citation='/api/project-memory?id=2&view=citations';
  await json(h.call(citation,{op:'cite',edge,parentVersion,demandVersion:child,doc:doc.id,edition:1,thread:note.id,version:1}));
  assert.equal((await json(h.call(path))).total,0);
  if(beforeClose)await beforeClose(h,row,note);
  await h.save({...row,state:'已结束'});
  await assert.rejects(client.context('1'),{status:404});
  const demandVersion=await v(1);
  const cmd={thread:note.id,version:1,demandVersion,receipt:receipt.id,base:0};
  const revise={...cmd,op:'revise',key:'valid-cpa',sourceVersion:'correction-v2',values:values(100000/692,102000/659)};
  const detail=path+'&thread='+note.id+'&version=1';
  const submit=(body,status,actor)=>json(h.call(path,body,actor),status);
  const read=(url=detail,status,actor)=>json(h.call(url,null,actor),status);
  const claimed=async()=>(await read(citation)).items[0];
  return {h,row,client,source,revise,cmd,detail,submit,read,claimed,note,values,receipt};
}
test('manual corrections to a cited, closed experiment keep old evidence, change no business data and recheck every acknowledgement',async t=>{
  const {h,row,read,submit,revise,cmd,values,claimed,note,receipt}=await linked(t);
  await h.save(project(3));
  const parentVersion=(await read('/api/project-memory?id=2&view=versions')).version;
  const demandVersion=(await read('/api/project-memory?id=3&view=versions')).version;
  const {item:later}=await json(h.call('/api/project-memory?id=2',{op:'add',eventId:crypto.randomUUID(),
    demandVersion:parentVersion,kind:'decision',text:'不同入口独立复验',doc:{id:'plan',version:1}}));
  const {edge}=await json(h.call('/api/project-memory?id=3&view=lineage',{op:'link',parent:'2',parentVersion,demandVersion}));
  await json(h.call('/api/project-memory?id=3&view=citations',{op:'cite',edge,parentVersion,demandVersion,
    doc:'plan',edition:1,thread:later.id,version:1}));
  const warning=async()=>(await read('/api/project-memory?id=3&view=citations')).items[0].upstream;
  const check=async()=>(await read('/api/project-memory?id=3&view=reference-checks')).items.find(i=>i.source.thread===note.id);
  assert.equal(await warning(),undefined);
  assert.equal((await check()).status,'current');
  const before=await read('/api/workspace');
  assert.equal((await read()).item.revision,0);
  assert.equal((await read(inbox)).total,0);
  const handover=async()=>(await read('/api/project-memory?id=2&view=handover')).items;
  assert.equal((await handover())[0].text,note.text);
  assert.equal((await handover())[0].scope.basis,'receipt');
  assert.deepEqual((await handover())[0].scope.placements,row.placements);
  assert.equal((await handover())[0].scope.coverage,'complete');
  const [one,two]=await Promise.all([submit(revise),submit(revise)]);
  assert.deepEqual([one.replayed,two.replayed].sort(),[false,true]);
  assert.equal((await read(inbox)).total,1);
  assert.equal((await claimed()).state,'pending');
  assert.equal((await handover())[0].category,'review');
  assert.equal((await warning()).status,'pending');
  assert.equal((await check()).action,'await_author');
  assert.equal((await warning()).thread,note.id);
  const graph=await read('/api/project-memory?id=1&view=impact&thread='+note.id+'&version=1');
  assert.equal(graph.source.status,'pending');
  assert.equal(graph.counts.documents,2);
  assert.equal(graph.counts.records,1);
  assert.equal(Object.hasOwn((await handover())[0],'text'),false);
  const result=await read();
  const change=f=>Number(((f.values['arm-2']/f.values['arm-1']-1)*100).toFixed(2));
  assert.equal(change(result.basis.facts[0]),-8.92);
  assert.equal(change(result.current[0]),7.11);
  assert.equal(change(result.current[1]),5.08);
  assert.equal((await read('/api/project-memory?id=1')).items[0].text,note.text);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,1);
  assert.equal(h.sql('SELECT count(*) n FROM project_analysis WHERE superseded=1 AND receipt=?',receipt.id)[0].n,1);
  assert.deepEqual(await read('/api/workspace'),before);
  const review={...cmd,base:1,op:'maintain'};
  const revised={...revise,base:1,key:'cpa',values:values(105,111),sourceVersion:'correction-v3'};
  await submit(revised);
  await submit(review,409);
  assert.equal((await submit(revise)).replayed,true);
  assert.equal((await read()).item.revision,2);
  assert.equal(change((await read()).current[0]),7.11);
  assert.equal((await read(inbox)).total,1);
  await submit({...review,base:2,reason:'继续仅限原入口'});
  assert.equal((await read(inbox)).total,0);
  assert.equal((await claimed()).state,'reviewed');
  assert.equal((await handover())[0].evidence,'reviewed');
  assert.equal((await warning()).status,'reviewed');
  assert.equal((await check()).action,'read_correction');
  await submit({...review,base:2},409);
  await submit({...revise,base:2,sourceVersion:'correction-v4',values:values(143,152)});
  await submit({...review,base:3,op:'withdraw'});
  assert.equal((await claimed()).state,'withdrawn');
  assert.deepEqual(await handover(),[]);
  assert.equal((await warning()).status,'withdrawn');
  assert.equal((await check()).action,'stop_reuse');
  assert.equal((await read(inbox)).total,0);
  const after=await read();
  assert.equal(after.history.length,3);
  assert.equal(after.history[0].outcome,'withdraw');
  assert.equal(after.history[1].reason,'继续仅限原入口');
  assert.equal((await read('/api/project-memory?id=1&history='+note.id)).items[0].state,'withdrawn');
  assert.deepEqual(await read('/api/workspace'),before);
  assert.equal(h.sql("SELECT count(*) n FROM experiment_runs")[0].n,0);
  assert.equal(h.sql("SELECT count(*) n FROM agent_suggestions")[0].n,0);
  await h.save({...row,visibility:'private'});
  await read(path,404);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
  assert.equal(h.sql('SELECT count(*) n FROM correction_decisions')[0].n,0);
});
test('only the author can decide, snoozing is personal and later supersession appends a new human decision',async t=>{
  const {h,read,submit,revise,cmd,claimed,note}=await linked(t);
  reviewRoster(h,[person]);
  await submit(revise,200,person);
  const review={...cmd,base:1,op:'maintain'};
  assert.equal((await read(inbox,200,person)).total,0);
  await submit(review,403,person);
  await submit({...review,op:'ignore',mutedUntil:null},403,person);
  const muted=await submit({...review,op:'snooze',mutedUntil:null});
  assert.equal((await read(inbox)).total,0);
  h.restart();
  assert.equal((await read(inbox)).total,0);
  await submit({...review,op:'ignore',mutedUntil:null},409);
  await submit({...review,op:'restore',mutedUntil:muted.mutedUntil});
  assert.equal((await read(inbox)).total,1);
  assert.equal((await read()).item.outcome,null);
  assert.equal((await claimed()).state,'pending');
  await submit({...review,op:'supersede',text:'停止推广，重新核查留资质量'});
  assert.equal((await claimed()).state,'changed');
  const history=(await read('/api/project-memory?id=1&history='+note.id)).items;
  assert.equal(history[0].text,'停止推广，重新核查留资质量');
  assert.equal(history[1].text,note.text);
  assert.equal(history[0].analysisReceipt,undefined);
});
test('the opt-in human correction channel cannot cross grants, manufacture a metric, or bring back a detached source',async t=>{
  const {h,source,read,detail,submit,revise,values}=await linked(t);
  await submit({...revise,key:'unreported'},400);
  await submit({...revise,sourceVersion:'',values:values(12,10)},400);
  await submit({...revise,values:{unknown:3}},400);
  await submit({...revise,base:1},409);
  await submit({...revise,receipt:'arbitrary'},409);
  h.env.FLOWDESK_HISTORY_POLICY='{}';
  assert.equal((await read(path)).enabled,false);await submit(revise,403);
  h.env.FLOWDESK_HISTORY_POLICY='{"default":{"corrections":true}}';
  await submit(revise);
  await json(h.call(path,null,person),403);
  const grant=(await read(endpoint)).connectors.find(a=>a.id===source.id);
  await json(h.call(endpoint,{connector:source.id,generation:grant.generation,enabled:false}));
  await read(detail,404);assert.equal((await read(inbox)).total,0);
  const handover=await read('/api/project-memory?id=2&view=handover');
  assert.equal(handover.items[0].evidence,'unavailable');
  assert.doesNotMatch(JSON.stringify(handover),/仅在原入口|有效 CPA|模拟授权来源/);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
  const revoked=(await read(endpoint)).connectors.find(a=>a.id===source.id);
  await json(h.call(endpoint,{connector:source.id,generation:revoked.generation,enabled:true}));
  await read(detail,404);
});

test('weekly lookup is exact, bounded and never shares the original correction or an inaccessible project',async t=>{
  const {read,submit,revise,cmd,source,note,h,row}=await linked(t);
  const pointer={id:'1',thread:note.id,version:1};
  const links=entries=>'/api/project-memory?view=corrections&links='+encodeURIComponent(JSON.stringify(entries));
  const list=[pointer,pointer,{...pointer,version:2},{...pointer,id:'2'}];
  assert.deepEqual((await read(links(list))).items,[]);
  for(const bad of [[],[{}],{id:1},[null],Array(51).fill(pointer),[{...pointer,company:'another'}]])await read(links(bad),400);
  await read(links(list)+'&inbox=1',400);
  await read(links(list)+'&id=1',400);
  await submit(revise);
  assert.deepEqual(await read(inbox+'&count=1'),{version:null,archived:false,enabled:true,total:1});
  assert.deepEqual((await read(inbox+'&count=projects')).projects,[{demandId:'1',count:1}]);
  assert.deepEqual((await read(links(list))).items,[{...pointer,state:'pending'}]);
  assert.deepEqual((await read(path+'&page=2')).items,[]);
  await submit({...cmd,base:1,op:'maintain'});
  assert.deepEqual((await read(links(list))).items,[{...pointer,state:'reviewed'}]);
  await submit({...revise,base:1,sourceVersion:'batch3',values:{'arm-1':20,'arm-2':22}});
  await submit({...cmd,base:2,op:'withdraw'});
  assert.deepEqual((await read(links(list))).items,[{...pointer,state:'withdrawn'}]);
  h.env.FLOWDESK_AGENT_CONNECTORS='[]';
  assert.deepEqual((await read(links(list))).items,[]);
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([source]);
  await h.save({...row,visibility:'private',state:'已结束'});
  assert.deepEqual((await read(links(list))).items,[]);
});
test('a corrected decision is qualified in its project, exact document versions and predecessor recall, never promoted into model context',async t=>{
  const {h,read,submit,revise,cmd,note}=await linked(t);
  const entry='/api/project-memory?id=1';
  const versions=entry+'&view=versions&threads='+note.id;
  const context=entry+'&view=attachments&threads='+note.id;
  const prior='/api/project-memory?id=2&view=lessons&ids=1';
  const original=await read(entry);
  const check=async expected=>{
    const {heads,items}=await read(entry);
    const flags=[heads[0],items[0],(await read(versions)).items[0],(await read(prior)).projects[0].items[0]];
    for(const n of flags)assert.equal(n.evidencePending,expected||undefined);
    assert.equal((await read(context)).items.length,expected?0:1);
  };
  await check(false);
  await submit(revise);
  await check(true);
  assert.equal((await read(entry+'&history='+note.id)).items[0].evidencePending,true);
  assert.equal(JSON.parse(h.sql('SELECT payload FROM project_memory WHERE thread=?',note.id)[0].payload).evidencePending,undefined);
  await submit({...cmd,base:1,op:'ignore',mutedUntil:null});
  await check(true);
  await submit({...cmd,base:1,op:'maintain'});
  await check(false);
  assert.deepEqual((await read(entry)).items,original.items);
});

test('switching off corrections never promotes an unsettled decision into model input, even after the issuing grant is gone',async t=>{
  const {h,note,cmd,read,submit,revise}=await linked(t);
  const {projectTurnCurrent}=await import('../server/project-memory.mjs');
  const {projectHistoryPolicy}=await import('../server/project-history.mjs');
  const request=new Request('https://workspace.example/api/assistant');
  const turn={id:'1',version:cmd.demandVersion,notes:[{id:note.id,version:1}]};
  const valid=()=>projectTurnCurrent(request,h.db,'default',
    {...h.actor,managementRole:'superadmin',historyPolicy:projectHistoryPolicy(h.env,'default')},
    turn,()=>agentSources(h.db,h.env,'default'));
  const check=async unavailable=>{
    const list=await read('/api/project-memory?id=1');
    assert.equal(list.items[0].text,note.text);
    assert.equal(list.items[0].evidencePending,true);
    assert.equal(!!list.items[0].evidenceUnavailable,unavailable);
    assert.equal(await valid(),false);
    assert.deepEqual((await read('/api/project-memory?id=1&view=attachments&threads='+note.id)).items,[]);
    assert.doesNotMatch(JSON.stringify(list),/correction-v2|有效 CPA|dedup|arm-1/);
  };
  const registry=h.env.FLOWDESK_AGENT_CONNECTORS;
  assert.equal(await valid(),true);
  for(const config of ['[]','[invalid',JSON.stringify(JSON.parse(registry).map(app=>({...app,token:crypto.randomUUID()})))]){
    h.env.FLOWDESK_AGENT_CONNECTORS=config;
    assert.equal(await valid(),false);
    assert.deepEqual((await read('/api/project-memory?id=1&view=attachments&threads='+note.id)).items,[]);
  }
  h.env.FLOWDESK_AGENT_CONNECTORS=registry;
  assert.equal(await valid(),true);
  await submit(revise);
  await check(false);
  const policy=h.env.FLOWDESK_HISTORY_POLICY;
  h.env.FLOWDESK_HISTORY_POLICY='{}';
  h.restart();
  assert.equal((await read(path)).enabled,false);
  await check(false);
  h.env.FLOWDESK_HISTORY_POLICY=policy;
  const toggle=async enabled=>{
    const {connectors:[{generation}]}=await read(endpoint);
    await json(h.call(endpoint,{connector:'provider',generation,enabled}));
    await read(undefined,404);
    assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
    await check(true);
  };
  await toggle(false);await toggle(true);
  const {item}=await h.command({op:'supersede',baseVersion:1,id:note.id,text:'重新核对后暂停原方案'});
  assert.equal(item.analysisReceipt,undefined);
  assert.equal((await read('/api/project-memory?id=1')).items[0].evidencePending,undefined);
});

test('a wording-only edit cannot silently resolve a correction submitted before or during the save',async t=>{
  const {h,note,cmd,read,submit,revise}=await linked(t);
  const patch={op:'correct',eventId:crypto.randomUUID(),demandVersion:cmd.demandVersion,kind:'decision',baseVersion:1,id:note.id,text:'维持原入口'};
  const batch=h.db.batch;
  let raced=false;
  h.db.batch=async rows=>{
    if(rows.some(s=>s.sql.includes('INSERT INTO project_memory'))){
      h.db.batch=batch;raced=true;await submit(revise);
    }
    return batch(rows);
  };
  for(let i=0;i<2;i++){
    const {error}=await json(h.call('/api/project-memory?id=1',patch),409);
    assert.match(error,/依据|订正/);
    assert.equal((await read(inbox)).total,1);
    assert.equal((await read()).item.outcome,null);
  }
  assert.equal(raced,true);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,1);
  assert.equal(h.sql('SELECT count(*) n FROM audit_events WHERE request_id=?',patch.eventId)[0].n,0);
  await submit({...cmd,op:'maintain',base:1});
  assert.equal((await json(h.call('/api/project-memory?id=1',patch))).item.version,2);
});

test('an upstream human note stays readable when the analysis provider disappears but cannot be cited as verified',async t=>{
  const {h,source,read,submit,revise,cmd,note,claimed}=await linked(t);
  const up='/api/project-memory?id=2&view=lineage';
  const parent=async()=>(await read(up)).items[0];
  const create=async status=>{
    const {edge,version:parentVersion}=await parent();
    const demandVersion=(await read('/api/project-memory?id=2')).version;
    return json(h.call('/api/project-memory?id=2&view=citations',
      {op:'cite',edge,parentVersion,demandVersion,doc:doc.id,edition:1,thread:note.id,version:1}),status);
  };
  assert.equal((await parent()).notes[0].eligible,true);
  await submit(revise);
  assert.equal((await claimed()).state,'pending');
  for(const registry of ['[]','[{',JSON.stringify([{...source,token:crypto.randomUUID()}])]){
    h.env.FLOWDESK_AGENT_CONNECTORS=registry;
    const [{text,eligible,pending}]=(await parent()).notes;
    assert.equal(text,note.text);
    assert.equal(eligible,false);
    assert.equal(pending,true);
    assert.equal((await claimed()).state,'unavailable');
    const journal=await read('/api/project-memory?id=1');
    const recall=await read('/api/project-memory?id=2&view=lessons&ids=1');
    const edition=await read('/api/project-memory?id=1&history='+note.id+'&revision=1');
    for(const entry of [journal.heads[0],journal.items[0],recall.projects[0].items[0],edition.items[0]]){
      assert.equal(entry.text,note.text);
      assert.equal(entry.evidencePending,true);
      assert.equal(entry.evidenceUnavailable,true);
    }
    await create(409);
  }
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([source]);
  await submit({...cmd,base:1,op:'maintain'});
  assert.equal((await claimed()).state,'reviewed');
  assert.equal((await create(200)).replayed,true);
  h.env.FLOWDESK_AGENT_CONNECTORS='[]';
  assert.equal((await claimed()).state,'unavailable');
  await create(409);
});

test('maintained values follow wording edits without copying revisions or moving older citations forward',async t=>{
  const {h,read,submit,revise,cmd,claimed,note,values}=await linked(t);
  const edition=v=>read(path+'&thread='+note.id+'&version='+v);
  const edit=baseVersion=>h.command({op:'correct',id:note.id,kind:'decision',baseVersion,text:note.text+'。'.repeat(baseVersion)});
  const pointers=()=>read('/api/project-memory?view=corrections&links='+encodeURIComponent(JSON.stringify(
    [1,2,3].map(version=>({id:'1',thread:note.id,version})))));
  const counts=()=>h.sql('SELECT (SELECT count(*) FROM project_corrections) edits,(SELECT count(*) FROM correction_decisions) reviews')[0];
  const states=async()=>Object.fromEntries((await pointers()).items.map(x=>[x.version,x.state]));
  await submit(revise);
  await submit({...cmd,op:'maintain',base:1,reason:'只保留原入口'});
  const original=await edition(1);
  await edit(1);
  h.restart();
  const current=await edition(2);
  assert.deepEqual(current.current,original.current);
  assert.deepEqual(current.history,original.history);
  assert.deepEqual([current.item.version,current.item.revision,current.item.outcome,current.item.active],[2,1,'maintain',true]);
  assert.deepEqual({...counts()},{edits:1,reviews:1});
  assert.equal((await claimed()).state,'changed');
  assert.deepEqual(await states(),{1:'changed',2:'reviewed'});
  assert.equal((await read(inbox)).total,0);
  await submit(revise,409); // an obsolete form cannot claim the new version
  await submit({...revise,version:2},409);
  await submit({...revise,version:2,base:1,values:values(10,20)},409); // duplicate source batch on a new edition
  const [{edge,version:parentVersion}]=(await read('/api/project-memory?id=2&view=lineage')).items;
  const cite='/api/project-memory?id=2&view=citations';
  const demandVersion=(await read('/api/project-memory?id=2')).version;
  await json(h.call(cite,{op:'cite',edge,parentVersion,demandVersion,doc:doc.id,edition:1,thread:note.id,version:2}));
  const stateOfNewRef=async()=>(await read(cite)).items.find(x=>x.version===2).state;
  assert.equal(await stateOfNewRef(),'reviewed');
  const another={...revise,version:2,base:1,sourceVersion:'correction-v3',key:'cpa',values:values(42,53)};
  const writes=await Promise.all([submit(another),submit(another)]);
  assert.deepEqual(writes.map(x=>x.replayed).sort(),[false,true]);
  const pending=await edition(2);
  assert.deepEqual(pending.current[0],current.current[0]);
  assert.deepEqual(pending.current[1].values,another.values);
  assert.deepEqual(pending.history.map(r=>r.revision),[2,1]);
  assert.deepEqual((await read(inbox)).items.map(r=>[r.version,r.revision]),[[2,2]]);
  assert.deepEqual(await states(),{1:'changed',2:'pending'});
  assert.equal(await stateOfNewRef(),'pending');
  await submit({...cmd,op:'maintain',base:2},409);
  await submit({...cmd,op:'ignore',base:2,mutedUntil:null},409);
  assert.deepEqual((await edition(1)).current,original.current);
  assert.deepEqual((await edition(1)).history,original.history);
  await submit({...cmd,op:'maintain',version:2,base:2});
  await edit(2);
  assert.deepEqual((await edition(3)).current,pending.current);
  assert.deepEqual(await states(),{1:'changed',2:'changed',3:'reviewed'});
  await submit({...revise,version:3,base:2,sourceVersion:'correction-v4',values:values(108,120)});
  await submit({...cmd,op:'withdraw',version:3,base:3});
  assert.deepEqual(await states(),{1:'withdrawn',2:'withdrawn',3:'withdrawn'});
  assert.equal((await read(inbox)).total,0);
  assert.deepEqual({...counts()},{edits:3,reviews:3});
  for(const version of [1,2,3])assert.equal((await edition(version)).history.length,version);
});

test('successive typo fixes preserve paged corrections up to each edition and do not revive older review tasks',async t=>{
  const {h,read,submit,revise,cmd,note,values}=await linked(t);
  const edition=(v,page=1)=>read(path+'&thread='+note.id+'&version='+v+'&page='+page);
  for(let i=0;i<16;i++)await submit({...revise,base:i,sourceVersion:'source-'+i,values:values(40,50+i)});
  await submit({...cmd,op:'maintain',base:16});
  for(const baseVersion of [1,2]){
    await h.command({op:'correct',id:note.id,baseVersion,kind:'decision',text:note.text+'。'.repeat(baseVersion)});
  }
  const latest=await edition(3);
  assert.equal(latest.next,null);
  assert.deepEqual(latest.current[0].values,values(40,65));
  assert.deepEqual(latest.history.map(h=>h.revision),Array.from({length:16},(_,i)=>16-i));
  assert.equal((await read(inbox)).total,0);
  await submit({...revise,base:16,version:3,sourceVersion:'source-16',values:values(40,76)});
  const now=await edition(3),older=await edition(2);
  assert.equal(now.next,2);
  assert.deepEqual(now.history[0].change.previous,values(40,65));
  assert.deepEqual((await edition(3,2)).history.map(h=>h.revision),[1]);
  assert.deepEqual(older.history,latest.history);
  assert.equal(older.item.active,false);
  assert.equal((await edition(2,2)).history.length,0);
  assert.equal((await read(inbox)).total,1);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,17);
});

test('impact separates exact current and historical week revisions, even after project close and correction',async t=>{
  const week='2026-12-07';
  const {h,row,read,submit,revise,note}=await linked(t,async(host,project,n)=>{
    const link={id:n.id,version:1,kind:'decision'};
    const prior={judgment:'原周报',nextStep:'',pinned:true,hidden:false,analysisLinks:[link],updatedAt:'2026-12-08T12:00:00Z'};
    const recent={...prior,judgment:'复验中',previous:[prior],updatedAt:'2026-12-09T10:00:00Z'};
    await host.save({...project,weeklyNotes:{[week]:prior}});
    project.weeklyNotes={[week]:recent};
    await host.save(project);
  });
  const recent=row.weeklyNotes[week],prior=recent.previous[0];
  const save=weeklyNotes=>h.save({...row,state:'已结束',weeklyNotes});
  await submit(revise);
  const impact=()=>read('/api/project-memory?id=1&view=impact&thread='+note.id+'&version=1');
  const result=await impact();
  assert.equal(result.counts.weeks,2);
  const weeks=result.items.filter(n=>n.type==='week');
  assert.deepEqual(weeks.map(n=>[n.week,n.previous,n.slot,n.at]),
    [[week,false,-1,recent.updatedAt],[week,true,0,prior.updatedAt]]);
  assert.doesNotMatch(JSON.stringify(result),/原周报|复验中/);
  await save({[week]:{...recent,analysisLinks:[]}});
  assert.equal((await impact()).counts.weeks,1);
});
