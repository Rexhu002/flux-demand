import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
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
    assert.deepEqual(Object.keys(q).sort(),['schemaVersion','requestId','configVersion','placement','timezone','startDate','endDate','controlSids','treatmentSids'].sort());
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
  let res=await h.api(detail,null,member);assert.equal(res.status,200);assert.equal((await res.json()).canRefresh,false);
  for(const [path,body] of [[settings,null],[detail,{configVersion:a.configVersion}],[detail+'&company='+other,null],[detail+'&company='+other,{configVersion:b.configVersion}]]){
    assert.equal((await h.api(path,body,member)).status,403);
  }
  await h.save({...demand,placements:['feed','search']});assert.equal((await h.json(detail)).state,'unsupported');
  assert.equal((await h.api(detail,null,member)).status,403);
  await h.tick(()=>assert.fail('unsupported experiment queried'));
});
test('expired lease resumes once; a disabled or private in-flight query cannot publish results',async t=>{
  const h=fixture(t);await h.enable();await h.save(demand);
  await h.db.batch([h.db.prepare("UPDATE experiment_runs SET request='from-dead-process',lease=?").bind(Date.now()+100)]);
  h.restart();await h.tick(()=>assert.fail('unexpired lease ran'));
  let calls=0;
  await Promise.all([1,2].map(()=>h.tick(simulated('2020-11-22',()=>calls++),Date.now()+200)));assert.equal(calls,1);
  await h.db.batch([h.db.prepare('UPDATE experiment_runs SET cursor=NULL,due=0')]);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const stale=h.tick(async(url,init)=>{started.resolve();await release.promise;return Response.json(mockExperimentResult(JSON.parse(init.body)));});
  await started.promise;await h.json(settings,{source:null});await h.save({...demand,visibility:'private'});
  release.resolve();await stale;assert.deepEqual(await h.json(detail),{enabled:false});
  await h.enable();await h.tick(()=>assert.fail('private experiment queried'));assert.equal((await h.api(detail)).status,404);
  assert.equal(h.db.prepare('SELECT count(*) n FROM experiment_days').all().results[0].n,0);
});
