import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day,reviewRoster} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const entry='/api/project-memory?id=1&view=corrections';
const inbox='/api/project-memory?view=corrections&inbox=1';
const registry='/api/agent/v1/connectors',thread='same-record';
const detail=entry+'&thread='+thread+'&version=1';
const colleague={issuer:'company-sso',subject:'boundary-reviewer'};
const values=(x,y)=>({'arm-1':x,'arm-2':y});

async function setup(t,dual=false,sibling=false){
  const companies=dual?['default','west']:['default'];
  const apps=companies.map(company=>({id:'source',label:'模拟核对端',company,token:crypto.randomUUID(),
    actions:['project.context.read','analysis.submit'],demandIds:['1']}));
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),
    FLOWDESK_HISTORY_POLICY:JSON.stringify(Object.fromEntries(companies.map(k=>[k,{corrections:true}])))}});
  if(dual)h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','测试空间','-',1)")]);
  const commands={};
  const call=(url,input,status=200,actor=h.actor,company='default')=>json(h.call(url,input,actor,company),status);
  for(const app of apps){
    const {company}=app;
    const row={...experiment({did:false}),sidDaily:[]};
    await h.save(row,company);
    await call(registry,{connector:app.id,enabled:true,generation:''},200,h.actor,company);
    const api=projectClient({...app,url:'https://workspace.example'},(url,init)=>agentApi(new Request(url,init),h.db,h.env));
    const context=await api.context('1'),e=context.experiment;
    const {id}=await api.analysis(context,{schemaVersion:1,demandId:'1',analysisId:'same-analysis',segment:e.segment,
      configVersion:e.configVersion,generatedAt:new Date(Date.now()-5000).toISOString(),skill:{id:'check',version:'1'},
      question:{id:'cost',label:'质量成本'},scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
      provenance:{provider:'fixture',jobRef:'not-exported',coverage:'complete',dataThrough:day(7)},
      facts:[{key:'cost',label:'有效成本',unit:'元',values:values(42,company==='west'?58:39)}],
      qualityChecks:[],inferences:[],recommendations:[],limitations:[]});
    await h.command({op:'capture',eventId:thread,analysisReceipt:id,parts:[{kind:'decision',text:'模拟决定-'+company}]},h.actor,company);
    if(sibling)await h.command({op:'capture',eventId:'same-receipt',analysisReceipt:id,
      parts:[{kind:'decision',text:'同份证据下的另一条决定'}]},h.actor,company);
    await h.save({...row,state:'已结束'},company);
    const {version:demandVersion}=await call(entry,null,200,h.actor,company);
    commands[company]={receipt:id,demandVersion,thread,version:1,base:0};
  }
  const revise=(company='default',base=0,y=50)=>({...commands[company],op:'revise',base,key:'cost',sourceVersion:'v'+(base+1),values:values(42,y)});
  async function disable(){
    const {connectors:[{generation}]}=await call(registry);
    await call(registry,{connector:'source',generation,enabled:false});
  }
  return {h,commands,revise,disable,call};
}

// Simulate a policy change after the first detail SELECT has returned rows
// but before a second SELECT fetches history, including a truly empty page.
function afterDetail(db,change){
  const prepare=db.prepare;
  let reached=false;
  db.prepare=sql=>{
    const cmd=prepare(sql);
    if(!sql.includes('p.payload basis'))return cmd;
    return {bind:(...args)=>({all:async()=>{
      const first=await cmd.bind(...args).all();
      db.prepare=prepare;reached=true;await change();
      return first;
    }})};
  };
  return ()=>assert.equal(reached,true);
}

test('an initial correction read cannot disclose a cited receipt when its grant is withdrawn between reads',async t=>{
  const {h,disable}=await setup(t);
  const reached=afterDetail(h.db,disable);
  const response=await h.call(detail);
  reached();
  assert.ok([403,404,409].includes(response.status),'late revocation returned '+response.status);
  assert.doesNotMatch(await response.text(),/模拟决定|有效成本|arm-1/);
});

test('empty correction pages distinguish an empty window from a lost entitlement',async t=>{
  const {h,call,revise}=await setup(t);
  reviewRoster(h,[colleague]);
  await call(entry,revise());
  const url=detail+'&page=2';
  assert.deepEqual((await call(url,null,200,colleague)).history,[]);
  const reached=afterDetail(h.db,()=>reviewRoster(h,[]));
  const response=await h.call(url,null,colleague);
  reached();
  assert.ok([403,404,409].includes(response.status),'late entitlement change returned '+response.status);
  assert.doesNotMatch(await response.text(),/模拟决定|有效成本|arm-1/);
  await call(detail,null,403,colleague);
});

test('two companies with identical project, decision, connector and source version never share a correction',async t=>{
  const {h,call,commands,revise}=await setup(t,true);
  const west=(url,body,status)=>call(url,body,status,h.actor,'west');
  await call(entry,{...revise(),receipt:commands.west.receipt},409);
  await west(entry,{...revise('west'),receipt:commands.default.receipt},409);
  await call(entry,revise());
  assert.equal((await west(inbox)).total,0);
  await west(entry,revise('west',0,62));
  assert.equal((await west(detail)).current[0].values['arm-2'],62);
  assert.equal((await call(detail)).current[0].values['arm-2'],50);
  await west(entry,{...commands.west,base:1,op:'withdraw'});
  assert.equal((await west(inbox)).total,0);
  assert.equal((await call(inbox)).total,1);
  assert.equal((await call(detail)).item.outcome,null);
  assert.doesNotMatch(JSON.stringify(await call(detail)),/模拟决定-west|fixture-sid|not-exported/);
});

test('same-base races choose one correction, stale and cross-actor replays cannot alter it',async t=>{
  const {h,commands,call,revise}=await setup(t);
  reviewRoster(h,[colleague]);
  const a=revise(),b={...revise('default',0,54),sourceVersion:'other'};
  const writes=await Promise.all([h.call(entry,a),h.call(entry,b)]);
  const winner=writes[0].status===200?a:b;
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
  await call(entry,winner,409,colleague);
  await call(entry,{...winner,values:values(42,43)},409);
  await call(entry,revise('default',1,61));
  h.restart();
  assert.equal((await call(entry,winner)).replayed,true);
  await call(entry,{...commands.default,op:'maintain',base:1},409);
  assert.equal((await call(detail)).current[0].values['arm-2'],61);
  assert.equal((await call(inbox)).total,1);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,2);
  assert.equal(h.sql("SELECT count(*) n FROM audit_events WHERE detail LIKE '%补充结项依据%'")[0].n,2);
});

test('a grant revoked at commit prevents both a replacement decision and orphan audit entries',async t=>{
  const {h,call,commands,revise,disable}=await setup(t);
  await call(entry,revise());
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=async rows=>{
    if(rows.some(r=>r.sql.includes('INSERT INTO correction_decisions'))){
      reached=true;h.db.batch=batch;await disable();
    }
    return batch(rows);
  };
  await call(entry,{...commands.default,base:1,op:'supersede',text:'模拟替代'},409);
  assert.equal(reached,true);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,1);
  assert.equal(h.sql('SELECT count(*) n FROM correction_decisions')[0].n,0);
  assert.equal(h.sql("SELECT count(*) n FROM audit_events WHERE detail LIKE '%替代原决定%'")[0].n,0);
  await call(detail,null,404);
});

test('edited decisions inherit only their own company history and fail closed if rights change mid-read',async t=>{
  const {h,commands,revise,disable,call}=await setup(t,true);
  const current=detail.replace('version=1','version=2');
  for(const company of ['default','west']){
    await call(entry,revise(company,0,company==='west'?63:44),200,h.actor,company);
    await call(entry,{...commands[company],op:'maintain',base:1},200,h.actor,company);
    await h.command({op:'correct',id:thread,kind:'decision',baseVersion:1,text:'保留原入口。'},h.actor,company);
  }
  const inspect=async company=>{
    const {current:metrics,history}=await call(current,null,200,h.actor,company);
    return [metrics[0].values['arm-2'],history[0].change.values['arm-2']];
  };
  assert.deepEqual(await inspect('west'),[63,63]);
  assert.deepEqual(await inspect('default'),[44,44]);
  const reached=afterDetail(h.db,disable);
  const response=await h.call(current);
  reached();
  assert.ok([403,404,409].includes(response.status));
  assert.doesNotMatch(await response.text(),/保留原入口|有效成本|arm-1/);
  assert.deepEqual(await inspect('west'),[63,63]);
});
test('a concurrent edit cannot let an old form submit a fresh correction against its successor',async t=>{
  const {h,call,commands,revise}=await setup(t);
  await call(entry,revise());
  await call(entry,{...commands.default,op:'maintain',base:1});
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=async statements=>{
    if(statements.some(s=>s.sql.includes('INSERT INTO project_corrections'))){
      reached=true;h.db.batch=batch;
      await h.command({op:'correct',id:thread,kind:'decision',baseVersion:1,text:'维持原案。'});
    }
    return batch(statements);
  };
  const next=revise('default',1,61);
  await call(entry,next,409);
  assert.equal(reached,true);
  assert.equal((await call(inbox)).total,0);
  assert.equal(h.sql('SELECT count(*) n FROM project_corrections')[0].n,1);
  const current=detail.replace('version=1','version=2');
  assert.equal((await call(current)).item.revision,1);
  await call(entry,{...next,version:2});
  assert.deepEqual((await call(inbox)).items.map(r=>r.version),[2]);
  assert.equal((await call(detail)).item.outcome,'maintain');
});

test('two decisions on one receipt keep independent batch sequences across wording changes',async t=>{
  const {h,commands,call,revise}=await setup(t,false,true);
  const sibling='same-receipt';
  await call(entry,{...revise(),thread:sibling,values:values(42,72)});
  await call(entry,{...commands.default,thread:sibling,base:1,op:'maintain'});
  await h.command({op:'correct',id:thread,baseVersion:1,text:'另一条决定仍单独复核。',kind:'decision'});
  const current=detail.replace('version=1','version=2');
  const data=await call(current);
  assert.equal(data.item.revision,0);
  assert.deepEqual(data.history,[]);
  assert.deepEqual(data.current[0].values,values(42,39));
  await call(entry,{...revise(),version:2});
  assert.equal((await call(current)).history.length,1);
  assert.deepEqual((await call(inbox)).items.map(n=>n.thread),[thread]);
  assert.deepEqual((await call(detail.replace(thread,sibling))).current[0].values,values(42,72));
});
