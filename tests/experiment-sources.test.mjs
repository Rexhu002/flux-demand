import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import vm from 'node:vm';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {tickExperimentSources,validateExperimentResponse} from '../server/experiment-sources.mjs';
import {mockExperimentResult,mockExperimentAdapter} from '../scripts/mock-experiment-source.mjs';

const manager={issuer:'sites',subject:'boss',owner:true};
const arms=sid=>[{role:'control',name:'对照',sid:'c2，c1',strategy:'原策略'},{role:'treatment',name:'实验',sid,strategy:'测试策略'}];
const demand={id:1,title:'实验需求',cat:'流量策略',priority:'P1 高',state:'实验中',owner:'',created:'2020-11-18',updated:'2020-11-18',logs:[],
  placements:['feed'],experimentArms:arms('t1,t2'),expStart:'2020-11-19',sidStart:'2020-11-19',expEnd:'2020-11-22'};
const settings='/api/experiment-data?view=settings',detail='/api/experiment-data?id=1&segment=1';
function fixture(t,url='http://127.0.0.1:8091/v1/experiment-data/query'){
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-experiment-')),dbfile=join(dir,'db');
  const host={db:openDatabase(dbfile),env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'test',label:'模拟数仓',url,token:'fixture-secret'}]})}};
  t.after(()=>{host.db.close();rmSync(dir,{recursive:true,force:true});});
  host.openWorker=()=>openDatabase(dbfile);
  host.restart=()=>{host.db.close();host.db=openDatabase(dbfile);};
  host.api=(path,body,actor=manager)=>workbenchApi(new Request('http://flowdesk.test'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),host.db,host.env,'',actor);
  host.json=async(path,body)=>{const r=await host.api(path,body);const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j;};
  let revision=0;
  host.save=async row=>{const r=await host.json('/api/workspace',{revision,changes:[{c:'demands',k:String(row.id),v:row}]});revision=r.revision;};
  host.enable=()=>host.json(settings,{source:'test'});
  host.tick=(fetcher,now)=>tickExperimentSources(host.db,host.env,fetcher,now);
  return host;
}
const simulated=(through,inspect=()=>{})=>async(url,init)=>{const q=JSON.parse(init.body);inspect(q,init);return Response.json(mockExperimentResult(q,through));};
test('v1 real HTTP adapter, on-save queue, opt-in, restart and read isolation',async t=>{
  const adapter=mockExperimentAdapter();adapter.listen(0,'127.0.0.1');await once(adapter,'listening');t.after(()=>adapter.close());
  const h=fixture(t,'http://127.0.0.1:'+adapter.address().port+'/v1/experiment-data/query');
  await h.save(demand);await h.tick(()=>assert.fail('disabled'));
  assert.deepEqual(await h.json(detail),{enabled:false});
  const config=await h.enable();assert.deepEqual(config,{source:'test',sources:[{id:'test',label:'模拟数仓'}]});
  h.restart();await h.tick();
  let result=await h.json(detail);assert.equal(result.days.length,3);assert.equal(result.days[0].control.deep,0);assert.equal(result.aggregation,'source_group_mean');
  assert.equal(result.days[0].date,'2020-11-20');const version=result.configVersion;
  await h.save({...demand,title:'新标题'});await h.tick(()=>assert.fail('title edit issued a query'));
  assert.equal((await h.json(detail)).configVersion,version);
  const row=(await h.json('/api/workspace')).records.demands[0];assert.equal(row.sidDaily,undefined);assert.equal(row.dailyMeasurements,undefined);
  const stranger={issuer:'sites',subject:'unknown'};
  assert.equal((await h.api(detail,null,stranger)).status,403);
  assert.equal((await h.api(detail+'&company=other',{configVersion:version},stranger)).status,403);
  assert.equal((await h.api(detail,{configVersion:version})).status,429);
  await h.save({...row,visibility:'private'});await h.tick(()=>assert.fail('private'));assert.equal((await h.api(detail)).status,404);
});
test('late requests, A → B → A, sealed segments and stale refresh',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);
  const a=(await h.json(detail)).configVersion;
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const old=h.tick(async(url,init)=>{const q=JSON.parse(init.body);started.resolve();await release.promise;return Response.json(mockExperimentResult(q));});
  await started.promise;
  await h.save({...demand,experimentArms:arms('t3')});
  const b=(await h.json(detail)).configVersion;assert.notEqual(a,b);
  await h.save(demand);
  const c=(await h.json(detail)).configVersion;assert.notEqual(c,a);
  await h.tick(simulated('2020-11-21',(q,init)=>{
    assert.deepEqual(Object.keys(q).sort(),['schemaVersion','requestId','configVersion','placement','placements','timezone','startDate','endDate','controlSids','treatmentSids','arms'].sort());
    assert.deepEqual(q.controlSids,['c1','c2']);assert.deepEqual(q.treatmentSids,['t1','t2']);assert.equal(q.configVersion,c);assert.equal(init.redirect,'error');
  }));
  release.resolve();await old;
  const saved=await h.json(detail);assert.equal(saved.dataThrough,'2020-11-21');assert.equal(saved.days.at(-1).status,'pending');
  assert.equal((await h.api(detail,{configVersion:b})).status,409);
  await h.save({...demand,sidStart:'2020-11-22',expStart:'2020-11-22',expEnd:'2020-11-25',experimentArms:arms('t4'),
    segmentHistory:[{...demand,number:1,start:demand.sidStart,closed:'2020-11-22'}]});
  const history=await h.json(detail);assert.equal(history.days.at(-1).date,'2020-11-21');assert.equal(history.days[0].status,'ready');
  const next=await h.json(detail.replace('segment=1','segment=2'));assert.notEqual(next.configVersion,c);assert.equal(next.days[0].date,'2020-11-23');assert.equal(next.lastSuccess,null);
});
test('pending fills without editing; malformed responses, upstream access failures and timeout retain last success',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);await h.tick(simulated('2020-11-21'));
  let data=await h.json(detail);const version=data.configVersion;
  assert.equal(data.days.at(-1).status,'pending');assert.equal(data.days.at(-1).control,undefined);
  await h.tick(simulated('2020-11-22',q=>assert.equal(q.startDate,'2020-11-22')),Date.now()+31*60000);
  data=await h.json(detail);assert.equal(data.days.at(-1).status,'ready');assert.equal(data.configVersion,version);
  const good=data.days;
  for(const [fetcher,code] of [[()=>Response.json({secret:'private response'}),'INVALID_RESPONSE'],[()=>new Response('private url',{status:403}),'ACCESS_DENIED'],[()=>{throw new DOMException('internal.example','TimeoutError');},'TIMEOUT']]){
    await h.db.batch([h.db.prepare('UPDATE experiment_runs SET cursor=NULL,due=0,failures=0')]);await h.tick(fetcher);
    data=await h.json(detail);assert.equal(data.error,code);assert.deepEqual(data.days,good);assert.equal(data.state,'failed');
    assert.doesNotMatch(JSON.stringify(data),/fixture-secret|internal\.example|private response|127\.0\.0\.1/);
  }
});
test('complete Shanghai days, bounded pages, no_data, numeric zero and invalid per-day payloads',async t=>{
  const h=fixture(t);await h.enable();await h.save({...demand,expEnd:'2020-12-31'});
  let calls=0;
  await h.tick(()=>{calls++;},Date.parse('2020-11-19T15:59:00Z'));assert.equal(calls,0);
  await h.tick(simulated('2020-12-31',q=>{assert.equal(q.startDate,'2020-11-20');assert.equal(q.endDate,'2020-12-20');}),Date.parse('2020-12-20T16:00:00Z'));
  const d=await h.json(detail);assert.equal(d.days.find(d=>d.date==='2020-12-01')?.status,'no_data');
  const q={schemaVersion:1,timezone:'Asia/Shanghai',requestId:'r',configVersion:'c',startDate:'2020-11-20',endDate:'2020-11-21',placement:'feed',controlSids:['a'],treatmentSids:['b']};
  const raw=mockExperimentResult(q);assert.equal(validateExperimentResponse({...raw,dataThrough:null},q).dataThrough,null);
  for(const change of [r=>r.days.pop(),r=>r.days.push(r.days[0]),r=>r.days[0].date='2020-11-22',r=>r.requestId='old',r=>r.days[0].control.spend=-1,r=>r.days[1].status='pending']){
    const bad=structuredClone(raw);change(bad);assert.throws(()=>validateExperimentResponse(bad,q));
  }
});
test('matching demand ids in two companies, assigned member scope and read-only privileges',async t=>{
  const h=fixture(t),other=crypto.randomUUID(),member={issuer:'sites',subject:'reader'};
  const registry=JSON.parse(h.env.FLOWDESK_EXPERIMENT_SOURCES);registry[other]=registry.default;
  h.env.FLOWDESK_EXPERIMENT_SOURCES=JSON.stringify(registry);
  await h.db.batch([h.db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(other,'其他公司','')]);
  await h.json('/api/team-access',{revision:0,operation:{type:'saveMember',id:'grant',roleId:'system:member',subject:'reader',displayName:'测试成员',expiresAt:null,demandIds:[],revenueScopes:[]}});
  await h.enable();await h.json(settings+'&company='+other,{source:'test'});
  await h.save({...demand,owner:'reader',owners:['reader']});
  await h.json('/api/workspace?company='+other,{revision:0,changes:[{c:'demands',k:'1',v:{...demand,experimentArms:arms('other')}}]});
  await h.tick(simulated('2020-11-22'));
  const a=await h.json(detail),b=await h.json(detail+'&company='+other);assert.notEqual(a.configVersion,b.configVersion);
  assert.notDeepEqual(a.days[0].treatment,b.days[0].treatment);
  const overview='/api/experiment-data?view=summaries&ids=1,2';
  const summary=(await h.json(overview)).runs[0];
  assert.deepEqual(summary.placements[0].latest,{date:a.days.at(-1).date,control:a.days.at(-1).control,treatment:a.days.at(-1).treatment});
  assert.notDeepEqual(summary.placements[0].latest,(await h.json(overview+'&company='+other)).runs[0].placements[0].latest);
  const assigned=await (await h.api(overview,null,member)).json();assert.deepEqual(assigned.runs,[summary]);
  assert.equal((await h.api(overview+'&company='+other,null,member)).status,403);
  assert.ok(summary.arms.every(a=>!Object.hasOwn(a,'sids')));
  let res=await h.api(detail,null,member);assert.equal(res.status,200);assert.equal((await res.json()).canRefresh,false);
  for(const [path,body] of [[settings,null],[detail,{configVersion:a.configVersion}],[detail+'&company='+other,null],[detail+'&company='+other,{configVersion:b.configVersion}]]){
    assert.equal((await h.api(path,body,member)).status,403);
  }
  await h.save({...demand,id:2,owner:'',owners:undefined});
  assert.deepEqual((await (await h.api(overview,null,member)).json()).runs.map(r=>r.demand),['1']);
  await h.save({...demand,placements:[]});assert.equal((await h.json(detail)).state,'unsupported');
  assert.equal((await h.api(detail,null,member)).status,403);
  await h.tick(()=>assert.fail('unsupported experiment queried'));
});
test('expired lease resumes once; a disabled or private in-flight query cannot publish results',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);
  // Simulate both sides of expiry independently of the time SQLite takes to reopen.
  const leaseUntil=Date.now()+100;
  await h.db.batch([h.db.prepare("UPDATE experiment_runs SET request='from-dead-process',lease=?").bind(leaseUntil)]);
  h.restart();
  let calls=0;
  const adapter=simulated('2020-11-22',()=>calls++);
  // Assert outside the adapter because the scheduler handles thrown errors as source failures.
  await h.tick(adapter,leaseUntil-1);
  assert.equal(calls,0,'unexpired lease ran');
  await Promise.all([h.tick(adapter,leaseUntil),h.tick(adapter,leaseUntil)]);
  assert.equal(calls,1,'only one worker may resume at expiry');
  await h.db.batch([h.db.prepare('UPDATE experiment_runs SET cursor=NULL,due=0')]);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const stale=h.tick(async(url,init)=>{started.resolve();await release.promise;return Response.json(mockExperimentResult(JSON.parse(init.body)));});
  await started.promise;await h.json(settings,{source:null});await h.save({...demand,visibility:'private'});
  release.resolve();await stale;assert.deepEqual(await h.json(detail),{enabled:false});
  await h.enable();await h.tick(adapter);
  assert.equal(calls,1,'private experiment queried');
  assert.equal((await h.api(detail)).status,404);
  assert.equal(h.db.prepare('SELECT count(*) n FROM experiment_days').all().results[0].n,0);
});

test('re-enabling a paused source resumes automatically and keeps the last successful result',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);
  await h.tick(simulated('2020-11-21'));
  const cached=await h.json(detail);
  const job=()=>h.db.prepare('SELECT * FROM experiment_runs').all().results[0];
  let calls=0;
  const fail=()=>{calls++;return new Response('',{status:503});};
  for(let i=0;i<3;i++)await h.tick(fail,job().due);
  assert.equal(job().failures,3);assert.equal((await h.json(detail)).paused,true);
  await h.enable();await h.tick(fail,job().due);assert.equal(calls,3);
  await h.json(settings,{source:null});await h.enable();h.restart();
  let seen;
  await h.tick(async(url,init)=>{
    seen=await h.json(detail);
    return Response.json(mockExperimentResult(JSON.parse(init.body),'2020-11-22'));
  });
  assert.equal(seen?.state,'loading');
  assert.equal(seen.error,null);assert.equal(seen.configVersion,cached.configVersion);
  assert.deepEqual(seen.days,cached.days);assert.equal(seen.lastSuccess,cached.lastSuccess);
  const recovered=await h.json(detail);assert.equal(recovered.state,'ready');assert.equal(recovered.days.at(-1).status,'ready');
});

test('overlapping workers count superseded HTTP requests until each actually finishes',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);await h.save({...demand,id:2});
  const both=Promise.withResolvers(),release=Promise.withResolvers();
  let active=0,peak=0,started=0;
  async function adapter(url,init){
    const q=JSON.parse(init.body);started++;peak=Math.max(peak,++active);
    if(started===2)both.resolve();
    try{if(q.treatmentSids.includes('t1'))await release.promise;return Response.json(mockExperimentResult(q));}
    finally{active--;}
  }
  const peer=h.openWorker();t.after(()=>peer.close());
  const peerTick=()=>tickExperimentSources(peer,h.env,adapter);
  const original=h.tick(adapter);
  try{
    await both.promise;
    await h.save({...demand,experimentArms:arms('replacement')});
    await peerTick();
    assert.equal(started,2);assert.equal(peak,2);
  }finally{release.resolve();await original;}
  assert.equal((await h.json(detail)).lastSuccess,null);
  await Promise.all([h.tick(adapter),peerTick()]);
  assert.equal(started,3);assert.equal((await h.json(detail)).state,'ready');
});

test('final page retires bounded windows immediately, including no_data; earlier pending dates stay scheduled',async t=>{
  const h=fixture(t);await h.enable();
  const job=id=>h.db.prepare('SELECT cursor,due FROM experiment_runs WHERE demand=?').bind(String(id)).all().results[0];
  const start='2020-09-30',end='2020-11-02',ready=simulated(end);
  await h.save({...demand,sidStart:start,expStart:start,expEnd:end});
  await h.tick(ready);assert.equal(job(1).cursor,'2020-11-01');
  await h.tick(ready,job(1).due);assert.equal(job(1).due,Number.MAX_SAFE_INTEGER);
  await h.save({...demand,id:2,sidStart:start,expStart:start,expEnd:end});
  await h.tick(simulated('2020-10-30'));await h.tick(ready,job(2).due);
  assert.equal(job(2).cursor,'2020-10-31');assert.ok(job(2).due<Number.MAX_SAFE_INTEGER);
  await h.tick(ready,job(2).due);assert.equal(job(2).due,Number.MAX_SAFE_INTEGER);
  await h.save({...demand,id:3,expEnd:''});
  await h.tick(simulated('2020-11-21'),Date.parse('2020-11-21T16:00:00Z'));
  assert.equal(job(3).cursor,'2020-11-22');assert.ok(job(3).due<Number.MAX_SAFE_INTEGER);
});

test('upgrade repairs an already stuck run, preserves its cache and honors inherited request leases',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);await h.tick(simulated('2020-11-21'));
  const before=await h.json(detail);
  const now=Date.now(),expires=now+30000;
  await h.save({...demand,id:2});await h.save({...demand,id:3});
  // Recreate the 0018 scheduler state immediately before upgrading the database.
  await h.db.batch([
    h.db.prepare('DROP TABLE experiment_request_leases'),
    h.db.prepare("DELETE FROM schema_migrations WHERE name='0019_experiment_request_leases.sql'"),
    h.db.prepare("UPDATE experiment_runs SET due=0,failures=3,error='SOURCE_UNAVAILABLE' WHERE demand='1'"),
    h.db.prepare("UPDATE experiment_runs SET request='old-'||demand,lease=? WHERE demand IN ('2','3')").bind(expires)
  ]);
  h.restart();
  const after=await h.json(detail);assert.equal(after.error,null);assert.equal(after.configVersion,before.configVersion);assert.deepEqual(after.days,before.days);
  await h.save({...demand,id:2,experimentArms:arms('changed')});
  let calls=0;
  const fetcher=simulated('2020-11-22',()=>calls++);
  await h.tick(fetcher,now);assert.equal(calls,0);
  await h.tick(fetcher,expires+1);assert.equal(calls,2);
  assert.equal((await h.json(detail)).days.at(-1).status,'ready');
});

const multiRow={...demand,experimentArms:[...arms('t1'),{role:'treatment',name:'方案二',sid:'t2,t3',strategy:'独立策略'},
  {role:'treatment',name:'方案三',sid:'t4',strategy:'独立策略'}]};
test('multi-arm reads keep names and cache on reorder, rotate on repartition and reject late results',async t=>{
  const h=fixture(t);await h.enable();await h.save(multiRow);
  let first;
  await h.tick(simulated('2020-11-22',q=>{first=q;}));
  const old=await h.json(detail);
  assert.equal(old.state,'ready');assert.equal(first.arms.length,4);
  assert.deepEqual(first.controlSids,['c1','c2']);assert.deepEqual(first.treatmentSids,['t1','t2','t3','t4']);
  assert.deepEqual(first.arms.flatMap(a=>Object.keys(a).sort()),Array(4).fill(['id','name','role','sids']).flat());
  assert.deepEqual(Object.keys(old.days[0].groups),first.arms.map(a=>a.id));assert.equal(old.days[0].groups[first.arms[0].id].deep,0);
  const renamed={...multiRow,experimentArms:multiRow.experimentArms.slice().reverse().map(a=>({...a,sid:a.sid.split(',').reverse().join(','),name:a.name+'新版'}))};
  await h.save(renamed);await h.tick(()=>assert.fail('labels caused a query'));
  const next=await h.json(detail);assert.equal(next.configVersion,old.configVersion);assert.deepEqual(next.days,old.days);
  assert.deepEqual(next.arms,old.arms.map(a=>({...a,name:a.name+'新版'})));
  await h.db.batch([h.db.prepare('UPDATE experiment_runs SET due=0,cursor=NULL')]);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const pending=h.tick(async(url,init)=>{
    const q=JSON.parse(init.body);started.resolve(q);await release.promise;return Response.json(mockExperimentResult(q));
  });
  const incoming=await started.promise;
  try{
    assert.deepEqual(incoming.arms,first.arms.map(a=>({...a,name:a.name+'新版'})));
    // Same union, different membership: merge two arms without losing any SID.
    const subset={...multiRow,experimentArms:[...arms('t1,t4'),multiRow.experimentArms[2]]};
    await h.save(subset);const removed=await h.json(detail);assert.notEqual(removed.configVersion,next.configVersion);
    await h.save(multiRow);const restored=await h.json(detail);
    assert.notEqual(restored.configVersion,old.configVersion);assert.notEqual(restored.configVersion,removed.configVersion);
  }finally{release.resolve();await pending;}
  assert.equal((await h.json(detail)).lastSuccess,null);
  await h.tick(async(url,init)=>{
    const {arms:ignored,...legacy}=JSON.parse(init.body);
    assert.deepEqual(legacy.treatmentSids,['t1','t2','t3','t4']);
    return Response.json(mockExperimentResult(legacy));
  });
  const combined=await h.json(detail);assert.ok(combined.days[0].control&&combined.days[0].treatment);
  assert.equal(combined.days[0].groups,undefined);assert.equal(combined.arms.length,4);
  assert.deepEqual((await h.json('/api/workspace')).records.demands[0].experimentArms,multiRow.experimentArms);
});

test('incomplete, ambiguous and unknown arms fail atomically and preserve the complete cached page',async t=>{
  const h=fixture(t);await h.enable();await h.save(multiRow);await h.tick(simulated('2020-11-22'));
  const cached=await h.json(detail);
  for(const corrupt of [
    d=>delete d.groups[Object.keys(d.groups)[1]],
    d=>{const k=Object.keys(d.groups)[0];d.groups.extra=d.groups[k];delete d.groups[k];},
    d=>delete d.groups,
    d=>{d.treatment=Object.values(d.groups)[0];d.control=d.treatment;},
    d=>{delete d.groups;d.treatment={spend:0};},
    d=>{Object.values(d.groups)[1].clicks=-1;},
    d=>{d.status='no_data';},d=>{d.status='pending';},
    d=>{d.status='no_data';d.control=null;delete d.groups;}
  ]){
    await h.db.batch([h.db.prepare('UPDATE experiment_runs SET due=0,cursor=NULL,failures=0')]);
    await h.tick(async(url,init)=>{
      const r=mockExperimentResult(JSON.parse(init.body));r.dataThrough=null;
      Object.values(r.days[0].groups)[0].spend=123456;corrupt(r.days[1]);return Response.json(r);
    });
    const failed=await h.json(detail);assert.equal(failed.error,'INVALID_RESPONSE');
    assert.deepEqual(failed.days,cached.days);assert.equal(failed.lastSuccess,cached.lastSuccess);
  }
});

test('upgrade seeds unsupported multi-arm records without editing them or invalidating two-arm cache',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);await h.tick(simulated('2020-11-22'));const before=await h.json(detail);
  const other='internal';
  await h.db.batch([h.db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(other,'第二家公司',''),
    h.db.prepare('INSERT INTO experiment_sources VALUES(?,?)').bind(other,'test')]);
  await h.save({...multiRow,id:2});
  await h.json('/api/workspace?company='+other,{revision:0,changes:[{c:'demands',k:'2',v:{...multiRow,id:2}}]});
  await h.db.batch([h.db.prepare("DELETE FROM experiment_runs WHERE demand='2'"),h.db.prepare('DELETE FROM experiment_seed'),
    h.db.prepare("DELETE FROM schema_migrations WHERE name='0020_experiment_multi_arm.sql'")]);
  h.restart();
  assert.deepEqual(h.db.prepare('SELECT company,demand FROM experiment_seed ORDER BY company').all().results.map(r=>[r.company,r.demand]),[['default','2'],[other,'2']]);
  const after=await h.json(detail);assert.equal(after.configVersion,before.configVersion);assert.deepEqual(after.days,before.days);
  await h.tick(simulated('2020-11-22'));assert.equal((await h.json(detail.replace('id=1','id=2'))).state,'ready');
});

test('multiple control arms have distinct IDs and role unions; aggregation cannot change between pages',async t=>{
  const h=fixture(t);await h.enable();
  const row={...multiRow,experimentArms:[...multiRow.experimentArms,{role:'control',name:'第二基线',strategy:'固定',sid:'c3'}]};
  await h.save(row);
  await h.tick(simulated('2020-11-21',q=>{
    assert.deepEqual(q.controlSids,['c1','c2','c3']);assert.equal(q.arms.filter(a=>a.role==='control').length,2);
    assert.equal(new Set(q.arms.map(a=>a.id)).size,5);
  }));
  const first=await h.json(detail);
  await h.tick(async(url,init)=>Response.json({...mockExperimentResult(JSON.parse(init.body)),aggregation:'source_group_sum'}),Date.now()+31*60000);
  const failed=await h.json(detail);assert.equal(failed.error,'INVALID_RESPONSE');assert.deepEqual(failed.days,first.days);
});

test('external report uses an independent navigation key and one snapshot for summary, plot and daily table',async()=>{
  const {runInNewContext}=await import('node:vm');
  const {readFileSync}=await import('node:fs');
  const elements=new Map();
  const context={HTMLElement:class{},customElements:{define:(key,ctor)=>elements.set(key,ctor)},esc:String,document:{activeElement:null}};
  context.document.addEventListener=()=>{};context.window={addEventListener(){}};
  for(const name of ['experiment-core','group-report','monitor-diagnostics','inspect','external-experiment','experiment-report']){
    runInNewContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),context);
  }
  const controls=context.externalReportControls(27,2,'company');
  assert.match(controls,/data-experiment-row="27"/);assert.doesNotMatch(controls,/\sdata-id=/);
  const Report=elements.get('external-experiment'),el=new Report();
  el.querySelector=()=>null;el.contains=()=>false;el.metric='ctr';el.pages=[];
  const values={spend:30,deep:1,clicks:7,impressions:100};
  el.data={state:'ready',days:[{date:'2026-12-01',status:'ready',control:values,treatment:values},{date:'2026-12-02',status:'pending'}]};
  el.draw();assert.match(el.innerHTML,/最近已产出日 · 2026-12-01/);assert.match(el.innerHTML,/待产出/);
  el.data.days[1]={date:'2026-12-02',status:'ready',control:{...values,clicks:23},treatment:{...values,clicks:0}};
  el.draw();
  assert.match(el.innerHTML,/最近已产出日 · 2026-12-02.*?<dd>23\.00<\/dd>.*?<dd>0\.00<\/dd>/);
  assert.match(el.innerHTML,/<title>2026-12-02 · 对照组 23\.00<\/title>/);
  assert.match(el.innerHTML,/<td>2026-12-02<\/td><td>23\.00<\/td><td>0\.00<\/td>/);
  assert.doesNotMatch(el.innerHTML,/待产出/);
  assert.match(el.innerHTML,/核心指标 · 本段全部完整日/);
  assert.match(el.innerHTML,/逐日趋势 · 本段全部完整日/);
  assert.match(el.innerHTML,/原值绝对差/);
  const arms=[{role:'control',id:'c',name:'基线'},{role:'control',id:'c2',name:'第二基线'},{role:'treatment',id:'t',name:'策略 B'}];
  const groups=(imp,clicks)=>({c:{...values,impressions:imp,clicks},c2:{...values,impressions:0,clicks:0},t:{...values,spend:0,deep:0}});
  el.data={arms,older:'cursor',days:[
    {date:'2026-12-01',status:'ready',groups:groups(10,5)},
    {date:'2026-12-02',status:'ready',groups:groups(90,0)},
    {date:'2026-12-03',status:'ready',control:values,treatment:values},
    {date:'2026-12-04',status:'no_data'}]};
  el.draw();
  assert.match(el.innerHTML,/核心指标 · 本页完整日/);
  assert.match(el.innerHTML,/策略 B 相对 基线/);
  assert.match(el.innerHTML,/实验组（合并） 相对 对照组（合并）/);
  assert.match(el.innerHTML,/<th scope="row">CTR<\/th><td>5\.00%<\/td>/);
  assert.match(el.innerHTML,/<th scope="row">CPA<\/th><td>30<\/td><td>—<\/td>/);
  assert.match(el.innerHTML,/<th scope="row">消耗<\/th><td>30<\/td><td>0<\/td><td class="exp-delta-down">-100%<\/td>/);
  el.reference='c2';el.draw();
  assert.match(el.innerHTML,/策略 B 相对 第二基线/);
  assert.match(el.innerHTML,/已产出但无数据/);

});

test('application-owned platform links resolve the selected segment before a source is enabled',async t=>{
  const h=fixture(t),path=detail+'&view=platform-link';
  const stage={...demand,number:1,start:demand.sidStart,closed:'2020-11-22',experimentId:'past'};
  const row={...demand,owner:'reader',owners:['reader'],experimentId:'本期/42 ?#',segmentHistory:[stage]};
  const reader={issuer:'sites',subject:'reader'};
  await h.json('/api/team-access',{revision:0,operation:{type:'saveMember',id:'grant',roleId:'system:member',subject:'reader',displayName:'测试成员',expiresAt:null,demandIds:[],revenueScopes:[]}});
  await h.save(row);
  const rule={template:'https://platform.example/experiments/{experimentId}?d={demandId}&segment={segment}',
    bySegment:{'1/1':'https://archive.example/details?task=first'}};
  assert.deepEqual(await h.json(path),{url:null});
  h.env.FLOWDESK_EXPERIMENT_PLATFORM_LINKS=JSON.stringify({default:rule});
  assert.deepEqual(await h.json(path),{url:rule.bySegment['1/1']});
  const current=path.replace('segment=1','segment=2');
  const target='https://platform.example/experiments/'+encodeURIComponent(row.experimentId)+'?d=1&segment=2';
  assert.deepEqual(await (await h.api(current,null,reader)).json(),{url:target});
  assert.deepEqual(await h.json(detail),{enabled:false});
  assert.equal((await h.api(current,null,{issuer:'sites',subject:'unknown'})).status,403);
  assert.equal((await h.api(current+'&company=other',null,reader)).status,403);
  assert.equal((await h.api(path.replace('segment=1','segment=3'))).status,404);
  await h.save({...row,visibility:'private'});
  assert.deepEqual(await h.json(current),{url:target});
  assert.equal((await h.api(current,null,reader)).ok,false);
});
test('incomplete or invalid platform mappings do not produce clickable targets',async t=>{
  const h=fixture(t),path=detail+'&view=platform-link';
  await h.save(demand);
  for(const rule of [{template:'https://example.test/{experimentId}'},{template:'https://example.test/home'},
    {template:'https://{demandId}.example.test/detail'},{template:'https://example.test/{unknown}'},
    {bySegment:{'1/1':'javascript:void(0)'}},{bySegment:{'1/1':'http://user:pass@example.test/details'}}]){
    h.env.FLOWDESK_EXPERIMENT_PLATFORM_LINKS=JSON.stringify({default:rule});
    assert.deepEqual(await h.json(path),{url:null});
  }
});

test('segment totals and availability stay independent of the visible page',async t=>{
  const h=fixture(t);
  await h.save({...demand,expEnd:'2021-03-31'});
  await h.enable();
  await h.tick(simulated('2021-03-31'));
  const first=await h.json(detail);
  assert.equal(first.days.length,90);
  assert.ok(first.older);
  const older=await h.json(detail+'&before='+first.older);
  assert.deepEqual(older.periodGroups,first.periodGroups);
  const ready=[...older.days,...first.days].filter(day=>day.status==='ready');
  assert.ok(ready.length>0);
  for(const role of ['control','treatment']){
    const group=first.periodGroups.find(g=>g.id===role&&!g.split);
    assert.equal(group.n,ready.length);
    assert.equal(group.first,ready[0].date);
    assert.equal(group.spend,ready.reduce((sum,day)=>sum+day[role].spend,0));
  }
  const path='/api/experiment-data?view=availability';
  const availability=await h.json(path);
  assert.deepEqual(availability.runs,[{demand:'1',segment:1,latest:ready.at(-1).date}]);
  assert.equal((await h.api(path,null,{issuer:'sites',subject:'unknown'})).status,403);
  await h.json(settings,{source:null});
  assert.deepEqual(await h.json(path),{enabled:false});
});

test('DID backfills the saved baseline with the current SIDs while ordinary results stay scoped and cached',async t=>{
  const h=fixture(t);
  const row={...demand,experimentId:'did-example',primaryMetric:'消耗',unit:'元',sidStart:'2020-11-01',launchDate:'2020-11-19'};
  await h.save(row);await h.enable();await h.tick(simulated(row.expEnd));
  const before=await h.json(detail);
  const window={experimentId:row.experimentId,metric:'消耗',unit:'元',start:'2020-11-10',intervention:'2020-11-19',end:'2020-11-21'};
  await h.save({...row,didWindows:[window]});
  const cached=await h.json(detail);
  assert.equal(cached.configVersion,before.configVersion);
  assert.deepEqual(cached.days,before.days);
  const requests=[];
  await h.tick(simulated(row.expEnd,q=>requests.push(q)));
  assert.equal(requests[0].startDate,window.start);
  const did=await h.json(detail+'&view=did');
  assert.equal(did.days[0].date,window.start);
  assert.equal(did.days.at(-1).date,window.end);
  assert.equal(did.days[0].status,'ready');
  const {runs}=await h.json('/api/experiment-data?view=summaries&compact=1&ids=1');
  const summary=runs[0].did;
  assert.equal(summary.start,window.start);
  assert.ok(summary.comparisons.length);
  const pair=summary.comparisons[0];
  const series=(d,side)=>d.groups?d.groups[pair[side]]:d[side];
  const means=(days,side)=>days.reduce((n,d)=>n+series(d,side).spend,0)/days.length;
  const pre=did.days.filter(d=>d.date<window.intervention),post=did.days.filter(d=>d.date>window.intervention);
  const expected=means(pre,'treatment')+means(post,'control')-means(pre,'control');
  assert.ok(Math.abs(pair.values.cost.reference-expected)<1e-8);
  assert.ok(Math.abs(pair.values.cost.effect-(means(post,'treatment')-expected))<1e-8);

  assert.deepEqual((await h.json(detail)).days,before.days);
  const reader={issuer:'sites',subject:'unassigned'};
  assert.equal((await h.api(detail+'&view=did',null,reader)).status,403);
  const long={...row,sidStart:'2020-01-01',didWindows:[{...window,start:'2019-12-01'}]};
  await h.save(long);
  for(let i=0;i<12;i++)await h.tick(simulated(row.expEnd),Date.now()+2000*i);
  let page=await h.json(detail+'&view=did'),pages=1,earliest=page.days[0].date;
  while(page.older){
    const cursor=page.older;
    page=await h.json(detail+'&view=did&before='+cursor);
    assert.ok(page.days.at(-1).date<cursor);earliest=page.days[0].date;pages++;
  }
  assert.ok(pages>1);assert.equal(earliest,'2020-01-02');
});

test('dates alone enable external DID for a segment without a reporting ID or metric',async t=>{
  const h=fixture(t);
  const window={experimentId:'',metric:'消耗',unit:'元',start:'2020-11-10',intervention:'2020-11-19',end:'2020-11-21'};
  await h.save({...demand,sidStart:'2020-11-01',didWindows:[window]});
  await h.enable();await h.tick(simulated(demand.expEnd));
  const result=await h.json(detail+'&view=did');
  assert.equal(result.days[0].date,window.start);
  assert.equal(result.days.at(-1).date,window.end);
});

test('multi-placement pages validate exact keys and the conservative watermark before any caching',()=>{
  const q={schemaVersion:1,requestId:'req',configVersion:'version',timezone:'Asia/Shanghai',placement:'feed',placements:['feed','search'],
    startDate:'2020-11-20',endDate:'2020-11-20',controlSids:['a'],treatmentSids:['b'],
    arms:[{id:'a',role:'control',sids:['a']},{id:'b',role:'treatment',sids:['b']}]};
  const valid=mockExperimentResult(q,q.endDate,'groups');
  assert.equal(validateExperimentResponse(valid,q).days[0].placements.feed.groups.a.deep,0);
  for(const mutate of [
    r=>delete r.days[0].placements.search,r=>r.days[0].placements.extra={status:'pending'},
    r=>{r.days[0].placements.other=r.days[0].placements.feed;delete r.days[0].placements.feed;},
    r=>delete r.days[0].placements,r=>r.days[0].treatment={},
    r=>delete r.days[0].placements.feed.groups.a,r=>r.days[0].placements.feed.groups.extra={},
    r=>r.days[0].placements.feed.status='no_data',r=>r.days[0].placements.feed.status='pending',
    r=>r.days[0].placements.search={status:'no_data'},
    r=>{r.days[0].status='pending';r.days[0].placements.search={status:'pending'};},
    r=>r.placementMeta.search.dataThrough=null,r=>r.placementMeta.search.error='private internal error'
  ]){
    const r=structuredClone(valid);mutate(r);assert.throws(()=>validateExperimentResponse(r,q),/INVALID_RESPONSE/);
  }
  const d=valid.days[0];d.placements.search={status:'no_data'};d.status='no_data';
  assert.equal(validateExperimentResponse(valid,q).days[0].placements.feed.status,'ready');
  valid.dataThrough=null;valid.placementMeta.search.dataThrough=null;d.placements.search.status='pending';d.status='pending';
  assert.equal(validateExperimentResponse(valid,q).days[0].placements.search.status,'pending');
  for(const invalid of [[],['feed','feed'],['search'],['','feed'],['feed',42]])assert.throws(()=>validateExperimentResponse(valid,{...q,placements:invalid}),/INVALID_RESPONSE/);
});

test('multi-placement jobs isolate pending, partial failures and stale replies while single-place caches stay compatible',async t=>{
  const h=fixture(t),row={...multiRow,placements:['search','feed']},end='2020-11-22',path=p=>detail+'&placement='+p;
  await h.enable();await h.save(row);
  const fetchPage=change=>async(url,init)=>{
    const q=JSON.parse(init.body);assert.deepEqual(q.placements,['feed','search']);assert.equal(q.placement,'feed');
    const result=mockExperimentResult(q,end,'groups');change?.(result);return Response.json(result);
  };
  await h.tick(fetchPage(r=>{
    r.placementMeta.search.dataThrough=r.dataThrough='2020-11-21';r.days.at(-1).placements.search={status:'pending'};r.days.at(-1).status='pending';
  }));
  const feed=await h.json(path('feed')),search=await h.json(path('search'));
  assert.equal(feed.state,'ready');assert.equal(feed.days.at(-1).status,'ready');assert.equal(feed.dataThrough,end);
  const overview=()=>h.json('/api/experiment-data?view=summaries&ids=1');
  const result=(await overview()).runs[0];
  assert.equal(result.segment,1);assert.equal(result.configVersion,feed.configVersion);
  assert.deepEqual(result.placements.map(p=>[p.placement,p.latest.date,p.status]),[['feed',end,'ready'],['search','2020-11-21','pending']]);
  assert.deepEqual(result.placements[0].latest.groups,feed.days.at(-1).groups);
  assert.deepEqual(feed.placements,['feed','search']);assert.equal(search.days.at(-1).status,'pending');assert.equal(search.dataThrough,'2020-11-21');
  assert.equal((await h.json('/api/experiment-data?view=availability')).runs[0].latest,end);
  await h.save({...row,placements:['feed','search']});assert.equal((await h.json(detail)).configVersion,feed.configVersion);
  await h.tick(fetchPage(),Date.now()+31*60000);assert.equal((await h.json(path('search'))).days.at(-1).status,'ready');
  assert.equal((await overview()).runs[0].placements[1].latest.date,end);
  const saved=(await h.json(path('search'))).days;
  async function requeue(){
    await h.db.batch([h.db.prepare('UPDATE experiment_runs SET last_attempt=0,due=0')]);
    await h.json(detail,{configVersion:feed.configVersion});
  }
  await requeue();await h.tick(fetchPage(r=>{
    r.placementMeta.search={error:'TIMEOUT',dataThrough:null};r.dataThrough=null;
    for(const day of r.days){day.status='pending';day.placements.search={status:'pending'};day.placements.feed.groups['arm-1'].spend=123;}
  }));
  const failed=await h.json(path('search')),good=await h.json(path('feed'));
  assert.equal(failed.state,'failed');assert.equal(failed.error,'TIMEOUT');assert.equal(failed.dataThrough,end);
  assert.deepEqual(failed.days.map(({refreshError,...d})=>d),saved);assert.ok(failed.lastSuccess);
  assert.equal(good.error,null);assert.equal(good.days[0].groups['arm-1'].spend,123);
  h.restart();await h.tick(fetchPage(),Date.now()+31*60000);assert.equal((await h.json(path('search'))).error,null);
  await requeue();await h.tick(fetchPage(r=>delete r.days.at(-1).placements.feed));
  assert.equal((await h.json(detail)).error,'INVALID_RESPONSE');assert.deepEqual((await h.json(path('search'))).days,saved);
  await requeue();
  const hold=Promise.withResolvers(),started=Promise.withResolvers();
  const old=h.tick(async(...args)=>{started.resolve();await hold.promise;return fetchPage()(...args);});
  await started.promise;await h.save({...row,placements:['search','feed','third']});
  const next=await h.json(detail);assert.notEqual(next.configVersion,feed.configVersion);
  hold.resolve();await old;assert.equal((await h.json(detail)).days[0].status,'pending');
  await h.save({...row,placements:['feed']});
  await h.tick(async(url,init)=>{const q=JSON.parse(init.body);delete q.placements;return Response.json(mockExperimentResult(q,end,'merged'));});
  assert.ok((await h.json(detail)).days[0].control);
});

test('multi-placement long reports and DID page only the chosen placement',async t=>{
  const h=fixture(t),row={...demand,sidStart:'2020-07-01',launchDate:'2020-07-10',expStart:'2020-07-10',placements:['one','two'],
    didWindows:[{experimentId:'',metric:'消耗',unit:'元',start:'2020-07-03',intervention:'2020-07-10',end:'2020-11-21'}]};
  await h.enable();await h.save(row);
  for(let i=0;i<6;i++)await h.tick(simulated('2020-11-22'),Date.now()+i*2000);
  const a=await h.json(detail+'&placement=one'),b=await h.json(detail+'&placement=two');
  assert.ok(a.periodGroups.length);assert.notDeepEqual(a.periodGroups,b.periodGroups);
  for(const page of [a,b]){
    const earlier=await h.json(detail+'&placement='+page.placement+'&before='+page.older);
    const all=[...earlier.days,...page.days].filter(d=>d.status==='ready');
    assert.ok(Math.abs(page.periodGroups.find(g=>g.id==='control').spend-all.reduce((sum,d)=>sum+d.control.spend,0))<1e-8);
  }
  const did=await h.json(detail+'&view=did&placement=two');assert.equal(did.days.length,90);assert.ok(did.older);
  assert.equal((await h.json(detail+'&view=did&placement=two&before='+did.older)).days[0].date,'2020-07-03');
});

test('upgrade discovers existing multi-placement segments without resaving or resetting a single-placement cache',async t=>{
  const h=fixture(t);
  await h.enable();await h.save(demand);await h.tick(simulated(demand.expEnd));
  const single=await h.json(detail);
  await h.save({...demand,id:2,placements:['feed','search']});
  // Reconstruct the deployed schema and scheduler state before migration 0022.
  await h.db.batch([
    h.db.prepare("DELETE FROM experiment_runs WHERE demand='2'"),
    h.db.prepare('DELETE FROM experiment_seed'),
    h.db.prepare('ALTER TABLE experiment_runs DROP COLUMN placement_meta'),
    h.db.prepare("DELETE FROM schema_migrations WHERE name='0022_experiment_placements.sql'")
  ]);
  h.restart();
  const calls=[];await h.tick(simulated(demand.expEnd,q=>calls.push(q.placements)));
  assert.deepEqual(calls,[['feed','search']]);
  const upgraded=await h.json(detail.replace('id=1','id=2')+'&placement=search');
  assert.equal(upgraded.days.at(-1).status,'ready');
  const existing=await h.json(detail);assert.equal(existing.configVersion,single.configVersion);
  assert.deepEqual(existing.days,single.days);
});

const runList='/api/experiment-data?view=runs';
test('run directory pages only the active company, filters sources and archived/private demands, and exposes safe metadata',async t=>{
  const h=fixture(t);
  assert.deepEqual((await h.json(runList)).runs,[]);
  assert.equal((await h.json(runList)).enabled,false);
  await h.enable();
  for(const id of [11,2,7,8])await h.save({...demand,id,archived:id===8});
  await h.save({...demand,id:12,visibility:'private'});
  const list=await h.json(runList+'&pageSize=2');
  assert.equal(list.total,3);assert.equal(list.pageSize,2);assert.deepEqual(list.runs.map(r=>r.demandId),[2,7]);
  assert.equal(list.runs[0].status,'queued');assert.equal(list.runs[0].lastAttemptAt,null);
  assert.equal(list.runs[0].sourceLabel,'模拟数仓');
  const page2=await h.json(runList+'&pageSize=2&page=2');assert.deepEqual(page2.runs.map(r=>r.demandId),[11]);
  const target=await h.json(runList+'&pageSize=1&demandId=11&segment=1');
  assert.deepEqual([target.total,target.runs[0].demandId],[1,11]);
  assert.equal((await h.json(runList+'&demandId=11&segment=2')).total,0);
  assert.equal((await h.json(runList+'&demandId=12')).total,0);
  assert.equal((await h.api(runList+'&segment=0')).status,400);
  const beyond=await h.json(runList+'&page=100');assert.equal(beyond.total,3);assert.deepEqual(beyond.runs,[]);
  assert.equal((await h.json(runList+'&pageSize=201&includeArchived=true')).pageSize,200);
  assert.equal((await h.json(runList+'&includeArchived=true')).runs.find(r=>r.demandId===8).archived,true);
  assert.equal((await h.json(runList+'&source=missing')).total,0);
  assert.equal((await h.json(runList+'&status=ended')).total,0);
  for(const q of ['page=0','pageSize=x','status=any','includeArchived=maybe'])assert.equal((await h.api(runList+'&'+q)).status,400);
  assert.doesNotMatch(JSON.stringify(list),/http:|fixture-secret|t1,t2|controlSids|treatmentSids|experimentArms/);
  assert.equal((await h.api(runList,{source:'test'})).status,405);
  const grant=(id,role)=>({type:'saveMember',id,roleId:role,subject:id,displayName:id,expiresAt:null,demandIds:[],revenueScopes:[]});
  await h.json('/api/team-access',{revision:0,operation:grant('reader','system:member')});
  await h.json('/api/team-access',{revision:1,operation:grant('admin','system:admin')});
  const who=subject=>({issuer:'sites',subject});
  assert.equal((await h.api(runList,null,who('reader'))).status,403);
  assert.equal((await h.api(runList,null,who('admin'))).status,200);
  await h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('other','其他','',1)")]);
  assert.equal((await h.api(runList+'&company=other',null,who('admin'))).status,403);
  assert.deepEqual((await h.json(runList+'&company=other')).runs,[]);
  await h.json(settings,{source:null});assert.equal((await h.json(runList)).total,0);
});

test('live runs show both leases, failures, pause and guarded reset, then completed or ready windows',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);await h.save({...demand,id:2,expEnd:''});
  const entered=Promise.withResolvers(),release=Promise.withResolvers();let n=0;
  const work=h.tick(async(url,init)=>{if(++n===2)entered.resolve();await release.promise;return Response.json(mockExperimentResult(JSON.parse(init.body)));});
  await entered.promise;
  try{
    const inFlight=await h.json(runList+'&status=running');assert.equal(inFlight.total,2);
    assert.ok(inFlight.runs.every(r=>r.inFlight&&!r.canRefresh));assert.equal((await h.api(detail,{configVersion:inFlight.runs[0].configVersion})).status,429);
  }finally{release.resolve();await work;}
  assert.equal((await h.json(runList+'&status=ended')).runs[0].nextAttemptAt,null);
  await h.db.batch([h.db.prepare("UPDATE experiment_runs SET cursor='9999-01-01',due=? WHERE demand='2'").bind(Date.now()+1800000)]);
  assert.equal((await h.json(runList+'&status=ready')).runs[0].demandId,2);
  async function expire(){await h.db.batch([h.db.prepare("UPDATE experiment_runs SET due=0,last_attempt=0,cursor=NULL WHERE demand='1'")]);}
  const fetchFail=()=>new Response('',{status:503});
  for(let i=1;i<=3;i++){
    await expire();await h.tick(fetchFail);
    const row=(await h.json(runList+'&status='+(i<3?'failed':'paused'))).runs[0];
    assert.equal(row.consecutiveFailures,i);assert.equal(row.errorCode,'SOURCE_UNAVAILABLE');assert.ok(row.lastSuccessAt);
    assert.equal(row.nextAttemptAt===null,i===3);
  }
  const paused=(await h.json(runList+'&status=paused')).runs[0];
  assert.equal((await h.json(runList+'&status=attention')).runs[0].configVersion,paused.configVersion);
  assert.equal((await h.api(detail,{configVersion:paused.configVersion})).status,429);
  await expire();await h.json(detail,{configVersion:paused.configVersion});
  const queued=(await h.json(runList+'&status=queued')).runs[0];assert.equal(queued.consecutiveFailures,0);
  await h.tick(()=>new Response('',{status:403}));
  assert.equal((await h.json(runList+'&status=paused')).runs[0].consecutiveFailures,1);
  await h.db.batch([h.db.prepare("UPDATE experiment_runs SET error='FUTURE_CODE' WHERE demand='1'")]);
  assert.equal((await h.json(runList+'&status=paused')).runs[0].errorCode,'FUTURE_CODE');
  await expire();await h.json(detail,{configVersion:paused.configVersion});await h.tick(simulated(demand.expEnd));
  assert.equal((await h.json(runList+'&status=ended')).runs[0].consecutiveFailures,0);
});

test('run directory retains per-placement watermarks and attributes a partial outage only to its failing placement',async t=>{
  const h=fixture(t);await h.enable();await h.save({...demand,placements:['feed','search']});
  await h.tick(simulated(demand.expEnd));
  await h.db.batch([h.db.prepare('UPDATE experiment_runs SET cursor=NULL,due=0')]);
  await h.tick(async(url,init)=>{
    const q=JSON.parse(init.body),r=mockExperimentResult(q,demand.expEnd);
    r.dataThrough=null;r.placementMeta.search={error:'TIMEOUT',dataThrough:null};
    for(const d of r.days){d.status='pending';d.placements.search={status:'pending'};}
    return Response.json(r);
  });
  const row=(await h.json(runList)).runs[0];assert.equal(row.status,'queued');assert.equal(row.errorCode,null);
  assert.deepEqual(row.placement,['feed','search']);assert.deepEqual(row.dataThrough,{feed:demand.expEnd,search:demand.expEnd});
  assert.deepEqual(row.placementErrors,{search:'TIMEOUT'});assert.equal(row.consecutiveFailures,0);
  assert.deepEqual((await h.json(runList+'&status=attention')).runs[0].placementErrors,{search:'TIMEOUT'});
});

test('SID date preferences persist in SQLite while adapter requests keep the original full-day boundary',async t=>{
  const h=fixture(t);await h.enable();
  let row={...demand,sidStart:'2020-12-02',expStart:'2020-12-04',expEnd:'2020-12-07',expStartMode:'manual'};
  for(const [start,mode,expected] of [['2020-12-04','manual','2020-12-04'],['2020-12-01','manual','2020-12-03'],['2020-12-03','follow','2020-12-03']]){
    row={...row,expStart:start,expStartMode:mode};await h.save(row);h.restart();
    const stored=(await h.json('/api/workspace')).records.demands[0];
    assert.deepEqual([stored.expStart,stored.expStartMode],[start,mode]);
    let request;
    await h.tick(simulated('2020-12-07',q=>{request=q;}));
    assert.equal(request.startDate,expected);assert.ok(!Object.hasOwn(request,'expStartMode'));
  }
  const version=(await h.json(detail)).configVersion;
  await h.save({...row,expStartMode:'manual'});
  assert.equal((await h.json(detail)).configVersion,version);
});

test('source health reports registration, activation, successful output and company permissions',async t=>{
  const h=fixture(t);
  const path='/api/experiment-data?view=health';
  const initial=await h.json(path);
  assert.equal(initial.uses[0].state,'已登记，尚未启用');
  assert.equal(JSON.stringify(initial).includes('fixture-secret'),false);
  await h.enable();await h.save(demand);
  assert.equal((await h.json(path)).uses[0].success,null);
  assert.deepEqual((await h.json(path)).uses[0].coverage,{expected:1,complete:0,late:1});
  assert.equal((await h.json(runList+'&coverage=late')).total,1);
  await h.tick(simulated('2020-11-22'));
  const api=await h.json(path);
  assert.ok(api.uses[0].success);
  assert.deepEqual(api.uses[0].coverage,{expected:1,complete:1,late:0});
  assert.equal((await h.json(runList+'&coverage=late')).total,0);
  const version=(await h.json(detail)).configVersion;
  const change=h.db.prepare("UPDATE experiment_days SET payload=json(?) WHERE version=? AND day=?");
  await h.db.batch([change.bind(JSON.stringify({date:'2020-11-21',status:'no_data'}),version,'2020-11-21')]);
  const changed=(await h.json(path)).uses[0].dayCoverage;
  assert.equal(changed.confirmed,changed.expected);
  const unpaired=(await h.json(runList+'&coverage=unpaired')).runs[0];
  assert.ok(unpaired.unpairedDays.some(d=>d.date==='2020-11-21'));
  assert.ok(changed.paired<changed.confirmed);
  assert.equal(api.uses[0].name,'模拟数仓');
  assert.equal(api.uses[0].through,'2020-11-22');
  assert.equal((await h.api(path,null,{issuer:'local',subject:'reader'})).status,403);
  assert.equal((await h.api(path+'&company=missing')).status,403);
});

test('archived and ended demands backfill only to the inclusive cutoff and leave the active archive list',async t=>{
  const h=fixture(t);await h.enable();
  await h.save({...demand,expEnd:''});
  await h.save({...demand,expEnd:'',archived:true,state:'已结束',demandEnd:'2020-11-22'});
  const path='/api/experiment-data?view=runs&archivedActive=1';
  assert.equal((await h.json(path)).total,1);
  const windows=[];
  await h.tick(simulated('2020-12-20',q=>windows.push([q.startDate,q.endDate])));
  assert.deepEqual(windows,[['2020-11-20','2020-11-22']]);
  assert.equal((await h.json(path)).total,0);
  const ended=(await h.json('/api/experiment-data?view=runs&includeArchived=true')).runs[0];
  assert.equal(ended.status,'ended');
  await h.save({...demand,expEnd:'',archived:true,state:'已结束',demandEnd:'2020-11-22',externalEnd:'2020-11-24'});
  await h.tick(simulated('2020-12-20',q=>assert.equal(q.endDate,'2020-11-24')));
  const detailAfter=await h.json(detail);
  assert.equal(ended.configVersion,detailAfter.configVersion);
  assert.equal(detailAfter.days.at(-1).date,'2020-11-24');
});

test('plan removal preserves the external version and a saved citation retains every SID after a group change',async t=>{
  const h=fixture(t),now=Date.parse('2020-11-26T02:00:00Z');
  const row={...demand,expStart:'2020-11-20'};
  await h.enable();await h.save(row);
  await h.tick(simulated('2020-11-25'),now);
  const before=await h.json(detail);
  assert.deepEqual(before.days.map(d=>d.date),['2020-11-20','2020-11-21','2020-11-22']);
  const elements=new Map();
  const ctx=vm.createContext({HTMLElement:class{},customElements:{define:(name,element)=>elements.set(name,element)},document:{addEventListener(){}}});
  for(const name of ['experiment-core','group-report','experiment-report'])vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
  const cite=elements.get('external-experiment').citationLines;
  const citation=cite({data:before,placement:'feed'},'ordinary');
  assert.ok(citation.some(s=>s.includes('对照（SID c1、c2）')&&s.includes('实验（SID t1、t2）')));
  const cleared={...row,ganttExperimentPlan:{segment:1,start:'',end:''}};
  await h.save(cleared);await h.tick(()=>assert.fail('changed query from a plan edit'),now+60000);
  const after=await h.json(detail);
  assert.equal(after.configVersion,before.configVersion);assert.deepEqual(after.days,before.days);
  await h.save({...cleared,expEnd:'2020-11-25',experimentArms:arms('new-sid')});
  await h.tick(simulated('2020-11-25'),now+120000);
  const updated=await h.json(detail);assert.notEqual(updated.configVersion,before.configVersion);assert.equal(updated.days.length,6);
  assert.ok(cite({data:updated,placement:'feed'},'ordinary').some(s=>s.includes('new-sid')));
  assert.ok(citation.every(s=>!s.includes('new-sid')));
});

test('experiment summaries follow the current segment and hide private results and disabled sources',async t=>{
  const h=fixture(t),path='/api/experiment-data?view=summaries&ids=1';
  await h.save(demand);assert.deepEqual(await h.json(path),{enabled:false,runs:[]});
  await h.enable();await h.tick(simulated('2020-11-22'));
  const first=(await h.json(path)).runs[0];assert.ok(first.placements[0].latest);
  const next={...demand,sidStart:'2020-11-22',expStart:'2020-11-23',expEnd:'2020-11-25',experimentArms:arms('new-sid'),
    segmentHistory:[{...demand,number:1,closed:'2020-11-22'}]};
  await h.save(next);const pending=(await h.json(path)).runs;
  assert.equal(pending.length,1);assert.equal(pending[0].segment,2);assert.notEqual(pending[0].configVersion,first.configVersion);
  assert.equal(pending[0].placements[0].latest,null);
  await h.tick(simulated('2020-11-25'));assert.equal((await h.json(path)).runs[0].placements[0].latest.date,'2020-11-25');
  await h.save({...next,visibility:'private'});assert.deepEqual((await h.json(path)).runs,[]);
  assert.equal((await h.api('/api/experiment-data?view=summaries&ids='+Array.from({length:51},(_,i)=>i+1).join(','))).status,400);
  assert.equal((await h.api('/api/experiment-data?view=summaries&ids=bad')).status,400);
});

test('compact DID compares matching days per placement and arm, and never averages unpaired rates',async t=>{
  const h=fixture(t),window={experimentId:'',metric:'消耗',unit:'元',start:'2020-11-16',intervention:'2020-11-19',end:'2020-11-22'};
  const row={...demand,sidStart:'2020-11-15',placements:['feed','search'],didWindows:[window],
    experimentArms:[...demand.experimentArms,{role:'treatment',name:'C',strategy:'另一策略',sid:'t3'}]};
  await h.save(row);await h.enable();
  await h.tick(async(url,init)=>{
    const q=JSON.parse(init.body),r=mockExperimentResult(q,q.endDate,'groups');
    r.days=r.days.map(({date})=>{
      const after=date>window.intervention;
      const blocks=Object.fromEntries(q.placements.map(place=>{
        const spend=(place==='feed'?100:200)+(after?20:0);
        const groups=Object.fromEntries(q.arms.map((arm,i)=>[arm.id,{spend:spend+(i===0?0:i===1?(after?18:10):(after?-8:0)),
          impressions:i===1&&!after?0:100,clicks:10,deep:2}]));
        return [place,{status:'ready',groups}];
      }));
      return {date,status:'ready',placements:blocks};
    });return Response.json(r);
  });
  const path='/api/experiment-data?view=summaries&compact=1&ids=1';
  const {comparisons}= (await h.json(path)).runs[0].did;
  assert.equal(comparisons.length,4);
  for(const r of comparisons){
    assert.ok(r.split);
    if(r.treatment==='arm-2'){
      assert.equal(r.values.cost.effect,8);assert.equal(r.values.cost.reference,r.placement==='feed'?130:230);
      assert.equal(r.values.ctr,undefined);
    }else assert.equal(r.values.cost.effect,-8);
  }
  assert.equal((await h.api(path,null,{issuer:'sites',subject:'unassigned'})).status,403);
});


test('confirmed first-segment baseline backfills only DID; first ordinary day counts in the DID summary',async t=>{
  const h=fixture(t),sid='2020-12-08',first='2020-12-09',end='2020-12-10';
  const w={experimentId:'',metric:'消耗',unit:'元',start:'2020-12-01',intervention:sid,end:'',endMode:'segment'};
  const row={...demand,sidStart:sid,expStart:first,expEnd:end,didWindows:[w]};
  await h.save(row);await h.enable();
  await h.save({...row,title:"首次取数排队时编辑"});
  const collect=async(q,init)=>{
    const query=JSON.parse(init.body),result=mockExperimentResult(query,end);
    for(const day of result.days){
      const cost=day.date===sid?10000:day.date===first?130:day.date===end?150:day.date==='2020-12-07'?800:100;
      const metrics=spend=>({spend,impressions:1000,clicks:20,deep:5});
      day.status='ready';day.control=metrics(100);day.treatment=metrics(cost);
      if(day.date===end)day.treatment.deep=0;
    }
    return Response.json(result);
  };
  await h.tick(collect);
  assert.equal((await h.json(detail+'&view=did')).days[0].date,first);
  assert.equal((await h.json(detail+'&view=overview')).overview.didEmpty.reason,'BASELINE_OUTSIDE_WINDOW');
  await h.save({...row,didWindows:[{...w,baselineScope:'same-sids'}]});await h.tick(collect);
  const did=await h.json(detail+'&view=did');
  assert.deepEqual([did.days[0].date,did.didWindow.end],[w.start,end]);
  assert.deepEqual((await h.json(detail)).days.map(d=>d.date),[first,end]);
  const summary=await h.json('/api/experiment-data?view=summaries&ids=1&compact=1');
  assert.equal(summary.runs[0].did.comparisons[0].values.cost.effect,-60);
  const o=(await h.json('/api/experiment-data?view=summaries&ids=1&overview=1')).runs[0].overview;
  const pair=o.didPairs[0];
  assert.deepEqual([pair.first,pair.last,pair.pre,pair.post],[w.start,end,7,2]);
  assert.deepEqual(pair.metricDays.cpa,{first:w.start,last:first,pre:7,post:1});
  assert.deepEqual(pair.values.cpa,{reference:40,effect:-14});
  assert.equal(pair.metricDays.ctr,undefined);
  assert.deepEqual(pair.values.cost,summary.runs[0].did.comparisons[0].values.cost);
  assert.deepEqual((await h.json(detail+'&view=overview')).overview,o);
  assert.deepEqual([o.pairs[0].first,o.pairs[0].n],[first,2]);
  await h.save({...row,didWindows:[{...w,baselineScope:'same-sids',baselineEnd:'2020-12-05'}]});
  const trimmed=await h.json('/api/experiment-data?view=summaries&ids=1&compact=1');
  assert.equal(trimmed.runs[0].did.comparisons[0].values.cost.effect,40);
  assert.equal((await h.json(detail+'&view=did')).didWindow.baselineEnd,'2020-12-05');
  assert.equal((await h.json(detail)).configVersion,did.configVersion);
});

test('segment overview and directory share full-window totals across all ready placements and isolate SID segments',async t=>{
  const h=fixture(t),row={...demand,placements:['feed','search']};
  await h.save(row);await h.enable();
  await h.tick(async(url,init)=>{
    const q=JSON.parse(init.body),r=mockExperimentResult(q,'2020-11-22');
    const metric=spend=>({spend,impressions:100,clicks:10,deep:1});
    r.days=r.days.map(({date},i)=>({date,status:i===1?'no_data':'ready',placements:Object.fromEntries(q.placements.map((p,j)=>
      [p,i===1&&j?{status:'no_data'}:{status:'ready',control:metric(10+i),treatment:metric(20+i)}]))}));
    return Response.json(r);
  });
  const summary='/api/experiment-data?view=summaries&overview=1&ids=1';
  const overview=(await h.json(detail+'&view=overview&placement=feed&before=2020-11-21')).overview;
  assert.deepEqual((await h.json(summary)).runs[0].overview,overview);
  const scoped=place=>detail+'&view=overview&places='+encodeURIComponent(JSON.stringify(place));
  const single=(await h.json(scoped(['feed']))).overview.pairs[0];
  assert.deepEqual([single.n,single.a.spend,single.b.spend],[3,33,63]);
  assert.equal((await h.api(scoped(['unknown']))).status,400);
  assert.equal((await h.api(scoped([]))).status,400);
  const p=overview.pairs[0];
  assert.deepEqual([p.first,p.last,p.n,p.a.spend,p.b.spend],['2020-11-20','2020-11-22',2,44,84]);
  await h.save({...row,segmentHistory:[{...row,number:1,closed:'2020-11-23'}],sidStart:'2020-11-23',expStart:'2020-11-24',expEnd:'2020-11-25',experimentArms:arms('new')});
  assert.deepEqual((await h.json(summary)).runs[0].overview.pairs,[]);
  assert.deepEqual((await h.json(detail+'&view=overview')).overview.pairs,overview.pairs);
});

test('overview spans more than one report page and uses the confirmed baseline while excluding the SID switch day',async t=>{
  const h=fixture(t),end='2025-05-20',switchDay='2025-02-01';
  const window={experimentId:'',metric:'消耗',unit:'元',start:'2025-01-20',intervention:'2025-02-05',end,baselineScope:'same-sids'};
  const row={...demand,placements:['feed','search'],sidStart:switchDay,expStart:'2025-02-07',expEnd:end,didWindows:[window]};
  await h.save(row);await h.enable();
  const fetcher=async(url,init)=>{
    const q=JSON.parse(init.body),r=mockExperimentResult(q,end,'groups');
    r.days=r.days.map(({date})=>({date,status:'ready',placements:Object.fromEntries(q.placements.map((p,i)=>{
      const pre=date<window.intervention,impressions=i?900:100,clicks=i?9:50;
      const cost=date<=switchDay?100000:pre?10:20;
      const v=spend=>({spend,impressions,clicks,deep:0});
      return [p,{status:'ready',groups:{'arm-1':v(cost),'arm-2':v(cost+(pre?1:8))}}];
    }))}));
    return Response.json(r);
  };
  for(let i=0;i<12;i++)await h.tick(fetcher,Date.now()+i*31*60000);
  const o=(await h.json(detail+'&view=overview&before=2025-02-20')).overview;
  const short=(await h.json(detail+'&view=overview&since=2025-05-14')).overview;
  assert.equal(short.pairs[0].n,7);assert.equal(short.pairs[0].first,'2025-05-14');
  const frozen=(await h.json(detail+'&view=overview&since=2025-05-14&through=2025-05-16')).overview;
  assert.deepEqual([frozen.pairs[0].n,frozen.pairs[0].last,frozen.pairs[0].a.spend],[3,'2025-05-16',120]);
  assert.deepEqual(frozen.didPairs,o.didPairs);
  assert.equal((await h.api(detail+'&view=overview&through=invalid')).status,400);
  assert.equal((await h.api(detail+'&view=overview&since=2025-05-14&through=2025-05-13')).status,400);
  assert.equal(short.pairs[0].a.spend,280);assert.deepEqual(short.didPairs,o.didPairs);
  assert.equal((await h.api(detail+'&view=overview&since=invalid')).status,400);
  assert.deepEqual((await h.json(detail+'&view=overview&since=2000-01-01')).overview,o);
  assert.equal(o.pairs[0].first,row.expStart);assert.equal(o.pairs[0].last,end);assert.ok(o.pairs[0].n>90);
  assert.equal(o.pairs[0].a.clicks/o.pairs[0].a.impressions,0.059);
  const did=o.didPairs[0];
  assert.equal(did.first,window.start);assert.equal(did.pre,15);assert.equal(did.last,end);
  assert.deepEqual(did.values.cost,{reference:42,effect:14});assert.equal(did.values.cpa,undefined);
  assert.deepEqual(did.metricDays.cpa,{pre:0,post:0,first:null,last:null});
  // The download spans two pages for each placement. Use the actual GET handler
  // with the normal application authorization; no additional source job is sent.
  const reads=[];
  const ctx=vm.createContext({demoMode:false,document:{addEventListener(){}},externalRequest:async(company,p,body)=>{
    assert.equal(company,'default');assert.equal(body,undefined);
    reads.push(p);
    return h.json('/api/experiment-data?'+new URLSearchParams(p));
  }});
  vm.runInContext(readFileSync(new URL('../dist/experiment-core.js',import.meta.url),'utf8'),ctx);
  vm.runInContext(readFileSync(new URL('../dist/segment-overview.js',import.meta.url),'utf8'),ctx);
  vm.runInContext(readFileSync(new URL('../dist/report-data.js',import.meta.url),'utf8'),ctx);
  const data=vm.runInContext('reportData',ctx);
  for(const isDid of [false,true]){
    const start=isDid?window.start:row.expStart,excluded='2025-05-14';
    const overview=await h.json(detail+'&view=overview&since='+start+'&through='+end+'&exclude='+excluded+'&reportMethod='+(isDid?'did':'ordinary'));
    const panels=await Promise.all(row.placements.map(async p=>({data:await h.json(detail+'&placement='+p+(isDid?'&view=did':''))})));
    assert.ok(overview.segmentSuccess>0);
    assert.ok(panels.every(p=>p.data.older&&p.data.segmentSuccess===overview.segmentSuccess));
    const phase=date=>date===excluded||date<start||date===switchDay||isDid&&date===window.intervention?'':!isDid?'实验期':date<window.intervention?'空转期':'生效后';
    const c={start,did:isDid,phase,check(){},row,company:'default',stage:{number:1},scope:{selected:row.placements},
      stack:{querySelectorAll:()=>panels,querySelector:()=>({result:overview})}};
    const blocks=await data.externalBlocks(c,overview);
    assert.equal(blocks.length,2);
    const pair=isDid?overview.overview.didPairs[0]:overview.overview.pairs[0];
    for(const b of blocks){
      assert.equal(b.days.length,isDid?pair.pre+pair.post:pair.n);
      assert.equal(b.days.some(d=>d.date===excluded),false);
    }
    if(!isDid)assert.equal(blocks.flatMap(b=>b.days).reduce((sum,d)=>sum+d.groups['arm-1'].spend,0),pair.a.spend);
  }
  assert.equal(reads.length,8);
  assert.equal(reads.filter(r=>r.before).length,4);
  assert.deepEqual((await h.json('/api/experiment-data?view=summaries&ids=1&overview=1')).runs[0].overview,o);
  assert.equal((await h.api(detail+'&view=overview',null,{issuer:'sites',subject:'unknown'})).status,403);
});


test('DID overview explains missing phases and incomplete placement coverage without dropping usable single-placement results',async t=>{
  const h=fixture(t),start='2020-12-01',cut='2020-12-08',first='2020-12-09',end='2020-12-10';
  const w={experimentId:'',metric:'消耗',unit:'元',start,intervention:cut,end,baselineScope:'same-sids'};
  await h.save({...demand,placements:['feed','search'],sidStart:cut,expStart:first,expEnd:end,didWindows:[w]});
  await h.enable();
  const get=async(places)=> (await h.json(detail+'&view=overview'+(places?'&places='+encodeURIComponent(JSON.stringify(places)):''))).overview;
  const metric=spend=>({spend,impressions:10,clicks:1,deep:0});
  for(const [missing,partial] of [['pre',true],['post',false],['both',false]]){
    await h.db.batch([h.db.prepare('UPDATE experiment_runs SET cursor=NULL,due=0')]);
    await h.tick(async(url,init)=>{
      const q=JSON.parse(init.body),r=mockExperimentResult(q,end);
      r.days=r.days.map(({date})=>{
        const phase=date<cut?'pre':'post',absent=missing==='both'||missing===phase;
        const placements=Object.fromEntries(q.placements.map(place=>[place,absent&&(!partial||place==='search')?
          {status:'no_data'}:{status:'ready',control:metric(10),treatment:metric(phase==='pre'?20:30)}]));
        return {date,status:Object.values(placements).some(b=>b.status==='no_data')?'no_data':'ready',placements};
      });
      return Response.json(r);
    });
    const o=await get(),summary=(await h.json('/api/experiment-data?view=summaries&ids=1&overview=1')).runs[0].overview;
    assert.deepEqual(o.didPairs,[]);
    assert.deepEqual(o.didEmpty,{reason:{pre:'NO_BASELINE',post:'NO_POST',both:'NO_PAIRED_DAYS'}[missing],partialPlacements:partial});
    assert.deepEqual(summary,o);
    if(partial)assert.deepEqual((await get(['feed'])).didPairs[0].values.cost,{reference:20,effect:10});
  }
});

test('assistant evidence is read-only, bounded to current ordinary days, super-admin only and does not alter the source version',async t=>{
  const h=fixture(t),path='/api/experiment-data?view=summaries&evidence=1&ids=1';
  await h.save({...demand,analysisMetric:'cpa'});
  assert.deepEqual(await h.json(path),{enabled:false,runs:[]});
  await h.enable();await h.tick(simulated('2020-11-22'));
  const data=(await h.json(path)).runs[0];
  assert.deepEqual(data.placements,['feed']);
  assert.deepEqual(data.arms.map(a=>a.sids),[['c1','c2'],['t1','t2']]);
  assert.deepEqual(data.days.map(d=>d.date),['2020-11-20','2020-11-21','2020-11-22']);
  assert.equal(data.days[0].control.deep,0);
  assert.doesNotMatch(JSON.stringify(data),/fixture-secret|http:|测试策略|实验需求/);
  assert.equal((await h.api(path+',2,3,4,5,6,7,8,9,10,11')).status,400);
  await h.save({...demand,analysisMetric:'ctr'});
  await h.tick(()=>assert.fail('metric edit requested another adapter query'));
  assert.deepEqual((await h.json(path)).runs[0],data);
  await h.json('/api/team-access',{revision:0,operation:{type:'saveMember',id:'grant',roleId:'system:admin',subject:'admin',displayName:'管理员',expiresAt:null,demandIds:[],revenueScopes:[]}});
  assert.equal((await h.api(path,null,{issuer:'sites',subject:'admin'})).status,403);
  await h.save({...demand,visibility:'private'});
  assert.deepEqual((await h.json(path)).runs,[]);
});

test('inherited ordinary window re-queries new SIDs, skips switch day and keeps prior data and DID separate',async t=>{
  const h=fixture(t),first='2020-12-09',cut='2020-12-14',end='2020-12-17',current='/api/experiment-data?id=1&segment=2';
  const before={...demand,sidStart:'2020-12-08',expStart:first,expEnd:end};
  await h.save(before);await h.enable();await h.tick(simulated(end));
  const old=await h.json(detail);
  const history={number:1,start:before.sidStart,closed:cut,expStart:first,expEnd:end,switchReason:'仅增加对照组',
    experimentArms:before.experimentArms,placements:before.placements};
  const row={...before,sidStart:cut,segmentHistory:[history],expStartMode:'inherit',carryThrough:'2020-12-13',priorSwitchDays:[],
    experimentArms:arms('t1,t2').map(a=>a.role==='control'?{...a,sid:'c1,c2,c3'}:a),
    didWindows:[{start:first,intervention:'2020-12-16',end,experimentId:'',metric:'消耗',unit:'元'}]};
  for(const invalid of [{expStart:'2020-12-08'},{segmentHistory:[]},{segmentHistory:[{...history,switchReason:''}]},{priorSwitchDays:['2020-12-10']}]){
    const response=await h.api('/api/workspace',{revision:1,changes:[{c:'demands',k:'1',v:{...row,...invalid}}]});
    assert.equal(response.status,400);
  }
  await h.save(row);h.restart();
  const requests=[],fetcher=simulated(end,q=>{if(q.controlSids.includes('c3'))requests.push(q);});
  await h.tick(fetcher);
  assert.ok(requests.length);assert.deepEqual([requests[0].startDate,requests[0].endDate],[first,'2020-12-13']);
  assert.equal(requests[0].schemaVersion,1);assert.ok(!Object.hasOwn(requests[0],'expStartMode'));
  assert.notEqual(old.configVersion,requests[0].configVersion);
  assert.deepEqual((await h.json(detail)).days,old.days.slice(0,5));
  await h.tick(fetcher,Date.now()+2000);
  assert.deepEqual([requests[1].startDate,requests[1].endDate],['2020-12-15',end]);
  const days=(await h.json(current)).days;
  assert.equal(days.length,8);assert.ok(days.every(d=>d.date!==cut&&d.status==='ready'));
  const overview=(await h.json(current+'&view=overview')).overview;
  assert.equal(overview.pairs[0].n,8);
  assert.equal(overview.didPairs[0].pre,1);
  assert.deepEqual((await h.json(current+'&view=did')).days.map(d=>d.date),['2020-12-15','2020-12-16',end]);
  assert.deepEqual((await h.json('/api/experiment-data?view=summaries&ids=1&overview=1')).runs[0].overview,overview);
  assert.equal((await h.json('/api/experiment-data?view=runs&segment=2&coverage=late')).total,0);
  await h.save({...row,title:'再次编辑，不改切换日'});await h.tick(()=>assert.fail('unexpected re-query'));
  assert.equal((await h.json(current)).configVersion,requests[0].configVersion);
  await h.save({...row,expEnd:cut,didWindows:[]});
  await h.tick(fetcher);
  const latest=(await h.json('/api/experiment-data?view=summaries&ids=1&overview=1')).runs[0];
  assert.equal(latest.placements[0].status,'ready');
  assert.equal(latest.overview.pairs[0].n,5);
  assert.equal((await h.json('/api/experiment-data?view=runs&segment=2')).runs[0].status,'ended');
});

test('report date exclusions recalculate ordinary and DID pairs without changing stored days or triggering queries',async t=>{
  const h=fixture(t),sid='2020-12-08',first='2020-12-09',end='2020-12-11';
  const w={experimentId:'',metric:'消耗',unit:'元',start:'2020-12-01',intervention:sid,end,baselineScope:'same-sids'};
  await h.save({...demand,sidStart:sid,expStart:first,expEnd:end,didWindows:[w]});await h.enable();
  await h.tick(async(q,init)=>{
    const result=mockExperimentResult(JSON.parse(init.body),end);
    const metrics=spend=>({spend,impressions:1000,clicks:20,deep:5});
    for(const day of result.days){
      day.status='ready';day.control=metrics(100);
      day.treatment=metrics(['2020-12-04','2020-12-10'].includes(day.date)?9999:day.date<sid?100:130);
    }
    return Response.json(result);
  });
  const url=detail+'&view=overview',all=await h.json(url);
  const narrow=url+'&since=2020-12-03&through=2020-12-11&reportMethod=did&exclude=';
  const result=(await h.json(narrow+'2020-12-04,2020-12-10')).overview;
  const pair=result.didPairs[0];
  assert.deepEqual([pair.first,pair.last,pair.pre,pair.post,pair.values.cost.effect],['2020-12-03',end,4,2,30]);
  const ab=(await h.json(url+'&since='+first+'&through='+end+'&reportMethod=ordinary&exclude=2020-12-10')).overview.pairs[0];
  assert.deepEqual([ab.n,ab.b.spend],[2,260]);
  for(const invalid of ['bad','2020-12-01','2020-12-04,2020-12-04','2020-12-12'])
    assert.equal((await h.api(narrow+invalid)).status,400);
  assert.deepEqual(await h.json(url),all);
  assert.equal(all.overview.pairs[0].b.spend,10259);
});

test('overview returns the segment plan in stable arm order without sending it to the adapter',async t=>{
  const h=fixture(t);await h.enable();
  const configured=arms('t1').map((a,i)=>({...a,share:i?20:40})).reverse();
  await h.save({...demand,experimentArms:configured});
  await h.tick(async(_,init)=>{
    const q=JSON.parse(init.body);
    assert.ok(q.arms.every(a=>a.share===undefined));
    return Response.json(mockExperimentResult(q));
  });
  const result=await h.json(detail+'&view=overview&since=2020-11-20&through=2020-11-22&exclude=2020-11-21');
  assert.equal(result.eligible,2);
  assert.deepEqual(result.plan,{'arm-1':40,'arm-2':20});
  assert.ok(result.arms.every(a=>!a.sids));
  await h.save({...demand,experimentArms:configured.map(a=>({...a,share:30}))});
  const next=await h.json(detail+'&view=overview');
  assert.equal(next.configVersion,result.configVersion);assert.equal(next.eligible,3);
  assert.deepEqual(next.plan,{'arm-1':30,'arm-2':30});
});
