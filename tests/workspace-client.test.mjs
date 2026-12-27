import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceClient,WorkspaceClientError} from '../adapters/workspace/client.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {historyFixture,owner,project,doc} from './history-fixture.mjs';

function signedIn({db,env},company='default',user=owner){
  return workspaceClient({company,fetcher:async(path,init)=>{
    assert.match(path,/^\/api\/workspace-(threads|files|projects|prds|analysis)\?/);
    assert.equal(init.mode,'same-origin');
    assert.equal(init.credentials,'same-origin');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    const url=new URL(path,'https://local.example');
    assert.deepEqual(url.searchParams.getAll('company'),[company]);
    return workbenchApi(new Request(url,init),db,env,'',user);
  }});
}

test('workspace client restores the original file, native document and scratch work in a new session',async t=>{
  const h=await historyFixture(t),first=signedIn(h);
  const title='排序 #1 &company=west';
  await h.save(project(1,{title}));
  assert.equal((await first.listProjects({q:title,mine:false})).items[0].title,title);
  const [entry]=(await first.listDocuments({projectId:1})).items;
  assert.equal((await first.readDocument(entry)).document.text,doc.body);
  const {file}=await first.saveFile({name:'日会.md',kind:'draft',text:'草稿一'});
  const ref={id:file.id,version:file.version};
  const {thread}=await first.createThread({work:{projectIds:[1],files:[ref],
    documents:[{projectId:entry.projectId,id:entry.id,version:entry.version}],draft:'核对线索'}});
  const {id}=thread;
  const updated=await first.updateThread({id,revision:thread.revision,title:'推荐实验',pinned:true,work:{nextStep:'周三查水位'}});
  const message={id,revision:updated.thread.revision,eventId:'take-note',question:'保留这次筛选'};
  const note=await first.note(message);
  assert.equal(note.turn.answer,null);
  assert.equal((await first.note(message)).replayed,true);
  await first.saveFile({id:file.id,baseVersion:file.version,name:'日会.md',kind:'draft',text:'草稿二'});
  const second=signedIn(h);
  const resumed=await second.resumeThread({id});
  assert.equal(resumed.live.documents[0].state,'current');
  assert.equal(resumed.live.files[0].state,'updated');
  assert.equal(resumed.thread.work.draft,'核对线索');
  assert.equal(resumed.thread.work.nextStep,'周三查水位');
  assert.equal(resumed.turns.length,1);
  assert.equal(resumed.thread.pinned,true);
  assert.equal((await second.listThreads({projectId:1,q:'这次筛选'})).items[0].id,id);
  assert.deepEqual((await second.listFiles({id:file.id})).files.map(f=>f.version),[2,1]);
  assert.equal((await second.readFile(file)).file.text,'草稿一');
  assert.equal(await (await second.downloadFile(ref)).text(),'草稿一');
  for(const other of [signedIn(h,'west'),signedIn(h,'default',{...owner,subject:'another-owner'})]){
    assert.deepEqual((await other.listThreads()).items,[]);
    await assert.rejects(other.resumeThread({id}),{status:404});
    await assert.rejects(other.readFile(file),{status:404});
  }
  await assert.rejects(second.updateThread({id,revision:thread.revision,title:'过期'}),{status:409,code:'http_error'});
  const archived=await second.updateThread({id,revision:note.revision,archived:true});
  assert.deepEqual((await second.listThreads()).items,[]);
  assert.equal((await second.listThreads({archived:true})).items[0].id,id);
  assert.deepEqual(await second.deleteThread({id,revision:archived.thread.revision}),{deleted:true});
  assert.equal((await second.listFiles({q:'日会'})).total,1);
  await assert.rejects(second.deleteFile({id:file.id,baseVersion:1}),{status:409});
  assert.deepEqual(await second.deleteFile({id:file.id,baseVersion:2}),{deleted:true});
});

test('workspace client sends a model request only after a matching preview and replays the answer by event',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  const c=signedIn(h);
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls++;
    if(url==='https://model.example/models')return Response.json({data:[{id:'demo'}]});
    assert.equal(url,'https://model.example/chat/completions');
    assert.equal(JSON.parse(init.body).model,'demo');
    return Response.json({choices:[{message:{content:'模拟建议'}}]});
  });
  const {thread:{id,revision}}=await c.createThread({work:{nextStep:'待核对线索'}});
  const question={id,revision,question:'请总结',model:'demo'};
  assert.equal((await c.preview(question)).prompt.context.userNextStep,undefined);
  const req={...question,includeNextStep:true};
  const {prompt,token}=await c.preview(req);
  assert.equal(prompt.question,req.question);
  assert.equal(prompt.context.userNextStep,'待核对线索');
  await assert.rejects(c.ask(req),WorkspaceClientError);
  await assert.rejects(c.ask({...req,question:'另一问',token,eventId:'bad'}),{status:409});
  assert.equal(calls,0);
  const ask={...req,token,eventId:'confirmed'};
  const result=await c.ask(ask);
  assert.equal(result.replayed,false);
  assert.equal(result.turn.answer,'模拟建议');
  assert.equal((await c.ask(ask)).replayed,true);
  assert.equal((await c.resumeThread({id})).turns.length,1);
  const fresh=await signedIn(h).preview({...question,revision:result.revision,includeHistory:true});
  assert.equal(fresh.prompt.context.userNextStep,undefined);
  assert.deepEqual(fresh.prompt.history,[]);
  assert.equal(calls,2);
});

test('workspace client blocks action and space overrides, does not retain or replay failed calls',async()=>{
  let attempts=0;
  const c=workspaceClient({fetcher:async()=>{
    attempts++;
    if(attempts===1)throw Error('sensitive upstream details');
    return new Response('<html>login</html>',{status:200,headers:{'content-type':'text/html'}});
  }});
  await assert.rejects(c.listThreads({company:'west'}),{code:'invalid_input'});
  await assert.rejects(c.createThread({op:'delete'}),{code:'invalid_input'});
  await assert.rejects(c.readFile({id:'missing-version'}),{code:'invalid_input'});
  assert.equal(attempts,0);
  await assert.rejects(c.createThread(),err=>err instanceof WorkspaceClientError&&err.code==='network_error'&&
    err.status===0&&!err.message.includes('sensitive'));
  assert.equal(attempts,1);
  await assert.rejects(c.listProjects(),{code:'invalid_response',status:200});
  assert.equal(attempts,2);
});

test('workspace client keeps experiment analysis read-only and never infers PRD confirmation',async()=>{
  const calls=[];
  const c=workspaceClient({company:'west',fetcher:async(path,{method,body})=>{
    calls.push([path,method,body&&JSON.parse(body)]);
    return Response.json({});
  }});
  const projectId=7,selection={excluded:['2025-09-01']};
  const proposal={projectId,change:{operation:'append',id:'plan',version:1},source:{type:'analysis',selection}};
  const apply={...proposal,approval:{token:'preview'},confirmed:true,eventId:'one-edit'};
  await assert.rejects(c.listPrds({projectId,company:'other'}),{code:'invalid_input'});
  await assert.rejects(c.analyzeExperiment({projectId,op:'apply'}),{code:'invalid_input'});
  await assert.rejects(c.previewPrd(apply),{code:'invalid_input'});
  for(const change of [{confirmed:undefined},{confirmed:'true'},{confirmed:false},{approval:undefined},{eventId:''},{op:'preview'}])
    await assert.rejects(c.applyPrd({...apply,...change}),{code:'invalid_input'});
  assert.equal(calls.length,0);
  await c.listPrds({projectId,q:'A&B'});
  await c.analyzeExperiment({projectId,selection});
  await c.previewPrd(proposal);
  assert.equal(calls.length,3);
  await c.applyPrd(apply);
  assert.deepEqual(calls,[
    ['/api/workspace-prds?company=west&projectId=7&q=A%26B','GET',undefined],
    ['/api/workspace-analysis?company=west','POST',{projectId,selection}],
    ['/api/workspace-prds?company=west','POST',{op:'preview',...proposal}],
    ['/api/workspace-prds?company=west','POST',{op:'apply',...apply}]
  ]);
});

test('workspace PRD history, comparisons and refreshable references are separate read-only requests',async()=>{
  const calls=[];
  const c=workspaceClient({company:'west',fetcher:async(path,{method,body})=>{
    calls.push([path,method,body]);
    return Response.json({});
  }});
  const plan={projectId:7,id:'plan'};
  await assert.rejects(c.listPrdVersions({...plan,view:'analyses'}),{code:'invalid_input'});
  await assert.rejects(c.listPrdVersions({...plan,before:0}),{code:'invalid_input'});
  await assert.rejects(c.comparePrdVersions({...plan,from:2}),{code:'invalid_input'});
  await assert.rejects(c.listPrdAnalyses({...plan,op:'apply'}),{code:'invalid_input'});
  assert.equal(calls.length,0);
  await c.listPrdVersions({...plan,limit:2,before:5});
  await c.comparePrdVersions({...plan,from:1,to:3});
  await c.listPrdAnalyses(plan);
  assert.deepEqual(calls,[
    ['/api/workspace-prds?company=west&view=versions&projectId=7&id=plan&limit=2&before=5','GET',undefined],
    ['/api/workspace-prds?company=west&view=compare&projectId=7&id=plan&from=1&to=3','GET',undefined],
    ['/api/workspace-prds?company=west&view=analyses&projectId=7&id=plan','GET',undefined]
  ]);
});

test('a rewrite turn sends a single line pointer only, without mixing excerpts, drafts or history',async()=>{
  const calls=[];
  const c=workspaceClient({fetcher:async(path,{body})=>{
    calls.push(JSON.parse(body));
    return Response.json({});
  }});
  const rewrite={projectId:7,id:'plan',version:2,line:4};
  const turn={id:'thread',revision:1,model:'sample',question:'改写',rewrite};
  for(const bad of [{includeDraft:true},{includeNextStep:true},{includeAnalysis:true},{includeHistory:true},
    {excerpt:{type:'document'}},{rewrite:{...rewrite,text:'原文'}},{rewrite:{...rewrite,line:[4,5]}}])
    await assert.rejects(c.preview({...turn,...bad}),{code:'invalid_input'});
  assert.equal(calls.length,0);
  await c.preview(turn);
  const confirmed={...turn,token:'preview',eventId:'one-rewrite'};
  await c.ask(confirmed);
  assert.deepEqual(calls,[{op:'preview',...turn},{op:'ask',...confirmed}]);
});

test('opening needs a fresh matching approval and never falls back to creating a blank thread',async t=>{
  const h=await historyFixture(t),ws=signedIn(h);
  const input={title:'复核',work:{draft:'个人记录'},model:'example',question:'列出缺口'};
  const {approval}=await ws.previewFirst(input);
  assert.deepEqual((await ws.listThreads()).items,[]);
  for(const invalid of [{...input,includeHistory:true},{...input,id:approval.id,revision:1}])
    await assert.rejects(ws.previewFirst(invalid),{code:'invalid_input'});
  for(const bad of [{}, {approval},{approval:{...approval,extra:true},eventId:'x'}])
    await assert.rejects(ws.askFirst({...input,...bad}),{code:'invalid_input'});
  await assert.rejects(ws.askFirst({...input,approval,eventId:'e1'}),{status:503});
  assert.deepEqual((await ws.listThreads()).items,[]);
  const ops=[];
  const older=workspaceClient({fetcher:async(path,options)=>{
    ops.push(JSON.parse(options.body).op);
    return Response.json({prompt:{},token:'legacy'});
  }});
  await assert.rejects(older.previewFirst(input),{code:'invalid_response'});
  assert.deepEqual(ops,['preview']);
});
