import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,doc,member} from './history-fixture.mjs';
import {experiment,day} from './review-fixture.mjs';

const prds='/api/workspace-prds',threads='/api/workspace-threads';
const view=prds+'?projectId=1&id=plan&view=',quotes=view+'analyses';
const versions=view+'versions',compare=view+'compare&from=1&to=3';
const document='/api/workspace-projects?view=document&projectId=1&id=plan&version=';
const edit=(operation,version,params={},source)=>({op:'preview',projectId:1,change:{operation,id:'plan',version,...params},
  ...(source?{source}:{})});
const apply=(input,p)=>({...input,op:'apply',approval:p.approval,eventId:crypto.randomUUID(),confirmed:true});
const insertion=edit('append',1,{}, {type:'analysis',selection:{excluded:[day(6)],placements:['卡片'],groups:['arm-1','arm-2']}});
const refresh=(version=2,priorVersion=2)=>edit('refresh',version,{priorVersion});
const current=async(h,company)=>(await h.api('/api/workspace',null,200,company)).records.demands[0];
const changeSpend=async(h,company,add=9)=>{
  const row=await current(h,company);
  row.sidDaily.find(r=>r.date===day(5)&&r.placement==='卡片'&&r.sid.endsWith('1')).spend+=add;
  await h.save(row,company);
};
const submit=async(h,input,company)=>h.api(prds,apply(input,await h.api(prds,input,200,company)),200,company);

for(const company of ['west','default'])test('explicit refresh retains flags, human notes, default results, exact historical revisions and an undo path in '+company,async t=>{
  const h=await historyFixture(t);
  const call=(path,body,status)=>h.api(path,body,status,company);
  const row={...experiment({did:false,places:['卡片','搜索']}),projectDocs:[doc]};
  await h.save(row,company);
  const proposal=await call(prds,insertion);
  assert.deepEqual((await call(quotes)).items,[]);
  const save=apply(insertion,proposal);
  await call(prds,save);
  assert.equal((await call(prds,save)).replayed,true);
  const {items}=await call(quotes);
  assert.equal(items.length,1);
  assert.equal(items[0].version,2);
  assert.equal(items[0].dataVersion,proposal.evidence.dataVersion);
  assert.deepEqual(items[0].selection.excluded,[day(6)]);
  assert.doesNotMatch(JSON.stringify(items),/fixture-sid|proof|thread|token|issuer|principal/);
  await call(prds,refresh(),409); // unchanged
  await call(prds,refresh(2,1),404);
  await call(prds,refresh(2,3),400);
  await call(prds,{...refresh(),source:{type:'analysis'}},400);
  await call(prds,edit('refresh',2,{priorVersion:2,text:'替换内容'}),400);
  await submit(h,edit('append',2,{text:'保留下一轮计划。'}),company);
  await changeSpend(h,company);
  const p=await call(prds,refresh(3));
  assert.equal(p.preview.operation,'refresh');
  assert.equal(p.evidence.priorDataVersion,items[0].dataVersion);
  assert.deepEqual(p.evidence.selection,items[0].selection);
  assert.ok(p.preview.body.startsWith(doc.body));
  assert.ok(p.preview.body.endsWith('保留下一轮计划。'));
  assert.match(p.preview.body,/配对 3\/3 天[\s\S]*手动排除 2025-01-06[\s\S]*配对 2\/2 天[\s\S]*\+75.00%/);
  assert.equal((await call(document+3)).document.text,proposal.preview.body+'\n\n保留下一轮计划。');
  const next=await call(prds,apply(refresh(3),p));
  assert.equal(next.version,4);
  assert.deepEqual((await call(quotes)).items.map(i=>i.version),[4]);
  assert.deepEqual((await call(versions+'&limit=2')).items.map(i=>i.version),[4,3]);
  assert.deepEqual((await call(versions+'&before=3')).items.map(i=>i.version),[2,1]);
  assert.ok((await call(compare)).diff.added.includes('保留下一轮计划'));
  const rollback=edit('restore',4,{priorVersion:2});
  const undo=await call(prds,rollback);
  assert.equal(undo.evidence.version,2);
  assert.equal(undo.preview.body,proposal.preview.body);
  await call(prds,{...apply(rollback,undo),change:{...rollback.change,priorVersion:1}},409);
  assert.equal((await call(prds,apply(rollback,undo))).version,5);
  assert.deepEqual((await call(quotes)).items.map(i=>i.version),[2]);
  assert.equal((await call(document+4)).document.text,p.preview.body);
  const recover=await submit(h,edit('restore',5,{priorVersion:1}),company);
  assert.equal((await call(document+recover.version)).document.text,doc.body);
  assert.deepEqual((await call(quotes)).items,[]);
  assert.equal((await current(h,company)).sidDaily.find(r=>r.date===day(5)&&r.placement==='卡片'&&r.sid.endsWith('1')).spend,14);
});

test('no propagation of edited numbers, missing observations or reassigned groups, even with matching dates',async t=>{
  const h=await historyFixture(t);
  await h.save({...experiment(),projectDocs:[doc]});
  await submit(h,insertion);
  await changeSpend(h);
  const proposal=await h.api(prds,refresh());
  assert.match(proposal.preview.body,/基线 3\/3 天 · 干预后 配对 2\/2 天/);
  const row=await current(h);
  await h.save({...row,sidDaily:row.sidDaily.filter(r=>r.date!==day(2))});
  await h.api(prds,apply(refresh(),proposal),409);
  await h.api(prds,refresh(),409);
  const arms=row.experimentArms.map(a=>({...a,share:50}));
  await h.save({...row,experimentArms:arms});
  await h.api(prds,refresh(),409);
  await h.save(row);
  await submit(h,edit('replace',2,{before:'基线 3/3 天 · 干预后 配对 2/2 天',after:'我确认这是修订后的口径'}));
  assert.deepEqual((await h.api(quotes)).items,[]);
  await h.api(prds,refresh(3),409);
  assert.match((await h.api(document+3)).document.text,/我确认/);
});

test('only explicit server insertions retain a selection, and privacy, deletion and document policy apply to every lookup',async t=>{
  const h=await historyFixture(t);
  const row={...experiment({did:false}),projectDocs:[doc]};
  await h.save(row);
  await h.api(prds,edit('replace',1,{before:'核对'},{type:'analysis'}),409);
  const p=await h.api(prds,insertion);
  const foreign={...row,projectDocs:[{...doc,body:p.preview.body}]};
  await h.save(foreign,'west');
  assert.deepEqual((await h.api(quotes,null,200,'west')).items,[]);
  await h.api(prds,apply(insertion,p));
  for(const path of [quotes,versions]){
    await h.api(path,null,403,'default',member);
    h.env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
    await h.api(path,null,403);
    delete h.env.FLOWDESK_HISTORY_POLICY;
  }
  const count=()=>h.select('SELECT count(*) n FROM workspace_prd_quotes')[0].n;
  assert.equal(count(),1);
  await submit(h,edit('archive',2));
  await h.api(quotes,null,404);
  assert.equal(count(),1);
  await submit(h,edit('unarchive',2));
  const publicRow=await current(h);
  await h.save({...publicRow,visibility:'private'});
  await h.api(quotes,null,404);
  assert.equal(count(),0);
  await h.save({...publicRow,visibility:'workspace'});
  assert.deepEqual((await h.api(quotes)).items,[]);
  await h.save(row,'default',200,true);
  await h.save(row);
  await submit(h,insertion);
  assert.equal(count(),1);
  await h.save(row,'default',200,true);
  assert.equal(count(),0);
});

test('a later model rewrite is one exact draft line and cannot be re-used as history, evidence or a different edit',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example/v1',ONE_API_KEY:'mock'}});
  const body='只改这一行\n第二句不可发送\n\n> 旧引用\n```\n代码内容\n```\nhttps://example.invalid';
  await h.save(project(1,{projectDocs:[{...doc,body,assistant:'company'}]}));
  let answer='仅更新这一行';
  const payloads=[];
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    if(options.body)payloads.push(JSON.parse(options.body));
    return Response.json(options.body?{choices:[{message:{content:answer}}]}:{data:[{id:'demo'}]});
  });
  const ref={projectId:1,id:'plan',version:1};
  const {thread}=await h.api(threads,{op:'create',work:{projectIds:[1],documents:[ref],draft:'个人草稿'}},201);
  const ask={op:'preview',id:thread.id,revision:1,question:'简化这一行',model:'demo',rewrite:{...ref,line:1}};
  const {prompt,token,evidence}=await h.api(threads,ask);
  assert.equal(evidence.oneTurn,true);
  assert.equal(prompt.context.rewrite.origin,'company');
  assert.ok(!JSON.stringify(evidence).includes('只改这一行'));
  for(const extra of [{includeHistory:true},{includeDraft:true},{includeAnalysis:true},{includeNextStep:true},
    {excerpt:{...ref,type:'document',lines:[1]}},{rewrite:{...ask.rewrite,line:6}},{rewrite:{...ask.rewrite,line:8}}])
    await h.api(threads,{...ask,...extra},400);
  await h.api(threads,{...ask,rewrite:undefined,excerpt:{...ref,type:'document',lines:[1]}},409);
  assert.equal(payloads.length,0);
  const run={...ask,op:'ask',eventId:'write_once',token};
  const {turn}=await h.api(threads,run);
  assert.equal(payloads.length,1);
  assert.doesNotMatch(JSON.stringify(payloads),/个人草稿|不可发送|旧引用|代码内容/);
  const src={type:'turn',threadId:thread.id,revision:turn.revision};
  await h.api(prds,edit('append',1,{},src),409);
  await h.api(prds,edit('replace',1,{before:'第二句不可发送'},src),409);
  const right=edit('replace',1,{before:'只改这一行'},src);
  const proposal=await h.api(prds,right);
  assert.equal(proposal.preview.body,body.replace('只改这一行',answer));
  const next={...ask,rewrite:undefined,includeHistory:true,revision:turn.revision};
  assert.deepEqual((await h.api(threads,next)).prompt.history,[]);
  await h.api(threads,{op:'delete',id:thread.id,revision:turn.revision});
  await h.api(prds,apply(right,proposal),404);
  assert.equal((await h.api(document+1)).document.text,body);
});

test('an interpretation reuses a verified table once and keeps its original basis even across intervening sections',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example/v1',ONE_API_KEY:'mock'}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  await submit(h,insertion);
  await submit(h,edit('append',2,{text:'## 下一步\n保留手工备注。'}));
  const [quote]=(await h.api(quotes)).items;
  t.mock.method(globalThis,'fetch',async(_,options)=>Response.json(options.body?
    {choices:[{message:{content:'仅供复核的模型意见'}}]}:{data:[{id:'demo'}]}));
  const {thread}=await h.api(threads,{op:'create',work:{projectIds:[1],selection:quote.selection}},201);
  const request={op:'preview',id:thread.id,revision:thread.revision,question:'分析差异',model:'demo',includeAnalysis:true};
  const {token}=await h.api(threads,request);
  const {turn}=await h.api(threads,{...request,op:'ask',token,eventId:'interpret_once'});
  await submit(h,edit('append',3,{}, {type:'turn',threadId:thread.id,revision:turn.revision}));
  const {text}= (await h.api(document+4)).document;
  assert.equal(text.split('数据版本 `').length,2);
  assert.ok(text.includes('保留手工备注。\n\n### 模型解读（待人工核对）\n解读依据 · 方案 v2 · 结果版本 `'+quote.dataVersion+'`'));
  assert.ok(text.endsWith('仅供复核的模型意见'));
  assert.deepEqual((await h.api(quotes)).items,[]);
  await changeSpend(h);
  await h.api(prds,refresh(4),409);
});
