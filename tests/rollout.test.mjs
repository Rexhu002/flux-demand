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

test('coverage enumerates configured control × treatment × placement and recovers only the missing pair',()=>{
  const app=workspace(),{row,group,plan}=fixture();
  for(const date of group.days)date.values[7]=50;
  row.experimentArms.push({role:'control',sid:'C',name:'第二对照'});
  const check=()=>app.rolloutCheck(row,plan.guard,dt(8));
  const partial=check(),coverage=app.rolloutCoverage(partial);
  assert.equal(partial.status,'证据不足');
  assert.equal(partial.pairs.length,1);
  assert.match(coverage,/1\/2.*推荐.*对照 SID C.*实验 SID B/);
  assert.doesNotMatch(coverage,/证据完整/);
  assert.equal(app.rolloutRecovered(partial,partial).length,0);
  assert.match(app.sidSpendReadings(row,dt(7)).pending,/推荐.*C.*B/);
  const missing=app.yesterdayEvidence([row],dt(7),{primary_metric:'cpa',threshold:10}).find(i=>i.controlSid==='C');
  assert.equal(missing.state,'待匹配');
  assert.equal(missing.sid,'B');
  assert.equal(missing.placement,'推荐');
  assert.ok(app.assistantPairs(row).some(p=>p.controlSid==='C'&&p.sid==='B'&&p.placement==='推荐'));
  row.metricGroups.push({...group,controlSid:'C'});
  assert.deepEqual(Array.from(app.rolloutRecovered(partial,check()),p=>p.control),['C']);
  assert.match(app.rolloutCoverage(check()),/证据完整 2\/2/);
  row.trackingPlacements.push('详情页');
  row.experimentArms.push({role:'treatment',sid:'D',name:'新策略'});
  assert.match(app.rolloutCoverage(check()),/2\/8/);
  assert.match(app.rolloutCoverage(check()),/详情页.*对照 SID C.*实验 SID D/);
  for(const date of group.days)date.values[7]=8;
  assert.equal(check().status,'护栏越线','an observed breach must remain visible when another pair is missing');
  assert.match(app.rolloutCoverage(check()),/2\/8/);
});

test('guard thresholds compare raw daily ratios inclusively without rounding a neighbour onto the line',()=>{
  const app=workspace(),{row,group,plan}=fixture();
  const status=(treatment,direction='up',threshold=10)=>{
    for(const day of group.days)day.values=[1000,1000,200,200,520,treatment,6,6];
    return app.rolloutCheck(row,{...plan.guard,threshold,direction},dt(8)).status;
  };
  const hit='护栏越线',clear='未触发护栏';
  assert.deepEqual([571.99,572,572.01].map(t=>status(t)),[clear,hit,hit]);
  assert.deepEqual([468.01,468,467.99].map(t=>status(t,'down')),[clear,hit,hit]);
  assert.equal(status(571.9999999999999),clear);
  assert.equal(status(572.052,'up',10.01),hit);
  status(572);
  const profile={primary_metric:'cpa',metricLabel:'CPA',threshold:10};
  assert.equal(app.yesterdayEvidence([row],dt(7),profile)[0].state,'指标异动');
  assert.equal(app.assistantGroupEpisodes(row,app.activeSegment(row),group,dt(7),profile)[0].episode.affectedDays,2);
  // 10% lower normalized spend, CPA +10% exactly. Raw volume and ratio have different denominators.
  for(const day of group.days)day.traffic=[90,110];
  const settings={agenda:false,metrics:true,quality:true,threshold:10,cpa:10,streak:2};
  assert.equal(app.assistantRuleItems([row],dt(8),settings).filter(i=>i.episode).length,1);
  assert.equal(app.rolloutCheck(row,{...plan.guard,metric:'cost',direction:'down'},dt(8)).status,hit);
  for(const day of group.days)day.values[7]=0;
  assert.equal(app.rolloutCheck(row,plan.guard,dt(8)).status,'证据不足');
});

test('allocation evidence is symmetric at the minimum expected count, including decimal shares',()=>{
  const app=workspace();
  for(const plan of [[90,10],[10,90],[0.9,0.1],[0.1,0.9]]){
    const counts=plan[0]>plan[1]?[90,10]:[10,90];
    const signal=app.assignmentSignal(counts,plan);
    assert.equal(signal?.flag,false);
    const reverse=[...counts].reverse(),other=[...plan].reverse();
    assert.equal(app.assignmentSignal(reverse,plan).bound,app.assignmentSignal(counts,other).bound);
    assert.equal(app.assignmentSignal(reverse,plan).flag,true);
  }
  assert.equal(app.assignmentSignal([89,10],[90,10]),null);
  assert.equal(app.assignmentSignal([90,10],[90.01,9.99]),null);
  const group={controlShare:90,share:10};
  assert.equal(app.assignmentReview(group,[{traffic:[90,10]}],[90,10]).state,'unknown');
  assert.equal(app.assignmentReview(group,[{traffic:[90,10],assignmentUnit:'user'}],[90,10]).state,'clear');
});

test('overlapping reports cannot cover a different pair or silently resolve an ambiguous comparison',()=>{
  const app=workspace(),{row,group,plan}=fixture();
  for(const day of group.days)day.values[7]=50;
  row.experimentArms.push({role:'control',sid:'C',name:'备选对照'});
  row.metricGroups=[group,{...group}];
  const partial=app.rolloutCheck(row,plan.guard,dt(8));
  assert.match(app.rolloutCoverage(partial),/0\/2.*重复/);
  row.metricGroups.push({...group,controlSid:'C'});
  const next=app.rolloutCheck(row,plan.guard,dt(8));
  assert.match(app.rolloutCoverage(next),/1\/2/);
  assert.equal(next.status,'证据不足');
  assert.deepEqual(Array.from(app.rolloutRecovered(partial,next),p=>p.control),['C']);
});

test('external totals and custom rate denominators are compared without any traffic rescaling',()=>{
  const app=workspace(),{row,group,plan}=fixture();
  row.monitorVersion='sample-v1';
  Object.assign(group,{controlShare:90,share:10,externalBasis:'外部组总量',custom:true});
  for(const day of group.days){
    delete day.traffic;
    day.values=[1000,1000,200,200,520,572,6,6,520,468,1000,1000];
  }
  const check=(metric,direction)=>app.rolloutCheck(row,{...plan.guard,metric,direction},dt(8));
  assert.equal(check('cost','up').status,'护栏越线');
  assert.equal(check('cost','down').status,'未触发护栏');
  assert.equal(check('cvr','down').status,'护栏越线');
  for(const day of group.days)day.values[9]=468.01;
  assert.equal(check('cvr','down').status,'未触发护栏');
  group.mean=true;
  assert.equal(app.rolloutCheck(row,{...plan.guard,minDeep:5},dt(8)).status,'证据不足');
});

test('effective acquisition cost remains a separate manual check, including earlier ordinary CPA plans and saved snapshots',async t=>{
  const app=workspace(),{row,group,plan}=fixture(),db=openDatabase(':memory:');t.after(()=>db.close());
  app.esc=String;
  for(const d of group.days)d.values=[1000,1000,100,100,100,110,10,11];
  const before=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(before.status,'未触发护栏');
  for(const label of ['有效 CPA','有效CPA','有效线索成本','valid_cpa','valid-cpa']){
    row.guardrail=label+' 上涨 12% 先暂停';
    const guard=app.proposedGuard(row);
    assert.equal(guard.metric,'valid_cpa');assert.equal(guard.threshold,12);
  }
  row.guardrail='有效 CPA 上涨 12% 先暂停';
  const guard=app.proposedGuard(row),check=app.rolloutCheck(row,guard,dt(8));
  assert.equal(check.status,'证据不足');
  assert.match(app.rolloutCoverage(check),/有效 CPA.*有效线索/);
  assert.doesNotMatch(app.rolloutCoverage(check),/证据完整/);
  assert.ok(check.pairs[0].observations.every(o=>o.change===null&&o.control===null&&o.treatment===null));
  assert.match(app.rolloutConfig(row,null),/value="valid_cpa" selected/);
  assert.match(app.rolloutTable(check),/去重/);
  assert.ok(app.rolloutDecisionError(check,'按计划放量','','',dt(8)));
  assert.equal(app.rolloutDecisionError(check,'按计划放量','','线下核对过回执',dt(8)),'');
  const old=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(old.status,'证据不足');
  assert.equal(old.pairs[0].observations[0].change,0);
  assert.match(app.rolloutCoverage(old),/有效 CPA/);
  assert.match(app.rolloutTable(old),/有效 CPA 待人工核对/);
  for(const d of group.days)d.values[5]=220;
  const warning=app.rolloutCheck(row,plan.guard,dt(8));
  assert.equal(warning.status,'护栏越线');
  assert.match(app.rolloutCoverage(warning),/有效 CPA/);
  const p=app.recordRolloutCheck({...plan,guard},check,at);
  const post=v=>workspaceApi(new Request('https://test/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision:0,changes:[{c:'assistantItems',k:p.id,v}]})}),db,'',{workAssistant:true});
  const forged=structuredClone(p);forged.snapshots[0].check.pairs[0].observations[0].change=14;
  assert.equal((await post(forged)).status,400);
  forged.snapshots[0].check.pairs[0].observations[0].change=null;
  forged.snapshots[0].check.status='未触发护栏';
  assert.equal((await post(forged)).status,400);
  const history={at,check,signals:[],outcome:'按计划放量',note:' ',review:''};
  assert.equal((await post({...p,history:[history]})).status,400);
  assert.equal(app.proposedGuard({guardrail:'有效 CPA 待确认，CTR 下降 3%'}).threshold,10);
  assert.equal((await post(p)).status,200);
  const persisted=await (await workspaceApi(new Request('https://test/api/workspace'),db)).json();
  assert.equal(persisted.records.assistantItems[0].snapshots[0].check.status,'证据不足');
  assert.equal(app.proposedGuard({guardrail:'普通 CPA 上涨 8%'}).metric,'cpa');
  assert.equal(app.proposedGuard({}).metric,'cpa');
});
