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
