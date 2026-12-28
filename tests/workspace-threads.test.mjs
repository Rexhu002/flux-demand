import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,doc,owner,member} from './history-fixture.mjs';
import {reviewHost,reviewRoster,experiment,day,json} from './review-fixture.mjs';
import {workbenchApi} from '../server/member-access.mjs';

const path='/api/workspace-threads',files='/api/workspace-files';
const configured={ONE_API_BASE_URL:'https://gateway.invalid/v1',ONE_API_KEY:'mock-key'};
function gateway(t,hook=()=>{}){
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const request=options.body?JSON.parse(options.body):null;
    assert.equal(url,configured.ONE_API_BASE_URL+(request?'/chat/completions':'/models'));
    calls.push(request);
    await hook(request,calls);
    return Response.json(request?{choices:[{message:{content:'待核对草稿'+calls.length}}]}:{data:[{id:'one'},{id:'two'}]});
  });
  return calls;
}
async function setup(t,env=configured){
  const h=await historyFixture(t,{env});
  const call=(body,status=200,company,actor)=>h.api(path,body,status,company,actor);
  const read=(id,q='',status=200,company,actor)=>h.api(path+'?id='+id+q,null,status,company,actor);
  const create=async(work={},company,actor)=>(await call({op:'create',work},201,company,actor)).thread;
  const prepare=async(id,revision,extra={})=>{
    const input={id,revision,question:'继续上次的分析',model:'one',...extra};
    const preview=await call({op:'preview',...input});
    return {send:{op:'ask',...input,token:preview.token,eventId:crypto.randomUUID()},preview};
  };
  return {...h,call,read,create,prepare};
}
test('a human resumes pinned documents, files, draft, conditions and turns after restart without changing the workspace',async t=>{
  const h=reviewHost(t),row=experiment({last:6});
  await h.save({...row,projectDocs:[doc]});
  const original=await json(h.call('/api/workspace'));
  const {file}=await json(h.call(files,{op:'save',name:'回顾.md',text:'昨日草稿',kind:'draft'}),201);
  const work={projectIds:[1],documents:[{projectId:1,id:'plan',version:1}],files:[{id:file.id,version:1}],
    selection:{projectId:1,source:'workspace',method:'did'},draft:'私人日会稿',nextStep:'明日核对新增数据'};
  const {thread:{id}}=await json(h.call(path,{op:'create',work}),201);
  const note={op:'note',id,revision:1,eventId:'first',question:'推迟放量'};
  await json(h.call(path,note));
  assert.equal((await json(h.call(path,note))).replayed,true);
  await json(h.call(files,{op:'save',id:file.id,baseVersion:1,name:'回顾.md',text:'第二版'}),201);
  h.restart();
  const result=await json(h.call(path+'?id='+id));
  assert.equal(result.live.files[0].state,'updated');
  assert.equal(result.live.files[0].version,1);
  assert.equal(result.live.documents[0].state,'current');
  assert.equal(result.live.analysis.coverage.baselineDays,3);
  assert.equal(result.live.analysis.coverage.pairedDays,2);
  assert.equal(result.thread.work.nextStep,work.nextStep);
  assert.equal(result.thread.work.draft,work.draft);
  assert.equal(result.turns[0].question,note.question);
  assert.doesNotMatch(JSON.stringify(result),/昨日草稿|第二版|按素材核对线索/);
  assert.deepEqual(await json(h.call('/api/workspace')),original);
  await json(h.call(files,{op:'delete',id:file.id,baseVersion:2}));
  assert.equal((await json(h.call(path+'?id='+id))).live.files[0].state,'missing');
  await h.save({...experiment({last:7}),projectDocs:[doc]});
  const updated=await json(h.call(path+'?id='+id));
  assert.equal(updated.live.projects[0].changed,true);
  assert.equal(updated.live.analysis.coverage.pairedDays,3);
  const update={op:'update',id,revision:2,work:{projectIds:[1]}};
  await json(h.call(path,update),409);
  await json(h.call(path,{...update,work:{...update.work,selection:{...work.selection,excluded:[day(6)]}}}));
  const custom=await json(h.call(path+'?id='+id));
  assert.equal(custom.live.analysis.state,'exploratory');
  assert.equal(custom.live.analysis.coverage,undefined);
  assert.deepEqual(custom.turns[0].evidence.selection.excluded,[]);
  assert.deepEqual(custom.thread.work.selection.excluded,[day(6)]);
});
test('private histories support optimistic edits, stable turn paging, pinning, search, archive, restore and hard deletion',async t=>{
  const h=await setup(t);
  const {id}=await h.create();
  await h.call({op:'update',id,revision:1,title:'推荐卡',pinned:true,work:{draft:'跨天排查'}});
  await h.call({op:'update',id,revision:1,work:{draft:'过期覆盖'}},409);
  for(let n=2;n<6;n++){
    const note={op:'note',id,revision:n,eventId:'entry'+n,question:'排查%_'+n};
    await h.call(note);
    await h.call({...note,question:'修改'},409);
  }
  await h.create();
  const list=q=>h.api(path+'?'+q);
  assert.equal((await list('limit=1')).items[0].id,id);
  assert.equal((await list('q='+encodeURIComponent('排查%_4'))).items.length,1);
  assert.equal((await list('q=跨天')).items.length,1);
  const recent=await h.read(id,'&limit=2');
  assert.deepEqual(recent.turns.map(t=>t.revision),[5,6]);
  const previous=await h.read(id,'&limit=2&before='+recent.before);
  assert.deepEqual(previous.turns.map(t=>t.revision),[3,4]);
  assert.equal(previous.before,null);
  await h.call({op:'update',id,revision:6,archived:true});
  assert.deepEqual((await list('q=推荐卡')).items,[]);
  assert.equal((await list('archived=1')).items.length,1);
  await h.call({op:'note',id,revision:7,eventId:'later',question:'归档后新增'},409);
  await h.call({op:'update',id,revision:7,archived:false});
  await h.call({op:'delete',id,revision:8});
  assert.equal(h.select('SELECT count(*) n FROM workspace_turns')[0].n,0);
  await h.read(id,'',404);
});
test('cross-project discussions remain bound to all historical projects across private transitions and identifier reuse',async t=>{
  const h=await setup(t);
  for(const company of ['default','west']){
    await h.save(project(1,{visibility:'workspace'}),company);
    await h.save(project(2),company);
    const {id}=await h.create({projectIds:[1,2]},company);
    const list=q=>h.api(path+'?'+q,null,200,company);
    assert.equal((await list('projectId=2')).items[0].id,id);
    await h.call({op:'update',id,revision:1,title:'敏感标题',work:{projectIds:[2]}},200,company);
    await h.save(project(1,{visibility:'private'}),company);
    await h.read(id,'',404,company);
    assert.deepEqual((await list('q=敏感')).items,[]);
    await h.save(project(1,{visibility:'workspace'}),company);
    await h.read(id,'',404,company);
    assert.deepEqual((await list('unavailable=1')).items,[{id,revision:2}]);
    await h.call({op:'delete',id,revision:2},200,company);
    const second=await h.create({projectIds:[1]},company);
    await h.save(project(1),company,200,true);
    await h.save(project(1,{visibility:'workspace'}),company);
    await h.read(second.id,'',404,company);
  }
});
test('issuer, user, company, assistant role and document retention policy are verified before resolving references',async t=>{
  const h=await setup(t);
  await h.save(project());
  const {file}=await h.api(files,{op:'save',name:'示例.txt',text:'私人原文'},201);
  const {id}=await h.create({projectIds:[1],documents:[{projectId:1,id:'plan',version:1}]});
  for(const other of [{...owner,issuer:'other'},{...owner,subject:'second'}]){
    await h.read(id,'',404,'default',other);
    await h.call({op:'create',work:{files:[{id:file.id,version:1}]}},404,'default',other);
    await h.call({op:'delete',id,revision:1},409,'default',other);
    assert.deepEqual((await h.api(path,null,200,'default',other)).items,[]);
  }
  await h.read(id,'',404,'west');
  await h.read(id,'',403,'absent');
  await h.read(id,'',403,'default',member);
  await h.read(id,'',403,'default',{...owner,kind:'service'});
  h.env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  await h.read(id,'',404);
  assert.deepEqual((await h.api(path)).items,[]);
  delete h.env.FLOWDESK_HISTORY_POLICY;
  await h.save(project(1,{projectDocs:[]}));
  await h.read(id,'',404);
});
test('explicit document excerpt is checked against the live version, only used once and never persisted as raw context',async t=>{
  const calls=gateway(t),h=await setup(t);
  const personal='未选中的个人补充';
  await h.save(project(1,{projectDocs:[{...doc,body:doc.body+'\n不要发送第二行'}]}));
  const ref={projectId:1,id:'plan',version:1};
  const {id}=await h.create({projectIds:[1],documents:[ref],draft:personal,nextStep:'检查配对日'});
  const first=await h.prepare(id,1);
  assert.equal(calls.length,0);
  await h.call(first.send);
  const second=await h.prepare(id,2,{includeHistory:true});
  assert.equal(second.preview.prompt.history.length,2);
  const quoted=await h.prepare(id,2,{includeHistory:true,excerpt:{type:'document',...ref,lines:[1]}});
  assert.deepEqual(quoted.preview.prompt.history,[]);
  await h.call(quoted.send);
  assert.match(JSON.stringify(calls[3]),/按素材核对线索/);
  assert.doesNotMatch(JSON.stringify(calls),/未选中的个人补充|不要发送第二行|检查配对日/);
  assert.doesNotMatch(JSON.stringify(h.select('SELECT * FROM workspace_turns')),/按素材核对线索/);
  const follow=await h.prepare(id,3,{includeHistory:true});
  assert.deepEqual(follow.preview.prompt.history,[]);
  const changedModel=await h.prepare(id,3,{model:'two',includeNextStep:true,includeDraft:true,includeHistory:true});
  assert.equal(changedModel.preview.prompt.context.userDraft,personal);
  assert.equal(changedModel.preview.prompt.context.userNextStep,'检查配对日');
  assert.deepEqual(changedModel.preview.prompt.history,[]);
  await h.call(changedModel.send);
  assert.equal((await h.read(id)).turns[2].model,'two');
  assert.equal(calls.length,6);
});
test('a stale preview, superseded file, mid-flight project edit, or expired grant cannot deliver or commit a stale answer',async t=>{
  const h=await setup(t);
  await h.save(project());
  const {file}=await h.api(files,{op:'save',name:'上次.md',text:'可用一行\n第二行'},201);
  const ref={id:file.id,version:1};
  const {id}=await h.create({projectIds:[1],files:[ref]});
  const {send}=await h.prepare(id,1,{excerpt:{type:'file',...ref,lines:[1]}});
  const calls=gateway(t,async request=>{
    if(request)await h.save(project(1,{title:'中途改名'}));
  });
  await h.call({...send,question:'预览外的指令'},409);
  assert.equal(calls.length,0);
  await h.call(send,409);
  assert.equal((await h.read(id)).turns.length,0);
  assert.equal(calls.length,2);
  await h.call({op:'update',id,revision:1,work:{projectIds:[1]}});
  const next=await h.prepare(id,2,{excerpt:{type:'file',...ref,lines:[1]}});
  await h.api(files,{op:'save',name:'上次.md',text:'v2',id:file.id,baseVersion:1},201);
  await h.call(next.send,409);
  assert.equal(calls.length,2);
  assert.equal(h.select('SELECT lease FROM workspace_threads')[0].lease,null);
});
test('concurrent delivery is deduplicated, a replay returns the same receipt, no gateway leaves the draft readable',async t=>{
  const h=await setup(t,{}),{id}=await h.create({draft:'草稿一直在'});
  const {send}=await h.prepare(id,1);
  await h.call(send,503);
  assert.equal((await h.read(id)).thread.work.draft,'草稿一直在');
  Object.assign(h.env,configured);
  const calls=gateway(t);
  const responses=await Promise.all([0,1].map(()=>workbenchApi(new Request('https://local.example'+path,
    {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(send)}),h.db,h.env,'',owner)));
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const receipt=await h.call(send);
  assert.equal(receipt.replayed,true);
  assert.equal(receipt.turn.answer,'待核对草稿2');
  assert.equal((await h.read(id)).turns.length,1);
  assert.equal(calls.length,2);
});
test('revoking the assistant role while the gateway lists models stops dispatch and hides earlier private content',async t=>{
  const who={issuer:'company-sso',subject:'worker'},h=reviewHost(t,{env:configured});
  const grant=roleId=>reviewRoster(h,[{subject:who.subject,roleId}]);
  grant(FlowTeam.superRole);
  const {thread:{id}}=await json(h.call(path,{op:'create'},who),201);
  const args={id,revision:1,question:'今天怎么处理',model:'one'};
  const {token}=await json(h.call(path,{op:'preview',...args},who));
  const calls=gateway(t,()=>grant(FlowTeam.adminRole));
  const result=await h.call(path,{op:'ask',...args,token,eventId:'revoked'},who);
  assert.ok([403,404,409].includes(result.status));
  assert.equal(calls.length,1);
  await json(h.call(path,null,who),403);
  assert.equal(h.sql('SELECT count(*) n FROM workspace_turns')[0].n,0);
});
test('no evidence is guessed and a default DID comparison can follow a confirmed draft to another model',async t=>{
  const calls=gateway(t),h=reviewHost(t,{env:configured});
  const row=experiment({arms:3});
  for(const d of row.sidDaily)if(d.sid.endsWith('1')&&d.date>=day(5))d.spend*=2;
  await h.save(row);
  const {thread}=await json(h.call(path,{op:'create',work:{projectIds:[1],selection:{projectId:1},nextStep:'草拟日会'}}),201);
  assert.equal(thread.work.selection.method,'did');
  assert.equal(thread.work.selection.source,'workspace');
  const request={id:thread.id,question:'按现在的结果写日会',model:'one',revision:thread.revision};
  const {prompt}=await json(h.call(path,{...request,op:'preview'}));
  assert.equal(prompt.context.observation,undefined);
  const options={...request,includeAnalysis:true,includeNextStep:true};
  const preview=await json(h.call(path,{...options,op:'preview'}));
  assert.equal(calls.length,0);
  const {review}=preview.prompt.context.observation;
  assert.equal(review.coverage.pairedDays,3);
  assert.equal(review.summary.comparisons.length,2);
  assert.equal(review.summary.comparisons[0].effect,6);
  assert.equal(review.summary.comparisons[1].effect,0);
  assert.equal(review.summary.plannedSplit,'unequal');
  assert.doesNotMatch(JSON.stringify(preview),/fixture-sid|样例策略|overviewKey/);
  const answer=await json(h.call(path,{op:'ask',...options,eventId:'ask1',token:preview.token}));
  h.restart();
  const next=await json(h.call(path,{op:'update',id:thread.id,revision:answer.revision,work:{draft:'人工核对后保留的草稿'}}));
  const second=await json(h.call(path,{op:'preview',...request,model:'two',revision:next.thread.revision,includeDraft:true,includeHistory:true}));
  assert.equal(second.prompt.context.userDraft,'人工核对后保留的草稿');
  assert.equal(second.evidence.historyStatus,'single_turn');
  assert.deepEqual(second.prompt.history,[]);
  assert.equal(second.prompt.context.observation,undefined);
  await h.save({...row,analysisMetric:'ctr'});
  const resumed=await json(h.call(path+'?id='+thread.id));
  assert.deepEqual(resumed.turns[0].evidence.analysis,review);
  assert.equal(resumed.live.analysis.state,'stale');
  assert.equal(calls.length,2);
});

test('ordinary chat does not load unselected materials and has a bounded query count for an eight-project portfolio',async t=>{
  const h=await setup(t),calls=gateway(t);
  const projectIds=[1,2,3,4,5,6,7,8],documents=[],refs=[];
  for(const id of projectIds){
    await h.save(project(id));
    documents.push({projectId:id,id:'plan',version:1});
  }
  for(let n=0;n<12;n++){
    const {file}=await h.api(files,{op:'save',name:'原始 '+n+'.txt',text:'未选择的正文'},201);
    refs.push({id:file.id,version:file.version});
  }
  const {id}=await h.create({projectIds,documents,files:refs});
  const statements=[],prepare=h.db.prepare;
  h.db.prepare=(sql,...params)=>{statements.push(sql);return prepare(sql,...params);};
  const {send}=await h.prepare(id,1);
  const previewCount=statements.length;
  statements.length=0;
  await h.call(send);
  const askCount=statements.length;
  t.diagnostic('preview statements '+previewCount+' / ask statements '+askCount);
  assert.ok(previewCount<=10&&askCount<=30);
  assert.ok(!statements.some(sql=>/workspace_file_|project_editions/.test(sql)));
  assert.doesNotMatch(JSON.stringify(calls),/原始 |未选择的正文|按素材核对线索/);
  assert.equal((await h.call(Object.fromEntries(Object.entries(send).reverse()))).replayed,true);
  assert.equal(calls.length,2);
});

test('wrong body shape, forged author/model results, credentials and non-JSON mutations are rejected',async t=>{
  const h=await setup(t);
  const {id}=await h.create();
  for(const input of [{op:'create',work:{projectIds:[1,1]}},{op:'update',id,revision:1,work:{draft:7}},
    {op:'note',id,revision:1,answer:'伪造结果',eventId:'bad',question:'回答我'},{op:'create',principal:'admin'},
    {op:'preview',id,revision:1,question:'查看',model:'one',context:'外部快照'}])
    await h.call(input,400);
  const send=headers=>workbenchApi(new Request('https://local.example'+path,{method:'POST',headers,body:'{}'}),h.db,h.env,'',owner);
  assert.equal((await send({'Content-Type':'text/plain'})).status,415);
  assert.equal((await send({'Content-Type':'application/json','sec-fetch-site':'cross-site'})).status,403);
  assert.equal(h.select('SELECT count(*) n FROM workspace_turns')[0].n,0);
});

async function prepareFirst(h,opening={title:'首轮复核',work:{draft:'私人草稿'}}){
  const request={opening,model:'one',question:'复核本轮的依据'};
  const {approval,prompt}=await h.call({op:'preview',...request});
  return {prompt,send:{op:'ask',...request,...approval,revision:1,eventId:crypto.randomUUID()}};
}

test('first preview is stateless and pins private work, project, company, principal and expiry before any model call',async t=>{
  const calls=gateway(t),h=await setup(t);
  await h.save(project());
  await h.save(project(),'west');
  const opening={title:'复核',work:{projectIds:[1],draft:'未分享的草稿',nextStep:'回访'}};
  const {prompt,send}=await prepareFirst(h,opening);
  assert.doesNotMatch(JSON.stringify(prompt),/未分享的草稿|回访/);
  assert.equal(h.select('SELECT id FROM workspace_threads').length,0);
  const noHistory={op:'preview',opening,question:send.question,model:send.model};
  for(const extra of [{includeHistory:true},{id:send.id,revision:1},{opening:{archived:true}}])
    await h.call({...noHistory,...extra},400);
  await h.call(send,403,'default',member);
  await h.call(send,409,'default',{...owner,subject:'other'});
  await h.call(send,409,'west');
  await h.call({...send,revision:2},400);
  for(const edit of [{token:'changed'},{opening:{...opening,title:'另一轮'}},{model:'two'},
    {opening:{...opening,work:{...opening.work,draft:'另一个私有版本'}}},{question:'换个问题'}])
    await h.call({...send,...edit},409);
  const clock=t.mock.method(Date,'now',()=>send.issuedAt+900001);
  await h.call(send,409);
  clock.mock.restore();
  await h.save(project(1,{title:'新的项目版本'}));
  await h.call(send,409);
  assert.equal(calls.length,0);
  assert.equal(h.select('SELECT id FROM workspace_threads').length,0);
});

test('two first-turn submissions reserve once, only one reaches the model, retry recovers the saved answer',async t=>{
  const h=await setup(t);
  let send;
  const calls=gateway(t,async request=>{
    if(request)await h.call(send,409);
  });
  ({send}=await prepareFirst(h));
  const saved=await h.call(send);
  assert.equal(saved.revision,2);
  assert.equal(saved.replayed,false);
  const retry=await h.call(send);
  assert.equal(retry.replayed,true);
  assert.equal(retry.turn.answer,saved.turn.answer);
  await h.call({...send,question:'改写已收录问题'},409);
  await h.call({...send,eventId:crypto.randomUUID()},409);
  const resumed=await h.read(send.id);
  assert.equal(resumed.thread.work.draft,'私人草稿');
  assert.equal(resumed.turns.length,1);
  assert.equal(calls.length,2);
  assert.doesNotMatch(JSON.stringify(calls),/私人草稿/);
});

test('failed first send discards only its reservation, retaining explicit drafts and concurrent edits',async t=>{
  const h=await setup(t,{});
  const original=await h.create({draft:'已有草稿'});
  const {send}=await prepareFirst(h);
  await h.call(send,503);
  await h.read(send.id,'',404);
  assert.equal((await h.read(original.id)).thread.work.draft,'已有草稿');
  Object.assign(h.env,configured);
  gateway(t,async request=>{
    if(request)await h.call({op:'update',id:send.id,revision:1,work:{draft:'另一个窗口的手动修改'}});
  });
  await h.call(send,409);
  const resumed=await h.read(send.id);
  assert.equal(resumed.thread.work.draft,'另一个窗口的手动修改');
  assert.equal(resumed.turns.length,0);
  assert.equal(h.select('SELECT lease FROM workspace_threads WHERE id=?',send.id)[0].lease,null);
});
