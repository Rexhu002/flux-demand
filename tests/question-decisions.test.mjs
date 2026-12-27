import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {reviewHost,experiment,day,json} from './review-fixture.mjs';
import {project} from './history-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';

const origin='https://workspace.example',route='/api/agent/v1/projects/1/question-decisions';
const actions=['project.context.read','project.review.read','project.memory.read','project.memory.lookup','project.analysis.read'];
const grant=(id,permissions,extra={})=>({id,company:'default',label:'模拟'+id,actions:permissions,token:crypto.randomUUID(),demandIds:['1'],...extra});
const writer=id=>grant(id,['project.context.read','analysis.submit']);
const decision='暂不扩大范围，先核实线索去重';
const metric=(a,b)=>({key:'cost',label:'有效获客成本',unit:'元',values:{'arm-1':a,'arm-2':b}});
const duplicate=n=>({key:'duplicate',label:'重复线索',status:n?'review':'ok',value:n,unit:'条'});
const different={question:{id:'billing',label:'获客成本'}};
const empty=coverage=>({facts:[],qualityChecks:[],inferences:[],limitations:['需核查覆盖'],
  provenance:{provider:'test',jobRef:'run-id',coverage,dataThrough:coverage==='pending'?null:day(7)}});
const pin=(r,i=0)=>({receipt:r.receipt,key:r.key,page:r.page,revision:r.revision,note:r.items[i].note});
const settings='/api/agent/v1/connectors';

async function setup(t,{extra=[],reader={},row=experiment({metric:'deep'})}={}){
  const apps=[writer('source'),grant('reader',actions,{decisionLinks:true,...reader}),...extra];
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  const enable=async(app,enabled=true)=>{
    const {connectors}=await json(h.call(settings,null,h.actor,app.company));
    return json(h.call(settings,{connector:app.id,enabled,generation:connectors.find(a=>a.id===app.id).generation},h.actor,app.company));
  };
  const calls=[];
  const client=app=>projectClient({...app,url:origin},(url,init)=>{
    calls.push([init.method,url.pathname]);
    return agentApi(new Request(url,init),h.db,h.env);
  });
  const [source,inspector,...others]=apps.map(client);
  const provision=async company=>{
    await h.save(row,company);
    for(const app of apps.filter(x=>x.company===company))await enable(app);
  };
  await provision('default');
  let seq=0;
  const start=Date.now()-240000;
  async function submit(patch={},provider=source){
    const context=await provider.context('1'),e=context.experiment;
    const scope={...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'};
    return provider.analysis(context,{schemaVersion:1,analysisId:'test-'+(++seq),demandId:'1',segment:e.segment,
      generatedAt:new Date(start+seq*1000).toISOString(),configVersion:e.configVersion,
      skill:{id:'validity',version:'1'},question:{id:'quality',label:'获客成本'},scope,
      provenance:{provider:'test',jobRef:'run-id',coverage:'complete',dataThrough:day(7)},
      facts:[metric(50,45)],qualityChecks:[duplicate(0)],inferences:['未确认的推断'],recommendations:[],limitations:[],
      ...(typeof patch==='function'?patch(scope):patch)});
  }
  const capture=async(r,text=decision,more={},company='default')=>(await h.command({op:'capture',
    parts:[{kind:'decision',text}],...(r?{analysisReceipt:r.id}:{}),...more},h.actor,company)).items[0];
  const target=async(r,c=inspector)=>({receipt:r.id,key:(await c.question('1',r.id)).items[0].key});
  const read=(input,c=inspector)=>c.questionDecisions('1',input);
  const index=async(r,c=inspector)=>read(await target(r,c),c);
  return Object.assign(h,{row,apps,enable,calls,source,inspector,others,provision,submit,capture,target,read,index});
}

test('a changed issue finds an explicit decision beyond the preview in one GET, without loading the text or changing state',async t=>{
  const h=await setup(t,{reader:{reviewMaterials:true},extra:[writer('other')]}),other=h.others[0];
  const a=await h.submit(),n=await h.capture(a);
  await h.capture(await h.submit(different),'同名的其他问题');
  await h.capture(await h.submit({},other),'同题的其他来源');
  await h.capture(null,'同名但未引用的决定');
  for(let i=0;i<6;i++)await h.command({op:'capture',parts:[{kind:'progress',text:'新增进度 '+i}]});
  const b=await h.submit({qualityChecks:[duplicate(5)],question:{id:'quality',label:'换了标题'}});
  const preview=(await h.inspector.context('1')).memory;
  assert.equal(preview.length,5);assert.ok(!preview.some(x=>x.id===n.id));
  assert.equal((await h.inspector.reviewBrief()).candidates,0);
  const input=await h.target(b),writes=()=>h.sql('SELECT total_changes() n')[0].n,count=writes();
  h.calls.length=0;
  const r=await h.read(input);
  assert.deepEqual(h.calls,[['GET',route]]);
  assert.equal(r.total,1);assert.equal(r.next,null);assert.equal(r.state,'linked');
  assert.equal(r.receiptStatus,'needs_review');assert.equal(r.items[0].note.id,n.id);assert.equal(r.items[0].gapCount,1);
  assert.deepEqual(r.items[0].signals,['quality']);assert.match(r.text,/质量检查/);
  assert.doesNotMatch(JSON.stringify(r),/线索去重|获客成本|换了标题|同名|同题的其他|未确认的推断|fixture-sid|run-id|originalSeq|triggerSeq|duplicate/);
  const selected=await h.read(pin(r)),detail=await h.read({...pin(r),notes:true});
  assert.ok(!('text' in selected.selection));
  assert.equal(detail.selection.text,decision);
  assert.deepEqual(detail.selection.comparison,(await h.inspector.decisionReview('1',n.id,1)).comparison);
  assert.deepEqual(detail.selection.comparison.changes.map(x=>[x.before,x.after]),[[0,5]]);
  assert.doesNotMatch(JSON.stringify(detail),/未确认的推断|同名的其他|fixture-sid|run-id|originalSeq|triggerSeq/);
  assert.equal(writes(),count);
  await h.submit();
  await assert.rejects(h.read(input),{status:409});
  await assert.rejects(h.read(pin(r)),{status:409});
});

test('a quality change finds the current decision, then an independently scoped reader traces the exact prior version across phases',async t=>{
  const tracer=grant('documents',['project.context.read','project.lineage.read','project.impact.read',
    'project.memory.read','project.memory.lookup','project.materials.read'],{demandIds:['1','2','3']});
  const h=await setup(t,{extra:[tracer]}),trace=h.others[0];
  const original=await h.capture(await h.submit());
  const view=(id,name,body)=>json(h.call('/api/project-memory?id='+id+'&view='+name,body));
  const cite=async(child,parent,n)=>{
    await h.save(project(child));
    const pair={parentVersion:(await view(parent,'versions')).version,demandVersion:(await view(child,'versions')).version};
    const {edge}=await view(child,'lineage',{op:'link',parent:String(parent),...pair});
    await view(child,'citations',{op:'cite',edge,thread:n.id,version:n.version,doc:'plan',edition:1,...pair});
  };
  await cite(2,1,original);
  const later=await h.command({op:'add',kind:'decision',text:'仅在原位置使用',doc:{id:'plan',version:1}},h.actor,'default',2);
  await cite(3,2,later.item);
  await h.command({op:'correct',id:original.id,baseVersion:original.version,kind:'decision',text:'补充核实去重'});
  const target=await h.target(await h.submit({qualityChecks:[duplicate(5)]}));
  const {note,signals}=(await h.read(target)).items[0];
  assert.deepEqual(signals,['quality']);assert.equal(note.version,2);
  await assert.rejects(h.read(target,trace),{status:403});
  await assert.rejects(h.inspector.citedVersions('1',note.id,note.version),{status:403});
  assert.equal((await trace.impact('1',note.id,note.version)).total,0);
  const index=await trace.citedVersions('1',note.id,note.version);
  assert.deepEqual(index.items,[{version:1,directEditions:1,directProjects:1}]);
  const graph=await trace.impact('1',note.id,index.items[0].version);
  assert.deepEqual(graph.items.filter(i=>i.type==='document').map(i=>[i.id,i.depth,i.edition]),[['2',1,1],['3',2,1]]);
  await h.save(project(2,{visibility:'private'}));
  await assert.rejects(trace.citedVersions('1',note.id,note.version,{revision:index.revision}),{status:409});
  assert.equal((await trace.citedVersions('1',note.id,note.version)).total,0);
  assert.equal((await trace.impact('1',note.id,1)).total,0);
});

test('same receipt, changed order, partial evidence, a different scope and a late intervening risk stay distinct',async t=>{
  const h=await setup(t),a=await h.submit();
  const none=await h.index(a);
  assert.equal(none.state,'no_links');assert.equal(none.total,0);
  await h.capture(a);
  assert.equal((await h.index(a)).items[0].state,'waiting');
  await assert.rejects(h.read({...await h.target(a),revision:none.revision}),{status:409});
  const later=await h.submit({generatedAt:new Date(Date.now()-150000).toISOString()});
  const stable=await h.index(later);
  assert.equal(stable.items[0].state,'unchanged');
  const intervening=await h.submit({generatedAt:new Date(Date.now()-210000).toISOString(),facts:[metric(50,57)]});
  await assert.rejects(h.read(pin(stable)),{status:409});
  const next=await h.index(later);
  assert.deepEqual(next.items[0].signals,['history']);
  const detail=await h.read(pin(next));
  assert.equal(detail.selection.intermediate.latest.id,intervening.id);
  assert.equal(detail.selection.comparison.latest.id,later.id);
  let time=Date.now()-100000;
  const update=patch=>h.submit(scope=>({...(typeof patch==='function'?patch(scope):patch),generatedAt:new Date(time+=1000).toISOString()}));
  for(const [patch,state,signal] of [
    [empty('pending'),'incomplete','pending'],[empty('no_data'),'incomplete','no_data'],
    [{qualityChecks:[]},'incomplete','incomplete'],[scope=>({scope:{...scope,excludedDates:[day(6)]}}),'not_comparable','not_comparable']
  ]){
    const r=await h.index(await update(patch));
    if(signal==='pending')assert.match(r.text,/待产出.*数据截止日未知/);
    assert.equal(r.items[0].state,state);assert.deepEqual(r.items[0].signals,[signal,'history']);
    assert.equal((await h.read(pin(r))).selection.comparison.latest.id,r.receipt);
  }
  const order=await h.index(await update({facts:[metric(50,56)]}));
  assert.deepEqual(order.items[0].signals,['ordering']);
});

test('old Skill-only receipts, explicit questions and DID have distinct identities; no unsupported DID link is inferred',async t=>{
  const h=await setup(t);
  const legacy=await h.submit({question:undefined}),n=await h.capture(legacy);
  const explicit=await h.submit({question:{id:'validity',label:'同名问题'}});
  assert.equal((await h.index(explicit)).state,'no_links');
  const newer=await h.submit({question:undefined,qualityChecks:[duplicate(1)]});
  const r=await h.index(newer);
  assert.equal(r.total,1);assert.equal(r.items[0].note.id,n.id);
  const did=await h.submit(scope=>({question:{id:'validity',label:'同名问题'},
    scope:{...scope,did:{startDate:day(1),baselineEnd:day(3),intervention:day(4),excludedDates:[],coveredDates:[1,2,3].map(day)}},
    facts:[{...metric(50,47),before:metric(46,48).values,basis:'daily_mean'}]}));
  const d=await h.index(did);
  assert.equal(d.method,'did');assert.equal(d.state,'unsupported_method');assert.match(d.text,/DID/);
  assert.equal((await h.read(pin(r))).total,1);
  await assert.rejects(h.read({...await h.target(explicit),key:d.key}),{status:409});
});

test('pagination pins the whole set including earlier pages, keeps unrelated topics out and reads one exact edition after restart',async t=>{
  const h=await setup(t),a=await h.submit();
  const notes=[];
  for(let i=0;i<10;i++)notes.push(await h.capture(a,'仅限指定版本 '+i));
  const head=await h.submit({qualityChecks:[duplicate(3)]}),target=await h.target(head);
  const first=await h.read(target);
  assert.equal(first.total,10);assert.equal(first.next,2);assert.equal(first.items.length,8);
  assert.ok(first.items.every(i=>i.signals.join()==='quality'));
  const page={...target,revision:first.revision,page:2};
  h.restart();
  await h.capture(await h.submit(different));
  await h.capture(null);
  const last=await h.read(page);
  assert.equal(last.next,null);assert.equal(last.items.length,2);
  assert.deepEqual([...first.items,...last.items].map(x=>x.note.id),notes.map(x=>x.id).reverse());
  await assert.rejects(h.read({...page,page:3}),{status:409});
  await assert.rejects(h.read({...pin(first),page:2}),{status:409});
  await assert.rejects(h.read({...pin(last),note:{id:notes[1].id,version:2}}),{status:409});
  assert.equal((await h.read({...pin(last),notes:true})).selection.text,'仅限指定版本 1');
  await h.command({op:'correct',id:notes[0].id,baseVersion:1,kind:'decision',text:'核实后的版本'});
  await assert.rejects(h.read(pin(first)),{status:409});
  await assert.rejects(h.read(page),{status:409});
  const corrected=await h.read(target);
  assert.equal(corrected.items[0].note.version,2);
  assert.equal((await h.read({...pin(corrected),notes:true})).selection.text,'核实后的版本');
  await h.command({op:'withdraw',id:notes[0].id,baseVersion:2});
  await h.command({op:'supersede',id:notes[1].id,baseVersion:1,text:'改为继续观察',reason:'增加样本'});
  await assert.rejects(h.read({...pin(corrected),notes:true}),{status:409});
  const active=await h.read(target);
  assert.equal(active.total,8);
  assert.equal(active.next,null);
  assert.ok(!active.items.some(x=>notes.slice(0,2).some(n=>n.id===x.note.id)));
});

test('quiet decisions and shared decisions recorded with an action are discoverable without creating or acknowledging reminders',async t=>{
  const h=await setup(t),a=await h.submit();
  const silent=await h.capture(a,'保留观察，不用提醒我',{watchChanges:false});
  const pair=await h.capture(a,null,{parts:[{kind:'decision',text:decision},{kind:'action',text:'请继续核查'}]});
  const head=await h.submit({qualityChecks:[duplicate(4)]});
  const r=await h.index(head);
  assert.deepEqual(r.items.map(x=>x.note.id),[pair.id,silent.id]);
  assert.equal(h.sql('SELECT * FROM project_review_events').length,0);
  await tickProjectReviews(h.db,h.env);
  const before=h.sql('SELECT * FROM project_review_events');
  assert.equal(h.sql('SELECT count(*) n FROM project_review_events e JOIN project_memory m ON m.seq=e.memory_seq WHERE m.thread=?',silent.id)[0].n,0);
  await h.read({...pin(r,1),notes:true});
  assert.deepEqual(h.sql('SELECT * FROM project_review_events'),before);
});

test('title edits keep the citation; changes to the active experiment, privacy or project lifecycle retire the entire chain',async t=>{
  for(const update of [
    r=>({analysisMetric:'click'}),r=>({experimentArms:r.experimentArms.map(a=>({...a,share:50}))}),
    r=>({segmentHistory:[{...r,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)}),
    ()=>({visibility:'private'}),()=>({archived:true}),()=>({state:'已结束'})
  ]){
    const h=await setup(t);
    await h.capture(await h.submit());
    const head=await h.submit({qualityChecks:[duplicate(1)]}),target=await h.target(head),r=await h.read(target);
    await h.save({...h.row,title:'文字调整'});
    await assert.rejects(h.read(pin(r)),{status:409});
    assert.equal((await h.read(target)).total,1);
    await h.save({...h.row,...update(h.row)});
    await assert.rejects(h.read(target),{status:404});
    await h.save({...h.row,visibility:'workspace'});
    await assert.rejects(h.read(target),{status:404});
    assert.equal((await h.index(await h.submit())).total,0);
  }
});

test('changing an inherited primary metric suspends interpretation without silently omitting the decision',async t=>{
  const row=experiment();delete row.analysisMetric;
  const h=await setup(t,{row});
  await h.capture(await h.submit());
  const target=await h.target(await h.submit({qualityChecks:[duplicate(3)]})),r=await h.read(target);
  assert.deepEqual(r.items[0].signals,['quality']);
  h.db.batch([h.db.prepare(`INSERT INTO company_profiles(id,name,markdown,version) VALUES('default','演练',?,1)
    ON CONFLICT(id) DO UPDATE SET markdown=excluded.markdown,version=version+1`).bind('---\nprimary_metric: deep\n---\n')]);
  await assert.rejects(h.read(pin(r)),{status:409});
  const altered=await h.read(target);
  assert.equal(altered.items[0].state,'metric_changed');
  assert.deepEqual(altered.items[0].signals,[]);
  await assert.rejects(h.read({...pin(altered),notes:true}),{status:409});
});

test('opt-in is separately consented, cannot be combined with write access and is not inherited by a session or a signal reader',async t=>{
  const legacy=grant('legacy',actions,{reviewMaterials:true});
  const directory=grant('directory',['project.context.read'],{optionalActions:['project.attention.read']});
  const h=await setup(t,{extra:[legacy,directory]}),[old,signals]=h.others;
  await h.capture(await h.submit());
  const target=await h.target(await h.submit({qualityChecks:[duplicate(4)]}));
  const capabilities=await h.inspector.capabilities();
  assert.equal(capabilities.canDecide,false);
  assert.deepEqual(capabilities.actions,[...actions,'project.decision.links']);
  assert.equal((await signals.attention('1')).items[0].key,target.key);
  for(const reader of [old,signals,h.source])await assert.rejects(h.read(target,reader),{status:403});
  await json(h.call(route+'?'+new URLSearchParams(target)),403);
  await assert.rejects(h.inspector.questionDecisions('2',target),{status:404});
  legacy.decisionLinks=true;
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  await assert.rejects(h.read(target,old),{status:401});
  await h.enable(legacy);
  assert.equal((await h.read(target,old)).total,1);
  const r=await h.read(target);
  await assert.rejects(h.read(pin(r),old),{status:409});
  await h.enable(h.apps[1],false);
  await assert.rejects(h.read(target),{status:401});
  await h.enable(h.apps[1]);
  await assert.rejects(h.read(pin(r)),{status:409});
  for(const bad of [
    {actions:[...actions,'analysis.submit']},{actions:[...actions,'project.sid.read']},{actions:actions.slice(1)},
    {actions:actions.slice(0,-1)},{decisionLinks:'true'},{actions:[...actions,'project.decision.links']}
  ]){
    h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([{...h.apps[1],...bad}]);
    await assert.rejects(h.inspector.capabilities(),{status:503});
  }
});

test('matching project, producer, question and thread IDs remain separate between companies',async t=>{
  const h=await setup(t,{extra:[{...writer('source'),company:'west'},grant('reader',actions,{company:'west',decisionLinks:true})]});
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟公司','-',1)")]);
  await h.provision('west');
  const [writerWest,readerWest]=h.others;
  const readers=[];
  for(const [company,source,consumer,n] of [['default',h.source,h.inspector,3],['west',writerWest,readerWest,8]]){
    const r=await h.submit({},source);
    await h.capture(r,'决定 '+n,{eventId:'same-id'},company);
    const changed=await h.submit({qualityChecks:[duplicate(n)]},source);
    const dir=await h.index(changed,consumer);
    const detail=await h.read({...pin(dir),notes:true},consumer);
    assert.equal(detail.selection.note.id,'same-id');
    assert.equal(detail.selection.text,'决定 '+n);
    assert.equal(detail.selection.comparison.changes[0].after,n);
    readers.push(dir);
  }
  assert.notEqual(readers[0].key,readers[1].key);
  await assert.rejects(h.read(pin(readers[0]),readerWest),{status:404});
  await assert.rejects(h.read(pin(readers[1])),{status:404});
  await h.enable(h.apps[0],false);
  await assert.rejects(h.read(pin(readers[0])),{status:404});
  assert.equal((await h.read(pin(readers[1]),readerWest)).total,1);
});

test('a revocation between reading the selected text and sending the directory cancels the composed response',async t=>{
  for(const connector of ['source','reader']){
    const h=await setup(t),a=await h.submit();
    await h.capture(a);
    const r=await h.index(await h.submit({qualityChecks:[duplicate(1)]}));
    const prepare=h.db.prepare;
    let interrupted=false;
    h.db.prepare=sql=>{
      if(!sql.includes('m.thread id,m.revision version,m.kind,m.at'))return prepare(sql);
      return {bind:(...args)=>({all:()=>{
        const result=prepare(sql).bind(...args).all();
        assert.equal(result.results[0]?.text,decision);
        h.db.batch([prepare('UPDATE agent_connectors SET enabled=0 WHERE connector=?').bind(connector)]);
        interrupted=true;
        return result;
      }})};
    };
    await assert.rejects(h.read({...pin(r),notes:true}),{status:404});
    assert.equal(interrupted,true);
  }
});

test('server, SDK and command flags reject missing page pins and unscoped text; the client rejects mixed packets',async t=>{
  const h=await setup(t),a=await h.submit(),n=await h.capture(a);
  const target=await h.target(await h.submit({qualityChecks:[duplicate(1)]})),r=await h.read(target);
  const url=origin+route+'?company=default&'+new URLSearchParams(target);
  const headers={authorization:'Bearer '+h.apps[1].token};
  for(const suffix of ['&notes=1','&thread='+n.id+'&version=1','&revision='+r.revision+'&version=1','&page=2',
    '&page=0','&receipt='+target.receipt,'&company=default','&notes=true','&key=','&revision=','&all=1']){
    await json(agentApi(new Request(url+suffix,{headers}),h.db,h.env),422);
  }
  const calls=h.calls.length;
  for(const input of [{notes:true},{page:2},{key:'invalid'},{note:n},{note:n,revision:r.revision,notes:1},
    {receipt:123},{company:'west'},{page:1.5},{note:{id:n.id,version:0},revision:r.revision}]){
    await assert.rejects(h.read({...target,...input}),/同一问题/);
  }
  assert.equal(h.calls.length,calls);
  const payload=async args=>{const {text,...packet}=await h.read(args);return packet;};
  const inspect=packet=>projectClient({...h.apps[1],url:origin},()=>Response.json(packet));
  const small=await payload(target);
  const mutations=[x=>x.key='0'.repeat(64),x=>x.demandId='2',x=>x.total=3,x=>x.items[0].note.text=decision,
    x=>x.items[0].signals=['__proto__'],x=>x.selection={text:decision},x=>x.items[0].approval=true,x=>x.requiresHumanDecision=false];
  for(const change of mutations){
    const bad=structuredClone(small);change(bad);
    await assert.rejects(h.read(target,inspect(bad)),/关联决定/);
  }
  const chosen=await payload(pin(r));
  for(const change of [x=>x.selection.text=decision,x=>x.selection.note.version++,x=>x.selection.comparison.latest.id=a.id,
    x=>x.selection.comparison.segment++,x=>x.revision='0'.repeat(64)]){
    const bad=structuredClone(chosen);change(bad);
    await assert.rejects(h.read(pin(r),inspect(bad)),/关联决定/);
  }
});

test('Node CLI reads the same index and exact decision over loopback, does not retry stale links or disclose the token',async t=>{
  const h=await setup(t);
  await h.capture(await h.submit());
  const head=await h.submit({qualityChecks:[duplicate(3)]}),target=await h.target(head),wire=[];
  const server=createServer(async(req,res)=>{
    wire.push([req.method,req.url.split('?')[0]]);
    const reply=await agentApi(new Request(origin+req.url,{headers:req.headers}),h.db,h.env);
    res.writeHead(reply.status,{'content-type':'application/json'});res.end(await reply.text());
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const env={LOCAL_FLOWDESK_URL:'http://127.0.0.1:'+server.address().port,LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_TOKEN:h.apps[1].token};
  const run=(...args)=>promisify(execFile)(process.execPath,['adapters/project/cli.mjs','question-decisions','1',target.receipt,target.key,...args],{env});
  const {stdout}=await run(),r=JSON.parse(stdout);
  assert.deepEqual(r,await h.read(target));
  assert.doesNotMatch(stdout,/线索去重|fixture-sid|run-id/);
  const args=['1',r.revision,r.items[0].note.id,'1'];
  assert.deepEqual(JSON.parse((await run(...args)).stdout),await h.read(pin(r)));
  const detail=(await run(...args,'--notes')).stdout;
  assert.equal(JSON.parse(detail).selection.text,decision);
  assert.ok(!detail.includes(h.apps[1].token));
  const fails=(code,...tail)=>assert.rejects(run(...tail),e=>e.code===1&&!e.stdout&&
    !e.stderr.includes(h.apps[1].token)&&!e.stderr.includes(decision)&&JSON.parse(e.stderr).code===code);
  await fails('INVALID_ARGUMENT','--notes');
  await fails('INVALID_ARGUMENT',...args,'--all');
  await h.submit();
  await fails('HTTP_409',...args,'--notes');
  assert.deepEqual(wire,Array(4).fill(['GET',route]));
});

// A page of decisions must not look up the latest analysis once per
// historical receipt. Check access paths and batch count, never elapsed time.
test('a full page and the last single item start from the scoped project and batch exact note-to-receipt lookups',async t=>{
  const h=await setup(t),a=await h.submit();
  for(let i=0;i<9;i++)await h.capture(a,'确认记录 '+i);
  const target=await h.target(await h.submit({qualityChecks:[duplicate(1)]}));
  const prepare=h.db.prepare,plans=[];
  h.db.prepare=sql=>{
    const s=prepare(sql);
    if(!sql.includes('project_analysis')||!sql.includes('project_memory'))return s;
    return {...s,bind:(...args)=>{
      const plan=prepare('EXPLAIN QUERY PLAN '+sql).bind(...args).all().results.map(x=>x.detail);
      plans.push(plan);
      return s.bind(...args);
    }};
  };
  const first=await h.read(target);
  const last=await h.read({...target,page:first.next,revision:first.revision});
  assert.deepEqual([first.items.length,last.items.length],[8,1]);
  const batch=plans.filter(p=>p.some(v=>v.startsWith('SEARCH prior ')));
  assert.equal(batch.length,2);
  for(const p of batch){
    assert.ok(p.some(v=>v.includes('project_analysis_receipt')&&/receipt\s*=\s*\?/.test(v)));
  }
  const indexes=plans.filter(p=>!batch.includes(p));
  assert.ok(indexes.length>=2);
  for(const p of indexes){
    assert.ok(!p.some(v=>/^SCAN p\b/.test(v)));
    assert.ok(p.some(v=>v.includes('project_analysis_receipt')&&/receipt\s*=\s*\?/.test(v)));
    assert.ok(p.some(v=>v.startsWith('SEARCH p ')&&v.includes('project_analysis_recent')&&/demand\s*=\s*\?/.test(v)));
  }
});

test('each decision uses its own cited window; a decision on a pending receipt does not imply data readiness',async t=>{
  const h=await setup(t);
  const first=await h.submit(scope=>({scope:{...scope,endDate:day(6)}}));
  const older=await h.capture(first,'只有两天数据');
  const second=await h.submit({qualityChecks:[duplicate(4)]});
  const current=await h.capture(second,'等待研发确认');
  const r=await h.index(second);
  assert.equal(r.receiptStatus,'needs_review');
  assert.deepEqual(r.items.map(x=>[x.note.id,x.state,x.extended]),[[current.id,'waiting',false],[older.id,'changed',true]]);
  assert.deepEqual(r.items[1].signals,['quality']);
  assert.equal((await h.read(pin(r,1))).selection.comparison.original.endDate,day(6));
  const pending=await h.submit(empty('pending'));
  const last=await h.capture(pending,'数据补齐前暂时观察');
  const dir=await h.index(pending);
  assert.equal(dir.total,3);assert.equal(dir.receiptStatus,'pending');
  assert.deepEqual(dir.items.map(x=>x.state),['waiting','incomplete','incomplete']);
  assert.equal(dir.items[0].note.id,last.id);
  assert.equal((await h.read(pin(dir))).selection.comparison.latest.dataThrough,null);
  assert.match(dir.text,/待产出/);assert.match(dir.text,/决定已引用当前回执/);
});
