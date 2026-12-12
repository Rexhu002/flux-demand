import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {assistantImApi} from '../server/assistant-im.mjs';
import {openDatabase} from '../server/sqlite.mjs';
import {usageApi,pruneUsage} from '../server/usage.mjs';

const actor={issuer:'test',subject:'synthetic',owner:true,workAssistant:true};
const env={FLOWDESK_IM_BOTS:JSON.stringify([{company:'default',issuer:actor.issuer,subject:actor.subject,
  id:'example',name:'test',provider:'webhook',url:'https://im.invalid/secret'}])};
const post=(route,body)=>new Request('https://local.invalid/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const send=(fetcher,db,source)=>assistantImApi(post('assistant/im',{action:'send',bot:'example',text:'message-marker',source}),env,'default',actor,fetcher,db);
function page(files,options={}){
  const app=vm.createContext({demoMode:false,esc:String,structuredClone,URLSearchParams,TextEncoder,AbortController,AbortSignal,
    document:{addEventListener(){},querySelector:()=>({addEventListener(){}})},window:{addEventListener(){}},...options});
  for(const name of files)vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),app,{filename:name});
  return app;
}

test('IM separates explicit acceptance, rejection, HTTP submission and unknown delivery without logging content',async t=>{
  const info=t.mock.method(console,'info',()=>{});
  const ids=new Set();
  for(const [receipt,status,reply] of [
    ['rejected',502,()=>Response.json({accepted:false,ok:true})],
    ['accepted',200,()=>Response.json({accepted:true})],
    ['submitted',200,()=>new Response(null,{status:204})],
    ['submitted',200,()=>Response.json({})],
    ['unknown',502,()=>{throw Error('timeout-secret');}]
  ]){
    const result=await send(reply);
    assert.equal(result.status,status);
    assert.equal(result.headers.get('X-Flowdesk-IM-Receipt'),receipt);
    const id=result.headers.get('X-Flowdesk-IM-Call');
    assert.match(id,/^[0-9a-f-]{36}$/);assert.ok(!ids.has(id));ids.add(id);
    assert.deepEqual(info.mock.calls.at(-1).arguments,['IM receipt',id,receipt]);
    assert.doesNotMatch(await result.text(),/message-marker|secret/);
  }
});

test('linked IM send checks the current server ACL and never forwards source IDs to the bot',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  let calls=0;
  const bot=async(_,options)=>{
    calls++;
    assert.deepEqual(JSON.parse(options.body),{version:1,event:'assistant.reminder',text:'message-marker'});
    return Response.json({accepted:true});
  };
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)")
    .bind(JSON.stringify({id:1,visibility:'private'})),
    db.prepare("INSERT INTO demand_visibility(company_id,demand_id,principal,is_private) VALUES('default',1,?,1)")
      .bind(JSON.stringify([actor.issuer,actor.subject]))]);
  assert.equal((await send(bot,db,{id:1,private:false})).status,409);
  assert.equal((await send(bot,db,{id:2,private:false})).status,409);
  assert.equal(calls,0);
  assert.equal((await send(bot,db,{id:1,private:true})).status,200);
  db.batch([db.prepare("UPDATE demand_visibility SET principal='other'")]);
  assert.equal((await send(bot,db,{id:1,private:true})).status,409);
  assert.equal(calls,1);
});

test('private IM preview starts blank, public preview is editable, a stale or closed preview cannot send',async()=>{
  const msg={value:'',focus(){}},button={},status={},recipient={value:'example'};
  const host={isConnected:true,querySelector:k=>({'[data-im-message]':msg,'[data-im-confirm]':button,'[data-im-status]':status,'[data-im-recipient]':recipient})[k]};
  const item={title:'title-marker',demandId:1,key:'test',reason:'reason-marker',when:'when-marker',bucket:'today'};
  const row={id:1,visibility:'private'},dialog={open:true},calls=[];
  const app=page(['assistant-im'],{rows:[row],dialog,assistantCurrent:()=>[item],
    dhead:()=>'',openDialog(){},canUseWorkAssistant:()=>true,document:{addEventListener(){},querySelector:()=>host}});
  app.assistantImRequest=async input=>{if(!input)return {bots:[{id:'example',provider:'webhook',name:'example'}]};calls.push(input);return {receipt:'submitted',callId:'call'};};
  await app.openImPreview({...item,externalEvidence:true});assert.equal(host.innerHTML,undefined);
  await app.openImPreview(item);
  assert.match(host.innerHTML,/仅自己可见/);assert.doesNotMatch(host.innerHTML,/-marker/);
  msg.value='manual';dialog.open=false;await button.onclick();assert.equal(calls.length,0);
  dialog.open=true;row.visibility='workspace';await app.openImPreview(item);
  assert.match(host.innerHTML,/title-marker/);assert.match(host.innerHTML,/reason-marker/);
  row.visibility='private';await button.onclick();assert.equal(calls.length,0);assert.equal(msg.value,'');
  button.disabled=false;await app.openImPreview(item);msg.value='safe';await button.onclick();
  assert.equal(calls.length,1);assert.equal(calls[0].text,'safe');
  assert.match(status.textContent,/已提交.*未提供接收回执.*call/);
});

test('yesterday trial excludes private rows, historical rollups and workspace field mapping; expanded copy is explicit',async()=>{
  let sent,reads=0;
  const app=page(['workspace-profile','companies'],{
    rows:[{id:1,title:'shared',state:'实验中'},{id:2,title:'private-marker',visibility:'private',state:'实验中'}],
    reportToday:()=> '2026-12-12',revDay:()=> '2026-12-11',runNumber:()=>1,
    currentExperimentReadouts:()=>{reads++;return [{start:'2026-12-02',date:'2026-12-11',metric:'sample',change:2}];},
    dhead:()=>'',openDialog(){},dialog:{querySelector:()=>({isConnected:true})},
    fetch:async(_url,options)=>{sent=JSON.parse(options.body);return Response.json({summary:'local stub'});}
  });
  vm.runInContext('companyProfile='+JSON.stringify({agent_path:'/agents/example',markdown:'---\nbusiness_table: table-marker\n---\nGuidance',company:'synthetic',business_table:'table-marker'}),app);
  app.yesterdayEvidence=(rows,date)=>rows.map(x=>({id:x.id,title:x.title,date,state:'待匹配'}));
  await app.showExperimentFollowup();
  assert.equal(reads,0);assert.equal(sent.evidence[0].date,'2026-12-11');
  assert.equal(sent.workspace.markdown,'Guidance');assert.equal(sent.evidence.length,1);
  assert.doesNotMatch(JSON.stringify(sent),/completeDayResults|private-marker|table-marker/);
  const full=app.personalAiPreview(app.followupContext(true),'segment');
  assert.match(full.prompt,/2026-12-02/);assert.doesNotMatch(full.prompt,/private-marker/);
});

test('registered diagnostics only receive daily totals, period, metric, scope and coverage',async()=>{
  let received;
  const app=page(['revenue','analysis'],{dhead:()=>'',openDialog(){},companyProfile:{markdown:'hidden-note'},dialog:{open:true,querySelector:()=>({isConnected:true})}});
  app.analysisEvidence=()=>'';
  app.window.FlowdeskDiagnostics.register(async x=>{received=x;return {summary:'local'};});
  const range=app.businessRange([{date:'2026-12-10',scene:'feed',revenue:10,impressions:50,workstreamId:'hidden-id',
    customers:[{tag:'hidden-tag',entities:[{id:'hidden-customer',clicks:3,revenue:10}]}]}],'2026-12-10',1);
  const input=app.buildAnalysisInput('revenue','feed',1,false,range,range);
  input.coverage={basis:'test',complete:false,prior:{missing:['hidden-scene']}};
  await app.showMetricAnalysis(input);
  assert.equal(received.current.days[0].totals.revenue,10);
  assert.equal(received.prior.totals.impressions,50);
  assert.equal(received.coverage.complete,false);
  assert.doesNotMatch(JSON.stringify(received),/hidden-|customers|workspace|sceneDays/);
});

const when=min=>new Date(Date.UTC(2026,11,12,3,min));
const summary=async db=>(await usageApi(new Request('https://local.invalid/api/usage/summary?days=7'),db,'default',actor,when(59))).json();
test('draft completion is ordered and deduplicated, using the preceding open and omitting zero-length durations',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const actions=async steps=>{
    const draft=crypto.randomUUID();
    for(const [type,min] of steps){
      const evt={eventId:crypto.randomUUID(),action:'standup.'+type,objectId:draft};
      const saved=await usageApi(post('usage/events',evt),db,'default',actor,when(min));
      assert.equal(saved.status,201);
    }
  };
  await actions([['copy',0],['open',20]]);
  const reversed=await summary(db);
  assert.equal(reversed.funnel.copiedDrafts,0);assert.equal(reversed.draftTiming.meanMs,null);
  await actions([['open',0],['open',19],['copy',20],['copy',30]]);
  const first=await summary(db);assert.equal(first.draftTiming.meanMs,60000);
  await actions([['open',0],['copy',55]]);
  await actions([['open',0],['copy',0]]);
  const result=await summary(db);
  assert.deepEqual(result.funnel,{openedDrafts:4,copiedDrafts:3});
  assert.deepEqual(result.draftTiming,{samples:2,meanMs:1680000,unordered:1});
  const app=page(['activity']);
  const html=app.usageSummary(result);
  assert.match(html,/复制率.*75%/);assert.match(html,/复制不代表已汇报/);
  assert.doesNotMatch(html,/采用率|节省/);
});

test('usage retention shows the oldest remaining expired day, clears the next batch and keeps the full month',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  db.batch([db.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1001) INSERT INTO usage_events SELECT 'default','actor',CAST(i AS TEXT),'revenue.view','','2026-08-01T00:00:00Z','2026-08-01' FROM n")]);
  const result=await summary(db);
  assert.equal(result.oldestExpiredDay,'2026-08-01');
  const app=page(['activity']);assert.match(app.usageSummary(result),/最早待清日期为 2026-08-01/);
  assert.match(app.activityUsagePane(),/账号标识.*90 个自然日.*月汇总.*业务审计/);
  assert.equal((await pruneUsage(db,when(59))).deleted,1);
  const cleaned=await summary(db);assert.equal(cleaned.oldestExpiredDay,null);
  assert.equal(cleaned.months[0].events,1001);
});
