import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {agentApi} from '../server/agent.mjs';
import {pruneProjectInbox} from '../server/agent-memory.mjs';
import {infoflowIntent,listenInfoflow,validateBridge,verifiedInfoflowReceiver} from '../adapters/infoflow/bridge.mjs';

const root={issuer:'sites',subject:'test-admin',owner:true},dev={issuer:'sites',subject:'test-dev'};
const token='sample-'.repeat(6),other='second-'.repeat(6);
const settings={company:'default',token,url:'http://127.0.0.1:8080',appId:'sample',appSecret:'unused',
  botId:'77',groups:[{id:'90',senders:['31']}],privateSenders:['31']};
const when=Date.now(),text='AD-1001 研发改到 2026 年12月22日至24日，预计25日上线'.replace(' 年','年');
function groupEvent(content=text){
  return {data:{chatType:'group',msgType:'mixed',raw:{groupid:90,message:{
    header:{fromuserid:'31',servertime:when,msgtype:'MIXED',messageid:'9007199254740993'},
    body:[{type:'AT',robotid:77},{type:'TEXT',content}]}}}};
}
const event=infoflowIntent(groupEvent(),settings);
const agent='/api/agent/v1/';
const schedule={schemaVersion:1,target:{demandId:'1001'},action:'schedule.update',evidenceType:'plan',eventId:'a',
  values:{planStart:'2026-12-22',planEnd:'2026-12-24'}};
const decision={version:1,decision:'approve'};
function change(id,extra={}){
  return {c:'demands',k:String(id),v:{id,title:'测试项目'+id,owner:'',cat:'广告体验',priority:'P1 高',state:'待排期',
    created:'2026-12-01',updated:'2026-12-01',logs:[],...extra}};
}
async function ok(response,status=200){
  const r=await response,data=await r.json();
  assert.equal(r.status,status,JSON.stringify(data).slice(0,240));return data;
}
async function setup(t){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const env={FLOWDESK_AGENT_CONNECTORS:JSON.stringify(['default','west'].map((company,i)=>({
    company,id:'im',label:i?'企业 Agent':'测试如流',token:i?other:token,demandIds:['1001','1002','1003','1004']
  })))};
  const sql=(q,...params)=>db.prepare(q).bind(...params).all().results;
  db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  function client(company){
    function call(route,body,who=root,headers={}){
      const url=new URL(route.startsWith('/')?route:agent+route,'https://test.example');
      url.searchParams.set('company',company);
      const service=typeof who==='string';
      const request=new Request(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers,
        ...(service?{authorization:'Bearer '+who}:{})},body:body?JSON.stringify(body):undefined});
      return service?agentApi(request,db,env):workbenchApi(request,db,env,'',who);
    }
    const toggle=async(enabled=true)=>{
      const {connectors:[app]}=await ok(call('connectors'));
      await ok(call('connectors',{connector:app.id,enabled,generation:app.generation}));
    };
    return {call,toggle};
  }
  for(const company of ['default','west']){
    await ok(client(company).call('/api/workspace',{revision:0,changes:[change(1001),change(1002,{visibility:'private'}),
      change(1003,{archived:true}),change(1004,{state:'已结束'}),change(1005)]}));
  }
  return {...client('default'),west:client('west'),env,db,sql};
}
test('explicit bot mention in allowed group or opt-in DM only, minimal event, no inferred facts',async()=>{
  assert.deepEqual(event.values,schedule.values);
  assert.equal(event.target.demandId,'1001');
  assert.doesNotMatch(JSON.stringify(event),/预计|9007199254740993|测试项目/);
  const alternate=groupEvent();alternate.data.raw.message.body.shift();
  assert.equal(infoflowIntent(alternate,settings),null);
  alternate.data.raw.message.header.at={atrobotids:['77']};
  assert.deepEqual(infoflowIntent(alternate,settings),event);
  for(const content of [text+'？',text+' AD-1002',text.replace('2026年12月22日','2026-02-29'),'已发版','AD-1001 研发改到明天','研发 12/22~24','AD-1001 研发排期 12月24日到21日'])
    assert.equal(infoflowIntent(groupEvent(content),settings),null);
  for(const group of [{id:'91',senders:['31']},{id:'90',senders:['42']},{id:'90',senders:['31'],demandId:'1005'}])
    assert.equal(infoflowIntent(groupEvent(),{...settings,groups:[group]}),null);
  const dm={data:{chatType:'private',msgType:'text',raw:{FromUserId:'31',Content:'AD-1001 研发排期 12/22~24',MsgId:'m',CreateTime:when}}};
  assert.ok(infoflowIntent(dm,settings));
  assert.equal(infoflowIntent(dm,{...settings,privateSenders:undefined}),null);
  assert.equal(infoflowIntent(dm,settings,when+86400001),null);
  assert.throws(()=>validateBridge({...settings,url:'http://example.invalid'}));
  assert.equal(globalThis.FlowScheduleIntent('AD-1 研发 1月1日至2日',{occurredAt:'2026-12-31T18:00Z'}).values.planStart,'2027-01-01');
});
test('channel → minimal receipt → authenticated preview → approval, exactly once with linked audit',async t=>{
  const {call,toggle,sql,env,db}=await setup(t);
  assert.equal((await call('suggestions',event,token)).status,401);
  await toggle();
  const handlers={},log=[];
  listenInfoflow({on:(name,fn)=>handlers[name]=fn},settings,(url,init)=>agentApi(new Request(url,init),db,env),s=>log.push(s));
  await handlers['group.*'](groupEvent());
  await handlers['group.*'](groupEvent());
  assert.deepEqual(log,['proposed','replayed']);
  const receipt=await ok(call('suggestions',event,token));
  assert.equal(receipt.title,undefined);assert.equal(receipt.before,undefined);
  assert.equal((await call('suggestions',{...event,values:{...event.values,planEnd:'2026-12-28'}},token)).status,409);
  const {items:[preview],count}=await ok(call('suggestions'));
  assert.equal(count,1);assert.equal(preview.status,'pending');assert.deepEqual(preview.values,event.values);
  assert.equal((await ok(call('/api/workspace'))).revision,1);
  const path='suggestions/'+receipt.id;
  assert.equal((await call(path+'/decision',decision,token)).status,403);
  assert.equal((await call(path+'/decision',{...decision,actor:'root'})).status,422);
  await Promise.all([1,2].map(()=>ok(call(path+'/decision',decision))));
  assert.equal((await ok(call(path,undefined,token))).status,'approved');
  assert.equal((await ok(call('suggestions?view=history'))).count,1);
  const {revision,records}=await ok(call('/api/workspace'));
  const record=records.demands.find(d=>d.id===1001);
  assert.equal(revision,2);assert.equal(record.logs.length,1);assert.equal(record.state,'待排期');
  assert.equal(record.planEnd,schedule.values.planEnd);assert.equal(record.sidStart,undefined);
  assert.equal(sql("SELECT actor_kind FROM audit_events WHERE request_id=? AND action='demand.schedule'",receipt.id)[0].actor_kind,'user');
  assert.equal(sql('SELECT * FROM experiment_seed').length,0);
});
test('two companies, scope, private and closed demands, token rotation and switch-off invalidate pending changes',async t=>{
  const {call,toggle,west,env}=await setup(t);await toggle();await west.toggle();
  const first=await ok(call('suggestions',event,token),201);
  const second=await ok(west.call('suggestions',event,other),201);
  assert.notEqual(first.id,second.id);
  assert.equal((await west.call('suggestions',event,token)).status,401);
  assert.equal((await west.call('suggestions/'+first.id)).status,404);
  assert.equal((await call('suggestions',null,token)).status,403);
  for(const demandId of ['1002','1003','1004','1005','9999'])
    assert.equal((await call('suggestions',{...event,target:{demandId}},token)).status,404);
  for(const patch of [{values:{...event.values,state:'实验中'}},{schemaVersion:2},{action:'experiment.launch'},{subject:'x'}])
    assert.equal((await call('suggestions',{...event,...patch},token)).status,422);
  await toggle(false);await toggle();
  assert.equal((await call('suggestions/'+first.id+'/decision',decision)).status,409);
  assert.equal((await ok(call('suggestions'))).count,0);
  env.FLOWDESK_AGENT_CONNECTORS=env.FLOWDESK_AGENT_CONNECTORS.replace(other,'new-token'.repeat(5));
  assert.equal((await west.call('suggestions',event,other)).status,401);
  assert.equal((await west.call('suggestions/'+second.id+'/decision',decision)).status,409);
});
test('manual path without model or connector, scoped conflict, new preview, expiry and rejection',async t=>{
  const {call,db,env}=await setup(t);delete env.FLOWDESK_AGENT_CONNECTORS;
  const {id}=await ok(call('suggestions',schedule),201),path='suggestions/'+id;
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{planEnd:'2026-12-23'})]}));
  assert.equal((await call(path+'/decision',decision)).status,409);
  const latest=await ok(call(path));assert.equal(latest.status,'stale');
  const updated=await ok(call(path+'/revise',{version:1,values:schedule.values,demandVersion:latest.currentVersion}));
  assert.equal(updated.history.length,1);assert.equal(updated.version,2);
  assert.equal((await call(path+'/decision',decision)).status,409);
  await ok(call('/api/workspace',{revision:2,changes:[change(1005,{title:'无关改动'})]}));
  await ok(call(path+'/decision',{version:2,decision:'reject'}));
  assert.equal((await call(path+'/decision',{version:2,decision:'approve'})).status,409);
  const next=await ok(call('suggestions',{...schedule,eventId:'new'}),201);
  db.batch([db.prepare("UPDATE agent_suggestions SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").bind(next.id)]);
  assert.equal((await call('suggestions/'+next.id+'/decision',decision)).status,410);
  assert.equal((await ok(call('/api/workspace'))).revision,3);
});
test('delivery role can only confirm assigned projects and must still be authorized at commit',async t=>{
  const {call,db}=await setup(t);
  const set=(revision,operation)=>ok(call('/api/team-access',{revision,operation}));
  await set(0,{type:'saveRole',id:'coord',name:'排期协调',permissions:['demand.read','delivery.progress.update']});
  await set(1,{type:'saveMember',id:'dev-role',subject:dev.subject,displayName:'样例',roleId:'coord',demandIds:[1001],revenueScopes:[],expiresAt:null});
  const {id}=await ok(call('suggestions',schedule),201);
  await ok(call('suggestions',{...schedule,eventId:'b',target:{demandId:'1005'}}),201);
  assert.equal((await ok(call('suggestions',null,dev))).count,1);
  assert.equal((await ok(call('suggestions?view=counts&topics=1',null,dev))).topics,undefined);
  assert.equal((await call('connectors',null,dev)).status,403);
  const batch=db.batch.bind(db);let race=true;
  db.batch=statements=>{
    if(race&&statements.some(s=>s.sql.includes("state='approved'"))){
      race=false;batch([db.prepare("UPDATE company_access_configs SET revision=revision+1 WHERE company_id='default'")]);
    }
    return batch(statements);
  };
  const path='suggestions/'+id+'/decision';
  assert.equal((await call(path,decision,dev)).status,409);
  assert.equal((await ok(call('suggestions/'+id))).status,'pending');
  await ok(call(path,decision,dev));
  await set(3,{type:'removeMember',id:'dev-role'});
  assert.equal((await call(path,decision,dev)).status,403);
});

test('company-hosted verified event receiver, bounded dispatch and malformed config fallback',async t=>{
  const {call,env}=await setup(t);
  const output=[],log=[];
  const accept=verifiedInfoflowReceiver({...settings,appId:undefined,appSecret:undefined},async(url,options)=>{
    output.push(JSON.parse(options.body));return Response.json({id:'ok'},{status:201});
  },msg=>log.push(msg));
  for(let i=0;i<13;i++)await accept(groupEvent().data.raw);
  assert.equal(output.length,12);assert.equal(log.at(-1),'rate limited');
  assert.deepEqual(output[0],event);
  env.FLOWDESK_AGENT_CONNECTORS='x';
  assert.equal((await call('suggestions',event,token)).status,503);
  await ok(call('suggestions',schedule),201);
  assert.equal((await ok(call('suggestions?view=counts'))).counts['1001'],1);
});
test('a structured company agent can use v1 independently, receipts respect source, company policy can veto writes',async t=>{
  const {call,toggle,env,sql}=await setup(t);await toggle();
  const input={...schedule,source:{kind:'agent',occurredAt:new Date().toISOString(),authorRef:'employee-ref'}};
  const {id}=await ok(call('suggestions',input,token),201);
  assert.equal((await ok(call('capabilities',null,token))).canDecide,false);
  assert.equal((await call('suggestions',schedule,root,{'sec-fetch-site':'cross-site'})).status,403);
  env.companyPolicies=new Map([['default',{needsPrevious:true,async validate(){throw Object.assign(Error('模拟策略阻止'),{status:422});}}]]);
  assert.equal((await call('suggestions/'+id+'/decision',decision)).status,422);
  assert.equal(sql('SELECT state FROM agent_suggestions')[0].state,'pending');
  assert.equal(sql('SELECT revision FROM workspace_head')[0].revision,1);
  delete env.companyPolicies;
  await ok(call('/api/workspace',{revision:1,changes:[change(1005,{title:'其他需求'})]}));
  await ok(call('suggestions/'+id+'/decision',decision));
  assert.equal((await ok(call('suggestions/'+id,null,token))).resultVersion,'r3');
});
test('paged lists, concurrent rejection versus approval and loss of visibility',async t=>{
  const {call,sql}=await setup(t);
  for(let i=0;i<21;i++)await ok(call('suggestions',{...schedule,eventId:'change-'+i}),201);
  const first=await ok(call('suggestions')),second=await ok(call('suggestions?page=2'));
  assert.equal(first.items.length,20);assert.equal(second.items.length,1);
  assert.equal(new Set([...first.items,...second.items].map(s=>s.id)).size,21);
  const {id}=second.items[0],path='suggestions/'+id+'/decision';
  const results=await Promise.all(['approve','reject'].map(decision=>call(path,{version:1,decision})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const {state}=sql('SELECT state FROM agent_suggestions WHERE id=?',id)[0];
  const revision=state==='approved'?2:1;
  assert.equal((await ok(call('/api/workspace'))).revision,revision);
  await ok(call('/api/workspace',{revision,changes:[change(1001,{visibility:'private'})]}));
  assert.equal((await ok(call('suggestions?view=counts'))).count,0);
  assert.equal((await ok(call('suggestions?view=history'))).count,0);
  assert.equal((await call('suggestions/'+id)).status,404);
});

test('scheduled experiment receives no new job or SID changes from a preview, revision or approval',async t=>{
  const {call,env,db,sql}=await setup(t);
  const {tickExperimentSources}=await import('../server/experiment-sources.mjs');
  const {mockExperimentResult}=await import('../scripts/mock-experiment-source.mjs');
  env.FLOWDESK_EXPERIMENT_SOURCES=JSON.stringify({default:[{id:'mock',label:'样例',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture'}]});
  const record=change(1001,{state:'实验中',placements:['feed'],expStart:'2020-11-20',sidStart:'2020-11-19',expEnd:'2020-11-22',
    experimentArms:[{role:'control',name:'基线',sid:'a',strategy:'原策略'},{role:'treatment',name:'推荐',sid:'b',strategy:'调整'}]});
  await ok(call('/api/workspace',{revision:1,changes:[record]}));
  await ok(call('/api/experiment-data?view=settings',{source:'mock'}));
  await tickExperimentSources(db,env,async(url,init)=>Response.json(mockExperimentResult(JSON.parse(init.body),'2020-11-22')));
  const runs=()=>sql("SELECT * FROM experiment_runs WHERE demand='1001'");
  const before=runs();assert.equal(before.length,1);
  const {id,currentVersion}=await ok(call('suggestions',schedule),201);
  await ok(call('suggestions/'+id+'/revise',{version:1,values:schedule.values,demandVersion:currentVersion}));
  assert.deepEqual(runs(),before);
  await ok(call('suggestions/'+id+'/decision',{version:2,decision:'approve'}));
  assert.deepEqual(runs(),before);
  const current=(await ok(call('/api/workspace'))).records.demands.find(r=>r.id===1001);
  assert.deepEqual(current.experimentArms,record.v.experimentArms);
  assert.equal(current.sidStart,record.v.sidStart);
  assert.equal(current.state,'实验中');
});

const groupUpdate='AD-1001 第1段 2020-11-22 对照组 流量=60%；实验组 SID=b1,b2 流量=40% 原因 对照调整';
function fromChat(content,id='group1'){
  const e=groupEvent(content);
  e.data.raw.message.header.messageid=id;
  return infoflowIntent(e,settings);
}
async function expanded(t){
  const h=await setup(t),apps=JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS);
  apps[0].actions=['schedule.update','demand.status','experiment.groups'];
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(apps);await h.toggle();
  const initial=change(1001,{state:'实验中',placements:['feed'],expStart:'2020-11-20',sidStart:'2020-11-19',sid:'b',
    experimentArms:[{role:'control',name:'对照组',sid:'a',strategy:'原策略',share:50},{role:'treatment',name:'实验组',sid:'b',strategy:'调整',share:50}],
    sidDaily:[{date:'2020-11-21',sid:'b',placement:'feed',impressions:12,clicks:1,spend:3,deep:1,updatedAt:'2020-11-22T00:00:00Z'}]});
  await ok(h.call('/api/workspace',{revision:1,changes:[initial]}));
  return {...h,initial:initial.v,read:async()=> (await ok(h.call('/api/workspace'))).records.demands.find(r=>r.id===1001)};
}
test('V2 count topics identify stale suggestions without exposing proposal values, sources or cross-company details',async t=>{
  const {call,west,initial}=await expanded(t);
  const first=await ok(call('suggestions',fromChat(groupUpdate),token),201);
  await ok(call('suggestions',fromChat('AD-1001 需求状态改为暂停','state-change'),token),201);
  await ok(call('suggestions',schedule),201);
  const path='suggestions?view=counts&topics=1';
  const summary=await ok(call(path)),item=summary.topics['1001'];
  assert.deepEqual(summary.items,[]);
  assert.deepEqual([item.status,item.schedule,item.groups,item.stale,item.updates],[1,1,1,0,3]);
  assert.doesNotMatch(JSON.stringify(summary),/message|author|测试项目|暂停|b1|群|实验组|proposed|source/);
  assert.equal((await ok(call('suggestions?view=counts'))).topics,undefined);
  assert.deepEqual((await ok(west.call(path))).topics,{});
  await ok(call('/api/workspace',{revision:2,changes:[change(1001,{...initial,title:'改了名字'})]}));
  assert.equal((await ok(call(path))).topics['1001'].stale,3);
  await ok(call('suggestions/'+first.id+'/decision',{version:1,decision:'reject'}));
  assert.equal((await ok(call(path))).topics['1001'].groups,0);
});
test('Ruliu group change seals a hydrated stage, validates all shares and SIDs, refuses old stages and preserves immutable records',async t=>{
  const {call,sql,read,initial}=await expanded(t);
  const input=fromChat(groupUpdate);
  assert.equal(input.action,'experiment.groups');
  const post=values=>call('suggestions',{...input,values:{...input.values,...values}},token);
  for(const change of [{share:51},{share:-1},{sid:'a'},{sid:'a,b'},{sid:'x,x'},{strategy:'改策略'},{share:'10'}])
    assert.equal((await post({changes:[{name:'实验组',...change}]})).status,422);
  for(const effectiveDate of ['2999-01-01','2020-11-20','2020-02-30'])assert.equal((await post({effectiveDate})).status,422);
  assert.equal((await post({segment:2})).status,409);
  const receipt=await ok(post({}),201),path='suggestions/'+receipt.id;
  // A random UUID can legitimately contain the bytes "b1". Validate every
  // field of the public receipt, including the absence of any extra payload.
  assert.match(receipt.id,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  assert.deepEqual(receipt,{id:receipt.id,status:'pending',version:1,
    expiresAt:new Date(receipt.expiresAt).toISOString(),decidedAt:null,resultVersion:null});
  const stale=await ok(call('suggestions',fromChat(groupUpdate,'other'),token),201);
  assert.deepEqual(await read(),initial);
  const preview=await ok(call(path));assert.equal(preview.before.arms[1].share,50);
  assert.equal((await call(path+'/decision',decision,token)).status,403);
  await ok(call(path+'/decision',decision));
  await ok(call(path+'/decision',decision));
  const row=await read();
  assert.equal(row.segmentHistory.length,1);
  assert.equal(row.segmentHistory[0].closed,'2020-11-22');
  assert.deepEqual(row.segmentHistory[0].sidDaily,initial.sidDaily);
  assert.deepEqual(row.segmentHistory[0].experimentArms,initial.experimentArms);
  assert.deepEqual(row.sidDaily,[]);
  assert.equal(row.sid,'b1,b2');assert.equal(row.expStart,'2020-11-23');assert.equal(row.state,'实验中');
  assert.deepEqual(row.experimentArms.map(a=>a.share),[60,40]);
  assert.match(sql("SELECT detail FROM audit_events WHERE request_id=? AND action='experiment.group'",receipt.id)[0].detail,/40%/);
  assert.equal((await call('suggestions/'+stale.id+'/decision',decision)).status,409);
  assert.equal((await call('suggestions/'+stale.id+'/revise',{version:1,demandVersion:'r3',values:input.values})).status,409);
  assert.equal((await ok(call('suggestions',input,token))).status,'approved');
});
test('share-only change starts a new stage; reason required for approval; zero is valid',async t=>{
  const {call,read}=await expanded(t);
  const input=fromChat('AD-1001 第1段 2020-11-22 实验组 流量=0%');
  const {id}=await ok(call('suggestions',input,token),201),path='suggestions/'+id;
  assert.equal((await call(path+'/decision',decision)).status,422);
  await ok(call(path+'/revise',{version:1,values:{...input.values,reason:'暂停该组'},demandVersion:'r2'}));
  await ok(call(path+'/decision',{decision:'approve',version:2}));
  const row=await read();
  assert.equal(row.sid,'b');assert.equal(row.experimentArms[1].share,0);assert.equal(row.segmentHistory[0].experimentArms[1].share,50);
});
test('explicit status changes preserve arms and actual launch, closing asks for cutoff, reopening clears it',async t=>{
  const {call,read,initial}=await expanded(t);
  assert.equal(fromChat('AD-1001 状态改成已结束？'),null);
  assert.equal(fromChat('AD-1001 实验已上线'),null);
  const status=fromChat('AD-1001 需求状态改为已结束');
  const {id}=await ok(call('suggestions',status,token),201),path='suggestions/'+id;
  assert.equal((await call(path+'/decision',decision)).status,422);
  await ok(call(path+'/revise',{version:1,values:{state:'已结束',externalEnd:'2020-11-23'},demandVersion:'r2'}));
  await ok(call(path+'/decision',{decision:'approve',version:2}));
  assert.equal((await read()).externalEnd,'2020-11-23');
  assert.equal((await ok(call('suggestions?view=history'))).count,1);
  const reopen=await ok(call('suggestions',fromChat('AD-1001 状态改为开发中','reopen'),token),201);
  await ok(call('suggestions/'+reopen.id+'/decision',decision));
  const row=await read();assert.equal(row.state,'开发中');assert.equal(row.externalEnd,undefined);
  assert.equal(row.launchDate,undefined);assert.deepEqual(row.experimentArms,initial.experimentArms);
});
test('old schedule-only connectors and delivery users cannot propose, read or approve status or group changes',async t=>{
  const {call,west}=await expanded(t);await west.toggle();
  const set=(revision,operation)=>ok(call('/api/team-access',{revision,operation}));
  await set(0,{type:'saveRole',id:'coord',name:'排期协调',permissions:['demand.read','delivery.progress.update']});
  await set(1,{type:'saveMember',id:'dev-role',subject:dev.subject,displayName:'样例',roleId:'coord',demandIds:[1001],revenueScopes:[],expiresAt:null});
  for(const input of [fromChat(groupUpdate),fromChat('AD-1001 状态改为暂停','pause')]){
    assert.equal((await west.call('suggestions',input,other)).status,403);
    const {id}=await ok(call('suggestions',input,token),201);
    assert.equal((await call('suggestions',input,dev)).status,403);
    assert.equal((await call('suggestions/'+id,null,dev)).status,404);
    assert.equal((await call('suggestions/'+id+'/decision',decision,dev)).status,404);
  }
  assert.equal((await ok(call('suggestions?view=counts',null,dev))).count,0);
});

const observationGroup={...settings,groups:[{...settings.groups[0],observations:true}]};
const observation=infoflowIntent(groupEvent('AD-1001 记阻塞：仍缺少分区，等数据团队补齐。'),observationGroup);
const memoryUrl='/api/project-memory?id=1001',intake='observations?demandId=1001';
async function inboxSetup(t){
  const env=await setup(t),apps=JSON.parse(env.env.FLOWDESK_AGENT_CONNECTORS);
  for(const app of apps)app.actions=['memory.propose'];
  env.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(apps);
  await env.toggle();await env.west.toggle();
  return env;
}
const acceptItem=(item,extra={})=>({decision:'accept',demandVersion:item.demandVersion,kind:item.kind,text:item.text,...extra});
test('InfoFlow only sends an explicit excerpt in an opted-in group, never an ambient transcript',async()=>{
  assert.equal(observation.action,'memory.propose');
  assert.deepEqual(observation.values,{kind:'blocker',text:'仍缺少分区，等数据团队补齐。'});
  const content='AD-1001 记进展 项目已暂停';
  assert.equal(infoflowIntent(groupEvent(content),settings),null);
  assert.throws(()=>validateBridge({...settings,groups:[{...settings.groups[0],observations:'true'}]}));
  for(const s of ['AD-1001 今天有点卡住了','记进展 数据好了','AD-1001 记决定 AD-1002 一起看',
      'AD-1001 记进展 复核\n再带入一段','AD-1001 记阻塞 '+'甲'.repeat(501)]){
    assert.equal(infoflowIntent(groupEvent(s),observationGroup),null,s);
  }
  const raw=groupEvent(content).data.raw,unmentioned=structuredClone(raw);
  unmentioned.message.body.shift();
  assert.equal(infoflowIntent({data:{chatType:'group',msgType:'text',raw:unmentioned}},observationGroup),null);
  assert.equal(infoflowIntent(groupEvent(content),{...settings,groups:[{...observationGroup.groups[0],demandId:'1002'}]}),null);
  const log=[],received=[];
  const receiver=verifiedInfoflowReceiver(observationGroup,async(url,req)=>{
    received.push([url.pathname,JSON.parse(req.body)]);return Response.json({id:'test'},{status:201});
  },s=>log.push(s));
  await receiver(raw);assert.deepEqual(log,['proposed']);
  assert.equal(received[0][0],'/api/agent/v1/observations');
  assert.equal(received[0][1].values.kind,'progress');
  assert.doesNotMatch(JSON.stringify(received),/记进展|9007199254740993|groupid/);
});
test('an explicit inbound grant is required and grants neither action nor reading privileges',async t=>{
  const {call,toggle}=await setup(t);
  await toggle();
  await ok(call('observations',observation,token),403);
  const host=await inboxSetup(t);
  await ok(host.call('suggestions',event,token),403);
  await ok(host.call('observations',observation),403);
  await ok(host.call(intake,null,dev),403);
  await ok(host.call(intake,null,token),403);
  for(const id of ['1002','1003','1004','1005','9500'])
    await ok(host.call('observations',{...observation,target:{demandId:id}},token),404);
  for(const patch of [{values:{...observation.values,raw:'AD-1001'}},{values:{kind:'progress',text:''}},
    {values:{kind:'progress',text:'x'.repeat(501)}},{source:{...observation.source,kind:'agent'}},{chat:'full'}])
    await ok(host.call('observations',{...observation,...patch},token),422);
});
test('confirmed observation creates one traceable note, no workspace write, no extra copies or raw identifiers',async t=>{
  const {call,west,sql}=await inboxSetup(t);
  const original=await ok(call('/api/workspace'));
  const payload={...observation,source:{...observation.source,authorRef:'person-source',messageRef:'test-message'}};
  const receipt=await ok(call('observations',payload,token),201);
  assert.equal(receipt.status,'pending');
  const itemPath='observations/'+receipt.id;
  const decisionPath=itemPath+'/decision';
  assert.deepEqual(await ok(call('observations',{...payload,eventId:'another-delivery'},token)),receipt);
  await ok(call('observations',{...payload,values:{...payload.values,text:'不同内容'}},token),409);
  await ok(west.call(itemPath,null,other),404);
  assert.equal((await ok(west.call(intake))).count,0);
  assert.equal((await ok(call(memoryUrl))).items.length,0);
  assert.deepEqual((await ok(call('suggestions?view=counts'))).counts,{});
  const {topics}=await ok(call('suggestions?view=counts&topics=1'));
  assert.equal(topics[1001].observations.count,1);
  assert.doesNotMatch(JSON.stringify([topics,receipt]),/分区|person-source|test-message|test-admin/);
  const {items:[entry]}=await ok(call(intake));
  assert.equal(entry.text,observation.values.text);assert.equal(entry.changed,false);
  await ok(call(decisionPath,acceptItem(entry),token),403);
  const action=acceptItem(entry,{text:'卡在分区补齐。'});
  const decisions=await Promise.all([call(decisionPath,action),call(decisionPath,action)]);
  const a=await ok(decisions[0]);assert.deepEqual(await ok(decisions[1]),a);
  await ok(call(decisionPath,acceptItem(entry)),409);
  const {items}=await ok(call(memoryUrl));
  assert.equal(items.length,1);
  const n=items[0];assert.equal(n.mine,true);assert.equal(n.id,a.memoryId);
  assert.equal(n.origin.kind,'message');assert.equal(n.origin.edited,true);assert.equal(n.origin.id,receipt.id);
  assert.equal(n.kind,'blocker');assert.equal(n.text,action.text);assert.equal(n.segment,null);
  assert.equal((await ok(call('/api/workspace'))).revision,original.revision);
  const receipts=await ok(call(itemPath,null,token));assert.equal(receipts.status,'accepted');
  assert.doesNotMatch(JSON.stringify(receipts),/memoryId|test-admin|分区/);
  const logs=sql("SELECT * FROM audit_events WHERE action='project.memory'");
  assert.equal(logs.length,1);
  assert.doesNotMatch(JSON.stringify([logs,sql('SELECT * FROM project_inbox')]),/分区|person-source|test-message/);
  assert.equal((await ok(call(intake))).count,0);
  await ok(call(memoryUrl,{op:'add',demandVersion:n.demandVersion,text:'伪造来源',eventId:'fake',kind:'progress',origin:n.origin}),400);
});

function inbound(key=crypto.randomUUID()){
  return {...observation,eventId:key,source:{...observation.source,messageRef:key}};
}
test('when the demand changes, accepting requires the new version, explicit review, and preserves the original segment',async t=>{
  const {call,sql}=await inboxSetup(t);
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{sidStart:'2020-01-01',sid:'group-a'})]}));
  const item=inbound();
  const {id}=await ok(call('observations',item,token),201);
  const path='observations/'+id+'/decision';
  const before=(await ok(call(intake))).items[0];
  assert.equal(before.segment,1);
  await ok(call('/api/workspace',{revision:2,changes:[change(1001,{sidStart:'2020-02-01',sid:'group-b',
    segmentHistory:[{number:1,start:'2020-01-01',sid:'group-a',closed:'2020-02-01'}]})]}));
  const after=(await ok(call(intake))).items[0];
  assert.equal(after.changed,true);assert.equal(after.segment,1);
  await ok(call(path,acceptItem(before,{confirmChanged:true})),409);
  await ok(call(path,acceptItem(after)),409);
  assert.equal(sql('SELECT * FROM project_memory').length,0);
  await ok(call(path,acceptItem(after,{confirmChanged:true})));
  const n=(await ok(call(memoryUrl))).items[0];
  assert.equal(n.segment,1);assert.equal(n.recordedSegment,2);
  assert.equal(FlowMemory.statusHint(n,'实验中'),'');
  assert.equal(n.demandVersion,after.demandVersion);assert.equal(n.origin.edited,false);
});
test('ignored, expired, revoked and private excerpts disappear and never become confirmed context',async t=>{
  const {call,db,toggle,sql}=await inboxSetup(t);
  const post=async()=>{await ok(call('observations',inbound(),token),201);return (await ok(call(intake))).items[0];};
  const clear=async()=>{
    assert.equal((await ok(call(intake))).count,0);
    assert.equal(sql('SELECT * FROM project_memory').length,0);
    assert.equal(sql("SELECT * FROM project_inbox WHERE excerpt<>''").length,0);
  };
  const path=i=>'observations/'+i.id+'/decision';
  const ignored=await post(),no={decision:'ignore',demandVersion:ignored.demandVersion};
  await ok(call(path(ignored),no));await ok(call(path(ignored),no));await ok(call(path(ignored),acceptItem(ignored)),409);await clear();
  const expired=await post();
  db.batch([db.prepare("UPDATE project_inbox SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").bind(expired.id)]);
  assert.equal((await ok(call(intake))).count,0);
  await ok(call(path(expired),acceptItem(expired)),410);
  await pruneProjectInbox(db);await clear();
  const revoked=await post();await toggle(false);await toggle();await clear();
  await ok(call(path(revoked),acceptItem(revoked)),404);
  const privateItem=await post();
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{visibility:'private'})]}));
  await clear();await ok(call(path(privateItem),acceptItem(privateItem)),404);
  await ok(call('/api/workspace',{revision:2,changes:[change(1001,{visibility:'workspace'})]}));await clear();
  const dropped=await post();
  await ok(call('/api/workspace',{revision:3,changes:[{c:'demands',k:'1001',v:null}]}));
  await ok(call('/api/workspace',{revision:4,changes:[change(1001)]}));await clear();
  await ok(call(path(dropped),acceptItem(dropped)),404);
});
test('connector revocation between display and commit cannot create a memory entry or audit',async t=>{
  const {call,db,sql}=await inboxSetup(t);
  const {id}=await ok(call('observations',inbound(),token),201);
  const seen=(await ok(call(intake))).items[0];
  const batch=db.batch.bind(db);
  let race=true;
  db.batch=statements=>{
    if(race&&statements.some(s=>s.sql.includes('INSERT INTO project_memory'))){
      race=false;batch([db.prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default'")]);
    }
    return batch(statements);
  };
  const result=await call('observations/'+id+'/decision',acceptItem(seen));
  assert.ok([409,404].includes(result.status));
  assert.equal(race,false);assert.equal(sql('SELECT * FROM project_memory').length,0);
  assert.equal(sql("SELECT * FROM audit_events WHERE action='project.memory'").length,0);
});
test('company agent summaries retain their source and corrections never create status reminders',async t=>{
  const {west:{call},sql}=await inboxSetup(t);
  const body=inbound();
  body.source.kind='agent';body.values={kind:'hypothesis',text:'我怀疑实验已经暂停'};
  const {id}=await ok(call('observations',body,other),201);
  const item=(await ok(call(intake))).items[0];
  assert.equal(item.origin,'agent');assert.equal(item.kind,'hypothesis');
  await ok(call('observations/'+id+'/decision',acceptItem(item)));
  const n=(await ok(call(memoryUrl))).items[0];
  assert.equal(n.origin.kind,'agent');
  assert.deepEqual((await ok(call(memoryUrl+'&view=story&origin=agent&topic=note'))).items.map(r=>r.id),[n.id]);
  assert.deepEqual((await ok(call(memoryUrl+'&view=story&origin=message'))).items,[]);
  const correction={op:'correct',id:n.id,eventId:'fix',baseVersion:1,demandVersion:n.demandVersion,text:'项目已暂停'};
  for(const kind of ['progress','decision','blocker'])await ok(call(memoryUrl,{...correction,kind}),422);
  const changed=(await ok(call(memoryUrl,{...correction,kind:'hypothesis'}))).item;
  assert.deepEqual(changed.origin,n.origin);
  assert.equal(changed.state,'open');
  assert.equal(FlowMemory.statusHint(changed,'实验中'),'');
  const review=(await ok(call(memoryUrl,{op:'verify',id:n.id,eventId:'review',baseVersion:2,
    demandVersion:n.demandVersion,state:'refuted'}))).item;
  assert.deepEqual(review.origin,n.origin);
  assert.equal(review.state,'refuted');
  assert.equal(sql("SELECT * FROM project_memory WHERE company='default'").length,0);
});
test('a role change at review prevents accepting or ignoring, and two managers cannot override one another',async t=>{
  const {db,call,sql}=await inboxSetup(t);
  await ok(call('/api/team-access',{revision:0,operation:{type:'saveMember',id:dev.subject,
    subject:dev.subject,displayName:'项目负责人',roleId:'system:admin',demandIds:[],revenueScopes:[],expiresAt:null}}));
  const {id}=await ok(call('observations',inbound(),token),201);
  const path='observations/'+id+'/decision';
  const item=(await ok(call(intake,null,dev))).items[0];
  const batch=db.batch.bind(db);
  let races=0;
  db.batch=statements=>{
    if(races<2&&statements.some(s=>s.sql.includes('UPDATE project_inbox SET state=?'))){
      races++;
      batch([db.prepare("UPDATE company_access_configs SET revision=revision+1 WHERE company_id='default'")]);
    }
    return batch(statements);
  };
  const ignore={decision:'ignore',demandVersion:item.demandVersion};
  for(const payload of [acceptItem(item),ignore]){
    const res=await call(path,payload,dev);
    assert.ok([409,404].includes(res.status),String(res.status));
    assert.equal((await ok(call(intake))).count,1);
    assert.equal(sql('SELECT * FROM project_memory').length,0);
  }
  assert.equal(races,2);
  const results=await Promise.all([call(path,acceptItem(item),dev),call(path,ignore)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const [p]=sql('SELECT state,excerpt FROM project_inbox WHERE id=?',id);
  const accepted=p.state==='accepted'?1:0;
  assert.equal(p.excerpt,'');
  assert.equal(sql('SELECT * FROM project_memory').length,accepted);
  assert.equal(sql("SELECT * FROM audit_events WHERE action='project.memory'").length,accepted);
  assert.equal((await ok(call(intake))).count,0);
});

async function messageFor(call,kind,text,ago=0,source='message'){
  const body=inbound();
  body.values={kind,text};body.source.kind=source;
  body.source.occurredAt=new Date(Date.now()-ago).toISOString();
  const {id}=await ok(call('observations',body,token),201);
  const item=(await ok(call(intake))).items.find(s=>s.id===id);
  assert.ok(item);
  return {item,path:'observations/'+id+'/decision',body};
}
test('a reviewed group recovery can resolve the prior issue exactly once without another note or exposing the linked thread',async t=>{
  const {call,sql}=await inboxSetup(t);
  const first=await messageFor(call,'blocker','目前卡在点击回传核对',7000);
  const second=await messageFor(call,'progress','点击回传已经恢复',5000);
  const opened=await ok(call(first.path,acceptItem(first.item)));
  const resolution={id:opened.memoryId,version:1};
  const body=acceptItem(second.item,{text:'点击回传已经恢复，核对完成',resolution});
  await ok(call(second.path,body,token),403);
  await ok(call(second.path,body,dev),403);
  await ok(call(second.path,body,{...root,subject:'different-reviewer'}),409);
  await ok(call(second.path,{...body,resolution:{...resolution,source:'fake'}}),422);
  await ok(call(second.path,{...body,resolution:null}),422);
  const [a,b]=await Promise.all([ok(call(second.path,body)),ok(call(second.path,body))]);
  assert.equal(a.memoryId,opened.memoryId);assert.deepEqual(a,b);
  await ok(call(second.path,acceptItem(second.item)),409);
  await ok(call(second.path,{...body,resolution:{...resolution,version:2}}),409);
  const repeated=await ok(call('observations',second.body,token));
  assert.equal(repeated.status,'accepted');
  assert.doesNotMatch(JSON.stringify(repeated),/memoryId|点击|恢复|test-admin/);
  const {items}=await ok(call(memoryUrl));
  assert.equal(items.length,1);
  const n=items[0];
  assert.equal(n.id,resolution.id);assert.equal(n.version,2);assert.equal(n.op,'verify');assert.equal(n.state,'resolved');
  assert.equal(n.text,first.item.text);assert.equal(n.origin.id,first.item.id);
  assert.equal(n.result,body.text);assert.equal(n.verificationOrigin.kind,'message');
  assert.equal(n.verificationOrigin.id,second.item.id);assert.ok(n.verificationOrigin.edited);
  assert.equal(n.verificationOrigin.at,second.item.occurredAt);assert.equal(n.mine,true);
  const history=await ok(call(memoryUrl+'&history='+n.id));
  assert.equal(history.items[1].state,'open');assert.equal(history.items[1].verificationOrigin,undefined);
  assert.equal((await ok(call('/api/workspace'))).revision,1);
  assert.equal((await ok(call(intake))).count,0);
  assert.equal(sql("SELECT * FROM audit_events WHERE action='project.memory'").length,2);
  assert.doesNotMatch(JSON.stringify([sql('SELECT * FROM audit_events'),sql('SELECT * FROM project_inbox')]),/回传|核对完成/);
  await ok(call(memoryUrl,{op:'reopen',eventId:'reopen',demandVersion:n.demandVersion,id:n.id,baseVersion:2}));
  assert.equal((await ok(call(memoryUrl))).items[0].verificationOrigin,undefined);
  await ok(call(second.path,body));
  assert.equal((await ok(call(memoryUrl))).items[0].version,3);
});
test('old, tentative, foreign, edited-away and non-message resolutions leave both records untouched',async t=>{
  const {call,west}=await inboxSetup(t);
  const save=async call=>{
    const version=(await ok(call(memoryUrl))).version;
    return (await ok(call(memoryUrl,{op:'add',kind:'blocker',eventId:crypto.randomUUID(),demandVersion:version,text:'目前卡在点击回传延迟'}))).item;
  };
  const primary=await save(call),other=await save(west.call),resolution={id:primary.id,version:1};
  for(const [kind,text,ago,source,status] of [
    ['progress','点击回传已经恢复',60000,'message',409],
    ['progress','点击回传没有恢复',0,'message',422],
    ['progress','点击回传可能已恢复',0,'message',422],
    ['progress','签名权限已恢复',0,'message',409],
    ['progress','点击回传已恢复',0,'system',422],
    ['hypothesis','点击回传已恢复',0,'agent',422],
    ['decision','点击回传已恢复',0,'message',422]
  ]){
    const {path,item}=await messageFor(call,kind,text,ago,source);
    await ok(call(path,acceptItem(item,{kind:'progress',text:'点击回传已恢复',resolution})),status);
  }
  const {path,item}=await messageFor(call,'progress','点击回传已恢复');
  await ok(call(path,acceptItem(item,{text:'签名权限已恢复',resolution})),409);
  await ok(call(path,acceptItem(item,{text:'还没有恢复',resolution})),422);
  await ok(call(path,acceptItem(item,{resolution:{...resolution,id:other.id}})),409);
  await ok(call(path,acceptItem(item,{resolution:{...resolution,version:0}})),422);
  await ok(call(path,acceptItem(item,{resolution,kind:'decision'})),422);
  await ok(call(path,{decision:'ignore',demandVersion:item.demandVersion,resolution}),422);
  assert.equal((await ok(call(intake))).count,8);
  assert.deepEqual((await ok(call(memoryUrl))).items,[primary]);
  await ok(call(memoryUrl,{op:'correct',eventId:'edit',id:primary.id,baseVersion:1,kind:'blocker',
    text:'重新核对点击回传分区',demandVersion:primary.demandVersion}));
  await ok(call(path,acceptItem(item,{resolution})),409);
  assert.equal((await ok(call(memoryUrl))).items[0].state,'open');
  assert.equal((await ok(call(intake))).count,8);
  await ok(call(path,acceptItem(item)));
  assert.equal((await ok(call(memoryUrl))).items.length,2);
});
test('a message in a closed segment cannot resolve an earlier issue even after confirming the configuration change',async t=>{
  const {call}=await inboxSetup(t);
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{sidStart:'2020-01-01',sid:'group-a'})]}));
  const a=await messageFor(call,'blocker','卡在分区补齐',7000);
  const b=await messageFor(call,'progress','分区已补齐',5000);
  const {memoryId}=await ok(call(a.path,acceptItem(a.item)));
  await ok(call('/api/workspace',{revision:2,changes:[change(1001,{sidStart:'2020-02-01',sid:'group-b',
    segmentHistory:[{number:1,start:'2020-01-01',sid:'group-a',closed:'2020-02-01'}]})]}));
  const msg=(await ok(call(intake))).items[0];
  const resolution={id:memoryId,version:1};
  await ok(call(b.path,acceptItem(msg,{confirmChanged:true,resolution})),409);
  const c=await messageFor(call,'progress','分区已补齐');
  await ok(call(c.path,acceptItem(c.item,{resolution})),409);
  assert.equal((await ok(call(memoryUrl))).items[0].state,'open');
  assert.equal((await ok(call(intake))).count,2);
});

test('only reviewers see a matching visible edition, not connectors, other companies, or unrelated kinds',async t=>{
  const {call,west,sql}=await inboxSetup(t);
  const text='试验阶段保留基线和当前素材分层';
  const a=await messageFor(call,'decision',text,8000);
  const first=await ok(call(a.path,acceptItem(a.item)));
  const b=await messageFor(call,'decision',text+'。',5000);
  assert.equal(b.item.related.id,first.memoryId);
  assert.equal(b.item.related.source,'群消息');
  assert.equal(b.item.related.version,1);
  assert.doesNotMatch(JSON.stringify(b.item.related),/素材|author|actor|label|subject|eventId|quote|text/);
  assert.equal((await messageFor(call,'progress',text,5000)).item.related,undefined);
  await ok(west.call('observations',{...inbound(),values:{kind:'decision',text}},other),201);
  assert.equal((await ok(west.call(intake))).items[0].related,undefined);
  await ok(call(intake,null,token),403);
  const receipt=await ok(call('observations',b.body,token));
  assert.equal(receipt.status,'pending');
  assert.doesNotMatch(JSON.stringify(receipt),/related|memoryId|群消息|素材/);
  await ok(call(memoryUrl,{op:'withdraw',demandVersion:b.item.demandVersion,id:first.memoryId,eventId:'hidden-now',baseVersion:1}));
  const listed=await ok(call(intake));
  assert.equal(listed.items.find(n=>n.id===b.item.id).related,undefined);
  assert.equal(sql('SELECT * FROM project_memory').length,2);
});

test('a confirmed later IM decision supersedes exactly one owned edition, preserving the receipt, reason, and distinct source clocks',async t=>{
  const {call,sql}=await inboxSetup(t);
  const first=await messageFor(call,'decision','优先验证素材，延后分层方案',60000);
  const second=await messageFor(call,'decision','本轮优先分层，再核对素材',30000);
  const original=await ok(call(first.path,acceptItem(first.item)));
  const replacement={id:original.memoryId,version:1,reason:'完整日的分层数据已经到齐'};
  const action=acceptItem(second.item,{replacement,text:'本轮先核对分层，再核对素材'});
  const before=await ok(call('/api/workspace'));
  await ok(call(second.path,action,token),403);
  await ok(call(second.path,action,dev),403);
  await ok(call(second.path,action,{...root,subject:'different-reviewer'}),409);
  for(const extra of [{resolution:replacement},{kind:'progress'},{replacement:null},{replacement:{...replacement,version:0}},
    {replacement:{...replacement,reason:7}},{replacement:{...replacement,reason:'x'.repeat(2001)}},
    {replacement:{...replacement,origin:'agent'}},{replacement:{...replacement,id:'bad id'}}])
    await ok(call(second.path,{...action,...extra}),422);
  await ok(call(second.path,acceptItem(second.item,{text:first.item.text,replacement})),422);
  const [a,b]=await Promise.all([ok(call(second.path,action)),ok(call(second.path,action))]);
  assert.deepEqual(a,b);assert.equal(a.memoryId,original.memoryId);
  await ok(call(second.path,acceptItem(second.item)),409);
  await ok(call(second.path,{...action,replacement:{...replacement,reason:'替换理由'}}),409);
  const receipt=await ok(call('observations',second.body,token));
  assert.equal(receipt.status,'accepted');
  assert.doesNotMatch(JSON.stringify(receipt),/memoryId|分层|素材|替换|test-admin|reason|version/);
  const {items,heads}=await ok(call(memoryUrl));
  assert.equal(items.length,1);assert.equal(heads.length,1);
  const n=items[0];
  assert.equal(n.op,'supersede');assert.equal(n.kind,'decision');assert.equal(n.id,replacement.id);
  assert.deepEqual(n.previousDecision,{version:1,segment:null});assert.equal(n.version,2);
  assert.equal(n.text,action.text);assert.equal(n.reason,replacement.reason);
  assert.equal(n.origin.kind,'message');assert.equal(n.origin.id,second.item.id);
  assert.equal(n.origin.at,second.item.occurredAt);assert.equal(n.origin.edited,true);
  assert.equal(n.decisionAt,n.at);assert.equal(n.verificationOrigin,undefined);
  const story=await ok(call(memoryUrl+'&view=story'));
  assert.equal(story.items.length,2);assert.equal(story.items[1].replacedBy,2);
  assert.deepEqual((await ok(call(memoryUrl+'&view=story&origin=message&topic=decision&stage=none'))).items,story.items);
  assert.deepEqual((await ok(call(memoryUrl+'&view=story&origin=message&topic=note'))).items,[]);
  assert.equal(story.items[1].origin.id,first.item.id);assert.equal(story.items[1].text,first.item.text);
  assert.equal((await ok(call(intake))).count,0);
  assert.deepEqual(await ok(call('/api/workspace')),before);
  const audit=sql("SELECT * FROM audit_events WHERE action='project.memory'");
  assert.equal(audit.length,2);
  assert.doesNotMatch(JSON.stringify([audit,sql('SELECT * FROM project_inbox')]),/核对素材|优先验证|分层数据/);
  const correct={op:'correct',baseVersion:2,id:n.id,kind:'decision',eventId:'fix2',text:'下一轮核对素材',demandVersion:n.demandVersion};
  await ok(call(memoryUrl,correct));
  await ok(call(second.path,action));
  const edited=(await ok(call(memoryUrl))).items[0];
  assert.equal(edited.version,3);assert.equal(edited.decisionAt,n.decisionAt);assert.deepEqual(edited.origin,n.origin);
});
test('unconfirmed IM updates reject stale decisions, earlier events, mislabelled channels and concurrent replacements without falling back to a new note',async t=>{
  const {call,west}=await inboxSetup(t);
  const save=async client=>{
    const demandVersion=(await ok(client(memoryUrl))).version;
    return (await ok(client(memoryUrl,{op:'add',kind:'decision',eventId:crypto.randomUUID(),demandVersion,text:'保留策略 A'}))).item;
  };
  const note=await save(call),foreign=await save(west.call),replacement={id:note.id,version:1};
  const old=await messageFor(call,'decision','改为策略 B',61000);
  await ok(call(old.path,acceptItem(old.item,{replacement})),409);
  for(const [kind,source] of [['progress','message'],['decision','system'],['hypothesis','agent']]){
    const extra=await messageFor(call,kind,'改为策略 C',0,source);
    await ok(call(extra.path,acceptItem(extra.item,{replacement,kind:'decision'})),422);
  }
  const one=await messageFor(call,'decision','本轮改成只看完整日');
  const two=await messageFor(call,'decision','本轮优先核对转化');
  await ok(call(one.path,acceptItem(one.item,{replacement:{id:foreign.id,version:1}})),409);
  await ok(call(one.path,acceptItem(one.item,{replacement:{...replacement,version:2}})),409);
  await ok(call(one.path,{decision:'ignore',demandVersion:one.item.demandVersion,replacement}),422);
  const results=await Promise.all([one,two].map(m=>call(m.path,acceptItem(m.item,{replacement}))));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const list=await ok(call(memoryUrl));
  assert.equal(list.items.length,1);assert.equal(list.items[0].version,2);
  assert.equal((await ok(call(intake))).count,5);
  const stale=await messageFor(call,'decision','调整后先核对点击');
  await ok(call(memoryUrl,{op:'withdraw',eventId:'gone',id:note.id,baseVersion:2,demandVersion:note.demandVersion}));
  await ok(call(stale.path,acceptItem(stale.item,{replacement:{id:note.id,version:2}})),409);
  assert.deepEqual((await ok(call(memoryUrl))).items,[]);
});
test('current group decision may explicitly replace an earlier segment, but a delayed message from that segment may not',async t=>{
  const {call}=await inboxSetup(t);
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{sidStart:'2020-01-01',sid:'group-a'})]}));
  const a=await messageFor(call,'decision','下周复核分组',60000);
  const late=await messageFor(call,'decision','第一段只看测试版位',40000);
  const {memoryId}=await ok(call(a.path,acceptItem(a.item)));
  const replacement={id:memoryId,version:1};
  await ok(call('/api/workspace',{revision:2,changes:[change(1001,{sidStart:'2020-02-01',sid:'group-b',
    segmentHistory:[{number:1,start:'2020-01-01',sid:'group-a',closed:'2020-02-01'}]})]}));
  const saved=(await ok(call(intake))).items[0];
  assert.equal(saved.changed,true);
  await ok(call(late.path,acceptItem(saved,{replacement,confirmChanged:true})),409);
  const current=await messageFor(call,'decision','已切段，改为核对全量版位');
  await ok(call(current.path,acceptItem(current.item,{replacement})));
  const n=(await ok(call(memoryUrl))).items[0];
  assert.equal(n.id,memoryId);assert.equal(n.segment,2);assert.equal(n.previousDecision.segment,1);
  assert.equal(n.origin.id,current.item.id);assert.equal(n.reason,'');
  assert.equal((await ok(call('/api/workspace'))).revision,3);
});

test('a project queue count separates message, system and agent without snippets, filters before pagination and observes revocation',async t=>{
  const {call,west,toggle}=await inboxSetup(t);
  const route='suggestions?view=counts&topics=1&origins=1&demandId=1001';
  const extra=inbound();
  extra.values={kind:'decision',text:'另一个空间不同的群决定'};
  const foreign=await ok(west.call('observations',extra,other),201);
  for(let i=0;i<21;i++)await ok(call('observations',{...inbound(),values:{kind:'progress',text:'请核对覆盖 '+i}},token),201);
  const model=inbound();
  model.values={kind:'hypothesis',text:'绝不能出现在统计中的推测'};model.source.kind='agent';
  const {id}=await ok(call('observations',model,token),201);
  const system=inbound();
  system.values={kind:'progress',text:'测试系统信号'};system.source.kind='system';
  await ok(call('observations',system,token),201);
  const stats=await ok(call(route)),counts=stats.topics[1001].observations;
  assert.equal(counts.count,23);assert.equal(counts.changed,0);
  assert.deepEqual(counts.origins,{message:{count:21,changed:0},agent:{count:1,changed:0},system:{count:1,changed:0}});
  assert.deepEqual(stats.items,[]);
  assert.doesNotMatch(JSON.stringify(stats),/绝不能|核对覆盖|测试系统|群决定|conversationRef|sender|sourceKey|token|label/);
  assert.ok(!JSON.stringify(stats).includes(id));
  assert.equal((await ok(call(route.replace('&origins=1','')))).topics[1001].observations.origins,undefined);
  assert.equal((await ok(call(route.replace('&demandId=1001','')))).topics[1001].observations.origins,undefined);
  const single=await ok(call(intake+'&origin=agent'));
  assert.deepEqual(single.items.map(n=>n.id),[id]);assert.equal(single.count,1);
  const first=await ok(call(intake+'&origin=message'));
  assert.equal(first.items.length,20);assert.equal(first.count,21);
  assert.ok(first.items.every(n=>n.origin==='message'&&n.id!==foreign.id));
  assert.equal((await ok(west.call(route))).topics[1001].observations.count,1);
  for(const v of ['','all','random','message&origin=system'])await ok(call(intake+'&origin='+v),422);
  for(const target of [route,intake+'&origin=agent']){
    await ok(call(target,undefined,token),403);await ok(call(target,undefined,dev),403);
  }
  await ok(call('/api/workspace',{revision:1,changes:[change(1001,{title:'已更新项目'})]}));
  assert.equal((await ok(call(route))).topics[1001].observations.origins.agent.changed,1);
  await toggle(false);
  assert.deepEqual((await ok(call(route))).topics,{});
  assert.equal((await ok(call(intake+'&origin=message'))).count,0);
});

test('an external channel cannot attach a human project-memory reference or read its workspace provenance',async t=>{
  const {call}=await expanded(t);
  const status=fromChat('AD-1001 需求状态改为暂停','ext-only');
  await ok(call('suggestions',{...status,memory:{id:'any',version:1}},token),422);
  const receipt=await ok(call('suggestions',status,token),201);
  assert.equal(receipt.source,undefined);
  assert.equal(receipt.memoryStatus,undefined);
  const view=await ok(call('suggestions/'+receipt.id));
  assert.equal(view.source.kind,'message');
  assert.equal(view.source.memory,undefined);
});
