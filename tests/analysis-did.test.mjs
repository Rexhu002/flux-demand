import test from 'node:test';
import assert from 'node:assert/strict';
import {day,experiment,reviewHost,json} from './review-fixture.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {validateProjectAnalysis} from '../adapters/project/contract.mjs';
import {agentApi} from '../server/agent.mjs';
import '../dist/experiment-core.js';

const root='/api/agent/v1/',values=(c,t)=>({'arm-1':c,'arm-2':t});
async function setup(t){
  const app={id:'did',company:'default',token:'z'.repeat(42),label:'模拟两期分析',demandIds:['1'],
    actions:['project.context.read','project.analysis.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app])}});
  await h.save(experiment());
  const {generation}=(await json(h.call(root+'connectors'))).connectors[0];
  await json(h.call(root+'connectors',{connector:app.id,enabled:true,generation}));
  const client=projectClient({...app,url:'https://flowdesk.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const context=await client.context('1'),{experiment:e}=context;
  assert.equal(e.did.startDate,day(1));assert.equal(e.ordinary.startDate,day(5));
  const b={schemaVersion:1,analysisId:'did-1',demandId:'1',segment:1,configVersion:e.configVersion,generatedAt:new Date().toISOString(),
    skill:{id:'quality',version:'1'},question:{id:'leads',label:'有效率'},
    scope:{startDate:day(5),endDate:day(7),excludedDates:[],placements:e.placements,
      armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean',
      did:{startDate:day(1),baselineEnd:day(3),intervention:day(4),coveredDates:[day(1),day(2),day(3)],excludedDates:[]}},
    provenance:{provider:'mock',jobRef:'job',coverage:'complete',dataThrough:day(7)},
    facts:[{key:'rate',label:'有效率',unit:'%',basis:'daily_mean',before:values(20,21),values:values(24,22)}],
    qualityChecks:[],limitations:[],recommendations:[],inferences:[]};
  return {...h,client,context,b};
}
test('DID and ordinary receipts coexist with identical Skill / question; historical and brief reads retain paired scope',async t=>{
  const {b,context,client,call}=await setup(t);
  const ordinary=structuredClone(b);
  delete ordinary.scope.did;delete ordinary.facts[0].before;delete ordinary.facts[0].basis;
  const old=await client.analysis(context,{...ordinary,analysisId:'ordinary'});
  const {id}=await client.analysis(context,b);
  assert.ok((await client.analysis(context,b)).replayed);
  const current=(await client.questions('1')).items;
  assert.equal(current.length,2);
  assert.ok(current.every(c=>c.status==='ready'));
  assert.deepEqual(new Set(current.map(c=>c.latestAttempt.id)),new Set([old.id,id]));
  const p=(await json(call(root+'analysis-results?view=questions&ids=1&metricOrder=spend'))).items;
  const projected=p.find(c=>c.latestAttempt.id===id).latestAttempt;
  assert.deepEqual(projected.scope,b.scope);
  assert.deepEqual(projected.baseline,{eligibleDays:3,coveredDays:3});
  assert.deepEqual(projected.facts[0].before,values(20,21));
  assert.deepEqual(projected.didComparison.pairs,[{key:'rate',aggregation:'sid_macro_mean',control:'arm-1',treatment:'arm-2',
    reference:25,effect:-3,relativePct:-12}]);
  assert.deepEqual(current.find(c=>c.latestAttempt.id===id).latestAttempt.didComparison,projected.didComparison);
  assert.equal(current.find(c=>c.latestAttempt.id===old.id).latestAttempt.didComparison,undefined);
  const missing=structuredClone(b);
  missing.analysisId='gap';missing.provenance.coverage='partial';missing.limitations=['空转期第二日待核对'];
  missing.scope.coveredDates=[day(5),day(6),day(7)];
  missing.scope.did.coveredDates=[day(1),day(3)];
  await client.analysis(context,missing);
  const gap=(await client.questions('1')).items.find(c=>c.latestAttempt.scope.did);
  assert.equal(gap.latestValidResult.id,id);assert.equal(gap.latestAttempt.baseline.coveredDays,2);
  assert.equal(gap.status,'partial');assert.deepEqual(gap.latestAttempt.didComparison.pairs,[]);
  const signals=await client.attention('1');
  assert.equal(signals.projects['1'].total,2);
  assert.deepEqual(signals.items.map(x=>[x.key,x.kind,x.method,x.baseline.coveredDays,x.coveredDays]),
    [[gap.key,'wait','did',2,3]]);
  missing.analysisId='subset';missing.scope.did.excludedDates=[day(2)];
  missing.scope.did.coveredDates=[day(1)];
  await client.analysis(context,missing);
  const changed=(await client.questions('1')).items.find(c=>c.latestAttempt.scope.did);
  assert.equal(changed.latestValidResult,null);assert.ok(changed.otherScopeResult.differences.includes('baselineExcluded'));
  const [signal]=(await client.attention('1')).items;
  const direct=await client.question('1',signal.receipt,signal.key);
  assert.deepEqual(direct.items,[changed]);
  assert.equal(direct.items[0].otherScopeResult.id,id);
  assert.deepEqual(signal.period.did,{startDate:day(1),baselineEnd:day(3),intervention:day(4),excludedDays:1});
  assert.equal(signal.period.startDate,day(5));assert.equal(signal.period.endDate,day(7));
  assert.equal(signal.period.excludedDays,0);
  assert.deepEqual(signal.baseline,{eligibleDays:2,coveredDays:1});
});
test('DID enforces both segments of paired evidence and never infers pre values from zero or missing arms',async t=>{
  const {b,context,client}=await setup(t);
  const valid=x=>validateProjectAnalysis(x,context);
  for(const mutate of [
    x=>x.scope.did.intervention=day(5), x=>x.scope.did.baselineEnd=day(4),x=>x.scope.startDate=day(4),
    x=>x.scope.did.coveredDates.pop(),x=>x.scope.did.excludedDates.push(day(1)),x=>x.scope.did.startDate='2024-12-31',
    x=>x.scope.did.coveredDates[1]=day(1),x=>x.facts[0].basis='total',x=>delete x.facts[0].before,
    x=>x.facts[0].before=values(null,1),x=>x.facts[0].before.extra=2,x=>x.leadDays=[]
  ]){
    const copy=structuredClone(b);mutate(copy);assert.throws(()=>valid(copy),{agentStatus:422});
  }
  assert.throws(()=>validateProjectAnalysis(b,{...context,experiment:{...context.experiment,did:null}}),{agentStatus:422});
  b.facts[0].before=values(null,0);b.limitations=['对照组未产出'];
  await client.analysis(context,b);
  assert.equal((await client.questions('1')).items[0].status,'needs_review');
  const {didContrast}=globalThis.FlowExperimentCore;
  assert.equal(didContrast(null,0,24,22),null);
  assert.deepEqual(didContrast(0,0,24,22),{reference:24,effect:-2});
  assert.deepEqual(didContrast(20,21,24,22),{reference:25,effect:-3});
});
