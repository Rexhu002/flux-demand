import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,doc,member} from './history-fixture.mjs';
import {experiment,day} from './review-fixture.mjs';
import {workspaceClient} from '../adapters/workspace/client.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';
import {desk} from '../adapters/workspace/desk.mjs';

const prds='/api/workspace-prds',view=prds+'?view=analysis-checks&projectId=1';
const read=async(h,company)=>(await h.api('/api/workspace',null,200,company)).records.demands[0];
async function submit(h,change,source,company){
  const edit={op:'preview',projectId:1,change,source};
  const p=await h.api(prds,edit,200,company);
  await h.api(prds,{...edit,op:'apply',approval:p.approval,confirmed:true,eventId:crypto.randomUUID()},200,company);
  return p.preview;
}
const quote=(h,id='plan',company,selection={})=>submit(h,{operation:'append',id,version:1},{type:'analysis',selection},company);
const refresh=(id='plan')=>({op:'preview',projectId:1,change:{operation:'refresh',id,version:2,priorVersion:2}});
const tweak=row=>({...row,sidDaily:row.sidDaily.map(r=>r.date===day(5)&&r.sid.endsWith('1')?{...r,spend:r.spend+9}:r)});

for(const company of ['default','west'])test('project check matches preview, keeps manual notes private and never changes the PRD in '+company,async t=>{
  const h=await historyFixture(t);
  const check=()=>h.api(view,null,200,company);
  await h.save({...experiment({did:false}),projectDocs:[doc,{...doc,id:'other'}]},company);
  assert.equal((await check()).total,0);
  await quote(h,'plan',company,{excluded:[day(6)]});
  await quote(h,'other',company);
  const first=await check();
  assert.deepEqual(first.items.map(i=>i.state),['current','current']);
  await h.api(prds,refresh(),409,company);
  const row=tweak(await read(h,company));
  await h.save(row,company);
  const before=await read(h,company);
  const result=await check();
  assert.equal(result.documents,2);
  assert.equal(result.total,2);
  assert.equal(result.next,null);
  assert.notEqual(first.revision,result.revision);
  assert.deepEqual(result.items.map(i=>[i.id,i.version,i.priorVersion,i.state,i.pairedDays]),[
    ['other',2,2,'changed',3],['plan',2,2,'changed',2]]);
  assert.doesNotMatch(JSON.stringify(result),/fixture-sid|proof|按素材核对线索|selection|armVersion|principal|credential/);
  assert.deepEqual(await read(h,company),before);
  const p=await h.api(prds,refresh(),200,company);
  assert.match(p.preview.body,/手动排除 2025-01-06/);
  await submit(h,refresh().change,undefined,company);
  assert.deepEqual((await check()).items.map(i=>i.state),['changed','current']);
});

test('missing DID baseline, changed allocation and paused projects do not offer an update',async t=>{
  const h=await historyFixture(t);
  await h.save({...experiment(),projectDocs:[doc]});
  await quote(h);
  const row=await read(h);
  const first=async()=>(await h.api(view)).items[0];
  await h.save({...row,sidDaily:row.sidDaily.filter(r=>r.date!==day(2))});
  assert.equal((await first()).state,'waiting');
  assert.ok((await first()).gaps.includes('BASELINE_GAP'));
  assert.match((await first()).message,/DID 基线不全/);
  await h.api(prds,refresh(),409);
  await h.save({...row,experimentArms:row.experimentArms.map(a=>({...a,share:50}))});
  assert.equal((await first()).reason,'scope_changed');
  await h.api(prds,refresh(),409);
  await h.save({...row,state:'暂停'});
  assert.equal((await first()).reason,'inactive');
});

test('copied or manually edited text, duplicated footers and model interpretations never become actionable',async t=>{
  const h=await historyFixture(t);
  const docs=['a','b','c','d'].map(id=>({...doc,id}));
  await h.save({...experiment(),projectDocs:docs});
  const p=await quote(h,'a');
  await quote(h,'b');
  await quote(h,'c');
  await submit(h,{operation:'replace',id:'a',version:2,before:'配对 3/3 天',after:'用户已调整'});
  await submit(h,{operation:'append',id:'b',version:2,text:p.body});
  await submit(h,{operation:'append',id:'c',version:2,text:'### 模型解读（待核对）\n原判断已失效'});
  await submit(h,{operation:'append',id:'d',version:1,text:p.body});
  await h.save(tweak(await read(h)));
  const result=await h.api(view);
  assert.deepEqual(result.items.map(i=>i.reason),['edited','ambiguous','interpreted','unverified']);
  assert.ok(result.items.every(i=>i.state==='manual'&&!i.priorVersion));
  assert.doesNotMatch(JSON.stringify(result),/原判断已失效|用户已调整/);
  await submit(h,{operation:'archive',id:'a',version:3});
  assert.equal((await h.api(view)).documents,3);
});

test('visibility is rechecked, untrusted input cannot choose a company or submit a measurement',async t=>{
  const h=await historyFixture(t);
  await h.save({...experiment(),projectDocs:[doc]});
  await quote(h);
  for(const bad of ['&page=2','&page=0','&page=2&revision=bad','&selection=x','&projectId=1','&view=analysis-checks','&id=plan'])
    await h.api(view+bad,null,400);
  await h.api(view,{},400);
  await h.api(view,null,403,'default',member);
  await h.api(view,null,404,'west');
  h.env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  await h.api(view,null,403);
  delete h.env.FLOWDESK_HISTORY_POLICY;
  await h.save({...await read(h),visibility:'private'});
  await h.api(view,null,404);
});

test('one calculation per selection per page, no fetches, and no mixed revisions across or within pages',async t=>{
  const h=await historyFixture(t);
  const docs=['a','b','c','d','e'].map(id=>({...doc,id}));
  await h.save({...experiment(),projectDocs:docs});
  for(const d of docs)await quote(h,d.id);
  const changed=tweak(await read(h));
  t.mock.method(globalThis,'fetch',()=>assert.fail('never contact a model or an adapter'));
  let reads=0,swapped=false,inject=false;
  const prepare=h.db.prepare.bind(h.db);
  t.mock.method(h.db,'prepare',sql=>{
    if(sql.includes('json_remove(d.payload,\'$.segmentHistory\''))reads++;
    if(inject&&!swapped&&sql.includes('AS (')&&sql.includes('focus d')&&!sql.includes('projectDocs')){
      swapped=true;
      h.db.batch([prepare("UPDATE workspace_records SET record_version=record_version+1 WHERE collection='demands'")]);
    }
    return prepare(sql);
  });
  const a=await h.api(view);
  assert.equal(reads,1);
  assert.equal(a.total,5);
  assert.equal(a.next,2);
  assert.deepEqual(a.items.map(i=>i.id),['a','b','c','d']);
  const next=view+'&page=2&revision='+a.revision;
  const b=await h.api(next);
  assert.equal(b.next,null);
  assert.deepEqual(b.items.map(i=>i.id),['e']);
  await h.save(changed);
  await h.api(next,null,409);
  inject=true;
  await h.api(view,null,409);
  assert.ok(swapped);
});

test('SDK and CLI issue an explicit scoped GET, show only a preview command, and reject mixed actions',async()=>{
  const calls=[],revision='b'.repeat(64);
  const fetcher=async(path,init)=>{
    const url=new URL(path,'https://example.invalid');
    calls.push({url,init});
    return Response.json({items:[{id:'plan',title:'模拟方案',line:9,version:3,priorVersion:2,state:'changed',
      message:'可核对',method:'did',segment:1,pairedDays:2}],total:7,documents:5,next:2,page:1,revision});
  };
  const c=workspaceClient({company:'west',fetcher});
  for(const bad of [{page:2},{page:0},{company:'other'},{revision:'x'},{selection:{}},{op:'apply'}])
    await assert.rejects(c.checkPrdAnalyses({projectId:1,...bad}),{code:'invalid_input'});
  await c.checkPrdAnalyses({projectId:1,page:2,revision});
  const logs=[];
  const cli=args=>desk(args,{fetcher,output:{write:s=>logs.push(s)},env:{
    FLOWDESK_DESK_ORIGIN:'http://127.0.0.1:8080',FLOWDESK_DESK_PASSWORD:'sample',FLOWDESK_DESK_COMPANY:'west'}});
  await assert.rejects(cli(['check','1','--confirm']));
  await cli(['check','1']);
  assert.equal(calls.length,2);
  for(const {url,init} of calls){
    assert.equal(url.pathname,prds);
    assert.equal(url.searchParams.get('company'),'west');
    assert.equal(url.searchParams.get('view'),'analysis-checks');
    assert.equal(init.method||'GET','GET');
    assert.equal(init.body,undefined);
  }
  assert.match(logs.join(''),/可预览更新.*DID.*配对 2 天[\s\S]*refresh 1 plan 3 2[\s\S]*check 1 2 b{64}/);
});

test('a failed external run is not current, never falls back to workspace data and invalidates the previous page token',async t=>{
  const h=await historyFixture(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[
    {id:'mock',label:'模拟',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  await h.api('/api/experiment-data?view=settings',{source:'mock'});
  await tickExperimentSources(h.db,h.env,async(_,o)=>Response.json(mockExperimentResult(JSON.parse(o.body),day(7),'groups')));
  await quote(h);
  t.mock.method(globalThis,'fetch',()=>assert.fail('never request new data'));
  const first=await h.api(view);
  assert.equal(first.items[0].state,'current');
  assert.equal(first.items[0].source,'external');
  h.db.batch([h.db.prepare("UPDATE experiment_runs SET error='SOURCE_UNAVAILABLE',failures=1")]);
  await h.api(view+'&revision='+first.revision,null,409);
  const result=await h.api(view);
  assert.equal(result.items[0].state,'waiting');
  assert.match(result.items[0].message,/刷新失败/);
  assert.equal(result.projectVersion,first.projectVersion);
  assert.doesNotMatch(JSON.stringify(result),/fixture-token|127.0.0.1|fixture-sid|SOURCE_UNAVAILABLE/);
  await h.api(prds,refresh(),409);
});

const reviewPath=pick=>prds+'?view=analysis-review&'+new URLSearchParams(pick);
const threads='/api/workspace-threads';
const threadFor=async h=>(await h.api(threads,{op:'create',work:{
  projectIds:[1],documents:[{projectId:1,id:'plan',version:2}],draft:'仅个人草稿'}},201)).thread;
async function reviewFixture(t,{did=false,excluded=true,company='default'}={}){
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  await h.save({...experiment({did}),projectDocs:[doc]},company);
  await quote(h,'plan',company,excluded?{excluded:[day(6)]}:{});
  assert.equal((await h.api(view,null,200,company)).items[0].review,undefined);
  await h.save(tweak(await read(h,company)),company);
  const [item]=(await h.api(view,null,200,company)).items;
  assert.equal(item.state,'changed');
  const review=await h.api(reviewPath(item.review),null,200,company);
  assert.deepEqual(review.target,item.review);
  assert.notEqual(review.priorDataVersion,review.dataVersion);
  assert.doesNotMatch(JSON.stringify(review),/按素材核对线索|fixture-sid|样例策略|credential|principal/);
  return {h,review};
}

test('quote review separates saved and current results, retaining excluded dates without accepting new filters',async t=>{
  const {h,review}=await reviewFixture(t,{company:'west'});
  const {target,comparison}=review;
  assert.equal(comparison.segment,1);
  assert.deepEqual(comparison.ranges.map(r=>r.range),['default','exploratory']);
  const [all,filtered]=comparison.ranges;
  assert.match(all.before,/配对 3\/3 天[\s\S]*0\.00%/);
  assert.match(all.after,/\+50\.00%/);
  assert.match(filtered.before,/手动排除 2025-01-06[\s\S]*配对 2\/2 天/);
  assert.match(filtered.after,/\+75\.00%/);
  const path=reviewPath(target);
  await h.api(path,null,404);
  await h.api(path,null,403,'west',member);
  for(const suffix of ['&id=plan','&excluded=2025-01-05','&before=foo'])await h.api(path+suffix,null,400,'west');
  const row=await read(h,'west');
  row.sidDaily=experiment({did:false}).sidDaily;
  row.sidDaily.find(r=>r.date===day(6)&&r.sid.endsWith('1')).spend+=9;
  await h.save(row,'west');
  await h.api(path,null,409,'west');
  const newItem=(await h.api(view,null,200,'west')).items[0];
  const fresh=await h.api(reviewPath(newItem.review),null,200,'west');
  assert.deepEqual(fresh.comparison.ranges.map(r=>r.changed),[true,false]);
  assert.equal(fresh.comparison.ranges[1].before,fresh.comparison.ranges[1].after);
  assert.equal((await read(h,'west')).projectDocs[0].version,2);
});

test('DID review retains baseline and intervention, then rejects stale findings at preview, apply and after access loss',async t=>{
  const {h,review}=await reviewFixture(t,{did:true,excluded:false});
  const {target,comparison}=review;
  assert.equal(comparison.ranges.length,1);
  assert.match(comparison.ranges[0].after,/DID[\s\S]*基线截至 2025-01-03 · 干预日 2025-01-04/);
  const request=refresh();
  request.change.reviewKey=target.reviewKey;
  const {approval}=await h.api(prds,request);
  const row=tweak(await read(h));
  await h.save(row);
  await h.api(prds,request,409);
  await h.api(prds,{...request,op:'apply',approval,confirmed:true,eventId:crypto.randomUUID()},409);
  const current=await h.api(reviewPath({...target,reviewKey:'a'.repeat(64)}),null,409);
  assert.ok(current.error);
  await h.save({...row,visibility:'private'});
  await h.api(reviewPath(target),null,404);
});

test('review is a single private model turn, bound to the attached edition and never inserted as PRD text',async t=>{
  const {h,review}=await reviewFixture(t);
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.body)sent.push(init.body);
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'模拟解读'}}]});
  });
  const {id,revision}=await threadFor(h);
  const request={op:'preview',id,revision,model:'demo',question:'两种结果分别变了多少',quoteReview:review.target};
  const {prompt,token}=await h.api(threads,request);
  assert.deepEqual(prompt.context,{quoteReview:review.comparison});
  for(const extra of [{includeHistory:true},{includeDraft:true},{quoteReview:null},{quoteReview:{...review.target,id:'other'}},
    {quoteReview:{...review.target,reviewKey:undefined}},{quoteReview:{...review.target,after:'随意修改'}}])
    await h.api(threads,{...request,...extra},400);
  assert.equal(sent.length,0);
  const ask={...request,op:'ask',token,eventId:crypto.randomUUID()};
  const {turn}=await h.api(threads,ask);
  assert.equal((await h.api(threads,ask)).replayed,true);
  assert.deepEqual(turn.evidence.quoteReview,review);
  assert.deepEqual(turn.evidence.projects,[]);
  assert.equal(sent.length,1);
  assert.match(sent[0],/\+50\.00%[\s\S]*\+75\.00%/);
  assert.doesNotMatch(sent[0],/测试排序|仅个人草稿|按素材核对线索|fixture-sid|reviewKey|[a-f0-9]{64}/);
  const next=await h.api(threads,{...request,revision:turn.revision,quoteReview:undefined,includeHistory:true});
  assert.deepEqual(next.prompt.history,[]);
  await h.api(prds,{op:'preview',projectId:1,change:{operation:'append',id:'plan',version:2},
    source:{type:'turn',threadId:id,revision:turn.revision}},409);
});

test('new observations while a model is answering invalidate the turn and leave the PRD intact',async t=>{
  const {h,review}=await reviewFixture(t);
  const {id,revision}=await threadFor(h);
  const request={op:'preview',id,revision,model:'demo',question:'核对变化',quoteReview:review.target};
  const {token}=await h.api(threads,request);
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.body)await h.save(tweak(await read(h)));
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'已过期解读'}}]});
  });
  await h.api(threads,{...request,op:'ask',token,eventId:crypto.randomUUID()},409);
  assert.equal(h.select('SELECT count(*) n FROM workspace_turns')[0].n,0);
  assert.equal((await read(h)).projectDocs[0].version,2);
});

test('review SDK fails closed on old services or mismatched editions and rejects ambiguous model context locally',async()=>{
  const ref={projectId:1,id:'plan',version:2,priorVersion:2};
  let calls=0;
  const client=workspaceClient({fetcher:async()=>{
    calls++;
    return Response.json(calls===1?{items:[]}:{target:{...ref,version:3,reviewKey:'e'.repeat(64)},comparison:{ranges:[{}]}});
  }});
  for(let i=0;i<2;i++)await assert.rejects(client.reviewPrdAnalysis(ref),{code:'invalid_response'});
  await assert.rejects(client.reviewPrdAnalysis({...ref,selection:{}}),{code:'invalid_input'});
  const preview={id:'thread',revision:1,model:'demo',question:'核对',quoteReview:ref};
  await assert.rejects(client.preview(preview),{code:'invalid_input'});
  await assert.rejects(client.preview({...preview,quoteReview:{...ref,reviewKey:'f'.repeat(64)},includeHistory:true}),{code:'invalid_input'});
  assert.equal(calls,2);
});

test('multi-placement corrections from the adapter invalidate a pinned review without a workspace edit or a source request by the reader',async t=>{
  const h=await historyFixture(t,{env:{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[
    {id:'mock',label:'模拟',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})}});
  await h.save({...experiment({did:false,places:['feed','card']}),projectDocs:[doc]});
  await h.api('/api/experiment-data?view=settings',{source:'mock'});
  const correct=async extra=>{
    h.db.batch([h.db.prepare('UPDATE experiment_runs SET due=0,last_attempt=0,cursor=NULL')]);
    await tickExperimentSources(h.db,h.env,async(_,o)=>{
      const result=mockExperimentResult(JSON.parse(o.body),day(7),'groups');
      for(const r of result.days)r.placements.feed.groups['arm-2'].spend+=extra;
      return Response.json(result);
    });
  };
  await correct(0);
  await quote(h,'plan','default',{placements:['card']});
  const initial=await h.api(view);
  assert.equal(initial.items[0].source,'external');
  t.mock.method(globalThis,'fetch',()=>assert.fail('reader must not trigger collection'));
  await correct(3);
  const {items:[{review}],projectVersion}=await h.api(view);
  assert.equal(projectVersion,initial.projectVersion);
  assert.ok(review);
  const result=await h.api(reviewPath(review));
  assert.equal(result.comparison.source,'external');
  assert.deepEqual(result.comparison.ranges.map(r=>r.changed),[true,false]);
  assert.match(result.comparison.ranges[1].before,/版位 card/);
  assert.doesNotMatch(JSON.stringify(result),/fixture-sid|127\.0\.0|fixture-token|按素材核对线索/);
  await correct(6);
  await h.api(reviewPath(review),null,409);
  const request=refresh();
  request.change.reviewKey=review.reviewKey;
  await h.api(prds,request,409);
  assert.equal((await read(h)).projectDocs[0].version,2);
});
