import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {day,json,experiment} from './review-fixture.mjs';
import {project} from './history-fixture.mjs';
import {tracer,threePhases,origin,actions,grant,writer,decision,metric,duplicate,different,empty,setup} from './decision-linked-fixture.mjs';

const endpoint='/api/agent/v1/projects?view=decision-followup';
const open=(t,options={})=>setup(t,{...options,reader:{decisionFollowup:true,...options.reader}});
const request=(h,suffix='',a=h.apps[1])=>agentApi(new Request(origin+endpoint+'&company='+a.company+suffix,
  {headers:{authorization:'Bearer '+a.token}}),h.db,h.env);
const read=async(h,suffix='',a)=>{
  const res=await request(h,suffix,a);
  assert.equal(res.status,200);
  return res.json();
};
const risk=n=>({qualityChecks:[duplicate(n)]});
const changes=h=>h.sql('SELECT total_changes() n')[0].n;

test('a service finds an old shared decision without note ids, raw evidence or side effects',async t=>{
  const h=await open(t,{extra:[writer('other')]});
  const a=await h.submit(),n=await h.capture(a);
  await h.capture(await h.submit(different),'同名的其他问题');
  await h.capture(await h.submit({},h.others[0]),'同题的其他来源');
  await h.capture(null,'无回执的决定');
  for(let i=0;i<6;i++)await h.command({op:'capture',parts:[{kind:'progress',text:'进度 '+i}]});
  assert.equal((await read(h)).total,0);
  const b=await h.submit({...risk(5),question:{id:'quality',label:'核实获客成本'}});
  const pointer=await h.target(b);
  const count=changes(h),r=await read(h);
  assert.equal(r.total,1);assert.equal(r.checked,1);assert.equal(r.projects,1);assert.equal(r.next,null);
  assert.equal(r.requiresHumanDecision,true);assert.equal(r.items.length,1);
  const [x]=r.items;
  assert.equal(x.demandId,'1');assert.equal(x.note.id,n.id);
  assert.equal(x.key,pointer.key);assert.deepEqual(x.signals,['quality']);
  assert.equal(x.comparison.original.id,a.id);assert.equal(x.comparison.latest.id,b.id);
  assert.deepEqual(x.comparison,(await h.inspector.decisionReview('1',n.id,1)).comparison);
  assert.doesNotMatch(JSON.stringify(r),/线索去重|同名|其他来源|未确认的推断|fixture-sid|run-id|originalSeq|triggerSeq|decisionText/);
  assert.equal(changes(h),count);
});

test('one host scan links the corrected decision to the version actually used in two later phases',async t=>{
  const app=tracer(),h=await open(t,{extra:[app]});
  const n=await threePhases(h);
  const {checkpoint}=await h.inspector.decisionFollowup();
  await h.submit(risk(5));
  const before=changes(h);
  const report=await h.inspector.decisionFollowup({checkpoint,notes:true,impactToken:app.token});
  const [x]=report.items;
  assert.equal(report.affectedProjects,1);assert.equal(report.items.length,1);assert.equal(report.currentCount,1);
  assert.equal(x.originalText,'补充核实去重');assert.equal(x.note.version,2);assert.equal(x.note.id,n.id);
  assert.equal(x.impact.state,'visible');assert.equal(x.impact.results[0].version,1);
  assert.equal(x.impact.results[0].status,'changed');assert.match(report.text,/决定 v1（历史版本）/);
  const docs=x.impact.results[0].items.filter(i=>i.type==='document');
  assert.deepEqual(docs.map(i=>[i.demandId,i.depth,i.edition]),[['2',1,1],['3',2,1]]);
  assert.match(report.text,/重复线索 0 → 5 条/);
  assert.match(report.text,/决定 v1.*直接.*间接/);
  assert.doesNotMatch(JSON.stringify(report),/仅在原位置|未确认的推断|fixture-sid|run-id/);
  assert.equal(changes(h),before);
  h.calls.length=0;
  const again=await h.inspector.decisionFollowup({checkpoint:report.checkpoint,notes:true,impactToken:app.token});
  assert.equal(again.items.length,0);assert.equal(again.currentCount,1);assert.equal(h.calls.length,1);
  assert.doesNotMatch(JSON.stringify(again),/去重|方案|重复线索/);
  await h.save(project(2,{visibility:'private'}));
  const after=await h.inspector.decisionFollowup({impactToken:app.token});
  assert.deepEqual(after.items[0].impact.results,[]);
  assert.match(after.text,/当前授权范围/);
  assert.ok(!after.items[0].originalText);
});

test('a checkpoint tracks risk semantics without titles, free text, identifiers or repeat delivery',async t=>{
  const h=await open(t),a=await h.submit(),n=await h.capture(a);
  const run=prior=>h.inspector.decisionFollowup({checkpoint:prior?.checkpoint});
  const start=await run();
  assert.equal(start.total,0);assert.equal(start.items.length,0);
  await h.submit(risk(5));
  const r=await run(start);
  assert.equal(r.items.length,1);assert.equal(r.mode,'changes');
  for(const secret of [a.id,n.id,'重复线索',h.row.title,decision,...h.apps.map(a=>a.token)])
    assert.ok(!JSON.stringify(r.checkpoint).includes(secret));
  h.restart();
  await h.save({...h.row,title:'仅改标题'});
  await h.submit({...risk(5),question:{id:'quality',label:'改个名字'}});
  const quiet=await run(r);
  assert.equal(quiet.items.length,0);assert.equal(quiet.currentCount,1);
  assert.deepEqual(quiet.checkpoint.entries,r.checkpoint.entries);
  assert.notEqual(quiet.checkpoint.revision,r.checkpoint.revision);
  await h.command({op:'correct',id:n.id,baseVersion:1,kind:'decision',text:'重新确认后再决定'});
  const edited=await run(quiet);
  assert.equal(edited.items.length,1);assert.equal(edited.items[0].note.version,2);
  await h.submit({facts:[metric(50,55)]});
  const reversal=await run(edited);
  assert.deepEqual(reversal.items[0].signals,['ordering']);assert.match(reversal.text,/组间顺序反转/);
  await h.command({op:'withdraw',id:n.id,baseVersion:2});
  const removed=await run(reversal);
  assert.equal(removed.currentCount,0);assert.deepEqual(removed.checkpoint.entries,[]);
});

test('latest missing data, scope drift and a late historical reversal remain separate',async t=>{
  const h=await open(t),a=await h.submit();await h.capture(a);
  const now=Date.now();
  const at=n=>new Date(now-n*1000).toISOString();
  const newest=await h.submit({generatedAt:at(150)});
  const initial=await h.inspector.decisionFollowup();
  assert.equal(initial.total,1);assert.equal(initial.currentCount,0);
  const middle=await h.submit({generatedAt:at(210),facts:[metric(50,58)]});
  await assert.rejects(h.inspector.decisionFollowupPage({revision:initial.revision}),{status:409});
  const late=await h.inspector.decisionFollowup({checkpoint:initial.checkpoint});
  assert.deepEqual(late.items[0].signals,['history']);
  assert.equal(late.items[0].comparison.latest.id,newest.id);
  assert.equal(late.items[0].intermediate.latest.id,middle.id);
  assert.match(late.text,/期间曾出现.*50 \/ 58/);
  let prior=late;
  for(const [age,patch,signal] of [[110,empty('pending'),'pending'],[109,empty('no_data'),'no_data'],
    [108,{qualityChecks:[]},'incomplete'],[107,scope=>({scope:{...scope,excludedDates:[day(6)]}}),'not_comparable']]){
    const latest=await h.submit(scope=>({...(typeof patch==='function'?patch(scope):patch),generatedAt:at(age)}));
    const next=await h.inspector.decisionFollowup({checkpoint:prior.checkpoint});
    assert.deepEqual(next.items[0].signals,[signal,'history']);
    assert.equal(next.items[0].comparison.latest.id,latest.id);
    assert.equal(next.items[0].intermediate.latest.id,middle.id);
    if(signal==='pending')assert.match(next.text,/最新回执.*待产出.*截止日未知/);
    prior=next;
  }
});

test('transfers, silence, time conditions, withdrawals and personal handling never become a second service watch',async t=>{
  const h=await open(t),a=await h.submit();
  const action=text=>h.command({op:'capture',analysisReceipt:a.id,parts:[{kind:'decision',text:decision},{kind:'action',text}]});
  await action('等满三个完整日再看');
  await action('累计满三个工作日再复核');
  await h.capture(a,'不用提醒，暂不变更');
  await h.capture(a,decision,{watchChanges:false});
  const retired=await h.capture(a);
  await h.command({op:'withdraw',id:retired.id,baseVersion:1});
  const {items:[,task]}=await action('线下核查明细');
  const at='2025-01-10T01:00:00.000Z';
  await h.write([{c:'feedback',k:'handled',v:{id:'handled',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'已处理',createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:task.id,version:task.version}}}]);
  await h.submit(risk(9));
  assert.equal((await read(h)).total,0);
  const expected=await h.capture(await h.submit());
  await h.submit(risk(9));
  const visible=await h.inspector.decisionFollowup();
  assert.deepEqual(visible.items.map(i=>i.note.id),[expected.id]);
  assert.equal(visible.total,1);
  assert.equal(h.sql('SELECT count(*) n FROM project_review_events')[0].n,0);
});

test('page pin, quiet poll and final recheck include later pages, corrections and private transitions',async t=>{
  const h=await open(t),a=await h.submit(),notes=[];
  for(let i=0;i<10;i++)notes.push(await h.capture(a,decision+' '+i));
  await h.submit(risk(1));
  const first=await h.inspector.decisionFollowupPage();
  const next={page:2,revision:first.revision};
  const last=await h.inspector.decisionFollowupPage(next);
  assert.equal(first.items.length,8);assert.equal(last.items.length,2);assert.equal(last.next,null);
  assert.deepEqual([...first.items,...last.items].map(i=>i.note.id),notes.map(n=>n.id).reverse());
  const all=await h.inspector.decisionFollowup({notes:true});
  assert.equal(all.items.length,10);assert.equal(all.detailsDeferred,6);
  assert.equal(all.items.filter(x=>x.originalText).length,4);
  const prepare=h.db.prepare;
  let comparisons=0;
  h.db.prepare=(sql,...args)=>{
    if(sql.includes('originalSeq')||sql.includes('WITH allowed AS'))comparisons++;
    return prepare(sql,...args);
  };
  h.calls.length=0;
  const same=await h.inspector.decisionFollowup({checkpoint:all.checkpoint});
  assert.equal(same.notModified,true);assert.equal(same.currentCount,10);assert.equal(same.items.length,0);
  assert.equal(h.calls.length,1);assert.equal(comparisons,0);
  const pointer=notes[0];
  await h.command({op:'correct',id:pointer.id,baseVersion:1,kind:'decision',text:'复核来源之后再定'});
  await assert.rejects(h.inspector.decisionFollowupPage(next),{status:409});
  const edited=await h.inspector.decisionFollowup({checkpoint:all.checkpoint});
  assert.equal(edited.currentCount,10);assert.equal(edited.items.length,1);assert.equal(edited.items[0].note.version,2);
  await h.save({...h.row,visibility:'private'});
  const gone=await h.inspector.decisionFollowup({checkpoint:edited.checkpoint});
  assert.deepEqual(gone.checkpoint.entries,[]);assert.equal(gone.projects,0);
  assert.doesNotMatch(JSON.stringify(gone),/复核来源|重复线索/);
});

test('conditional reads respect the active segment, metric, share, visibility and archive boundaries',async t=>{
  for(const update of [r=>({analysisMetric:'click'}),r=>({experimentArms:r.experimentArms.map(a=>({...a,share:50}))}),
    r=>({segmentHistory:[{...r,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)}),
    ()=>({archived:true}),()=>({state:'已结束'})]){
    const h=await open(t);
    await h.capture(await h.submit());await h.submit(risk(5));
    const active=await h.inspector.decisionFollowup();
    assert.equal(active.currentCount,1);
    await h.save({...h.row,...update(h.row)});
    const removed=await h.inspector.decisionFollowup({checkpoint:active.checkpoint});
    assert.equal(removed.currentCount,0);assert.equal(removed.total,0);
  }
});

test('enumeration needs separate company consent and never inherits permission from question links or a user',async t=>{
  const prior=grant('prior',actions,{decisionLinks:true});
  const h=await open(t,{extra:[prior]});
  const [old]=h.others;
  await h.capture(await h.submit());await h.submit(risk(2));
  const caps=await h.inspector.capabilities();
  assert.equal(caps.canDecide,false);
  assert.deepEqual(caps.actions,[...actions,'project.decision.links','project.decision.followup']);
  for(const client of [old,h.source])await assert.rejects(client.decisionFollowup(),{status:403});
  await json(h.call(endpoint),403);
  const r=await h.inspector.decisionFollowup();
  await assert.rejects(h.inspector.decisionFollowup({id:'2'}),{status:404});
  await assert.rejects(h.inspector.decisionFollowup({id:'1',checkpoint:r.checkpoint}),{cliCode:'INVALID_CHECKPOINT'});
  const release=structuredClone(r.checkpoint);
  release.entries=[];
  await assert.rejects(h.inspector.decisionFollowup({checkpoint:release}),{cliCode:'INVALID_CHECKPOINT'});
  prior.decisionFollowup=true;
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  await assert.rejects(old.decisionFollowup(),{status:401});
  await h.enable(prior);
  await assert.rejects(old.decisionFollowupPage({revision:r.revision}),{status:409});
  await h.enable(h.apps[1],false);
  await assert.rejects(h.inspector.decisionFollowup({checkpoint:r.checkpoint}),{status:401});
  await h.enable(h.apps[1]);
  await assert.rejects(h.inspector.decisionFollowup({checkpoint:r.checkpoint}),{cliCode:'INVALID_CHECKPOINT'});
  const current=await h.inspector.decisionFollowup();
  await h.enable(h.apps[0],false);
  assert.equal((await h.inspector.decisionFollowup({checkpoint:current.checkpoint})).currentCount,0);
  for(const invalid of [{decisionFollowup:'true'},{decisionLinks:false},{actions:[...actions,'project.decision.followup']},
    {actions:[...actions,'analysis.submit']}]){
    h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([{...h.apps[1],...invalid}]);
    await assert.rejects(h.inspector.capabilities(),{status:503});
  }
});

test('a risk in the second project outranks pending work, isolates DID and excludes ungranted projects',async t=>{
  const contributor={...writer('both'),demandIds:['2','3']};
  const h=await open(t,{reader:{demandIds:['1','2']},extra:[contributor]});
  await h.capture(await h.submit());
  await h.submit(empty('pending'));
  for(const id of ['2','3']){
    await h.save({...h.row,id:Number(id),title:'独立项目'+id});
    const base=await h.submit({},h.others[0],id);
    await h.capture(base,'逐期核对 '+id,{},'default',Number(id));
    await h.submit(risk(Number(id)),h.others[0],id);
    await h.submit(scope=>({scope:{...scope,did:{startDate:day(1),baselineEnd:day(3),intervention:day(4),
      excludedDates:[],coveredDates:[1,2,3].map(day)}},facts:[{...metric(50,47),before:metric(46,48).values,basis:'daily_mean'}]}),h.others[0],id);
  }
  const result=await h.inspector.decisionFollowup({notes:true});
  assert.equal(result.projects,2);
  assert.equal(result.affectedProjects,2);
  assert.deepEqual(result.items.map(x=>[x.demandId,x.signals]),[['2',['quality']],['1',['pending']]]);
  assert.doesNotMatch(JSON.stringify(result),/独立项目3|逐期核对 3/);
  const own=await h.inspector.decisionFollowup({id:'2'});
  assert.equal(own.projects,1);assert.equal(own.total,1);
  assert.equal(own.items[0].comparison.latest.id,result.items[0].comparison.latest.id);
  await assert.rejects(h.inspector.decisionFollowupPage({revision:own.revision}),{status:409});
});

test('the same ids in another company stay isolated on lookup, checkpoint, disable and rescan',async t=>{
  const h=await open(t,{extra:[{...writer('source'),company:'west'},grant('reader',actions,
    {company:'west',decisionLinks:true,decisionFollowup:true})]});
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','演练','-',1)")]);
  await h.provision('west');
  const [source,reader]=h.others;
  for(const [company,producer,n] of [['default',h.source,1],['west',source,8]]){
    await h.capture(await h.submit({},producer),'判断 '+n,{eventId:'same-id'},company);
    await h.submit(risk(n),producer);
  }
  const first=await h.inspector.decisionFollowup({notes:true}),other=await reader.decisionFollowup({notes:true});
  assert.equal(first.items[0].originalText,'判断 1');
  assert.equal(other.items[0].originalText,'判断 8');assert.match(other.text,/0 → 8/);
  await assert.rejects(reader.decisionFollowup({checkpoint:first.checkpoint}),{cliCode:'INVALID_CHECKPOINT'});
  await assert.rejects(reader.decisionFollowupPage({revision:first.revision}),{status:409});
  await h.enable(h.apps[0],false);
  assert.equal((await reader.decisionFollowup({checkpoint:other.checkpoint})).notModified,true);
  assert.equal((await h.inspector.decisionFollowup()).total,0);
});

test('a change to the inherited metric pauses comparison without hiding the scope change',async t=>{
  const row=experiment();delete row.analysisMetric;
  const h=await open(t,{row});
  await h.capture(await h.submit());
  await h.submit(risk(1));
  const first=await h.inspector.decisionFollowup();
  assert.equal(first.currentCount,1);
  h.db.batch([h.db.prepare(`INSERT INTO company_profiles(id,name,markdown,version) VALUES('default','演练',?,1)
    ON CONFLICT(id) DO UPDATE SET markdown=excluded.markdown,version=version+1`).bind('---\nprimary_metric: deep\n---\n')]);
  const next=await h.inspector.decisionFollowup({checkpoint:first.checkpoint});
  assert.equal(next.metricChanged,1);assert.equal(next.currentCount,0);
  assert.match(next.text,/主指标已变/);
  assert.equal((await h.inspector.decisionFollowup({checkpoint:next.checkpoint})).metricChanged,1);
});

test('reject incomplete pins, extra query fields, duplicate note references and changed downstream visibility mid-read',async t=>{
  const app=tracer(),h=await open(t,{extra:[app]});
  await threePhases(h);await h.submit(risk(4));
  const ok=await read(h);
  for(const query of ['&page=2','&notes=1','&view=decision-followup','&id=abc','&revision=bad','&ifRevision=bad',
    '&page=2&ifRevision='+ok.revision,'&ifRevision='+ok.revision+'&revision='+ok.revision])
    assert.equal((await request(h,query)).status,422);
  const malformed=structuredClone(ok);
  malformed.items.push(malformed.items[0]);malformed.total++;malformed.checked++;
  const mix=projectClient({url:origin,...h.apps[1]},async()=>Response.json(malformed));
  await assert.rejects(mix.decisionFollowup(),/复核范围/);
  let changed=false;
  const during=projectClient({url:origin,...h.apps[1]},async(url,init)=>{
    const response=await agentApi(new Request(url,init),h.db,h.env);
    if(!changed&&url.pathname.endsWith('/impact')&&!url.searchParams.has('view')){
      changed=true;
      await h.save(project(2,{visibility:'private'}));
    }
    return response;
  });
  await assert.rejects(during.decisionFollowup({impactToken:app.token}),{status:409});
  assert.ok(changed);
  await assert.rejects(h.inspector.decisionFollowup({impactToken:h.apps[1].token}),/独立/);
  await assert.rejects(h.inspector.decisionFollowup({impactToken:h.apps[0].token}),{status:403});
});

test('real Node CLI runs without a browser and reuses only an accepted checkpoint',async t=>{
  const app=tracer(),h=await open(t,{extra:[app]});
  await threePhases(h);await h.submit(risk(5));
  const wire=[];
  const server=createServer(async(req,res)=>{
    wire.push([req.method,req.url.split('?')[0]]);
    const reply=await agentApi(new Request(origin+req.url,{headers:req.headers}),h.db,h.env);
    res.writeHead(reply.status,{'content-type':'application/json'});res.end(await reply.text());
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  async function run(args,input,code=0){
    const child=spawn(process.execPath,['adapters/project/cli.mjs','decision-followup',...args],{env:{
      LOCAL_FLOWDESK_URL:'http://127.0.0.1:'+server.address().port,LOCAL_FLOWDESK_COMPANY:'default',
      LOCAL_FLOWDESK_TOKEN:h.apps[1].token,LOCAL_FLOWDESK_IMPACT_TOKEN:app.token}});
    let out='',err='';
    child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
    child.stdin.end(input?JSON.stringify(input):'');
    assert.deepEqual(await once(child,'close'),[code,null],err);
    assert.equal(code?out:err,'');
    assert.ok(h.apps.every(a=>!(out+err).includes(a.token)));
    return JSON.parse(code?err:out);
  }
  const before=changes(h);
  const r=await run(['--start','--notes','--impact']);
  assert.match(r.text,/补充核实去重/);assert.match(r.text,/直接.*间接/);
  assert.deepEqual(wire.map(([method])=>method),wire.map(()=>'GET'));
  wire.length=0;
  const same=await run([],r.checkpoint);
  assert.equal(same.notModified,true);assert.equal(same.items.length,0);assert.equal(wire.length,1);
  assert.equal((await run(['1','--start'])).items.length,1);
  assert.equal((await run([],{},1)).code,'INVALID_CHECKPOINT');
  assert.equal(changes(h),before);
});

test('date exclusions and metric units are traceable, and a different excluded day deserves another review',async t=>{
  const h=await open(t);
  await h.capture(await h.submit());
  const skip=n=>h.submit(scope=>({scope:{...scope,excludedDates:[day(n)]}}));
  await skip(6);
  const a=await h.inspector.decisionFollowup();
  assert.deepEqual(a.items[0].scopeChanges,[{key:'excludedDates',before:[],after:[day(6)]}]);
  assert.match(a.text,/排除日期 无 → 2025-01-06/);
  await skip(6);
  const b=await h.inspector.decisionFollowup({checkpoint:a.checkpoint});
  assert.equal(b.items.length,0);
  await skip(7);
  const c=await h.inspector.decisionFollowup({checkpoint:b.checkpoint});
  assert.equal(c.items.length,1);
  assert.deepEqual(c.items[0].signals,['not_comparable']);
  assert.deepEqual(c.items[0].scopeChanges[0].after,[day(7)]);
  await h.submit({facts:[{...metric(5000,4300),unit:'分'}]});
  const units=await h.inspector.decisionFollowup({checkpoint:c.checkpoint});
  assert.deepEqual(units.items[0].scopeChanges,[{key:'metrics',before:[['cost','元',null]],after:[['cost','分',null]]}]);
  assert.match(units.text,/指标定义 cost \/ 元 → cost \/ 分/);
  assert.deepEqual(units.items[0].comparison.changes,[]);
  h.calls.length=0;
  await assert.rejects(h.inspector.decisionFollowup({demandId:'1'}),/范围/);
  await assert.rejects(h.inspector.decisionFollowupPage({ids:['1']}),/范围/);
  assert.equal(h.calls.length,0);
});
