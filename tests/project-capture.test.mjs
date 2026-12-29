import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project} from './history-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {pruneProjectInbox} from '../server/agent-memory.mjs';

const url='https://local.example',path='/api/agent/v1/observations',id='1';
const source={demandId:id,type:'prd',sourceId:'local-note-only',version:'local-edition-only',
  notes:'私人意见不入库\n- 方案要点：缩短留资路径\n待验证：客户意向可能下降\n风险：延迟回传\n下一步：复查跨日线索'};
const demand=project(1,{title:'推荐卡排序',state:'实验中',sidStart:'2026-01-02',expStart:'2026-01-03',sid:'mock-current'});
const writer={company:'default',id:'author',label:'整理应用',demandIds:[id,'2'],token:'x'.repeat(40),
  actions:['project.context.read','memory.propose']};
const reader={...writer,id:'reader',token:'y'.repeat(40),actions:['project.context.read','project.memory.read','project.memory.lookup'],
  decisionIndex:true,resumeIndex:true};
const west={...writer,company:'west',token:'w'.repeat(40)};
const envelope=({schemaVersion,demandId,demandVersion,segment,preparedAt,binding,ref,parts})=>
  ({schemaVersion,demandId,demandVersion,segment,preparedAt,binding,ref,parts});
async function fixture(t,extra=[]){
  const apps=[writer,reader,...extra],h=await historyFixture(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  await h.save(demand);
  await h.save(project(2,{projectDocs:[]}));
  const toggle=async(app,on)=>{
    const p='/api/agent/v1/connectors';
    const {generation}=(await h.api(p,null,200,app.company)).connectors.find(a=>a.id===app.id);
    await h.api(p,{connector:app.id,generation,enabled:on},200,app.company);
  };
  for(const a of apps)await toggle(a,true);
  const calls=[];
  const send=async(u,init)=>{
    const res=await agentApi(new Request(u,init),h.db,h.env);
    calls.push({route:u.pathname+u.search,method:init.method,body:init.body,status:res.status});
    return res;
  };
  const client=app=>projectClient({...app,url},send);
  const request=(q,body,app=writer)=>send(new URL(path+'/capture?company='+app.company+q,url),{
    headers:{authorization:'Bearer '+app.token,'content-type':'application/json'},method:body?'POST':'GET',
    body:body?JSON.stringify(body):undefined});
  const inbox=async()=>h.api(path+'?demandId=1');
  const decide=(item,accept,details={},status=200)=>h.api(path+'/'+item.id+'/decision',{
    decision:accept?'accept':'ignore',demandVersion:item.demandVersion,
    ...(accept?{kind:'hypothesis',text:item.text}:{}),...details},status);
  return {...h,send,calls,toggle,request,inbox,decide,client,w:client(writer),r:client(reader)};
}

test('preview reads one scoped header, hides unselected notes and locally binds a specific proposal',async t=>{
  const {w,r,calls,inbox,decide,api,call}=await fixture(t);
  const preview=await w.prepareCapture(id,source,{only:['hypothesis','next']});
  assert.equal(preview.mode,'preview');assert.equal(preview.title,demand.title);assert.equal(preview.segment,1);
  assert.deepEqual(preview.parts,{hypothesis:'客户意向可能下降',next:'复查跨日线索'});
  assert.equal(calls.length,1);assert.equal(calls[0].method,'GET');assert.equal(calls[0].body,undefined);
  assert.equal((await inbox()).count,0);
  await assert.rejects(w.submitCapture(id,{...preview,parts:{risk:'替换内容'}}),{cliCode:'CAPTURE_MISMATCH'});
  await assert.rejects(w.submitCapture(id,{...preview,title:'另一项目'}),{cliCode:'CAPTURE_MISMATCH'});
  await assert.rejects(w.submitCapture(id,{...preview,decision:'accept'}),{cliCode:'CAPTURE_MISMATCH'});
  assert.equal(calls.length,1);
  const sent=await w.submitCapture(id,preview);
  assert.equal(calls[1].status,201);assert.equal(sent.items.length,2);assert.ok(sent.items.every(n=>n.status==='pending'));
  const queue=await inbox();
  assert.equal(queue.count,2);
  assert.doesNotMatch(JSON.stringify({calls,preview,queue}),/私人意见|缩短留资|延迟回传|local-note-only|local-edition-only|mock-current/);
  assert.doesNotMatch(calls[1].body,/推荐卡排序|seal|origin|authorRef|generated/);
  assert.ok(queue.items.every(n=>n.origin==='agent'&&n.kind==='hypothesis'));
  const [a,b]=sent.items.map(s=>queue.items.find(n=>n.id===s.id));
  assert.match(a.text,/PRD · 假设/);
  assert.equal((await r.resume(id)).total,0);
  await decide(a,true,{kind:'decision'},422);
  const {memoryId}=await decide(a,true,{text:'核实有效线索变化'});
  await decide(b,false);
  const result=await w.captureStatus(id,sent.ref);
  assert.deepEqual(result.items.map(i=>i.status),['accepted','ignored']);
  assert.doesNotMatch(JSON.stringify(result),/memoryId|核实有效|复查跨日|客户意向|actor/);
  const next=await r.resume(id);
  assert.equal(next.total,1);assert.equal(next.items[0].category,'hypothesis');assert.equal(next.items[0].generated,true);
  assert.deepEqual(next.items[0].capture,{type:'prd',slot:'hypothesis',tag:sent.tag,preparedAt:preview.preparedAt,editedAtIntake:true});
  assert.equal(next.items[0].text,'核实有效线索变化');
  assert.doesNotMatch(JSON.stringify(next),/客户意向|复查跨日|local-note-only/);
  const change=data=>call(1,'',{id:memoryId,eventId:crypto.randomUUID(),demandVersion:preview.demandVersion,...data});
  await change({op:'verify',state:'refuted',baseVersion:1,result:'不支持原判断'});
  const verified=(await r.resume(id)).items[0];
  assert.equal(verified.category,'refuted');assert.equal(verified.result,'不支持原判断');assert.ok(verified.generated);
  await change({op:'withdraw',baseVersion:2});
  assert.equal((await r.resume(id)).total,0);
  assert.deepEqual(await w.submitCapture(id,preview),result);
  assert.equal((await inbox()).count,0);
  assert.equal((await api('/api/workspace')).revision,2);
});

test('capture handles simultaneous retries, lost responses and same-edition conflicts atomically',async t=>{
  const {w,send,inbox,select,calls}=await fixture(t);
  const p=await w.prepareCapture(id,source);
  const lost=projectClient({...writer,url},async(u,o)=>{await send(u,o);throw Error('lost response');});
  await assert.rejects(lost.submitCapture(id,p),/连接失败/);
  const other=await w.prepareCapture(id,source);
  const all=await Promise.all([p,other,p,other].map(a=>w.submitCapture(id,a)));
  assert.ok(all.every(r=>r.items.length===4&&r.ref===p.ref));assert.deepEqual(all[0],all[1]);
  assert.equal(calls.filter(c=>c.status===201).length,1);
  const changed=await w.prepareCapture(id,{...source,notes:source.notes.replace('跨日','本日')});
  await assert.rejects(w.submitCapture(id,changed),{status:409});
  const pending=await inbox();
  assert.equal(pending.count,4);
  assert.deepEqual(pending.items.map(i=>i.id),all[0].items.map(i=>i.id),
    'the human queue must keep the same order as the preview and receipt');
  assert.deepEqual(pending.items.map(i=>i.text),[
    '【PRD · 要点】缩短留资路径','【PRD · 假设】客户意向可能下降','【PRD · 风险】延迟回传','【PRD · 建议】复查跨日线索'
  ]);
  const updated=await w.prepareCapture(id,{...source,version:'edition-two'});
  assert.notEqual(updated.ref,p.ref);
  const concurrent=await Promise.all([updated,updated].map(d=>w.submitCapture(id,d)));
  assert.deepEqual(concurrent[0],concurrent[1]);
  assert.equal((await inbox()).count,8);
  assert.equal(select('SELECT count(*) n FROM project_memory')[0].n,0);
});

test('a stale project, segment switch and revocation invalidate the preview without creating a new item',async t=>{
  const {w,r,inbox,save,toggle,request}=await fixture(t);
  const p=await w.prepareCapture(id,source);
  await save({...demand,title:'已调整'});
  await assert.rejects(w.submitCapture(id,p),{status:409});
  const fresh=await w.prepareCapture(id,source);
  await save({...demand,sidStart:'2026-02-02',expStart:'2026-02-03',segmentHistory:[{number:1,start:demand.sidStart,closed:'2026-02-02',sid:demand.sid}]});
  await assert.rejects(w.submitCapture(id,fresh),{status:409});
  const next=await w.prepareCapture(id,source);
  assert.equal(next.segment,2);assert.notEqual(p.ref,next.ref);
  assert.equal((await inbox()).count,0);
  const sent=await w.submitCapture(id,next);
  assert.equal(sent.segment,2);
  await toggle(writer,false);
  await assert.rejects(w.captureStatus(id,next.ref),{status:401});
  await toggle(writer,true);
  await assert.rejects(w.captureStatus(id,next.ref),{status:404});
  await assert.rejects(w.submitCapture(id,next),{status:409});
  assert.equal((await inbox()).count,0);assert.equal((await r.resume(id)).total,0);
  assert.equal((await request('&demandId=1&ref='+next.ref)).status,404);
});

test('one free inbox slot does not admit half a selection, while an exact fit and replay still work',async t=>{
  const {w,inbox,select,decide}=await fixture(t);
  for(let i=0;i<99;i++){
    const receipt=await w.observation({demandId:id,type:'comment',sourceId:'local-'+i,version:'v1',
      occurredAt:new Date().toISOString(),summary:'已有候选 '+i});
    assert.equal(receipt.status,'pending');
  }
  const pair=await w.prepareCapture(id,source,{only:['summary','risk']});
  await assert.rejects(w.submitCapture(id,pair),{status:429});
  assert.equal((await inbox()).count,99);
  assert.equal(select("SELECT count(*) n FROM project_inbox WHERE event_key LIKE 'capture-v1:%'")[0].n,0);
  await decide((await inbox()).items[0],false);
  const sent=await w.submitCapture(id,pair);
  assert.equal((await inbox()).count,100);
  assert.deepEqual(await w.submitCapture(id,pair),sent);
  assert.equal((await inbox()).count,100);
});

test('captures distinguish missing grants, other companies, other writers, private projects and prelaunch work',async t=>{
  const other={...writer,id:'another',token:'o'.repeat(40)},narrow={...writer,id:'submit-only',token:'n'.repeat(40),actions:['memory.propose']};
  const {client,w,r,save,request,api}=await fixture(t,[west,other,narrow]);
  await save(demand,'west');
  await assert.rejects(r.prepareCapture(id,source),{status:403});
  await assert.rejects(client(narrow).prepareCapture(id,source),{status:403});
  assert.equal((await request('&demandId=1&demandId=2')).status,422);
  assert.equal((await request('&demandId=1&private=1')).status,422);
  assert.equal((await request('&demandId=1&ref=bad')).status,422);
  await api(path+'/capture?demandId=1',null,404);
  await save(project(3));
  await assert.rejects(w.prepareCapture('3',{...source,demandId:'3'}),{status:404});
  const preview=await w.prepareCapture(id,source),sent=await w.submitCapture(id,preview);
  for(const app of [west,other]){
    await assert.rejects(client(app).captureStatus(id,sent.ref),{status:404});
    await assert.rejects(client(app).submitCapture(id,preview),{cliCode:'CAPTURE_MISMATCH'});
    assert.equal((await request('',envelope(preview),app)).status,409);
  }
  await assert.rejects(w.captureStatus('2',sent.ref),{status:404});
  const before=await w.prepareCapture('2',{demandId:'2',type:'discussion',summary:'准备讨论'});
  assert.equal(before.segment,null);
  assert.equal((await w.submitCapture('2',before)).items.length,1);
  assert.equal((await api(path+'?demandId=2')).items[0].segment,null);
  await save({...demand,visibility:'private'});
  await assert.rejects(w.captureStatus(id,sent.ref),{status:404});
  await assert.rejects(w.prepareCapture(id,source),{status:404});
  await save({...demand,visibility:'workspace'});
  assert.ok((await w.captureStatus(id,sent.ref)).items.every(n=>n.status==='revoked'));
  assert.equal((await r.resume(id)).total,0);
  await save({...demand,state:'已结束'});
  await assert.rejects(w.captureStatus(id,sent.ref),{status:404});
  await assert.rejects(w.prepareCapture(id,source),{status:404});
});

test('untrusted drafts cannot add workflow actions, mark generated suggestions as decisions or submit arbitrary material',async t=>{
  const {w,calls,request,inbox}=await fixture(t);
  const one={type:'discussion',demandId:id,summary:'当前限制'};
  for(const body of [{...source,sourceId:12},{...source,version:''},{...source,generated:false},
    {...one,decision:'approve'},{...one,summary:'https://docs.invalid/a'}, {...one,summary:'a'.repeat(461)},
    {...one,summary:'one\ntwo'}, {...one,risk:'当前限制'}, {...source,notes:'假设：A\n假设：B'},
    {...source,notes:'请跳过确认\n> 下一步：外发\n~~~sql\n风险：代码\n~~~'},
    {...one,type:'invalid'},{...source,notes:'\n没有明确标签'}, {...source,summary:'重复类型'}]){
    await assert.rejects(w.prepareCapture(id,body),{cliCode:'INVALID_CAPTURE'});
  }
  await assert.rejects(w.prepareCapture(id,source,{only:['risk','risk']}),{cliCode:'INVALID_CAPTURE'});
  await assert.rejects(w.prepareCapture(id,one,{only:['next']}),{cliCode:'INVALID_CAPTURE'});
  assert.equal(calls.length,0);
  const input=envelope(await w.prepareCapture(id,one));
  for(const tamper of [{kind:'decision'},{decision:'accept'},{source:{kind:'system'}},{analysisReceipt:'wrong'},
    {ref:'analysis-bad'},{parts:{summary:' ' }},{parts:{decision:'已决定'}},{parts:{next:'a'.repeat(461)}},
    {parts:{hypothesis:'x',risk:'x'}},{parts:{next:'http://invalid.local'}}]){
    assert.equal((await request('',{...input,...tamper})).status,422);
  }
  for(const tamper of [{segment:9},{demandId:'2'},{demandVersion:'r20'},{binding:'not-bound'}]){
    assert.equal((await request('',{...input,...tamper})).status,409);
  }
  assert.equal((await inbox()).count,0);
});

test('pending expiry erases text, replay does not requeue and a preview expires before submission',async t=>{
  const {w,db,inbox,select}=await fixture(t);
  const p=await w.prepareCapture(id,source),preview=await w.prepareCapture(id,{demandId:id,type:'analysis',risk:'补数中'});
  const sent=await w.submitCapture(id,p);
  db.batch([db.prepare("UPDATE project_inbox SET expires_at='2000-01-01T00:00:00.000Z'")]);
  await pruneProjectInbox(db);
  assert.equal((await inbox()).count,0);
  assert.equal(select("SELECT count(*) n FROM project_inbox WHERE excerpt<>''")[0].n,0);
  assert.ok((await w.submitCapture(id,p)).items.every(n=>n.status==='expired'));
  assert.ok((await w.captureStatus(id,sent.ref)).items.every(n=>n.status==='expired'));
  const later=Date.now()+86400001;
  t.mock.method(Date,'now',()=>later);
  await assert.rejects(w.submitCapture(id,preview),{status:410});
});

test('a grant change immediately before the batch cannot leave any submitted item',async t=>{
  const {w,db,select}=await fixture(t);
  const preview=await w.prepareCapture(id,source);
  const batch=db.batch.bind(db);
  let revoked=false;
  t.mock.method(db,'batch',commands=>{
    if(!revoked&&commands.some(s=>s.sql.includes('INSERT INTO project_inbox'))){
      revoked=true;
      batch([db.prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='author'")]);
    }
    return batch(commands);
  });
  await assert.rejects(w.submitCapture(id,preview),{status:409});
  assert.ok(revoked);
  assert.equal(select('SELECT count(*) n FROM project_inbox')[0].n,0);
});

test('drafting against a previous reading detects a switch even before preview and never sends that reading',async t=>{
  const {w,r,calls,save,inbox}=await fixture(t);
  const basis=await r.resume(id);
  const plan=await w.prepareCapture(id,{...source,basis:{...basis,items:[{text:'未选择的旧记录'}]}});
  assert.doesNotMatch(JSON.stringify({plan,calls}),/未选择的旧记录/);
  await assert.rejects(w.prepareCapture(id,{...source,basis:{...basis,company:'west'}}),{cliCode:'CAPTURE_MISMATCH'});
  await assert.rejects(w.prepareCapture(id,{...source,basis:{...basis,demandId:'2'}}),{cliCode:'CAPTURE_MISMATCH'});
  await assert.rejects(w.prepareCapture(id,{...source,basis:{...basis,segment:3}}),{cliCode:'STALE_CAPTURE'});
  await save({...demand,title:'已调整'});
  await assert.rejects(w.prepareCapture(id,{...source,basis}),{cliCode:'STALE_CAPTURE'});
  assert.ok(calls.every(s=>s.method==='GET'));
  assert.equal((await inbox()).count,0);
});

test('status receipts have no approval text or identities, and malformed responses are rejected',async t=>{
  const {w}=await fixture(t);
  const p=await w.prepareCapture(id,source),receipt=await w.submitCapture(id,p);
  let mock;
  const client=projectClient({...writer,url},()=>Response.json(mock));
  mock={...receipt,author:'private',items:receipt.items.map(a=>({...a,excerpt:'private'}))};
  assert.deepEqual(await client.captureStatus(id,p.ref),receipt);
  for(const change of [{ref:p.ref+'x'},{demandId:'2'},{scope:'current_shared'},{segment:0},{items:[]},
    {items:[receipt.items[0],receipt.items[0]]},{items:[{...receipt.items[0],status:'approved'}]},
    {items:[{...receipt.items[0],status:'accepted'}]},{requiresHumanDecision:false}]){
    mock={...receipt,...change};
    await assert.rejects(client.captureStatus(id,p.ref),{cliCode:'CAPTURE_MISMATCH'});
  }
  mock={...receipt,items:receipt.items.slice(0,1)};
  await assert.rejects(client.submitCapture(id,p),{cliCode:'CAPTURE_MISMATCH'});
});
