import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {ingestApi} from '../server/ingest.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

const owner={issuer:'sites',subject:'test-owner',owner:true};
const workspace='/api/workspace',external='/api/experiment-data?',runs=external+'view=runs';
const detail=segment=>external+'id=1&segment='+segment;
const today=day=>'2025-02-'+day;
const localTime=(day,time)=>Date.parse(today(day)+'T'+time+'+08:00');
const stamp=()=>new Date().toISOString();
const arms=(n,share)=>[
  {role:'control',name:'对照组',sid:'C'+n,strategy:'原排序',share},
  {role:'treatment',name:'实验组',sid:'T'+n,strategy:'新排序',share}
];
const samples=(segment,day,spend)=>arms(segment).map(({sid},index)=>({
  demandId:1,segment,sid,date:today(day),placement:'信息流',impressions:100,clicks:10,deep:2,assigned:50,spend:spend[index]
}));

function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:localTime(19,'10:00:00')});
  const at=(day,time='00:00:00')=>t.mock.timers.setTime(localTime(day,time));
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-lifecycle-')),path=join(dir,'workspace.sqlite');
  let db=openDatabase(path);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const restart=()=>{db.close();db=openDatabase(path);};
  const key='lifecycle-fixture-'.repeat(2);
  const env={
    FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'模拟数仓',url:'https://adapter.invalid/v1/experiment-data/query'}]}),
    FLOWDESK_INGEST_KEYS:JSON.stringify({default:{experiments:key}})
  };
  const request=(path,body,headers)=>new Request('https://test.invalid'+path,body?{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}:{});
  async function check(response,status){
    const data=await response.json();
    assert.equal(response.status,status,data.error);
    return data;
  }
  const api=async(path,body,status=200,headers)=>check(await workbenchApi(request(path,body,headers),db,env,'',owner),status);
  const ingest=async(records,status=200)=>check(await ingestApi(request('/api/integrations/v1/experiments?company=default',
    {schemaVersion:1,timezone:'Asia/Shanghai',records},{Authorization:'Bearer '+key}),db,env),status);
  const read=async()=>(await api(workspace)).records.demands[0];
  async function save(row,replay=false){
    const {revision}=await api(workspace);
    const body={revision,changes:[{c:'demands',k:'1',v:{...row,updated:stamp()}}]};
    const headers={'Idempotency-Key':crypto.randomUUID()};
    const saved=await api(workspace,body,200,headers);
    assert.equal(saved.revision,revision+1);
    if(replay)assert.deepEqual(await api(workspace,body,200,headers),saved);
    const current=await api(workspace);
    assert.equal(current.revision,saved.revision);
    return current.records.demands[0];
  }
  // Assert against recorded requests after tick returns. The worker catches
  // fetcher errors (including assertions) and turns them into retryable failures.
  async function tick(expected,respond=q=>mockExperimentResult(q)){
    const queries=[];
    await tickExperimentSources(db,env,async(_url,init)=>{
      const q=JSON.parse(init.body);
      queries.push(q);
      return Response.json(await respond(q));
    });
    assert.deepEqual(queries.map(q=>[q.configVersion,q.startDate,q.endDate]),expected);
    return queries[0];
  }
  // Use the same transition and decision builders as the editor. Delay and
  // midnight calculations in this realm use the same clock as the APIs.
  const app=vm.createContext({Date,URL,document:{addEventListener(){}},window:{addEventListener(){}},
    companyProfile:{primary_metric:'cost',metricLabel:'消耗'}});
  for(const name of ['experiment-core','china-calendar','segment-model','segments','workflow','did','experiments','revenue','group-report','manual-tracking','pool']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),app,{filename:name+'.js'});
  }
  return {at,api,ingest,save,read,tick,restart,app};
}

test('a real experiment survives Shanghai midnight, restarts, stale replies, rollout, closure and archive',async t=>{
  const {at,api,ingest,save,read,tick,restart,app}=fixture(t);
  let row=await save({id:1,title:'信息流排序调整',cat:'流量策略',priority:'P1 高',owner:'',state:'开发中',created:stamp(),
    placements:['信息流'],experimentArmDraft:arms(1,10),guardrail:'CPA 不升高',logs:[{at:stamp(),text:'创建需求'}]},true);
  assert.deepEqual(await api(detail(1)),{enabled:false});
  await api(external+'view=settings',{source:'mock'});
  await tick([]);
  assert.equal((await api(detail(1))).state,'unsupported');

  at(20,'09:30:00');
  row=await save({...app.switchSegment(row,{arms:row.experimentArmDraft,sid:'T1',original:'',start:today(20),reason:''}),
    launchDate:today(20),state:'实验中'});
  assert.equal(row.expStart,today(21));
  assert.equal(row.experimentArmDraft,undefined);
  const first=(await api(detail(1))).configVersion;
  assert.ok(first);
  at(21,'23:30:00');
  await tick([]);
  const original=samples(1,21,[100,115]);
  at(21,'23:59:59');
  await ingest(original,400);
  assert.deepEqual((await api(detail(1))).days,[]);
  at(22);
  const firstQuery=await tick([[first,today(21),today(21)]]);
  assert.deepEqual([firstQuery.timezone,firstQuery.placements,firstQuery.controlSids,firstQuery.treatmentSids],
    ['Asia/Shanghai',['信息流'],['C1'],['T1']]);
  const initial=await api(detail(1));
  assert.deepEqual(initial.days,mockExperimentResult(firstQuery).days);
  assert.equal((await read()).sidDaily,undefined,'adapter results must stay separate from imported SID observations');
  assert.equal((await ingest(original)).inserted,2);
  const revision=(await api(workspace)).revision;
  restart();
  assert.equal((await ingest(original)).unchanged,2);
  assert.equal((await api(workspace)).revision,revision);
  assert.deepEqual(await api(detail(1)),initial);

  // A timeout on the following day retains day 21 and retries only day 22.
  at(23);
  const missing=[[first,today(22),today(22)]];
  await tick(missing,()=>{throw new DOMException('simulated timeout','TimeoutError');});
  const failed=await api(detail(1));
  assert.equal(failed.error,'TIMEOUT');
  assert.equal(failed.lastSuccess,initial.lastSuccess);
  assert.deepEqual(failed.days,[...initial.days,{date:today(22),status:'pending'}]);
  restart();
  at(23,'00:00:59');
  await tick([]);
  at(23,'00:01:00');
  await tick(missing,q=>mockExperimentResult(q,today(21)));
  assert.equal((await api(detail(1))).days.at(-1).status,'pending');
  at(23,'00:31:00');
  await tick(missing);
  const prior=await api(detail(1));
  assert.deepEqual(prior.days.map(d=>[d.date,d.status]),[[today(21),'ready'],[today(22),'ready']]);
  assert.equal(prior.error,null);
  const secondDay=samples(1,22,[120,135]);
  await ingest([secondDay[0],{...original[0],spend:999}],409);
  assert.equal((await read()).sidDaily.length,2,'conflicting import must leave the entire batch untouched');
  assert.equal((await ingest(secondDay)).inserted,2);

  // Hold a refresh while saving the actual editor's rollout and segment change.
  at(23,'01:00:00');
  await api(detail(1),{configVersion:first},202);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const pending=tick([[first,today(21),today(22)]],async q=>{
    const late=mockExperimentResult(q);
    late.days[0].treatment.spend=99999;
    started.resolve(late);
    await release.promise;
    return late;
  });
  const late=await Promise.race([started.promise,pending.then(()=>assert.fail('refresh did not start'))]);
  try{
    assert.equal((await api(runs)).runs[0].status,'running');
    row=await read();
    const decision=app.decisionSnapshot(row,'放量','完整日数据达标',stamp());
    assert.equal(decision.observations.length,1);
    const [result]=decision.observations;
    assert.deepEqual([result.days,result.control,result.treatment],[2,110,125]);
    row=await save(app.switchSegment({...row,experimentDecisions:[decision]},
      {sid:'T2',original:'T1',start:today(23),reason:'扩大流量',arms:arms(2,40)}),true);
  }finally{release.resolve();await pending;}
  assert.deepEqual((await api(detail(1))).days,prior.days);
  assert.equal(row.segmentHistory[0].closed,today(23));
  assert.equal(row.segmentHistory[0].experimentDecisions[0].outcome,'放量');
  assert.deepEqual([row.segmentHistory[0].experimentArms[1].share,row.experimentArms[1].share],[10,40]);
  assert.deepEqual([row.segmentHistory[0].sidDaily.length,row.sidDaily.length],[4,0]);
  const next=(await api(detail(2))).configVersion;
  assert.ok(next&&next!==first);
  await api(detail(2),{configVersion:first},409);
  const summary=async()=>(await api(external+'view=summaries&ids=1&overview=1')).runs;
  const before=await summary();
  assert.equal(before.length,1);
  assert.deepEqual([before[0].segment,before[0].placements[0].latest],[2,null]);

  // The old segment can finish backfilling, but not on the switch date.
  at(24);
  await tick([[first,today(21),today(22)]]);
  assert.deepEqual((await api(detail(1))).days,prior.days);
  assert.equal((await ingest(original)).unchanged,2);
  await ingest(samples(1,23,[500,800]),400);
  const switchDay=samples(2,23,[500,800]);
  assert.equal((await ingest(switchDay)).inserted,2);
  assert.deepEqual((await api(detail(2))).days,[]);
  assert.equal(app.currentExperimentReadouts(await read()).length,0);
  at(25);
  const second=[[next,today(24),today(24)]];
  const q=await tick(second,()=>late);
  assert.deepEqual(q.treatmentSids,['T2']);
  assert.equal((await api(detail(2))).error,'INVALID_RESPONSE');
  assert.deepEqual((await api(detail(2))).days,[{date:today(24),status:'pending'}]);
  at(25,'00:01:00');
  await tick(second);
  const active=await api(detail(2));
  assert.equal(active.days[0].status,'ready');
  const [current]=await summary();
  assert.equal(current.configVersion,next);
  assert.equal(current.placements[0].latest.date,today(24));
  // SQLite's date('now') is independent of the JS test clock. Compare
  // actual paired days now, then the full overview after the end is fixed.
  assert.deepEqual(current.overview.pairs,(await api(detail(2)+'&view=overview')).overview.pairs);
  assert.equal((await ingest(samples(2,24,[80,90]))).inserted,2);
  row=await read();
  const [reading]=app.currentExperimentReadouts(row);
  assert.deepEqual([reading.start,reading.days,reading.control,reading.treatment],[today(24),1,80,90]);

  // Close before midnight. Archive must retain the outstanding final day.
  at(25,'23:59:59');
  row=await save({...row,state:'已结束',demandEnd:today(25),collected:today(25),conclusion:'达到放量目标'});
  row=await save({...row,archived:true},true);
  await tick(second);
  assert.equal((await api(runs)).total,0);
  assert.equal((await api(runs+'&archivedActive=1')).total,1);
  restart();
  at(26,'00:30:00');
  await tick([[next,today(25),today(25)]]);
  assert.equal((await api(runs+'&archivedActive=1')).total,0);
  const archive=(await api(runs+'&includeArchived=true')).runs;
  assert.deepEqual(archive.map(r=>[r.segment,r.status]),[[1,'ended'],[2,'ended']]);
  restart();
  at(28);
  await tick([]);
  assert.deepEqual(await read(),row);
  assert.deepEqual((await api(detail(1))).days,prior.days);
  const final=await api(detail(2));
  assert.equal(final.configVersion,next);
  assert.deepEqual(final.days.map(d=>d.date),[today(24),today(25)]);
  assert.deepEqual(final.days[0],active.days[0]);
  assert.equal(final.days[1].status,'ready');
  assert.deepEqual((await summary())[0].overview,(await api(detail(2)+'&view=overview')).overview);
});

test('correcting a closure date bounds availability without discarding cached days or rotating the SID version',async t=>{
  const {at,api,save,tick,restart}=fixture(t);
  at(26);
  await api(external+'view=settings',{source:'mock'});
  let row=await save({id:1,title:'提前结束',cat:'流量策略',priority:'P1 高',owner:'',state:'实验中',created:stamp(),logs:[],
    placements:['信息流'],experimentArms:arms(1,10),sidStart:today(20),expStart:today(21),expEnd:today(24)});
  const version=(await api(detail(1))).configVersion;
  await tick([[version,today(21),today(24)]]);
  async function expectLatest(expected){
    const data=await api(detail(1));
    assert.equal(data.configVersion,version);
    assert.equal(data.days.filter(d=>d.status==='ready').at(-1)?.date??null,expected);
    const [summary]=(await api(external+'view=summaries&ids=1')).runs;
    assert.equal(summary.placements[0].latest?.date??null,expected);
    assert.deepEqual((await api(external+'view=availability')).runs,[{demand:'1',segment:1,latest:expected}]);
  }
  await expectLatest(today(24));
  row=await save({...row,state:'已结束',demandEnd:today(21)});
  await tick([[version,today(21),today(21)]]);
  await expectLatest(today(21));
  row=await save({...row,archived:true,externalEnd:today(20)});
  await tick([]);
  restart();
  await expectLatest(null);
  // A wider override cannot exceed expEnd. Read before another worker run
  // to verify that the original data survived the temporary narrower cutoff.
  await save({...row,externalEnd:today(25)});
  await expectLatest(today(24));
});
