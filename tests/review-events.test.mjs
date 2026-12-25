import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {reviewHost,experiment,day,json,sentence} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

const path='/api/project-memory?view=reviews';
const events=(h,account,company)=>json(h.call(path,null,account,company));
const action=(item,op)=>({eventId:item.eventId,version:item.version,op});
const remove=n=>({op:'withdraw',id:n.id,baseVersion:n.version});
const count=h=>h.sql('SELECT count(*) n FROM project_review_events')[0].n;
async function check(h,expected=0){
  const result=await tickProjectReviews(h.db,h.env);
  assert.equal(result.errors,0);
  assert.equal(result.created,expected);
}

test('closed browser: two paired post days, a missing baseline, first complete review, restart and a fourth day',async t=>{
  const h=reviewHost(t);
  const sample=last=>experiment({last,end:8});
  const initial=sample(6);
  await h.save(initial);
  const [decision,watch]=await h.capture();
  // Advance the actual Beijing day, with no read of an overview or reminder page.
  const pass=async(position,created)=>{
    const result=await tickProjectReviews(h.db,h.env,Date.parse(day(position)+'T00:00:01+08:00'));
    assert.equal(result.errors,0);assert.equal(result.created,created);
  };
  await pass(7,0);h.restart();
  const incomplete=sample(7);
  incomplete.sidDaily=incomplete.sidDaily.filter(d=>d.date!==day(2));
  await h.save(incomplete);await pass(8,0);
  const complete=sample(7);
  await h.save(complete);await pass(8,1);
  await h.save({...sample(8),title:'只修改标题和追加一天数据'});await pass(9,0);
  h.restart();await pass(9,0);
  assert.equal(count(h),1);
  const {items:[event]}=await events(h);
  assert.equal(event.note.id,watch.id);
  assert.equal(event.evidence.decision.id,decision.id);
  assert.equal(event.evidence.decision.text,'这个实验先不放量');
  assert.equal(event.evidence.coverage.pairedDays,3);
  assert.equal(event.evidence.coverage.pairedThrough,day(7));
  assert.equal(event.evidence.coverage.baselineDays,3);
  assert.equal(event.evidence.rule.postOnly,true);
  assert.equal(event.evidence.coverage.allocation,'unknown');
  assert.equal(event.disposition,'open');
  assert.doesNotMatch(h.sql('SELECT evidence FROM project_review_events')[0].evidence,/先不放量|提醒我|fixture-sid|样例策略|owner/);
  await h.command(remove(decision));
  assert.equal((await events(h)).items[0].evidence.decision,null);
  await h.command(remove(watch));
  assert.equal((await events(h)).items.length,0);
  await pass(9,0);
});

test('the same threshold can be snoozed, ignored and restored from another session; stale clicks cannot overwrite it',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());
  await h.capture();await check(h,1);
  const first=(await events(h)).items[0];
  const tomorrow=new Date(Date.now()+32*3600000).toISOString().slice(0,10);
  const later=await json(h.call(path,action(first,'snooze')));
  assert.equal(later.until,tomorrow);
  h.restart();await check(h);
  assert.equal((await events(h)).items[0].disposition,'snoozed');
  await json(h.call(path,action(first,'ignore')),409);
  await json(h.call(path,{...action(later,'ignore'),actor:'another'}),400);
  await json(h.call(path,action(later,'approve')),400);
  h.db.batch([h.db.prepare("UPDATE project_review_events SET until_day='2020-01-01'")]);
  const back=(await events(h)).items[0];
  assert.equal(back.disposition,'open');
  const ignored=await json(h.call(path,action(back,'ignore')));
  h.restart();await check(h);
  assert.equal((await events(h)).items[0].disposition,'ignored');
  const next=await json(h.call(path,action(ignored,'restore')));
  assert.equal(next.disposition,'open');assert.equal(next.version,4);
  assert.equal(count(h),1);
  assert.equal(h.sql("SELECT payload FROM workspace_records WHERE collection='demands'").length,1);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,2);
  const request=new Request('https://flowdesk.example'+path,{method:'POST',
    headers:{'sec-fetch-site':'cross-site','Content-Type':'application/json'},body:JSON.stringify(action(next,'ignore'))});
  const {workbenchApi}=await import('../server/member-access.mjs');
  await json(workbenchApi(request,h.db,h.env,'',h.actor),403);
});

test('an unchanged title edit keeps one event; a metric, distribution, segment or private change hides it',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  await h.save(row);await h.capture('先不放量，等够三天再看');
  await check(h,1);
  const initial=(await events(h)).items[0];
  await h.save({...row,title:'重命名'});await check(h);
  assert.equal((await events(h)).items[0].eventId,initial.eventId);
  for(const patch of [
    {analysisMetric:'deep'},
    {experimentArms:row.experimentArms.map(a=>({...a,share:50}))},
    {segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)},
    {archived:true},{state:'暂停'},{visibility:'private'}
  ]){
    await h.save({...row,...patch});await check(h);
    assert.deepEqual((await events(h)).items,[]);
    await json(h.call(path,action(initial,'ignore')),409);
  }
  await h.write([{c:'demands',k:'1',v:null}]);
  assert.equal(count(h),0);
  await h.save(row);await check(h);
  assert.equal((await events(h)).items.length,0);
});

test('withdrawn, moved to a completed follow-up, private and superseded watches never create events',async t=>{
  const h=reviewHost(t),row=experiment();
  await h.save(row);
  const [,withdrawn]=await h.capture();
  await h.command(remove(withdrawn));
  const [,done]=await h.capture();
  const at='2025-01-10T01:00:00.000Z',task={id:'sample',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'待跟进',createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:done.id,version:done.version}};
  const saveTask=status=>h.write([{c:'feedback',k:task.id,v:{...task,status}}]);
  await saveTask('待跟进');await check(h);
  await saveTask('已处理');await check(h);
  const [,corrected]=await h.capture();
  await h.command({id:corrected.id,op:'correct',kind:'action',baseVersion:1,text:'已取消该约定'});
  await check(h);
  await h.save({...row,visibility:'private'});await h.capture();await check(h);
  await h.save(row);await check(h);
  assert.equal(count(h),0);
});

test('a new segment or plan while waiting does not qualify the previous watch, but a new confirmation can',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  await h.save(experiment({last:6,did:false}));await h.capture('先不放量，等够三天再看');
  await check(h);
  await h.save({...row,analysisMetric:'deep'});await check(h);
  const adjusted={...row,experimentArms:row.experimentArms.map(a=>({...a,share:50}))};
  await h.save(adjusted);await check(h);
  const segment={...row,segmentHistory:[{...row,number:1,start:day(1),closed:day(4)}]};
  await h.save(segment);await check(h);
  assert.equal((await h.review()).checks[0].status,'paused');
  const note=await h.command({op:'add',kind:'hypothesis',text:'我怀疑素材有影响，等数据齐全后再复核'});
  await check(h,1);
  const [item]=(await events(h)).items;
  assert.equal(item.note.id,note.item.id);assert.equal(item.evidence.coverage.segment,2);
});

test('two independent Node processes reach the same insert before either commits, producing one durable event',{timeout:25000},async t=>{
  const h=reviewHost(t);await h.save(experiment());await h.capture();
  const source=`import {openDatabase} from './server/sqlite.mjs';
    import {tickProjectReviews} from './server/review-events.mjs';
    import {once} from 'node:events';
    const db=openDatabase(process.argv[1]),original=db.batch;
    db.batch=async list=>{
      if(list.some(s=>s.sql.includes('INSERT INTO project_review_events'))){
        const go=once(process,'message');
        process.send('fenced');
        await go;
      }
      return original(list);
    };
    const result=await tickProjectReviews(db,{});
    db.close();
    process.send(result);process.disconnect();`;
  const jobs=[0,1].map(()=>{
    const child=spawn(process.execPath,['--input-type=module','-e',source,h.file],{
      cwd:new URL('../',import.meta.url),stdio:['ignore','ignore','inherit','ipc']});
    t.after(()=>{if(child.exitCode===null)child.kill();});
    return {child,ready:once(child,'message'),done:once(child,'exit')};
  });
  const states=await Promise.all(jobs.map(j=>j.ready));
  assert.deepEqual(states.map(([s])=>s),['fenced','fenced']);
  const written=jobs.map(({child})=>{const reply=once(child,'message');child.send('go');return reply;});
  const stats=(await Promise.all(written)).map(([result])=>result);
  assert.deepEqual(stats.map(r=>r.errors),[0,0]);
  assert.equal(stats.reduce((n,r)=>n+r.created,0),1);
  for(const j of jobs)assert.equal((await j.done)[0],0);
  assert.equal(count(h),1);h.restart();await check(h);
});

const ssoSubject={issuer:'company-sso',subject:'fixture-manager'};
function roster(h,people){
  const config=FlowTeam.defaults();
  config.members=people.map((person,i)=>({id:'person-'+i,issuer:'company-sso',roleId:'system:admin',...person}));
  h.db.batch([h.db.prepare(`INSERT INTO company_access_configs(company_id,revision,token,config)
    VALUES('default',1,'fixture',?) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1,config=excluded.config`)
    .bind(JSON.stringify(config))]);
}
test('company membership, expiry, other recipients, private scope and the grant race are enforced on delivery and read',async t=>{
  const admin={issuer:'company-sso',subject:'fixture-owner',owner:true},second={...ssoSubject,subject:'second'};
  const h=reviewHost(t,{env:{FLOWDESK_PROXY_KEY:'fixture',FLOWDESK_OWNER_SUBJECT:admin.subject},actor:admin});
  await h.save(experiment());
  roster(h,[ssoSubject,second]);await h.capture(sentence,ssoSubject);
  // Suspend after the final read, then revoke access before the SQL write.
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=list=>{
    if(list.some(q=>q.sql.includes('INSERT INTO project_review_events'))){
      reached=true;h.db.batch=batch;roster(h,[second]);
    }
    return batch(list);
  };
  await check(h);
  assert.equal(reached,true);
  assert.equal(count(h),0);
  await json(h.call(path,null,ssoSubject),403);
  roster(h,[{...ssoSubject,expiresAt:'2020-01-01T00:00:00.000Z'},second]);
  await check(h);await json(h.call(path,null,ssoSubject),403);
  roster(h,[ssoSubject,second]);await check(h,1);
  const [mine]=(await events(h,ssoSubject)).items;
  assert.equal((await events(h,second)).items.length,0);
  assert.equal((await events(h)).items.length,0);
  await json(h.call(path,action(mine,'ignore'),second),409);
  await json(h.call(path,null,second,'west'),403);
  roster(h,[second]);await json(h.call(path,null,ssoSubject),403);
  await json(h.call(path,action(mine,'ignore'),ssoSubject),403);
  assert.equal(h.sql('SELECT disposition FROM project_review_events')[0].disposition,'open');
  // Even a similarly named owner in a different runtime cannot claim this user's reminders.
  h.env.FLOWDESK_PROXY_KEY='';
  assert.equal((await events(h,{owner:true,issuer:'local',subject:'owner'})).items.length,0);
});

test('a withdrawal arriving during evaluation defeats the final insert',async t=>{
  const h=reviewHost(t);await h.save(experiment());
  const [,watch]=await h.capture();
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=async list=>{
    if(list.some(q=>q.sql.includes('INSERT INTO project_review_events'))){
      reached=true;h.db.batch=batch;await h.command(remove(watch));
    }
    return batch(list);
  };
  await check(h);assert.equal(reached,true);
  await check(h);assert.equal(count(h),0);
});

test('late eligible watches survive a bounded page of waiting projects, a process restart, and one disabled pass',async t=>{
  const h=reviewHost(t);
  const almost=experiment({last:6});
  await h.save(almost);
  for(let i=0;i<18;i++)await h.command({op:'add',kind:'hypothesis',text:'假设 '+i+'，等干预后满三个完整日再复核'});
  const ready={...experiment(),id:2};
  await h.save(ready);await h.capture(sentence,h.actor,'default',2);
  h.env.FLOWDESK_REVIEW_INTERVAL_MS='0';await check(h);
  assert.equal((await events(h)).enabled,false);
  delete h.env.FLOWDESK_REVIEW_INTERVAL_MS;
  await check(h);
  assert.ok(h.sql('SELECT after_seq FROM project_review_cursor')[0].after_seq>0);
  h.restart();await check(h,1);
  const [item]=(await events(h)).items;
  assert.equal(item.demand,2);assert.equal(count(h),1);
  assert.deepEqual((await json(h.call(path+'&id=1'))).items,[]);
  await h.save(experiment());await check(h,16);await check(h,2);
  assert.equal(count(h),19);
});

test('external refresh does not run twice, and a failure in one placement withholds a ready reminder',async t=>{
  const h=reviewHost(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'样例',
    url:'http://127.0.0.1:8091/v1/experiment-data/query'}]})}});
  await h.save(experiment({did:false,arms:3,places:['first','second']}));
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  await h.capture('先不放量，等够三天再看');
  let calls=0;
  const fetcher=async(url,opts)=>{
    const data=mockExperimentResult(JSON.parse(opts.body),day(7),'groups');
    if(!calls++){
      data.placementMeta.second={dataThrough:null,error:'TIMEOUT'};data.dataThrough=null;
      for(const d of data.days){d.status='pending';d.placements.second={status:'pending'};}
    }
    return Response.json(data);
  };
  await tickExperimentSources(h.db,h.env,fetcher);await check(h);
  assert.deepEqual((await h.review()).coverage.failedPlaces,['second']);
  await tickExperimentSources(h.db,h.env,fetcher,Date.now()+3600000);await check(h,1);
  await check(h);
  assert.equal(calls,2);
  const [item]=(await events(h)).items;
  assert.equal(item.evidence.coverage.comparisons.length,2);
  assert.equal(item.evidence.coverage.versions[0],h.sql('SELECT version FROM experiment_runs')[0].version);
  assert.equal(item.evidence.coverage.source,'external');
});

test('same demand and author in two companies get separate proof, counts and actions',async t=>{
  const h=reviewHost(t),row=experiment();
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  for(const company of ['default','west']){
    await h.save(row,company);
    await h.capture(sentence,h.actor,company);
  }
  await check(h,2);
  const [a]=(await events(h)).items,[b]=(await events(h,h.actor,'west')).items;
  assert.notEqual(a.eventId,b.eventId);
  assert.notEqual(a.note.id,b.note.id);
  const summary=company=>json(h.call(path+'&summary=1',null,h.actor,company));
  assert.deepEqual(await summary('west'),{enabled:true,pending:1,next:null});
  await json(h.call(path,action(a,'ignore'),h.actor,'west'),409);
  await json(h.call(path,action(b,'ignore'),h.actor,'west'));
  assert.equal((await summary('west')).pending,0);
  assert.equal((await summary('default')).pending,1);
  await h.save({...row,analysisMetric:'deep'});
  assert.equal((await summary('default')).pending,0);
  assert.equal((await events(h,h.actor,'west')).items[0].disposition,'ignored');
  await json(h.call(path+'&summary=1',action(a,'restore')),400);
  await json(h.call(path+'&summary=0'),400);
  await json(h.call(path+'&before=-1'),400);
});

test('an inbox larger than the viewport is cursor-paged without repeats and the badge never includes text',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());
  for(let i=0;i<51;i++)await h.command({op:'add',kind:'action',text:'等干预后满三个完整日再提醒我复核'});
  for(const n of [16,16,16,3,0])await check(h,n);
  const first=await events(h);
  assert.equal(first.items.length,50);
  assert.ok(first.next>0);
  const last=await json(h.call(path+'&before='+first.next));
  assert.equal(last.items.length,1);
  assert.equal(last.next,null);
  assert.equal(new Set([...first.items,...last.items].map(i=>i.eventId)).size,51);
  const n=await json(h.call(path+'&summary=1'));
  assert.deepEqual(n,{enabled:true,pending:50,next:first.next});
  assert.deepEqual(await json(h.call(path+'&summary=1&before='+n.next)),{enabled:true,pending:1,next:null});
  await json(h.call(path,action(first.items[0],'snooze')));
  assert.deepEqual(await json(h.call(path+'&summary=1')),{enabled:true,pending:50,next:null});
});

test('a definition change before commit wins even after three valid days were read',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  await h.save(row);
  await h.capture('先不放量，等够三天再看');
  const batch=h.db.batch;
  let reached=false;
  h.db.batch=async list=>{
    if(list.some(s=>s.sql.includes('INSERT INTO project_review_events'))){
      reached=true;h.db.batch=batch;
      await h.save({...row,experimentArms:row.experimentArms.map(a=>({...a,share:50}))});
    }
    return batch(list);
  };
  await check(h);
  assert.equal(reached,true);
  assert.equal((await h.review()).checks[0].status,'paused');
  await check(h);
  assert.equal(count(h),0);
});

test('external DID waits for all baseline placements, then notifies once for two comparisons from the original decision',async t=>{
  const h=reviewHost(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'样例',
    url:'http://127.0.0.1:8091/v1/experiment-data/query'}]})}});
  // Inline measurements are complete. A missing external baseline must not
  // make the review fall back to those workspace measurements.
  await h.save(experiment({arms:3,places:['first','second']}));
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  const [decision]=await h.capture();
  let corrected=false,requests=0;
  const adapter=async(url,options)=>{
    const q=JSON.parse(options.body);
    requests++;
    const result=mockExperimentResult(q,day(7),'groups');
    // The synthetic source normally outputs no_data on the first of the
    // month. Return an explicit zero on that day once it is corrected.
    for(const entry of result.days)if(entry.date===day(1)){
      const groups=Object.fromEntries(q.arms.map(a=>[a.id,{impressions:100,clicks:0,spend:0,deep:0}]));
      entry.placements.first={status:'ready',groups};
      if(corrected){entry.status='ready';entry.placements.second={status:'ready',groups};}
    }
    return Response.json(result);
  };
  await tickExperimentSources(h.db,h.env,adapter);
  const pending=await h.review();
  assert.equal(pending.coverage.method,'did');
  assert.equal(pending.coverage.baselineDays,2);
  assert.equal(pending.coverage.pairedDays,3);
  assert.ok(pending.coverage.gaps.some(g=>g.code==='BASELINE_GAP'));
  await check(h);
  h.db.batch([h.db.prepare('UPDATE experiment_runs SET last_attempt=0')]);
  await json(h.call('/api/experiment-data?id=1&segment=1',{configVersion:pending.coverage.versions[0]}),202);
  corrected=true;
  await tickExperimentSources(h.db,h.env,adapter);
  h.restart();await check(h,1);await check(h);
  const [event]=(await events(h)).items;
  assert.equal(event.evidence.decision.id,decision.id);
  assert.equal(event.evidence.coverage.source,'external');
  assert.deepEqual(event.evidence.coverage.comparisons.map(c=>[c.pre,c.post]),[[3,3],[3,3]]);
  assert.deepEqual(event.evidence.coverage,(await h.review()).coverage);
  assert.equal(requests,2);
});

test('a linked decision uses paired observations for its reminder, never the independent Skill coverage or weekly publication',async t=>{
  const app={id:'trial',token:crypto.randomUUID(),company:'default',label:'模拟分析',demandIds:['1'],
    actions:['project.context.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app])}});
  const initial=experiment({did:false,last:6});
  await h.save(initial);
  await json(h.call('/api/agent/v1/connectors',{connector:app.id,generation:'',enabled:true}));
  const client=projectClient({...app,url:'https://flowdesk.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const context=await client.context('1'),e=context.experiment;
  const receipt=await client.analysis(context,{schemaVersion:1,analysisId:'independent',demandId:'1',
    configVersion:e.configVersion,segment:e.segment,generatedAt:new Date().toISOString(),
    skill:{id:'quality',version:'1'},question:{id:'quality',label:'线索有效率'},
    scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean'},
    provenance:{provider:'test',jobRef:'opaque',coverage:'complete',dataThrough:day(7)},
    facts:[{key:'valid',label:'有效率',unit:'%',values:{'arm-1':0,'arm-2':31.5}}],
    qualityChecks:[],limitations:[],inferences:[],recommendations:[]});
  const parts=globalThis.ProjectSense.split('先不放量，等够三个完整日再看');
  assert.deepEqual(parts.map(p=>p.kind),['decision','action']);
  const cmd={eventId:'manual-confirm',op:'capture',analysisReceipt:receipt.id,parts};
  const {items:[decision,action]}=await h.command(cmd);
  assert.ok(action.watchKey);
  await check(h);
  const before=await h.review();
  assert.equal(before.coverage.pairedDays,2);
  assert.equal(before.checks[0].status,'waiting');
  const weeklyNotes={'2025-01-06':{judgment:decision.text,nextStep:action.text,pinned:false,hidden:false,
    analysisLinks:[decision,action].map(({id,version,kind})=>({id,version,kind}))}};
  await h.save({...initial,weeklyNotes});
  await check(h);h.restart();
  await h.save({...experiment({did:false,last:7}),weeklyNotes});
  await check(h,1);h.restart();await check(h);
  const {items:[event]}=await events(h);
  assert.equal(count(h),1);
  assert.equal(event.evidence.decision.id,decision.id);
  assert.equal(event.note.id,action.id);
  assert.equal(event.evidence.coverage.pairedDays,3);
  assert.doesNotMatch(JSON.stringify(event),/31\.5|质量核对|opaque|有效率|analysisReceipt/);
  assert.equal((await json(h.call('/api/workspace'))).records.demands[0].state,'实验中');
});
