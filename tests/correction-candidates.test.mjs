import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/project-memory?id=1&view=corrections';
const inbox='/api/project-memory?view=corrections&inbox=1';
const connectors='/api/agent/v1/connectors';
const at=offset=>new Date(Date.now()+offset).toISOString();
const values=(a,b)=>({'arm-1':a,'arm-2':b});
async function setup(t){
  const source=(id,grant,demandIds=['1'])=>({id,company:'default',label:'模拟 '+id,demandIds,token:crypto.randomUUID(),
    actions:['project.context.read',grant]});
  const issued=source('warehouse','analysis.submit'),app=source('quality','project.corrections.preview');
  const unrelated=source('elsewhere','project.corrections.preview',['2']);
  const env={FLOWDESK_AGENT_CONNECTORS:JSON.stringify([issued,app,unrelated]),FLOWDESK_HISTORY_POLICY:'{"default":{"corrections":true}}'};
  const h=reviewHost(t,{env});
  const row=experiment({did:false});row.sidDaily=[];
  await h.save(row);
  const toggle=async({id},enabled)=>{
    const {generation}=(await json(h.call(connectors))).connectors.find(x=>x.id===id);
    await json(h.call(connectors,{connector:id,enabled,generation}));
  };
  for(const a of [issued,app,unrelated])await toggle(a,true);
  const client=a=>projectClient({...a,url:'https://flowdesk.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const writer=client(issued),reader=client(app),stranger=client(unrelated);
  const snapshot=await writer.context('1'),exp=snapshot.experiment;
  const scope={...exp.ordinary,placements:exp.placements,armIds:exp.arms.map(a=>a.id),aggregation:'pooled_weighted'};
  const analysis={schemaVersion:1,analysisId:'example',demandId:'1',segment:1,configVersion:exp.configVersion,generatedAt:at(-60000),
    skill:{id:'mock',version:'1.0'},scope,provenance:{provider:'warehouse',jobRef:'internal',coverage:'complete',dataThrough:day(7)},
    facts:[{key:'valid-cpa',label:'有效 CPA',unit:'元',values:values(10,9)}],qualityChecks:[],inferences:[],limitations:[],recommendations:[]};
  const {id:receipt}=await writer.analysis(snapshot,analysis);
  const add=async text=>(await h.command({op:'capture',analysisReceipt:receipt,parts:[{kind:'decision',text}]})).items[0];
  const decision=await add('仅原入口保留'),other=await add('不额外放量');
  const input={schemaVersion:1,demandId:'1',segment:1,receipt,scope,provider:'warehouse',sourceVersion:'batch-2',
    coverage:'complete',generatedAt:at(-1000),dataThrough:day(7),key:'valid-cpa',unit:'元',values:values(10,11)};
  const ask=(change={},who=reader)=>who.correctionPreview('1',{...input,...change});
  await assert.rejects(ask(),{status:404});
  await h.save({...row,state:'已结束'});
  const read=()=>json(h.call(path+'&thread='+decision.id+'&version=1'));
  const detail=await read();
  const command=(candidate,op='preview')=>({op,thread:decision.id,version:1,base:0,receipt,
    demandVersion:detail.version,candidate,...(op==='revise'?{sourceVersion:input.sourceVersion,key:input.key,values:input.values}:{})});
  const submit=(body,status)=>json(h.call(path,body),status);
  return {h,toggle,app,issued,input,ask,reader,writer,stranger,read,decision,other,command,submit,row};
}
test('exact receipt discovers two linked decisions without writing, exposes no old values, manual acceptance is idempotent',async t=>{
  const {h,ask,read,decision,other,command,submit}=await setup(t);
  const rows=await ask();
  assert.deepEqual(rows.items.map(i=>i.thread),[decision.id,other.id]);
  assert.doesNotMatch(JSON.stringify(rows),/仅原入口|不额外放量|fixture-sid|internal|previous|history|proofKey|digest|token/);
  assert.deepEqual(rows,await ask());
  const c=rows.items[0].candidate;
  const verified=await submit(command(c));
  assert.equal(verified.verified,true);
  assert.equal(verified.origin.application,'quality');
  assert.deepEqual(verified.values,values(10,11));
  assert.equal((await json(h.call(inbox))).total,0);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
  const accepted=command(c,'revise');
  const results=await Promise.all([submit(accepted),submit(accepted)]);
  assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
  h.restart();
  assert.equal((await submit(accepted)).replayed,true);
  const review=await read();
  assert.equal(review.item.outcome,null);
  assert.equal(review.item.text,decision.text);
  assert.equal(review.current[0].values['arm-2'],11);
  assert.equal(review.basis.facts[0].values['arm-2'],9);
  assert.equal(review.history[0].change.candidate.application,'quality');
  assert.doesNotMatch(JSON.stringify(review.history),/proof|digest|token/);
  assert.equal((await json(h.call(inbox))).total,1);
  assert.equal(h.sql('SELECT count(*) n FROM correction_decisions')[0].n,0);
  assert.deepEqual((await ask()).items.map(i=>i.status),['batch_used','candidate']);
  assert.deepEqual((await ask({generatedAt:at(0),sourceVersion:'batch-3'})).items.map(i=>i.status),['unchanged','candidate']);
  await submit(command(c),409);
  const {candidate,sourceVersion,key,values:unused,...base}=accepted;
  await submit({...base,op:'maintain',base:1});
  assert.equal((await json(h.call(inbox))).total,0);
  assert.equal((await read()).item.outcome,'maintain');
});
test('proposal gates reject incomplete data, incompatible scopes and other grants without opening closed contexts',async t=>{
  const {ask,writer,reader,stranger,input,h}=await setup(t);
  await assert.rejects(reader.context('1'),{status:404});
  await assert.rejects(ask({},writer),{status:403});
  await assert.rejects(ask({},stranger),{status:404});
  await assert.rejects(ask({receipt:crypto.randomUUID()}),{status:404});
  await assert.rejects(ask({generatedAt:at(-25*3600000)}),{status:410});
  for(const change of [{segment:2},{provider:'different'},{key:'other'},{unit:'%'},{values:values(10,null)},
    {coverage:'partial'},{dataThrough:day(6)},{scope:{...input.scope,did:{}}},{scope:{...input.scope,aggregation:'group_sum'}},
    {scope:{...input.scope,placements:['未授权版位']}},{scope:{...input.scope,excludedDates:[day(5)]}},
    {values:{'arm-1':42}},{op:'maintain'}])await assert.rejects(ask(change),{status:422});
  const unchanged=await ask({values:values(10,9)});
  assert.deepEqual(unchanged.items.map(i=>i.status),['unchanged','unchanged']);
  assert.ok(unchanged.items.every(i=>!i.candidate));
  h.env.FLOWDESK_HISTORY_POLICY='{}';
  await assert.rejects(ask(),{status:403});
});
test('tampering, wrong target, project changes, revoked grants and stale generations block previews and writes',async t=>{
  const {ask,command,submit,h,toggle,app,issued,row}=await setup(t);
  const [a,b]=(await ask()).items,c=a.candidate;
  await submit(command(b.candidate),409);
  for(const edit of [{proof:'0'.repeat(64)},{values:values(0,20)},{company:'west'},{demandId:'2'},
    {sourceVersion:'different'},{application:'elsewhere'},{generatedAt:at(-3600000)}]){
    await submit(command({...c,...edit}),409);
    await submit(command({...c,...edit},'revise'),409);
  }
  await submit({...command(c,'revise'),values:values(1,9)},409);
  await submit({...command(c,'revise'),key:'different'},409);
  await toggle(app,false);
  await submit(command(c),409);
  await toggle(app,true);
  await submit(command(c,'revise'),409);
  const fresh=(await ask()).items[0].candidate;
  await submit(command(fresh));
  await toggle(issued,false);
  await assert.rejects(ask(),{status:404});
  await submit(command(fresh,'revise'),404);
  await h.save({...row,state:'已结束',visibility:'private'});
  await assert.rejects(ask(),{status:404});
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
});
test('a withdrawn decision or a change to the project version invalidates a signed proposal',async t=>{
  const {h,row,decision,ask,submit,command,read}=await setup(t);
  const c=(await ask()).items[0].candidate;
  await h.save({...row,state:'已结束',title:'更新后的模拟项目'});
  const demandVersion=(await read()).version;
  await submit({...command(c),demandVersion},409);
  await submit({...command(c,'revise'),demandVersion},409);
  const next=(await ask()).items[0].candidate;
  await h.command({op:'withdraw',id:decision.id,baseVersion:1});
  await submit({...command(next,'revise'),demandVersion},409);
  assert.equal((await ask()).total,1);
});
test('expiry and a signing application revoked at the final insert cannot trigger a review',async t=>{
  const {h,app,ask,toggle,submit,command,read}=await setup(t);
  const c=(await ask()).items[0].candidate;
  t.mock.timers.enable({apis:['Date'],now:Date.now()+86400000});
  await submit(command(c),410);await submit(command(c,'revise'),410);
  t.mock.timers.reset();
  await submit(command(c));
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=async statements=>{
    if(statements.some(s=>s.sql.includes('INSERT INTO project_corrections'))){
      reached=true;h.db.batch=batch;
      await toggle(app,false);
    }
    return batch(statements);
  };
  await submit(command(c,'revise'),409);
  assert.equal(reached,true);
  assert.equal((await read()).candidateImport,undefined);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,0);
});
test('real CLI packet opens an explicit Web preview and cannot save on paste or survive hiding',async t=>{
  const {h,input,app,read,decision}=await setup(t);
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    const response=await agentApi(new Request(new URL(req.url,'https://flowdesk.example'),{
      method:req.method,headers:req.headers,body}),h.db,h.env);
    res.writeHead(response.status);res.end(await response.text());
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const agent=spawn(process.execPath,['adapters/project/cli.mjs','correction-preview','1'],{
    cwd:new URL('../',import.meta.url),timeout:15000,env:{LOCAL_FLOWDESK_URL:'http://127.0.0.1:'+server.address().port,
      LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_TOKEN:app.token}});
  let packet='',error='';
  agent.stdout.on('data',b=>packet+=b);agent.stderr.on('data',b=>error+=b);
  agent.stdin.end(JSON.stringify(input));
  assert.equal((await once(agent,'close'))[0],0,error);
  assert.ok(!packet.includes(app.token));
  const previous=await read(),requests=[];
  let cycle;
  const done=()=>new Promise(resolve=>{cycle=resolve;});
  const api={current:()=>true,request:async(view,args,b)=>{
    assert.equal(view,'corrections');requests.push(b?.op||'detail');
    const data=await json(h.call(path+'&'+new URLSearchParams(args),b?{...b,demandVersion:previous.version}:null));
    setImmediate(cycle);return data;
  }};
  // Small DOM stand-in. Exercise the shipped event handlers, verify real
  // server traffic, and model a background/foreground change between steps.
  const document=new EventTarget(),window=new EventTarget(),notice={};
  let form;
  const editor={
    set innerHTML(s){
      this.html=s;
      const vcForm=s.match(/data-vc-form="(\w+)"/)[1];
      form={dataset:{vcForm},elements:vcForm==='candidate'?{packet:{value:''}}:{reason:{value:'',focus(){}}},
        querySelector(){},scrollIntoView(){}};
    },replaceChildren(){form=null;this.html='';}};
  const host={isConnected:true,firstChild:true,focus(){},scrollIntoView(){},setAttribute(){},removeAttribute(){},
    replaceChildren(){editor.replaceChildren();this.innerHTML='';},
    querySelector:s=>s==='form[data-vc-form]'?form:s==='[data-vc-editor]'?editor:s==='[data-vc-notice]'?notice:null};
  const ctx=vm.createContext({AbortController,document,window,setInterval(){},clearInterval(){},esc:String,toast(){},
    demoMode:false,companyId:'default',workspaceState:{access:{managementRole:'admin',historyCorrections:true}},
    ProjectSync:{announce(){}},ProjectSpace:{userKey:()=>1,path:()=>''},ProjectHistory:{shared:()=>true,pretty:String,open:()=>api}});
  vm.runInContext(readFileSync(new URL('../dist/project-corrections.js',import.meta.url),'utf8'),ctx);
  const initial=done();
  ctx.ProjectCorrections.mount({querySelector:()=>host},{id:1,state:'已结束'},'c-'+decision.id+'-1');
  await initial;
  assert.match(host.innerHTML,/导入订正候选/);
  const send=()=>host.onsubmit({preventDefault(){}});
  const paste=async()=>{
    await host.onclick({target:{closest:()=>({dataset:{vc:'candidate'}})}});
    form.elements.packet.value=packet;
    const checked=done();send();await checked;
    assert.match(editor.html,/候选已验签/);
    assert.match(editor.html,/方向反转/);
    assert.equal((await read()).item.revision,0);
  };
  await paste();
  document.hidden=true;document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(form,null);
  const shown=done();
  document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));
  await shown;
  await paste();
  const confirmed=done();send();await confirmed;
  assert.deepEqual(requests.slice(0,5),['detail','preview','detail','preview','revise']);
  assert.equal((await read()).item.revision,1);
  ctx.ProjectCorrections.stop();
});
