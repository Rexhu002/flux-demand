import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './lead-comparison-fixture.mjs';
import {day} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const id='1',url='https://mock.invalid';
function reader(h,send){
  return projectClient({...h.apps[2],url},(u,o)=>{
    assert.equal(o.method,'GET');
    return send(u.searchParams,()=>agentApi(new Request(u,o),h.db,h.env),u.pathname);
  });
}
const submit=(h,src,key,edit)=>h.submit(src,(x,e)=>{x.question={id:key,label:'核对 '+key};edit?.(x,e);});
async function pair(h,key,edit,right){
  const l=await submit(h,h.report,key,edit),r=await submit(h,h.warehouse,key,right);
  return [l.id,r.id];
}
function aligned(x){for(const d of x.leadDays)d.groups['arm-2'].valid=24;}
function pending(x){
  delete x.leadDays;x.qualityChecks=[];x.facts=[];x.inferences=[];x.limitations=['等待上游'];
  Object.assign(x.provenance,{coverage:'pending',dataThrough:null});
}

test('scan finds the only cost reversal on page six, opens the same evidence and tracks a later alignment',async t=>{
  const h=await fixture(t);
  const pins=await pair(h,'first');
  for(let i=1;i<=40;i++)await pair(h,'later-'+i,aligned);
  const calls=[],peer=reader(h,(q,run)=>{calls.push([q.get('page'),q.get('span'),q.get('revision')]);return run();});
  const before=h.sql('SELECT total_changes() n');
  const r=await peer.leadChecksAll(id);
  const {revision,items:[{page,...row}]}=r;
  assert.deepEqual(calls,[['1','4',null],['5','4',revision],['1',null,revision]]);
  assert.deepEqual([r.checked,r.total,r.from,r.through,r.partial,r.next],[41,41,1,41,false,null]);
  assert.equal(r.attention,1);assert.equal(r.omitted,0);assert.equal(r.items.length,1);
  assert.deepEqual(r.counts,{different:1,matched:40});
  assert.deepEqual(r.pathCounts,{unknown:41});assert.equal(r.independence,'unknown');
  assert.equal(r.requiresHumanDecision,true);
  assert.deepEqual(r.locations.opposite,{count:1,pages:[6]});
  assert.match(r.message,/方向相反/);
  assert.equal(page,6);assert.equal(row.question.id,'first');
  assert.deepEqual(row.sources.map(s=>s.receipt),pins);
  const back=await peer.leadChecks(id,{page,revision});
  assert.deepEqual(back.items,[row]);
  const cmp=await peer.compareLeads(id,{question:row.question.id,receipts:pins});
  assert.deepEqual(row.original.firstChange,cmp.original.changes[0]);
  assert.deepEqual(row.original.examplePair,cmp.original.pairs[0]);
  assert.deepEqual([row.original.examplePair.leftPct,row.original.examplePair.rightPct],[-5.5,26]);
  const last=await peer.leadChecksAll(id,{page:5,revision});
  assert.deepEqual([last.checked,last.total,last.from,last.through,last.partial,last.next],[9,41,33,41,true,null]);
  assert.deepEqual(last.items,r.items);assert.match(last.message,/只核对第 33 至 41/);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  assert.doesNotMatch(JSON.stringify(r),/fixture-sid|secret-job|不可转发|leadDays|configVersion|fingerprint|generation|workspace/);
  await submit(h,h.report,'first',aligned);
  await assert.rejects(peer.leadChecksAll(id,{revision}),{status:409});
  await assert.rejects(peer.compareLeads(id,{receipts:pins}),{status:409});
  const after=await peer.leadChecksAll(id);
  assert.deepEqual(after.counts,{matched:41});
  assert.deepEqual(after.changeCounts,{aligned:1});
  assert.deepEqual(after.locations.value_changed,{count:1,pages:[1]});
  assert.equal(after.items[0].recentChange.previousReceipt,pins[0]);
  assert.equal(after.items[0].recentChange.firstChange.from,32);
  assert.equal(after.items[0].recentChange.firstChange.to,24);
});

test('different blockers stay visible among many reversals, including omitted questions and a multi-arm missing base',async t=>{
  const h=await fixture(t,{arms:3,places:['入口一','入口二']});
  const zero=x=>{for(const d of x.leadDays)d.groups['arm-3'].valid=0;};
  await pair(h,'choose');await submit(h,h.warehouse,'choose',x=>{x.skill.id='other';});
  await submit(h,h.report,'one');
  await pair(h,'missing',zero,zero);
  await pair(h,'range',x=>{x.scope.startDate=day(6);x.leadDays.shift();});
  await pair(h,'quality',x=>{x.leadDays[1].duplicates=1;});
  await pair(h,'pending');await pair(h,'pending',pending,pending);
  for(let i=0;i<12;i++)await pair(h,'flip-'+i);
  const r=await h.reader.leadChecksAll(id);
  assert.equal(r.items.length,8);assert.equal(r.total,18);assert.equal(r.attention,18);
  assert.equal(r.omitted,10);
  assert.deepEqual(r.counts,{different:13,choose:1,waiting:2,not_comparable:1,needs_review:1});
  assert.deepEqual(r.locations.different,{count:13,pages:[1,2]});
  assert.deepEqual(r.locations.waiting,{count:2,pages:[2,3]});
  assert.deepEqual(r.locations.missing_base,{count:1,pages:[2]});
  for(const kind of ['waiting','not_comparable','needs_review','choose'])
    assert.ok(r.items.some(i=>i.state===kind),kind);
  const noBase=r.items.find(i=>i.question.id==='missing');
  assert.equal(noBase.original.missingPairs,1);
  assert.equal(noBase.original.oppositePairs,1);
  assert.deepEqual(r.items.find(i=>i.state==='choose').sources,[]);
  assert.equal(r.items.find(i=>i.state==='waiting').original,undefined);
  const gaps=await h.reader.leadChecks(id,{page:2,revision:r.revision});
  const waiting=gaps.items.find(i=>i.question.id==='pending');
  assert.ok(waiting.sources.every(i=>i.coverage==='pending'&&i.dataThrough===null));
  assert.equal(waiting.original,undefined);
  const actual=(await h.reader.leadChecks(id,{page:3,revision:r.revision})).items;
  assert.equal(actual[0].sourceCount,1);
});

test('shared jobs, unverified paths, empty data and registered overlap never imply independent validation',async t=>{
  const h=await fixture(t);
  const empty=await h.reader.leadChecksAll(id);
  assert.deepEqual([empty.checked,empty.total,empty.from,empty.through,empty.partial],[0,0,null,null,false]);
  assert.equal(empty.state,'no_visible_evidence');assert.match(empty.message,/无法判断/);
  assert.deepEqual(empty.items,[]);
  await pair(h,'equal',aligned);
  const plain=await h.reader.leadChecksAll(id);
  assert.equal(plain.attention,0);assert.equal(plain.independence,'unknown');
  assert.deepEqual(plain.pathCounts,{unknown:1});
  assert.match(plain.message,/仍需人工/);
  await pair(h,'job',x=>{aligned(x);x.provenance.provider='records';});
  const job=await h.reader.leadChecksAll(id);
  assert.equal(job.locations.shared.count,1);
  assert.equal(job.items[0].lineage.relation,'same_job');
  const profile=(route,provider)=>({route,provider,skillId:'leads',skillVersion:'1',
    definition:'qualified-secret',attribution:'weekly-secret',upstreams:['shared-secret']});
  h.apps[0].leadSource=profile('agent','dashboard');
  h.apps[1].leadSource=profile('code','records');
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  await pair(h,'shared',aligned);
  const result=await h.reader.leadChecksAll(id);
  assert.equal(result.pathCounts.shared,1);assert.equal(result.locations.shared.count,2);
  assert.equal(result.items.find(i=>i.question.id==='shared').state,'matched');
  assert.equal(result.independence,'unknown');
  assert.doesNotMatch(JSON.stringify(result),/secret|token|fixture-sid/);
});

test('an interrupted scan returns no stale report, even when the change is after the last data page',async t=>{
  const h=await fixture(t);
  for(let q=0;q<34;q++)await submit(h,h.report,'case-'+q);
  const during=(page,fn)=>reader(h,async(q,run)=>{
    const response=await run();
    if(q.get('page')===page&&q.has('span'))await fn();
    return response;
  }).leadChecksAll(id);
  await assert.rejects(during('1',()=>submit(h,h.warehouse,'case-0')),{status:409});
  await assert.rejects(during('5',()=>submit(h,h.report,'case-1',aligned)),{status:409});
  await assert.rejects(during('5',()=>h.toggle(h.apps[1],false)),{status:409});
  await assert.rejects(during('1',()=>h.save({...h.row,title:'读取中更名'})),{status:409});
  await assert.rejects(during('5',()=>h.toggle(h.apps[2],false)),{status:401});
});

test('wide pages are service-only, keep ordinary page coordinates and never outlive the project grant',async t=>{
  const h=await fixture(t);
  for(let n=0;n<10;n++)await submit(h,h.report,'v-'+n);
  const endpoint='/api/agent/v1/analysis-results?view=lead-checks&demandId=1';
  const raw=(opt,app=h.apps[2])=>agentApi(new Request(url+endpoint+'&company=default&'+opt,
    {headers:{authorization:'Bearer '+app.token}}),h.db,h.env);
  assert.equal((await h.reader.capabilities()).features.leadCheckScan,true);
  assert.equal((await h.report.capabilities()).features?.leadCheckScan,undefined);
  assert.equal((await h.call(endpoint+'&span=4')).status,403);
  const page=await h.reader.leadChecks(id),{revision}=page;
  assert.equal(page.items.length,8);assert.ok(!('span' in page));
  assert.equal((await raw('span=4',h.apps[0])).status,403);
  for(const opt of ['span=4&span=4','span=32','span=4&filter=matched','span=4&page=2','span=','span=04'])
    assert.equal((await raw(opt)).status,422,opt);
  const expanded=await (await raw('span=4')).json();
  assert.equal(expanded.revision,revision);assert.equal(expanded.span,4);assert.equal(expanded.next,null);
  assert.equal(expanded.items.length,10);assert.deepEqual(expanded.items.slice(0,8),page.items);
  assert.ok(!('index' in expanded));
  assert.deepEqual((await h.reader.leadChecks(id,{page:2,revision})).items,expanded.items.slice(8));
  assert.deepEqual((await (await raw('span=4&page=2&revision='+revision)).json()).items,expanded.items.slice(8));
  await assert.rejects(h.report.leadChecksAll(id),{status:403});
  await assert.rejects(h.reader.leadChecksAll('2'),{status:404});
  await h.save(h.row,'east');
  assert.equal((await h.other.leadChecksAll(id)).total,0);
  await assert.rejects(h.other.leadChecksAll(id,{revision}),{status:409});
  await assert.rejects(h.reader.leadChecksAll(id,{revision:(await h.ws.leadChecks({projectId:1})).revision}),{status:409});
  const row=h.row;
  await h.save({...row,segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  const fresh=await h.reader.leadChecksAll(id);
  assert.equal(fresh.segment,2);assert.equal(fresh.total,0);
  await assert.rejects(h.reader.leadChecksAll(id,{revision}),{status:409});
  await h.save({...row,visibility:'private'});
  await assert.rejects(h.reader.leadChecksAll(id),{status:404});
});

test('only a previous service with ordinary pages can fall back, preserving pinned counts and visibility',async t=>{
  const h=await fixture(t);
  for(let i=0;i<9;i++)await submit(h,h.report,'item-'+i);
  const attempts=[];
  const simulated=(status,features)=>reader(h,async(q,run,route)=>{
    attempts.push(q.get('span')||'plain');
    if(q.has('span'))return new Response(null,{status});
    const r=await run();
    if(!route.endsWith('capabilities'))return r;
    const info=await r.json();
    return Response.json({...info,features});
  });
  const real=await h.reader.leadChecksAll(id);
  const old=await simulated(422,{leadChecks:true}).leadChecksAll(id);
  assert.deepEqual(real,old);
  assert.deepEqual(attempts,['4','plain','plain','plain','plain']);
  for(const status of [422,403]){
    await assert.rejects(simulated(status).leadChecksAll(id),{cliCode:'LEAD_CHECKS_UNAVAILABLE'});
    await assert.rejects(simulated(status,{leadChecks:true,leadCheckScan:true}).leadChecksAll(id),{status});
  }
  attempts.length=0;
  await assert.rejects(simulated(403,{leadChecks:true}).leadChecksAll(id),{status:403});
  assert.deepEqual(attempts,['4','plain']);
  for(const status of [401,404,409,429,503]){
    attempts.length=0;
    await assert.rejects(simulated(status,{leadChecks:true}).leadChecksAll(id),{status});
    assert.deepEqual(attempts,['4']);
  }
  for(const options of [{page:2},{page:0},{page:1,span:4},{selection:'anything'},{revision:'old'},{company:'other'},null])
    await assert.rejects(h.reader.leadChecksAll(id,options));
  await assert.rejects(h.reader.leadChecksAll(id,{page:3,revision:real.revision}),{cliCode:'INVALID_ARGUMENT'});
});

test('scan never accepts duplicate questions, hidden truncation or gaps between grouped pages',async t=>{
  const h=await fixture(t);
  for(let i=0;i<33;i++)await submit(h,h.report,'item-'+i);
  for(const patch of [
    data=>{delete data.span;},
    data=>{data.items.pop();},
    data=>{data.items[0].question.id='item-32';},
    data=>{data.next=8;},
    data=>{data.demandVersion+='a';},
    data=>{data.revision='f'.repeat(64);},
    data=>{data.segment=2;}
  ]){
    const damaged=reader(h,async(q,run)=>{
      const r=await run();
      if(q.get('page')!=='5')return r;
      const data=await r.json();patch(data);return Response.json(data);
    });
    await assert.rejects(damaged.leadChecksAll(id));
  }
});

test('bounded scans disclose the exact checked interval and resume at the original page with the same revision',async t=>{
  const h=await fixture(t);
  await pair(h,'oldest');
  await pair(h,'latest',aligned);
  const {items:[ok,bad]}=await h.reader.leadChecks(id);
  // Only the number of pages is synthetic. Both comparisons are the actual
  // results of pairing submitted dates, groups and independent receipts.
  const total=1031,calls=[];
  const peer=reader(h,async(q,run)=>{
    const r=await run();
    const data=await r.json();
    const {page,span=1}=data,offset=(page-1)*8;
    calls.push({page,span,revision:q.get('revision')});
    const items=Array.from({length:Math.min(8*span,total-offset)},(_,i)=>{
      const n=offset+i+1;
      return n===total?bad:{...ok,question:{id:'test-'+n,label:'对照 '+n}};
    });
    return Response.json({...data,total,items,next:offset+items.length<total?page+span:null});
  });
  const first=await peer.leadChecksAll(id);
  assert.equal(calls.length,33);
  assert.ok(calls.slice(1).every(c=>c.revision===first.revision));
  assert.deepEqual([first.from,first.through,first.checked,first.next,first.partial],[1,1024,1024,129,true]);
  assert.equal(first.items.length,0);assert.doesNotMatch(first.message,/已全部核对/);
  assert.match(first.message,/只核对第 1 至 1024/);
  const last=await peer.leadChecksAll(id,{page:first.next,revision:first.revision});
  assert.deepEqual([last.from,last.through,last.checked,last.next,last.partial],[1025,1031,7,null,true]);
  assert.equal(last.checked+first.checked,total);assert.deepEqual(last.counts,{matched:6,different:1});
  assert.deepEqual(last.locations.opposite,{count:1,pages:[129]});
  assert.equal(last.items[0].question.id,'oldest');
});

test('the first finding uses registered routes even when fixed code sorts before the agent and values are zero',async t=>{
  const h=await fixture(t);
  for(const [i,route,provider] of [[0,'code','dashboard'],[1,'agent','records']]){
    h.apps[i].leadSource={route,provider,skillId:'leads',skillVersion:'1',definition:'v1',attribution:'v1',upstreams:[route]};
  }
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  await pair(h,'quality',x=>{x.leadDays[0].groups['arm-2'].valid=0;});
  const result=await h.reader.leadChecksAll(id);
  assert.match(result.message,/固定代码 0 条、Agent 查询 24 条/);
  assert.deepEqual(result.pathCounts,{declared_separate:1});
  const zero=x=>{for(const day of x.leadDays)day.groups['arm-2'].valid=0;};
  await pair(h,'quality',zero);
  const changed=await h.reader.leadChecksAll(id);
  assert.match(changed.message,/固定代码 缺少基数、Agent 查询 \+26\.00%/);
  assert.doesNotMatch(changed.message,/NaN|Infinity|方向相反/);
  assert.equal(changed.items[0].original.examplePair.leftPct,null);
  assert.equal(changed.locations.missing_base.count,1);
});

test('one readout never spans ordinary history and DID or borrows prior successful figures across a gap',async t=>{
  const h=await fixture(t,{did:true});
  await pair(h,'lead');
  const original=await h.reader.leadChecksAll(id);
  assert.equal(original.method,'ordinary');assert.equal(original.counts.different,1);
  const asDid=(x,e)=>{
    const {startDate,baselineEnd,intervention}=e.did;
    x.scope.did={startDate,baselineEnd,intervention,excludedDates:[],coveredDates:[day(1),day(2),day(3)]};
    Object.assign(x.facts[0],{before:x.facts[0].values,basis:'daily_mean'});
    delete x.leadDays;
  };
  await pair(h,'lead',asDid,asDid);
  await pair(h,'did-only',asDid,asDid);
  assert.deepEqual(await h.reader.leadChecksAll(id),original);
  await submit(h,h.report,'lead',pending);
  const gap=await h.reader.leadChecksAll(id);
  assert.equal(gap.counts.waiting,1);
  assert.equal(gap.items[0].original,undefined);
  assert.doesNotMatch(gap.message,/CPA|32 条|24 条/);
  await submit(h,h.report,'lead',aligned);
  const back=await h.reader.leadChecksAll(id);
  assert.equal(back.counts.matched,1);
  assert.equal(back.locations.history_gap.count,1);
  assert.equal(back.changeCounts.unavailable,1);
  assert.ok(!back.locations.value_changed);
  assert.match(back.message,/前后依据不可比/);
});

test('the amount tolerance applies to each cost pair without suppressing real changes on other arms',async t=>{
  const h=await fixture(t,{arms:3});
  const near=(delta,change)=>x=>{
    for(const d of x.leadDays){
      Object.assign(d.groups['arm-2'],{spend:1400+delta,valid:28});
      if(!change)d.groups['arm-3'].valid=32;
    }
  };
  // Values on either side of an exact tie, one representable step apart from it.
  const eps=2**-42;
  await pair(h,'equal',near(-eps),near(eps));
  const only=await h.reader.compareLeads(id,{question:'equal',excluded:[day(6)]});
  for(const summary of [only.original,only.exploration]){
    assert.deepEqual(summary.changes,[]);
    const p=summary.pairs[0];
    assert.ok(p.leftPct<0&&p.rightPct>0);
    assert.equal(p.withinAmountTolerance,true);
    assert.equal(p.opposite,false);
    assert.doesNotMatch(summary.message,/方向相反/);
  }
  const web=await h.ws.compareLeads({projectId:1,question:'equal'});
  assert.deepEqual(web.original,only.original);
  const clean=await h.reader.leadChecksAll(id);
  assert.equal(clean.attention,0);
  assert.deepEqual(clean.counts,{matched:1});
  await pair(h,'deep',near(-eps),x=>{
    near(eps)(x);
    x.leadDays[0].groups['arm-2'].deep++;
  });
  const deep=await h.reader.leadChecksAll(id);
  assert.equal(deep.counts.different,1);
  assert.equal(deep.items[0].original.firstChange.field,'deep');
  assert.equal(deep.locations.opposite,undefined);
  assert.match(deep.message,/金额尾差/);
  await pair(h,'mixed',near(-eps,true),near(eps,true));
  await pair(h,'small',near(-0.0001),near(0.0001));
  const scan=await h.reader.leadChecksAll(id);
  assert.equal(scan.locations.opposite.count,2);
  assert.equal(scan.locations.different.count,3);
  for(const item of scan.items.filter(i=>i.question.id!=='deep')){
    const {examplePair,oppositePairs}=item.original;
    assert.equal(oppositePairs,1);
    assert.equal(examplePair.treatment,item.question.id==='mixed'?'arm-3':'arm-2');
    assert.equal(examplePair.opposite,true);
  }
});

test('a missing daily value or inconsistent preview cannot be turned into a statement about direction',async t=>{
  const h=await fixture(t);
  await pair(h,'changes');
  await pair(h,'equal',aligned);
  for(const edit of [
    ([a])=>{delete a.original.changeCount;},
    ([a])=>{a.original.oppositePairs=1;},
    ([,b])=>{b.original.firstChange.date=day(2);},
    ([,b])=>{delete b.original.firstChange;},
    ([,b])=>{b.original.firstChange.field='unknown';},
    ([,b])=>{b.original.firstChange.right=null;},
    ([,b])=>{b.original.examplePair.withinAmountTolerance=true;},
    ([,b])=>{b.original.examplePair.leftPct='invalid';},
    ([,b])=>{b.original.examplePair.leftPct=12;},
    ([,b])=>{b.original.missingPairs=2;}
  ]){
    const partial=reader(h,async(q,run)=>{
      const r=await (await run()).json();edit(r.items);return Response.json(r);
    });
    await assert.rejects(partial.leadChecksAll(id),{cliCode:'INVALID_LEAD_SUMMARY',message:/第 1 页实验摘要/});
  }
});
