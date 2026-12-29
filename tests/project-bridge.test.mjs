import test from 'node:test';
import assert from 'node:assert/strict';
import {disclosureText} from './disclosure-text.mjs';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {agentApi} from '../server/agent.mjs';
import {agentExperimentWindow} from '../server/experiment-sources.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {verifiedInfoflowReceiver} from '../adapters/infoflow/bridge.mjs';

const root={owner:true,issuer:'sites',subject:'admin'},member={issuer:'sites',subject:'reader'};
const url='https://workspace.example',prefix='/api/agent/v1/';
const tokens=['first','second','inbox','context'].map(id=>id.repeat(8));
const actions=['project.context.read','project.sid.read','project.materials.read','project.memory.read','analysis.submit','memory.propose'];
const now=()=>new Date(Date.now()-10000).toISOString();
const row={id:1001,title:'推荐卡排序',owner:'',cat:'广告体验',priority:'P1 高',state:'实验中',analysisMetric:'deep',
  created:'2020-11-01',updated:'2020-11-19',logs:[],sidStart:'2020-11-18',expStart:'2020-11-19',launchDate:'2020-11-19',
  placements:['推荐卡','搜索卡'],prdUrl:'https://docs.example/guide',
  projectDocs:[{id:'guide',kind:'方案',title:'分流说明',body:'仅限工作台正文',updated:'2020-11-18T08:00:00Z',version:1}],
  experimentArms:[{role:'treatment',name:'实验组',sid:'sample-b2、sample-b1',share:30,strategy:'内部策略'},
    {role:'control',name:'基线',sid:'sample-a',share:70,strategy:'内部策略'}]};
const change=(v,id=v.id)=>({c:'demands',k:String(id),v});
async function read(p,status=200){
  const r=await p,b=await r.json();assert.equal(r.status,status,JSON.stringify(b).slice(0,230));return b;
}
async function host(t,extra=[]){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  const apps=tokens.map((token,i)=>({company:i===1?'west':'default',id:'app-'+i,label:'模拟分析 '+i,token,
    demandIds:['1001','1002','1003','1004','1005'],actions:i===2?['memory.propose']:i===3?['project.context.read']:actions}));
  apps.push(...extra);
  const env={FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)};
  const sql=(q,...args)=>db.prepare(q).bind(...args).all().results;
  const send=(u,init)=>agentApi(new Request(u,init),db,env);
  function tenant(company){
    const call=(path,body,who=root)=>{
      const u=new URL(path.startsWith('/')?path:prefix+path,url);
      u.searchParams.set('company',company);
      const app=typeof who==='string',options={method:body?'POST':'GET',headers:{'content-type':'application/json',
        ...(app?{authorization:'Bearer '+who}:{})},body:body&&JSON.stringify(body)};
      return app?send(u,options):workbenchApi(new Request(u,options),db,env,'',who);
    };
    const toggle=async(id,enabled=true)=>{
      const {generation}=(await read(call('connectors'))).connectors.find(a=>a.id===id);
      await read(call('connectors',{connector:id,enabled,generation}));
    };
    const write=(revision,...changes)=>read(call('/api/workspace',{revision,changes}));
    const client=projectClient({company,url,token:tokens[company==='default'?0:1]},send);
    return {call,toggle,write,client};
  }
  for(const company of ['default','west']){
    const {write,toggle}=tenant(company);
    await write(0,change({...row,title:company==='default'?row.title:'西区实验'}),change({...row,id:1002,visibility:'private'}),
      change({...row,id:1003,archived:true}),change({...row,id:1004,state:'已结束'}),change({...row,id:1005,state:'待排期',experimentArms:undefined}),
      change({...row,id:1006}));
    for(const app of apps.filter(a=>a.company===company))await toggle(app.id);
  }
  return {...tenant('default'),west:tenant('west'),env,db,sql,send};
}
function analysis({experiment:e},id='demo-analysis'){
  return {schemaVersion:1,analysisId:id,demandId:'1001',segment:e.segment,configVersion:e.configVersion,generatedAt:now(),
    skill:{id:'lead-quality',version:'1.0.0'},scope:{startDate:'2020-11-20',endDate:'2020-11-22',excludedDates:[],
      placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean'},
    provenance:{provider:'warehouse',jobRef:'example-901',coverage:'complete',dataThrough:'2020-11-22'},
    facts:[{key:'valid',label:'有效率',unit:'%',values:{'arm-1':0,'arm-2':23.1}},
      {key:'valid',label:'有效率',unit:'%',aggregation:'pooled_weighted',values:{'arm-1':0,'arm-2':22}}],
    qualityChecks:[{key:'unlinked',label:'未关联',value:3,unit:'条',status:'review'}],
    inferences:['结果可能受覆盖差异影响'],limitations:['三条未关联'],recommendations:['核验关联关系']};
}
const list='analysis-results?ids=1001,1002,1003,1004,1006',history='analysis-results?demandId=1001';
test('project discovery is explicit, company-scoped and excludes private, archived and finished records',async t=>{
  const {call,client,west}=await host(t);
  assert.deepEqual((await client.capabilities()).actions,actions);
  const items=await Array.fromAsync(client.projects());
  assert.deepEqual(items,[{demandId:'1001',title:row.title,state:'实验中'}]);
  assert.equal((await Array.fromAsync(client.projects(null))).length,2);
  assert.equal((await west.client.context('1001')).project.title,'西区实验');
  const info=await client.context('1001'),exp=info.experiment;
  assert.equal(info.company,'default');assert.equal(info.project.primaryMetric,'deep');
  assert.equal(exp.ordinary.startDate,'2020-11-20');assert.equal(exp.segment,1);
  assert.deepEqual(exp.arms.map(a=>[a.id,a.sids,a.plannedPercent]),[['arm-1',['sample-a'],70],['arm-2',['sample-b1','sample-b2'],30]]);
  assert.equal(info.materials.contentRead,false);assert.equal(info.materials.prdUrl,row.prdUrl);
  assert.equal(info.materials.documents[0].version,1);
  assert.doesNotMatch(JSON.stringify(info),/仅限工作台正文|内部策略|owner|member|token|sidDaily/);
  for(const id of ['1002','1003','1004','1006','1011'])await assert.rejects(client.context(id),{status:404});
  assert.equal((await client.context('1005')).experiment,null);
  const reduced=await read(call('projects/1001/context',null,tokens[3]));
  assert.doesNotMatch(JSON.stringify(reduced),/\bsids\b|sample-|materials|memory|docs\.example/i);
  await read(call('projects',null,tokens[2]),403);
  await read(call('projects/1001/context'),403);
  await read(call('projects?state=实验中&page=0',null,tokens[0]),422);
  await read(west.call('projects',null,tokens[0]),401);
  await read(call('analysis-results',analysis(info),tokens[3]),403);
  await read(call('analysis-results',analysis(info)),403);
  await read(call(history,null,member),403);
  await read(call(history,null,tokens[0]),403);
});
test('analysis is a deduplicated independent receipt, complete zeroes, audit and ordered history survive late delivery',async t=>{
  const {client,call,west,sql}=await host(t);
  const info=await client.context('1001'),body=analysis(info);
  const before=await read(call('/api/workspace'));
  const [one,two]=await Promise.all([client.analysis(info,body),client.analysis(info,body)]);
  assert.equal(one.id,two.id);assert.notEqual(one.replayed,two.replayed);
  assert.equal((await read(call('analysis-results',Object.fromEntries(Object.entries(body).reverse()),tokens[0]))).id,one.id);
  await read(call('analysis-results',{...body,recommendations:[]},tokens[0]),409);
  await read(west.call('analysis-results',body,tokens[1]),409);
  const late={...body,analysisId:'earlier',generatedAt:new Date(Date.now()-900000).toISOString()};
  await client.analysis(info,late);
  const summary=await read(call(list));
  assert.equal(summary.items.length,1);assert.equal(summary.items[0].id,one.id);
  const [a,b]=(await read(call(history))).items;
  assert.equal(a.analysisId,body.analysisId);assert.equal(a.coveredDays,3);
  assert.equal(a.facts[0].values['arm-1'],0);assert.equal(a.facts[1].aggregation,'pooled_weighted');
  assert.equal(b.analysisId,late.analysisId);
  assert.doesNotMatch(JSON.stringify(a),/sample-b|sample-a|内部策略|仅限工作台正文|docs\.example/);
  assert.equal((await read(west.call(list))).items.length,0);
  assert.deepEqual((await read(call('/api/workspace'))).demands,before.demands);
  assert.equal((await read(call('/api/workspace'))).revision,before.revision);
  assert.equal(sql('SELECT count(*) n FROM experiment_runs')[0].n,0);
  assert.equal(sql('SELECT count(*) n FROM project_memory')[0].n,0);
  assert.ok((await read(call('connectors'))).connectors[0].lastReceived);
});

test('no mixed scopes, imaginary zeroes or overclaims of complete data; local checks never replace the server fence',async t=>{
  const {client,call}=await host(t);
  const info=await client.context('1001'),body=analysis(info);
  for(const bad of [{extra:'x'},{skill:{...body.skill,sql:'raw'}},{provenance:{...body.provenance,token:'unsafe'}},
    {provenance:{...body.provenance,dataThrough:null}},{provenance:{...body.provenance,coverage:'pending'}},
    {scope:{...body.scope,placements:['未授权版位']}},{scope:{...body.scope,armIds:['arm-1','arm-3']}},
    {scope:{...body.scope,armIds:['arm-2']}},{scope:{...body.scope,startDate:'2020-11-19'}},
    {scope:{...body.scope,excludedDates:['2020-11-18']}},{scope:{...body.scope,endDate:'2099-01-01'}},
    {facts:[{...body.facts[0],values:{'arm-1':'0','arm-2':30}}]},{facts:[{...body.facts[0],values:{'arm-1':30}}]},
    {facts:[{...body.facts[0],values:{'arm-1':null,'arm-2':30}}],limitations:[]},
    {facts:[]},{inferences:'未分开'},{generatedAt:'2020-11-22 00:00:00'}]){
    await read(call('analysis-results',{...body,...bad},tokens[0]),422);
  }
  await read(call('analysis-results',{...body,generatedAt:'2020-11-24T01:00:00Z'},tokens[0]),410);
  const partial={...body,provenance:{...body.provenance,coverage:'partial',dataThrough:'2020-11-21'}};
  await read(call('analysis-results',partial,tokens[0]),422);
  await client.analysis(info,{...partial,scope:{...body.scope,coveredDates:['2020-11-20','2020-11-21']}});
  assert.equal((await read(call(list))).items[0].coveredDays,2);
  const pending={...body,analysisId:'later',provenance:{...body.provenance,coverage:'pending',dataThrough:null},
    facts:[],qualityChecks:[],inferences:[],limitations:['尚未完成行数检查'],generatedAt:new Date().toISOString()};
  await read(call('analysis-results',{...pending,facts:body.facts},tokens[0]),422);
  await read(call('analysis-results',{...pending,limitations:[]},tokens[0]),422);
  await client.analysis(info,pending);
  assert.equal((await read(call(list))).items[0].facts.length,0);
  assert.equal((await read(call(history))).items.length,2);
});
test('a project edit blocks stale submissions; only an actual scope change retires an existing analysis, even A to B to A',async t=>{
  const {call,client,write,toggle,sql}=await host(t);
  const info=await client.context('1001'),body=analysis(info);
  await client.analysis(info,body);
  await write(1,change({...row,title:'改标题',prdUrl:'https://docs.example/?ticket=secret'}));
  assert.equal((await read(call(list))).items.length,1);
  const fresh=await client.context('1001');assert.equal(fresh.materials.prdUrl,null);
  await read(call('analysis-results',{...body,analysisId:'late'},tokens[0]),409);
  const moved={...row,experimentArms:row.experimentArms.map((a,i)=>({...a,share:i?65:35}))};
  await write(2,change(moved));await write(3,change(row));
  assert.equal((await read(call(list))).items.length,0);
  assert.equal((await read(call(history))).items[0].historical,true);
  await read(call('analysis-results',analysis(fresh,'moved'),tokens[0]),409);
  const current=await client.context('1001');
  await client.analysis(current,analysis(current,'replacement'));
  await toggle('app-0',false);
  assert.equal((await read(call(history))).items.length,0);
  assert.equal(sql('SELECT count(*) n FROM project_analysis WHERE superseded=0')[0].n,0);
  await assert.rejects(client.context('1001'),{status:401});
  await toggle('app-0');
  await read(call('analysis-results',analysis(current,'after-toggle'),tokens[0]),409);
  assert.deepEqual((await read(call(history))).items.map(r=>r.historical),[true,true]);
  assert.equal((await read(call(list))).items.length,0);
});
test('private transitions, company guards and ID reuse never expose previous analyses',async t=>{
  const h=await host(t);
  for(const [i,{client,write,call}] of [h,h.west].entries()){
    const c=await client.context('1001');await client.analysis(c,analysis(c));
    if(i)await write(1,change(null,1001));
    else await write(1,change({...row,visibility:'private'}));
    await assert.rejects(client.context('1001'),{status:404});
    assert.equal((await read(call(history))).items.length,0);
    await write(2,change(row));
    assert.equal((await read(call(history))).items.length,0);
  }
});
test('the same experiment projection honors DID pre-days, launch, inheritance, switch days and Beijing midnight',()=>{
  const when=Date.parse('2020-11-24T16:00:00Z');
  const exp=agentExperimentWindow({...row,didWindows:[{experimentId:'',metric:'消耗',unit:'元',
    start:'2020-11-12',intervention:'2020-11-18',end:'2020-11-23',baselineScope:'same-sids'}]},when);
  assert.equal(exp.did.startDate,'2020-11-12');assert.equal(exp.did.baselineEnd,'2020-11-17');
  assert.equal(exp.ordinary.startDate,'2020-11-20');assert.equal(exp.ordinary.endDate,'2020-11-24');
  const next=agentExperimentWindow({...row,segmentHistory:[{}],sidStart:'2020-11-22',
    expStartMode:'inherit',priorSwitchDays:['2020-11-18']},when-1);
  assert.equal(next.segment,2);
  assert.deepEqual(next.ordinary,{startDate:'2020-11-20',endDate:'2020-11-23',excludedDates:['2020-11-18','2020-11-22']});
});
test('explicit material and InfoFlow inputs share a human-only inbox; only accepted live notes leave authorized context',async t=>{
  const {client,send,call}=await host(t);
  const source={demandId:'1001',type:'comment',sourceId:'raw-doc-id',version:'9007199254740993',occurredAt:now(),summary:'批注建议复核分母'};
  const a=await client.observation(source);
  assert.equal(a.id,(await client.observation(source)).id);
  await assert.rejects(client.observation({...source,summary:'另一句话'}),{status:409});
  const log=[],receiver=verifiedInfoflowReceiver({url,company:'default',token:tokens[2],botId:'77',
    groups:[{id:'90',senders:['31'],observations:true}]},send,s=>log.push(s));
  const msg={groupid:90,message:{header:{fromuserid:'31',servertime:Date.now(),msgtype:'MIXED',messageid:'9007199254740993'},
    body:[{type:'AT',robotid:77},{type:'TEXT',content:'AD-1001 记阻塞 归因分区延迟'}]}};
  await receiver(msg);await receiver(msg);
  assert.equal(log[0],'proposed');
  assert.deepEqual((await client.context('1001')).memory,[]);
  const pending=await read(call('observations?demandId=1001'));
  assert.equal(pending.count,2);assert.doesNotMatch(JSON.stringify(pending),/raw-doc-id|9007199254740993/);
  const item=pending.items.find(i=>i.id===a.id);
  assert.equal(item.kind,'hypothesis');
  const path='observations/'+item.id+'/decision';
  const decision={decision:'accept',text:item.text,kind:'hypothesis',demandVersion:item.demandVersion};
  await read(call(path,{...decision,kind:'progress'}),422);
  await read(call(path,decision));
  const notes=(await client.context('1001')).memory;
  assert.equal(notes.length,1);assert.equal(notes[0].kind,'hypothesis');
  assert.equal(notes[0].text,item.text);
  assert.doesNotMatch(JSON.stringify(notes),/归因分区|raw-doc-id|9007199254740993/);
  await read(call('/api/project-memory?id=1001',{eventId:'withdraw',op:'withdraw',id:notes[0].id,
    baseVersion:notes[0].version,demandVersion:item.demandVersion}));
  assert.deepEqual((await client.context('1001')).memory,[]);
});

test('switching a live segment rejects delayed work and keeps a labeled history; a later reconnect cannot revive it',async t=>{
  const {client,call,write}=await host(t),initial=await client.context('1001');
  const original=analysis(initial);
  await client.analysis(initial,original);
  const changed={...row,sidStart:'2020-11-23',expStart:'2020-11-24',
    experimentArms:row.experimentArms.map(a=>a.role==='control'?a:{...a,sid:'updated-group'}),
    segmentHistory:[{number:1,start:row.sidStart,closed:'2020-11-23',sid:'sample-b1'}]};
  await write(1,change(changed));
  const next=await client.context('1001');
  assert.equal(next.experiment.segment,2);
  assert.equal(next.experiment.ordinary.startDate,'2020-11-24');
  await read(call('analysis-results',{...original,analysisId:'late'},tokens[0]),409);
  assert.equal((await read(call(list))).items.length,0);
  const fresh=analysis(next,'current');
  await read(call('analysis-results',fresh,tokens[0]),422);
  fresh.scope.startDate=fresh.scope.endDate=fresh.provenance.dataThrough='2020-11-24';
  await client.analysis(next,fresh);
  const items=(await read(call(history))).items;
  assert.deepEqual(items.map(x=>[x.segment,x.historical]),[[2,false],[1,true]]);
  assert.equal((await read(call(list))).items[0].configVersion,next.experiment.configVersion);
});
test('the final write fences a simultaneous revocation, and the client refuses redirected or invalid endpoints',async t=>{
  const {db,sql,call,client}=await host(t),data=analysis(await client.context('1001'));
  const batch=db.batch.bind(db);
  let raced=false;
  t.mock.method(db,'batch',statements=>{
    if(!raced&&statements.some(s=>s.sql.includes('INSERT INTO project_analysis'))){
      raced=true;
      batch([db.prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='app-0'")]);
    }
    return batch(statements);
  });
  await read(call('analysis-results',data,tokens[0]),409);
  assert.ok(raced);assert.equal(sql('SELECT count(*) n FROM project_analysis')[0].n,0);
  const options={token:tokens[0],company:'default'};
  for(const bad of ['http://example.invalid','https://u@host.example','https://host.example/?key=a','https://host.example/sub']){
    assert.throws(()=>projectClient({...options,url:bad}));
  }
  const safe=projectClient({...options,url},async(u,o)=>{
    assert.equal(u.origin,url);assert.equal(o.redirect,'error');return Response.json({},{status:302});
  });
  await assert.rejects(safe.context('1001'),{status:302});
  await assert.rejects(safe.observation({type:'meeting',demandId:'1001',sourceId:9007199254740992,version:'1',occurredAt:now(),summary:'测试'}));
});

const readingApp={company:'default',id:'analysis-reader',label:'跨应用只读',token:'r'.repeat(48),
  demandIds:['1001','1002','1003','1004'],actions:['project.context.read','project.analysis.read']};
const reader=h=>projectClient({...readingApp,url},h.send);
const questions='analysis-results?view=questions&demandId=1001';
const question=(id,label=id)=>({id,label});
const ready=(info,id,q)=>({...analysis(info,id),...(q?{question:q}:{}),qualityChecks:[],limitations:[]});
const waiting=b=>({...b,facts:[],qualityChecks:[],inferences:[],limitations:['等待数据分区'],
  provenance:{...b.provenance,coverage:'pending',dataThrough:null}});
test('independent analysis questions coexist, preserve old v1 input, and never copy previous figures into a waiting attempt',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  const submit=b=>h.client.analysis(info,b);
  const first=ready(info,'a1',question('growth','收入是否增长'));
  const generatedAt=first.generatedAt;
  const a=await submit(first);
  const q=await r.questions('1001');
  assert.equal(q.items[0].status,'ready');assert.equal(q.items[0].latestValidResult.id,a.id);
  assert.equal(q.items[0].latestAttempt.facts[0].values['arm-1'],0);
  const b=await submit({...waiting(first),analysisId:'a2',question:question('growth','收入变化'),scope:{
    ...first.scope,placements:first.scope.placements.toReversed(),armIds:first.scope.armIds.toReversed()}});
  await submit({...first,analysisId:'b1',question:question('validity','有效率能否复现')});
  await submit({...analysis(info,'c1'),generatedAt,question:question('quality','关联是否正常')});
  await submit({...first,analysisId:'a0',generatedAt:new Date(Date.parse(generatedAt)-5000).toISOString()});
  const latest=(await r.questions('1001')).items;
  assert.deepEqual(latest.map(x=>[x.question.id,x.status]),[['quality','needs_review'],['validity','ready'],['growth','pending']]);
  assert.equal(latest[0].latestValidResult,null);
  const card=latest[2];assert.equal(card.key,q.items[0].key);assert.equal(card.attemptCount,3);
  assert.equal(card.latestAttempt.id,b.id);assert.deepEqual(card.latestAttempt.facts,[]);
  assert.deepEqual(card.latestValidResult,{id:a.id,generatedAt});assert.equal(card.otherScopeResult,null);
  assert.equal(card.question.label,'收入变化');
  assert.deepEqual((await r.history('1001',{focus:b.id})).items.map(x=>x.analysisId),['a2','a1','a0']);
  assert.equal((await r.evidence('1001',a.id)).facts[0].values['arm-1'],0);
  const legacy=await submit({...ready(info,'v1'),generatedAt});
  const explicit=await submit({...first,analysisId:'v2',question:question('lead-quality')});
  const rows=await r.questions('1001');
  assert.equal(rows.items.length,5);assert.deepEqual(rows.items.slice(0,2).map(x=>x.question.origin),['explicit','skill']);
  assert.deepEqual(rows.items.slice(0,2).map(x=>x.latestAttempt.id),[explicit.id,legacy.id]);
  const briefs=await read(h.call('analysis-results?view=questions&ids=1001,1002,1003'));
  assert.deepEqual(briefs.totals,{'1001':5});assert.equal(briefs.items.length,4);
  assert.equal(briefs.projection,'brief');assert.equal(briefs.items[0].latestAttempt.facts.length,1);
  assert.doesNotMatch(JSON.stringify(briefs),/jobRef|inferences|recommendations|configVersion|pooled_weighted/);
  assert.equal((await read(h.call(list))).items[0].id,explicit.id);
  assert.deepEqual((await read(h.call(questions))).items,rows.items);
  assert.doesNotMatch(JSON.stringify(rows),/sample-b|sample-a|内部策略|仅限工作台正文|docs\.example|fingerprint|token/);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
});

test('draft pages share the batch projection, ordering, visibility and single-project revision',async t=>{
  const h=await host(t,[readingApp]),info=await h.client.context('1001');
  const path=questions+'&projection=brief',order='&metricOrder=valid_cpa,cpa';
  const submit=analysisId=>h.client.analysis(info,{...base,analysisId,question:question(analysisId)});
  const base={...analysis(info,'draft'),facts:[
    {key:'cpa',label:'普通 CPA',unit:'元',values:{'arm-1':12,'arm-2':24}},
    {key:'valid-cpa',label:'有效 CPA',unit:'元',values:{'arm-1':0,'arm-2':39}}
  ]};
  for(let i=0;i<25;i++)await submit('topic-'+i);
  const batch=await read(h.call('analysis-results?view=questions&ids=1001'+order));
  const page=n=>read(h.call(path+order+'&page='+n));
  const first=await page(1),last=await page(4);
  assert.equal(first.projection,'brief');
  assert.deepEqual(first.items.slice(0,4),batch.items);
  assert.equal(first.next,2);assert.equal(last.next,null);
  const {revision}=first.range;
  assert.deepEqual(first.range,{revision,first:1,last:8,total:25});
  assert.deepEqual(last.range,{revision,first:25,last:25,total:25});
  assert.deepEqual(last.range,(await read(h.call(questions+'&page=4'))).range);
  const all=[first,await page(2),await page(3),last].flatMap(p=>p.items);
  assert.equal(new Set(all.map(q=>q.key)).size,25);
  assert.deepEqual(all.slice(-2).map(q=>q.question.id),['topic-1','topic-0']);
  assert.ok(all.every(q=>q.latestAttempt.facts.length===1&&q.latestAttempt.facts[0].key==='valid-cpa'));
  assert.doesNotMatch(JSON.stringify(all),/jobRef|inferences|recommendations|configVersion|sample-a|sample-b|latestValidResult/);
  assert.deepEqual((await page(5)).items,[]);
  for(const invalid of [path+'&projection=brief',questions+'&projection=full',path+'&metricOrder=unknown',
    path+'&receipt='+all[0].latestAttempt.id,'analysis-results?view=questions&ids=1001&projection=brief',
    'analysis-results?view=attention&demandId=1001&projection=brief'])await read(h.call(invalid),422);
  await read(h.call(path,null,member),403);
  await read(h.call(path,null,readingApp.token),403);
  assert.deepEqual((await read(h.west.call(path))).items,[]);
  await submit('newest');
  assert.notEqual((await page(4)).range.revision,revision);
  await h.toggle('app-0',false);
  const revoked=await page(1);
  assert.deepEqual(revoked.items,[]);assert.equal(revoked.range.total,0);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
});

test('optional brief order selects a single authorized primary fact and reports unavailable effective cost precisely',async t=>{
  const h=await host(t,[readingApp]),info=await h.client.context('1001');
  const path='analysis-results?view=questions&ids=1001',order='&metricOrder=valid_cpa,cpa';
  const brief=async(suffix=order)=>(await read(h.call(path+suffix))).items[0].latestAttempt;
  const ordinary={key:'cpa',label:'普通 CPA',unit:'元',values:{'arm-1':12,'arm-2':24}};
  const valid={key:'valid-cpa',label:'有效 CPA',unit:'元',values:{'arm-1':0,'arm-2':39}};
  const submit=async(id,...extra)=>h.client.analysis(info,{...ready(info,id),facts:[ordinary,...extra]});
  const prior=await submit('first',valid);
  assert.deepEqual((await brief('')).facts,[ordinary]);
  assert.equal((await brief('')).validCpa,undefined);
  const chosen=await brief();
  assert.deepEqual(chosen.facts,[valid]);
  assert.equal(chosen.validCpa,'present');
  assert.doesNotMatch(JSON.stringify(chosen),/jobRef|inferences|recommendations|configVersion|sample-a|sample-b/);
  assert.deepEqual((await brief('&metricOrder=cpa,valid_cpa')).facts,[ordinary]);
  assert.deepEqual((await reader(h).evidence('1001',prior.id)).facts,[ordinary,valid]);
  await submit('second',{...valid,aggregation:'pooled_weighted'});
  assert.equal((await brief()).validCpa,'audit');
  assert.deepEqual((await brief()).facts,[ordinary]);
  await submit('third',{...valid,key:'other'});
  assert.equal((await brief()).validCpa,'missing');
  await submit('fourth',valid,{...valid,key:'valid_cpa'});
  assert.equal((await brief()).validCpa,'conflict');
  assert.deepEqual((await brief()).facts,[ordinary]);
  await h.client.analysis(info,{...ready(info,'fifth'),facts:[ordinary,{...valid,values:{'arm-1':0,'arm-2':null}}],
    limitations:['实验组暂缺有效线索']});
  assert.equal((await brief()).validCpa,'partial');
  assert.deepEqual((await brief()).facts[0].values,{'arm-1':0,'arm-2':null});
  for(const value of ['','cpa,cpa','unknown','valid-cpa','cpa&metricOrder=cpa'])await read(h.call(path+'&metricOrder='+value),422);
  await read(h.call(questions+order),422);
  await read(h.call(path+order,null,readingApp.token),403);
  assert.deepEqual((await read(h.west.call(path+order))).items,[]);
});

test('a failed, partial, missing or uncertain attempt never replaces a complete numeric reference; scope differences are explicit',async t=>{
  const h=await host(t,[readingApp]),r=reader(h);
  let info=await h.client.context('1001');
  const initial=ready(info,'base',question('coverage','覆盖是否足够'));
  const saved=await h.client.analysis(info,initial);
  const consult=async body=>{
    await h.client.analysis(info,body);
    const {items}=await r.questions('1001');
    assert.equal(items.length,1);return items[0];
  };
  await h.write(1,change({...row,title:'更新项目名称'}));
  info=await h.client.context('1001');
  const fresh={...initial,configVersion:info.experiment.configVersion,limitations:['尚有缺口']};
  const status=(coverage,extra={})=>({...fresh,analysisId:coverage,provenance:{...initial.provenance,coverage},...extra});
  for(const [body,expected] of [
    [status('partial',{scope:{...initial.scope,coveredDates:[initial.scope.startDate]}}),'partial'],
    [status('rendered_scope_only',{scope:{...initial.scope,coveredDates:[initial.scope.endDate]}}),'rendered_scope_only'],
    [status('no_data',{facts:[],inferences:[]}),'no_data'],
    [{...fresh,analysisId:'unknown',qualityChecks:[{key:'key',label:'质量',unit:'条',status:'unknown',value:null}]},'needs_review'],
    [{...fresh,analysisId:'missing',facts:[{...fresh.facts[0],values:{'arm-1':null,'arm-2':0}}]},'needs_review']
  ]){
    const c=await consult(body);
    assert.equal(c.status,expected);assert.equal(c.latestValidResult.id,saved.id);
  }
  const pending=waiting(fresh);
  for(const [i,override] of [
    {scope:{...fresh.scope,placements:['推荐卡']}},{scope:{...fresh.scope,excludedDates:['2020-11-21']}},
    {scope:{...fresh.scope,endDate:'2020-11-21'}},{scope:{...fresh.scope,startDate:'2020-11-21'}},
    {scope:{...fresh.scope,aggregation:'group_sum'}},{skill:{...fresh.skill,version:'2.0'}},
    {provenance:{...pending.provenance,provider:'some-other-provider'}}
  ].entries()){
    const c=await consult({...pending,...override,analysisId:'scope-'+i});
    assert.equal(c.latestValidResult,null);assert.equal(c.otherScopeResult.id,saved.id);
    assert.deepEqual(c.otherScopeResult.differences,[['placements','excludedDates','endDate','startDate','aggregation','skillVersion','provider'][i]]);
  }
  const newComplete=await consult({...fresh,analysisId:'other-scope',scope:{...fresh.scope,placements:['推荐卡']}});
  assert.equal(newComplete.latestValidResult.id,newComplete.latestAttempt.id);
  const c=await consult({...pending,analysisId:'most-recent'});
  assert.equal(c.latestValidResult.id,saved.id);assert.equal(c.otherScopeResult,null);
  assert.equal(c.attemptCount,15);
  assert.equal((await r.history('1001',{focus:c.latestAttempt.id})).next,2);
  assert.equal((await r.history('1001',{focus:c.latestAttempt.id,page:2})).items.at(-1).id,saved.id);
  for(const [index,change] of [{key:'another-metric'},{unit:'元'}].entries()){
    const incompatible=await consult({...fresh,analysisId:'metric-'+index,qualityChecks:analysis(info).qualityChecks,
      facts:[{...fresh.facts[0],...change}]});
    assert.equal(incompatible.latestValidResult,null);
    assert.deepEqual(incompatible.otherScopeResult.differences,['placements','metrics']);
  }
  const comparable=await consult({...fresh,analysisId:'renamed',qualityChecks:analysis(info).qualityChecks,
    facts:[{...fresh.facts[0],label:'有效线索率'}]});
  assert.equal(comparable.latestValidResult.id,saved.id);
});

test('analysis read is a separate grant with per-demand, per-tenant, revocation and configuration fences',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  const b=ready(info,'grant',question('lead-quality')),a=await h.client.analysis(info,b);
  await assert.rejects(h.client.questions('1001'),{status:403});
  await assert.rejects(h.client.history('1001'),{status:403});
  const own=await r.context('1001');
  await assert.rejects(r.analysis(own,ready(own,'not-a-writer')),{status:403});
  await read(h.call(questions,null,member),403);await read(h.call(questions,null,tokens[3]),403);
  await read(h.call('analysis-results?view=questions&ids=1001',null,readingApp.token),403);
  await read(h.west.call(questions,null,readingApp.token),401);
  assert.deepEqual((await read(h.west.call(questions))).items,[]);
  await read(h.west.call('analysis-results?view=history&demandId=1001&receipt='+a.id),404);
  for(const id of ['1002','1003','1004','1005','1006']){
    await assert.rejects(r.questions(id),{status:404});await assert.rejects(r.evidence(id,a.id),{status:404});
  }
  const changed={...row,analysisMetric:'cost'};
  await h.write(1,change(changed));await h.write(2,change(row));
  assert.deepEqual((await r.questions('1001')).items,[]);
  assert.equal((await r.evidence('1001',a.id)).historical,true);
  await assert.rejects(r.history('1001',{focus:a.id}),{status:404});
  await h.toggle('app-0',false);assert.deepEqual((await r.history('1001')).items,[]);
  await h.toggle('app-0');await assert.rejects(r.evidence('1001',a.id),{status:404});
  assert.equal((await read(h.call(history))).items[0].historical,true);
  const next=await h.client.context('1001');
  await h.client.analysis(next,ready(next,'current'));
  await h.write(3,change({...row,visibility:'private'}));await assert.rejects(r.questions('1001'),{status:404});
  await h.write(4,change({...row,visibility:'workspace'}));assert.deepEqual((await r.history('1001')).items,[]);
  await h.toggle(readingApp.id,false);await assert.rejects(r.questions('1001'),{status:401});
});

test('questions are paged after grouping, unknown parameters and ambiguous identities are rejected',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  const b=ready(info,'invalid');
  for(const q of [null,[],{},question('x',' '),question('x','x'.repeat(81)),question('x','a\nb'),question('x y'),{...question('a'),url:'no'}]){
    await read(h.call('analysis-results',{...b,question:q},tokens[0]),422);
  }
  for(const suffix of ['&view=history','&page=0','&ids=1002','&focus=x','&page=2&page=1']){
    await read(h.call(questions+suffix),422);
  }
  await read(h.call('analysis-results?view=history&ids=1001'),422);
  for(let i=0;i<10;i++)await h.client.analysis(info,{...b,analysisId:'p'+i,question:question('q'+i)});
  const first=await r.questions('1001'),last=await r.questions('1001',first.next);
  assert.equal(first.items.length,8);assert.equal(first.next,2);assert.equal(last.next,null);
  assert.deepEqual(first.items.concat(last.items).map(x=>x.question.id),['q9','q8','q7','q6','q5','q4','q3','q2','q1','q0']);
  const {revision}=first.range;
  assert.match(revision,/^[a-f0-9]{64}$/);
  assert.deepEqual(first.range,{revision,first:1,last:8,total:10});
  assert.deepEqual(last.range,{revision,first:9,last:10,total:10});
  assert.deepEqual((await r.questions('1001',3)).range,{revision,first:0,last:0,total:10});
  assert.deepEqual((await read(h.call(questions))).range,first.range);
  // A new attempt can move an existing question across pages without
  // changing either the total or which application may see it.
  const renewed={...b,analysisId:'fresh',question:question('q0')};
  await h.client.analysis(info,renewed);
  const changed=await r.questions('1001',2);
  assert.notEqual(changed.range.revision,revision);
  assert.equal(changed.range.total,10);
  await h.client.analysis(info,renewed);
  assert.equal((await r.questions('1001')).range.revision,changed.range.revision);
  await h.client.analysis(info,{...renewed,analysisId:'late',generatedAt:new Date(Date.parse(b.generatedAt)-1e3).toISOString()});
  assert.notEqual((await r.questions('1001')).range.revision,changed.range.revision);
});

test('revoking a read connector between authorization and the SQL read closes the final query',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  await h.client.analysis(info,ready(info,'once'));
  const prepare=h.db.prepare.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'prepare',sql=>{
    if(!raced&&sql.includes('WITH visible AS MATERIALIZED')){
      raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='analysis-reader'")]);
    }
    return prepare(sql);
  });
  await assert.rejects(r.questions('1001'),{status:404});
  assert.ok(raced);
  assert.equal((await read(h.call(questions))).items.length,1);
});

test('two producers using the same question and three arms do not share a reference across grants or arm subsets',async t=>{
  const writer={...readingApp,id:'additional',token:'z'.repeat(40),actions:['project.context.read','analysis.submit']};
  const h=await host(t,[readingApp,writer]),r=reader(h);
  const split={...row,experimentArms:[row.experimentArms[0],{...row.experimentArms[1],share:50},
    {role:'treatment',name:'另一组',sid:'sample-c1',share:20,strategy:'备选方案'}]};
  await h.write(1,change(split));
  const one=await h.client.context('1001'),client=projectClient({...writer,url},h.send);
  const other=await client.context('1001');
  const b=ready(one,'multi',question('cost','消耗变化'));
  const facts=b.facts.map(f=>({...f,values:{...f.values,'arm-3':31}}));
  const first=await h.client.analysis(one,{...b,facts});
  await client.analysis(other,{...waiting(b),configVersion:other.experiment.configVersion});
  const subset=await h.client.analysis(one,{...waiting(b),analysisId:'two',scope:{...b.scope,armIds:['arm-1','arm-2']}});
  const list=(await r.questions('1001')).items;
  assert.equal(list.length,2);assert.notEqual(list[0].key,list[1].key);
  const a=list.find(q=>q.latestAttempt.id===subset.id);
  assert.equal(a.latestValidResult,null);assert.equal(a.otherScopeResult.id,first.id);
  assert.deepEqual(a.otherScopeResult.differences,['armIds']);
  assert.equal(list.find(q=>q!==a).otherScopeResult,null);
  assert.equal((await r.history('1001',{focus:subset.id})).items.length,2);
  await h.toggle('additional',false);
  assert.deepEqual((await r.questions('1001')).items,[a]);
});

test('a timestamp cannot mimic a private metric, but both text and numeric disclosures remain detectable',()=>{
  for(const [at,metric,pattern] of [['2026-12-29T05:53:23.197Z',23.1,/23\.1/],['2026-12-29T14:13:31.525Z',31.5,/31\.5/]]){
    assert.doesNotMatch(disclosureText({at}),pattern);
    for(const value of [metric,'有效率 '+metric+'%',at+' '+metric+'%'])assert.match(disclosureText({at,value}),pattern);
  }
});

const noteReader={...readingApp,id:'linked-reader',token:'m'.repeat(48),
  actions:[...readingApp.actions,'project.memory.read']};
const journal='/api/project-memory?id=1001';
const captureFrom=(a,eventId='confirmed',demandVersion='r1')=>({op:'capture',eventId,demandVersion,analysisReceipt:a.id,
  parts:[{kind:'decision',text:'先不放量'},{kind:'action',text:'等够三个完整日再看'}]});

test('a single confirmation pins its own attempt, keeps human authorship, and needs both grants for a programmable link',async t=>{
  const h=await host(t,[readingApp,noteReader]),r=projectClient({...noteReader,url},h.send);
  const info=await h.client.context('1001'),b=ready(info,'one',question('growth','消耗变化'));
  const first=await h.client.analysis(info,b);
  const body=captureFrom(first);
  await h.client.analysis(info,{...b,question:question('other'),analysisId:'other'});
  const {items}=await read(h.call(journal,body));
  assert.deepEqual(items.map(n=>[n.kind,n.text]),body.parts.map(p=>[p.kind,p.text]));
  assert.ok(items.every(n=>n.analysisReceipt===first.id&&n.mine&&n.segment===1&&n.capture.id===body.eventId&&!n.origin));
  assert.ok(items[1].watchKey);
  assert.doesNotMatch(disclosureText(items),/example-901|sample-b|lead-quality|23\.1|结果可能|三条未关联|增长/);
  assert.ok((await read(h.call(journal,body))).replayed);
  assert.equal(h.sql("SELECT count(*) n FROM audit_events WHERE action='project.memory'")[0].n,1);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
  assert.equal((await read(h.call('/api/workspace'))).records.feedback.length,0);
  assert.equal((await reader(h).context('1001')).memory,undefined);
  assert.doesNotMatch(JSON.stringify((await h.client.context('1001')).memory),/analysisReceipt/);
  const ctx=await r.context('1001');
  assert.deepEqual(ctx.memory.map(n=>n.analysisReceipt),[first.id,first.id]);
  assert.equal((await r.evidence('1001',first.id)).currentAttempt,true);
  const last=await h.client.analysis(info,waiting({...b,analysisId:'wait'}));
  const older=await r.evidence('1001',first.id);
  assert.equal(older.currentAttempt,false);assert.equal(older.historical,false);
  assert.equal(older.facts[0].values['arm-1'],0);
  assert.equal((await r.evidence('1001',last.id)).currentAttempt,true);
  assert.equal((await r.context('1001')).memory[0].analysisReceipt,first.id);
  assert.ok((await read(h.call(journal,body))).replayed);
  await read(h.call(journal,{...body,eventId:'later'}),409);
  await read(h.call(journal,{...body,analysisReceipt:last.id}),409);
  const pending=await read(h.call(journal,{...captureFrom(last,'pending'),parts:[body.parts[1]]}));
  assert.equal(pending.items[0].analysisReceipt,last.id);
  await h.toggle('app-0',false);
  assert.doesNotMatch(JSON.stringify((await r.context('1001')).memory),/analysisReceipt/);
  await assert.rejects(r.evidence('1001',first.id),{status:404});
  await h.toggle('app-0');
  assert.doesNotMatch(JSON.stringify((await r.context('1001')).memory),/analysisReceipt/);
  const orig={id:items[0].id,demandVersion:'r1',kind:'decision',baseVersion:1};
  const edit=await read(h.call(journal,{...orig,eventId:'corrected',op:'correct',text:'暂不放量，等核对'}));
  assert.equal(edit.item.analysisReceipt,first.id);
  const replacement=await read(h.call(journal,{op:'supersede',eventId:'new-decision',id:items[0].id,demandVersion:'r1',baseVersion:2,text:'再观察一周'}));
  assert.equal(replacement.item.analysisReceipt,undefined);
});

test('evidence capture rejects invalid, cross-project, cross-company, retired, private or forged sources',async t=>{
  const h=await host(t),info=await h.client.context('1001'),first=await h.client.analysis(info,analysis(info));
  const body=captureFrom(first);
  for(const p of [{via:'chat'},{analysisReceipt:null},{analysisReceipt:{id:first.id}},{analysisReceipt:'invalid'},
    {parts:[{kind:'progress',text:'已放量'}]},{parts:[body.parts[0],{...body.parts[0],text:'再试'}]},
    {parts:[{...body.parts[1],facts:[]}]},{op:'add',kind:'decision',text:'确认'}])
    await read(h.call(journal,{...body,...p}),400);
  await read(h.call(journal,body,member),403);
  await read(h.call(journal,{...body,analysisReceipt:'demo-2020-01-01-spend'}),409);
  await read(h.west.call(journal,body),409);
  for(const id of [1002,1006])await read(h.call('/api/project-memory?id='+id,body),409);
  await h.write(1,change({...row,analysisMetric:'cost'}));
  await read(h.call(journal,{...body,demandVersion:'r2'}),409);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,0);
  const w=await h.west.client.context('1001');
  const saved=await read(h.west.call(journal,captureFrom(await h.west.client.analysis(w,analysis(w)))));
  assert.equal(saved.items.length,2);
});

test('atomic capture refuses another result of the same question or revocation during commit',async t=>{
  for(const race of ['revoke','newer']){
    const h=await host(t),info=await h.client.context('1001'),a=await h.client.analysis(info,analysis(info)),batch=h.db.batch.bind(h.db);
    let raced=false;
    t.mock.method(h.db,'batch',statements=>{
      if(!raced&&statements.some(s=>s.sql.includes('INSERT INTO project_memory'))){
        raced=true;
        const sql=race==='revoke'?"UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='app-0'":
          "INSERT INTO project_analysis(company,connector,generation,fingerprint,event_key,input_hash,demand,segment,receipt,generated_at,received_at,payload) "+
          "SELECT company,connector,generation,fingerprint,'tie',input_hash,demand,segment,'newer',generated_at,received_at,payload FROM project_analysis";
        batch([h.db.prepare(sql)]);
      }
      return batch(statements);
    });
    await read(h.call(journal,captureFrom(a)),409);assert.ok(raced);
    assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,0);
    assert.equal(h.sql("SELECT count(*) n FROM audit_events WHERE action='project.memory'")[0].n,0);
  }
});

const week='2026-12-21',followingWeek='2026-12-28';
const pointer=({id,version,kind})=>({id,version,kind});
const weekly=(links,extras={})=>({judgment:'先不放量',nextStep:'等够三个完整日再看',hidden:false,pinned:true,
  analysisLinks:links,...extras});
async function marked(h){
  const ctx=await h.client.context('1001');
  const attempt=await h.client.analysis(ctx,analysis(ctx));
  const {items}=await read(h.call(journal,captureFrom(attempt)));
  return {items,attempt,links:items.map(pointer)};
}
const lookup={...noteReader,id:'note-lookup',token:'u'.repeat(48),
  actions:[...noteReader.actions,'project.memory.lookup','project.review.read']};
const notePath='projects/1001/memory?thread=confirmed&version=1';
test('a review reference outlives the five-note preview, with explicit grants and exactly the same projection',async t=>{
  const words={...lookup,id:'words',token:'j'.repeat(48),actions:lookup.actions.filter(a=>a!=='project.analysis.read')};
  const noMemory={...lookup,id:'no-memory',token:'b'.repeat(48),actions:lookup.actions.filter(a=>a!=='project.memory.read')};
  const h=await host(t,[lookup,noteReader,words,noMemory]),r=projectClient({...lookup,url},h.send);
  const {attempt,links}=await marked(h);
  const original=(await r.context('1001')).memory;
  for(let i=0;i<6;i++)await read(h.call(journal,{op:'add',demandVersion:'r1',eventId:'later-'+i,kind:'progress',text:'日常同步 '+i}));
  const recent=(await r.context('1001')).memory;
  assert.equal(recent.length,5);assert.ok(recent.every(n=>n.kind==='progress'));
  const {checks:[check]}=await r.readReview('1001');
  assert.deepEqual(check.decision,{id:links[0].id,version:1});
  for(const ref of [check.note,check.decision]){
    const saved=await r.note('1001',ref.id,ref.version);
    assert.deepEqual(saved,{schemaVersion:1,company:'default',demandId:'1001',note:original.find(n=>n.id===ref.id)});
    assert.equal(saved.note.analysisReceipt,attempt.id);
    assert.doesNotMatch(JSON.stringify(saved),/jobRef|sample-a|example-901|工作台正文|facts|watchKey|author|actor|capture/);
  }
  const endpoint=await h.call(notePath,null,words.token);
  assert.equal(endpoint.headers.get('cache-control'),'no-store');
  const unlinked=(await read(endpoint)).note;
  assert.equal(unlinked.text,'先不放量');assert.ok(!('analysisReceipt' in unlinked));
  for(const who of [noteReader.token,tokens[0],noMemory.token,root])await read(h.call(notePath,null,who),403);
  await read(h.call(notePath,{},lookup.token),404);
  for(const q of ['','?thread=confirmed','?version=1','?thread=../bad&version=1','?thread=confirmed&version=0',
    '?thread=confirmed&version=1.0','?thread=confirmed&version=9007199254740992','?thread=confirmed&version=1&version=2',
    '?thread=confirmed&version=1&page=1'])await read(h.call('projects/1001/memory'+q,null,lookup.token),422);
  await h.toggle('app-0',false);
  assert.deepEqual((await r.note('1001','confirmed',1)).note,unlinked);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
});

test('the standalone note reader requires a project, thread and exact revision in both directions',async()=>{
  let reads=0;
  const r=projectClient({...lookup,url},async target=>{
    reads++;
    assert.equal(target.pathname,'/api/agent/v1/projects/1001/memory');
    assert.deepEqual(Object.fromEntries(target.searchParams),{company:'default',thread:'ref-1',version:'1'});
    return Response.json({schemaVersion:1,company:'default',demandId:'1001',note:{id:'ref-1',version:2}});
  });
  for(const args of [[1001,'ref-1',1],['1001','../secret',1],['1001','ref-1','1'],['1001','ref-1',0]])
    await assert.rejects(r.note(...args));
  assert.equal(reads,0);
  await assert.rejects(r.note('1001','ref-1',1),/版本与引用不一致/);
  assert.equal(reads,1);
});

test('exact note reads never substitute another edition, company, project or segment',async t=>{
  const other={...lookup,company:'west',token:'w'.repeat(45)};
  const h=await host(t,[lookup,other]),r=projectClient({...lookup,url},h.send);
  const {items}=await marked(h);
  await read(h.west.call(journal,{op:'add',kind:'decision',eventId:'confirmed',demandVersion:'r1',text:'仅西区的决定'}));
  assert.equal((await projectClient({...other,url},h.send).note('1001','confirmed',1)).note.text,'仅西区的决定');
  assert.equal((await r.note('1001','confirmed',1)).note.text,'先不放量');
  for(const project of ['1002','1003','1004','1006'])await assert.rejects(r.note(project,'confirmed',1),{status:404});
  const edit={id:'confirmed',demandVersion:'r1',baseVersion:1,op:'correct',kind:'decision',eventId:'corrected',text:'决定已更正'};
  await read(h.call(journal,edit));
  await assert.rejects(r.note('1001','confirmed',1),{status:404});
  assert.equal((await r.note('1001','confirmed',2)).note.text,edit.text);
  await read(h.call(journal,{op:'withdraw',id:'confirmed',demandVersion:'r1',baseVersion:2,eventId:'withdrawn'}));
  for(const v of [1,2,3])await assert.rejects(r.note('1001','confirmed',v),{status:404});
  assert.equal((await r.note('1001',items[1].id,1)).note.kind,'action');
  await h.write(1,change({...row,sidStart:'2020-11-23',expStart:'2020-11-24',
    segmentHistory:[{number:1,start:row.sidStart,closed:'2020-11-23',sid:'sample-b1'}]}));
  await assert.rejects(r.note('1001',items[1].id,1),{status:404});
});

test('a note reference cannot bypass revocation between project and journal reads',async t=>{
  const h=await host(t,[lookup]),r=projectClient({...lookup,url},h.send);
  await marked(h);
  const prepare=h.db.prepare.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'prepare',sql=>{
    if(!raced&&sql.includes('SELECT m.thread id,m.revision version')){
      raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='note-lookup'")]);
    }
    return prepare(sql);
  });
  await assert.rejects(r.note('1001','confirmed',1),{status:404});
  assert.ok(raced);
  await assert.rejects(r.note('1001','confirmed',1),{status:401});
});

test('a known ID does not authorize a private, detached or no longer active project',async t=>{
  for(const hidden of [{visibility:'private'},{archived:true},{state:'已结束'},null]){
    const h=await host(t,[lookup]),r=projectClient({...lookup,url},h.send);
    await marked(h);
    assert.equal((await r.note('1001','confirmed',1)).note.kind,'decision');
    await h.write(1,change(hidden?{...row,...hidden}:null,row.id));
    await assert.rejects(r.note('1001','confirmed',1),{status:404});
    if(hidden===null){
      await h.write(2,change(row));
      await assert.rejects(r.note('1001','confirmed',1),{status:404});
    }
  }
});
test('only confirmed project records can be newly linked in a week, without copying private analysis to the workspace',async t=>{
  const h=await host(t),{items,attempt,links}=await marked(h);
  const shared={...row,weeklyNotes:{[week]:weekly(links)}};
  const post=(tenant,v,status=409)=>read(tenant.call('/api/workspace',{revision:1,changes:[change(v)]}),status);
  const testLinks=(analysisLinks,status)=>post(h,{...row,weeklyNotes:{[week]:weekly(analysisLinks)}},status);
  const first=links[0];
  for(const edit of [{version:0},{id:'../other'},{kind:'progress'},{analysisReceipt:attempt.id}])
    await testLinks([{...first,...edit}],400);
  await testLinks([first,first],400);
  await testLinks({},400);
  await testLinks(Array.from({length:13},(_,i)=>({...first,id:'t'+i})),400);
  for(const edit of [{kind:'action'},{version:2},{id:'not-found'}])
    assert.equal((await testLinks([{...first,...edit}])).code,'MEMORY_SOURCE_CHANGED');
  await post(h,{...row,weeklyNotes:{[week]:weekly([],{previous:[weekly(links)]})}});
  await post(h.west,shared);
  await post(h,{...shared,id:1006});
  await post(h,{...shared,state:'已结束'});
  await post(h,{...shared,visibility:'private'});
  const note=(await read(h.call(journal,{op:'add',demandVersion:'r1',eventId:'other-decision',kind:'decision',text:'普通手记'}))).item;
  await testLinks([pointer(note)]);
  const other=await marked(h.west);
  assert.equal(other.links[0].id,items[0].id);  // same client event id, different tenant
  await post(h.west,shared);                     // second thread still belongs to the first tenant
  await post(h.west,{...shared,title:'西区实验',weeklyNotes:{[week]:weekly(other.links)}},200);
  await post(h,shared,200);
  const {records,revision}=await read(h.call('/api/workspace'));
  assert.equal(revision,2);
  const report=records.demands.find(r=>r.id===1001).weeklyNotes;
  assert.deepEqual(report,shared.weeklyNotes);
  assert.doesNotMatch(disclosureText(report),/analysisReceipt|sample-job|example-901|23\.1|可能受|sample-b/);
  await read(h.call(journal,{eventId:'drop',op:'withdraw',demandVersion:'r2',baseVersion:1,id:first.id}));
  // Published editions survive correction or withdrawal, including ordinary edits.
  await h.write(2,change({...shared,title:'名称更新'}));
  const res=await read(h.call('/api/workspace',{revision:3,changes:[change({...shared,weeklyNotes:{
    ...shared.weeklyNotes,[followingWeek]:weekly(links)}})]}),409);
  assert.equal(res.code,'MEMORY_SOURCE_CHANGED');
  const kept={...shared,weeklyNotes:{[week]:weekly([links[1]],{previous:[weekly(links)]})}};
  await h.write(3,change(kept));
  await h.write(4,change({...kept,title:'已撤回的历史手记不影响后续编辑'}));
  assert.equal((await read(h.call('/api/workspace'))).revision,5);
});

test('an intervening withdrawal aborts weekly publication and all other changes in the batch',async t=>{
  const h=await host(t),{links}=await marked(h),batch=h.db.batch.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'batch',statements=>{
    if(!raced&&statements.some(s=>s.sql.includes('UPDATE workspace_head SET revision=revision+1'))){
      raced=true;
      batch([h.db.prepare('INSERT INTO project_memory(company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce) '+
        "SELECT company,demand,thread,revision+1,'dropped',actor,private_to,kind,'withdrawn',at,payload,command_hash,nonce FROM project_memory WHERE thread=?")
        .bind(links[0].id)]);
    }
    return batch(statements);
  });
  const error=await read(h.call('/api/workspace',{revision:1,changes:[
    change({...row,weeklyNotes:{[week]:weekly(links)}}),change({...row,id:1006,title:'不应写入'})]}),409);
  assert.ok(raced);assert.equal(error.code,'MEMORY_SOURCE_CHANGED');
  const {revision,records}=await read(h.call('/api/workspace'));
  assert.equal(revision,1);
  assert.equal(records.demands.find(r=>r.id===1001).weeklyNotes,undefined);
  assert.equal(records.demands.find(r=>r.id===1006).title,row.title);
});

test('attention inspects the fifth and eighth questions without changing the four-item brief or copying measurements',async t=>{
  const h=await host(t,[readingApp]),c=reader(h),ctx=await h.client.context('1001');
  const path='analysis-results?view=attention&ids=1001,1002,1003,1004,1005,1006';
  const before=await read(h.call(path));
  assert.equal(before.projects['1001'].hasSource,true);
  assert.equal(before.projects['1006'].hasSource,false);
  assert.deepEqual(Object.keys(before.projects),['1001','1006']);
  assert.equal(before.items.length,0);
  const make=i=>ready(ctx,'signal-'+i,question('issue-'+i,'问题 '+i));
  const review=await h.client.analysis(ctx,{...make(8),qualityChecks:analysis(ctx).qualityChecks});
  for(let i=7;i>=1;i--)await h.client.analysis(ctx,i===5?waiting(make(i)):make(i));
  const brief=await read(h.call('analysis-results?view=questions&ids=1001'));
  assert.equal(brief.items.length,4);
  assert.ok(brief.items.every(i=>i.status==='ready'));
  const data=await read(h.call(path));
  assert.equal(data.next,null);
  const summary=data.projects['1001'];
  assert.deepEqual([summary.total,summary.checked,summary.review,summary.wait,summary.more],[8,8,1,1,false]);
  assert.deepEqual(data.items.map(x=>[x.question.id,x.kind]),[['issue-5','wait'],['issue-8','review']]);
  const records=(await c.questions('1001')).items;
  assert.deepEqual(data.items.map(i=>i.key),[records[4].key,records[7].key]);
  assert.equal(data.items[1].receipt,review.id);
  assert.equal(data.items[1].check.value,3);
  assert.deepEqual(data.items[1].period,{startDate:'2020-11-20',endDate:'2020-11-22',
    excludedDays:0,aggregation:'sid_macro_mean',armCount:2,placementCount:2});
  assert.deepEqual((await c.attention('1001')).items,data.items);
  assert.doesNotMatch(JSON.stringify(data),/recommendations|inferences|limitations|facts|jobRef|configVersion|sample-a|fingerprint|原始|scope/);
  await h.client.analysis(ctx,{...make(8),analysisId:'resolved'});
  assert.deepEqual((await c.attention('1001')).items.map(i=>i.kind),['wait']);
  assert.equal((await read(h.west.call(path))).items.length,0);
  await read(h.call(path,null,member),403);
  await read(h.call(path,null,readingApp.token),403);
  await read(h.call('analysis-results?view=attention&demandId=1001',null,tokens[3]),403);
  await assert.rejects(c.attention('1002'),{status:404});
  for(const suffix of ['&metricOrder=spend','&page=2','&revision=x','&page=0','&ids=1001','&demandId=1001'])
    await read(h.call(path+suffix),422);
  await h.write(1,change({...row,segmentHistory:[{...row,closed:'2020-11-24'}],sidStart:'2020-11-24',expStart:'2020-11-25'}));
  assert.equal((await c.attention('1001')).projects['1001'].total,0);
});

test('attention page stamps fence late arrivals, grant changes and project revisions even when a page has no alerts',async t=>{
  const h=await host(t,[{...readingApp,actions:[...readingApp.actions,'project.review.read']}]),c=reader(h),ctx=await h.client.context('1001');
  for(let n=1;n<=25;n++){
    const one=ready(ctx,'q-'+n,question('q-'+n));
    await h.client.analysis(ctx,n===1?waiting(one):one);
  }
  const first=await c.attention('1001');
  assert.equal(first.items.length,0);
  assert.equal(first.next,2);
  assert.equal(first.projects['1001'].checked,24);
  const more=revision=>c.attention('1001',{revision,page:2});
  const tail=await more(first.revision);
  assert.equal(tail.next,null);
  assert.equal(tail.items[0].question.id,'q-1');
  const scan=await c.inspect('1001');
  assert.equal(scan.attention.state,'scanned');
  assert.equal(scan.attention.total,25);assert.equal(scan.attention.checked,25);
  assert.equal(scan.attention.wait,1);assert.equal(scan.attention.items[0].key,tail.items[0].key);
  assert.equal(scan.attention.items[0].page,2);
  const interactive=await read(h.call('analysis-results?view=attention&demandId=1001'));
  assert.notEqual(interactive.revision,first.revision);
  await assert.rejects(more(interactive.revision),{status:409});
  await h.toggle(readingApp.id,false);
  await h.toggle(readingApp.id,true);
  await assert.rejects(more(first.revision),{status:409});
  const restored=await c.attention('1001');
  assert.equal((await more(restored.revision)).items[0].key,tail.items[0].key);
  await h.client.analysis(ctx,{...ready(ctx,'late',question('q-5')),generatedAt:new Date(Date.now()-600000).toISOString()});
  await assert.rejects(more(restored.revision),{status:409});
  const second=await c.attention('1001');
  await h.write(1,change({...row,title:'改名不撤销问题'}));
  await assert.rejects(more(second.revision),{status:409});
  const current=await c.attention('1001');
  assert.equal(current.projects['1001'].total,25);
  await h.toggle('app-0',false);
  await assert.rejects(more(current.revision),{status:409});
  const last=await c.attention('1001');
  assert.equal(last.enabled,false);assert.equal(last.projects['1001'].checked,0);
  assert.equal((await read(h.call('/api/workspace'))).revision,2);
});

test('inspection reads granted sections only, bounds long scans and rejects edits or revoked access during collection',async t=>{
  const app={...readingApp,actions:[...readingApp.actions,'project.review.read']};
  const producers=['a','b'].map(k=>({...app,id:'test-'+k,token:k.repeat(40),actions:['project.context.read','analysis.submit']}));
  const h=await host(t,[app,...producers]),info=await h.client.context('1001');
  let onPage;
  const calls=[],pages=[];
  const client=projectClient({...app,url},async(u,init)=>{
    assert.equal(init.method,'GET');
    const path=u.pathname.slice(prefix.length);
    calls.push(path);
    if(path==='analysis-results')pages.push([Number(u.searchParams.get('page')),u.searchParams.get('revision')]);
    const response=await h.send(u,init);
    if(onPage&&path==='analysis-results')await onPage();
    return response;
  });
  await assert.rejects(client.inspect('1002'),{status:404});
  assert.equal((await client.inspect('1001')).attention.state,'no_questions');
  assert.ok(calls.every(p=>['capabilities','projects/1001/review','projects/1002/review','analysis-results'].includes(p)));
  await h.client.analysis(info,ready(info,'first',question('first')));
  // Two independent simulated providers, each within its 96 receipts/day limit.
  for(const producer of producers){
    const source=projectClient({...producer,url},h.send),ctx=await source.context('1001');
    for(let i=1;i<=96;i++)await source.analysis(ctx,{...analysis(ctx,'bulk-'+i),question:question('bulk-'+i)});
  }
  pages.length=0;
  const {attention}=await client.inspect('1001');
  assert.equal(attention.state,'partial');
  assert.deepEqual([attention.total,attention.checked,attention.review,attention.items.length,attention.omitted,attention.next],
    [193,192,192,8,184,9]);
  assert.deepEqual(pages,[[1,null],...[2,3,4,5,6,7,8,1].map(n=>[n,attention.revision])]);
  const tail=await client.attention('1001',{page:attention.next,revision:attention.revision});
  assert.equal(tail.projects['1001'].checked,1);assert.equal(tail.next,null);
  onPage=async()=>{onPage=null;await h.write(1,change({...row,title:'改名后应重读'}));};
  await assert.rejects(client.inspect('1001'),{status:409});
  await h.toggle('app-0',false);
  for(const {id} of producers)await h.toggle(id,false);
  assert.equal((await client.inspect('1001')).attention.state,'no_source');
  onPage=async()=>{onPage=null;await h.write(2,change({...row,title:'单页读取也要重读'}));};
  await assert.rejects(client.inspect('1001'),{status:409});
  onPage=()=>h.toggle(app.id,false);
  await assert.rejects(client.inspect('1001'),{status:401});
});

test('inspection discards a last-page result when the producer retires or submits a new attempt before delivery',async t=>{
  const app={...readingApp,actions:[...readingApp.actions,'project.review.read']};
  const h=await host(t,[app]),info=await h.client.context('1001');
  const q=question('source');
  await h.client.analysis(info,{...analysis(info,'first'),question:q});
  let after,readCount=0;
  const client=projectClient({...app,url},async(u,init)=>{
    assert.equal(init.method,'GET');
    const response=await h.send(u,init);
    if(u.pathname.endsWith('/analysis-results')){
      readCount++;
      if(after){
        const change=after;
        after=null;
        await change();
      }
    }
    return response;
  });
  after=()=>h.client.analysis(info,ready(info,'cleared',q));
  await assert.rejects(client.inspect('1001'),{status:409});
  assert.equal(readCount,2);
  assert.equal((await client.inspect('1001')).attention.items.length,0);
  after=()=>h.toggle('app-0',false);
  await assert.rejects(client.inspect('1001'),{status:409});
  assert.equal((await client.inspect('1001')).attention.state,'no_source');
});

test('twenty-project attention pages count each authorized source once, retaining same-named questions and short pages',async t=>{
  const ids=Array.from({length:20},(_,i)=>String(2401+i));
  const extra=['a','b'].map(k=>({id:'demo-'+k,label:'模拟'+k,company:'default',token:crypto.randomUUID(),
    demandIds:k==='a'?ids:ids.slice(0,1),actions:['project.context.read','analysis.submit']}));
  const h=await host(t,extra);
  await h.write(1,...ids.map(id=>change({...row,id:Number(id)})));
  const [a,b]=extra.map(app=>projectClient({...app,url},h.send));
  const submit=async(c,id,key,fail=false)=>{
    const info=await c.context(id),data=ready(info,id+'-'+key,question(key));
    return c.analysis(info,{...data,demandId:id,...(fail?{qualityChecks:analysis(info).qualityChecks}:{})});
  };
  await submit(b,ids[0],'same',true);
  await submit(a,ids[0],'same',true);
  for(let n=1;n<=7;n++)await submit(a,ids[0],'ok-'+n);
  await submit(a,ids[1],'same',true);
  const batch='analysis-results?view=attention&ids='+ids.join(',');
  const result=await read(h.call(batch));
  assert.equal(result.next,2);
  assert.equal(Object.keys(result.projects).length,20);
  const [first,other]=ids.map(id=>result.projects[id]);
  assert.deepEqual([first.checked,first.total,first.more],[8,9,true]);
  assert.deepEqual([other.checked,other.total,other.more],[1,1,false]);
  assert.deepEqual(result.items.map(i=>i.demandId),ids.slice(0,2));
  const next=batch+'&page=2&revision='+result.revision;
  const tail=await read(h.call(next));
  assert.equal(tail.next,null);
  assert.deepEqual(tail.items.map(i=>i.demandId),[ids[0]]);
  assert.equal(tail.projects[ids[1]].checked,0);
  assert.equal(tail.items[0].question.id,result.items[0].question.id);
  assert.notEqual(tail.items[0].key,result.items[0].key);
  for(const p of [tail.items[0],result.items[0]]){
    const pick=await read(h.call('analysis-results?view=questions&demandId='+ids[0]+'&receipt='+p.receipt));
    assert.equal(pick.items[0].key,p.key);
    assert.equal(pick.items[0].latestAttempt.id,p.receipt);
  }
  await h.toggle('demo-b',false);
  await read(h.call(next),409);
  const current=await read(h.call(batch));
  assert.equal(current.next,null);
  assert.equal(current.projects[ids[0]].total,8);
  assert.deepEqual(current.items.map(i=>i.key),result.items.map(i=>i.key));
});

test('one selected receipt returns the same full question as page four without granting coverage of unseen questions',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  const item=ready(info,'earlier',question('quality','线索质量'));
  const previous=await h.client.analysis(info,item);
  const latest=await h.client.analysis(info,{...waiting(item),analysisId:'pending'});
  for(let n=1;n<=24;n++)await h.client.analysis(info,ready(info,'new-'+n,question('other-'+n)));
  const first=await r.attention('1001');
  assert.equal(first.items.length,0);
  const [pointer]=(await r.attention('1001',{page:2,revision:first.revision})).items;
  assert.equal(pointer.receipt,latest.id);
  const page=await r.questions('1001',4);
  const requests=[];
  const client=projectClient({...readingApp,url},(uri,o)=>{
    requests.push([o.method,uri.searchParams.get('receipt')]);
    return h.send(uri,o);
  });
  const selected=await client.question('1001',pointer.receipt,pointer.key);
  assert.deepEqual(requests,[['GET',latest.id]]);
  assert.equal(selected.projection,'selection');
  assert.deepEqual(selected.selection,{position:25,total:25,demandVersion:first.projects['1001'].demandVersion});
  assert.equal(selected.next,null);assert.equal(selected.range,undefined);
  assert.equal(selected.totals,undefined);
  assert.deepEqual(selected.items,page.items);
  assert.equal(selected.items[0].latestValidResult.id,previous.id);
  assert.deepEqual(selected.items[0].latestAttempt.facts,[]);
  assert.doesNotMatch(JSON.stringify(selected),/other-|sample-a|sample-b/);
  const path=questions+'&receipt='+latest.id;
  assert.deepEqual((await read(h.call(path))).items,selected.items);
  await assert.rejects(client.question('1001',latest.id,'0'.repeat(64)),{status:409});
  for(const q of [questions+'&receipt=',questions+'&receipt=bad',path+'&page=2',path+'&receipt='+latest.id,
      path+'&focus='+previous.id,path.replace('demandId','ids'),path.replace('questions','attention')])await read(h.call(q),422);
  // An unrelated issue can change position, never which question gets opened.
  await h.client.analysis(info,ready(info,'next',question('unrelated')));
  const moved=await r.question('1001',latest.id,pointer.key);
  assert.equal(moved.selection.position,26);
  assert.deepEqual(moved.items,selected.items);
  await h.client.analysis(info,{...item,analysisId:'fresh'});
  await assert.rejects(r.question('1001',latest.id),{status:409});
  await read(h.call(path),409);
  assert.equal((await r.evidence('1001',latest.id)).currentAttempt,false);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
});

test('a question pointer cannot bypass visibility, single-project scope, provenance or grant changes',async t=>{
  const h=await host(t,[readingApp]),r=reader(h),info=await h.client.context('1001');
  const {id}=await h.client.analysis(info,ready(info,'isolated',question('sample')));
  const path=questions+'&receipt='+id;
  await read(h.call(path,null,member),403);
  await read(h.call(path,null,tokens[3]),403);
  await read(h.west.call(path),404);
  for(const demand of ['1002','1003','1004','1006'])await assert.rejects(r.question(demand,id),{status:404});
  await assert.rejects(r.question('1001',crypto.randomUUID()),{status:404});
  await h.toggle('app-0',false);
  await assert.rejects(r.question('1001',id),{status:404});
  await h.toggle('app-0');
  await assert.rejects(r.question('1001',id),{status:404});
  const next=await h.client.context('1001');
  const fresh=await h.client.analysis(next,ready(next,'current',question('sample')));
  await r.question('1001',fresh.id);
  await h.write(1,change({...row,visibility:'private'}));
  await assert.rejects(r.question('1001',fresh.id),{status:404});
  await read(h.call(questions+'&receipt='+fresh.id),404);
});

test('a selected question refuses malformed input and responses that could substitute another issue',async t=>{
  const h=await host(t,[readingApp]),info=await h.client.context('1001');
  const {id}=await h.client.analysis(info,ready(info,'original',question('real')));
  const good=await reader(h).question('1001',id);
  let edits=0;
  const invalid=projectClient({...readingApp,url},async()=>{edits++;return Response.json(good);});
  for(const args of [[null],['bad'],[id,'not-a-key'],[id,null]])await assert.rejects(invalid.question('1001',...args));
  assert.equal(edits,0);
  for(const alter of [
    d=>d.items.push(d.items[0]),d=>d.projection='questions',d=>d.items[0].latestAttempt.id=crypto.randomUUID(),
    d=>d.items[0].demandId='1002',d=>d.items[0].latestAttempt.historical=true,
    d=>d.selection.position=2,d=>d.selection.demandVersion='changed',d=>d.items[0].key=[d.items[0].key],
    d=>d.range={first:1,last:1},d=>d.next=2,d=>d.page=2
  ]){
    const data=structuredClone(good);alter(data);
    const client=projectClient({...readingApp,url},async()=>Response.json(data));
    await assert.rejects(client.question('1001',id));
  }
  // Even a damaged local import must not resolve an ambiguous receipt.
  const dup=await h.client.analysis(info,ready(info,'duplicate',question('another')));
  h.db.batch([h.db.prepare('UPDATE project_analysis SET receipt=? WHERE receipt=?').bind(id,dup.id)]);
  await assert.rejects(reader(h).question('1001',id),{status:404});
});

const signalsApp={...readingApp,id:'signal-reader',token:'s'.repeat(48),actions:['project.context.read','project.attention.read']};
test('an opt-in signal reader only sees active authorized projects and never inherits card, historical, SID or submission grants',async t=>{
  const app={...signalsApp,demandIds:['1001','1002','1003','1004','1005','1007','1008']};
  const h=await host(t,[app,readingApp,{...app,id:'empty-source',demandIds:['1008'],token:'f'.repeat(48),
    actions:['project.context.read','analysis.submit']}]);
  await h.write(1,change({...row,id:1007}),change({...row,id:1008}));
  const info=await h.client.context('1001'),c=projectClient({...app,url},h.send);
  const receipt=await h.client.analysis(info,analysis(info));
  const digest=await c.digest();
  assert.deepEqual(digest.counts,{review:1,wait:0,both:0,affected:1,noSource:1,noQuestions:1,partial:0});
  assert.deepEqual(digest.projects.map(p=>[p.demandId,p.state]),[['1001','scanned'],['1007','no_source'],['1008','no_questions']]);
  assert.equal(digest.projects[0].items[0].receipt,receipt.id);
  assert.equal(digest.projects[0].items[0].check.value,3);
  assert.doesNotMatch(JSON.stringify(digest),/策略|sample-a|sample-b|example-901|jobRef|facts|recommendations|inferences|fingerprint|configVersion/);
  assert.equal((await c.attention('1001')).items.length,1);
  assert.ok((await c.context('1001')).experiment.arms.every(a=>!a.sids));
  for(const call of [()=>c.questions('1001'),()=>c.history('1001'),()=>c.question('1001',receipt.id),()=>c.readReview('1001'),
    ()=>c.analysis(info,analysis(info,'unpermitted'))])await assert.rejects(call,{status:403});
  const path='analysis-results?view=attention&ids=1001';
  await read(h.west.call(path,null,app.token),401);
  await read(h.call(path,null,readingApp.token),403);
  await read(h.call(path,null,tokens[3]),403);
  await read(h.call(path.replace('attention','questions'),null,app.token),403);
  for(const id of ['1002','1003','1004','1005','1006','1009']){
    await assert.rejects(c.attentionBatch(['1001',id]),{status:404});
  }
  const {revision,ids}=digest.batches[0];
  const verify=()=>c.attentionBatch(ids,{verify:true,revision});
  const status=await verify();
  assert.deepEqual(status,{schemaVersion:1,view:'attention',projection:'verification',company:'default',page:1,revision});
  for(const suffix of ['&verify=1','&revision='+revision+'&verify=2','&revision='+revision+'&verify=1&page=2',
    '&revision='+revision+'&verify=1&verify=1','&metricOrder=spend',',1001','&receipt='+receipt.id]){
    await read(h.call(path+suffix,null,app.token),422);
  }
  await read(h.call(path+'&verify=1&revision='+revision),422);
  await assert.rejects(c.attentionBatch(ids.toReversed(),{verify:true,revision}),{status:409});
  await h.toggle(app.id,false);await assert.rejects(verify(),{status:401});
  await h.toggle(app.id);await assert.rejects(verify(),{status:409});
});

test('25 projects use two bounded index reads and two small verification receipts; category counts do not duplicate projects',async t=>{
  const ids=Array.from({length:25},(_,i)=>String(2501+i));
  const app={...signalsApp,demandIds:ids},producer={...app,id:'maker',token:crypto.randomUUID(),actions:['project.context.read','analysis.submit']};
  const h=await host(t,[app,producer]);
  await h.write(1,...ids.map(id=>change({...row,id:Number(id)})));
  const writer=projectClient({...producer,url},h.send);
  for(const [i,id] of ids.entries()){
    const info=await writer.context(id);
    for(let n=8;n>=1;n--){
      const item={...ready(info,id+'-'+n,question('q'+n)),demandId:id};
      if(n===5&&i%3===0)item.qualityChecks=analysis(info).qualityChecks;
      await writer.analysis(info,n===8&&i%2?waiting(item):item);
    }
  }
  const calls=[],c=projectClient({...app,url},async(target,init)=>{
    assert.equal(init.method,'GET');
    const p=target.searchParams;
    calls.push([target.pathname.split('/').at(-1),p.get('ids')?.split(',').length||0,p.has('verify')]);
    return h.send(target,init);
  });
  const result=await c.digest();
  assert.deepEqual([result.state,result.next,result.projects.length,result.requiresHumanDecision],['scanned',null,25,true]);
  assert.equal(calls.length,7);
  assert.deepEqual(calls.filter(v=>v[1]).map(([,n,verify])=>[n,verify]),[[20,false],[5,false],[20,true],[5,true]]);
  assert.deepEqual(result.counts,{review:9,wait:12,both:4,affected:17,noSource:0,noQuestions:0,partial:0});
  assert.ok(result.projects.every(p=>p.checked===8&&p.total===8&&!p.omitted));
  assert.equal(result.projects[0].demandId,ids[3]);
  assert.deepEqual(result.projects[0].items.map(i=>[i.kind,i.question.id]),[['review','q5'],['wait','q8']]);
  const single=(await c.attention(ids[3])).items;
  assert.deepEqual(result.projects[0].items.map(i=>i.key),single.map(i=>i.key));
  assert.equal((await c.digest({page:2})).state,'empty');
});

test('the project digest separates missing and partial coverage, preserves both categories and does not mark unseen questions clear',async t=>{
  const ids=Array.from({length:51},(_,i)=>String(3101+i));
  const app={...signalsApp,demandIds:ids};
  const producer={...app,id:'maker',token:crypto.randomUUID(),actions:['project.context.read','analysis.submit'],demandIds:ids.slice(0,2)};
  const h=await host(t,[app,producer]);
  await h.write(1,...ids.map(id=>change({...row,id:Number(id)})));
  const worker=projectClient({...producer,url},h.send),first=ids[0],info=await worker.context(first);
  for(let i=65;i>0;i--){
    const item={...ready(info,'check-'+i,question('q'+i)),demandId:first};
    if(i===1||i===26)item.qualityChecks=analysis(info).qualityChecks;
    await worker.analysis(info,i===63||i===65?waiting(item):item);
  }
  const c=projectClient({...app,url},h.send);
  const d=await c.digest();
  assert.deepEqual([d.state,d.next,d.projects.length],['partial',2,50]);
  assert.deepEqual(d.coverage,{projects:50,scanned:0,questions:65,checked:64,omitted:1});
  assert.deepEqual(d.counts,{affected:1,review:1,wait:1,both:1,noSource:48,noQuestions:1,partial:1});
  const p=d.projects[0];
  assert.deepEqual([p.demandId,p.checked,p.total,p.review,p.wait,p.omitted,p.state],[first,64,65,2,1,1,'partial']);
  assert.deepEqual(p.items.map(x=>x.question.id),['q1','q63']);
  const batch=d.batches[0];
  assert.equal(batch.next,9);
  const last=await c.attentionBatch(batch.ids,{page:batch.next,revision:batch.revision});
  assert.equal(last.items[0].question.id,'q65');
  const next=await c.digest({page:2});
  assert.equal(next.next,null);assert.equal(next.state,'partial');
  assert.deepEqual(next.projects.map(p=>[p.demandId,p.state]),[[ids[50],'no_source']]);
});

test('a replacement, changed list, withdrawal or revoked reader during collection discards the entire digest',async t=>{
  const h=await host(t,[signalsApp]),info=await h.client.context('1001');
  await h.client.analysis(info,analysis(info));
  async function race(at,update,status){
    let hit=false;
    const c=projectClient({...signalsApp,url},async(u,init)=>{
      const r=await h.send(u,init);
      if(!hit&&u.searchParams.get('view')==='attention'){hit=true;await update();}
      return r;
    });
    await assert.rejects(c.digest(),{status},at);
    assert.ok(hit);
  }
  await race('late receipt',()=>h.client.analysis(info,ready(info,'later')),409);
  await race('project renamed',()=>h.write(1,change({...row,title:'改过标题'})),409);
  await race('source disabled',()=>h.toggle('app-0',false),409);
  await race('project hidden',()=>h.write(2,change({...row,visibility:'private'})),409);
  await h.write(3,change({...row,title:'再次共享',visibility:'workspace'}));
  assert.equal((await projectClient({...signalsApp,url},h.send).projectPage()).items.length,1);
  await race('reader removed',()=>h.toggle(signalsApp.id,false),401);
});

test('the SDK refuses malformed groups before reading and checks every returned project in a batch',async t=>{
  const h=await host(t,[signalsApp]),source=projectClient({...signalsApp,url},h.send);
  const ids=['1001'],sample=await source.attentionBatch(ids);
  let called=0;
  const invalid=projectClient({...signalsApp,url},async()=>{called++;return Response.json(sample);});
  for(const list of [undefined,'1001',[1001],[],['1001','1001'],['1001','01'],new Array(1),Array.from({length:21},(_,i)=>String(1001+i))])
    await assert.rejects(invalid.attentionBatch(list));
  for(const options of [{verify:true},{page:2},{page:2,verify:true,revision:sample.revision},{revision:'bad'}])
    await assert.rejects(invalid.attentionBatch(ids,options));
  await assert.rejects(invalid.digest({page:0}));
  assert.equal(called,0);
  await assert.rejects(invalid.attentionBatch(ids,{verify:true,revision:sample.revision}));
  for(const change of [
    r=>r.projects['1002']=r.projects['1001'],r=>delete r.projects['1001'],r=>r.items.push({demandId:'1002'}),
    r=>r.company='west',r=>r.page=2,r=>r.view='questions',r=>r.next=3,r=>r.revision=[r.revision]
  ]){
    const reply=structuredClone(sample);change(reply);
    const c=projectClient({...signalsApp,url},async()=>Response.json(reply));
    await assert.rejects(c.attentionBatch(ids));
  }
});

test('the V2.2-compatible declaration requires a new consent and shares the exact grant with its equivalent canonical form',async t=>{
  const basic={...signalsApp,actions:['project.context.read']};
  const h=await host(t,[basic]),c=projectClient({...basic,url},h.send);
  const original=JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS);
  const replace=entry=>{h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...original.slice(0,-1),entry]);};
  const registration=async()=> (await read(h.call('connectors'))).connectors.find(a=>a.id===basic.id);
  const initial=await registration();
  assert.equal(initial.enabled,true);
  assert.deepEqual((await c.capabilities()).actions,basic.actions);
  const optional={...basic,optionalActions:['project.attention.read']};
  replace(optional);
  const changed=await registration();
  assert.equal(changed.enabled,false);
  assert.deepEqual(changed.actions,signalsApp.actions);
  await assert.rejects(c.capabilities(),{status:401});
  await h.toggle(basic.id);
  const enabled=await registration();
  assert.notEqual(enabled.generation,initial.generation);
  const stamp=(await c.digest()).batches[0].revision;
  replace(signalsApp);
  assert.deepEqual(await registration(),enabled);
  assert.equal((await c.digest()).batches[0].revision,stamp);
  replace(basic);await assert.rejects(c.digest(),{status:401});
  await h.toggle(basic.id);
  await assert.rejects(c.attention('1001'),{status:403});
  replace(optional);await assert.rejects(c.digest(),{status:401});
  for(const invalid of [null,true,'project.attention.read',['analysis.submit'],['project.sid.read'],['schedule.update'],
     ['project.analysis.read'],['project.attention.read','project.attention.read']]){
    replace({...basic,optionalActions:invalid});await read(h.call('connectors'),503);
  }
  for(const actions of [undefined,[],['project.context.read','analysis.submit'],['schedule.update'],signalsApp.actions]){
    replace({...optional,actions});await read(h.call('connectors'),503);
  }
  replace({...basic,optionalActions:[]});
  assert.equal((await registration()).enabled,true);
});

const directoryReader={...lookup,id:'decisions-reader',token:'d'.repeat(48),decisionIndex:true};
const directoryPath='projects/1001/decisions';
const addNote=(kind,eventId,text)=>({op:'add',demandVersion:'r1',eventId,kind,text});

test('a fresh agent discovers two different decisions after 100 updates without knowing their IDs',async t=>{
  const h=await host(t,[lookup,directoryReader]),ctx=await h.client.context('1001');
  for(const [id,label,text] of [['growth','消耗','维持原流量'],['quality','线索','暂缓扩量']]){
    const receipt=await h.client.analysis(ctx,ready(ctx,'receipt-'+id,question(id,label)));
    await read(h.call(journal,{...captureFrom(receipt,'decision-'+id),parts:[{kind:'decision',text}]}));
  }
  for(let i=0;i<100;i++)await read(h.call(journal,addNote('progress','update-'+i,'日常进展 '+i)));
  const r=projectClient({...directoryReader,url},h.send);
  assert.ok((await r.context('1001')).memory.every(n=>n.kind==='progress'));
  assert.ok((await r.capabilities()).actions.includes('project.decisions.read'));
  const result=await r.decisions('1001'),{items}=result;
  assert.equal(result.total,2);assert.equal(result.next,null);assert.equal(result.segment,1);
  assert.deepEqual(items.map(n=>[n.question.id,n.text,n.state]),[
    ['quality','暂缓扩量','recorded'],['growth','维持原流量','recorded']]);
  for(const n of items){
    const card=(await r.questions('1001')).items.find(q=>q.key===n.questionKey);
    assert.deepEqual(n.question,card.question);
    assert.equal(n.analysisReceipt,card.latestAttempt.id);
    assert.equal((await r.note('1001',n.id,n.version)).note.text,n.text);
  }
  assert.doesNotMatch(JSON.stringify(result),/日常进展|example-901|sample-b|facts|recommendations|actor|author|项目正文/);
  await read(h.call(journal,addNote('progress','another','继续推进')));
  assert.equal((await r.decisions('1001')).revision,result.revision);
  const newer=ready(ctx,'more',question('quality','线索'));
  await h.client.analysis(ctx,newer);
  await assert.rejects(r.decisions('1001',{revision:result.revision}),{status:409});
  const after=(await r.decisions('1001')).items;
  assert.equal(after[0].reason,'new_analysis');assert.equal(after[0].text,undefined);
  assert.equal(after[0].questionKey,items[0].questionKey);assert.deepEqual(after[1],items[1]);
  assert.equal((await read(h.call('/api/workspace'))).revision,1);
});

test('decision discovery has a separate grant, exact tenant, current edition and segment',async t=>{
  const west={...directoryReader,company:'west',token:'w'.repeat(48)};
  const h=await host(t,[directoryReader,west,lookup]),r=projectClient({...directoryReader,url},h.send);
  await read(h.call(directoryPath,null,lookup.token),403);
  await read(h.call(directoryPath,null,tokens[0]),403);
  await read(h.call(directoryPath,null,root),403);
  await read(h.call(directoryPath,{},directoryReader.token),404);
  for(const suffix of ['?page=2','?page=1&page=2','?revision=abc','?includePrivate=1'])
    await read(h.call(directoryPath+suffix,null,directoryReader.token),422);
  for(const id of ['1002','1003','1004','1006'])await assert.rejects(r.decisions(id),{status:404});
  await read(h.west.call(journal,addNote('decision','first','仅西区')));
  await read(h.call(journal,addNote('decision','first','仅本区')));
  const w=projectClient({...west,url},h.send);
  assert.equal((await w.decisions('1001')).items[0].text,'仅西区');
  const first=(await r.decisions('1001')).items[0];
  assert.equal(first.text,'仅本区');assert.equal(first.question,undefined);
  await read(h.call(journal,{op:'supersede',id:first.id,baseVersion:1,demandVersion:'r1',eventId:'replacement',text:'重新核验'}));
  const updated=await r.decisions('1001');
  assert.deepEqual(updated.items.map(x=>[x.version,x.text]),[[2,'重新核验']]);
  await read(h.call(journal,{op:'withdraw',id:first.id,baseVersion:2,demandVersion:'r1',eventId:'undo'}));
  assert.equal((await r.decisions('1001')).total,0);
  await read(h.call(journal,addNote('decision','second','只适用第一段')));
  await h.write(1,change({...row,sidStart:'2020-11-23',expStart:'2020-11-24',
    segmentHistory:[{number:1,start:row.sidStart,closed:'2020-11-23',sid:'sample-b1'}]}));
  assert.equal((await r.decisions('1001')).total,0);
  await h.write(2,change({...row,visibility:'private'}));
  await assert.rejects(r.decisions('1001'),{status:404});
});

test('decision pages pin changes, withhold unavailable evidence and reject revoked readers',async t=>{
  const words={...directoryReader,id:'text-reader',token:'z'.repeat(48),
    actions:directoryReader.actions.filter(x=>x!=='project.analysis.read')};
  const h=await host(t,[directoryReader,words]),r=projectClient({...directoryReader,url},h.send);
  await marked(h);
  const hidden=await projectClient({...words,url},h.send).decisions('1001');
  assert.equal(hidden.items[0].reason,'evidence_unavailable');
  assert.doesNotMatch(JSON.stringify(hidden),/先不放量|questionKey|analysisReceipt|lead-quality/);
  for(let i=0;i<16;i++)await read(h.call(journal,addNote('decision','note-'+i,'补充决定 '+i)));
  const {revision,total,next}=await r.decisions('1001');
  assert.equal(total,17);assert.equal(next,2);
  const page=await r.decisions('1001',{page:next,revision});
  assert.equal(page.next,null);assert.equal(page.items[0].text,'先不放量');
  await assert.rejects(r.decisions('1001',{page:next}),/范围版本/);
  await h.toggle('app-0',false);
  await assert.rejects(r.decisions('1001',{page:next,revision}),{status:409});
  const fresh=await r.decisions('1001');
  const blocked=await r.decisions('1001',{page:next,revision:fresh.revision});
  assert.equal(blocked.items[0].state,'needs_review');
  assert.doesNotMatch(JSON.stringify(blocked),/先不放量|analysisReceipt|questionKey|lead-quality/);
  await h.toggle(directoryReader.id,false);
  await assert.rejects(r.decisions('1001'),{status:401});
});

test('opting into discovery needs new consent and a live grant at the final read',async t=>{
  const h=await host(t,[lookup]),r=projectClient({...lookup,url},h.send);
  const apps=JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS);
  apps.find(a=>a.id===lookup.id).decisionIndex=true;
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(apps);
  await assert.rejects(r.decisions('1001'),{status:401});
  await h.toggle(lookup.id);
  await read(h.call(journal,addNote('decision','origin','内部决定')));
  assert.equal((await r.decisions('1001')).total,1);
  const prepare=h.db.prepare.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'prepare',sql=>{
    if(!raced&&sql.includes('AS MATERIALIZED')&&sql.includes('noteSegment')){
      raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='note-lookup'")]);
    }
    return prepare(sql);
  });
  await assert.rejects(r.decisions('1001'),{status:404});assert.ok(raced);
});

test('only an authorized manager sees an explicitly disabled matching analysis source',async t=>{
  const h=await host(t,[readingApp]);
  const state=async()=>read(h.call(questions));
  assert.equal((await state()).sourceState,undefined);
  await h.toggle('app-0',false);
  assert.equal((await state()).sourceState,undefined); // never delivered
  await h.toggle('app-0');
  const snapshot=await h.client.context('1001');
  await h.client.analysis(snapshot,analysis(snapshot));
  await h.toggle('app-0',false);
  const off=await state();
  assert.equal(off.sourceState,'disabled');assert.equal(off.enabled,false);assert.deepEqual(off.items,[]);
  assert.doesNotMatch(JSON.stringify(off),/app-0|example-901|sample-a|lead-quality|模拟分析/);
  const ordinary=await read(agentApi(new Request(url+prefix+questions),h.db,h.env,
    {actor:{managementRole:'admin',workAssistant:false},entries:[]}));
  assert.equal(ordinary.sourceState,undefined);
  assert.equal((await read(h.call(questions,null,readingApp.token))).sourceState,undefined);
  assert.equal((await read(h.call('analysis-results?view=questions&ids=1001'))).sourceState,undefined);
  assert.equal((await read(h.west.call(questions))).sourceState,undefined);
  assert.equal((await read(h.call(questions.replace('1001','1002')))).sourceState,undefined);
  const saved=h.env.FLOWDESK_AGENT_CONNECTORS;
  h.env.FLOWDESK_AGENT_CONNECTORS=saved.replace(tokens[0],'Q'.repeat(45));
  assert.equal((await state()).sourceState,undefined);
  h.env.FLOWDESK_AGENT_CONNECTORS=saved;
  await h.toggle('app-0');
  assert.equal((await state()).sourceState,undefined);
  assert.equal((await state()).items.length,0);
});

test('a disputed source hides the original conclusion; private entries stay out of a reopened project',async t=>{
  const h=await host(t,[directoryReader,resumeReader]),r=projectClient({...directoryReader,url},h.send);
  await marked(h);
  const first=await r.decisions('1001');
  // Simulate an outstanding correction on a retained edition without changing the note.
  h.db.batch([h.db.prepare(`INSERT INTO project_corrections
    (company,demand,memory_seq,receipt_seq,revision,source_version,payload,actor,author,at,nonce)
    SELECT m.company,p.demand,m.seq,p.seq,1,'mock-v2','{}','test','test',m.at,'mock'
    FROM project_memory m JOIN project_analysis p ON p.company=m.company AND p.receipt=m.payload->>'$.analysisReceipt'
    WHERE m.kind='decision'`)]);
  await assert.rejects(r.decisions('1001',{revision:first.revision}),{status:409});
  const held=await r.decisions('1001');
  assert.equal(held.items[0].reason,'correction_pending');
  const paused=await projectClient({...resumeReader,url},h.send).resume('1001');
  assert.equal(paused.needsReview,2);
  assert.ok(paused.items.every(n=>n.reason==='correction_pending'));
  assert.doesNotMatch(JSON.stringify(paused),/先不放量|等够|analysisReceipt|questionKey/);
  assert.doesNotMatch(JSON.stringify(held),/先不放量|analysisReceipt|questionKey/);
  await h.write(1,change({...row,visibility:'private'}));
  await assert.rejects(r.decisions('1001'),{status:404});
  const {version}=await read(h.call(journal+'&view=versions'));
  await read(h.call(journal,{...addNote('decision','personal','仅限本人'),demandVersion:version}));
  await h.write(2,change({...row,visibility:'workspace'}));
  const reopened=await r.decisions('1001');
  assert.doesNotMatch(JSON.stringify(reopened),/仅限本人|personal|先不放量/);
});

test('a live source or a changed registration never displays a retired-source warning',async t=>{
  const extra={...readingApp,id:'second-supplier',actions:['project.context.read','analysis.submit']};
  const h=await host(t,[extra]),snapshot=await h.client.context('1001');
  await h.client.analysis(snapshot,analysis(snapshot));await h.toggle('app-0',false);
  const active=await read(h.call(questions));
  assert.equal(active.enabled,true);assert.equal(active.sourceState,undefined);
  await h.toggle(extra.id,false);
  assert.equal((await read(h.call(questions))).sourceState,'disabled');
  const prepare=h.db.prepare.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'prepare',sql=>{
    if(!raced&&sql.includes(') disabled')){
      raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=1,generation='another' WHERE connector='app-0'")]);
    }
    return prepare(sql);
  });
  assert.equal((await read(h.call(questions))).sourceState,undefined);assert.ok(raced);
});

const resumeReader={...directoryReader,id:'resume-reader',token:'z'.repeat(48),resumeIndex:true};
const resumePath='projects/1001/resume';
const resumeTask=(id,n,status)=>{
  const at='2025-01-10T01:00:00.000Z';
  return {c:'feedback',k:id,v:{id,demandId:1001,text:'跟进正文不对外',owner:'',dueDate:'',meetingDate:'2025-01-09',
    meeting:'',status,createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:n.id,version:n.version}}};
};
test('resume from only the project ID keeps open work, counterexamples and the latest progress after 100 updates',async t=>{
  const h=await host(t,[resumeReader]);
  const add=async(kind,id,text)=>(await read(h.call(journal,addNote(kind,id,text)))).item;
  const verify=(n,state,result)=>read(h.call(journal,{op:'verify',id:n.id,baseVersion:1,eventId:'v-'+n.id,demandVersion:'r1',state,result}));
  await add('decision','hold','先保持原流量');
  await add('blocker','block','缺少真实入组量');
  await add('action','todo','等待补充数据');
  const work=await add('action','working','核对线索');
  const done=await add('action','done','已完成的记录');
  const resolved=await add('blocker','solved','已解决的阻塞');
  await verify(resolved,'resolved','已恢复');
  await add('hypothesis','why','可能受时段影响');
  await verify(await add('hypothesis','fail','扩大覆盖有助于转化'),'refuted','实际未获支持');
  await verify(await add('hypothesis','good','首屏更易点击'),'supported','已有依据');
  await h.write(1,resumeTask('task1',work,'跟进中'),resumeTask('task2',done,'已处理'));
  for(let i=0;i<100;i++)await add('progress','later-'+i,'活动记录 '+i);
  let reads=0;
  const client=projectClient({...resumeReader,url},(u,o)=>{reads++;assert.equal(o.method,'GET');return h.send(u,o);});
  const r=await client.resume('1001');
  assert.equal(reads,1);
  assert.equal(r.title,row.title);assert.equal(r.projectState,'实验中');
  assert.equal(r.total,8);assert.equal(r.next,null);assert.equal(r.segment,1);
  assert.equal(r.requiresHumanDecision,true);
  assert.deepEqual(r.counts,{blocker:1,decision:1,action:1,followup:1,hypothesis:1,refuted:1,supported:1,progress:1});
  assert.equal(r.items.find(i=>i.category==='followup').followupStatus,'跟进中');
  assert.equal(r.items.find(i=>i.category==='refuted').result,'实际未获支持');
  assert.equal(r.items.find(i=>i.category==='progress').text,'活动记录 99');
  assert.doesNotMatch(JSON.stringify(r),/sample-b|跟进正文|已完成的记录|已解决的阻塞|活动记录 98|author|actor|example-901|example\/guide/);
  assert.equal((await read(h.call('/api/workspace'))).revision,2);
  await h.write(2,resumeTask('task1',work,'已处理'));
  await assert.rejects(client.resume('1001',{revision:r.revision}),{status:409});
  const current=await client.resume('1001');
  assert.equal(current.total,7);assert.equal(current.counts.followup,0);
  assert.ok(!current.items.some(n=>n.id===work.id||n.id===done.id));
});

test('resume has separate consent, cannot mutate, and respects visibility, segment and current versions',async t=>{
  const west={...resumeReader,company:'west',token:'y'.repeat(48)};
  const h=await host(t,[resumeReader,west,directoryReader,lookup]),r=projectClient({...resumeReader,url},h.send);
  assert.ok((await r.capabilities()).actions.includes('project.resume.read'));
  for(const who of [root,directoryReader.token,lookup.token,tokens[0]])await read(h.call(resumePath,null,who),403);
  await read(h.call(resumePath,{},resumeReader.token),404);
  for(const suffix of ['?page=2','?revision=abc','?page=1&page=2','?private=1','?includePrevious=1'])
    await read(h.call(resumePath+suffix,null,resumeReader.token),422);
  for(const id of ['1002','1003','1004','1006'])await assert.rejects(r.resume(id),{status:404});
  const empty=await r.resume('1001',{includePrevious:true});
  assert.equal(empty.total,0);assert.deepEqual(empty.items,[]);assert.equal(empty.previous,'missing_grant');
  assert.ok(!empty.earlier);
  await read(h.west.call(journal,addNote('blocker','first','仅西区')));
  await read(h.call(journal,addNote('blocker','first','本区阻塞')));
  const w=projectClient({...west,url},h.send);
  assert.equal((await w.resume('1001')).items[0].text,'仅西区');
  const first=await r.resume('1001');
  assert.equal(first.items[0].text,'本区阻塞');
  await assert.rejects(w.resume('1001',{revision:first.revision}),{status:409});
  await read(h.call(journal,{op:'correct',id:first.items[0].id,baseVersion:1,demandVersion:'r1',
    eventId:'replace',kind:'blocker',text:'待复查'}));
  await assert.rejects(r.resume('1001',{revision:first.revision}),{status:409});
  assert.deepEqual((await r.resume('1001')).items.map(n=>[n.text,n.version]),[['待复查',2]]);
  await read(h.call(journal,{op:'withdraw',id:first.items[0].id,baseVersion:2,demandVersion:'r1',eventId:'del'}));
  assert.equal((await r.resume('1001')).total,0);
  await read(h.call(journal,addNote('action','old','第一段待办')));
  await h.write(1,change({...row,sidStart:'2020-11-23',expStart:'2020-11-24',
    segmentHistory:[{number:1,start:row.sidStart,closed:'2020-11-23',sid:'sample-b1'}]}));
  const next=await r.resume('1001');
  assert.equal(next.segment,2);assert.equal(next.total,0);
  await h.write(2,change({...row,visibility:'private'}));
  await assert.rejects(r.resume('1001'),{status:404});
  const {version}=await read(h.call(journal+'&view=versions'));
  await read(h.call(journal,{...addNote('hypothesis','secret','私密假设'),demandVersion:version}));
  await h.write(3,change({...row,visibility:'workspace'}));
  assert.doesNotMatch(JSON.stringify(await r.resume('1001')),/私密假设|secret/);
});

test('resume checks both a decision and its action when evidence changes without a project edit',async t=>{
  const words={...resumeReader,id:'no-evidence',token:'p'.repeat(48),
    actions:resumeReader.actions.filter(k=>k!=='project.analysis.read')};
  const h=await host(t,[resumeReader,words]),r=projectClient({...resumeReader,url},h.send);
  const {attempt}=await marked(h),first=await r.resume('1001');
  assert.equal(first.needsReview,0);
  assert.deepEqual(first.items.map(n=>[n.category,n.analysisReceipt]),[['decision',attempt.id],['action',attempt.id]]);
  const hidden=await projectClient({...words,url},h.send).resume('1001');
  assert.equal(hidden.needsReview,2);
  assert.doesNotMatch(JSON.stringify(hidden),/先不放量|等够|analysisReceipt|questionKey|lead-quality/);
  const ctx=await h.client.context('1001');
  await h.client.analysis(ctx,analysis(ctx,'new'));
  await assert.rejects(r.resume('1001',{revision:first.revision}),{status:409});
  const after=await r.resume('1001');
  assert.equal(after.needsReview,2);
  assert.ok(after.items.every(n=>n.state==='needs_review'&&n.reason==='new_analysis'&&
    n.questionKey===first.items[0].questionKey&&!Object.hasOwn(n,'text')));
  await h.toggle('app-0',false);
  await assert.rejects(r.resume('1001',{revision:after.revision}),{status:409});
  const off=await r.resume('1001');
  assert.equal(off.needsReview,2);
  assert.doesNotMatch(JSON.stringify(off),/先不放量|等够|analysisReceipt|questionKey|lead-quality/);
  await h.toggle(resumeReader.id,false);
  await assert.rejects(r.resume('1001'),{status:401});
});

test('resume interleaves categories, pins pages and flags a promoted action edited after conversion',async t=>{
  const h=await host(t,[resumeReader]),r=projectClient({...resumeReader,url},h.send);
  await read(h.call(journal,addNote('blocker','data','等水位')));
  const {item}=await read(h.call(journal,addNote('action','convert','原文')));
  await h.write(1,resumeTask('active',item,'待跟进'));
  await read(h.call(journal,{op:'correct',id:item.id,baseVersion:1,demandVersion:'r1',
    eventId:'new-wording',kind:'action',text:'改后文案'}));
  for(let i=0;i<28;i++)await read(h.call(journal,addNote('action','a-'+i,'工作 '+i)));
  const first=await r.resume('1001');
  assert.equal(first.next,2);assert.equal(first.counts.action,28);assert.equal(first.needsReview,1);
  assert.equal(first.items[0].category,'blocker');
  const promoted=first.items.find(n=>n.id===item.id);
  assert.equal(promoted.reason,'followup_changed');assert.equal(promoted.text,undefined);
  assert.equal(promoted.followupStatus,'待跟进');
  const second=await r.resume('1001',{page:2,revision:first.revision});
  assert.equal(second.next,null);
  assert.equal(new Set([...first.items,...second.items].map(n=>n.id)).size,30);
  await assert.rejects(r.resume('1001',{page:2}),/范围版本/);
  await read(h.call(journal,addNote('progress','sync','最近进展')));
  await assert.rejects(r.resume('1001',{page:2,revision:first.revision}),{status:409});
});

test('resume keeps a refutation from an explicitly linked earlier project separate, honoring both grants',async t=>{
  const reader={...resumeReader,demandIds:['1001','1005'],actions:[...resumeReader.actions,'project.lineage.read','project.handover.read']};
  const h=await host(t,[reader]),r=projectClient({...reader,url},h.send);
  const parent='/api/project-memory?id=1005';
  const {item}=await read(h.call(parent,addNote('hypothesis','prior','降低门槛会提高有效转化')));
  await read(h.call(parent,{op:'verify',id:item.id,baseVersion:1,demandVersion:'r1',eventId:'disprove',
    state:'refuted',result:'上期未获支持'}));
  await read(h.call(journal+'&view=lineage',{op:'link',parent:'1005',parentVersion:'r1',demandVersion:'r1'}));
  const current=await r.resume('1001');
  assert.equal(current.previous,'available');assert.equal(current.earlier,undefined);
  const result=await r.resume('1001',{includePrevious:true});
  assert.equal(result.total,0);
  assert.equal(result.earlier.items[0].id,'1005');
  assert.equal(result.earlier.items[0].category,'counterexample');
  assert.equal(result.earlier.items[0].result,'上期未获支持');
  h.env.FLOWDESK_HISTORY_POLICY={default:{links:false}};
  const closed=await r.resume('1001',{includePrevious:true});
  assert.equal(closed.previous,'disabled');assert.ok(!closed.earlier);
  delete h.env.FLOWDESK_HISTORY_POLICY;
  await h.write(1,change({...row,id:1005,visibility:'private'}));
  const scoped=await r.resume('1001',{includePrevious:true});
  assert.doesNotMatch(JSON.stringify(scoped),/上期未获支持|降低门槛/);
});

test('a correction to only the prior project invalidates a combined resume',async t=>{
  const reader={...resumeReader,demandIds:['1001','1005'],actions:[...resumeReader.actions,'project.lineage.read','project.handover.read']};
  const h=await host(t,[reader]),parent='/api/project-memory?id=1005';
  const {item}=await read(h.call(parent,addNote('hypothesis','prior','前期假设')));
  await read(h.call(parent,{op:'verify',id:item.id,baseVersion:1,demandVersion:'r1',eventId:'verify',
    state:'refuted',result:'已被纠正的前期结果'}));
  await read(h.call(journal+'&view=lineage',{op:'link',parent:'1005',parentVersion:'r1',demandVersion:'r1'}));
  let historyReads=0;
  const r=projectClient({...reader,url},async(u,o)=>{
    const res=await h.send(u,o);
    if(u.pathname.endsWith('/handover')&&res.ok&&++historyReads===1){
      await read(h.call(parent,{op:'reopen',id:item.id,baseVersion:2,demandVersion:'r1',eventId:'retract'}));
    }
    return res;
  });
  const first=await r.resume('1001');
  await assert.rejects(r.resume('1001',{includePrevious:true}),{status:409});
  const updated=await r.resume('1001',{includePrevious:true});
  assert.equal(updated.revision,first.revision);
  assert.doesNotMatch(JSON.stringify(updated),/已被纠正的前期结果/);
});

test('resume before launch needs neither an experiment nor a document, and a superseded or reopened conclusion disappears',async t=>{
  const app={...resumeReader,demandIds:['1005']};
  const h=await host(t,[app]),r=projectClient({...app,url},h.send);
  await h.write(1,change({...row,id:1005,prdUrl:'',state:'待排期',projectDocs:[],sidStart:'',expStart:'',launchDate:'',experimentArms:undefined}));
  const id='1005',path='/api/project-memory?id='+id;
  const {version:demandVersion}=await read(h.call(path+'&view=versions'));
  const record=b=>read(h.call(path,{...b,demandVersion}));
  const {item}=await record(addNote('decision','first','旧决定'));
  const {item:hyp}=await record(addNote('hypothesis','trial','待确认方向'));
  await record({op:'verify',id:hyp.id,baseVersion:1,eventId:'wrong',state:'refuted',result:'旧结论'});
  const first=await r.resume(id);
  assert.equal(first.segment,null);assert.equal(first.counts.refuted,1);
  await record({op:'reopen',id:hyp.id,baseVersion:2,eventId:'again'});
  await record({op:'supersede',id:item.id,baseVersion:1,eventId:'replace',text:'重新评估'});
  const second=await r.resume(id);
  assert.equal(second.counts.refuted,0);assert.equal(second.counts.hypothesis,1);
  assert.deepEqual(second.items.map(n=>[n.text,n.version]),[['重新评估',2],['待确认方向',3]]);
  assert.doesNotMatch(JSON.stringify(second),/旧决定|旧结论/);
  await assert.rejects(r.resume(id,{revision:first.revision}),{status:409});
});

test('resume never joins an earlier project to a current read changed in flight',async t=>{
  const reader={...resumeReader,actions:[...resumeReader.actions,'project.lineage.read','project.handover.read']};
  const h=await host(t,[reader]);
  let changeDuringHistory=true,historyReads=0;
  const r=projectClient({...reader,url},async(u,o)=>{
    const res=await h.send(u,o);
    if(u.pathname.endsWith('/handover')&&res.ok&&++historyReads===1){
      if(changeDuringHistory)await read(h.call(journal,addNote('blocker','late','待核对')));
      else await h.toggle(reader.id,false);
    }
    return res;
  });
  await assert.rejects(r.resume('1001',{includePrevious:true}),{status:409});
  changeDuringHistory=false;historyReads=0;
  await assert.rejects(r.resume('1001',{includePrevious:true}),{status:401});
});

test('resume ignores a grant revoked after identity lookup and before the scope query',async t=>{
  const h=await host(t,[resumeReader]);
  await read(h.call(journal,addNote('action','link','跟进')));
  const prepare=h.db.prepare.bind(h.db);
  let raced=false;
  t.mock.method(h.db,'prepare',sql=>{
    if(!raced&&sql.includes('AS MATERIALIZED')&&sql.includes('noteSegment')){
      raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE company='default' AND connector='resume-reader'")]);
    }
    return prepare(sql);
  });
  await assert.rejects(projectClient({...resumeReader,url},h.send).resume('1001'),{status:404});
  assert.ok(raced);
});
