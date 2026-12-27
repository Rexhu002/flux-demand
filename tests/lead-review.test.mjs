import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,reviewHost,json} from './review-fixture.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {validateProjectAnalysis} from '../adapters/project/contract.mjs';
import {agentApi} from '../server/agent.mjs';
import {leadReview} from '../server/lead-review.mjs';

const now=Date.now(),date=n=>new Date(now+28800000-86400000*n).toISOString().slice(0,10);
const at=new Date(now).toISOString();
const config={project:{demandId:'1',state:'实验中'},experiment:{segment:1,configVersion:'v1',
  ordinary:{startDate:date(7),endDate:date(1),excludedDates:[]},placements:['卡片','列表'],
  arms:[{id:'arm-1',name:'对照',role:'control'},{id:'arm-2',name:'策略',role:'treatment'}]}};
const guard={metric:'valid_cpa',direction:'up',threshold:10,days:2};
const values=(x,y)=>({'arm-1':x,'arm-2':y});
function analysis(ctx=config){
  return {schemaVersion:1,analysisId:'sample-1',demandId:'1',segment:1,configVersion:ctx.experiment.configVersion,generatedAt:at,
    skill:{id:'quality',version:'1'},scope:{startDate:date(3),endDate:date(1),excludedDates:[],placements:['卡片'],
      armIds:['arm-1','arm-2'],aggregation:'group_sum'},
    provenance:{provider:'demo',jobRef:'job-ref',coverage:'complete',dataThrough:date(1)},
    facts:[{key:'spend',unit:'元',label:'消耗',values:values(1560,1716)}],
    leadDays:[3,2,1].map(n=>({date:date(n),unlinked:0,duplicates:0,conflicts:0,
      groups:values({spend:520,deep:10,valid:8},{spend:572,deep:20,valid:8})})),
    qualityChecks:[],limitations:[],inferences:['模拟解释'],recommendations:[]};
}
function evaluate(b,opts={}){
  const a={...b,...validateProjectAnalysis(b,config,now),arms:config.experiment.arms};
  a.leadReview=leadReview(a,{now,guard,...opts});
  return a;
}
const base='/api/agent/v1/',questions=base+'analysis-results?view=questions&';
async function fixture(t){
  const app={id:'quality',company:'default',token:'z'.repeat(42),label:'测试',demandIds:['1'],
    actions:['project.context.read','project.analysis.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app])}});
  const row={...experiment({did:false}),sidDaily:[],expEnd:date(1),expStart:date(7),sidStart:date(8)};
  const plan={id:'rollout-1-1',kind:'rollout',demandId:1,segment:1,guard,date:'',target:null,history:[],
    createdAt:at,updatedAt:at,configuredAt:at};
  await h.write([{c:'demands',k:'1',v:row},{c:'assistantItems',k:plan.id,v:plan}]);
  const toggle=async enabled=>{
    const {generation}=(await json(h.call(base+'connectors'))).connectors[0];
    await json(h.call(base+'connectors',{connector:app.id,enabled,generation}));
  };
  await toggle(true);
  const client=projectClient({...app,url:'https://flowdesk.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const context=await client.context('1');
  const get=async(batch=false)=>(await json(h.call(questions+(batch?'ids=1':'demandId=1')))).items[0];
  return {...h,client,context,get,toggle,row};
}

test('one authorized receipt drives daily evidence, compact brief and history without exposing an assistant plan to services',async t=>{
  const h=await fixture(t),b=analysis(h.context);
  const {id}=await h.client.analysis(h.context,b);
  assert.equal((await h.client.analysis(h.context,b)).replayed,true);
  const first=await h.get(),a=first.latestAttempt,r=a.leadReview;
  assert.equal(first.status,'ready');
  assert.equal(r.attention,true);
  assert.match(r.summary,/普通 CPA 与有效 CPA 方向相反/);
  assert.match(r.summary,/连续 2 日上涨 ≥ 10%/);
  assert.deepEqual({...r.pairs[0],ordinary:+r.pairs[0].ordinary.toFixed(8)},{control:'arm-1',treatment:'arm-2',ordinary:-45,effective:10,ratePoints:-40,costConflict:true,
    rateConflict:true,status:'crossed'});
  const brief=(await h.get(true)).latestAttempt;
  assert.equal(brief.receivedAt,a.receivedAt);
  assert.deepEqual(brief.leadReview,{attention:true,summary:r.summary});
  assert.doesNotMatch(JSON.stringify(brief),/leadDays|job-ref|模拟解释|groups|ratePoints|lead_guard/);
  const signal=await h.client.attention('1');
  assert.equal(signal.items[0].kind,'review');
  assert.match(signal.items[0].summary,/普通 CPA 与有效 CPA 方向相反/);
  assert.doesNotMatch(JSON.stringify(signal),/leadDays|threshold|连续 2 日|lead_guard|rollout/);
  assert.match((await json(h.call(base+'analysis-results?view=attention&ids=1'))).items[0].summary,/连续 2 日/);
  const app=await h.client.evidence('1',id);
  assert.equal(app.leadReview.rule,undefined);
  assert.match(app.leadReview.gap,/未应用/);
  assert.doesNotMatch(JSON.stringify(app),/threshold|连续 2 日/);
  assert.equal((await h.client.questions('1')).items[0].latestAttempt.leadReview.rule,undefined);
  assert.equal(JSON.parse(h.sql('SELECT payload FROM project_analysis')[0].payload).leadReview,undefined);
  const history=async()=>json(h.call(base+'analysis-results?view=history&demandId=1&receipt='+id));
  assert.deepEqual((await history()).items[0].leadReview,r);
  const changed=structuredClone(b);
  changed.analysisId='revised';
  changed.leadDays[1].unlinked=1;
  await h.client.analysis(h.context,changed);
  assert.equal((await h.get()).status,'needs_review');
  assert.match((await h.get()).latestAttempt.leadReview.gap,/关联质量/);
  const historical=(await history()).items[0].leadReview;
  assert.equal(historical.attention,false);assert.equal(historical.rule,undefined);
  assert.match(historical.gap,/历史/);
  await h.toggle(false);
  assert.equal(await h.get(true),undefined);
});

test('no gaps bridged, no zero or partial denominators, no duplicate or ambiguous data, no mixed placements',()=>{
  for(const mutate of [
    b=>{b.leadDays[2].groups['arm-2'].valid=0;},
    b=>{b.leadDays[1].duplicates=null;b.limitations=['重复情况未知'];},
    b=>{b.leadDays[0].conflicts=1;},
    b=>{b.qualityChecks=[{key:'pending',label:'待回流',status:'unknown',unit:'条',value:null}];},
    b=>{b.scope.placements.push('列表');},
    b=>{b.scope.excludedDates=[date(2)];b.leadDays.splice(1,1);b.facts[0].values=values(1040,1144);},
    b=>{b.provenance.coverage='partial';b.scope.coveredDates=[date(2),date(1)];b.leadDays.shift();
      b.facts[0].values=values(1040,1144);b.limitations=['仍有缺失'];}
  ]){
    const b=analysis();mutate(b);
    const r=evaluate(b).leadReview;
    assert.equal(r.pairs[0].status,'insufficient');assert.ok(r.gap);
    assert.doesNotMatch(r.summary,/连续/);
  }
  assert.match(evaluate(analysis(),{now:now+86400000}).leadReview.gap,/昨天/);
  assert.equal(evaluate(analysis(),{guard:{...guard,minDeep:11}}).leadReview.pairs[0].status,'insufficient');
  const b=analysis();
  b.leadDays[2].groups['arm-2'].spend=571.99999;
  b.facts[0].values['arm-2']=1715.99999;
  assert.equal(evaluate(b).leadReview.pairs[0].status,'not_crossed');
});

test('invalid daily shape, coverage, method or conflicting headline numbers reject only malformed submissions',()=>{
  for(const mutate of [
    b=>{b.scope.aggregation='sid_macro_mean';},
    b=>{b.leadDays.pop();},
    b=>{b.leadDays[0].date=date(2);},
    b=>{b.leadDays[0].date=date(4);},
    b=>{b.leadDays[0].groups['arm-3']={};},
    b=>{delete b.leadDays[0].groups['arm-2'];},
    b=>{b.leadDays[0].groups['arm-1'].valid=11;},
    b=>{b.leadDays[0].groups['arm-1'].deep=11.5;},
    b=>{b.leadDays[0].groups['arm-1'].spend=-1;},
    b=>{b.leadDays[0].groups['arm-1'].userId='forbidden';},
    b=>{b.leadDays[0].duplicates=null;},
    b=>{b.leadDays[0].conflicts=-1;},
    b=>{delete b.leadDays[0].unlinked;},
    b=>{b.facts.push({key:'valid_cpa',unit:'元',label:'有效',values:values(52,28.6)});},
    b=>{b.facts[0].values['arm-2']=100;}
  ]){
    const b=analysis();mutate(b);
    assert.throws(()=>validateProjectAnalysis(b,config,now),{agentStatus:422});
  }
  const b=analysis();b.facts.push({key:'valid-cpa',unit:'元',label:'有效',values:values(65,71.5)});
  assert.equal(evaluate(b).leadReview.pairs[0].status,'crossed');
});

test('aggregate facts never produce daily crossing, inferred denominators, cross-method comparisons or DID claims',()=>{
  const b=analysis();delete b.leadDays;
  b.scope.aggregation='sid_macro_mean';
  b.facts=[{key:'valid-cpa',unit:'元',label:'有效',values:values(42.72,60.24)},
    {key:'cpa',unit:'元',label:'普通',values:values(34.17,28.88)}];
  const a=evaluate(b),r=a.leadReview;
  assert.match(r.summary,/方向相反/);assert.equal(r.rule,undefined);assert.match(r.gap,/缺逐日/);
  assert.equal(r.pairs[0].ratePoints,null);
  a.scope.did={};assert.equal(leadReview(a),undefined);delete a.scope.did;
  b.facts[0].aggregation='pooled_weighted';
  assert.equal(evaluate(b).leadReview,undefined);
  delete b.facts[0].aggregation;
  b.facts.push({...b.facts[0],key:'valid_cpa'});
  assert.equal(evaluate(b).leadReview.pairs[0].effective,null);
  b.facts.pop();b.facts[0].values=values(0,99);
  assert.equal(evaluate(b).leadReview.pairs[0].effective,null);
  b.facts[0].values=values(99,0);
  assert.equal(evaluate(b).leadReview.pairs[0].effective,-100);
});

test('the receipt view exposes daily audit numbers and reversal without interpolating markup or fabricating brief detail',()=>{
  const a=evaluate(analysis());
  a.arms=[a.arms[0],{...a.arms[1],name:'<b>&实验'}];
  const panel=FlowBriefMetrics.leadPanel(a);
  assert.match(panel,/普通 CPA 与有效 CPA 方向相反/);assert.match(panel,/连续越线/);
  assert.match(panel,/520 \/ 10 \/ 8/);assert.match(panel,/572 \/ 20 \/ 8/);
  assert.match(panel,/&lt;b&gt;&amp;实验/);assert.doesNotMatch(panel,/<b>&实验/);
  assert.equal(FlowBriefMetrics.leadPanel({leadReview:{attention:true,summary:'摘要'}}),'');
  assert.equal(FlowBriefMetrics.leadPanel({}),'');
});

test('check every requested comparison, including a second control, and block subset or mismatched plans',()=>{
  const ctx=structuredClone(config),b=analysis();
  ctx.experiment.arms.push({id:'arm-3',name:'另一基准',role:'control'});
  const run=()=>leadReview({...b,...validateProjectAnalysis(b,ctx,now),arms:ctx.experiment.arms.filter(x=>b.scope.armIds.includes(x.id))},{now,guard});
  assert.match(run().gap,/全部实验臂/);
  b.scope.armIds.push('arm-3');b.facts[0].values['arm-3']=2100;
  for(const d of b.leadDays)d.groups['arm-3']={spend:700,deep:12,valid:8};
  const r=run();
  assert.equal(r.pairCount,2);
  assert.deepEqual(r.pairs.map(p=>p.status),['crossed','not_crossed']);
  assert.match(r.summary,/1 组有效 CPA/);
  assert.equal(evaluate(analysis(),{guard:{...guard,metric:'cpa'}}).leadReview.rule,undefined);
});

test('project visibility and assistant access apply at read time',async t=>{
  const h=await fixture(t);
  await h.client.analysis(h.context,analysis(h.context));
  await h.save({...h.row,visibility:'private'});
  assert.equal(await h.get(true),undefined);
  await assert.rejects(h.client.questions('1'),{status:404});
});

test('daily decimal costs that are exactly tied cannot create an opposite-direction risk',()=>{
  const compare=(control,treatment,validA=1,validB=2)=>{
    const b=analysis();
    b.facts[0].values=values(control.reduce((x,y)=>x+y),treatment.reduce((x,y)=>x+y));
    b.leadDays.forEach((d,i)=>{d.groups=values({spend:control[i],deep:1,valid:validA},{spend:treatment[i],deep:3,valid:validB});});
    return evaluate(b,{guard:null}).leadReview;
  };
  const r=compare([100.01,100.01,100.01],[300.03,300.03,300.03]);
  assert.equal(r.pairs[0].ordinary,0);
  assert.equal(r.pairs[0].effective,50);
  assert.equal(r.pairs[0].costConflict,false);
  assert.equal(r.pairs[0].rateConflict,false);
  assert.equal(r.attention,false);
  const equal=compare([0.1,0.2,0.3],[0.6,0.9,0.3],1,3).pairs[0];
  assert.deepEqual([equal.ordinary,equal.effective,equal.ratePoints],[0,0,0]);
  const exactEffective=compare([0.2,0.1,0.6],[0.7,0.2,0.9]).pairs[0];
  assert.equal(exactEffective.effective,0);
  assert.equal(exactEffective.costConflict,false);
  const tiny=compare([0.1,0.1,0.1],[0.3,0.3,0.29999999999999993]).pairs[0];
  assert.ok(tiny.ordinary<0);assert.equal(tiny.costConflict,true);
  assert.equal(compare([1e-8,2e-8,3e-8],[6e-8,9e-8,3e-8]).pairs[0].ordinary,0);
  const scaled=compare([1,1e-318,1],[4,3e-318,2]).pairs[0];
  assert.equal(scaled.ordinary,0);assert.equal(scaled.effective,50);
  assert.equal(compare([0,0,0],[1,2,3]).pairs[0].ordinary,null);
  assert.equal(compare([10,10,10],[0,0,0]).pairs[0].ordinary,-100);
});
