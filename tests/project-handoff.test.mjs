import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project} from './history-fixture.mjs';
import {fixture} from './lead-comparison-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {exchangeDemo} from '../adapters/project/exchange-demo.mjs';
import {rehearseProject} from '../adapters/project/check.mjs';

const id='1',url='https://local.example';
function reader(tag,analysis=false){
  return {id:tag,company:'default',label:'模拟端 '+tag,token:crypto.randomUUID(),demandIds:[id],decisionIndex:true,resumeIndex:true,
    actions:['project.context.read','project.memory.read','project.memory.lookup',...(analysis?['project.analysis.read']:[])]};
}
const link=(h,app,send,base=url)=>projectClient({...app,url:base},send||((u,o)=>agentApi(new Request(u,o),h.db,h.env)));
async function pair(t){
  const apps=[reader('first'),reader('second')];
  const h=await historyFixture(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  await h.save(project());
  const path='/api/agent/v1/connectors';
  for(const {id:connector,generation} of (await h.api(path)).connectors)
    await h.api(path,{connector,generation,enabled:true});
  const [a,b]=apps.map(app=>link(h,app));
  return {h,apps,a,b};
}

test('another application compares the whole current index without receiving a cursor, note or grant',async t=>{
  const {h,a,b,apps}=await pair(t);
  assert.equal((await b.handoff(id,{expected:await a.handoff(id)})).state,'empty');
  const first=await h.note(1,'hypothesis','不在首页的待核假设');
  for(let i=1;i<=18;i++)await h.note(1,'hypothesis','模拟记录 '+i);
  const one=await a.resume(id),two=await b.resume(id);
  assert.equal(one.next,2);assert.deepEqual(one.items,two.items);assert.notEqual(one.revision,two.revision);
  assert.ok(!one.items.some(n=>n.id===first.id));
  await assert.rejects(b.resume(id,{page:2,revision:one.revision}),{status:409});
  const pg=await b.resume(id,{page:2,revision:two.revision});
  assert.equal(Object.hasOwn(pg,'exchange'),false);assert.equal(pg.items.length,3);
  const before=h.select('SELECT total_changes() n');
  const expected=await a.handoff(id),r=await b.handoff(id,{expected});
  assert.equal(r.state,'same_view');assert.deepEqual(r.differences,[]);assert.equal(r.current.total,19);
  assert.notEqual(r.current.reader,expected.reader);
  assert.equal(r.current.index,expected.index);
  for(const term of [one.revision,two.revision,first.id,first.text,one.title,one.demandVersion,apps[0].token,'示例','模拟','https:'])
    assert.equal(JSON.stringify([expected,r]).includes(term),false,'核对单只能包含最小范围');
  assert.equal((await a.handoff(id,{expected})).state,'same_reader');
  assert.deepEqual(h.select('SELECT total_changes() n'),before);
  const demandVersion=await h.version(1);
  await h.call(1,'',{op:'correct',id:first.id,baseVersion:1,demandVersion,eventId:'edit',kind:'hypothesis',text:'订正第一条'});
  const edited=await b.handoff(id,{expected});
  assert.equal(edited.state,'changed');assert.deepEqual(edited.differences,['memory']);
  assert.equal(edited.current.total,expected.total);
  await h.call(1,'',{op:'withdraw',id:first.id,baseVersion:2,demandVersion,eventId:'del'});
  const removed=await a.handoff(id,{expected:edited.current});
  assert.equal(removed.state,'changed');assert.equal(removed.current.total,18);
  await h.save(project(1,{title:'已更名'}));
  assert.deepEqual((await b.handoff(id,{expected:removed.current})).differences,['project']);
  await h.save(project(1,{visibility:'private'}));
  await assert.rejects(b.handoff(id,{expected}),{status:404});
});

test('a handoff is read-only, bounded to a workspace and unusable in place of an analysis grant',async t=>{
  const {h,a,b,apps}=await pair(t);
  const packet=await a.handoff(id);
  let sends=0;
  const monitor=link(h,apps[1],(u,o)=>{sends++;return agentApi(new Request(u,o),h.db,h.env);});
  for(const patch of [{scope:'personal'},{total:-1},{token:'unused'},{demandId:'2'},{requiresHumanDecision:false},
    {reader:'bad'},{analysis:{question:'private&company=other'}},{workspace:'f'.repeat(64)}])
    await assert.rejects(monitor.handoff(id,{expected:{...packet,...patch}}),{cliCode:'HANDOFF_INVALID'});
  for(const options of [{question:''},{expected:packet,question:'quality'},{page:2},null])
    await assert.rejects(monitor.handoff(id,options),{cliCode:'HANDOFF_INVALID'});
  await assert.rejects(link(h,apps[1],null,'https://other.example').handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  await assert.rejects(link(h,{...apps[1],company:'west'}).handoff(id,{expected:packet}),{cliCode:'HANDOFF_INVALID'});
  assert.equal(sends,0);
  await assert.rejects(b.handoff(id,{question:'quality'}),{status:403});
  const old=link(h,apps[1],async()=>{
    const view=await b.resume(id);
    return Response.json(view);
  });
  await assert.rejects(old.handoff(id),{cliCode:'HANDOFF_UNAVAILABLE'});
  assert.equal((await old.resume(id)).total,0);
});

test('never return a mixed handoff while an analysis or a note changes in flight',async t=>{
  const h=await fixture(t);
  const app=reader('combined',true);
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...h.apps,app]);
  await h.toggle(app,true);
  await h.submit(h.report);await h.submit(h.warehouse);
  const during=callback=>{
    let once=true;
    return link(h,app,async(u,o)=>{
      assert.equal(o.method,'GET');
      const response=await agentApi(new Request(u,o),h.db,h.env);
      if(once&&u.searchParams.get('view')==='lead-comparison'){
        once=false;
        await callback();
      }
      return response;
    }).handoff(id,{question:'quality'});
  };
  await assert.rejects(during(()=>h.submit(h.report)),{cliCode:'HANDOFF_CHANGED'});
  await assert.rejects(during(()=>h.command({op:'add',kind:'action',text:'复查关联'})),{status:409});
  await assert.rejects(during(()=>h.toggle(app,false)),{status:401});
});

test('clean CLI processes see an accepted hypothesis and a late data revision, then lose access independently',async()=>{
  await exchangeDemo(rehearseProject);
});

test('switching segments invalidates the old handoff even for the same project title',async t=>{
  const {h,a,b}=await pair(t);
  const row=project(1,{state:'实验中',sidStart:'2026-01-02',expStart:'2026-01-03',sid:'mock-current'});
  await h.save(row);
  await h.note(1,'action','只跟进本段');
  const expected=await a.handoff(id);
  assert.equal(expected.segment,1);assert.equal(expected.total,1);
  await h.save({...row,sidStart:'2026-01-07',expStart:'2026-01-08',
    segmentHistory:[{number:1,start:row.sidStart,closed:'2026-01-07',sid:row.sid}]});
  const moved=await b.handoff(id,{expected});
  assert.equal(moved.state,'changed');assert.equal(moved.current.segment,2);assert.equal(moved.current.total,0);
  assert.deepEqual(moved.differences,['project','segment','memory']);
});

test('exchange=1 exposes only an authorized digest, rejects pagination and leaves default reads untouched',async t=>{
  const {h,a,b,apps}=await pair(t);
  await h.note(1,'blocker','仅在有意阅读时返回正文');
  const first=await a.resume(id);
  const fetchIndex=(query,app=apps[0],route='resume')=>agentApi(new Request(
    url+'/api/agent/v1/projects/1/'+route+'?company=default&'+query,{headers:{authorization:'Bearer '+app.token}}),h.db,h.env);
  const response=await fetchIndex('exchange=1');
  assert.equal(response.status,200);
  const digest=await response.json();
  assert.equal(digest.revision,first.revision);assert.equal(digest.index,(await b.handoff(id)).index);
  assert.equal(digest.total,1);
  assert.deepEqual(Object.keys(digest).sort(),['company','demandId','demandVersion','index','needsReview','reader',
    'requiresHumanDecision','revision','schemaVersion','scope','segment','total','view']);
  assert.doesNotMatch(JSON.stringify(digest),/模拟项目|返回正文/);
  assert.equal((await fetchIndex('exchange=1&revision='+first.revision,apps[1])).status,409);
  for(const query of ['exchange=0','exchange=1&page=1','exchange=1&exchange=1','exchange=true'])
    assert.equal((await fetchIndex(query)).status,422);
  assert.equal((await fetchIndex('exchange=1',apps[0],'decisions')).status,422);
  assert.deepEqual(await a.resume(id),first);
});
