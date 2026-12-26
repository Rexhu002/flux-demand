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
  scope.ProjectMaterials.mount({querySelector:()=>host},{id:1,prdUrl});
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

test('an open PRD receives the first excerpt, distinguishes simultaneous sources and stops polling after revocation',async t=>{
  const {db,env,writer,reader,call,toggle,make}=await fixture(t);
  const apps=JSON.parse(env.FLOWDESK_AGENT_CONNECTORS);
  const other={...apps[0],id:'other-docs',label:'第二来源',token:crypto.randomUUID()};
  env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...apps,other]);
  await toggle(other.id);
  const second=projectClient({url:'https://local.example',company:'default',token:other.token},
    (url,init)=>agentApi(new Request(url,init),db,env));
  const view=()=>call(1,'view=materials');
  const empty=await view();
  await writer.recordMaterial(id,await make());
  const first=await view();
  const {key,revision:baseRevision}=(await second.context(id)).materials.binding;
  await second.recordMaterial(id,{schemaVersion:1,key,eventId:crypto.randomUUID(),baseRevision,state:'version',
    observedAt:new Date().toISOString(),sourceVersion:'v3'});
  const split=await view(),materials=(await reader.context(id)).materials;
  // The version labels are local to their providers. Neither supersedes the other.
  assert.equal(materials.summaryRead,true);
  assert.deepEqual(materials.readings,split.items);
  assert.deepEqual(split.items.map(n=>[n.source,n.sourceVersion,n.status,n.summary]),
    [['模拟资料 0','v2','summary','唯一授权摘要'],['第二来源','v3','link',undefined]]);
  await toggle('docs-0',false);
  const one=await view();
  await toggle(other.id,false);
  const revoked=await view();
  const answers=[empty,first,split,one,revoked],timers=new Map();
  const host={hidden:true,isConnected:true,querySelector:()=>({}),replaceChildren(){this.innerHTML='';}};
  const scope={document:Object.assign(new EventTarget(),{hidden:false}),performance,
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},demoMode:false,esc:String,URL};
  runInNewContext(readFileSync(new URL('../dist/project-history.js',import.meta.url),'utf8'),scope);
  const api={current:()=>true,request:async()=>answers.shift()};
  Object.assign(scope.ProjectHistory,{shared:r=>r.visibility!=='private',open:()=>api});
  const poll=async()=>{
    const jobs=[...timers].filter(([,ms])=>ms===60000);
    assert.equal(jobs.length,1);
    const [[fn]]=jobs;timers.delete(fn);fn();await new Promise(resolve=>setImmediate(resolve));
  };
  const root={querySelector:()=>host,hidden:false};
  const mount=extra=>scope.ProjectMaterials.mount(root,{id:1,prdUrl,...extra});
  for(const extra of [{prdUrl:''},{prdUrl:prdUrl+'?key=local'},{visibility:'private'}])mount(extra);
  assert.equal(answers.length,5);
  mount();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(host.hidden,true);
  await poll();
  assert.match(host.innerHTML,/已读摘要 · v2/);
  await poll();
  assert.match(host.innerHTML,/版本不同.*按来源核对/);
  assert.match(host.innerHTML,/<summary>模拟资料 0 · 已读摘要 · v2<\/summary>/);
  assert.match(host.innerHTML,/<summary>第二来源 · 仅核对版本 · v3<\/summary>/);
  await poll();
  assert.doesNotMatch(host.innerHTML,/版本不同|唯一授权摘要|模拟资料 0/);
  assert.match(host.innerHTML,/仅核对版本 · v3/);
  await poll();
  assert.equal(host.hidden,true);
  assert.equal(timers.size,0);
  for(const [row,response] of [[{archived:true},empty],[{state:'已结束'},empty],[{},{enabled:false,items:[]}]]){
    answers.push(response);
    mount(row);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(timers.size,0);
  }
  answers.push(empty,first);
  mount();
  await new Promise(resolve=>setImmediate(resolve));
  root.hidden=true;
  await poll();
  assert.equal(answers.length,1);
  assert.equal(timers.size,0);
  scope.ProjectMaterials.unmount();
});

test('connector activity includes only material receipt times from the current grant and keeps newer inbox activity',async t=>{
  const {api,env,select,writer,make,toggle}=await fixture(t);
  const settings=async()=>(await api('/api/agent/v1/connectors')).connectors;
  const received=async()=>(await settings()).find(a=>a.id==='docs-0').lastReceived;
  const materialTime=()=>select("SELECT max(received_at) AS at FROM project_materials WHERE connector='docs-0'")[0].at;
  assert.equal(await received(),null);
  const first=await make({observedAt:new Date(Date.now()-30000).toISOString()});
  await writer.recordMaterial(id,first);
  const saved=materialTime();
  assert.ok(saved);
  assert.equal(await received(),saved);
  assert.equal((await settings()).find(a=>a.id==='docs-1').lastReceived,null);
  assert.doesNotMatch(JSON.stringify(await settings()),/唯一授权摘要|方案第 2 节|docs\.example/);
  await writer.recordMaterial(id,first);
  assert.equal(await received(),saved);
  const policy=env.FLOWDESK_HISTORY_POLICY;
  env.FLOWDESK_HISTORY_POLICY='{}';
  assert.equal(await received(),null);
  env.FLOWDESK_HISTORY_POLICY=policy;
  const apps=JSON.parse(env.FLOWDESK_AGENT_CONNECTORS);
  apps[0].actions.push('memory.propose');
  env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(apps);
  assert.equal(await received(),null);
  await toggle('docs-0');
  assert.equal(await received(),null);
  await writer.recordMaterial(id,await make());
  assert.equal(await received(),materialTime());
  await toggle('docs-0',false);
  assert.equal(await received(),null);
  await toggle('docs-0');
  assert.equal(await received(),null);
  await writer.recordMaterial(id,await make());
  await writer.observation({demandId:id,type:'meeting',sourceId:'simulation',version:'1',
    occurredAt:new Date().toISOString(),summary:'待核对建议'});
  const inbox=select("SELECT received_at FROM project_inbox WHERE connector='docs-0'")[0].received_at;
  assert.equal(await received(),inbox);
  await writer.recordMaterial(id,await make({sourceVersion:'v3'}));
  assert.equal(await received(),materialTime());
});
