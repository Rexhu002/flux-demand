import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {assistantAiApi} from '../server/assistant-ai.mjs';
function workspace(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,Intl});
  for(const file of ['experiment-core','china-calendar','workflow','did','segment-model','segments','experiments','revenue','reports','group-report','demand-daily','workspace-profile','manual-tracking','home','rollout','assistant']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  }
  vm.runInContext("companyProfile={primary_metric:'cost',metricLabel:'消耗',threshold:10};reportToday=()=> '2026-12-10';",ctx);
  return ctx;
}
const dt=n=>'2026-12-'+String(n).padStart(2,'0');
const at=dt(8)+'T02:00:00.000Z';
function fixture(){
  const days=[6,7,8].map(n=>({date:dt(n),updatedAt:dt(9)+'T07:00:00Z',values:[1000,1000,200,200,1000,1000,50,8],traffic:[1000,1000]}));
  const group={name:'商品图',sid:'B',controlSid:'A',placement:'推荐',days};
  const row={id:7,title:'推荐策略',owner:'甲',state:'实验中',created:dt(1),launchDate:dt(2),trackingPlacements:['推荐'],sid:'B',
    experimentArms:[{role:'control',name:'基线',sid:'A'},{role:'treatment',name:'商品图',sid:'B'}],metricGroups:[group,{...group,placement:'详情页',days:[]}],logs:[]};
  const plan={id:'rollout-7-1',kind:'rollout',segment:1,demandId:7,date:dt(9),target:40,history:[],guard:{metric:'cpa',direction:'up',threshold:10,days:2},createdAt:at,updatedAt:at,configuredAt:at};
  return {row,plan,group};
}
test('flat spend and adverse CPA use only the selected placement; snooze, zero spend and SID reset',()=>{
  const app=workspace(),{row,plan,group}=fixture(),check=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(check.pairs.length,1);assert.equal(check.status,'护栏越线');
  assert.equal(check.pairs[0].observations[0].spend,0);assert.equal(check.pairs[0].observations[0].change,525);
  const inbox=app.assistantInbox([row],[plan],'',dt(8),Date.parse(at));
  assert.ok(inbox.some(i=>i.rollout));assert.ok(!inbox.some(i=>i.placement==='详情页'));
  const next={...plan,history:[{at,review:dt(10),check,signals:app.rolloutSignals(check)}]};
  assert.equal(app.rolloutReminder(row,next,dt(9)),null);
  group.days[2].values[5]=0;assert.match(app.rolloutReminder(row,next,dt(9)).reason,/零消耗/);
  assert.equal(app.rolloutReminder({...row,segmentHistory:[{}]},next,dt(9)),null);
  assert.equal(app.rolloutCheck({...row,sidStart:dt(7)},plan.guard,dt(8)).status,'证据不足');
  assert.ok(app.rolloutReminder(row,next,dt(10)).reason.includes('复查'));
});
test('save and reread a plan and its evidence, prevent loss of previous decisions',async()=>{
  const db=openDatabase(':memory:'),app=workspace(),{row,plan}=fixture();
  try{
    const check=app.rolloutCheck(row,plan.guard,dt(8)),p=app.recordRolloutCheck(plan,check,at);
    assert.equal(app.recordRolloutCheck(p,check,at),p);
    p.history=[{at,review:dt(9),outcome:'延后复查',note:'核对深转化',signals:app.rolloutSignals(check),check}];
    const post=(revision,v,actor)=>workspaceApi(new Request('https://test/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,changes:[{c:'assistantItems',k:plan.id,v}]})}),db,'',actor);
    assert.equal((await post(0,p,{workAssistant:false})).status,403);
    assert.equal((await post(0,p,{workAssistant:true})).status,200);
    const data=await (await workspaceApi(new Request('https://test/api/workspace'),db)).json();
    assert.equal(data.records.assistantItems[0].history[0].check.pairs[0].observations[0].change,525);
    assert.equal((await post(1,{...p,history:[]},{workAssistant:true})).status,409);
  }finally{db.close();}
});
test('company model can request a specific SID pair and receives only that group’s observations',async()=>{
  const calls=[],env={ONE_API_BASE_URL:'https://gateway.test/v1',ONE_API_KEY:'example'};
  const fetcher=async(url,opts)=>{
    if(url.endsWith('models'))return Response.json({data:[{id:'model'}]});
    const body=JSON.parse(opts.body);calls.push(body);
    const msg=body.tools?{tool_calls:[{id:'call-1',type:'function',function:{name:'inspect_group',arguments:'{"index":1}'}}]}:{content:'核对 B 组的转化。'};
    return Response.json({choices:[{message:msg}]});
  };
  const datum=[dt(7),20,21,5,0,-2,500,500];
  const req=new Request('https://desk/api/assistant/summary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'model',task:'rollout',evidence:{title:'计划放量',groups:['A / B1','A / B2'].map(label=>({label,state:'护栏越线',days:[datum]}))}})});
  const result=await (await assistantAiApi(req,env,fetcher)).json();assert.ok(result.summary);
  const reading=JSON.parse(calls[1].messages.at(-1).content);assert.equal(reading.label,'A / B2');assert.deepEqual(reading.days[0],datum);
});

test('missing placement remains visible and recovers before review even with an ongoing breach',()=>{
  const app=workspace(),{row,group,plan}=fixture();
  row.trackingPlacements.push('详情页');row.metricGroups=[group];
  const original=group.days.map(d=>d.values[7]);
  group.days.forEach(d=>{d.values[7]=50;});
  const incomplete=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(incomplete.status,'证据不足');
  assert.match(app.sidSpendReadings(row,dt(7)).pending,/详情页/);
  assert.match(app.rolloutCoverage(incomplete),/1\/2.*详情页/);
  group.days.forEach((d,i)=>{d.values[7]=original[i];});
  const check=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(check.status,'护栏越线');
  plan.history=[{at,outcome:'延后复查',review:dt(10),note:'',signals:app.rolloutSignals(check),check}];
  assert.equal(app.rolloutReminder(row,plan,dt(9)),null);
  row.metricGroups.push({...group,placement:'详情页',days:group.days.map(d=>({...d,values:[1000,1000,200,200,1000,1000,50,50]}))});
  const reminder=app.rolloutReminder(row,plan,dt(9));
  assert.match(reminder.reason,/数据已补齐：详情页/);assert.match(reminder.reason,/护栏越线/);
  assert.match(reminder.reason,/截至 2026-12-08.*2\/2/);
  const history=app.rolloutPreviousDecision(plan);
  assert.equal(history.outcome,'延后复查');assert.equal(history.review,dt(10));assert.equal(history.groups[0].change,525);
});

test('home and full experiment views resolve the same configured multi-SID pair from daily facts',async t=>{
  const app=workspace(),{row,group,plan}=fixture(),db=openDatabase(':memory:');t.after(()=>db.close());
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),date=offset=>app.revDay(today,offset);
  vm.runInContext('reportToday=()=>'+JSON.stringify(today),app);
  row.launchDate=date(-20);row.created=date(-21);row.metricGroups=[];
  row.experimentArms[1].sid='B,C';row.sid='B,C';
  row.sidDaily=[-16,-3,-2,-1].flatMap(offset=>['A','B','C'].map(sid=>({date:date(offset),updatedAt:date(offset+1)+'T00:05:00+08:00',
    placement:group.placement,sid,impressions:1000,clicks:200,assigned:sid==='A'?1000:500,spend:sid==='A'?1000:500,deep:sid==='A'?50:4})));
  await db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','7',?)").bind(JSON.stringify(row))]);
  const read=async query=>(await (await workspaceApi(new Request('https://test/api/workspace'+query),db)).json()).records.demands[0];
  const full=await read(''),home=await read('?view=home');
  assert.equal(full.sidDaily.length,12);assert.deepEqual(home.sidDaily,full.sidDaily);
  const check=app.rolloutCheck(full,plan.guard,today);
  assert.equal(check.status,'护栏越线');assert.equal(check.pairs[0].observations.at(-1).change,525);
  assert.deepEqual(app.rolloutCheck(home,plan.guard,today),check);
  assert.equal(app.sidSpendReadings(full).readings[0].metrics.find(m=>m.label==='CPA').lift,525);
  assert.match(app.rolloutReminder(home,plan,today).reason,/525%/);
  const partial={...full,sidDaily:full.sidDaily.filter(d=>d.sid!=='C')};
  assert.equal(app.rolloutCheck(partial,plan.guard,today).status,'证据不足');
  assert.equal(app.rolloutCheck({...full,sidStart:date(-1)},plan.guard,today).status,'证据不足');
});

test('compact SID history preserves original dates, ordering, sparse coverage and precise zero-valued readings',async()=>{
  await import('../dist/home-series.js');
  const facts=Array.from({length:90},(_,i)=>({date:new Date(Date.UTC(2026,8,2*i+1)).toISOString().slice(0,10),
    sid:i%2?'B':'A',placement:'feed',impressions:0,clicks:i,spend:i/3,deep:0,updatedAt:'2026-12-01T00:00:00Z'}));
  const packed=FlowHomeSeries.pack(facts);
  assert.ok(JSON.stringify(packed).length<JSON.stringify(facts).length/2);
  assert.deepEqual(JSON.parse(JSON.stringify(FlowHomeSeries.unpack(packed))),facts);
  assert.equal(FlowHomeSeries.pack([...facts,{...facts[0],assigned:0}]),null);
});

test('a risky rollout requires a reason or future review without changing normal decisions',()=>{
  const app=workspace(),{row,plan}=fixture(),check=app.rolloutCheck(row,plan.guard,dt(8));
  for(const status of ['零消耗','护栏越线','证据不足']){
    const decide=(note,review='')=>app.rolloutDecisionError({...check,status},'按计划放量',review,note,dt(8));
    assert.match(decide('   '),/依据/);
    assert.equal(decide('已核对投放范围'),'');
    assert.equal(decide('',dt(9)),'');
    assert.match(decide('',dt(8)),/明天/);
  }
  const ok={status:'未触发护栏',pairs:[{status:'未触发护栏',observations:[{}]}],missing:[]};
  assert.equal(app.rolloutDecisionError(ok,'按计划放量','','',dt(8)),'');
  assert.match(app.rolloutDecisionError({...ok,missing:['策略 C']},'按计划放量','','',dt(8)),/依据/);
});
