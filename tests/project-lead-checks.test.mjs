import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './lead-comparison-fixture.mjs';
import {day,json} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {workspaceClient} from '../adapters/workspace/client.mjs';

const id='1',endpoint='/api/agent/v1/analysis-results?view=lead-checks&demandId=1';
const submit=(h,app,q,edit)=>h.submit(app,(b,e)=>{b.question={id:q,label:'模拟问题 '+q};edit?.(b,e);});
async function pair(h,q,left,right){
  return [(await submit(h,h.report,q,left)).id,(await submit(h,h.warehouse,q,right)).id];
}
function pending(b){
  delete b.leadDays;b.qualityChecks=[];b.facts=[];b.inferences=[];b.limitations=['待产出'];
  Object.assign(b.provenance,{coverage:'pending',dataThrough:null});
}
const align=b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=24;};
const link=(h,app,send)=>projectClient({...app,url:'https://mock.invalid'},async(u,o)=>{
  const actual=()=>agentApi(new Request(u,o),h.db,h.env);
  return send?send(u,o,actual):actual();
});
async function reader(h,analysis=true){
  const app={id:'reader-'+h.apps.length,token:crypto.randomUUID(),company:'default',label:'模拟接续',demandIds:[id],
    actions:['project.context.read','project.memory.read','project.memory.lookup',...(analysis?['project.analysis.read']:[])],
    decisionIndex:true,resumeIndex:true};
  h.apps.push(app);
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  await h.toggle(app,true);
  return app;
}

test('resume by project alone finds a disagreement past the old receipt limit and reopens the identical comparison',async t=>{
  const h=await fixture(t),app=await reader(h),calls=[];
  const peer=link(h,app,(u,o,run)=>{calls.push([o.method,u.pathname,u.searchParams.get('view')]);return run();});
  await h.command({op:'add',kind:'action',text:'核实关联延迟'});
  const pins=await pair(h,'z-quality');
  for(let i=0;i<8;i++)await pair(h,'metric-'+i,align);
  const legacy=await h.reader.compareLeads(id);
  assert.equal(legacy.more,true);assert.equal(legacy.sources.length,12);
  assert.ok(!legacy.sources.some(s=>s.question.id==='z-quality'));
  const plain=await peer.resume(id);
  assert.equal('leadChecks' in plain,false);
  assert.equal(calls.length,1);
  calls.length=0;
  const before=h.sql('SELECT total_changes() n');
  const {leadChecks:checks,...memory}=await peer.resume(id,{includeChecks:true});
  assert.deepEqual(memory,plain);assert.equal(memory.items[0].text,'核实关联延迟');
  assert.equal(checks.checked,9);assert.equal(checks.partial,false);assert.equal(checks.next,null);
  assert.deepEqual(checks.counts,{matched:8,different:1});
  assert.deepEqual(checks.pathCounts,{unknown:9});
  assert.equal(calls.length,4);assert.ok(calls.every(([m])=>m==='GET'));
  assert.equal(calls.filter(c=>c[2]==='lead-checks').length,2);
  const [top]=checks.items;
  assert.equal(top.question.id,'z-quality');assert.equal(top.original.oppositePairs,1);
  assert.deepEqual(top.sources.map(s=>s.receipt),pins);
  const r=await peer.compareLeads(id,{question:top.question.id,receipts:pins});
  assert.equal(top.state,r.state);assert.deepEqual(top.lineage,r.lineage);
  assert.equal(top.original.pairedDays,3);assert.equal(top.original.changeCount,3);
  assert.deepEqual(top.original.firstChange,r.original.changes[0]);
  assert.deepEqual(top.original.examplePair,r.original.pairs[0]);
  assert.deepEqual([top.original.examplePair.leftPct,top.original.examplePair.rightPct],[-5.5,26]);
  assert.doesNotMatch(JSON.stringify(checks),/fixture-sid|secret-job|不可转发|leadDays|configVersion|fingerprint|generation|workspace|核实关联/);
  const first=await peer.leadChecks(id);
  const web=await h.ws.leadChecks({projectId:1});
  assert.equal(first.next,2);assert.deepEqual(first.items,web.items);assert.notEqual(first.revision,web.revision);
  assert.deepEqual((await h.ws.leadChecks({projectId:1,page:2,revision:web.revision})).items,[top]);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  h.restart();
  assert.deepEqual((await peer.leadChecks(id,{page:2,revision:first.revision})).items,[top]);
});

test('pending corrections on both paths keep the topic but never the previous numbers, including after restart',async t=>{
  const h=await fixture(t);
  const pins=await pair(h,'quality');
  const {revision}=await h.reader.leadChecks(id);
  const later=await pair(h,'quality',pending,pending);
  await assert.rejects(h.reader.compareLeads(id,{receipts:pins}),{status:409});
  await assert.rejects(h.reader.leadChecks(id,{revision}),{status:409});
  h.restart();
  const r=await h.reader.leadChecks(id),[item]=r.items;
  assert.equal(r.total,1);assert.equal(item.state,'waiting');assert.equal(item.reason,'coverage');
  assert.deepEqual(item.sources.map(s=>s.receipt),later);
  assert.ok(item.sources.every(s=>!s.daily&&s.dataThrough===null&&s.coverage==='pending'));
  assert.equal(item.original,undefined);
  assert.ok(pins.every(p=>!JSON.stringify(r).includes(p)));
  await submit(h,h.report,'quality',align);
  assert.equal((await h.reader.leadChecks(id)).items[0].state,'waiting');
  await submit(h,h.warehouse,'quality');
  const current=(await h.reader.leadChecks(id)).items[0];
  assert.equal(current.state,'matched');assert.equal(current.original.firstChange,null);
  assert.equal(current.lineage.independence,'unknown');
});

test('grouping keeps explicit ordinary questions separate, never chooses two out of three or hides missing bases',async t=>{
  const h=await fixture(t);
  const zero=b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=0;};
  await h.submit(h.report,b=>{delete b.question;});
  await pair(h,'irrelevant',b=>{delete b.leadDays;},b=>{delete b.leadDays;});
  await submit(h,h.report,'single');
  await pair(h,'zero',zero,zero);
  await pair(h,'needs-review',b=>{b.leadDays[1].duplicates=1;});
  await pair(h,'other-range',b=>{b.scope.startDate=day(6);b.leadDays.shift();});
  await pair(h,'choose');
  await submit(h,h.warehouse,'choose',b=>{b.skill.id='other';});
  const r=await h.reader.leadChecks(id);
  assert.equal(r.total,5);
  assert.deepEqual(r.items.map(i=>[i.question.id,i.state,i.sourceCount]),[
    ['choose','choose',3],['other-range','not_comparable',2],['needs-review','needs_review',2],
    ['zero','missing_base',2],['single','waiting',1]
  ]);
  assert.deepEqual(r.items[0].sources,[]);assert.deepEqual(r.items[1].mismatch,['startDate']);
  assert.equal(r.items[3].original.missingPairs,1);assert.equal(r.items[3].original.examplePair.opposite,null);
  for(const i of r.items){
    const exact=await h.reader.compareLeads(id,{question:i.question.id});
    assert.equal(i.state,exact.state);assert.equal(i.reason,exact.reason);
    if(!exact.original)assert.equal(i.original,undefined);
  }
});

test('access and registries remain live for every page, including when the two numbers agree',async t=>{
  const h=await fixture(t);
  const profile=(route,provider)=>({route,provider,skillId:'leads',skillVersion:'1',
    definition:'qualified-secret',attribution:'weekly-secret',upstreams:['same-secret']});
  h.apps[0].leadSource=profile('agent','dashboard');
  h.apps[1].leadSource=profile('code','records');
  const publish=()=>{h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);};
  publish();
  const peer=link(h,await reader(h));
  await pair(h,'a',align);
  const {leadChecks:summary}=await peer.resume(id,{includeChecks:true});
  assert.deepEqual(summary.counts,{matched:1});assert.deepEqual(summary.pathCounts,{shared:1});
  assert.equal(summary.independence,'unknown');
  const old=await h.reader.leadChecks(id);
  assert.equal(old.items[0].state,'matched');
  assert.equal(old.items[0].lineage.check.state,'shared');
  assert.equal(old.items[0].lineage.independence,'unknown');
  assert.doesNotMatch(JSON.stringify(old),/secret|leadPathStamp|leadSource/);
  h.apps[0].leadSource.definition='different-secret';publish();
  await assert.rejects(h.reader.leadChecks(id,{revision:old.revision}),{status:409});
  const changed=(await h.reader.leadChecks(id)).items[0];
  assert.equal(changed.state,'needs_review');assert.equal(changed.original,undefined);
  await submit(h,h.report,'a',align);
  const mismatch=(await h.reader.leadChecks(id)).items[0];
  assert.equal(mismatch.state,'not_comparable');assert.deepEqual(mismatch.mismatch,['definition']);
  assert.equal(mismatch.original,undefined);
  await pair(h,'fresh-pending',pending,pending);
  assert.equal((await h.reader.leadChecks(id)).items[0].reason,'coverage');
  await h.toggle(h.apps[0],false);
  const one=await h.reader.leadChecks(id);
  assert.ok(one.items.every(i=>i.sourceCount===1&&i.state==='waiting'));
  assert.doesNotMatch(JSON.stringify(one),/模拟report|dashboard|secret|leadPathStamp/);
  await h.toggle(h.apps[0],true);
  assert.ok((await h.reader.leadChecks(id)).items.every(i=>i.sourceCount===1));
  await h.toggle(h.apps[2],false);
  await assert.rejects(h.reader.leadChecks(id),{status:401});
});

test('cross-company, reader grants, segment changes and private projects do not reveal past checks',async t=>{
  const h=await fixture(t);
  await pair(h,'first');
  const {revision}=await h.reader.leadChecks(id);
  await assert.rejects(h.report.leadChecks(id),{status:403});
  await assert.rejects(h.reader.leadChecks('2'),{status:404});
  await assert.rejects(h.other.leadChecks(id),{status:404});
  await h.save(h.row,'east');
  assert.equal((await h.other.leadChecks(id)).state,'no_visible_evidence');
  await assert.rejects(h.other.leadChecks(id,{revision}),{status:409});
  await assert.rejects(h.ws.leadChecks({projectId:1,revision}),{status:409});
  const peer=link(h,await reader(h)),restricted=link(h,await reader(h,false));
  await assert.rejects(peer.leadChecks(id,{revision}),{status:409});
  assert.deepEqual((await restricted.resume(id,{includeChecks:true})).leadChecks,{state:'missing_grant'});
  assert.equal((await peer.resume(id,{includeChecks:true})).leadChecks.total,1);
  const row=h.row;
  await h.save({...row,segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  const next=await peer.resume(id,{includeChecks:true});
  assert.equal(next.segment,2);assert.equal(next.leadChecks.state,'no_visible_evidence');
  assert.equal(next.leadChecks.total,0);assert.deepEqual(next.leadChecks.items,[]);
  await assert.rejects(h.reader.leadChecks(id,{revision}),{status:409});
  await h.save({...row,visibility:'private'});
  await json(h.call(endpoint),404);
  await assert.rejects(peer.leadChecks(id),{status:404});
  await assert.rejects(peer.resume(id,{includeChecks:true}),{status:404});
});

test('an update on either side of the combined read cannot produce a mixed handoff',async t=>{
  const h=await fixture(t),app=await reader(h);
  for(let n=0;n<9;n++)await submit(h,h.report,'issue-'+n);
  const during=fn=>link(h,app,async(u,o,run)=>{
    const response=await run();
    if(u.searchParams.get('view')==='lead-checks'&&u.searchParams.get('page')==='1')await fn();
    return response;
  }).resume(id,{includeChecks:true});
  await assert.rejects(during(()=>submit(h,h.warehouse,'issue-0')),{status:409});
  await assert.rejects(during(()=>h.command({op:'add',kind:'action',text:'更新共享跟进'})),{status:409});
  await assert.rejects(during(()=>h.save({...h.row,title:'新标题'})),{status:409});
  await assert.rejects(during(()=>h.toggle(app,false)),{status:401});
});

test('large projects cap the initial turn and preserve an explicit continuation instead of silent truncation',async t=>{
  const h=await fixture(t),app=await reader(h);
  for(let i=0;i<33;i++)await submit(h,h.report,'issue-'+i);
  let calls=0;
  const peer=link(h,app,(u,o,run)=>{calls++;return run();});
  const view=await peer.resume(id,{includeChecks:true});
  const {revision,next,items,total,partial,checked,counts}=view.leadChecks;
  assert.equal(calls,6);
  assert.deepEqual([total,partial,checked,next],[33,true,32,5]);
  assert.deepEqual(counts,{waiting:32});assert.deepEqual(view.leadChecks.pathCounts,{});
  await assert.rejects(peer.leadChecks(id,{page:next,revision:view.revision}),{status:409});
  const tail=await peer.leadChecks(id,{page:next,revision});
  assert.equal(tail.next,null);assert.equal(tail.items[0].question.id,'issue-0');
  assert.equal(new Set([...items,...tail.items].map(i=>i.question.id)).size,total);
  await submit(h,h.warehouse,'issue-0');
  await assert.rejects(peer.leadChecks(id,{page:next,revision}),{status:409});
});

test('unsupported versions, invalid filters and malformed pages never masquerade as clean checks',async t=>{
  const h=await fixture(t),app=await reader(h);
  assert.equal((await link(h,app).capabilities()).features.leadChecks,true);
  for(const status of [403,422]){
    const previous=link(h,app,async(u,o,run)=>{
      if(u.pathname.endsWith('/capabilities')){
        const {features,...prior}=await (await run()).json();
        return Response.json(prior);
      }
      return u.searchParams.has('view')?new Response(null,{status}):run();
    });
    assert.equal((await previous.resume(id,{includeChecks:true})).leadChecks.state,'unsupported');
    const current=link(h,app,(u,o,run)=>u.searchParams.has('view')?new Response(null,{status}):run());
    await assert.rejects(current.resume(id,{includeChecks:true}),{status});
  }
  const down=link(h,app,(u,o,run)=>u.searchParams.has('view')?new Response(null,{status:503}):run());
  await assert.rejects(down.resume(id,{includeChecks:true}),{status:503});
  for(const suffix of ['&ids=1','&page=2','&page=0','&revision=','&revision=wrong','&page=1&page=1','&exclude='+day(6),'&question=a'])
    await json(h.call(endpoint+suffix),422);
  for(const options of [{page:2},{page:0},{revision:'wrong'},{excluded:[]}]){
    await assert.rejects(h.reader.leadChecks(id,options));
    await assert.rejects(h.ws.leadChecks({projectId:1,...options}),{code:'invalid_input'});
  }
  await assert.rejects(link(h,app).resume(id,{includeChecks:true,includePrevious:true}));
  await pair(h,'quality');
  const real=await h.reader.leadChecks(id);
  for(const change of [{company:'east'},{demandId:'2'},{next:2},{total:0},{revision:'bad'},
    {state:'no_visible_evidence'},{items:[{...real.items[0],state:'waiting'}]},{items:[{...real.items[0],sources:[]}]}]){
    const reply=async()=>Response.json({...real,...change});
    await assert.rejects(projectClient({...app,url:'https://mock.invalid'},reply).leadChecks(id));
    await assert.rejects(workspaceClient({fetcher:reply}).leadChecks({projectId:1}),{code:'invalid_response'});
  }
});

test('DID observations on the same question never displace ordinary evidence or supply a missing source',async t=>{
  const h=await fixture(t,{did:true});
  const first=await submit(h,h.report,'quality');
  const did=(b,e)=>{
    const {startDate,baselineEnd,intervention}=e.did;
    b.scope.did={startDate,baselineEnd,intervention,excludedDates:[],coveredDates:[day(1),day(2),day(3)]};
    Object.assign(b.facts[0],{before:b.facts[0].values,basis:'daily_mean'});
    delete b.leadDays;
  };
  await pair(h,'quality',did,did);
  await pair(h,'other',did,did);
  const r=await h.reader.leadChecks(id);
  assert.equal(r.total,1);
  assert.equal(r.items[0].state,'waiting');assert.equal(r.items[0].sources[0].receipt,first.id);
  await submit(h,h.warehouse,'quality');
  assert.equal((await h.reader.leadChecks(id)).items[0].state,'different');
});

test('resume after a correction shows which source changed and why a previously different pair now matches',async t=>{
  const h=await fixture(t),peer=link(h,await reader(h));
  await h.command({op:'add',kind:'action',text:'复查中间日的有效线索'});
  const [a,b]=await pair(h,'quality',x=>{align(x);x.leadDays[1].groups['arm-2'].valid=32;});
  const old=(await h.reader.leadChecks(id)).items[0];
  assert.equal(old.state,'different');assert.equal(old.recentChange,undefined);
  const {id:updated}=await submit(h,h.report,'quality',align);
  await pair(h,'other',align);
  const before=h.sql('SELECT total_changes() n'),plain=await peer.resume(id);
  const {leadChecks:checks,...memory}=await peer.resume(id,{includeChecks:true});
  assert.deepEqual(plain,memory);assert.deepEqual(checks.counts,{matched:2});
  assert.deepEqual(checks.changeCounts,{aligned:1});assert.deepEqual(checks.pathCounts,{unknown:2});
  const [top,clean]=checks.items,c=top.recentChange;
  assert.equal(top.question.id,'quality');assert.equal(clean.recentChange,undefined);
  assert.equal(top.original.firstChange,null);assert.equal(top.original.pairedDays,3);
  assert.equal(top.lineage.independence,'unknown');
  assert.deepEqual([c.sourceIndex,c.previousState,c.currentState,c.kind,c.skippedRepeat,c.changedValues],
    [0,'different','matched','aligned',false,1]);
  assert.deepEqual([c.previousReceipt,c.receipt,c.peerReceiptAtChange],[a,updated,b]);
  assert.deepEqual(c.firstChange,{date:day(6),armId:'arm-2',field:'valid',from:32,to:24,delta:-8});
  assert.deepEqual(c.examplePair,{control:'arm-1',treatment:'arm-2',beforePct:13.4,afterPct:26});
  assert.ok(Date.parse(c.previousAt)<=Date.parse(c.at));
  assert.doesNotMatch(JSON.stringify(c),/secret|leadDays|不可转发|leadPathStamp|sid/i);
  assert.deepEqual(top.sources.map(r=>r.receipt),[updated,b]);
  assert.equal((await h.reader.evidence(id,a)).currentAttempt,false);
  await assert.rejects(h.reader.compareLeads(id,{receipts:[a,b]}),{status:409});
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  h.restart();
  assert.deepEqual((await h.ws.leadChecks({projectId:1})).items.find(x=>x.question.id==='quality'),top);
});

test('a new discrepancy on a third arm keeps zero distinct from a missing CPA and never calls it resolved',async t=>{
  const h=await fixture(t,{arms:3,places:['推荐卡','搜索']});
  const aligned=x=>{align(x);for(const d of x.leadDays)d.groups['arm-3'].valid=24;};
  const zero=x=>{align(x);for(const d of x.leadDays)d.groups['arm-3'].valid=0;};
  const [a,b]=await pair(h,'quality',aligned);
  const {id:b1}=await submit(h,h.warehouse,'quality',zero);
  const first=(await h.reader.leadChecks(id)).items[0];
  const c=first.recentChange;
  assert.deepEqual([c.sourceIndex,c.kind,c.previousState,c.currentState,c.changedValues],[1,'diverged','matched','different',3]);
  assert.deepEqual([c.previousReceipt,c.receipt,c.peerReceiptAtChange],[b,b1,a]);
  assert.deepEqual(c.firstChange,{date:day(5),armId:'arm-3',field:'valid',from:24,to:0,delta:-24});
  assert.deepEqual(c.examplePair,{control:'arm-1',treatment:'arm-3',beforePct:26,afterPct:null});
  await submit(h,h.report,'quality',zero);
  const fixed=(await h.reader.leadChecks(id)).items[0];
  assert.equal(fixed.state,'missing_base');assert.equal(fixed.original.missingPairs,1);
  assert.equal(fixed.recentChange.previousState,'different');assert.equal(fixed.recentChange.kind,'revised');
  assert.equal(fixed.recentChange.examplePair.afterPct,null);
});

test('sequential updates use the pair that actually coexisted, allowing a single identical peer republication',async t=>{
  const h=await fixture(t),get=async()=> (await h.reader.leadChecks(id)).items[0].recentChange;
  await submit(h,h.report,'quality');
  const [a,b]=await pair(h,'quality',align);
  assert.equal(await get(),undefined,'there was no earlier two-source pair');
  const {id:a1}=await submit(h,h.report,'quality');
  const {id:b1}=await submit(h,h.warehouse,'quality',x=>{for(const d of x.leadDays)d.groups['arm-2'].valid=32;});
  const aligned=await get();
  assert.equal(aligned.kind,'aligned');assert.equal(aligned.previousState,'different');
  assert.deepEqual([aligned.previousReceipt,aligned.receipt,aligned.peerReceiptAtChange],[b,b1,a1]);
  assert.notEqual(aligned.peerReceiptAtChange,a);
  const {id:a2}=await submit(h,h.report,'quality');
  assert.deepEqual(await get(),{...aligned,skippedRepeat:true});
  assert.equal((await h.reader.leadChecks(id)).items[0].sources[0].receipt,a2);
  await submit(h,h.report,'quality');
  assert.equal(await get(),undefined,'do not bridge multiple repeats on one side');
});

test('late arrivals never become a historical comparison and same-generation ties follow receipt order',async t=>{
  const h=await fixture(t),base=Date.now()-120000;
  const at=(offset,n)=>x=>{
    x.generatedAt=new Date(base+offset).toISOString();
    for(const d of x.leadDays)d.groups['arm-2'].valid=n;
  };
  const [a]=await pair(h,'quality',at(10,32),at(11,24));
  const {id:a1}=await submit(h,h.report,'quality',at(50,24));
  const first=await h.reader.leadChecks(id);
  const {id:late}=await submit(h,h.report,'quality',at(40,19));
  await submit(h,h.report,'quality',at(30,20));
  const now=await h.reader.leadChecks(id,{revision:first.revision});
  assert.deepEqual(now,first);assert.equal(now.items[0].recentChange.previousReceipt,a);
  assert.equal((await h.reader.evidence(id,late)).currentAttempt,false);
  const {id:a2}=await submit(h,h.report,'quality',at(50,21));
  const c=(await h.reader.leadChecks(id)).items[0].recentChange;
  assert.deepEqual([c.kind,c.previousReceipt,c.receipt,c.firstChange.delta],['diverged',a1,a2,-3]);
});

test('a prior gap, incompatible scope or changed method cannot explain a new match with historical numbers',async t=>{
  const h=await fixture(t);
  const cases=[
    ['dates',b=>{b.scope.startDate=day(6);b.leadDays.shift();},'scope'],
    ['different-weight',b=>{b.scope.aggregation='pooled_weighted';},'scope'],
    ['watermark',pending,'coverage'],
    ['no-days',b=>{delete b.leadDays;},'missing_daily'],
    ['unclear',b=>{b.leadDays[1].duplicates=1;},'quality'],
    ['new-skill',b=>{b.skill.version='0';},'method'],
    ['new-source',b=>{b.provenance.provider='old-route';},'method']
  ];
  for(const [q,edit,reason] of cases){
    const [a]=await pair(h,q,edit);
    await submit(h,h.report,q,align);
    const current=(await h.reader.leadChecks(id)).items[0];
    assert.equal(current.state,'matched',q);
    assert.deepEqual([current.recentChange.kind,current.recentChange.reason],['unavailable',reason],q);
    assert.equal(JSON.stringify(current).includes(a),false,q);
    assert.doesNotMatch(JSON.stringify(current.recentChange),/changedValues|firstChange|examplePair|previousReceipt|old-route/);
  }
  const summary=(await link(h,await reader(h)).resume(id,{includeChecks:true})).leadChecks;
  assert.deepEqual(summary.changeCounts,{unavailable:cases.length});
  assert.deepEqual(summary.counts,{matched:cases.length});
  await submit(h,h.report,'dates',pending);
  assert.equal((await h.reader.leadChecks(id)).items[0].recentChange,undefined);
  await submit(h,h.warehouse,'new-source',x=>{x.skill.id='third';});
  assert.equal((await h.reader.leadChecks(id)).items[0].recentChange,undefined);
});

test('registered path changes, withdrawn evidence and revoked grants invalidate historical hints with the page',async t=>{
  const h=await fixture(t);
  h.apps[0].leadSource={route:'agent',provider:'dashboard',skillId:'leads',skillVersion:'1',
    definition:'qualified',attribution:'weekly',upstreams:['source-a-secret']};
  const apply=()=>{h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);};
  apply();
  await pair(h,'registered');
  h.apps[0].leadSource.upstreams=['source-b-secret'];apply();
  await submit(h,h.report,'registered',align);
  const old=(await h.reader.leadChecks(id)).items[0];
  assert.equal(old.state,'matched');assert.equal(old.recentChange.reason,'method');
  assert.doesNotMatch(JSON.stringify(old),/secret|leadPathStamp/);
  const [prior]=await pair(h,'withdrawn');
  await submit(h,h.report,'withdrawn',align);
  const first=await h.reader.leadChecks(id);
  assert.equal(first.items[0].recentChange.previousReceipt,prior);
  await h.db.batch([h.db.prepare('UPDATE project_analysis SET payload=NULL WHERE receipt=?').bind(prior)]);
  await assert.rejects(h.reader.leadChecks(id,{revision:first.revision}),{status:409});
  const second=await h.reader.leadChecks(id);
  assert.deepEqual(second.items[0].sources,first.items[0].sources);
  assert.equal(second.items[0].recentChange,undefined);
  await submit(h,h.report,'withdrawn');
  const diff=await h.reader.leadChecks(id);
  assert.equal(diff.items[0].recentChange.kind,'diverged');
  await h.toggle(h.apps[0],false);
  await assert.rejects(h.reader.leadChecks(id,{revision:diff.revision}),{status:409});
  const one=await h.reader.leadChecks(id);
  assert.ok(one.items.every(i=>i.sourceCount===1&&!i.recentChange));
  assert.doesNotMatch(JSON.stringify(one),/dashboard|模拟report|secret/);
});

test('the client accepts a legacy page but rejects conflicting status, historical pins and fabricated details',async t=>{
  const h=await fixture(t);
  await pair(h,'quality');await submit(h,h.report,'quality',align);
  const r=await h.reader.leadChecks(id),item=r.items[0],c=item.recentChange;
  const read=value=>link(h,h.apps[2],async()=>Response.json({...r,items:[{...item,recentChange:value}]})).leadChecks(id);
  assert.equal((await read(undefined)).items[0].state,'matched');
  for(const other of [{kind:'diverged'},{kind:'unavailable',reason:'unverified'},{sourceIndex:1},{currentState:'different'},
    {receipt:c.previousReceipt},{peerReceiptAtChange:c.previousReceipt},{skippedRepeat:true},{at:'missing'},
    {firstChange:{...c.firstChange,date:day(4)}},{firstChange:{...c.firstChange,delta:0}},
    {examplePair:{...c.examplePair,afterPct:'unknown'}}]){
    await assert.rejects(read({...c,...other}),/问题清单/);
  }
});
