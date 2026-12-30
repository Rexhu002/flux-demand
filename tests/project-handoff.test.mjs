import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project} from './history-fixture.mjs';
import {fixture} from './lead-comparison-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {exchangeDemo} from '../adapters/project/exchange-demo.mjs';
import {rehearseProject} from '../adapters/project/check.mjs';

const id='1',url='https://local.example';
function reader(tag,analysis=false){
  return {id:tag,company:'default',label:'模拟端 '+tag,token:crypto.randomUUID(),demandIds:[id],decisionIndex:true,resumeIndex:true,
    actions:['project.context.read','project.memory.read','project.memory.lookup',...(analysis?['project.analysis.read']:[])]};
}
const link=(h,app,send,base=url)=>projectClient({...app,url:base},send||((u,o)=>agentApi(new Request(u,o),h.db,h.env)));
async function pair(t){
  const apps=[reader('first'),reader('second')];
  const h=await historyFixture(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  await h.save(project());
  const path='/api/agent/v1/connectors';
  for(const {id:connector,generation} of (await h.api(path)).connectors)
    await h.api(path,{connector,generation,enabled:true});
  const [a,b]=apps.map(app=>link(h,app));
  return {h,apps,a,b};
}

test('another application compares the whole current index without receiving a cursor, note or grant',async t=>{
  const {h,a,b,apps}=await pair(t);
  assert.equal((await b.handoff(id,{expected:await a.handoff(id)})).state,'empty');
  const first=await h.note(1,'hypothesis','不在首页的待核假设');
  for(let i=1;i<=18;i++)await h.note(1,'hypothesis','模拟记录 '+i);
  const one=await a.resume(id),two=await b.resume(id);
  assert.equal(one.next,2);assert.deepEqual(one.items,two.items);assert.notEqual(one.revision,two.revision);
  assert.ok(!one.items.some(n=>n.id===first.id));
  await assert.rejects(b.resume(id,{page:2,revision:one.revision}),{status:409});
  const pg=await b.resume(id,{page:2,revision:two.revision});
  assert.equal(Object.hasOwn(pg,'exchange'),false);assert.equal(pg.items.length,3);
  const before=h.select('SELECT total_changes() n');
  const expected=await a.handoff(id),r=await b.handoff(id,{expected});
  assert.equal(r.state,'same_view');assert.deepEqual(r.differences,[]);assert.equal(r.current.total,19);
  assert.notEqual(r.current.reader,expected.reader);
  assert.equal(r.current.index,expected.index);
  for(const term of [one.revision,two.revision,first.id,first.text,one.title,one.demandVersion,apps[0].token,'示例','模拟','https:'])
    assert.equal(JSON.stringify([expected,r]).includes(term),false,'核对单只能包含最小范围');
  assert.equal((await a.handoff(id,{expected})).state,'same_reader');
  assert.deepEqual(h.select('SELECT total_changes() n'),before);
  const demandVersion=await h.version(1);
  await h.call(1,'',{op:'correct',id:first.id,baseVersion:1,demandVersion,eventId:'edit',kind:'hypothesis',text:'订正第一条'});
  const edited=await b.handoff(id,{expected});
  assert.equal(edited.state,'changed');assert.deepEqual(edited.differences,['memory']);
  assert.equal(edited.current.total,expected.total);
  await h.call(1,'',{op:'withdraw',id:first.id,baseVersion:2,demandVersion,eventId:'del'});
  const removed=await a.handoff(id,{expected:edited.current});
  assert.equal(removed.state,'changed');assert.equal(removed.current.total,18);
  await h.save(project(1,{title:'已更名'}));
  assert.deepEqual((await b.handoff(id,{expected:removed.current})).differences,['project']);
  await h.save(project(1,{visibility:'private'}));
  await assert.rejects(b.handoff(id,{expected}),{status:404});
});

test('a handoff is read-only, bounded to a workspace and unusable in place of an analysis grant',async t=>{
  const {h,a,b,apps}=await pair(t);
  const packet=await a.handoff(id);
  let sends=0;
  const monitor=link(h,apps[1],(u,o)=>{sends++;return agentApi(new Request(u,o),h.db,h.env);});
  for(const patch of [{scope:'personal'},{total:-1},{token:'unused'},{demandId:'2'},{requiresHumanDecision:false},
    {reader:'bad'},{analysis:{question:'private&company=other'}},{workspace:'f'.repeat(64)}])
    await assert.rejects(monitor.handoff(id,{expected:{...packet,...patch}}),{cliCode:'HANDOFF_INVALID'});
  for(const options of [{question:''},{expected:packet,question:'quality'},{page:2},null])
    await assert.rejects(monitor.handoff(id,options),{cliCode:'HANDOFF_INVALID'});
  await assert.rejects(link(h,apps[1],null,'https://other.example').handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  await assert.rejects(link(h,{...apps[1],company:'west'}).handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  assert.equal(sends,0);
  await assert.rejects(b.handoff(id,{question:'quality'}),{status:403});
  const old=link(h,apps[1],async()=>{
    const view=await b.resume(id);
    return Response.json(view);
  });
  await assert.rejects(old.handoff(id),{cliCode:'HANDOFF_UNAVAILABLE'});
  assert.equal((await old.resume(id)).total,0);
});

test('never return a mixed handoff while an analysis or a note changes in flight',async t=>{
  const h=await fixture(t);
  const app=reader('combined',true);
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,app]);
  await h.toggle(app,true);
  await h.submit(h.report);await h.submit(h.warehouse);
  const during=callback=>{
    let once=true;
    return link(h,app,async(u,o)=>{
      assert.equal(o.method,'GET');
      const response=await agentApi(new Request(u,o),h.db,h.env);
      if(once&&u.searchParams.get('view')==='lead-comparison'){
        once=false;
        await callback();
      }
      return response;
    }).handoff(id,{question:'quality'});
  };
  await assert.rejects(during(()=>h.submit(h.report)),{cliCode:'HANDOFF_CHANGED'});
  await assert.rejects(during(()=>h.command({op:'add',kind:'action',text:'复查关联'})),{status:409});
  await assert.rejects(during(()=>h.toggle(app,false)),{status:401});
});

test('clean CLI processes see an accepted hypothesis and a late data revision, then lose access independently',async()=>{
  await exchangeDemo(rehearseProject);
});

test('switching segments invalidates the old handoff even for the same project title',async t=>{
  const {h,a,b}=await pair(t);
  const row=project(1,{state:'实验中',sidStart:'2026-01-02',expStart:'2026-01-03',sid:'mock-current'});
  await h.save(row);
  await h.note(1,'action','只跟进本段');
  const expected=await a.handoff(id);
  assert.equal(expected.segment,1);assert.equal(expected.total,1);
  await h.save({...row,sidStart:'2026-01-07',expStart:'2026-01-08',
    segmentHistory:[{number:1,start:row.sidStart,closed:'2026-01-07',sid:row.sid}]});
  const moved=await b.handoff(id,{expected});
  assert.equal(moved.state,'changed');assert.equal(moved.current.segment,2);assert.equal(moved.current.total,0);
  assert.deepEqual(moved.differences,['project','segment','memory']);
});

test('exchange=1 exposes only an authorized digest, rejects pagination and leaves default reads untouched',async t=>{
  const {h,a,b,apps}=await pair(t);
  await h.note(1,'blocker','仅在有意阅读时返回正文');
  const first=await a.resume(id);
  const fetchIndex=(query,app=apps[0],route='resume')=>agentApi(new Request(
    url+'/api/agent/v1/projects/1/'+route+'?company=default&'+query,{headers:{authorization:'Bearer '+app.token}}),h.db,h.env);
  const response=await fetchIndex('exchange=1');
  assert.equal(response.status,200);
  const digest=await response.json();
  assert.equal(digest.revision,first.revision);assert.equal(digest.index,(await b.handoff(id)).index);
  assert.equal(digest.total,1);
  assert.deepEqual(Object.keys(digest).sort(),['company','demandId','demandVersion','index','needsReview','reader',
    'requiresHumanDecision','revision','schemaVersion','scope','segment','total','view']);
  assert.doesNotMatch(JSON.stringify(digest),/模拟项目|返回正文/);
  assert.equal((await fetchIndex('exchange=1&revision='+first.revision,apps[1])).status,409);
  for(const query of ['exchange=0','exchange=1&page=1','exchange=1&exchange=1','exchange=true'])
    assert.equal((await fetchIndex(query)).status,422);
  assert.equal((await fetchIndex('exchange=1',apps[0],'decisions')).status,422);
  assert.deepEqual(await a.resume(id),first);
});

const checks={includeChecks:true};
async function shared(t){
  const h=await fixture(t),apps=[reader('one',true),reader('two',true),reader('notes')];
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,...apps]);
  for(const app of apps)await h.toggle(app,true);
  const submit=(src,q,n=24,edit)=>h.submit(src,b=>{
    b.question={id:q,label:'仅接收方本地可见的问题'};
    for(const d of b.leadDays)d.groups['arm-2'].valid=n;
    edit?.(b);
  });
  const seed=async total=>{
    for(let i=0;i<total;i++)for(const src of [h.report,h.warehouse])await submit(src,'check-'+i);
  };
  return {h,apps,a:link(h,apps[0]),b:link(h,apps[1]),submit,seed};
}

test('project handoff finds a change past page one even when the question chosen by both readers did not move',async t=>{
  const {h,apps,a,b,submit,seed}=await shared(t);
  await seed(9);
  const pinned=await a.handoff(id,{question:'check-8'}),all=await a.handoff(id,checks);
  assert.equal(all.analysis,null);assert.deepEqual(all.checks.counts,{matched:9});
  assert.equal((await b.handoff(id,{expected:all})).state,'same_view');
  const {id:receipt}=await submit(h.report,'check-0',32);
  assert.equal((await b.handoff(id,{expected:pinned})).state,'same_view');
  const calls=[],monitor=link(h,apps[1],(u,o)=>{
    assert.equal(o.method,'GET');calls.push(u.searchParams);
    return agentApi(new Request(u,o),h.db,h.env);
  });
  const before=h.sql('SELECT total_changes() n');
  const r=await monitor.handoff(id,{expected:all});
  assert.equal(r.state,'changed');assert.deepEqual(r.differences,['analysis']);
  assert.equal(calls.length,5);assert.equal(calls.filter(q=>q.get('withIndex')==='1').length,2);
  assert.ok(calls.every(q=>!q.has('receipts')&&!q.has('question')&&q.get('revision')!==all.checks.key));
  const {current}=r,c=current.checks;
  assert.deepEqual([c.total,c.checked,c.partial],[9,9,false]);
  assert.deepEqual(c.counts,{different:1,matched:8});assert.deepEqual(c.changeCounts,{diverged:1});
  assert.deepEqual(c.pathCounts,{unknown:9});
  assert.match(r.message,/取数依据已变/);assert.match(r.message,/1 题有差异/);
  const same=await a.handoff(id,{expected:current});
  assert.equal(same.state,'same_view');assert.match(same.message,/1 题有差异/);
  assert.equal((await b.handoff(id,{expected:current})).state,'same_reader');
  const memory=await a.resume(id),scope=await a.leadChecks(id);
  for(const value of [h.row.title,receipt,apps[1].token,'仅接收方','check-0','arm-2','secret-job',
    '2025-01-06','dashboard','records','fixture-sid','firstChange','26%','https://',memory.revision,scope.revision])
    assert.ok(!JSON.stringify([all,r,same]).includes(value),value);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
});

test('proof includes candidates beyond the first 32 summaries, even for a choice hiding its receipts',async t=>{
  const {h,a,b,submit,seed}=await shared(t);
  const third={...h.apps[1],id:'old-source',token:crypto.randomUUID()};
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS),third]);
  await h.toggle(third,true);
  await submit(link(h,third),'check-0');
  await seed(33);
  const start=await a.handoff(id,checks);
  assert.deepEqual([start.checks.total,start.checks.checked,start.checks.partial],[33,32,true]);
  assert.deepEqual(start.checks.counts,{matched:32});
  const sharedView=await b.handoff(id,{expected:start});
  assert.equal(sharedView.state,'same_view');assert.match(sharedView.message,/仅统计前 32 题/);
  assert.match(sharedView.message,/lead-checks 1 --all/);
  // Withdraw the third candidate of question 33. It stays off the first
  // four pages. Every displayed item is unchanged, but the complete index moved.
  const prior=(await b.resume(id,checks)).leadChecks;
  assert.equal((await b.leadChecks(id,{revision:prior.revision,page:5})).items[0].state,'choose');
  await h.toggle(third,false);
  const after=(await b.resume(id,checks)).leadChecks;
  assert.deepEqual(after.items,prior.items);
  assert.equal((await b.leadChecks(id,{revision:after.revision,page:5})).items[0].state,'matched');
  const retired=await b.handoff(id,{expected:start});
  assert.deepEqual(retired.differences,['analysis']);
  const before=await a.handoff(id,checks);
  // Replace the oldest pair with new receipts for *the same values*.
  // All counts stay unchanged. Their identities still changed.
  await submit(h.report,'check-0');
  const newer=await b.handoff(id,{expected:before});
  assert.deepEqual(newer.differences,['analysis']);
  assert.deepEqual(newer.current.checks.counts,start.checks.counts);
  await submit(h.warehouse,'check-0',24,x=>{x.skill.id='secondary';});
  const three=await a.handoff(id,checks);
  assert.equal(three.checks.counts.choose,1);
  assert.equal((await a.leadChecks(id)).items[0].sources.length,0);
  await submit(h.report,'check-0',32);
  const revised=await b.handoff(id,{expected:three});
  assert.deepEqual(revised.differences,['analysis']);
  assert.deepEqual(revised.current.checks.counts,three.checks.counts);
  assert.notEqual(revised.current.checks.key,three.checks.key);
});

test('project checks distinguish an empty handoff, a title edit, a pending change and an eligibility loss',async t=>{
  const {h,apps,a,b,submit}=await shared(t);
  const none=await a.handoff(id,checks);
  const empty=await b.handoff(id,{expected:none});
  assert.equal(empty.state,'empty');assert.deepEqual(none.checks.counts,{});
  await h.command({op:'add',kind:'action',text:'不进入核对单的内部短句'});
  const notes=await a.handoff(id,checks);
  assert.deepEqual((await b.handoff(id,{expected:none})).differences,['memory']);
  assert.doesNotMatch(JSON.stringify(notes),/内部短句/);
  assert.match((await b.handoff(id,{expected:notes})).message,/没有可见/);
  await submit(h.report,'pending');
  const one=await a.handoff(id,checks);
  assert.deepEqual(one.checks.counts,{waiting:1});assert.deepEqual(one.checks.pathCounts,{});
  await h.save({...h.row,title:'只改需求标题'});
  const renamed=await b.handoff(id,{expected:one});
  assert.deepEqual(renamed.differences,['project']);
  assert.match(renamed.message,/项目版本已变/);assert.doesNotMatch(renamed.message,/取数依据已变/);
  await submit(h.warehouse,'pending',24,x=>{
    delete x.leadDays;x.qualityChecks=[];x.facts=[];x.inferences=[];x.limitations=['待产出'];
    Object.assign(x.provenance,{coverage:'pending',dataThrough:null});
  });
  const pending=await a.handoff(id,{expected:renamed.current});
  assert.deepEqual(pending.differences,['analysis']);
  assert.deepEqual(pending.current.checks.counts,{waiting:1});
  assert.deepEqual(pending.current.checks.pathCounts,{unknown:1});
  await h.toggle(h.apps[0],false);
  const remaining=await b.handoff(id,{expected:pending.current});
  assert.equal(remaining.current.checks.total,0);
  assert.deepEqual(remaining.differences,['analysis']);
  await h.toggle(apps[0],false);
  await assert.rejects(a.handoff(id,{expected:remaining.current}),{status:401});
  await h.save({...h.row,visibility:'private'});
  await assert.rejects(b.handoff(id,{expected:pending.current}),{status:404});
});

test('indexed receipts require both grants and cannot be used as another reader’s page revision',async t=>{
  const {h,apps,a,b,seed}=await shared(t);
  await seed(1);
  const path='/api/agent/v1/analysis-results?view=lead-checks&demandId=1&company=default';
  const fetchIndex=(app,query='&withIndex=1')=>agentApi(new Request(url+path+query,
    {headers:{authorization:'Bearer '+app.token}}),h.db,h.env);
  assert.equal((await a.capabilities()).features.checkHandoff,true);
  assert.equal((await h.reader.capabilities()).features.checkHandoff,undefined);
  assert.equal((await fetchIndex(h.apps[2])).status,403);
  assert.equal((await fetchIndex(apps[2])).status,403);
  assert.equal((await h.call(path+'&withIndex=1')).status,403);
  const plain=await a.leadChecks(id),packet=await a.handoff(id,checks);
  assert.equal('index' in plain,false);
  const {index,...page}=await (await fetchIndex(apps[0])).json();
  const other=await (await fetchIndex(apps[1])).json();
  assert.deepEqual(page,plain);assert.equal(index,other.index);
  assert.notEqual(index,page.revision);assert.notEqual(other.revision,page.revision);
  assert.notEqual(index,packet.checks.key);
  for(const revision of [index,page.revision,packet.checks.key])
    await assert.rejects(b.leadChecks(id,{revision}),{status:409});
  for(const invalid of ['&withIndex=0','&withIndex=1&withIndex=1','&withIndex=1&page=2','&withIndex=1&question=q'])
    assert.equal((await fetchIndex(apps[0],invalid)).status,422);
  await assert.rejects(link(h,apps[2]).handoff(id,{expected:packet}),{status:403});
  await assert.rejects(h.reader.handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  await assert.rejects(link(h,h.apps[2]).handoff(id,{expected:packet}),{status:403});
  await assert.rejects(link(h,{...apps[1],company:'east'}).handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  assert.equal((await link(h,apps[2]).handoff(id)).analysis,null);
});

test('project checks never silently fall back on missing features, corrupted counts or an injected selection',async t=>{
  const {h,apps,a,seed}=await shared(t);
  await seed(1);
  const packet=await a.handoff(id,checks);
  let calls=0;
  const monitor=link(h,apps[1],()=>{calls++;throw Error('unexpected request');});
  for(const patch of [{total:2},{checked:-1},{key:'invalid'},{counts:{unknown:1}},{pathCounts:{}},
    {changeCounts:{aligned:2}},{partial:true},{revision:packet.checks.key},{question:'check-0'},{counts:{matched:1.2}}])
    await assert.rejects(monitor.handoff(id,{expected:{...packet,checks:{...packet.checks,...patch}}}),{cliCode:'HANDOFF_INVALID'});
  const single=await a.handoff(id,{question:'check-0'});
  for(const options of [{includeChecks:'1'},{includeChecks:true,question:'check-0'},{expected:packet,includeChecks:true},
    {expected:{...packet,analysis:single.analysis}},{expected:{...packet,segment:null}}])
    await assert.rejects(monitor.handoff(id,options),{cliCode:'HANDOFF_INVALID'});
  assert.equal(calls,0);
  for(const status of [422,403]){
    const prior=link(h,apps[1],async(u,o)=>{
      if(u.searchParams.has('withIndex'))return new Response(null,{status});
      const r=await agentApi(new Request(u,o),h.db,h.env);
      if(!u.pathname.endsWith('/capabilities'))return r;
      const {features,...old}=await r.json();
      return Response.json(status===422?{...old,features:{leadChecks:true}}:old);
    });
    await assert.rejects(prior.handoff(id,{expected:packet}),{cliCode:'HANDOFF_UNAVAILABLE'});
    assert.equal((await prior.handoff(id,{expected:single})).state,'same_view');
  }
  const omitted=link(h,apps[1],(u,o)=>{
    u.searchParams.delete('withIndex');
    return agentApi(new Request(u,o),h.db,h.env);
  });
  await assert.rejects(omitted.handoff(id,checks),{cliCode:'HANDOFF_INVALID'});
});

test('a change during either read invalidates the complete project check, including producer and reader revocation',async t=>{
  const {h,apps,seed,submit}=await shared(t);
  await seed(1);
  const during=callback=>{
    let once=true;
    return link(h,apps[1],async(u,o)=>{
      const reply=await agentApi(new Request(u,o),h.db,h.env);
      if(once&&u.searchParams.get('withIndex')==='1'){
        once=false;
        await callback();
      }
      return reply;
    }).handoff(id,checks);
  };
  await assert.rejects(during(()=>submit(h.report,'check-0',27)),{status:409});
  await assert.rejects(during(()=>h.command({op:'add',kind:'action',text:'中途新增'})),{status:409});
  await assert.rejects(during(()=>h.toggle(h.apps[0],false)),{status:409});
  await assert.rejects(during(()=>h.toggle(apps[1],false)),{status:401});
});

test('changing the segment never carries a previous project check into a new range',async t=>{
  const {h,a,b,seed}=await shared(t);
  await seed(1);
  const expected=await a.handoff(id,checks),row=h.row;
  await h.save({...row,sidStart:'2025-01-07',expStart:'2025-01-08',expEnd:'2025-01-10',sidDaily:[],
    segmentHistory:[{number:1,start:row.sidStart,closed:'2025-01-07',sid:row.experimentArms[0].sid}]});
  const latest=await b.handoff(id,{expected});
  assert.equal(latest.state,'changed');assert.ok(latest.differences.includes('segment'));
  assert.ok(latest.differences.includes('analysis'));assert.equal(latest.current.checks.total,0);
  const nonExperiment=await pair(t);
  await assert.rejects(nonExperiment.a.handoff(id,checks),{cliCode:'HANDOFF_INACTIVE'});
  assert.equal((await nonExperiment.a.handoff(id)).analysis,null);
});
