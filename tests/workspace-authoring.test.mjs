import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,doc,owner,member} from './history-fixture.mjs';
import {experiment,day} from './review-fixture.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

const route='/api/workspace-prds',analysis='/api/workspace-analysis',threads='/api/workspace-threads';
const list=route+'?projectId=1',document='/api/workspace-projects?view=document&projectId=1&id=plan&version=';
const preview=(change,source)=>({op:'preview',projectId:1,change,...(source?{source}:{})});
const confirm=(input,{approval})=>({...input,op:'apply',eventId:crypto.randomUUID(),approval,confirmed:true});
const append={id:'plan',operation:'append',version:1,text:'补充原型。'};
const row=h=>JSON.parse(h.select("select payload from workspace_records where collection='demands' and record_id='1'")[0].payload);

test('PRDs are ordinary project documents. Preview never writes and retries pin one exact edition',async t=>{
  const h=await historyFixture(t);
  const meeting={...doc,id:'meeting',kind:'会议纪要'};
  await h.save(project(1,{projectDocs:[doc,meeting]}));
  const find=await h.api(list+'&q='+encodeURIComponent('核对线索'));
  assert.deepEqual(find.items.map(i=>i.id),['plan']);
  const before=row(h),input=preview(append),p=await h.api(route,input);
  assert.deepEqual(row(h),before);
  assert.equal(p.preview.diff.addedLines,2);
  assert.equal(p.preview.version,2);
  const body=confirm(input,p);
  for(const extra of [{confirmed:false},{eventId:undefined},{approval:null},{state:'已结束'}])
    await h.api(route,{...body,...extra},400);
  await h.api(route,{...body,change:{...append,text:'加入额外要求'}},409);
  await h.api(route,{...body,approval:{...body.approval,at:'2000-01-01'}},409);
  await h.api(route,preview({...append,id:meeting.id}),404);
  await h.api(route,preview({...append,text:'[来源](#projects/9/docs/plan/v1)'}),400);
  const saved=await h.api(route,body);
  assert.equal(saved.version,2);
  assert.equal((await h.api(route,body)).replayed,true);
  assert.equal(row(h).logs.length,1);
  assert.deepEqual(row(h).projectDocs[1],meeting);
  assert.deepEqual(h.select('select revision from project_editions order by revision').map(r=>r.revision),[1,2]);
  await h.api(route,{...body,change:{...append,text:'不同要求'}},409);
  await h.api(route,{...body,eventId:'again'},409);
  const execute=async change=>{
    const request=preview(change);
    return h.api(route,confirm(request,await h.api(route,request)));
  };
  await execute({operation:'rename',id:'plan',version:2,title:'新版'});
  await execute({operation:'restore',id:'plan',version:3});
  assert.equal((await h.api(document+1)).document.text,doc.body);
  assert.equal((await h.api(document+4)).document.title,doc.title);
  await execute({operation:'archive',id:'plan',version:4});
  assert.equal((await h.api(list)).items[0].archived,true);
  await h.api(document+1,null,404);
  await execute({operation:'unarchive',id:'plan',version:4});
  assert.equal((await h.api(document+4)).document.text,p.preview.body);
  const make=preview({operation:'create',title:'二期',body:'提出假设',version:0});
  const proposal=await h.api(route,make);
  const answer=await h.api(route,confirm(make,proposal));
  assert.equal(answer.id,proposal.preview.id);
  assert.equal((await h.api(list)).items.length,2);
});

test('company, document policy, user and project rights are checked before preview, write and replay',async t=>{
  const h=await historyFixture(t);
  await h.save(project());
  await h.save(project(),'west');
  const request=preview(append);
  const body=confirm(request,await h.api(route,request));
  await h.api(list,null,403,'default',member);
  await h.api(analysis,{projectId:1},403,'default',member);
  await h.api(route,body,403,'default',member);
  await h.api(route,body,409,'west');
  await h.api(route,body,409,'default',{...owner,subject:'other'});
  h.env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  await h.api(route,body,403);
  await h.api(list,null,403);
  delete h.env.FLOWDESK_HISTORY_POLICY;
  h.env.companyPolicies=new Map([['default',{needsPrevious:true,decorate:p=>p,async validate(){throw Object.assign(Error('模拟保存限制'),{status:422});}}]]);
  await h.api(route,body,422);
  assert.equal(h.select('SELECT * FROM project_editions').length,0);
  delete h.env.companyPolicies;
  await h.api(route,body);
  await h.save(project(1,{...row(h),visibility:'private'}));
  await h.api(list,null,404);
  await h.api(route,body,404);
  await h.api(analysis,{projectId:1},404);
  await h.api(route,confirm(request,await h.api(route,request,200,'west')),200,'west');
  assert.equal((await h.api(document+2,null,200,'west')).document.text,doc.body+'\n\n'+append.text);
});

test('a concurrent project change invalidates the preview, even when only a different field changed',async t=>{
  const h=await historyFixture(t);
  await h.save(project());
  const input=preview(append),p=await h.api(route,input);
  await h.save(project(1,{title:'另一人已经编辑'}));
  await h.api(route,confirm(input,p),409);
  assert.equal(row(h).title,'另一人已经编辑');
  assert.equal(row(h).projectDocs[0].version,1);
  const current=await h.api(route,input);
  const responses=await Promise.all([1,2].map(async()=>h.api(route,confirm(input,current)).catch(error=>error.actual)));
  assert.equal(responses.filter(r=>r.ok).length,1);
  assert.ok(responses.includes(409));
  assert.equal(row(h).logs.length,1);
});

test('a confirmed personal turn changes one literal passage only. No model, prompt or history is called on apply',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://gateway.invalid/v1',ONE_API_KEY:'mock-key'}});
  await h.save(project(1,{projectDocs:[{...doc,body:doc.body+'\n未发送的说明'}]}));
  const calls=[];
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    calls.push(options.body);
    return Response.json(options.body?{choices:[{message:{content:'复核有效转化。'}}]}:{data:[{id:'one'}]});
  });
  const ref={id:'plan',projectId:1,version:1};
  const {thread}=await h.api(threads,{op:'create',work:{projectIds:[1],documents:[ref]}},201);
  const ask={id:thread.id,revision:1,question:'请精简这一行',model:'one',excerpt:{...ref,type:'document',lines:[1]}};
  const {token}=await h.api(threads,{op:'preview',...ask});
  assert.equal(calls.length,0);
  const {revision}=await h.api(threads,{op:'ask',...ask,token,eventId:'first'});
  const oldCount=calls.length;
  assert.doesNotMatch(JSON.stringify(calls),/未发送的说明/);
  const change={id:'plan',operation:'replace',version:1,before:doc.body};
  const source={type:'turn',threadId:thread.id,revision};
  const request=preview(change,source);
  await h.api(route,preview({...change,after:'篡改文字'},source),400);
  await h.api(route,preview(change,{...source,revision:1}),409);
  await h.api(route,request,404,'default',{...owner,subject:'other'});
  const result=await h.api(route,request);
  assert.equal(result.preview.body,'复核有效转化。\n未发送的说明');
  assert.equal(row(h).projectDocs[0].version,1);
  await h.api(route,confirm(request,result));
  assert.equal(row(h).projectDocs[0].assistant,'company');
  assert.doesNotMatch(JSON.stringify(row(h)),/请精简这一行|mock-key|threadId/);
  assert.equal(calls.length,oldCount);
  await h.api(route,preview({operation:'append',id:'plan',version:2},source),409);
});

test('a DID analysis preview and PRD preserve both scopes, observed days, original SID observations and project state',async t=>{
  const h=await historyFixture(t);
  const projectData={...experiment({places:['feed','search'],arms:3}),projectDocs:[doc]};
  await h.save(projectData);
  const selection={excluded:[day(6)],groups:['arm-1','arm-3'],placements:['feed']};
  const result=await h.api(analysis,{projectId:1,selection});
  const {markdown,analysis:a}=result;
  assert.equal(a.selectedCoverage.pairedDays,2);
  assert.equal(a.defaultAnalysis.coverage.pairedDays,3);
  assert.match(markdown,/探索性筛选/);
  assert.match(markdown,/DID/);
  assert.match(markdown,/arm-3/);
  assert.ok(markdown.includes(day(6)));
  assert.doesNotMatch(markdown,/fixture-sid|样例策略|100000/);
  const request=preview({id:'plan',operation:'append',version:1},{type:'analysis',selection});
  const proposal=await h.api(route,request);
  assert.ok(proposal.preview.body.endsWith(markdown));
  await h.api(route,confirm(request,proposal));
  const current=await h.api('/api/workspace');
  const saved=current.records.demands[0];
  assert.deepEqual(saved.sidDaily,projectData.sidDaily);
  assert.deepEqual(saved.experimentArms,projectData.experimentArms);
  assert.equal(saved.state,projectData.state);
  assert.equal(saved.projectDocs[0].assistant,'local');
  assert.ok(saved.projectDocs[0].body.endsWith(markdown));
  const again=await h.api(analysis,{projectId:1,selection:result.selection});
  assert.notEqual(again.projectVersion,result.projectVersion);
  assert.equal(again.analysis.dataVersion,a.dataVersion);
});

test('gaps permit read-only inspection but not a fabricated conclusion',async t=>{
  const h=await historyFixture(t);
  await h.save({...experiment({last:6}),projectDocs:[doc]});
  const result=await h.api(analysis,{projectId:1});
  assert.equal(result.analysis.summary,null);
  assert.match(result.markdown,/配对 2\/3 天/);
  await h.api(route,preview({id:'plan',operation:'append',version:1},{type:'analysis'}),409);
  await h.api(analysis,{projectId:1,selection:{metric:'wrong'}},400);
  await h.api(analysis,{projectId:1,selection:{segment:2}},400);
  await h.api(analysis,{projectId:1,summary:{}},400);
  await h.api(route,preview(append));
});

test('new external measurements invalidate an analysis proposal without changing demand version or calling the adapter',async t=>{
  const h=await historyFixture(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[
    {id:'mock',label:'模拟',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  await h.api('/api/experiment-data?view=settings',{source:'mock'});
  await tickExperimentSources(h.db,h.env,async(_,options)=>Response.json(mockExperimentResult(JSON.parse(options.body))));
  const request=preview({id:'plan',operation:'append',version:1},{type:'analysis'});
  const proposal=await h.api(route,request);
  assert.equal(proposal.evidence.type,'analysis');
  h.db.batch([h.db.prepare("UPDATE experiment_runs SET error='SOURCE_UNAVAILABLE',failures=1")]);
  await h.api(route,confirm(request,proposal),409);
  assert.equal(row(h).projectDocs[0].version,1);
});

test('a changed company primary metric prevents reuse of an older turn, including without an experiment',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_COMPANIES:JSON.stringify({west:{baseUrl:'https://gateway.invalid/v1',key:'mock-key'}})}});
  await h.save(project(),'west');
  t.mock.method(globalThis,'fetch',async(_,options)=>Response.json(options.body?
    {choices:[{message:{content:'关注主指标。'}}]}:{data:[{id:'one'}]}));
  const run=(path,body,status=200)=>h.api(path,body,status,'west');
  const {thread}=await run(threads,{op:'create',work:{projectIds:[1]}},201);
  const ask={id:thread.id,revision:1,question:'当前关注什么？',model:'one'};
  const {token}=await run(threads,{op:'preview',...ask});
  const {revision}=await run(threads,{op:'ask',...ask,token,eventId:'source'});
  const input=preview({operation:'append',id:'plan',version:1},{type:'turn',threadId:thread.id,revision});
  const proposal=await run(route,input);
  h.db.batch([h.db.prepare("UPDATE company_profiles SET markdown=?,version=version+1 WHERE id='west'")
    .bind('---\nprimary_metric: deep\n---')]);
  await run(route,input,409);
  await run(route,confirm(input,proposal),409);
});

test('an external refresh between final analysis and the document transaction aborts the entire edit',async t=>{
  const h=await historyFixture(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[
    {id:'mock',label:'模拟',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  await h.api('/api/experiment-data?view=settings',{source:'mock'});
  await tickExperimentSources(h.db,h.env,async(_,o)=>Response.json(mockExperimentResult(JSON.parse(o.body),day(7),'groups')));
  const input=preview({id:'plan',operation:'append',version:1},{type:'analysis'});
  const proposal=await h.api(route,input);
  let changed=false;
  h.env.companyPolicies=new Map([['default',{needsPrevious:true,decorate:p=>p,async validate(){
    if(!changed)h.db.batch([h.db.prepare('UPDATE experiment_runs SET success=success+1')]);
    changed=true;
    return ['projectDocs'];
  }}]]);
  await h.api(route,confirm(input,proposal),409);
  assert.ok(changed);
  assert.equal(row(h).projectDocs[0].version,1);
  assert.deepEqual(row(h).logs,[]);
  assert.equal(h.select('SELECT * FROM project_editions').length,0);
  delete h.env.companyPolicies;
  const renewed=await h.api(route,input);
  await h.api(route,confirm(input,renewed));
  assert.equal(row(h).projectDocs[0].version,2);
});
