import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {historyFixture,project,date} from './history-fixture.mjs';

const url='https://workspace.example',prefix='/api/agent/v1/';
const read=['project.context.read','project.lineage.read','project.memory.read','project.materials.read',
  'project.analysis.read','project.references.read'];
async function host(t){
  const h=await historyFixture(t);
  const app=(id,actions=read,demandIds=['1','2','3'],company='default')=>({company,id,label:id,token:crypto.randomUUID(),demandIds,actions});
  const apps=[app('reader',[...read,'project.handover.read']),app('trace',[...read,'project.impact.read','project.memory.lookup']),app('gap',[...read,'project.handover.read'],['1','3']),app('west',read,undefined,'west'),app('old',['project.context.read']),
    app('index',['project.context.read','project.lineage.read']),app('references',['project.context.read','project.references.read']),app('legacy',[...read,'project.memory.lookup']),
    app('both',[...read,'project.review.read','project.memory.lookup','project.handover.read','project.impact.read'])];
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(apps);
  const clients={};
  const send=(u,o)=>agentApi(new Request(u,o),h.db,h.env);
  const toggle=async({id,company},enabled)=>{
    const path=prefix+'connectors',setting=await h.api(path,null,200,company);
    const {generation}=setting.connectors.find(c=>c.id===id);
    await h.api(path,{connector:id,enabled,generation},200,company);
  };
  for(const source of apps){
    await toggle(source,true);
    clients[source.id]=projectClient({...source,url},send);
  }
  const link=async(child,parent,company)=>h.call(child,'view=lineage',{op:'link',parent:String(parent),
    parentVersion:await h.version(parent,company),demandVersion:await h.version(child,company)},200,company);
  const call=(route,app=apps[0])=>send(url+prefix+route,{headers:{authorization:'Bearer '+app.token}});
  return {...h,...clients,apps,toggle,callAgent:call,link};
}
test('lineage reads the same shared history as Web, fences every hop, titles, company, permissions and revoked generations',async t=>{
  const {save,note,link,call,callAgent,version,reader,gap,index,old,west,apps,toggle,env}=await host(t);
  for(const id of [1,2,3])await save(project(id));
  for(const id of [2,3])await save(project(id,{title:'另一区 '+id}),'west');
  const finding=await note(1,'hypothesis','缩短流程会改善获客');
  await call(1,'',{op:'verify',id:finding.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID(),
    result:'未达预期',state:'refuted'});
  await save(project(1,{state:'已结束'}));
  await note(2,'action','请核验样本');
  await link(2,1);await link(3,2);await link(3,2,'west');
  const web=await call(3,'view=lineage'),app=await reader.lineage('3');
  assert.deepEqual(app.items.map(x=>[x.id,x.depth,x.notes]),web.items.map(x=>[x.id,x.depth,x.notes]));
  const handover=await reader.handover('3');
  assert.deepEqual(handover.items,(await call(3,'view=handover')).items);
  assert.equal(handover.items[0].category,'counterexample');
  assert.equal((await gap.handover('3')).projects,0);
  await assert.rejects(index.handover('3'),{status:403});
  assert.equal((await callAgent('projects/3/handover?origin=1')).status,422);
  assert.equal(app.items[1].notes[0].state,'refuted');
  assert.equal(app.items[1].notes[0].result,'未达预期');
  assert.equal(app.items[0].notes[0].eligible,false);
  assert.equal(app.demandVersion,await version(3));
  assert.equal((await reader.lineage('3',2)).items.length,0);
  assert.equal((await gap.lineage('3')).total,0);
  assert.doesNotMatch(JSON.stringify(await index.lineage('3')),/noteCount|notes|未达预期|请核验样本/);
  assert.deepEqual((await west.lineage('3')).items.map(x=>x.title),['另一区 2']);
  assert.equal((await callAgent('projects/3/lineage?company=west')).status,401);
  for(const args of ['?page=1&page=1','?page=100001','?direction=children','?company=default&company=default'])
    assert.equal((await callAgent('projects/3/lineage'+args)).status,422);
  for(const view of ['lineage','handover','citations','references']){
    await assert.rejects(old[view]('3'),{status:403});
    await assert.rejects(reader[view]('1'),{status:404});
    await assert.rejects(gap[view]('2'),{status:404});
    await assert.rejects(reader[view]('3',0),/页码/);
  }
  await assert.rejects(index.citations('3'),{status:403});
  env.FLOWDESK_HISTORY_POLICY={default:{links:false}};
  assert.equal((await reader.lineage('3')).enabled,false);
  assert.equal((await west.lineage('3')).enabled,true);
  delete env.FLOWDESK_HISTORY_POLICY;
  await save(project(2,{archived:true}));
  assert.equal((await reader.lineage('3')).total,0);
  await save(project(2,{visibility:'private'}));
  assert.equal((await reader.lineage('3')).total,0);
  for(const view of ['lineage','handover','citations','references'])await assert.rejects(reader[view]('2'),{status:404});
  await toggle(apps[0],false);
  for(const view of ['lineage','handover','citations','references'])await assert.rejects(reader[view]('3'),{status:401});
});
test('citation pointers report withdrawal without exposing obsolete text, document bodies or new versions',async t=>{
  const {save,note,link,call,version,reader,trace,env}=await host(t);
  await save(project(1));await save(project(2));
  const decision=await note(1,'decision','原来的判断');
  const {edge}=await link(2,1);
  await call(2,'view=citations',{op:'cite',edge,parentVersion:await version(1),demandVersion:await version(2),
    thread:decision.id,version:1,doc:'plan',edition:1});
  await assert.rejects(reader.impact('1',decision.id,1),{status:403});
  await assert.rejects(trace.impact('1','unknown',1),{status:404});
  const graph=await trace.impact('1',decision.id,1);
  assert.equal(graph.items[0].type,'document');
  assert.equal(graph.items[0].id,'2');
  assert.doesNotMatch(JSON.stringify(graph),/原来的判断|按素材核对线索|original|body/);
  const snapshot=await reader.citations('2');
  assert.equal(snapshot.items[0].state,'current');
  assert.equal(snapshot.items[0].thread,decision.id);
  assert.doesNotMatch(JSON.stringify(snapshot),/原来的判断|按素材核对线索|original|body/);
  await call(1,'',{op:'withdraw',id:decision.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID()});
  const after=await reader.citations('2');
  assert.equal((await trace.impact('1',decision.id,1)).source.status,'withdrawn');
  assert.equal(after.items[0].state,'withdrawn');
  assert.equal(after.items[0].version,1);
  assert.equal(after.items[0].currentVersion,2);
  assert.deepEqual((await reader.lineage('2')).items[0].notes,[]);
  env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  assert.equal((await reader.citations('2')).enabled,false);
  delete env.FLOWDESK_HISTORY_POLICY;
  await save(project(1),'default',200,true);await save(project(1));
  assert.deepEqual((await reader.citations('2')).items,[]);
});
const group=['卡片','demo-A','demo-B2、demo-B1'];
const row=refs=>project(2,{state:'实验中',sidStart:'2026-11-10',expStart:'2026-11-11',placements:['卡片','列表'],
  experimentArms:[{role:'control',name:'基线',sid:group[1],share:60,strategy:'原策略'},
    {role:'treatment',name:'候选',sid:group[2],share:40,strategy:'新策略'}],reportReferences:refs});
const period={range:'filter',start:'2026-11-01',through:'2026-11-15',excluded:['2026-11-12'],adjustedAt:date};
const windowSpec={start:'2026-11-01',intervention:'2026-11-10',end:'2026-11-15',baselineScope:'same-sids'};
const ref=(extra={})=>({id:'quotation',date:'2026-12-03',at:date,meeting:true,week:false,action:'',owner:'',result:'',review:'',
  segment:1,method:'ordinary',source:'workspace',places:['卡片'],lines:['含有敏感的内部内容 demo-A'],
  analysisMetric:'cpa',groupKeys:[JSON.stringify(group)],basis:'overview',period,...extra});
test('shared report scopes preserve frozen selections and history without parsing result text or returning SID lists',async t=>{
  const {save,references,reader,west}=await host(t);
  const prior=ref({at:'2026-12-02T00:00:00.000Z',period:{...period,reason:'数据错误'}});
  const current=ref({previous:[prior],method:'did',places:['卡片','列表'],windowSpec,
    observation:JSON.stringify([true,group[1],'demo-B1,demo-B2']),didFacts:'仅限内部',notes:[{at:date,text:'仅供内部'}]});
  const external=ref({id:'external',source:'external',method:'did',basis:undefined,period:null,groupKeys:undefined,
    checks:[{place:'卡片',version:'source-v1',pair:JSON.stringify([true,'arm-2','arm-3']),value:'仅限内部',
      did:{window:{...windowSpec,placements:['卡片']},excluded:['2026-11-10'],primaryMetric:'消耗',unit:'元'}}]});
  const old=ref({id:'legacy',period:null,basis:undefined,analysisMetric:undefined,groupKeys:undefined});
  const merged=ref({id:'merged',source:'external',overviewVersion:'combined-v1',observation:'[false,"control","treatment"]'});
  const mismatch=ref({id:'miss',observation:'[true,"demo-A","demo-C"]'});
  await save(row([current,external,old,merged,mismatch]));await save(project(2),'west');
  const result=await references.references('2');
  assert.deepEqual(result,await reader.references('2'));
  assert.equal((await west.references('2')).total,0);
  assert.equal(result.total,6);
  assert.doesNotMatch(JSON.stringify(result),/demo-|内部|strategy|body|preferred|notes|owner|groupKeys|didFacts|lines/);
  const get=id=>result.items.find(v=>v.id===id),q=get('quotation'),before=result.items.at(-1);
  assert.equal(q.latest,true);
  assert.equal(q.scope.exploratory,true);
  assert.equal(q.scope.startDate,period.start);
  assert.equal(q.scope.endDate,period.through);
  assert.deepEqual(q.scope.excludedDates,period.excluded);
  assert.deepEqual(q.scope.placements,current.places);
  assert.deepEqual(q.scope.selection,{mode:'pair',controlId:'arm-1',treatmentId:'arm-2'});
  assert.deepEqual(q.scope.did,{startDate:windowSpec.start,baselineEnd:'2026-11-09',intervention:windowSpec.intervention,
    endDate:windowSpec.end,baselineScope:'same-sids'});
  assert.deepEqual(q.gaps,[]);
  assert.equal(before.latest,false);
  assert.equal(before.id,q.id);
  assert.equal(before.at,prior.at);
  assert.equal(before.scope.reason,'数据错误');
  assert.deepEqual(before.scope.groups,[{placement:'卡片',controlId:'arm-1',treatmentId:'arm-2'}]);
  const detail=get('external').scope.details[0];
  assert.equal(detail.did.baselineEnd,'2026-11-09');
  assert.deepEqual(detail.calendarExclusions,['2026-11-10']);
  assert.equal(detail.sourceVersion,'source-v1');
  assert.equal(detail.selection.controlId,'arm-2');
  assert.equal(detail.selection.treatmentId,'arm-3');
  assert.equal(get('merged').scope.selection.mode,'merged');
  assert.ok(get('legacy').gaps.includes('date_range_missing'));
  assert.ok(get('miss').gaps.includes('groups_unresolved'));
  assert.equal(get('miss').scope.selection.mode,'unknown');
});
test('CLI reads bounded indices from the real handlers over loopback and refuses scope changes',async t=>{
  const {save,apps,db,env,note,link,version,call}=await host(t);
  await save(row(Array.from({length:12},(_,n)=>ref({id:'item-'+n}))));
  const server=createServer(async(req,res)=>{
    const response=await agentApi(new Request(new URL(req.url,url),{headers:req.headers}),db,env);
    res.writeHead(response.status);res.end(await response.text());
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const cli=(...args)=>promisify(execFile)(process.execPath,['adapters/project/cli.mjs',...args],{
    cwd:new URL('../',import.meta.url),env:{LOCAL_FLOWDESK_URL:'http://127.0.0.1:'+server.address().port,
      LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_TOKEN:apps.find(v=>v.id==='both').token},timeout:15000});
  for(const view of ['lineage','handover','citations','references']){
    const output=JSON.parse((await cli(view,'2')).stdout);
    assert.equal(output.page,1);
    if(view!=='references')assert.equal(output.total,0);
    else{assert.equal(output.next,2);assert.equal(output.items.length,10);}
  }
  assert.equal(JSON.parse((await cli('references','2','2')).stdout).items.length,2);
  await save(project(1));
  const n=await note(1,'decision','仅供内部阅读的原决定');
  const {edge}=await link(2,1);
  await call(2,'view=citations',{op:'cite',edge,parentVersion:await version(1),demandVersion:await version(2),
    thread:n.id,version:1,doc:'plan',edition:1});
  const checklist=JSON.parse((await cli('reference-checks','2')).stdout);
  assert.equal(checklist.items[0].source.thread,n.id);
  assert.equal(checklist.items[0].source.version,1);
  assert.equal(checklist.items[0].document.edition,1);
  assert.equal(checklist.items[0].relation,'direct');
  assert.doesNotMatch(JSON.stringify(checklist),/仅供内部阅读|按素材核对线索/);
  const result=JSON.parse((await cli('impact','1',n.id,'1','1')).stdout);
  assert.equal(result.source.thread,n.id);
  assert.equal(result.source.revision,1);
  assert.deepEqual(result.counts,{projects:1,documents:1,records:0});
  assert.equal(result.items[0].id,'2');
  assert.doesNotMatch(JSON.stringify(result),/仅供内部阅读|按素材核对线索/);
  const cited=JSON.parse((await cli('cited-versions','1',n.id,'1')).stdout);
  assert.deepEqual(cited.items,[{version:1,directEditions:1,directProjects:1}]);
  assert.deepEqual(JSON.parse((await cli('cited-versions','1',n.id,'1','1',cited.revision)).stdout),cited);
  await assert.rejects(cli('cited-versions','1',n.id,'1','2'),e=>e.code===1&&JSON.parse(e.stderr).code==='INVALID_ARGUMENT');
  await assert.rejects(cli('lineage','2','--all'),e=>e.code===1&&JSON.parse(e.stderr).code==='INVALID_ARGUMENT');
});

test('new history grants are independent, trace a closed source by exact pointer and leave its ordinary context closed',async t=>{
  const {save,note,link,version,call,reader,legacy,trace,both,apps,callAgent,toggle}=await host(t);
  for(const n of [1,2,3])await save(project(n));
  async function use(parent,n){
    const child=parent+1,{edge}=await link(child,parent);
    await call(child,'view=citations',{op:'cite',edge,parentVersion:await version(parent),demandVersion:await version(child),
      thread:n.id,version:1,doc:'plan',edition:1});
  }
  const first=await note(1,'decision','旧的敏感材料');
  await use(1,first);
  const second=await note(2,'decision','仅在本期观察',{doc:{id:'plan',version:1}});
  await use(2,second);
  await call(1,'',{op:'withdraw',id:first.id,baseVersion:1,demandVersion:await version(1),eventId:crypto.randomUUID()});
  await save(project(1,{state:'已结束'}));
  await assert.rejects(legacy.handover('3'),{status:403});
  await assert.rejects(legacy.impact('1',first.id,1),{status:403});
  await assert.rejects(reader.impact('1',first.id,1),{status:403});
  await assert.rejects(trace.handover('3'),{status:403});
  for(const client of [legacy,reader])assert.equal((await client.citations('3')).items[0].upstream,undefined);
  assert.equal((await reader.handover('3')).items[0].upstream,undefined);
  assert.equal((await both.handover('3')).items[0].upstream.status,'withdrawn');
  const checklist=await both.referenceChecks('3');
  assert.equal(checklist.total,2);
  const inspected=await both.inspect('3');
  assert.equal(inspected.references.changes,1);
  assert.equal(inspected.references.items[0].status,'withdrawn');
  assert.equal(inspected.references.items[0].source.thread,first.id);
  assert.equal(inspected.references.items[0].source.title,undefined);
  assert.equal(inspected.checks.state,'visible');
  assert.doesNotMatch(JSON.stringify(inspected),/敏感材料|仅在本期观察|周报|sourceMemory/);
  assert.equal(checklist.items[0].status,'withdrawn');assert.equal(checklist.items[0].source.demandId,'1');
  assert.equal(checklist.items[0].source.thread,first.id);assert.equal(checklist.items[0].source.currentVersion,2);
  assert.equal(checklist.items[1].status,'current');
  assert.doesNotMatch(JSON.stringify(checklist),/敏感材料|仅在本期观察|周报|sourceMemory/);
  for(const denied of [legacy,reader,trace])await assert.rejects(denied.referenceChecks('3'),{status:403});
  await assert.rejects(both.referenceChecks('1'),{status:404});
  const access=apps.find(a=>a.id==='both');
  for(const args of ['company=west','page=2','scope=all','revision=abc']){
    assert.equal((await callAgent('projects/3/reference-checks?'+args,access)).status,args==='company=west'?401:422);
  }
  assert.equal((await trace.citations('3')).items[0].upstream.status,'withdrawn');
  await assert.rejects(trace.context('1'),{status:404});
  const result=await trace.impact('1',first.id,1);
  assert.equal(result.source.status,'withdrawn');
  assert.equal(result.counts.documents,2);
  assert.doesNotMatch(JSON.stringify(result),/敏感材料|仅在本期观察|周报|sourceMemory/);
  const app=apps.find(a=>a.id==='trace');
  assert.equal((await callAgent('projects/1/impact?thread='+first.id+'&version=1&reports=1',app)).status,422);
  await save(project(2,{visibility:'private'}));
  assert.equal((await trace.impact('1',first.id,1)).total,0);
  assert.equal((await both.referenceChecks('3')).total,0);
  await assert.rejects(both.referenceChecks('3',{revision:checklist.revision}),{status:409});
  await toggle(access,false);
  await assert.rejects(both.referenceChecks('3'),{status:401});
  await save(project(1,{archived:true,state:'已结束'}));
  await assert.rejects(trace.impact('1',first.id,1),{status:404});
  await toggle(app,false);
  await assert.rejects(trace.impact('1',first.id,1),{status:401});
});

test('inspection rejects a reference made private after reading the checklist, without editing the inspected demand',async t=>{
  const h=await host(t);
  for(const n of [1,2])await h.save(project(n));
  const source=await h.note(1,'decision','模拟结论');
  const {edge}=await h.link(2,1);
  await h.call(2,'view=citations',{op:'cite',edge,parentVersion:await h.version(1),demandVersion:await h.version(2),
    thread:source.id,version:1,doc:'plan',edition:1});
  const app=h.apps.find(a=>a.id==='both');
  let once=true;
  const client=projectClient({...app,url},async(u,init)=>{
    assert.equal(init.method,'GET');
    const response=await agentApi(new Request(u,init),h.db,h.env);
    if(once&&u.pathname.endsWith('/reference-checks')){
      once=false;
      assert.equal((await response.clone().json()).citations,1);
      await h.save(project(1,{visibility:'private'}));
    }
    return response;
  });
  await assert.rejects(client.inspect('2'),{status:409});
  assert.equal((await client.inspect('2')).references.total,0);
});

test('reference checklist pages pin the visible chain, including changes to a different page without a demand edit',async t=>{
  const {save,note,link,version,call,both,env}=await host(t);
  await save(project(1));await save(project(2));
  const {edge}=await link(2,1);
  const parentVersion=await version(1),demandVersion=await version(2);
  for(let i=0;i<18;i++){
    const n=await note(1,'decision','这是样例 '+i);
    await call(2,'view=citations',{op:'cite',edge,parentVersion,demandVersion,thread:n.id,version:1,doc:'plan',edition:1});
  }
  const first=await both.referenceChecks('2');
  assert.equal(first.next,2);assert.equal(first.total,18);assert.equal(first.items.length,16);
  const second=await both.referenceChecks('2',{page:2,revision:first.revision});
  assert.equal(second.next,null);assert.equal(second.items.length,2);
  assert.equal(new Set([...first.items,...second.items].map(i=>i.source.thread)).size,18);
  await assert.rejects(both.referenceChecks('2',{page:2}),/首次/);
  const web=await call(2,'view=reference-checks');
  assert.deepEqual(web.items,first.items);
  assert.notEqual(web.revision,first.revision);
  const {thread}=second.items[0].source;
  await call(1,'',{op:'withdraw',id:thread,baseVersion:1,demandVersion:parentVersion,eventId:crypto.randomUUID()});
  assert.equal(await version(2),demandVersion);
  await assert.rejects(both.referenceChecks('2',{page:2,revision:first.revision}),{status:409});
  const fresh=await both.referenceChecks('2');
  assert.notEqual(fresh.revision,first.revision);
  assert.equal(fresh.items[0].source.thread,thread);
  assert.equal(fresh.items[0].status,'withdrawn');
  assert.equal(fresh.changes,1);
  env.FLOWDESK_HISTORY_POLICY={default:{documents:false}};
  await assert.rejects(both.referenceChecks('2',{page:2,revision:fresh.revision}),{status:409});
  assert.equal((await both.referenceChecks('2')).enabled,false);
});

async function citedDecision(t){
  const h=await host(t);
  for(const id of [1,2,3])await h.save(project(id));
  const first=await h.note(1,'decision','仅在原位置观察');
  const {edge}=await h.link(2,1);
  const cite=async(n,child=2,via=edge)=>h.call(child,'view=citations',{op:'cite',edge:via,
    parentVersion:await h.version(1),demandVersion:await h.version(child),thread:n.id,version:n.version,doc:'plan',edition:1});
  const update=async(n,op='correct')=>(await h.call(1,'',{id:n.id,baseVersion:n.version,op,
    eventId:crypto.randomUUID(),demandVersion:await h.version(1),
    ...(op==='correct'?{kind:'decision',text:'修正描述 '+n.version}:op==='supersede'?{text:'暂停原决定'}:{})})).item;
  return {...h,first,cite,update};
}

test('cited versions retain exact editions through corrections but never inherit a replaced decision',async t=>{
  const {first,cite,update,link,note,trace,select}=await citedDecision(t);
  await cite(first);
  await cite(first,3,(await link(3,1)).edge);
  const current=await update(first);
  const read=n=>trace.citedVersions('1',n.id,n.version);
  const writes=()=>select('SELECT total_changes() n')[0].n,start=writes();
  const index=await read(current);
  assert.equal(index.scope,'visible_direct');
  assert.deepEqual(index.source,{thread:first.id,revision:2});
  assert.deepEqual(index.items,[{version:1,directEditions:2,directProjects:2}]);
  assert.doesNotMatch(JSON.stringify(index),/仅在原位置|修正描述|模拟项目|按素材核对线索|策略方案/);
  await assert.rejects(read(first),{status:404});
  assert.equal((await trace.impact('1',current.id,2)).total,0);
  assert.equal((await trace.impact('1',current.id,index.items[0].version)).counts.documents,2);
  assert.equal(writes(),start);
  const replacement=await update(current,'supersede');
  assert.equal((await read(replacement)).total,0);
  await cite(replacement);
  const revised=await update(replacement);
  assert.deepEqual((await read(revised)).items,[{version:3,directEditions:1,directProjects:1}]);
  const withdrawn=await update(revised,'withdraw');
  await assert.rejects(read(revised),{status:404});
  await assert.rejects(read(withdrawn),{status:404});
  await assert.rejects(read(await note(1,'blocker','待确认')),{status:404});
});

test('version pages are pinned across corrections, grant scopes and equal-count citation replacement',async t=>{
  const {first,cite,update,trace,both,call,save,link,version}=await citedDecision(t);
  let n=first;
  let last=await cite(n);
  for(let i=2;i<=18;i++){n=await update(n);last=await cite(n);}
  const read=(args,client=trace)=>client.citedVersions('1',first.id,18,args);
  const a=await read();
  assert.deepEqual([a.total,a.pageSize,a.page,a.next],[18,16,1,2]);
  assert.deepEqual(a.items.map(x=>x.version),Array.from({length:16},(_,i)=>18-i));
  const next={page:2,revision:a.revision},b=await read(next);
  assert.deepEqual(b.items.map(x=>x.version),[2,1]);assert.equal(b.next,null);
  await assert.rejects(read({page:2}),/范围版本/);
  await assert.rejects(read({...next,page:3}),{status:409});
  await assert.rejects(read(next,both),{status:409});
  await call(2,'view=citations',{op:'remove',citation:last.citation,demandVersion:await version(2)});
  await cite(n,3,(await link(3,1)).edge);
  await assert.rejects(read(next),{status:409});
  assert.deepEqual((await read()).items,a.items);
  assert.equal((await read()).total,18);
  await save(project(2,{visibility:'private'}));
  assert.deepEqual((await read()).items,[{version:18,directProjects:1,directEditions:1}]);
});

test('only impact readers with an active visible decision can enumerate cited versions',async t=>{
  const {first,cite,trace,reader,legacy,apps,callAgent,save,env,toggle}=await citedDecision(t);
  await cite(first);
  const read=(client=trace,options)=>client.citedVersions('1',first.id,1,options);
  for(const c of [reader,legacy])await assert.rejects(read(c),{status:403});
  const app=apps.find(a=>a.id==='trace'),path='projects/1/impact?thread='+first.id+'&version=1&view=cited-versions';
  for(const p of ['page=2','revision=x','reports=1','view=other','notes=1','version=1','company=west']){
    assert.equal((await callAgent(path+'&'+p,app)).status,p==='company=west'?401:422);
  }
  await save(project(1,{state:'已结束'}));
  const {revision}=await read();
  for(const policy of [{documents:false},{links:false}]){
    env.FLOWDESK_HISTORY_POLICY={default:policy};
    const disabled=await read();
    assert.deepEqual([disabled.enabled,disabled.total,disabled.revision],[false,0,null]);
    await assert.rejects(read(trace,{revision}),{status:409});
  }
  delete env.FLOWDESK_HISTORY_POLICY;
  await save(project(1,{archived:true,state:'已结束'}));
  await assert.rejects(read(),{status:404});
  await toggle(app,false);
  await assert.rejects(read(),{status:401});
});

test('cited versions client rejects cross-scope, impossible or text-bearing output',async t=>{
  const {first,cite,trace}=await citedDecision(t);
  await cite(first);
  const good=await trace.citedVersions('1',first.id,1);
  for(const edit of [{text:'原文'},{source:{...good.source,body:'正文'}},{scope:'all'},{enabled:false},{revision:null},
    {items:[{...good.items[0],version:2}]},{items:[{...good.items[0],directProjects:2}]},{items:[{...good.items[0],title:'项目'}]}]){
    const client=projectClient({url,company:'default',token:crypto.randomUUID()},async()=>Response.json({...good,...edit}));
    await assert.rejects(client.citedVersions('1',first.id,1),/引用的版本/);
  }
});
