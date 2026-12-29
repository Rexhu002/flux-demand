import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,day,reviewHost,json} from './review-fixture.mjs';
import {historyFixture,owner,member} from './history-fixture.mjs';
import {workspaceClient} from '../adapters/workspace/client.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

const path='/api/workspace-threads';
function signed(h,company='default',actor=h.actor||owner,calls=[]){
  return workspaceClient({company,fetcher:(url,options)=>{
    if(options.body)calls.push(JSON.parse(options.body));
    return workbenchApi(new Request('https://local.example'+url,options),h.db,h.env,'',actor);
  }});
}
const total=h=>h.sql('SELECT count(*) n FROM workspace_threads')[0].n;
const first=({turns})=>turns[0].evidence;
const approved=(report,draft='本人意见，暂不放量')=>({report,draft,eventId:crypto.randomUUID()});

test('a private weekly draft survives restart with the exact DID evidence, independent prose and a live correction',async t=>{
  const h=reviewHost(t),calls=[],client=signed(h,'default',h.actor,calls);
  const row=experiment({arms:3,places:['卡片','列表']});
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected model or adapter call');});
  await h.save(row);
  const original=await json(h.call('/api/workspace'));
  const report=await client.analyzeExperiment({projectId:1,selection:{
    groups:['arm-3','arm-1'],placements:['卡片'],excluded:[day(6)]}});
  assert.equal(report.analysis.defaultAnalysis.coverage.pairedDays,3);
  assert.equal(report.analysis.selectedCoverage.pairedDays,2);
  assert.equal(report.analysis.selectedCoverage.baselineDays,3);
  assert.equal(total(h),0);
  const input=approved(report),saved=await client.saveAnalysisDraft(input);
  const {id}=saved;
  assert.equal(saved.replayed,false);
  assert.equal(saved.revision,1);
  assert.equal(total(h),1);
  assert.deepEqual(Object.keys(calls.at(-1)).sort(),
    ['asOf','dataVersion','draft','eventId','op','projectId','projectVersion','selection']);
  assert.deepEqual(await json(h.call('/api/workspace')),original);
  h.restart();
  const next=signed(h);
  const page=await next.listThreads({projectId:1});
  assert.deepEqual(page.items.map(i=>i.id),[id]);
  assert.match(page.items[0].title,/实验周报.*第 1 段.*DID.*探索/);
  assert.doesNotMatch(JSON.stringify(page),/本人意见|fixture-sid|dataVersion/);
  const opened=await next.resumeThread({id});
  assert.equal(opened.thread.work.draft,input.draft);
  assert.deepEqual(opened.thread.work.selection,report.selection);
  assert.equal(opened.turns[0].answer,null);
  assert.deepEqual(first(opened).analysis,report.analysis);
  assert.equal(first(opened).markdown,report.markdown);
  assert.equal(opened.live.draftCheck.state,'current');
  assert.doesNotMatch(JSON.stringify(opened),/fixture-sid/);
  const {prompt}=await next.preview({id,revision:1,question:'下一步呢',model:'demo',includeHistory:true});
  assert.deepEqual(prompt.history,[]);
  assert.doesNotMatch(JSON.stringify(prompt),/本人意见|实验周报|数据版本|配对|fixture-sid/);
  await next.updateThread({id,revision:1,work:{draft:'修正判断'}});
  row.sidDaily.find(d=>d.date===day(7)&&d.sid==='fixture-sid-2'&&d.placement==='卡片').spend=42;
  await h.save(row);
  const back=await next.resumeThread({id});
  assert.equal(back.live.draftCheck.state,'changed');
  assert.notEqual(back.live.analysis.dataVersion,report.analysis.dataVersion);
  assert.equal(back.live.draftCheck.markdown,(await next.analyzeExperiment({projectId:1,selection:report.selection})).markdown);
  assert.deepEqual(back.turns,opened.turns);
  assert.equal(back.thread.work.draft,'修正判断');
  assert.deepEqual(await next.saveAnalysisDraft(input),{id,revision:2,replayed:true});
  assert.equal((await next.resumeThread({id})).thread.work.draft,'修正判断');
  assert.equal(fetch.mock.callCount(),0);
});

test('saving a date-only selection keeps it exploratory, refuses stale scope and never trusts client numbers',async t=>{
  const h=reviewHost(t),calls=[],c=signed(h,'default',h.actor,calls),row=experiment({did:false});
  await h.save(row);
  const report=await c.analyzeExperiment({projectId:1,selection:{start:day(6),through:day(7)}});
  const forged=structuredClone(report);
  forged.markdown='用户提供的结论';
  forged.analysis.selectedCoverage.pairedDays=99;
  const {id}=await c.saveAnalysisDraft({report:forged,eventId:'dated'});
  const request=calls.at(-1);
  const stored=await c.resumeThread({id});
  assert.equal(stored.thread.work.draft,'');
  assert.equal(first(stored).markdown,report.markdown);
  assert.equal(first(stored).analysis.state,'exploratory');
  assert.match(stored.thread.title,/普通实验.*探索/);
  assert.equal(first(stored).analysis.selectedCoverage.pairedDays,2);
  const reject=(patch,status)=>json(h.call(path,{...request,eventId:'another',...patch}),status);
  for(const patch of [{selection:{projectId:1}},{markdown:'粘贴'},{analysis:report.analysis},{asOf:null},
    {draft:'a'.repeat(12001)},{selection:{...report.selection,projectId:2}},{eventId:''}])await reject(patch,400);
  for(const patch of [{dataVersion:'2'.repeat(64)},{asOf:day(1)},{selection:{...report.selection,start:day(5)}}])
    await reject(patch,409);
  await h.save({...row,title:'改名'});
  await reject({},409);
  assert.equal((await c.resumeThread({id})).live.draftCheck.state,'current');
  row.experimentArms[0].share=50;row.experimentArms[1].share=50;
  await h.save(row);
  const changed=await c.resumeThread({id});
  assert.equal(changed.live.draftCheck.state,'scope_changed');
  assert.equal(changed.live.draftCheck.markdown,undefined);
  assert.equal(total(h),1);
});

test('parallel saves and retried events cannot duplicate or rebind the original personal draft',async t=>{
  const h=reviewHost(t),a=signed(h),b=signed(h);
  await h.save(experiment({did:false}));
  const input=approved(await a.analyzeExperiment({projectId:1}));
  const results=await Promise.all([a.saveAnalysisDraft(input),b.saveAnalysisDraft(input)]);
  const {id}=results[0];
  assert.equal(results[1].id,id);
  assert.deepEqual(results.map(r=>r.replayed).sort(),[false,true]);
  await assert.rejects(a.saveAnalysisDraft({...input,draft:'换一份内容'}),{status:409});
  assert.equal(total(h),1);
  assert.equal(h.sql('SELECT * FROM workspace_turns').length,1);
  await a.note({id,revision:1,eventId:'second',question:'补一条个人笔记'});
  assert.equal((await a.resumeThread({id,limit:1})).live.draftCheck,undefined);
  assert.equal((await a.resumeThread({id,before:2,limit:1})).live.draftCheck.state,'current');
  await a.updateThread({id,revision:2,work:{selection:{projectId:1,excluded:[day(6)]}}});
  const changed=await a.resumeThread({id});
  assert.equal(changed.live.draftCheck.state,'scope_changed');
  assert.deepEqual(first(changed).selection,input.report.selection);
  await a.deleteThread({id,revision:3});
  assert.equal(h.sql('SELECT * FROM workspace_turns').length,0);
  assert.equal(total(h),0);
});

test('drafts remain private to the actor and company and disappear on project withdrawal',async t=>{
  const h=await historyFixture(t),row=experiment({did:false}),other={...owner,subject:'other'};
  const west=signed(h,'west'),east=signed(h);
  for(const company of ['default','west'])await h.save(row,company);
  const input=approved(await west.analyzeExperiment({projectId:1}));
  const {id}=await west.saveAnalysisDraft(input);
  assert.equal((await west.resumeThread({id})).live.draftCheck.state,'current');
  for(const c of [east,signed(h,'west',other)]){
    await assert.rejects(c.resumeThread({id}),{status:404});
    assert.deepEqual((await c.listThreads({projectId:1})).items,[]);
  }
  for(const who of [member,{...owner,kind:'service'}]){
    await assert.rejects(signed(h,'west',who).saveAnalysisDraft(input),{status:403});
    await assert.rejects(signed(h,'west',who).resumeThread({id}),{status:403});
  }
  await h.save({...row,visibility:'private'},'west');
  await h.save({...row,visibility:'workspace'},'west');
  await assert.rejects(west.resumeThread({id}),{status:404});
  await assert.rejects(west.saveAnalysisDraft(input),{status:404});
  assert.deepEqual((await west.listThreads({projectId:1})).items,[]);
  assert.deepEqual((await west.listThreads({unavailable:true})).items,[{id,revision:1}]);
});

test('incomplete data stays a documented gap, not an empty result or a fresh comparison',async t=>{
  const h=reviewHost(t),c=signed(h);
  await h.save(experiment({last:6}));
  const report=await c.analyzeExperiment({projectId:1});
  const {id}=await c.saveAnalysisDraft(approved(report));
  const result=await c.resumeThread({id});
  assert.equal(result.live.draftCheck.state,'waiting');
  assert.equal(first(result).analysis.coverage.incomplete,true);
  await h.save(experiment());
  const ready=await c.resumeThread({id});
  assert.equal(ready.live.draftCheck.state,'changed');
  assert.deepEqual(first(ready),first(result));
});

test('adapter changes between the checked read and draft insert cannot leave a stale or empty draft',async t=>{
  const env={FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'演示取数',
    url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})};
  const h=reviewHost(t,{env}),c=signed(h);
  await h.save(experiment({did:false}));
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  await tickExperimentSources(h.db,h.env,async(url,options)=>
    Response.json(mockExperimentResult(JSON.parse(options.body),day(7),'groups')));
  const input=approved(await c.analyzeExperiment({projectId:1}));
  assert.equal(input.report.selection.source,'external');
  const batch=h.db.batch.bind(h.db);
  let intercepted=0;
  h.db.batch=statements=>{
    if(statements.some(s=>s.sql.includes('INSERT INTO workspace_threads'))&&!intercepted++){
      batch([h.db.prepare('UPDATE experiment_runs SET success=success+1')]);
    }
    return batch(statements);
  };
  await assert.rejects(c.saveAnalysisDraft(input),{status:409});
  assert.equal(intercepted,1);
  assert.equal(total(h),0);
  assert.equal(h.sql('SELECT * FROM workspace_turns').length,0);
  const current=await c.analyzeExperiment({projectId:1});
  const {id}=await c.saveAnalysisDraft(approved(current));
  assert.deepEqual(first(await c.resumeThread({id})).analysis,current.analysis);
});

test('a later experiment segment never inherits an old draft as its own result',async t=>{
  const h=reviewHost(t),c=signed(h),row=experiment({did:false});
  await h.save(row);
  const report=await c.analyzeExperiment({projectId:1});
  const {id}=await c.saveAnalysisDraft(approved(report));
  await h.save({...row,segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  const reopened=await c.resumeThread({id});
  assert.equal(reopened.live.projects[0].segment,2);
  assert.equal(first(reopened).selection.segment,1);
  assert.equal(first(reopened).markdown,report.markdown);
  assert.equal(reopened.live.draftCheck.state,'scope_changed');
  assert.equal(reopened.live.draftCheck.markdown,undefined);
});

test('a timed-out reply is recoverable without overwriting edits or dispatching a second write automatically',async t=>{
  const h=reviewHost(t),c=signed(h);
  await h.save(experiment({did:false}));
  const input=approved(await c.analyzeExperiment({projectId:1}));
  let calls=0;
  const interrupted=workspaceClient({fetcher:async(url,init)=>{
    calls++;
    const res=await workbenchApi(new Request('https://local.example'+url,init),h.db,h.env,'',h.actor);
    assert.equal(res.status,201);
    throw Error('connection lost');
  }});
  await assert.rejects(interrupted.saveAnalysisDraft(input),{code:'network_error'});
  assert.equal(calls,1);
  const [saved]=(await c.listThreads({projectId:1})).items;
  assert.match(saved.title,/普通实验.*默认/);
  assert.deepEqual(await c.saveAnalysisDraft(input),{id:saved.id,revision:1,replayed:true});
  assert.equal(total(h),1);
  const old=workspaceClient({fetcher:async()=>Response.json({thread:saved})});
  await assert.rejects(old.saveAnalysisDraft(input),{code:'invalid_response'});
});
