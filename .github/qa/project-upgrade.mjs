// Node 24, run from a full checkout. No external access, deployed secrets,
// live database or inherited service settings. All restores use new paths.
// Default: the last pre-review baseline. Pass 799efa1 to start with the V2
// draft with background reminders or 8a3e866 for the V2.1 project inbox.
// 3170c66 is the last V2.2 build before priority review hints.
// a22a91c predates read-only service review materials. a5c0b20 supports single-project materials.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {cpSync,existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {experiment} from '../../tests/review-fixture.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const sha=ref=>execFileSync('git',['rev-parse','--verify',ref+'^{commit}'],{cwd:root,encoding:'utf8'}).trim();
const prior=process.argv[2]||'f6a57ac';
assert.ok(['f6a57ac','799efa1','8a3e866','3170c66','a22a91c','a5c0b20'].includes(prior),'usage: node .github/qa/project-upgrade.mjs [f6a57ac|799efa1|8a3e866|3170c66|a22a91c|a5c0b20]');
const hadReviews=prior!=='f6a57ac',baseline=sha(prior),candidate=sha('HEAD');
const scratch=mkdtempSync(join(tmpdir(),'flowdesk-upgrade-'));
const load=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const policy=join(scratch,'policy.json');
const app={id:'revision-reader',company:'default',token:randomUUID(),label:'模拟接入',demandIds:['1'],actions:['project.context.read']};
// Older versions ignore optionalActions. Keep the *same* registry during
// upgrade and rollback, including a previously authorized basic reader.
const alerts={...app,id:'signals',token:randomUUID(),optionalActions:['project.attention.read']};
const hadMaterials=prior==='a5c0b20',v23=prior==='a22a91c'||hadMaterials;
const materials={...app,id:'materials',token:randomUUID(),reviewMaterials:true,
  actions:['project.context.read','project.memory.read','project.review.read']};
const originalGrant=hadMaterials?[...materials.actions,'project.review.materials']:materials.actions;
const registry=v23?[app,alerts,materials]:[app,alerts];
const oldSignals=v23?[...app.actions,...alerts.optionalActions]:app.actions;
const config=enabled=>({FLOWDESK_REVIEW_INTERVAL_MS:enabled?'1000':'0',FLOWDESK_AGENT_CONNECTORS:JSON.stringify(registry),
  FLOWDESK_HISTORY_POLICY:JSON.stringify({default:{links:enabled,documents:enabled,materials:enabled,corrections:enabled}})});
const datafile=folder=>join(folder,'flowdesk.sqlite');
const workspace='/api/workspace',memory='/api/project-memory?id=1',reviews='/api/project-memory?view=reviews';
const editions=memory+'&view=editions&doc=plan';
const doc={id:'plan',kind:'方案',version:1,title:'项目方案',body:'升级前保存的方案',updated:'2026-01-01T00:00:00Z'};
const row={...experiment(),projectDocs:[doc]};
const save=async(api,revision,v)=>api(workspace,{revision,changes:[{c:'demands',k:String(v.id),v}]});

async function release(version){
  const src=join(scratch,version),local=join(src,'package');
  mkdirSync(src);
  const input=execFileSync('git',['archive','--format=tar',version],{cwd:root,maxBuffer:64<<20});
  execFileSync('tar',['-xf','-','-C',src],{input});
  execFileSync(process.execPath,['scripts/build-worker.mjs'],{cwd:src});
  const {default:worker}=await load(src,'dist/server/index.js');
  const response=await worker.fetch(new Request('https://fixture.example/download/flowdesk.tar.gz'),{});
  const archive=join(src,'outputs/flowdesk.tar.gz');
  assert.equal(response.status,200);
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(readFileSync(archive)));
  mkdirSync(local);execFileSync('tar',['-xzf',archive,'-C',local]);
  assert.equal(readFileSync(join(local,'BASELINE'),'utf8').trim(),version);
  const migrations=readdirSync(join(local,'drizzle')).filter(name=>name.endsWith('.sql')).sort();
  assert.deepEqual(migrations,readdirSync(join(src,'drizzle')).filter(name=>name.endsWith('.sql')).sort());
  return {src,local,migrations};
}

function inspect(folder,build){
  const db=new DatabaseSync(datafile(folder),{readOnly:true});
  try{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.deepEqual(db.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(r=>r.name),build.migrations);
    const events=build.migrations.some(m=>m.startsWith('0033_'))?db.prepare('SELECT * FROM project_review_events ORDER BY seq').all():[];
    return {events,workspace:db.prepare('SELECT * FROM workspace_records ORDER BY collection,record_id').all(),
      memory:db.prepare('SELECT * FROM project_memory ORDER BY seq').all()};
  }finally{db.close();}
}
function clone(source,target){
  assert.ok(!existsSync(target));cpSync(source,target,{recursive:true,errorOnExist:true,force:false});
}
const json=send=>async(path,body,status=200)=>{
  const response=await send(path,body&&{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(response.status,status,path);
  return response.json();
};
async function selfHosted(build,folder,enabled,visit){
  const password=randomUUID(),logs=[];
  const proc=spawn(process.execPath,['server/local.mjs'],{cwd:build.local,env:{...config(enabled),HOST:'127.0.0.1',PORT:'0',
    FLOWDESK_POLICY_FILE:policy,FLOWDESK_OWNER_PASSWORD:password,DATA_DIR:folder}});
  proc.stderr.on('data',s=>logs.push(String(s)));
  try{
    const signal=AbortSignal.timeout(15000);
    let match;
    while(!match)match=String((await once(proc.stdout,'data',{signal}))[0]).match(/127\.0\.0\.1:\d+/);
    const url='http://'+match[0],auth='Basic '+Buffer.from('owner:'+password).toString('base64');
    const api=json((path,init)=>fetch(url+path,{...init,headers:{...init?.headers,authorization:auth},redirect:'error'}));
    assert.equal((await fetch(url+workspace)).status,401);
    await visit(api,()=>wait(1150),url);
    assert.ok(!logs.some(line=>/failed|deferred/i.test(line)),'unexpected maintenance failure');
  }finally{
    if(proc.exitCode===null&&proc.signalCode===null){
      const done=once(proc,'close',{signal:AbortSignal.timeout(6000)});proc.kill();
      try{assert.equal((await done)[0],0);}catch(error){proc.kill('SIGKILL');throw error;}
    }
  }
}
// Execute the release Worker, including its own routing and scheduled
// handler. The D1-shaped prepare/batch binding here is a SQLite test double.
async function bundled(build,folder,enabled,visit){
  const {openDatabase}=await load(build.local,'server/sqlite.mjs');
  const workerURL=pathToFileURL(join(build.src,'dist/server/index.js'));
  workerURL.search=randomUUID(); // reset module globals across rollback
  const {default:worker}=await import(workerURL);
  const db=openDatabase(datafile(folder)),subject='fixture-owner';
  const env={...config(enabled),DB:{prepare:db.prepare,batch:db.batch},FLOWDESK_OWNER_SUBJECT:subject};
  const call=(path,init)=>worker.fetch(new Request('https://fixture.example'+path,{...init,
    headers:{...init?.headers,'oai-authenticated-user-id':subject}}),env,{});
  try{
    assert.equal((await call('/api/agent/v1/projects',{headers:{authorization:'Bearer '+app.token}})).status,401);
    await visit(json(call),()=>worker.scheduled({},env));
  }finally{db.close();}
}

async function rehearse(old,current,run){
  const {projectClient}=await load(old.local,'adapters/project/client.mjs');
  const {projectClient:reader}=await load(current.local,'adapters/project/client.mjs');
  const signals=url=>reader({url,company:'default',token:alerts.token});
  const kit=url=>reader({url,company:'default',token:materials.token});
  const lane=name=>join(scratch,run.name+'-'+name),data=lane('active');
  const contract=async(api,url)=>{
    const state=await api(workspace);
    const stored=state.records.demands.find(v=>v.id===1);
    assert.deepEqual(stored.sidDaily,row.sidDaily);assert.deepEqual(stored.experimentArms,row.experimentArms);
    if(url){
      assert.deepEqual(state.access.placementPresets,['模拟版位']);
      const context=await projectClient({url,company:'default',token:app.token}).context('1');
      assert.equal(context.schemaVersion,1);assert.equal(context.project.demandId,'1');
    }
    return stored.projectDocs[0];
  };
  let action,handled;
  async function checkReview(api,pass){
    await pass();
    const {items}=await api(reviews);
    assert.equal(items.length,1);
    const [event]=items;
    assert.equal(event.note.id,action.id);assert.equal(event.evidence.coverage.pairedDays,3);
    // Old reminders have no frozen figures and cannot be backfilled
    // from a later observation. Only an event created by this build does.
    assert.equal(!!event.hasDraft,!hadReviews||prior==='3170c66'||v23);
    if(!handled){
      assert.equal(event.disposition,'open');
      handled=await api(reviews,{op:'ignore',eventId:event.eventId,version:event.version});
    }else{
      assert.equal(event.eventId,handled.eventId);assert.equal(event.version,handled.version);
      assert.equal(event.disposition,'ignored');
    }
    await pass();assert.equal((await api(reviews+'&summary=1')).pending,0);
  }
  await run(old,data,hadReviews,async(api,pass,url)=>{
    await save(api,0,row);
    if(url){
      for(const entry of registry)await api('/api/agent/v1/connectors',{connector:entry.id,generation:'',enabled:true});
      assert.deepEqual((await signals(url).capabilities()).actions,oldSignals);
      if(v23)assert.deepEqual((await kit(url).capabilities()).actions,originalGrant);
      if(hadMaterials)await assert.rejects(kit(url).reviewBrief(),{status:422});
    }
    assert.deepEqual(await contract(api,url),doc);
    const parts=[{kind:'decision',text:'先不放量'},{kind:'action',text:'等干预后满三个完整日再提醒我复核'}];
    const {version}=await api(memory);
    const result=await api(memory,{op:'capture',parts,via:'chat',eventId:randomUUID(),demandVersion:version});
    action=result.items.find(n=>n.kind==='action');assert.ok(action.watchKey);
    if(hadReviews)await checkReview(api,pass);
  });
  const before=inspect(data,old);
  assert.equal(before.events.length,hadReviews?1:0);
  clone(data,lane('backup'));
  const disabled=async(api,pass,url)=>{
    await contract(api,url);await pass();
    assert.equal((await api(reviews)).enabled,false);
    assert.equal((await api(editions)).enabled,false);
    for(const view of ['lineage','citations','materials'])assert.equal((await api(memory+'&view='+view)).enabled,false);
    await api(editions,{revision:1,demandVersion:(await api(memory)).version},403);
    await api(reviews,{op:'restore',eventId:randomUUID(),version:1},403);
  };
  await run(current,data,false,disabled);
  assert.deepEqual(inspect(data,current),before);
  let follow,citation;
  const child='/api/project-memory?id=2',refs=child+'&view=citations';
  await run(current,data,true,async(api,pass,url)=>{
    assert.deepEqual(await contract(api,url),doc);
    if(url){
      const reader=signals(url);
      if(!hadMaterials){
        const pending=v23?materials:alerts;
        await assert.rejects(v23?kit(url).reviewMaterials('1'):reader.digest(),{status:401});
        const entry=(await api('/api/agent/v1/connectors')).connectors.find(a=>a.id===pending.id);
        assert.equal(entry.enabled,false);
        await api('/api/agent/v1/connectors',{connector:pending.id,generation:entry.generation,enabled:true});
      }
      if(v23){
        const brief=await kit(url).reviewBriefAll();
        assert.equal(brief.counts.ready,1);
        const packet=await kit(url).reviewMaterials('1',brief.items[0].revision);
        assert.equal(packet.state,'ready');
        assert.equal(packet.draft.basis[0].note.id,action.id);
        assert.equal(packet.draft.facts.pairedDays,3);
      }
      assert.equal((await reader.digest()).counts.noSource,1);
      await assert.rejects(reader.questions('1'),{status:403});
    }
    await checkReview(api,pass);
    const demandVersion=(await api(memory)).version;
    await api(editions,{revision:1,demandVersion});
    follow=(await api(memory,{op:'add',kind:'decision',eventId:randomUUID(),demandVersion,text:'升级后补充决定'})).item;
    let docs=[doc];
    for(const version of [2,3]){
      docs=globalThis.ProjectDocs.put(docs,{...docs[0],body:'新方案 '+version},new Date().toISOString());
      await save(api,(await api(workspace)).revision,{...row,projectDocs:docs});
    }
    await save(api,(await api(workspace)).revision,{id:2,owner:'',title:'承接验证',state:'待排期',cat:row.cat,
      priority:row.priority,created:row.created,updated:row.updated,logs:[],projectDocs:[{...doc,body:'仅在本期验证'}]});
    const versions={demandVersion:(await api(child)).version,parentVersion:(await api(memory)).version};
    const {edge}=await api(child+'&view=lineage',{op:'link',parent:'1',...versions});
    citation=(await api(refs,{op:'cite',edge,doc:'plan',edition:1,thread:follow.id,version:follow.version,...versions})).citation;
  });
  const after=inspect(data,current);
  assert.equal(after.events.length,1);assert.equal(after.events[0].event_id,handled.eventId);
  if(hadReviews)assert.deepEqual(after.events,before.events);
  // Stop all writers first. Never restore over the newest data. During a code
  // rollback expose the pre-upgrade copy only for verification; keep the full
  // data directory from the new release, including keys, for return to service.
  clone(data,lane('safety'));clone(lane('backup'),lane('old-copy'));
  await run(old,lane('old-copy'),false,async(api,pass,url)=>{
    if(url){
      assert.deepEqual((await signals(url).capabilities()).actions,oldSignals);
      if(v23)assert.deepEqual((await kit(url).capabilities()).actions,originalGrant);
      if(hadMaterials)await assert.rejects(kit(url).reviewBrief(),{status:422});
    }
    assert.deepEqual(await contract(api,url),doc);
    const {items}=await api(memory);
    assert.ok(items.some(n=>n.id===action.id));assert.ok(!items.some(n=>n.id===follow.id));
  });
  assert.deepEqual(inspect(lane('old-copy'),old),before);
  const restored=lane('restored');clone(lane('safety'),restored);
  await run(current,restored,false,disabled);
  assert.deepEqual(inspect(restored,current),after);
  await run(current,restored,true,async(api,pass,url)=>{
    if(url)assert.equal((await signals(url).digest()).counts.noSource,1);
    if(url&&v23){
      const brief=await kit(url).reviewBrief();
      assert.equal((await kit(url).reviewMaterials('1',brief.items[0].revision)).state,'ready');
    }
    const live=await contract(api,url);
    assert.equal(live.version,3);assert.equal(live.body,'新方案 3');
    assert.deepEqual((await api(editions+'&revision=1')).edition,doc);
    assert.ok((await api(memory)).items.some(n=>n.id===follow.id&&n.text===follow.text));
    const {items,total}=await api(refs);
    assert.equal(total,1);assert.equal(items[0].citation,citation);assert.equal(items[0].original,follow.text);
    await checkReview(api,pass);
  });
  assert.deepEqual(inspect(restored,current),after);
  console.log('PASS',run.name,prior,'→',candidate.slice(0,12),'old contract, disabled, one ignored event, isolated rollback/forward copies, v1 + v3 + linked new decision');
}

try{
  writeFileSync(policy,JSON.stringify({apiVersion:1,companies:{default:{placementPresets:['模拟版位']}}}));
  const old=await release(baseline),current=await release(candidate);
  console.log('PASS packaged archives and baselines, migrations through',old.migrations.at(-1),'→',current.migrations.at(-1));
  for(const run of [selfHosted,bundled])await rehearse(old,current,run);
}finally{rmSync(scratch,{recursive:true,force:true});}
