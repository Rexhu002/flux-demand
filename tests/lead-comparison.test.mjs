import test from 'node:test';
import assert from 'node:assert/strict';
import {day,json} from './review-fixture.mjs';
import {fixture} from './lead-comparison-fixture.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {workspaceClient} from '../adapters/workspace/client.mjs';

const endpoint='/api/agent/v1/analysis-results?view=lead-comparison&demandId=1';
test('two authorized v1 receipts locate daily differences and opposing effective costs without changing the project',async t=>{
  const h=await fixture(t);
  const left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const before=await json(h.call('/api/workspace'));
  const r=await json(h.call(endpoint+'&exclude='+day(6)));
  assert.equal(r.state,'different');
  assert.equal(r.segment,1);
  assert.deepEqual(r.sources.map(s=>s.receipt),[left.id,right.id]);
  assert.equal(r.lineage.independence,'unknown');
  const {original:o,exploration:e}=r;
  assert.equal(o.pairedDays,3);
  assert.deepEqual(o.left['arm-1'],{spend:4200,deep:120,valid:84,validCpa:50});
  assert.deepEqual(o.left['arm-2'],{spend:4536,deep:144,valid:96,validCpa:47.25});
  assert.deepEqual(o.right['arm-2'],{spend:4536,deep:144,valid:72,validCpa:63});
  assert.deepEqual(o.pairs,[{control:'arm-1',treatment:'arm-2',leftPct:-5.5,rightPct:26,opposite:true}]);
  assert.deepEqual(o.changes,[5,6,7].map(n=>({date:day(n),armId:'arm-2',field:'valid',left:32,right:24,delta:-8})));
  assert.equal(e.pairedDays,2);
  assert.deepEqual(e.changes,[o.changes[0],o.changes[2]]);
  assert.equal(e.left['arm-2'].valid-e.right['arm-2'].valid,16);
  assert.deepEqual(await json(h.call('/api/workspace')),before);
  assert.doesNotMatch(JSON.stringify(r),/fixture-sid|secret-job|不可转发|leadDays|configVersion|fingerprint|generation/);
  h.restart();
  assert.deepEqual(await json(h.call(endpoint+'&exclude='+day(6))),r);
});

test('use an actual Workspace report from a second caller, restore its selection and leave every other field private',async t=>{
  const h=await fixture(t,{did:true});
  const l=await h.submit(h.report),r=await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  const calls=h.calls.length;
  const fromAgent=await h.reader.compareLeads('1',{excluded:[day(6)]});
  assert.deepEqual(h.calls.slice(calls).map(c=>c.slice(0,2)),[['GET','/api/agent/v1/analysis-results']]);
  assert.deepEqual(await h.ws.compareLeads({report}),fromAgent);
  const receipts=[l.id,r.id];
  const full=await h.reader.compareLeads('1',{question:'quality',receipts});
  assert.deepEqual(await h.ws.compareLeads({projectId:1,receipts}),full);
  assert.equal(full.exploration,null);
  const narrow=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',start:day(6),through:day(7)}});
  assert.equal((await h.ws.compareLeads({report:narrow})).exploration.pairedDays,2);
  const did=await h.ws.analyzeExperiment({projectId:1,selection:{method:'did'}});
  await assert.rejects(h.ws.compareLeads({report:did}),{code:'scope_mismatch'});
  await h.save({...h.row,title:'重命名'});
  await assert.rejects(h.ws.compareLeads({report}),{code:'scope_mismatch'});
  assert.deepEqual((await h.reader.compareLeads('1')).original,full.original);
});

test('a later correction, pending run, failed join and incomplete window never fall back to a favorable history',async t=>{
  const h=await fixture(t),left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const pins={receipts:[left.id,right.id]};
  const initial=await h.reader.compareLeads('1',pins);
  const pending=await h.submit(h.warehouse,b=>{
    b.provenance.coverage='pending';b.provenance.dataThrough=null;b.facts=[];delete b.leadDays;
    b.inferences=[];b.limitations=['等待回流'];
  });
  const wait=await h.reader.compareLeads('1');
  assert.equal(wait.state,'waiting');assert.equal(wait.reason,'coverage');
  assert.deepEqual(wait.sources.map(s=>s.receipt),[left.id,pending.id]);
  assert.equal(wait.original,undefined);
  await assert.rejects(h.reader.compareLeads('1',pins),{status:409});
  const cases=[
    ['waiting','coverage',b=>{
      b.leadDays.pop();b.provenance.coverage='partial';b.provenance.dataThrough=day(6);
      b.scope.coveredDates=[day(5),day(6)];b.limitations=['未覆盖最后一天'];
    }],
    ['waiting','missing_daily',b=>{delete b.leadDays;}],
    ['not_comparable','scope',b=>{b.scope.aggregation='pooled_weighted';}],
    ['not_comparable','scope',b=>{b.scope.startDate=day(6);b.leadDays.shift();}],
    ['not_comparable','scope',b=>{b.scope.excludedDates=[day(6)];b.leadDays.splice(1,1);}],
    ['needs_review','quality',b=>{b.leadDays[1].duplicates=1;}],
    ['needs_review','quality',b=>{b.leadDays[0].unlinked=null;b.limitations=['未知'];}],
    ['needs_review','quality',b=>{b.qualityChecks[0].status='review';}],
    ['needs_review','quality',b=>{b.limitations=['仍有待核对的条件'];}]
  ];
  for(const [state,reason,change] of cases){
    const id=(await h.submit(h.warehouse,change)).id;
    const r=await h.reader.compareLeads('1',{excluded:[day(6)]});
    assert.equal(r.state,state);assert.equal(r.reason,reason);
    assert.equal(r.sources[1].receipt,id);assert.equal(r.original,undefined);assert.equal(r.exploration,undefined);
  }
  const corrected=await h.submit(h.report,b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=24;});
  await h.submit(h.warehouse);
  const current=await h.reader.compareLeads('1');
  assert.equal(current.state,'matched');assert.equal(current.sources[0].receipt,corrected.id);
  assert.deepEqual(current.original.changes,[]);
  assert.equal(initial.original.left['arm-2'].valid,96);
  assert.equal(current.original.left['arm-2'].valid,72);
  assert.equal((await h.reader.evidence('1',left.id)).currentAttempt,false);
});

test('offsetting day errors survive equal totals. An exploratory subrange never silently replaces the original',async t=>{
  const h=await fixture(t);
  await h.submit(h.report,b=>{
    b.leadDays[0].groups['arm-2'].valid=25;b.leadDays[1].groups['arm-2'].valid=23;b.leadDays[2].groups['arm-2'].valid=24;
  });
  await h.submit(h.warehouse,b=>{b.leadDays.reverse();});
  const {state,original,exploration}=await h.reader.compareLeads('1',{start:day(7),through:day(7)});
  assert.equal(state,'different');assert.deepEqual(original.left,original.right);
  assert.deepEqual(original.changes.map(d=>d.delta),[-1,1]);
  assert.equal(exploration.state,'matched');assert.equal(exploration.pairedDays,1);
  assert.equal((await h.reader.compareLeads('1')).exploration,null);
  for(const tail of ['&exclude=2025-01-05,2025-01-06,2025-01-07','&exclude=2025-01-08','&start=2025-01-05',
    '&start=2025-01-04&through=2025-01-07','&exclude=2025-01-06,2025-01-06','&exclude=2025-02-30',
    '&question=x&question=x','&receipts=bad','&page=1','&exclude=','&ids=1','&projection=brief']){
    await json(h.call(endpoint+tail),422);
  }
});

test('more than two producers, several questions, same jobs and out-of-order arrivals need explicit evidence',async t=>{
  const h=await fixture(t);
  const first=await h.submit(h.report);
  const second=await h.submit(h.warehouse,b=>{b.provenance.provider='dashboard';});
  const pair=await h.reader.compareLeads('1');
  assert.equal(pair.lineage.relation,'same_job');assert.equal(pair.lineage.independence,'unknown');
  const third=await h.submit(h.report,b=>{b.skill.id='model';b.provenance.provider='local';});
  const choose=await h.reader.compareLeads('1');
  assert.equal(choose.state,'choose');assert.equal(choose.sources.length,3);assert.equal(choose.original,undefined);
  const explicit=await h.reader.compareLeads('1',{receipts:[second.id,first.id]});
  assert.equal(explicit.original.changes[0].delta,8);
  const same=await h.reader.compareLeads('1',{receipts:[third.id,first.id]});
  assert.equal(same.lineage.relation,'same_connector');
  const alternate=await h.submit(h.warehouse,b=>{b.question.id='other';});
  await assert.rejects(h.reader.compareLeads('1',{receipts:[first.id,alternate.id]}),{status:422});
  const left=await h.submit(h.report,b=>{b.question.id='other';});
  await h.submit(h.report,b=>{b.question.id='other';b.generatedAt=new Date(Date.now()-600000).toISOString();});
  const filtered=await h.reader.compareLeads('1',{question:'other'});
  assert.equal(filtered.sources[0].receipt,left.id);assert.equal(filtered.state,'different');
  for(let i=0;i<10;i++)await h.submit(h.report,b=>{b.question.id='extra'+i;});
  const many=await h.reader.compareLeads('1');
  assert.equal(many.state,'choose');assert.equal(many.sources.length,12);assert.equal(many.more,true);
  assert.deepEqual((await h.reader.compareLeads('1',{question:'other'})).original,filtered.original);
  assert.deepEqual((await h.reader.compareLeads('1',{receipts:[first.id,second.id]})).original,pair.original);
});

test('separate sources do not prove independence. Real zeros, weighted periods and missing denominators remain distinct',async t=>{
  const h=await fixture(t);
  const zero=b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=0;};
  await h.submit(h.report,zero);await h.submit(h.warehouse,zero);
  const r=await h.reader.compareLeads('1');
  assert.equal(r.state,'missing_base');assert.equal(r.original.pairs[0].opposite,null);
  assert.equal(r.original.left['arm-2'].valid,0);assert.equal(r.original.left['arm-2'].validCpa,null);
  const vary=b=>{
    b.scope.aggregation='pooled_weighted';
    b.leadDays.forEach(({groups},i)=>Object.assign(groups['arm-2'],{spend:[0,100,200][i],valid:[1,39,10][i]}));
  };
  await h.submit(h.report,vary);await h.submit(h.warehouse,vary);
  const v=await h.reader.compareLeads('1',{excluded:[day(6),day(7)]});
  assert.equal(v.state,'matched');assert.equal(v.original.left['arm-2'].validCpa,6);
  assert.equal(v.exploration.left['arm-2'].validCpa,0);assert.equal(v.exploration.pairs[0].leftPct,-100);
});

test('multi-arm multi-placement comparisons align stable ids, prohibit substituting a different placement or subset',async t=>{
  const places=['推荐卡','附近列表'];
  const h=await fixture(t,{places,arms:3});
  await h.submit(h.report);
  await h.submit(h.warehouse,b=>{b.scope.placements.reverse();b.scope.armIds.reverse();});
  const r=await h.reader.compareLeads('1');
  assert.equal(r.allPlacements,true);assert.equal(r.original.pairs.length,2);
  assert.equal(r.original.changes.length,6);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',placements:places.slice(0,1)}});
  await assert.rejects(h.ws.compareLeads({report}),{code:'scope_mismatch'});
  await h.submit(h.warehouse,b=>{b.scope.placements.pop();});
  assert.deepEqual((await h.reader.compareLeads('1')).mismatch,['placements']);
  await h.submit(h.report,b=>{b.scope.placements.pop();});
  assert.equal((await h.ws.compareLeads({report})).allPlacements,false);
  const all=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary'}});
  await assert.rejects(h.ws.compareLeads({report:all}),{code:'scope_mismatch'});
  const subset=b=>{
    b.scope.armIds.pop();delete b.facts[0].values['arm-3'];
    for(const d of b.leadDays)delete d.groups['arm-3'];
  };
  await h.submit(h.report,subset);await h.submit(h.warehouse,subset);
  assert.equal((await h.reader.compareLeads('1')).reason,'groups');
});

test('withdrawal, new grant, and company policy are rechecked on every comparison, including pinned reads',async t=>{
  const h=await fixture(t);
  const l=await h.submit(h.report),r=await h.submit(h.warehouse);
  const pins={receipts:[l.id,r.id]};
  await assert.rejects(h.report.compareLeads('1'),{status:403});
  await assert.rejects(h.reader.compareLeads('2'),{status:404});
  await assert.rejects(h.other.compareLeads('1'),{status:404});
  await h.save(h.row,'east');
  assert.deepEqual((await h.other.compareLeads('1')).sources,[]);
  await assert.rejects(h.other.compareLeads('1',pins),{status:409});
  await h.toggle(h.apps[0],false);
  const waiting=await h.reader.compareLeads('1');
  assert.equal(waiting.state,'waiting');assert.equal(waiting.sources.length,1);
  assert.doesNotMatch(JSON.stringify(waiting),/模拟report|dashboard/);
  await assert.rejects(h.reader.compareLeads('1',pins),{status:409});
  await h.toggle(h.apps[0],true);
  assert.equal((await h.reader.compareLeads('1')).state,'waiting');
  await h.submit(h.report);assert.equal((await h.reader.compareLeads('1')).state,'different');
  await h.toggle(h.apps[2],false);
  await assert.rejects(h.reader.compareLeads('1'),{status:401});
  await h.save({...h.row,visibility:'private'});
  await json(h.call(endpoint),404);
});

test('the current segment and version govern both readers after switching experiments',async t=>{
  const h=await fixture(t);
  const left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1});
  assert.equal((await h.ws.compareLeads({report})).segment,1);
  const row=h.row;
  await h.save({...row,segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  const next=await h.reader.compareLeads('1');
  assert.equal(next.segment,2);assert.equal(next.state,'waiting');assert.deepEqual(next.sources,[]);
  await assert.rejects(h.reader.compareLeads('1',{receipts:[left.id,right.id]}),{status:409});
  await assert.rejects(h.ws.compareLeads({report}),{code:'scope_mismatch'});
});

test('disjoint questions and macro means never become a computed comparison',async t=>{
  const h=await fixture(t);
  const a=await h.submit(h.report),b=await h.submit(h.warehouse,r=>{r.question.id='other';});
  assert.equal((await h.reader.compareLeads('1')).reason,'sources');
  await assert.rejects(h.reader.compareLeads('1',{receipts:[a.id,b.id]}),{status:422});
  const mean=r=>{delete r.leadDays;r.scope.aggregation='sid_macro_mean';};
  await h.submit(h.report,mean);await h.submit(h.warehouse,mean);
  const result=await h.reader.compareLeads('1',{question:'quality'});
  assert.equal(result.state,'not_comparable');assert.equal(result.reason,'aggregation');assert.equal(result.original,undefined);
});

test('the same exclusion can be reapplied. Clients reject a stale service that silently dropped a selection',async t=>{
  const h=await fixture(t);
  await h.submit(h.report);await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  const full=await h.reader.compareLeads('1');
  const stale=async()=>Response.json(full);
  const external=projectClient({...h.apps[2],url:'https://example.test'},stale);
  await assert.rejects(external.compareLeads('1',{excluded:[day(6)]}),/当前请求不一致/);
  await assert.rejects(external.compareLeads('1',{start:day(6),through:day(7)}),/当前请求不一致/);
  await assert.rejects(workspaceClient({fetcher:stale}).compareLeads({report}),{code:'scope_mismatch'});
  const remove=b=>{b.scope.excludedDates=[day(6)];b.leadDays.splice(1,1);};
  await h.submit(h.report,remove);await h.submit(h.warehouse,remove);
  const again=await h.ws.compareLeads({report});
  assert.deepEqual(again,await h.reader.compareLeads('1',{excluded:[day(6)]}));
  assert.equal(again.exploration,null);assert.deepEqual(again.original.excludedDates,[day(6)]);
  const narrower=await h.reader.compareLeads('1',{excluded:[day(5),day(6)]});
  assert.equal(narrower.exploration.pairedDays,1);assert.deepEqual(narrower.exploration.excludedDates,[day(5),day(6)]);
});

test('Workspace rejects a report from another space before sending any dates. Only selection fields travel',async t=>{
  const h=await fixture(t);
  await h.submit(h.report);await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  assert.equal(report.company,'default');
  const calls=[],fetcher=(url,options)=>{
    calls.push([url,options.method,options.body]);return h.call(url);
  };
  const east=workspaceClient({company:'east',fetcher}),current=workspaceClient({fetcher});
  await assert.rejects(east.compareLeads({report}),{code:'scope_mismatch'});
  await assert.rejects(current.compareLeads({report:{...report,company:undefined}}),{code:'scope_mismatch'});
  assert.deepEqual(calls,[]);
  const r=await current.compareLeads({report:{...structuredClone(report),markdown:'私人周报正文'}});
  assert.equal(r.exploration.pairedDays,2);
  assert.deepEqual(calls,[['/api/agent/v1/analysis-results?company=default&view=lead-comparison&demandId=1&start='+
    day(5)+'&through='+day(7)+'&exclude='+day(6),'GET',undefined]]);
});

test('a personal weekly retains the exact two receipts across restart, never their contents or later replacements',async t=>{
  const h=await fixture(t),left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  const expected=await h.ws.compareLeads({report});
  const input={report,draft:'本人意见',eventId:crypto.randomUUID(),leadReceipts:[left.id,right.id]};
  const saved=await h.ws.saveAnalysisDraft(input),{id}=saved;
  assert.deepEqual(await h.ws.saveAnalysisDraft(input),{...saved,replayed:true});
  await h.ws.createThread({title:'实验周报 · 同名的普通会话',work:{projectIds:[1]}});
  h.restart();
  const list=()=>h.ws.listAnalysisDrafts({projectId:1,limit:1,offset:0});
  const page=await list();
  assert.deepEqual(page.items.map(t=>t.id),[id]);
  assert.equal(page.nextOffset,null);
  assert.deepEqual((await h.ws.listAnalysisDrafts({projectId:2})).items,[]);
  const open=()=>h.ws.resumeThread({id,before:2,limit:1});
  const original=await open();
  assert.equal(original.live.draftCheck.state,'current');
  assert.deepEqual(original.live.leadCheck,{state:'current',comparison:expected});
  assert.equal(original.turns[0].evidence.markdown,report.markdown);
  assert.doesNotMatch(JSON.stringify(original.turns),/leadReceipts|secret-job|leadDays|不可转发/);
  const {thread}=await h.ws.updateThread({id,revision:saved.revision,work:{draft:'保留本人补充'},title:'手动改名'});
  assert.equal((await list()).items[0].title,'手动改名');
  const registry=h.env.FLOWDESK_AGENT_CONNECTORS;
  h.env.FLOWDESK_AGENT_CONNECTORS='{';
  const offline=await open();
  assert.equal(offline.thread.work.draft,'保留本人补充');
  assert.equal(offline.live.leadCheck.state,'needs_review');
  h.env.FLOWDESK_AGENT_CONNECTORS=registry;
  await h.toggle(h.apps[0],false);
  const blocked=await open();
  assert.equal(blocked.thread.work.draft,'保留本人补充');
  assert.equal(blocked.live.leadCheck.state,'needs_review');
  assert.notEqual(blocked.live.draftCheck.state,'current');
  assert.deepEqual(blocked.turns,original.turns);
  for(const marker of [left.id,right.id,'leadReceipts','validCpa','secret-job','模拟report'])
    assert.ok(!JSON.stringify(blocked).includes(marker),marker);
  await assert.rejects(h.ws.saveAnalysisDraft({...input,eventId:crypto.randomUUID()}),{status:409});
  await h.ws.updateThread({id,revision:thread.revision,archived:true});
  assert.deepEqual((await list()).items,[]);
});

test('reject mismatched scope or revoked sources in a draft, including a change at insert time',async t=>{
  const h=await fixture(t,{places:['推荐卡','列表']}),left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary'}});
  const narrow=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',placements:['推荐卡']}});
  const input={report,leadReceipts:[left.id,right.id],eventId:crypto.randomUUID()};
  await assert.rejects(h.ws.saveAnalysisDraft({...input,report:narrow}),{status:409});
  await assert.rejects(h.ws.saveAnalysisDraft({...input,leadReceipts:[left.id,left.id]}),{code:'invalid_input'});
  await assert.rejects(h.ws.saveAnalysisDraft({...input,report:{...report,company:'east'}}),{code:'invalid_input'});
  const batch=h.db.batch.bind(h.db);
  let revoked=false;
  t.mock.method(h.db,'batch',async statements=>{
    if(!revoked){
      revoked=true;
      await batch([h.db.prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='warehouse'")]);
    }
    return batch(statements);
  });
  await assert.rejects(h.ws.saveAnalysisDraft(input),{status:409});
  assert.equal(revoked,true);
  assert.deepEqual((await h.ws.listAnalysisDrafts({projectId:1})).items,[]);
  assert.ok((await h.ws.saveAnalysisDraft({report,eventId:input.eventId})).id);
});
