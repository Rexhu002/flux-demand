import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {reviewHost,experiment,day,json,reviewRoster,concurrentReviewPasses} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/project-memory?view=reviews';
const decision='暂缓放量，先核对未关联线索';
const events=h=>json(h.call(path));
const check=(status='review',value=3,unit='条')=>({key:'missing',label:'未关联',status,value,unit});
const metric=(a,b,extra={})=>({key:'valid',label:'线索有效率',unit:'%',values:{'arm-1':a,'arm-2':b},...extra});
const approval={qualityChecks:[check('ok',0)]};
const open={qualityChecks:[]};
const granted=['project.context.read','project.review.read','project.memory.read','project.memory.lookup','project.analysis.read'];
const origin='https://workspace.example';
const command=(event,op)=>({op,eventId:event.eventId,version:event.version});

async function setup(t,{row=experiment({did:false,last:6}),extra=[],env={},actor,trace=false}={}){
  const app=(id,actions)=>({id,company:'default',token:crypto.randomUUID(),label:'演练'+id,demandIds:['1'],actions});
  const writer=app('writer',['project.context.read','analysis.submit']);
  const reader=app('reader',granted),apps=[writer,reader,...extra.map((actions,i)=>app('partial'+i,actions))];
  if(trace)for(const a of apps.slice(1))a.reviewMaterials=true;
  const h=reviewHost(t,{actor,env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),...env}});
  await h.save(row);
  for(const a of apps)await json(h.call('/api/agent/v1/connectors',{connector:a.id,enabled:true,generation:''}));
  const client=a=>projectClient({...a,url:origin},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const provider=client(writer),inspector=client(reader);
  let seq=0;
  const start=Date.now()-60000;
  const submit=async(patch={},source=provider)=>{
    const context=await source.context('1'),e=context.experiment;
    const change=typeof patch==='function'?patch(e):patch;
    return source.analysis(context,{schemaVersion:1,analysisId:'fixture-'+(++seq),demandId:'1',segment:e.segment,
      generatedAt:new Date(start+seq*100).toISOString(),configVersion:e.configVersion,
      skill:{id:'leads',version:'1.2'},question:{id:'quality',label:'有效线索'},
      scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean'},
      provenance:{provider:'fixture',jobRef:'opaque-job',coverage:'complete',dataThrough:day(7)},
      facts:[metric(15,23)],qualityChecks:[check()],limitations:[],inferences:['推断内容'],recommendations:['不进入提醒'],...change});
  };
  const capture=async(receipt,action,who,text=decision)=>{
    const parts=[{kind:'decision',text}];
    if(action)parts.push({kind:'action',text:action});
    return (await h.command({op:'capture',parts,analysisReceipt:receipt.id},who)).items;
  };
  const read=n=>inspector.decisionReview('1',n.id,n.version);
  const tick=async(expected=0)=>{
    const stats=await tickProjectReviews(h.db,h.env);
    assert.equal(stats.errors,0);assert.equal(stats.created,expected);
  };
  return Object.assign(h,{row,apps,provider,inspector,others:apps.slice(2).map(client),read,submit,capture,tick});
}

test('a human decision and two received attempts produce one durable, private, evidence-backed change even with no browser',async t=>{
  const h=await setup(t),a=await h.submit(),[n]=await h.capture(a);
  assert.equal((await h.read(n)).comparison.state,'waiting');
  await h.tick();h.restart();
  await h.submit({...approval,question:{id:'billing',label:'另一个问题'}});
  await h.tick();
  const b=await h.submit(approval),read=await h.read(n),c=read.comparison;
  assert.equal(c.state,'changed');assert.equal(c.original.id,a.id);assert.equal(c.latest.id,b.id);
  assert.deepEqual(c.changes,[{type:'quality',key:'missing',label:'未关联',unit:'条',before:3,after:0,from:'review',to:'ok'}]);
  assert.equal((await events(h)).items.length,0);
  const stats=await Promise.all([tickProjectReviews(h.db,h.env),tickProjectReviews(h.db,h.env)]);
  assert.equal(stats.reduce((n,s)=>n+s.created,0),1);
  assert.ok(stats.every(s=>s.errors===0));h.restart();
  const {items:[event]}=await events(h);
  assert.deepEqual(event.evidence.comparison,c);assert.equal(event.evidence.newer,false);
  assert.equal(event.note.text,decision);assert.equal(event.evidence.type,'analysis_change');
  assert.doesNotMatch(JSON.stringify([event,read]),/推断内容|不进入提醒|opaque-job|fixture-sid|originalSeq|triggerSeq|analysisId/);
  const stored=h.sql('SELECT evidence FROM project_review_events');
  assert.equal(stored.length,1);assert.doesNotMatch(stored[0].evidence,/条|未关联|有效线索|暂缓|推断/);
  assert.deepEqual(await json(h.call(path+'&summary=1')),{enabled:true,pending:1,next:null});
  await json(h.call(path,command(event,'snooze')));
  await json(h.call(path,command(event,'ignore')),409);
  h.restart();await h.tick();
  const snoozed=(await events(h)).items[0];
  assert.equal(snoozed.disposition,'snoozed');
  assert.equal((await json(h.call(path+'&summary=1'))).pending,0);
  await json(h.call(path,command(snoozed,'restore')));
  const latest=await h.submit({qualityChecks:[check('review',1)]});
  await h.tick();
  const {items}=await events(h);
  assert.equal(items.length,1);assert.equal(items[0].evidence.newer,true);
  assert.equal(items[0].evidence.comparison.latest.id,b.id);
  assert.equal((await h.read(n)).comparison.latest.id,latest.id);
  await json(h.call(path,command(items[0],'ignore')));
  await h.submit(approval);h.restart();await h.tick();
  assert.equal((await events(h)).items[0].disposition,'ignored');
  assert.equal((await json(h.call('/api/workspace'))).revision,1);
});

const pending={facts:[],qualityChecks:[],limitations:['分区未完成'],inferences:[],
  provenance:{provider:'fixture',jobRef:'opaque-job',coverage:'pending',dataThrough:null}};
const scoped=(e,extra)=>({...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean',...extra});

test('a newer gap, missing or unknown check, or incompatible method cannot be mistaken for recovery',async t=>{
  const h=await setup(t),first=await h.submit(),[note]=await h.capture(first);
  const compare=async(patch,state,expected={})=>{
    const updated=await h.submit(patch);
    const {comparison:c}=await h.read(note);
    assert.equal(c.state,state,JSON.stringify(c));assert.equal(c.latest.id,updated.id);
    for(const [key,value] of Object.entries(expected))assert.deepEqual(c[key],value);
    await h.tick();
  };
  await h.submit(approval);
  await compare(pending,'incomplete');
  await compare(open,'incomplete',{gaps:[{key:'missing',label:'未关联',reason:'missing'}]});
  await compare({qualityChecks:[check('unknown',null)]},'incomplete',{gaps:[{key:'missing',label:'未关联',reason:'unknown'}]});
  await compare({qualityChecks:[check('ok',0,'次')]},'incomplete',{gaps:[{key:'missing',label:'未关联',reason:'unit_changed'}]});
  await compare({skill:{id:'leads',version:'1.3'},...approval},'not_comparable',{differences:['skillVersion']});
  await compare({provenance:{...pending.provenance,provider:'other',coverage:'complete',dataThrough:day(7)},...approval},
    'not_comparable',{differences:['provider']});
  await compare({facts:[metric(1,2,{unit:'个'})],...approval},'not_comparable',{differences:['metrics']});
  await compare(e=>({scope:scoped(e,{excludedDates:[day(6)]}),...approval}),'not_comparable',{differences:['excludedDates']});
  await compare(e=>({scope:scoped(e,{startDate:day(6)}),...approval}),'not_comparable',{differences:['startDate']});
  await compare(e=>({scope:scoped(e,{aggregation:'group_mean'}),...approval}),'not_comparable',{differences:['aggregation']});
  await compare({qualityChecks:[check('review',1)]},'incomplete');
  await h.submit({...approval,generatedAt:new Date(Date.now()-86400000).toISOString()});
  await h.tick();
  assert.equal((await events(h)).items.length,0);
});

test('quality or coverage can change over a longer cumulative window; direction comparisons require identical windows',async t=>{
  const h=await setup(t,{row:experiment({did:false,places:['推荐卡','搜索']})});
  const first=await h.submit(e=>({scope:scoped(e,{endDate:day(6)})}));
  const [note]=await h.capture(first);
  await h.submit(e=>({...approval,scope:scoped(e,{placements:['搜索']})}));
  assert.deepEqual((await h.read(note)).comparison.differences,['endDate','placements']);
  await h.tick();
  await h.submit(e=>({...approval,scope:scoped(e,{armIds:['arm-2','arm-1'],placements:['搜索','推荐卡']})}));
  const {comparison}=await h.read(note);
  assert.ok(comparison.extended);assert.equal(comparison.changes[0].after,0);
  await h.tick(1);
  const short=await h.submit(e=>({...open,scope:scoped(e,{endDate:day(6)})}));
  const [subject]=await h.capture(short);
  await h.submit({...open,facts:[metric(24,1)]});
  const result=await h.read(subject);
  assert.ok(result.comparison.extended);assert.equal(result.comparison.state,'unchanged');await h.tick();
  const [gap]=await h.capture(await h.submit(e=>({...pending,scope:scoped(e,{endDate:day(6)})})));
  await h.submit(approval);await h.tick(1);
  const {comparison:filled}=await h.read(gap);
  assert.deepEqual(filled.changes,[{type:'coverage'}]);
  assert.equal(filled.original.coveredDays,0);assert.equal(filled.latest.coveredDays,3);
  assert.equal(filled.latest.dataThrough,day(7));
});

test('a strict arm ordering reversal is distinguished from a tie, mere drift, missing values and audit-only aggregates',async t=>{
  const h=await setup(t),a=await h.submit({...open,facts:[metric(0,22),metric(24,1,{aggregation:'pooled_weighted'})]});
  const [n]=await h.capture(a);
  for(const [x,y] of [[3,22],[22,22],[null,0]]){
    await h.submit({...open,facts:[metric(x,y),metric(1,24,{aggregation:'pooled_weighted'})],limitations:['只比较主口径']});
    assert.equal((await h.read(n)).comparison.state,x===null?'incomplete':'unchanged');await h.tick();
  }
  await h.submit({...open,facts:[metric(1,0)]});
  await h.tick(1);
  const {comparison:{changes}}=await h.read(n);
  assert.deepEqual(changes,[{type:'ordering',key:'valid',label:'线索有效率',unit:'%',control:'对照',treatment:'实验 1',
    armIds:['arm-1','arm-2'],before:[0,22],after:[1,0]}]);
});

test('partial, rendered-only and absent paired facts wait for real coverage; newly reported risks remain visible',async t=>{
  const h=await setup(t),[n]=await h.capture(await h.submit(pending));
  for(const coverage of ['partial','rendered_scope_only']){
    await h.submit(e=>({...open,provenance:{...pending.provenance,coverage,dataThrough:day(6)},
      scope:scoped(e,{coveredDates:[day(5)]}),limitations:['仅部分覆盖']}));
    await h.tick();assert.equal((await h.read(n)).comparison.state,'incomplete');
  }
  await h.submit({...open,facts:[metric(null,1)],limitations:['缺少对照']});
  await h.tick();
  await h.submit({qualityChecks:[check('unknown',null)]});await h.tick();
  await h.submit(approval);await h.tick(1);
  const [ready]=await h.capture(await h.submit(approval));
  await h.submit({qualityChecks:[check('review',10)]});await h.tick(1);
  const c=(await h.read(ready)).comparison;
  assert.equal(c.changes[0].from,'ok');assert.equal(c.changes[0].to,'review');
  assert.equal(c.gaps[0].reason,'review');
});

test('opt-out, withdrawn decisions, time gates and completed follow-ups cannot create a separate early reminder',async t=>{
  const h=await setup(t),base=await h.submit();
  const [time,step]=await h.capture(base,'等满三个完整日再看');
  const [manual]=await h.capture(base,'累计满三个工作日再复核');
  const [declined]=await h.capture(base,undefined,undefined,'不用提醒，暂不变更');
  assert.equal(time.watchChanges,false);assert.equal(manual.watchChanges,false);assert.equal(declined.watchChanges,false);
  await h.command({op:'capture',watchChanges:false,analysisReceipt:base.id,parts:[{kind:'decision',text:decision}]});
  await h.command({op:'add',kind:'decision',text:decision});
  const [gone]=await h.capture(base);
  await h.command({op:'withdraw',id:gone.id,baseVersion:1});
  const [,due]=await h.capture(base,'线下核对明细');
  const at='2025-01-10T01:00:00.000Z';
  const task={id:'sample',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),meeting:'',status:'已处理',
    createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:due.id,version:due.version}};
  await h.write([{c:'feedback',k:task.id,v:task}]);
  await h.submit(approval);await h.tick();
  assert.equal((await events(h)).items.length,0);
  assert.equal((await h.read(time)).comparison.state,'changed');
  await h.save(experiment({did:false,last:7}));await h.tick(1);
  const {items:[event]}=await events(h);
  assert.equal(event.note.id,step.id);assert.equal(event.evidence.coverage.pairedDays,3);
  assert.equal(event.evidence.comparison,undefined);
  assert.doesNotMatch(JSON.stringify(event),/quality|未关联 0/);
});

test('acknowledgement requires the latest receipt, is personal and survives restart without editing the decision',async t=>{
  const h=await setup(t),[n]=await h.capture(await h.submit());
  const updated=await h.submit(approval);await h.tick(1);
  const {items:[event]}=await events(h);
  const ack=id=>({...command(event,'acknowledge'),receipt:id});
  await json(h.call(path,command(event,'acknowledge')),400);
  await h.submit({...approval,question:{id:'unrelated',label:'无关'}});
  const newer=await h.submit(pending);
  await json(h.call(path,ack(updated.id)),409);
  const saved=await json(h.call(path,ack(newer.id)));
  assert.equal(saved.reviewedReceipt,newer.id);
  await json(h.call(path,ack(newer.id)),409);
  h.restart();await h.tick();
  const {items:[seen]}=await events(h);
  assert.equal(seen.disposition,'reviewed');
  assert.equal(seen.reviewedReceipt,newer.id);
  assert.equal(seen.handledAt,saved.handledAt);
  assert.ok(seen.handledAt);assert.equal((await json(h.call(path+'&summary=1'))).pending,0);
  assert.equal(seen.evidence.comparison.latest.id,updated.id);
  assert.equal((await h.inspector.note('1',n.id,n.version)).note.text,decision);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,1);
  const restored=await json(h.call(path,command(seen,'restore')));
  assert.equal(restored.reviewedReceipt,null);
  assert.equal((await json(h.call(path+'&summary=1'))).pending,1);
});

test('the final transaction rejects an intervening head on both insert and personal acknowledgement',async t=>{
  const h=await setup(t),[n]=await h.capture(await h.submit());
  await h.submit(approval);
  const race=(fragment,patch)=>{
    let hit=false;
    const batch=h.db.batch;
    h.db.batch=async list=>{
      if(list.some(x=>x.sql.includes(fragment))){
        hit=true;h.db.batch=batch;
        await h.submit(patch);
      }
      return batch(list);
    };
    return ()=>assert.ok(hit);
  };
  const beforeInsert=race('INSERT INTO project_review_events',pending);
  await h.tick();beforeInsert();
  assert.equal((await h.read(n)).comparison.state,'incomplete');
  const clear=await h.submit(approval);await h.tick(1);
  const {items:[event]}=await events(h);
  const beforeAck=race('UPDATE project_review_events',pending);
  await json(h.call(path,{...command(event,'acknowledge'),receipt:clear.id}),409);
  beforeAck();
  assert.equal((await events(h)).items[0].disposition,'open');
});

test('one question and receipt never confer a missing reader grant, a different project or a revoked producer',async t=>{
  const h=await setup(t,{extra:granted.slice(1).map(key=>granted.filter(k=>k!==key))});
  const [n]=await h.capture(await h.submit());
  await h.submit(approval);await h.tick(1);
  for(const partial of [h.provider,...h.others])await assert.rejects(partial.decisionReview('1',n.id,1),{status:403});
  await assert.rejects(h.inspector.decisionReview('2',n.id,1),{status:404});
  await assert.rejects(h.inspector.decisionReview('1',n.id,2),{status:404});
  const route='/api/agent/v1/projects/1/decision-review?thread='+n.id+'&version=1';
  assert.deepEqual(await json(h.call(route)),await h.read(n));
  await json(h.call(route+'&version=1'),422);await json(h.call(route+'&page=1'),422);
  await json(h.call(route,{}),403);
  const {items:[item]}=await events(h);
  const original=h.env.FLOWDESK_AGENT_CONNECTORS;
  for(const changed of [null,'[invalid',JSON.stringify(h.apps.filter(a=>a.id!=='writer')),
    JSON.stringify(h.apps.map(a=>a.id==='writer'?{...a,token:crypto.randomUUID()}:a))]){
    h.env.FLOWDESK_AGENT_CONNECTORS=changed;
    assert.equal((await events(h)).items.length,0);
    await json(h.call(path,command(item,'ignore')),409);
  }
  h.env.FLOWDESK_AGENT_CONNECTORS=original;
  async function toggle(enabled){
    const {connectors}=await json(h.call('/api/agent/v1/connectors'));
    const {generation}=connectors.find(c=>c.id==='writer');
    await json(h.call('/api/agent/v1/connectors',{connector:'writer',generation,enabled}));
    await assert.rejects(h.read(n),{status:404});
    assert.deepEqual((await events(h)).items,[]);
    await json(h.call(path,command(item,'ignore')),409);
  }
  await toggle(false);await toggle(true);await h.submit(approval);await h.tick();
  assert.deepEqual((await events(h)).items,[]);
});

test('title-only changes are retained; superseding, rewording, withdrawal and project privacy cannot revive an old change',async t=>{
  const h=await setup(t),first=await h.submit();
  const [a]=await h.capture(first),[b]=await h.capture(first),[c]=await h.capture(first),[d]=await h.capture(first);
  await h.save({...h.row,title:'只改标题'});
  await h.submit(approval);await h.tick(4);
  const original=(await events(h)).items;
  assert.ok(original.every(i=>i.evidence.comparison.original.id===first.id));
  await h.command({op:'correct',kind:'decision',text:'只更正文字',baseVersion:1,id:a.id});
  await h.command({op:'withdraw',baseVersion:1,id:b.id});
  await h.command({op:'supersede',baseVersion:1,id:c.id,text:'改为继续观察',reason:'补充验证'});
  const {items}=await events(h);assert.equal(items.length,1);assert.equal(items[0].note.id,d.id);
  for(const n of [a,b,c])await assert.rejects(h.read(n),{status:404});
  await h.submit(approval);await h.tick();
  await h.save({...h.row,visibility:'private'});
  assert.equal((await events(h)).items.length,0);
  await assert.rejects(h.read(d),{status:404});
  await json(h.call(path,command(items[0],'ignore')),409);
  await h.save(h.row);
  assert.equal((await events(h)).items.length,0);
  await h.write([{c:'demands',k:'1',v:null}]);
  assert.equal(h.sql('SELECT count(*) n FROM project_review_events')[0].n,0);
});

test('new segment, distribution, primary metric or source settings cannot cross the old boundary',async t=>{
  for(const patch of [
    r=>({analysisMetric:'click'}),
    r=>({experimentArms:r.experimentArms.map(a=>({...a,share:50}))}),
    r=>({segmentHistory:[{...r,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)}),
    r=>({archived:true})
  ]){
    const h=await setup(t),[n]=await h.capture(await h.submit());
    await h.submit(approval);await h.save({...h.row,...patch(h.row)});await h.tick();
    await h.save(h.row);await h.submit(approval);await h.tick();
    await assert.rejects(h.read(n),{status:404});
    assert.equal((await events(h)).items.length,0);
  }
});

test('a late loss of company access cancels delivery even after data was read and only the original author can act',async t=>{
  const actor={issuer:'company-sso',owner:true,subject:'owner-review'},person={issuer:actor.issuer,subject:'author'};
  const other={issuer:actor.issuer,subject:'other'};
  const h=await setup(t,{env:{FLOWDESK_PROXY_KEY:'fixture',FLOWDESK_OWNER_SUBJECT:actor.subject},actor});
  reviewRoster(h,[other,person]);const [n]=await h.capture(await h.submit(),undefined,person);
  await h.submit(approval);
  let fired=0;
  const batch=h.db.batch;
  h.db.batch=statements=>{
    if(statements.some(s=>s.sql.includes('INSERT INTO project_review_events'))){
      h.db.batch=batch;reviewRoster(h,[other]);fired++;
    }
    return batch(statements);
  };
  await h.tick();assert.equal(fired,1);
  await json(h.call(path,null,person),403);
  reviewRoster(h,[other,{...person,expiresAt:'2020-04-01T00:00:00.000Z'}]);await h.tick();
  reviewRoster(h,[other,person]);await h.tick(1);
  const {items:[event]}=await json(h.call(path,null,person));
  assert.equal((await events(h)).items.length,0);
  assert.equal((await json(h.call(path,null,other))).items.length,0);
  await json(h.call(path,command(event,'ignore'),other),409);
  reviewRoster(h,[other]);
  await json(h.call(path,command(event,'ignore'),person),403);
  await json(h.call('/api/agent/v1/projects/1/decision-review?thread='+n.id+'&version=1',null,person),403);
  assert.equal(h.sql('SELECT disposition FROM project_review_events')[0].disposition,'open');
});

test('company and connector scopes survive identical demand, connector, question and thread IDs',async t=>{
  const h=await setup(t);
  const west={...h.apps[0],company:'west',token:crypto.randomUUID()};
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,west]);
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟公司','-',1)")]);
  await h.save(h.row,'west');
  await json(h.call('/api/agent/v1/connectors',{connector:west.id,generation:'',enabled:true},h.actor,'west'));
  const client=projectClient({...west,url:origin},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const commandId='same-decision';
  for(const [company,provider,value] of [['default',h.provider,3],['west',client,41]]){
    const receipt=await h.submit({qualityChecks:[check('review',value)]},provider);
    await h.command({op:'capture',eventId:commandId,analysisReceipt:receipt.id,parts:[{kind:'decision',text:decision}]},h.actor,company);
  }
  await h.submit(approval);await h.tick(1);
  const read=()=>json(h.call(path,null,h.actor,'west'));
  assert.deepEqual((await read()).items,[]);
  await h.submit(approval,client);await h.tick(1);
  const [x]=(await events(h)).items,[y]=(await read()).items;
  assert.equal(x.evidence.comparison.changes[0].before,3);assert.equal(y.evidence.comparison.changes[0].before,41);
  assert.notEqual(x.evidence.comparison.original.id,y.evidence.comparison.original.id);
  await json(h.call(path,command(x,'ignore'),h.actor,'west'),409);
  await json(h.call(path,{...command(y,'acknowledge'),receipt:x.evidence.comparison.latest.id},h.actor,'west'),409);
  const route='/api/agent/v1/projects/1/decision-review?thread='+commandId+'&version=1';
  assert.equal((await json(h.call(route,null,h.actor,'west'))).comparison.changes[0].before,41);
});

test('disabled background scans leave linked facts readable without advertising a reminder or mutating the inbox',async t=>{
  const h=await setup(t,{env:{FLOWDESK_REVIEW_INTERVAL_MS:'0'}});
  const [n]=await h.capture(await h.submit());await h.submit(approval);
  assert.deepEqual(await tickProjectReviews(h.db,h.env),{examined:0,created:0,errors:0});
  const questions='/api/agent/v1/analysis-results?view=questions&demandId=1';
  assert.equal((await json(h.call(questions))).reviewEnabled,false);
  assert.equal((await h.inspector.questions('1')).reviewEnabled,undefined);
  assert.equal((await h.read(n)).comparison.state,'changed');
  assert.equal((await events(h)).enabled,false);
  h.env.FLOWDESK_REVIEW_INTERVAL_MS='1000';
  assert.equal((await json(h.call(questions))).reviewEnabled,true);
  await h.tick(1);
});

test('two Node processes may observe the same decision and evidence, but persist a single event',{timeout:25000},async t=>{
  const h=await setup(t),[n]=await h.capture(await h.submit());
  const head=await h.submit(approval);
  assert.equal(h.sql('SELECT * FROM project_review_signals').length,1);
  await concurrentReviewPasses(t,h);
  assert.deepEqual(h.sql('SELECT * FROM project_review_signals'),[]);
  h.restart();await h.tick();
  const {items}=await events(h);
  assert.equal(items.length,1);
  assert.equal(items[0].note.id,n.id);
  assert.equal(items[0].evidence.comparison.latest.id,head.id);
});

test('unchanged linked decisions cannot crowd an explicit three-day watch out of the first maintenance pass',async t=>{
  const h=await setup(t,{row:experiment({did:false})});
  const a=await h.submit();
  for(let i=0;i<18;i++)await h.capture(a,undefined,undefined,'继续观察样例 '+i);
  await h.submit({...approval,question:{id:'unrelated',label:'另一个问题'}});
  const [,step]=await h.capture(a,'满三个完整日后再提醒我复核');
  const stats=await tickProjectReviews(h.db,h.env);
  assert.equal(stats.errors,0);
  assert.equal(stats.examined,1);
  assert.equal(stats.created,1);
  const {items:[event]}=await events(h);
  assert.equal(event.note.id,step.id);
  assert.equal(event.evidence.coverage.pairedDays,3);
});

test('a legacy linked decision respects explicit silence and time conditions without rewriting the original journal',async t=>{
  const h=await setup(t),a=await h.submit();
  const [active]=await h.capture(a);
  await h.capture(a,null,undefined,'暂不放量，不用提醒我');
  await h.capture(a,'不提醒');
  await h.capture(a,null,undefined,'等满三个完整日再提醒我');
  // Simulate the previous capture schema, before watchChanges was available.
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_remove(payload,'$.watchChanges')")]);
  const original=h.sql('SELECT seq,payload FROM project_memory ORDER BY seq');
  await h.submit(approval);
  h.restart();await h.tick(1);
  assert.deepEqual((await events(h)).items.map(e=>e.note.id),[active.id]);
  assert.deepEqual(h.sql('SELECT seq,payload FROM project_memory ORDER BY seq'),original);
});

test('multi-arm direction changes keep the actual pair, cap the projection and keep both source receipts',async t=>{
  const h=await setup(t,{row:experiment({arms:4,did:false})});
  const facts=(a,b)=>['first','second'].map(key=>({...metric(a,b),key,
    values:{'arm-1':a,'arm-2':b,'arm-3':b,'arm-4':b}}));
  const first=await h.submit({...open,facts:facts(0,5)}),[n]=await h.capture(first);
  const next=await h.submit({...open,facts:facts(6,5)});
  await h.tick(1);
  const c=(await h.read(n)).comparison;
  assert.equal(c.original.id,first.id);assert.equal(c.latest.id,next.id);
  assert.equal(c.changes.length,4);assert.equal(c.moreChanges,2);
  assert.deepEqual(c.changes.slice(0,3).map(x=>x.armIds[1]),['arm-2','arm-3','arm-4']);
  assert.deepEqual((await events(h)).items[0].evidence.comparison,c);
});

test('an intermediate reversal survives a second receipt before the first pass; only the latest result can be acknowledged',async t=>{
  const h=await setup(t),a=await h.submit(open),[n]=await h.capture(a);
  const b=await h.submit({...open,facts:[metric(20,12)]});
  const c=await h.submit({...open,facts:[metric(21,27)]});
  const live=await h.read(n);
  assert.equal(live.comparison.state,'unchanged');
  assert.equal(live.comparison.latest.id,c.id);
  assert.equal(live.intermediate?.original.id,a.id);
  assert.equal(live.intermediate?.latest.id,b.id);
  assert.deepEqual(live.intermediate.changes[0].after,[20,12]);
  assert.deepEqual((await events(h)).items,[]);
  h.restart();
  await concurrentReviewPasses(t,h);
  h.restart();await h.tick();
  const {items}=await events(h),[event]=items;
  assert.equal(items.length,1);
  assert.equal(event.evidence.intermediate,true);
  assert.equal(event.evidence.newer,true);
  assert.deepEqual(event.evidence.comparison,live.intermediate);
  const ui={esc:String};
  for(const name of ['project-brief','project-reviews'])
    runInNewContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ui);
  const proof=ui.ProjectReviews.proof(event);
  assert.match(proof,/中间结果[\s\S]*对比分析/);
  assert.doesNotMatch(proof,/触发后又有更新/);
  assert.doesNotMatch(JSON.stringify([live,event]),/opaque-job|fixture-sid|originalSeq|triggerSeq|headSeq|不进入提醒|推断内容/);
  assert.doesNotMatch(h.sql('SELECT evidence FROM project_review_events')[0].evidence,/线索|实际|暂缓|fixture|推断/);
  const ack=receipt=>h.call(path,{...command(event,'acknowledge'),receipt});
  await json(ack(b.id),409);
  const d=await h.submit({...open,facts:[metric(20,35)]});
  await json(ack(c.id),409);
  await json(ack(d.id));
  await h.submit({...open,facts:[metric(20,13)]});
  h.restart();await h.tick();
  const verified=await events(h);
  assert.equal(verified.items.length,1);
  assert.equal(verified.items[0].reviewedReceipt,d.id);
  assert.equal(verified.items[0].disposition,'reviewed');
  assert.equal(verified.items[0].evidence.comparison.latest.id,b.id);
  assert.equal((await json(h.call(path+'&summary=1'))).pending,0);
  const {generation}=(await json(h.call('/api/agent/v1/connectors'))).connectors.find(c=>c.id==='writer');
  await json(h.call('/api/agent/v1/connectors',{connector:'writer',generation,enabled:false}));
  await assert.rejects(h.read(n),{status:404});
  assert.deepEqual((await events(h)).items,[]);
});

test('a transient quality failure is retained across scan pages and a later success never erases its receipt',async t=>{
  const h=await setup(t),a=await h.submit(approval),[n]=await h.capture(a);
  const bad=await h.submit({qualityChecks:[check('review',8)]});
  // A provisional reversal with an unknown check survives the cheap SQL
  // screen, but must fail the detailed comparison over more than one page.
  for(let i=0;i<24;i++)await h.submit({qualityChecks:[check('unknown',null)],facts:[metric(22,1)]});
  const final=await h.submit(approval);
  await h.tick(1);
  const [event]=(await events(h)).items;
  assert.equal(event.evidence.comparison.latest.id,bad.id);
  assert.equal(event.evidence.comparison.changes[0].to,'review');
  assert.equal((await h.read(n)).comparison.latest.id,final.id);
  await json(h.call(path,command(event,'ignore')));
  await h.tick();h.restart();await h.tick();
  assert.equal((await events(h)).items[0].disposition,'ignored');
});

test('incompatible, extended, incomplete, delayed and unrelated receipts are not intermediate reversals',async t=>{
  const h=await setup(t),a=await h.submit(e=>({...approval,scope:scoped(e,{endDate:day(6)})})),[n]=await h.capture(a);
  const short=e=>scoped(e,{endDate:day(6)});
  const flipped={...approval,facts:[metric(20,5)]};
  await h.submit(flipped);
  await h.submit(e=>({...flipped,scope:short(e),generatedAt:new Date(Date.now()-86400000).toISOString()}));
  await h.submit(e=>({...flipped,scope:short(e),question:{id:'separate',label:'另一问题'}}));
  await h.submit(e=>({...flipped,scope:short(e),skill:{id:'leads',version:'1.3'}}));
  await h.submit(e=>({...flipped,scope:short(e),facts:[metric(20,5,{unit:'条'})]}));
  await h.submit(e=>({...flipped,scope:{...short(e),excludedDates:[day(5)]}}));
  await h.submit(e=>({...flipped,scope:short(e),qualityChecks:[check('unknown',null)]}));
  await h.submit(e=>({...flipped,scope:{...short(e),coveredDates:[day(5)]},limitations:['仅一天'],
    provenance:{provider:'fixture',jobRef:'opaque-job',coverage:'partial',dataThrough:day(5)}}));
  await h.submit(e=>({...approval,scope:short(e)}));
  const current=await h.read(n);
  assert.equal(current.comparison.state,'unchanged');
  assert.equal(current.intermediate,undefined);
  await h.tick();
  assert.deepEqual((await events(h)).items,[]);
});

test('a newer head before an intermediate-risk insert invalidates the original scan',async t=>{
  const h=await setup(t),a=await h.submit(open);
  await h.capture(a);
  const b=await h.submit({...open,facts:[metric(19,1)]});
  await h.submit(open);
  const batch=h.db.batch;
  let race=false;
  h.db.batch=async list=>{
    if(list.some(x=>x.sql.includes('INSERT INTO project_review_events'))){
      race=true;h.db.batch=batch;
      await h.submit(pending);
    }
    return batch(list);
  };
  await h.tick();
  assert.equal(race,true);
  assert.deepEqual((await events(h)).items,[]);
  await h.tick(1);
  assert.equal((await events(h)).items[0].evidence.comparison.latest.id,b.id);
});

test('a late risk between already-read receipts invalidates a negative scan without replacing the head',async t=>{
  const h=await setup(t);
  const start=Date.now()-10000;
  const send=(at,x,y)=>h.submit({...open,generatedAt:new Date(start+at).toISOString(),facts:[metric(x,y)]});
  const first=await send(100,20,10),[note]=await h.capture(first);
  const current=await send(300,24,12);
  for(let i=0;i<2;i++){
    await h.tick();
    assert.equal((await h.read(note)).intermediate,undefined);
  }
  const late=await send(200,15,19);
  await h.tick(1);
  const result=await h.read(note);
  assert.equal(result.comparison.latest.id,current.id);
  assert.equal(result.intermediate.latest.id,late.id);
  const [event]=(await events(h)).items;
  assert.equal(event.evidence.comparison.latest.id,late.id);
  assert.equal(event.evidence.intermediate,true);
});

test('four improvements cannot hide a later failed check in either the inbox title or an intermediate revision',async t=>{
  const h=await setup(t);
  const batch=reverse=>({qualityChecks:Array.from({length:5},(_,i)=>{
    const pass=i===4?!reverse:reverse;
    return {...check(pass?'ok':'review',pass?0:1),key:'check-'+i,label:'核查 '+i};
  })});
  const prior=await h.submit(batch(false)),[note]=await h.capture(prior);
  const risk=await h.submit(batch(true));
  const {comparison}=await h.read(note);
  assert.equal(comparison.changes[0].key,'check-4');assert.equal(comparison.changes[0].to,'review');
  assert.equal(comparison.changes.length,4);assert.equal(comparison.moreChanges,1);
  await h.submit(batch(false));
  const live=await h.read(note);
  assert.equal(live.comparison.state,'incomplete');
  assert.equal(live.intermediate?.latest.id,risk.id);
  await h.tick(1);h.restart();await h.tick();
  const {items:[event]}=await events(h);
  assert.equal(event.evidence.intermediate,true);
  assert.deepEqual(event.evidence.comparison,comparison);
});

test('trace links only the same capture and same question, distinguishes latest recovery from an intervening risk',async t=>{
  const h=await setup(t,{trace:true,row:experiment({did:false})});
  const a=await h.submit(approval);
  const [d,n]=await h.capture(a,'等够三天再看',undefined,'先不放量');
  const read=opt=>h.inspector.reviewTrace('1',opt);
  const first=await read();
  assert.equal(first.state,'ready');assert.equal(first.selected.decision.id,d.id);
  assert.equal(first.analysis.state,'linked');assert.equal(first.analysis.comparison.state,'waiting');
  assert.equal(first.analysis.comparison.original.id,a.id);assert.equal(first.analysis.comparison.latest.id,a.id);
  assert.equal(first.records.state,'not_requested');
  assert.doesNotMatch(JSON.stringify(first),/先不放量|等够三天再看|推断内容|不进入提醒|opaque-job|fixture-sid|originalSeq|triggerSeq|analysisId/);
  const pin={revision:first.revision,traceRevision:first.traceRevision,note:n};
  await h.submit({question:{id:'other',label:'另一题'}});
  assert.deepEqual(await read(pin),first);
  const risk=await h.submit();
  await assert.rejects(read(pin),{status:409});
  const changed=await read({revision:first.revision,note:n,notes:true});
  assert.equal(changed.records.state,'visible');
  assert.equal(changed.records.note.text,'等够三天再看');assert.equal(changed.records.decision.text,'先不放量');
  assert.doesNotMatch(changed.text,/先不放量|等够三天再看/);
  assert.equal(changed.analysis.comparison.latest.id,risk.id);
  assert.equal(changed.analysis.comparison.state,'changed');
  assert.equal(changed.analysis.comparison.gaps.length,1);
  assert.deepEqual(changed.draft.facts,first.draft.facts);
  assert.match(changed.draft.body,/有质量核查项转为需核对/);
  assert.match(changed.draft.body,/数据截至 2025-01-07/);
  assert.doesNotMatch(changed.draft.body,/先不放量|等够三天|未关联|推断内容|opaque-job/);
  const latest=await h.submit(approval);
  const back=await read({revision:first.revision});
  assert.equal(back.analysis.comparison.latest.id,latest.id);
  assert.equal(back.analysis.comparison.state,'unchanged');
  assert.equal(back.analysis.intermediate.latest.id,risk.id);
  assert.equal(back.analysis.intermediate.state,'changed');
  assert.match(back.text,/期间曾出现/);assert.match(back.text,/与最新结果分开/);
  assert.equal(back.revision,first.revision);assert.notEqual(back.traceRevision,first.traceRevision);
  const proof={revision:back.revision,traceRevision:back.traceRevision};
  h.restart();
  assert.deepEqual(await read(proof),back);
  await assert.rejects(read({...proof,notes:true}),{status:409});
  const pending=await h.submit({qualityChecks:[],facts:[],inferences:[],recommendations:[],limitations:['待产出'],
    provenance:{provider:'fixture',jobRef:'opaque-job',coverage:'pending',dataThrough:null}});
  const incomplete=await read();
  assert.equal(incomplete.analysis.comparison.latest.id,pending.id);
  assert.equal(incomplete.analysis.comparison.state,'incomplete');
  assert.equal(incomplete.analysis.intermediate.latest.id,risk.id);
  assert.match(incomplete.text,/不能沿用上次完整结果/);
  assert.match(incomplete.draft.body,/待产出 · 数据截止日未确认/);
  assert.match(incomplete.draft.body,/期间曾出现需要核对的变化/);
  assert.doesNotMatch(incomplete.draft.body,/有质量核查项转为需核对/);
  assert.equal((await events(h)).items.length,0);
});

test('trace rechecks the producer and watch as part of the final read, without leaking a revoked comparison',async t=>{
  const h=await setup(t,{trace:true,row:experiment({did:false})});
  const a=await h.submit();
  await h.capture(a,'等够三天再看',undefined,'先不放量');
  await h.submit(approval);
  const {revision}=await h.inspector.reviewTrace('1');
  const prepare=h.db.prepare;
  let revoked=false;
  h.db.prepare=sql=>{
    if(sql.startsWith('SELECT 1 WHERE EXISTS')&&sql.includes('p.seq=')&&sql.includes('prior.receipt=')){
      h.db.prepare=prepare;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='writer'")]);
      revoked=true;
    }
    return prepare(sql);
  };
  await assert.rejects(h.inspector.reviewTrace('1',{revision,notes:true}),{status:409});
  assert.ok(revoked);
  const reread=await h.inspector.reviewTrace('1',{revision,notes:true});
  assert.equal(reread.records.state,'visible');
  assert.equal(reread.analysis.state,'unavailable');
  assert.ok(!JSON.stringify(reread).includes(a.id));
  assert.equal(reread.draft.facts.pairedDays,3);
});

test('ordinary decision evidence never replaces the live DID comparison or removes a manual precondition',async t=>{
  const h=await setup(t,{trace:true,row:experiment()});
  const receipt=await h.submit(approval);
  const [,action]=await h.capture(receipt,'等干预后满三个完整日再复核',undefined,'先不放量');
  await h.capture(receipt,'等研发确认且干预后满三个完整日再复核',undefined,'先不放量');
  const inspect=opts=>h.inspector.reviewTrace('1',opts);
  const {revision,choices}=await inspect();
  const manual=choices.find(c=>c.status==='manual');
  await h.submit();
  const ready=await inspect({revision,note:action});
  const held=await inspect({revision,note:manual.note});
  for(const trace of [ready,held]){
    assert.equal(trace.analysis.method,'ordinary');
    assert.equal(trace.analysis.comparison.original.id,receipt.id);
    assert.equal(trace.analysis.comparison.state,'changed');
    assert.equal(trace.coverage.method,'did');
    assert.match(trace.text,/与当前 DID 的口径不同/);
  }
  assert.equal(ready.draft.facts.method,'did');
  assert.equal(ready.draft.facts.comparisons[0].effect,0);
  assert.doesNotMatch(JSON.stringify(ready.draft),/未关联|sid_macro_mean/);
  assert.match(ready.draft.body,/与当前 DID 的口径不同/);
  assert.match(ready.draft.body,/含研发确认/);
  assert.equal(held.state,'manual');assert.equal(held.draft,null);
});

const eligible=async(t,opts={})=>setup(t,{trace:true,row:experiment({did:false}),...opts});
const inbox=h=>projectClient({...h.apps[1],url:origin,reviewReader:'reviewer'},
  (u,o)=>agentApi(new Request(u,o),h.db,h.env));
const watch=async(h,receipt,text='等够三天再看')=>(await h.capture(receipt,text,undefined,'先不放量'))[1];

test('a risk in linked evidence reopens handled watches, invalidates old controls and never copies analysis data',async t=>{
  const h=await eligible(t),a=await h.submit(approval),n=await watch(h,a);
  const kit=inbox(h),first=await kit.reviewInbox({start:true});
  const basis={state:first.state,action:{...first.controls[0],op:'acknowledge'}};
  const closed=await Promise.all(['acknowledge','snooze','ignore'].map(op=>
    kit.reviewInbox({...basis,action:{...basis.action,op}})));
  const before=await kit.reviewDaily(),item=before.items[0];
  assert.equal(item.state,'ready');assert.equal(item.decisionReview,undefined);
  await h.submit({question:{id:'other',label:'另一题'}});
  await kit.reviewBrief({revision:before.revision});
  assert.equal((await kit.reviewDaily(before.checkpoint)).quiet,true);
  const b=await h.submit();
  const daily=await kit.reviewDaily(before.checkpoint);
  assert.equal(daily.changedCount,1);
  assert.equal(daily.currentRisks,1);
  const [risk]=daily.items;
  assert.equal(risk.priority,'risk');assert.equal(risk.state,'ready');
  assert.deepEqual(risk.evidence,item.evidence);
  assert.deepEqual(risk.reasons.map(r=>r.code),['condition_changed']);
  assert.equal(risk.revision,item.revision);
  assert.deepEqual(risk.decisionReview,{method:'ordinary',affected:1,signals:['quality'],
    examples:[{note:{id:n.id,version:n.version},signals:['quality']}]});
  assert.match(daily.text,/质量核查项转为需核对/);
  assert.doesNotMatch(JSON.stringify(daily),/先不放量|等够三天|fixture-sid|opaque-job|未关联|推断内容|有效线索"|不进入提醒/);
  for(const id of [a.id,b.id])assert.ok(!JSON.stringify(daily).includes(id));
  const pin={note:risk.decisionReview.examples[0].note,revision:risk.revision};
  assert.equal((await kit.reviewTrace('1',pin)).analysis.comparison.latest.id,b.id);
  await assert.rejects(kit.reviewInbox(basis),{cliCode:'INBOX_STALE'});
  await assert.rejects(kit.reviewBrief({revision:before.revision}),{status:409});
  for(const {state} of closed){
    const updated=await kit.reviewInbox({state});
    assert.equal(updated.freshCount,1);assert.equal(updated.totals.pending,1);
    assert.equal(updated.items[0].priority,'risk');
    assert.doesNotMatch(JSON.stringify(updated.state),/quality|fixture|先不放量|未关联/);
  }
  await h.submit();
  const repeat=await kit.reviewDaily(daily.checkpoint);
  assert.equal(repeat.currentRisks,1);assert.equal(repeat.changedCount,0);
  h.restart();
  assert.equal((await kit.reviewDaily(repeat.checkpoint)).quiet,true);
  assert.equal((await events(h)).items.length,0);
});

test('separate the latest pending or missing evidence from an intervening reversal, including for DID',async t=>{
  const h=await eligible(t,{row:experiment()}),kit=h.inspector;
  await watch(h,await h.submit(approval),'等干预后满三个完整日再复核');
  const before=await kit.reviewDaily();
  await h.submit({...approval,facts:[metric(18,12)]});
  const changed=await kit.reviewDaily(before.checkpoint);
  assert.equal(changed.currentRisks,1);
  assert.deepEqual(changed.items[0].decisionReview.signals,['ordering']);
  assert.equal(changed.items[0].method,'did');
  assert.deepEqual(changed.items[0].evidence,before.items[0].evidence);
  assert.match(changed.text,/与当前 DID 的口径不同/);
  await h.submit(approval);
  const back=await kit.reviewDaily(changed.checkpoint);
  assert.equal(back.currentRisks,0);
  assert.equal(back.items[0].priority,'recheck');
  assert.deepEqual(back.items[0].decisionReview.signals,['history']);
  assert.match(back.text,/期间曾出现/);
  let prior=back;
  for(const coverage of ['pending','no_data']){
    await h.submit({...pending,provenance:{...pending.provenance,coverage,dataThrough:coverage==='pending'?null:day(7)}});
    const now=await kit.reviewDaily(prior.checkpoint);
    assert.equal(now.currentRisks,0);
    assert.deepEqual(now.items[0].decisionReview.signals,[coverage,'history']);
    assert.match(now.text,coverage==='pending'?/待产出/:/已产出无数据/);
    assert.doesNotMatch(now.text,/组间高低次序反转/);
    prior=now;
  }
});

test('only ready same-capture watches contribute, even outside the latest example; manual and waiting watches do not',async t=>{
  const h=await eligible(t),kit=h.inspector,original=await h.submit(approval);
  await watch(h,original,'等满五个完整日再复核');
  await watch(h,original,'等研发确认且满三个完整日再复核');
  const before=await kit.reviewDaily();
  await h.submit();
  const held=await kit.reviewDaily(before.checkpoint);
  assert.equal(held.changedCount,0);assert.equal(held.currentRisks,0);
  const n=await watch(h,await h.submit(approval));
  for(let i=1;i<=4;i++)await h.capture(await h.submit({...approval,question:{id:'other',label:'另一题'}}),'等够三天再看',undefined,'先不放量');
  await h.submit();
  const [row]=(await kit.reviewBrief()).items;
  assert.equal(row.counts.ready,5);assert.equal(row.counts.waiting,1);assert.equal(row.counts.manual,1);
  assert.notEqual(row.examples.find(x=>x.status==='ready').note.id,n.id);
  assert.equal(row.decisionReview.affected,1);
  assert.equal(row.decisionReview.examples[0].note.id,n.id);
});

test('both grants and the current producer are required at delivery, including during a page read',async t=>{
  const h=await eligible(t,{extra:['project.analysis.read','project.memory.lookup'].map(a=>granted.filter(x=>x!==a))});
  await watch(h,await h.submit(approval));
  const before=await Promise.all(h.others.map(kit=>kit.reviewBrief({track:true})));
  await h.submit();
  for(const [i,kit] of h.others.entries())assert.deepEqual(await kit.reviewBrief({track:true}),before[i]);
  assert.equal((await h.inspector.reviewDaily()).currentRisks,1);
  const prepare=h.db.prepare;
  let pages=0;
  h.db.prepare=sql=>{
    if(sql.includes('WITH assigned AS MATERIALIZED')&&++pages===2){
      h.db.prepare=prepare;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='writer'")]);
    }
    return prepare(sql);
  };
  await assert.rejects(h.inspector.reviewBrief(),{status:409});
  assert.equal(pages,2);
  const [row]=(await h.inspector.reviewBrief()).items;
  assert.equal(row.state,'ready');assert.equal(row.decisionReview,undefined);
  await h.save({...h.row,visibility:'private'});
  assert.equal((await h.inspector.reviewDaily()).items.length,0);
});

test('a second risk and recovery between reads is distinct from replaying the last healthy status',async t=>{
  const h=await eligible(t),kit=inbox(h);
  await watch(h,await h.submit(approval));
  const first=await kit.reviewInbox({start:true});
  await h.submit();await h.submit(approval);
  const recovered=await kit.reviewInbox({state:first.state});
  assert.equal(recovered.freshCount,1);assert.equal(recovered.currentRisks,0);
  assert.deepEqual(recovered.items[0].decisionReview.signals,['history']);
  const seen=await kit.reviewInbox({state:recovered.state,action:{...recovered.controls[0],op:'acknowledge'}});
  await h.submit(approval);
  const still=await kit.reviewInbox({state:seen.state});
  assert.equal(still.totals.acknowledged,1);assert.equal(still.freshCount,0);
  await h.submit({...approval,facts:[metric(20,4)]});await h.submit(approval);
  const again=await kit.reviewInbox({state:still.state});
  assert.equal(again.freshCount,1);assert.equal(again.currentRisks,0);
  assert.deepEqual(again.items[0].decisionReview.signals,['history']);
  assert.equal((await kit.reviewInbox({state:again.state})).freshCount,0);
});

test('only approved same-topic evidence invalidates a continuation and it cannot survive a follow-up',async t=>{
  const h=await eligible(t),kit=h.inspector;
  // A separate reader can page through all six active projects.
  const reader={...h.apps[1],id:'directory',token:crypto.randomUUID(),demandIds:['1','2','3','4','5','6']};
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,reader]);
  await json(h.call('/api/agent/v1/connectors',{connector:reader.id,enabled:true,generation:''}));
  const batch=projectClient({...reader,url:origin},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  for(let id=2;id<=6;id++){
    await h.save({...h.row,id});
    await h.command({op:'capture',parts:ProjectSense.split('先不放量，等够三天再看')},h.actor,'default',id);
  }
  const n=await watch(h,await h.submit(approval));
  const page=await batch.reviewBrief(),next={page:page.next,revision:page.revision};
  assert.equal(page.next,2);
  await h.submit({skill:{id:'other',version:'1.2'}});
  assert.equal((await batch.reviewBrief(next)).items[0].demandId,'6');
  await h.submit();
  await assert.rejects(batch.reviewBrief(next),{status:409});
  assert.equal((await batch.reviewDaily()).currentRisks,1);
  const at='2025-01-10T01:00:00.000Z';
  const task={id:'done',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),meeting:'',status:'已处理',
    createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:n.id,version:n.version}};
  await h.write([{c:'feedback',k:task.id,v:task}]);
  assert.equal((await kit.reviewDaily()).currentCount,0);
  const remaining=await batch.reviewDaily();
  assert.equal(remaining.currentCount,5);assert.equal(remaining.currentRisks,0);
  await h.submit(approval);
  assert.equal((await batch.reviewDaily(remaining.checkpoint)).quiet,true);
});

test('only active current agreements can expose linked signals across identical company and project IDs',async t=>{
  const h=await eligible(t);
  const apps=h.apps.map(a=>({...a,company:'west',token:crypto.randomUUID()}));
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,...apps]);
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟公司','-',1)")]);
  await h.save(h.row,'west');
  for(const app of apps)await json(h.call('/api/agent/v1/connectors',{connector:app.id,generation:'',enabled:true},h.actor,'west'));
  const [provider,kit]=apps.map(a=>projectClient({...a,url:origin},(u,o)=>agentApi(new Request(u,o),h.db,h.env)));
  for(const [company,source] of [['default',h.provider],['west',provider]]){
    const receipt=await h.submit(approval,source);
    await h.command({op:'capture',eventId:'shared-decision',analysisReceipt:receipt.id,
      parts:[{kind:'decision',text:'继续观察'},{kind:'action',text:'等够三天再看'}]},h.actor,company);
  }
  const other=await h.inspector.reviewBrief({track:true});
  await h.submit({},provider);
  const daily=await kit.reviewDaily();
  assert.equal(daily.currentRisks,1);assert.equal(daily.company,'west');
  assert.deepEqual(await h.inspector.reviewBrief({track:true}),other);
  await h.command({op:'withdraw',id:'shared-decision',baseVersion:1},h.actor,'west');
  const after=await kit.reviewDaily(daily.checkpoint);
  assert.equal(after.currentRisks,0);assert.equal(after.items[0].decisionReview,undefined);
  assert.equal(after.items[0].state,'ready');
});

test('condition changes outside the three decision examples matter and malformed projections fail closed',async t=>{
  const h=await eligible(t),kit=h.inspector;
  const fields=i=>({question:{id:'issue-'+i,label:'问题 '+i}});
  for(let i=0;i<5;i++){
    await watch(h,await h.submit({...approval,...fields(i)}));
    await h.submit(fields(i));
  }
  const page=await kit.reviewBrief({track:true}),meta=page.items[0].decisionReview;
  assert.equal(meta.affected,5);assert.equal(meta.examples.length,3);
  const before=await kit.reviewDaily();
  const hidden=(await kit.reviewTrace('1')).choices.find(c=>!meta.examples.some(e=>e.note.id===c.note.id));
  const read=await kit.reviewTrace('1',{revision:page.items[0].revision,note:hidden.note});
  await h.submit({...approval,question:read.analysis.comparison.question,facts:[metric(17,5)]});
  const after=await kit.reviewDaily(before.checkpoint);
  assert.equal(after.changedCount,1);assert.equal(after.currentRisks,1);
  assert.deepEqual(new Set(after.items[0].decisionReview.signals),new Set(['quality','ordering']));
  const mock=projectClient({...h.apps[1],url:origin},()=>Response.json(page));
  for(const patch of [null,{...meta,method:'did'},{...meta,affected:6},{...meta,signals:['fake']},
    {...meta,examples:[...meta.examples.slice(1),meta.examples[2]]}]){
    page.items[0].decisionReview=patch;
    await assert.rejects(mock.reviewBrief({track:true}),/复核目录/);
  }
  delete page.items[0].decisionReview;
  assert.equal((await mock.reviewBrief({track:true})).items[0].state,'ready');
});

test('new scope, missing checks and a resolved issue stay separate from an active quality regression',async t=>{
  const h=await eligible(t),kit=h.inspector;
  await watch(h,await h.submit());
  const start=await kit.reviewDaily();
  await h.submit({...approval,skill:{id:'leads',version:'2.0'}});
  const changed=await kit.reviewDaily(start.checkpoint);
  assert.equal(changed.currentRisks,0);
  assert.deepEqual(changed.items[0].decisionReview.signals,['not_comparable']);
  await h.submit(open);
  const missing=await kit.reviewDaily(changed.checkpoint);
  assert.equal(missing.currentRisks,0);
  assert.deepEqual(missing.items[0].decisionReview.signals,['incomplete']);
  await h.submit(approval);
  const ok=await kit.reviewDaily(missing.checkpoint);
  assert.equal(ok.currentRisks,0);
  assert.deepEqual(ok.items[0].decisionReview.signals,['updated']);
  await h.save({...h.row,title:'仅改标题'});
  const title=await kit.reviewDaily(ok.checkpoint);
  assert.equal(title.quiet,true);
  await h.save({...h.row,analysisMetric:'deep'});
  const paused=await kit.reviewDaily(title.checkpoint);
  assert.equal(paused.items[0].counts.paused,1);
  assert.equal(paused.items[0].decisionReview,undefined);
  assert.equal(paused.items[0].evidence,null);
});

test('a late risk invalidates a pinned directory even when a newer healthy head stays in place',async t=>{
  const h=await eligible(t),kit=h.inspector;
  const past=seconds=>new Date(Date.now()-seconds*1000).toISOString();
  await watch(h,await h.submit({...approval,generatedAt:past(120)}));
  const latest=await h.submit({...approval,generatedAt:past(30)});
  const pin=await kit.reviewBrief(),first=await kit.reviewDaily();
  const middle=await h.submit({generatedAt:past(60)});
  await assert.rejects(kit.reviewBrief({revision:pin.revision}),{status:409});
  const day=await kit.reviewDaily(first.checkpoint);
  assert.equal(day.changedCount,1);assert.equal(day.currentRisks,0);
  assert.deepEqual(day.items[0].decisionReview.signals,['history']);
  const {analysis}=await kit.reviewTrace('1');
  assert.equal(analysis.intermediate.latest.id,middle.id);
  assert.equal(analysis.comparison.latest.id,latest.id);
});
