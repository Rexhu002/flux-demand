import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {historyFixture,project,member} from './history-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {pruneProjectInbox} from '../server/agent-memory.mjs';
import {projectClient} from '../adapters/project/client.mjs';
const prdUrl='https://docs.example/demo',id='1';
async function fixture(t){
  const apps=[['project.materials.record'],['project.materials.summary'],[]].map((extra,i)=>({
    id:'docs-'+i,label:'模拟资料 '+i,company:'default',token:'mock-'+String(i).repeat(38),demandIds:[id,'2'],
    actions:['project.context.read','project.materials.read',...extra]}));
  const {db,env,save,api,...rest}=await historyFixture(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),
    FLOWDESK_HISTORY_POLICY:JSON.stringify({default:{materials:true}})}});
  await save(project(1,{prdUrl}));
  await save(project(2,{prdUrl:prdUrl+'?secret=hidden'}));
  const toggle=async (connector,enabled=true)=>{
    const path='/api/agent/v1/connectors',current=await api(path);
    const {generation}=current.connectors.find(a=>a.id===connector);
    await api(path,{connector,enabled,generation});
  };
  for(const app of apps)await toggle(app.id);
  const [writer,reader,legacy]=apps.map(({token})=>projectClient({url:'https://local.example',company:'default',token},
    (url,init)=>agentApi(new Request(url,init),db,env)));
  const make=async(extra={})=>{
    const {key,revision}=(await writer.context(id)).materials.binding;
    return {schemaVersion:1,key,eventId:crypto.randomUUID(),baseRevision:revision,observedAt:new Date().toISOString(),
      state:'summary',sourceVersion:'v2',scope:'方案第 2 节',summary:'唯一授权摘要',generated:true,
      expiresAt:new Date(Date.now()+3600000).toISOString(),...extra};
  };
  return {db,env,api,save,...rest,writer,reader,legacy,toggle,make};
}
test('explicit PRD reader grants allow the verified excerpt only, never fetch a link or revive obsolete summaries',async t=>{
  const {writer,reader,legacy,toggle,call,make,select}=await fixture(t);
  const link=async(client=reader)=>(await client.context(id)).materials;
  const original=await link();
  assert.equal(original.contentRead,false);
  assert.equal(original.summaryRead,false);
  assert.equal((await writer.context('2')).materials.binding,undefined);
  const data=await make();
  await assert.rejects(reader.recordMaterial(id,data),{status:403});
  await assert.rejects(writer.recordMaterial(id,{...data,scope:'',payload:'未经授权的原文'}),{status:422});
  await assert.rejects(writer.recordMaterial('2',data),{status:409});
  assert.equal((await writer.recordMaterial(id,data)).replayed,false);
  assert.equal((await writer.recordMaterial(id,data)).replayed,true);
  await assert.rejects(writer.recordMaterial(id,{...data,summary:'换文'}),{status:409});
  const read=await link();
  assert.equal(read.contentRead,false);
  assert.equal(read.summaryRead,true);
  assert.equal(read.readings[0].scope,'方案第 2 节');
  assert.equal(read.readings[0].generated,true);
  for(const client of [writer,legacy])assert.ok(!JSON.stringify(await link(client)).includes('唯一授权摘要'));
  const view=await call(1,'view=materials');
  assert.ok(Number.isFinite(Date.parse(view.checkedAt)));
  assert.equal(view.items[0].summary,'唯一授权摘要');
  await call(1,'view=materials',null,403,'default',member);
  const notice=await make({state:'version',sourceVersion:'v3'});
  for(const key of ['scope','summary','generated','expiresAt'])delete notice[key];
  await writer.recordMaterial(id,notice);
  const stale=(await link()).readings[0];
  assert.equal(stale.status,'stale');
  assert.equal(stale.readVersion,'v2');assert.equal(stale.sourceVersion,'v3');
  assert.equal(stale.summary,undefined);
  assert.equal(select('SELECT count(*) n FROM project_materials WHERE outline IS NOT NULL')[0].n,0);
  assert.equal((await writer.recordMaterial(id,data)).replayed,true);
  await assert.rejects(writer.recordMaterial(id,{...data,eventId:'late'}),{status:409});
  assert.equal((await link()).summaryRead,false);
  await toggle('docs-0',false);
  await assert.rejects(writer.context(id),{status:401});
  assert.deepEqual((await link()).readings,[]);
  assert.equal(select('SELECT count(*) n FROM project_materials')[0].n,0);
});
test('expired, deleted, re-bound, private and opted-out PRD sources are fenced, with no title or summary in the workspace',async t=>{
  const {db,writer,reader,api,env,call,save,make,select}=await fixture(t);
  const data=await make();
  await writer.recordMaterial(id,data);
  assert.ok(!JSON.stringify(await api('/api/workspace')).includes(data.summary));
  db.batch([db.prepare("UPDATE project_materials SET expires_at='2020-01-01T00:00:00.000Z'")]);
  const row=(await reader.context(id)).materials.readings[0];
  assert.equal(row.status,'expired');assert.equal(row.summary,undefined);
  await pruneProjectInbox(db);
  assert.equal(select('SELECT outline FROM project_materials')[0].outline,null);
  await save(project(1,{prdUrl:prdUrl+'/new'}));
  await assert.rejects(writer.recordMaterial(id,data),{status:409});
  assert.deepEqual((await call(1,'view=materials')).items,[]);
  await writer.recordMaterial(id,await make());
  env.FLOWDESK_HISTORY_POLICY='{}';
  assert.equal((await call(1,'view=materials')).enabled,false);
  assert.equal((await reader.context(id)).materials.readings,undefined);
  await assert.rejects(writer.recordMaterial(id,data),{status:403});
  await save(project(1,{visibility:'private',prdUrl:prdUrl+'/new'}));
  assert.equal(select('SELECT count(*) n FROM project_materials')[0].n,0);
  await assert.rejects(reader.context(id),{status:404});
});

test('a receipt that expires in the write queue cannot displace a still-authorized summary',async t=>{
  const {writer,reader,make,select}=await fixture(t);
  const at=Date.now(),stamp=delta=>new Date(at+delta).toISOString();
  await writer.recordMaterial(id,await make({observedAt:stamp(-60000)}));
  const incoming=await make({observedAt:stamp(-30000),expiresAt:stamp(-10000),summary:'过期的替代内容'});
  // The JS preflight still sees a valid receipt. SQLite observes the actual
  // commit clock, as it would after waiting for another writer.
  const clock=t.mock.method(Date,'now',()=>at-20000);
  await assert.rejects(writer.recordMaterial(id,incoming),{status:409});
  clock.mock.restore();
  const [retained]=(await reader.context(id)).materials.readings;
  assert.equal(retained.summary,'唯一授权摘要');
  assert.equal(retained.revision,1);
  assert.equal(select('SELECT count(*) n FROM project_materials')[0].n,1);
});

test('PRD excerpts expire independently of pending downloads and polls, even with a slow client clock',async()=>{
  const origin=Date.parse('2026-04-08T16:00:00.000Z'),stamp=ms=>new Date(origin+ms).toISOString();
  let now=0,sequence=0,finish,downloads=0;
  const timers=new Map(),button={},events=new EventTarget();
  const host={hidden:true,isConnected:true,querySelector:()=>button,replaceChildren(){this.innerHTML='';}};
  const scope={
    Date:class extends Date{static now(){return origin+now-3600000;}},performance:{now:()=>now},
    document:Object.assign(events,{hidden:false,createElement:()=>({click:()=>downloads++})}),
    setTimeout(fn,delay){timers.set(++sequence,{fn,at:now+delay});return sequence;},
    clearTimeout(id){timers.delete(id);},demoMode:false,esc:s=>s,toast(){},URL,Blob
  };
  const advance=ms=>{
    now+=ms;
    for(const [id,{fn,at}] of [...timers])if(at<=now&&timers.delete(id))fn();
  };
  runInNewContext(readFileSync(new URL('../dist/project-history.js',import.meta.url),'utf8'),scope);
  const api={current:()=>true,request:()=>new Promise(resolve=>{finish=resolve;})};
  Object.assign(scope.ProjectHistory,{shared:()=>true,open:()=>api});
  const item={source:'模拟资料',status:'summary',readVersion:'v1',observedAt:stamp(-5000)};
  const answer=async checkedAt=>{
    finish({enabled:true,checkedAt:stamp(checkedAt),items:[
      {...item,expiresAt:stamp(500),summary:'到期摘录',scope:'到期范围'},
      {...item,expiresAt:stamp(1500),summary:'另一个摘要',scope:'另一个范围'}]});
    await Promise.resolve();
    await Promise.resolve();
  };
  scope.ProjectMaterials.mount({querySelector:()=>host},{id:1});
  await answer(0);
  assert.match(host.innerHTML,/到期摘录/);
  button.onclick();
  advance(500);
  assert.doesNotMatch(host.innerHTML,/到期摘录|到期范围/);
  assert.match(host.innerHTML,/摘要授权已过期/);
  assert.match(host.innerHTML,/另一个摘要/);
  // A reply that was valid when sent cannot revive the expired excerpt.
  await answer(0);
  assert.doesNotMatch(host.innerHTML,/到期摘录|到期范围/);
  assert.equal(downloads,0);
  advance(1000);
  assert.doesNotMatch(host.innerHTML,/另一个摘要|另一个范围/);
  assert.equal((host.innerHTML.match(/摘要授权已过期/g)||[]).length,2);
  scope.ProjectMaterials.unmount();
  assert.equal(timers.size,0);
});
