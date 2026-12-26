import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {reviewHost,experiment,day,json,reviewPath} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

test('the same raw SID observations, confirmed decision + action and DID windows drive a read-only review',async t=>{
  const h=reviewHost(t),row=experiment({last:6});
  await h.save(row);
  const [decision,action]=await h.capture();
  await h.command({op:'add',kind:'decision',text:'另一条决定没有关联'});
  for(let i=0;i<10;i++)await h.command({op:'add',kind:'progress',text:'独立进展 '+i});
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,13);
  const changes=()=>h.sql('SELECT total_changes() n')[0].n;
  const before=changes(),pending=await h.review();
  assert.equal(changes(),before);
  assert.equal(pending.checks.length,1);
  const [check]=pending.checks;
  assert.equal(check.note.id,action.id);
  assert.deepEqual(check.decision,{id:decision.id,version:1});
  assert.equal(check.status,'waiting');
  assert.match(check.message,/2\/3/);
  assert.equal(pending.coverage.baselineDays,3);
  assert.equal(pending.coverage.pairedDays,2);
  assert.equal(pending.coverage.allocation,'unknown');
  assert.doesNotMatch(JSON.stringify(pending),/fixture-sid|先不放量|另一条|owner|watchKey/);

  const complete=experiment();
  await h.save(complete);
  const ready=await h.review();
  assert.equal(ready.checks[0].status,'ready');
  assert.equal(ready.coverage.method,'did');
  assert.deepEqual(ready.coverage.expected,{pre:3,post:3});
  assert.equal(ready.coverage.pairedThrough,day(7));
  assert.equal(ready.coverage.period.intervention,day(4));
  assert.equal(ready.coverage.incomplete,false);
  const c=vm.createContext({reportToday:()=>ready.asOf,row:complete});
  for(const file of ['experiment-core','segment-overview','project-docs','project-focus']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),c);
  }
  const run=c.workspaceSegmentOverview(complete);
  assert.equal(run.overview.pairs[0].a.spend,18); // excludes the switch / intervention day
  const browser=c.ProjectFocus.reviewSnapshot({row:complete,stage:{...complete,number:1},run,method:'did',source:'workspace',metric:'cost'});
  const {watchKey,watchSource,...coverage}=browser;
  assert.deepEqual(JSON.parse(JSON.stringify(coverage)),ready.coverage);
  const short=experiment();
  short.sidDaily=short.sidDaily.filter(d=>d.date!==day(2));
  await h.save(short);
  const missing=await h.review();
  assert.equal(missing.coverage.pairedDays,3);
  assert.equal(missing.coverage.baselineDays,2);
  assert.ok(missing.coverage.gaps.some(g=>g.code==='BASELINE_GAP'));
  assert.equal(missing.checks[0].status,'waiting');
});

test('coverage counts all required comparisons, surviving zeroes and omitted observations without guessing traffic',async t=>{
  const h=reviewHost(t);
  const row=experiment({did:false,arms:3,places:['卡片','列表']});
  const partial={...row,sidDaily:row.sidDaily.filter(d=>!(d.date===day(7)&&d.sid.endsWith('2')&&d.placement==='列表'))};
  await h.save(partial);
  await h.capture('先不放量，等够三天再看');
  let review=await h.review();
  assert.equal(review.coverage.required,2);
  assert.equal(review.coverage.pairedDays,2);
  assert.equal(review.checks[0].status,'waiting');
  assert.equal(review.coverage.allocation,'unknown');
  for(const d of row.sidDaily)d.spend=0;
  await h.save(row);
  review=await h.review();
  assert.equal(review.checks[0].status,'ready');
  assert.equal(review.coverage.pairedDays,3);
  assert.equal(review.coverage.comparisons.length,2);
  // Dated, but observed before midnight in Beijing.
  await h.save({...row,sidDaily:row.sidDaily.map(d=>d.date===day(7)?{...d,updatedAt:day(7)+'T15:59:59Z'}:d)});
  assert.equal((await h.review()).coverage.pairedDays,2);
});

test('ordinary ratios need denominators every day, while the cumulative report still displays its ratio',async t=>{
  const h=reviewHost(t),row=experiment({did:false,metric:'ctr'});
  for(const d of row.sidDaily)if(d.date===day(6)){d.clicks=0;d.impressions=0;d.deep=0;}
  await h.save(row);
  await h.capture('先不放量，等够三天再看');
  const report=FlowExperimentCore.workspace(row);
  assert.equal(FlowExperimentCore.metric(report.overview.pairs[0].a,'ctr'),10);
  const review=await h.review();
  assert.equal(review.coverage.pairedDays,2);
  assert.ok(review.coverage.gaps.some(g=>g.code==='METRIC_GAP'));
  assert.equal(review.checks[0].status,'waiting');
  await h.save({...row,analysisMetric:'cost'});
  const spend=await h.review();
  assert.equal(spend.coverage.pairedDays,3);
  assert.equal(spend.checks[0].status,'paused');
});

test('unknown compound or unconfirmed requests stay manual; company defaults and the allocation plan bind at capture',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  delete row.analysisMetric;
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('other','模拟空间','-',1)")]);
  await h.save(row,'other');
  await h.capture('先不放量，等够三天再看',h.actor,'other');
  await h.command({op:'add',kind:'hypothesis',text:'等连续满三个完整日再复核'},h.actor,'other');
  const review=()=>h.review(h.actor,'other');
  assert.deepEqual((await review()).checks.map(c=>c.status),['manual','ready']);
  await h.save({...row,title:'仅改标题'},'other');
  assert.equal((await review()).checks[1].status,'ready');
  h.db.batch([h.db.prepare("UPDATE company_profiles SET version=version+1,markdown=? WHERE id='other'").bind('---\nprimary_metric: deep\n---\n')]);
  assert.equal((await review()).checks[1].status,'paused');
  h.db.batch([h.db.prepare("UPDATE company_profiles SET version=version+1,markdown='-' WHERE id='other'")]);
  await h.save({...row,experimentArms:row.experimentArms.map(a=>({...a,share:50}))},'other');
  assert.equal((await review()).checks[1].status,'paused');
  await json(h.call(reviewPath),404);
  await json(h.call(reviewPath,null,{issuer:'local',subject:'other'},'other'),403);
});

test('an independent client needs a live explicit review grant; SID and memory remain separate',async t=>{
  const apps=[['project.context.read'],['project.context.read','project.review.read'],
    ['project.context.read','project.review.read','project.memory.read']].map((actions,i)=>({company:'default',
      demandIds:['1'],id:'adapter-'+i,token:('mock-token-'+i).repeat(4),label:'测试应用 '+i,actions}));
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  await h.save(experiment());await h.capture();
  const connectors='/api/agent/v1/connectors';
  async function toggle(i,enabled){
    const {generation}=(await json(h.call(connectors))).connectors.find(a=>a.id===apps[i].id);
    await json(h.call(connectors,{connector:apps[i].id,generation,enabled}));
  }
  const client=i=>projectClient({...apps[i],url:'https://flowdesk.example'},(url,init)=>agentApi(new Request(url,init),h.db,h.env));
  await assert.rejects(client(1).readReview('1'),{status:401});
  for(let i=0;i<3;i++)await toggle(i,true);
  await assert.rejects(client(0).readReview('1'),{status:403});
  const limited=await client(1).readReview('1');
  assert.equal(limited.checks,undefined);
  assert.equal(limited.coverage.pairedDays,3);
  const full=await client(2).readReview('1');
  assert.equal(full.checks[0].status,'ready');
  for(const result of [limited,full])assert.doesNotMatch(JSON.stringify(result),/fixture-sid|先不放量|mock-token|owner|策略/);
  await assert.rejects(client(2).readReview('2'),{status:404});
  await toggle(2,false);
  await assert.rejects(client(2).readReview('1'),{status:401});
  await h.save({...experiment(),visibility:'private'});
  await assert.rejects(client(1).readReview('1'),{status:404});
  await json(h.call(reviewPath),404);
});

const sources={FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'测试数据',
  url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fictional-token'}]})};
test('external multi-placement failure keeps the previous observations but cannot qualify, including an older page',async t=>{
  const h=reviewHost(t,{env:sources});
  const row=experiment({did:false,places:['feed','search']});
  await h.save(row);
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  await h.capture('先不放量，等够三天再看');
  const queued=await h.review();
  assert.equal(queued.coverage.source,'external');
  assert.equal(queued.checks[0].status,'waiting');
  let failed=false,calls=0;
  const tick=()=>tickExperimentSources(h.db,h.env,async(url,opts)=>{
    calls++;
    const r=mockExperimentResult(JSON.parse(opts.body),day(7),'groups');
    if(failed){
      r.placementMeta.search={error:'TIMEOUT',dataThrough:null};r.dataThrough=null;
      for(const d of r.days){d.status='pending';d.placements.search={status:'pending'};}
    }
    return Response.json(r);
  });
  await tick();
  const ready=await h.review();
  assert.equal(ready.checks[0].status,'ready');
  assert.equal(ready.coverage.versions.length,1);
  h.db.batch([h.db.prepare('UPDATE experiment_runs SET last_attempt=0,due=0')]);
  await json(h.call('/api/experiment-data?id=1&segment=1',{configVersion:ready.coverage.versions[0]}),202);
  failed=true;
  await tick();
  const interrupted=await h.review();
  assert.deepEqual(interrupted.coverage.failedPlaces,['search']);
  assert.equal(interrupted.checks[0].status,'waiting');
  assert.ok(interrupted.coverage.gaps.some(g=>g.code==='READ_FAILED'));
  // Emulate partial recovery of just the last page, with cached older values.
  h.db.batch([h.db.prepare("UPDATE experiment_days SET payload=json_remove(payload,'$.placements.search.refreshError','$.retry') WHERE day=?").bind(day(7))]);
  const old=await h.review();
  assert.deepEqual(old.coverage.failedPlaces,['search']);
  assert.equal(old.checks[0].status,'waiting');
  assert.doesNotMatch(JSON.stringify(old),/fixture-sid|fictional-token|127\.0|TIMEOUT/);
  assert.equal(calls,2);
  await json(h.call('/api/experiment-data?view=settings',{source:null}));
  assert.equal((await h.review()).checks[0].status,'paused');
});

test('a warning on verified units survives qualification and is never inferred from spend',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  for(const d of row.sidDaily)d.spend=d.sid.endsWith('0')?0:20000;
  await h.save(row);
  await h.capture('先不放量，等够三天再看');
  assert.equal((await h.review()).coverage.allocation,'unknown');
  for(const d of row.sidDaily){d.assigned=d.sid.endsWith('0')?2000:100;d.assignmentUnit='user';}
  await h.save(row);
  const review=await h.review();
  assert.equal(review.checks[0].status,'ready');
  assert.equal(review.coverage.allocation,'suspect');
  assert.match(review.coverage.risk,/疑似分流异常/);
  assert.doesNotMatch(JSON.stringify(review),/20000|放量通过/);
});

test('review reports verified placement risks for ordinary and post-intervention observations, never combined counts',async t=>{
  const h=reviewHost(t),row=experiment({arms:3,places:['入口一','入口二']});
  for(const d of row.sidDaily){
    d.assignmentUnit='device';
    d.assigned=d.sid.endsWith('0')?4000:d.sid.endsWith('2')&&d.placement==='入口一'&&d.date<=day(4)?15000:3000;
  }
  await h.save(row);
  assert.equal((await h.review()).coverage.allocation,'unknown'); // Baseline and intervention do not count.
  const outlier=row.sidDaily.find(d=>d.placement==='入口一'&&d.sid.endsWith('2')&&d.date===day(6));
  outlier.assigned=15000;
  for(const method of ['did','ordinary']){
    if(method==='ordinary')delete row.didWindows;
    await h.save(row);
    const {coverage}=await h.review();
    assert.equal(coverage.method,method);assert.equal(coverage.allocation,'suspect');
    assert.match(coverage.risk,/疑似分流异常.*入口一/);assert.doesNotMatch(coverage.risk,/入口二/);
    assert.doesNotMatch(JSON.stringify(coverage),/fixture-sid|15000/);
    assert.equal(coverage.pairedDays,3);
    // Missing results elsewhere remove that date from the combined metric,
    // without erasing an independently observed assignment anomaly.
    await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.placement!=='入口二'||d.date!==day(6))});
    const partial=(await h.review()).coverage;
    assert.equal(partial.pairedDays,2);
    assert.match(partial.risk,/疑似分流异常.*入口一/);
  }
  delete outlier.assignmentUnit;
  await h.save(row);
  assert.equal((await h.review()).coverage.allocation,'unknown');
});

test('daily coverage is tied to the Beijing day and excludes launch, switch, early submissions and delayed partitions',()=>{
  const row=experiment({did:false,last:9,end:9});
  row.launchDate=day(5);
  const at=date=>{
    const stage=FlowExperimentCore.stage(row,'cost',date);
    const run=FlowExperimentCore.workspace(stage);
    return ProjectFocus.reviewSnapshot({row,stage,run,metric:'cost',source:'workspace',method:'ordinary'});
  };
  assert.equal(at(day(6)).pairedDays,0);
  assert.equal(at(day(8)).pairedDays,2);
  assert.equal(at(day(9)).pairedDays,3);
  assert.equal(at(day(9)).period.start,day(6));
  row.partitionDelays=[{dt:day(7),sid:'fixture-sid-1',placement:'卡片'}];
  const late=at(day(9));
  assert.equal(late.pairedDays,2);
  assert.equal(late.incomplete,true);
});

test('external SQL summaries count daily denominators with the same rule as the workspace',async t=>{
  const h=reviewHost(t,{env:sources}),row=experiment({did:false,metric:'cpa'});
  await h.save(row);await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  await h.capture('先不放量，等够三天再看');
  await tickExperimentSources(h.db,h.env,async(url,opts)=>{
    const data=mockExperimentResult(JSON.parse(opts.body),day(7));
    for(const d of data.days){d.control.deep=1;d.treatment.deep=d.date===day(6)?0:1;}
    return Response.json(data);
  });
  const {coverage,checks}=await h.review();
  assert.equal(coverage.pairedDays,2);
  assert.equal(coverage.comparisons[0].measured,true);
  assert.equal(checks[0].status,'waiting');
});

test('a rolling watch detects a real source change but cannot infer one from a legacy browser preview',()=>{
  const row=experiment({did:false});
  const snapshot=ProjectFocus.reviewSnapshot({row,stage:{...row,number:1},source:'external',
    metric:'cost',method:'ordinary',run:FlowExperimentCore.workspace(row)});
  const note={text:'等数据齐全再复核',segment:1,watchKey:ProjectFocus.watchKey(row),watchSource:'workspace'};
  assert.equal(ProjectFocus.condition(note,1,snapshot).met,true);
  assert.match(ProjectFocus.condition(note,1,{...snapshot,watchSource:'external-example'}).message,/暂停/);
});
