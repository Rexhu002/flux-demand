import test from 'node:test';
import assert from 'node:assert/strict';
import {day,json} from './review-fixture.mjs';
import {fixture} from './lead-comparison-fixture.mjs';
import {agentApi} from '../server/agent.mjs';

const profile=(route,provider,upstreams)=>({route,provider,upstreams,skillId:'leads',skillVersion:'1',
  attribution:'example-week',definition:'example-qualified'});
function register(h,left={},right={}){
  h.apps[0].leadSource={...profile('agent','dashboard',['private-events','private-charges']),...left};
  h.apps[1].leadSource={...profile('code','records',['private-report']),...right};
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
}
async function check(h){
  const viaWeb=await h.ws.compareLeads({projectId:1,question:'quality'});
  const result=await h.reader.compareLeads('1',{question:'quality'});
  assert.deepEqual(result,viaWeb);
  assert.equal(result.requiresHumanDecision,true);
  assert.doesNotMatch(JSON.stringify(viaWeb),/private-|leadPathStamp|secret-job|example-week|example-qualified/);
  if(result.lineage)assert.equal(result.lineage.independence,'unknown');
  return result;
}

test('two registered paths share the Workspace comparison, retain watermarks and protect registry aliases',async t=>{
  const h=await fixture(t,{places:['甲','乙'],arms:3});
  register(h);
  const left=await h.submit(h.report);
  await h.submit(h.warehouse);
  const r=await check(h);
  assert.equal(r.state,'different');
  const {message,...proof}=r.lineage.check;
  assert.deepEqual(proof,{state:'declared_separate',routes:['agent','code'],definition:'same',attribution:'same',
    upstreams:'declared_disjoint',dataThrough:day(7)});
  assert.equal(r.lineage.message,message);
  assert.equal(r.original.pairs.length,2);
  assert.ok(r.original.pairs.every(p=>p.opposite));
  const saved=h.sql('SELECT payload FROM project_analysis');
  assert.ok(saved.every(({payload})=>/^[0-9a-f]{64}$/.test(JSON.parse(payload).leadPathStamp)));
  assert.doesNotMatch(JSON.stringify(saved),/private-|example-week|example-qualified/);
  const history=await h.reader.history('1'),evidence=await h.reader.evidence('1',left.id);
  assert.doesNotMatch(JSON.stringify([history,evidence,await h.reader.questions('1'),
    await json(h.call('/api/agent/v1/connectors'))]),/leadPathStamp|leadSource|private-|example-week|example-qualified/);
  h.restart();
  register(h,{upstreams:['PRIVATE-CHARGES','private-Events','private-events']});
  assert.deepEqual(await check(h),r);
  await assert.rejects(h.other.compareLeads('1'),e=>[403,404].includes(e.status));
  await h.toggle(h.apps[1],false);
  const revoked=await check(h);
  assert.equal(revoked.state,'waiting');assert.equal(revoked.lineage,undefined);
  assert.equal(revoked.sources.length,1);
});

test('same role, provider, job, or overlapping dependency cannot claim independent evidence even on exact agreement',async t=>{
  for(const [overrides,state,job] of [
    [{upstreams:['PRIVATE-CHARGES','private-report']},'shared'],
    [{route:'agent'},'same_route'],
    [{provider:'dashboard'},'same_provider','other-job'],
    [{provider:'dashboard'},'shared','secret-job']
  ]){
    const h=await fixture(t);
    register(h,{},overrides);
    await h.submit(h.report);
    await h.submit(h.warehouse,b=>{
      if(job)Object.assign(b.provenance,{provider:'dashboard',jobRef:job});
      for(const row of b.leadDays)row.groups['arm-2'].valid=32;
    });
    const r=await check(h);
    assert.equal(r.state,'matched');
    assert.equal(r.lineage.check.state,state);
    if(overrides.upstreams)assert.equal(r.lineage.check.upstreams,'overlap');
  }
});

test('incompatible definitions or attribution block the comparison before adjusting dates',async t=>{
  for(const key of ['definition','attribution']){
    const h=await fixture(t);
    register(h,{[key]:'different-rule'});
    const a=await h.submit(h.report),b=await h.submit(h.warehouse);
    const r=await check(h);
    assert.deepEqual([r.state,r.reason,r.lineage.check.state],['not_comparable','lead_rules','incompatible']);
    assert.deepEqual(r.mismatch,[key]);
    const narrow=await h.reader.compareLeads('1',{receipts:[b.id,a.id],excluded:[day(6)]});
    assert.equal(narrow.original,undefined);assert.equal(narrow.exploration,undefined);
    assert.deepEqual(narrow.lineage.check.routes,['code','agent']);
    assert.equal(narrow.state,'not_comparable');
  }
});

test('registry changes do not relabel old data, grant access or allow the submitter to register itself',async t=>{
  const h=await fixture(t);
  await h.submit(h.report);await h.submit(h.warehouse);
  register(h);
  assert.equal((await check(h)).lineage.check.state,'unregistered');
  await h.submit(h.report,b=>{b.skill.version='2';});
  await h.submit(h.warehouse);
  assert.equal((await check(h)).lineage.check.state,'unregistered');
  await h.submit(h.report);
  const old=await check(h);
  assert.equal(old.lineage.check.state,'declared_separate');
  const row=JSON.parse(h.sql('SELECT payload FROM project_analysis ORDER BY seq DESC LIMIT 1')[0].payload);
  const {schemaVersion,demandId,segment,configVersion,skill,question,scope,provenance,facts,
    qualityChecks,leadDays,inferences,limitations,recommendations,generatedAt,leadPathStamp}=row;
  const forged={schemaVersion,demandId,segment,configVersion,skill,question,scope,provenance,facts,
    qualityChecks,leadDays,inferences,limitations,recommendations,generatedAt,leadPathStamp,analysisId:crypto.randomUUID()};
  const r=await agentApi(new Request('https://example.test/api/agent/v1/analysis-results?company=default',{
    method:'POST',headers:{authorization:'Bearer '+h.apps[0].token,'Content-Type':'application/json'},
    body:JSON.stringify(forged)}),h.db,h.env);
  assert.equal(r.status,422);
  assert.deepEqual(await check(h),old);
  register(h,{upstreams:['revised']});
  const stale=await check(h);
  assert.equal(stale.state,'needs_review');assert.equal(stale.lineage.check.state,'changed');
  assert.equal(stale.original,undefined);
  await h.submit(h.report);
  assert.equal((await check(h)).lineage.check.state,'declared_separate');
  delete h.apps[0].leadSource;
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  assert.equal((await check(h)).lineage.check.state,'changed');
  for(const config of [{route:'ai'},{upstreams:[]},{upstreams:['含空格 示例']},{unknown:true}]){
    register(h,config);
    const r=await check(h);
    assert.equal(r.state,'needs_review');assert.equal(r.lineage.check.state,'invalid');
    assert.equal(r.original,undefined);
  }
});

test('a new pending transmission cannot borrow the prior value or its watermark',async t=>{
  const h=await fixture(t);
  register(h);
  await h.submit(h.report);await h.submit(h.warehouse);
  await h.submit(h.warehouse,b=>{
    delete b.leadDays;b.facts=[];b.qualityChecks=[];b.inferences=[];b.limitations=['等待补数'];
    Object.assign(b.provenance,{coverage:'pending',dataThrough:null});
  });
  const r=await check(h);
  assert.equal(r.state,'waiting');assert.equal(r.lineage.check.dataThrough,null);
  assert.equal(r.original,undefined);assert.deepEqual(r.sources.map(s=>s.dataThrough),[day(7),null]);
});

test('a company-side rule change invalidates both the pinned draft comparison and the narrowed live view',async t=>{
  const h=await fixture(t);
  register(h);
  const l=await h.submit(h.report),r=await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  const receipts=[l.id,r.id],draft='保留人工意见，等待核对';
  const {id}=await h.ws.saveAnalysisDraft({report,draft,eventId:crypto.randomUUID(),leadReceipts:receipts});
  const initial=await h.ws.resumeThread({id});
  assert.equal(initial.live.leadCheck.comparison.lineage.check.state,'declared_separate');
  assert.equal(initial.live.leadCheck.comparison.exploration.pairedDays,2);
  register(h,{attribution:'new-window'});
  const now=await h.ws.compareLeads({report,receipts});
  assert.equal(now.state,'needs_review');assert.equal(now.reason,'lead_registration');
  assert.equal(now.exploration,undefined);
  const after=await h.ws.resumeThread({id});
  assert.equal(after.live.leadCheck.state,'needs_review');assert.ok(!after.live.leadCheck.comparison);
  assert.deepEqual(after.turns,initial.turns);assert.equal(after.thread.work.draft,draft);
});
