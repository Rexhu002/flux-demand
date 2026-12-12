import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {sidPageLimit} from '../server/sid-storage.mjs';

const source=readFileSync(new URL('../dist/database.js',import.meta.url),'utf8');
const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
const api=(db,body,path='/api/workspace',actor=null)=>workspaceApi(new Request('http://local'+path,body?
  {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,template,actor);
function setup(t){
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  return db;
}
function demand(id=1,length=1){
  const daily=Array.from({length},(_,i)=>({sid:'s'+i,date:'2026-03-18',placement:'导航',impressions:200+i,clicks:9,
    deep:1,spend:9.123,updatedAt:'2026-03-19T10:00:00Z'}));
  return {id,title:'按天核对',state:'实验中',rank:id,cat:'流量策略',priority:'P1 高',owner:'a',created:'2026-01-01',updated:'2026-03-20',
    logs:[],segmentHistory:[{number:1,sidDaily:[{...daily[0],sid:'旧分段'}]}],sidDaily:daily};
}
const change=v=>({c:'demands',k:String(v.id),v});
const job=(db,id='a'.repeat(64),path,actor)=>(action,fields)=>api(db,{restore:{action,id,...fields}},path,actor);
const first=(db,sql)=>db.prepare(sql).all().results[0];
const count=(db,table)=>first(db,'SELECT COUNT(*) n FROM '+table).n;

test('a large demand restores in full after lost upload and commit responses, with no second write',async t=>{
  const db=setup(t),backup={demands:[demand(1,8000)],reportHistory:[],tools:[],revenue:[]};
  assert.ok(Buffer.byteLength(JSON.stringify(backup))>1024*1024);
  const uploads=[],lost=new Set(['part','commit']);
  const ctx=vm.createContext({Blob,crypto,console,companyId:'default',demoMode:false,document:{addEventListener(){},querySelector(){return null;}},
    rankPool:r=>r,readDemands:JSON.parse,render(){},toast(){},rows:[],fetch:async(path,options)=>{
      const body=options.body&&JSON.parse(options.body),action=body?.restore?.action;
      if(action)uploads.push(action);
      const response=await api(db,body,path);
      if(response.ok&&lost.delete(action))throw Error(action+' response lost');
      return response;
    }});
  vm.runInContext(source+"\nworkspaceState={revision:0,projection:'work',records:{demands:[],tools:[],revenue:[]}}",ctx);
  await assert.rejects(ctx.mergeBackup(backup),/part response lost/);
  assert.equal(count(db,'workspace_records'),0);
  assert.equal(count(db,'workspace_sid_pages'),0);
  const part=first(db,'SELECT payload FROM backup_restore_parts').payload;
  assert.ok(Buffer.byteLength(part)<1024*1024);
  const row=JSON.parse(part)[0].v;
  assert.equal(row.sidDaily.count,8000);
  const pages=count(db,'workspace_sid_restore');
  assert.equal(pages,row.sidDaily.pages+1);
  assert.ok(pages>2);
  assert.ok(first(db,'SELECT max(length(CAST(payload AS BLOB))) bytes FROM workspace_sid_restore').bytes<=sidPageLimit);
  await assert.rejects(ctx.mergeBackup(backup),/commit response lost/);
  assert.equal(count(db,'workspace_sid_pages'),pages);
  assert.equal(count(db,'workspace_sid_restore'),0);
  assert.equal(count(db,'backup_restore_parts'),0);
  await assert.rejects(ctx.mergeBackup({...backup,demands:[demand(2)]}),/工作区已更新/);
  await ctx.mergeBackup(backup);
  assert.deepEqual(uploads,['begin','part','begin','part','commit']);
  assert.equal(vm.runInContext('workspaceState.revision',ctx),1);
  const full=await (await api(db)).json();
  assert.equal(full.revision,1);
  assert.deepEqual(full.records.demands,backup.demands);
  const huge=demand(2);
  huge.sidDaily[0].placement='界'.repeat(2800000);
  await assert.rejects(ctx.mergeBackup({...backup,demands:[huge]}),/8 MiB/);
  assert.equal(uploads.length,5);
});

test('invalid references, changed retries, corrupt pages and expired jobs cannot promote SID data',async t=>{
  const db=setup(t),send=job(db),row=demand();
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  const upload=v=>send('part',{index:0,changes:[change(v)]});
  const ref={format:'sid-pages-v1',count:1,pages:1,hash:'c'.repeat(64)};
  assert.equal((await upload({...row,sidDaily:ref})).status,400);
  assert.equal((await upload({...row,segmentHistory:[{sidDaily:ref}]})).status,400);
  assert.equal((await upload({...row,desc:'x'.repeat(900000)})).status,413);
  assert.equal(count(db,'workspace_sid_restore'),0);
  assert.equal((await upload(row)).status,200);
  assert.equal((await upload(demand(1,2400))).status,409);
  assert.equal(count(db,'workspace_sid_restore'),2);
  db.batch([db.prepare("UPDATE workspace_sid_restore SET payload='[{}]' WHERE segment=1")]);
  assert.equal((await send('commit')).status,409);
  assert.equal(count(db,'workspace_records'),0);
  assert.equal(count(db,'workspace_sid_pages'),0);
  assert.equal(count(db,'workspace_sid_restore'),2);
  db.batch([db.prepare("UPDATE backup_restore_jobs SET expires_at=0")]);
  assert.equal((await job(db,'b'.repeat(64))('begin',{revision:0,parts:1})).status,200);
  assert.equal(count(db,'workspace_sid_restore'),0);
  assert.equal(count(db,'backup_restore_parts'),0);
});

test('legacy inline rows and pre-upgrade stages compare by full content, including historical observations',async t=>{
  const db=setup(t),row=demand(),fields={index:0,changes:[change(row)]};
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify(row))]);
  let send=job(db);
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  assert.equal((await send('part',fields)).status,200);
  assert.equal((await send('commit')).status,200);
  assert.equal(count(db,'workspace_sid_pages'),0);
  assert.equal(first(db,'SELECT payload FROM workspace_records').payload,JSON.stringify(row));
  send=job(db,'b'.repeat(64));
  assert.equal((await send('begin',{revision:1,parts:1})).status,200);
  const prior=demand(2);
  db.batch([db.prepare("INSERT INTO backup_restore_parts(scope,id,part,payload) VALUES('default',?,0,?)")
    .bind('b'.repeat(64),JSON.stringify([change(prior)]))]);
  assert.equal((await send('part',{index:0,changes:[change(prior)]})).status,200);
  assert.equal((await send('commit')).status,200);
  assert.equal(count(db,'workspace_sid_pages'),0);
  send=job(db,'c'.repeat(64));
  assert.equal((await send('begin',{revision:2,parts:1})).status,200);
  row.segmentHistory[0].sidDaily[0].clicks++;
  assert.equal((await send('part',fields)).status,200);
  assert.equal((await send('commit')).status,409);
  assert.equal((await (await api(db)).json()).revision,2);
});

test('commit revalidates hydrated rows and promotes only the selected company in one transaction',async t=>{
  const db=setup(t),id=crypto.randomUUID(),path='/api/workspace?company='+id,row=demand(1,32),calls=[];
  assert.equal((await api(db,{id,version:0,markdown:template},'/api/companies')).status,200);
  const send=job(db,'d'.repeat(64),path,{demandPolicy:{validate:async(_actor,_old,next)=>{
    calls.push(next.sidDaily.length);
    assert.deepEqual(next,row);
    if(calls.length===2)throw Object.assign(Error('policy changed'),{status:403});
    return [];
  }}});
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  assert.equal((await send('part',{index:0,changes:[change(row)]})).status,200);
  assert.equal((await send('commit')).status,403);
  assert.equal(count(db,'workspace_sid_pages'),0);
  assert.equal(count(db,'company_records'),0);
  db.batch([db.prepare("CREATE TRIGGER reject_core BEFORE INSERT ON company_records BEGIN SELECT RAISE(ABORT,'UNIQUE constraint failed'); END")]);
  assert.equal((await send('commit')).status,409);
  assert.equal(count(db,'workspace_sid_pages'),0);
  assert.equal(count(db,'workspace_sid_restore'),2);
  db.batch([db.prepare('DROP TRIGGER reject_core')]);
  assert.equal((await send('commit')).status,200);
  assert.equal((await send('commit')).status,200);
  assert.deepEqual(calls,[32,32,32,32]);
  assert.equal(first(db,'SELECT company_id FROM workspace_sid_pages').company_id,id);
  assert.equal(count(db,'workspace_sid_restore'),0);
  assert.deepEqual((await (await api(db,null,path)).json()).records.demands,[row]);
  assert.deepEqual((await (await api(db)).json()).records.demands,[]);
});

test('one demand can reach the exact 8 MiB request limit, including its restore envelope',async t=>{
  const db=setup(t),v=demand(1,128),id='e'.repeat(64),send=job(db,id);
  const fields={index:0,changes:[change(v)]};
  const bytes=()=>Buffer.byteLength(JSON.stringify({restore:{id,action:'part',...fields}}));
  const extra=8*1024*1024-bytes(),perRow=Math.floor(extra/v.sidDaily.length);
  for(const entry of v.sidDaily)entry.placement+='x'.repeat(perRow);
  v.sidDaily[0].placement+='x'.repeat(extra%v.sidDaily.length+1);
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  assert.equal((await send('part',fields)).status,413);
  assert.equal(count(db,'workspace_sid_restore'),0);
  v.sidDaily[0].placement=v.sidDaily[0].placement.slice(0,-1);
  assert.equal(bytes(),8*1024*1024);
  assert.equal((await send('part',fields)).status,200);
  assert.equal((await send('commit')).status,200);
  const restored=await (await api(db)).json();
  assert.deepEqual(restored.records.demands,[v]);
});

test('future SID observations are rejected on upload and legacy commit, while identical existing observations survive',async t=>{
  const db=setup(t),row=demand(),fields={index:0,changes:[change(row)]};
  row.segmentHistory[0].sidDaily[0].date='9999-01-01';
  let send=job(db);
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  assert.equal((await send('part',fields)).status,400);
  assert.equal(count(db,'workspace_sid_restore'),0);
  db.batch([db.prepare("INSERT INTO backup_restore_parts(scope,id,part,payload) VALUES('default',?,0,?)")
    .bind('a'.repeat(64),JSON.stringify(fields.changes))]);
  assert.equal((await send('commit')).status,400);
  assert.equal(count(db,'workspace_records'),0);
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify(row))]);
  send=job(db,'b'.repeat(64));
  assert.equal((await send('begin',{revision:0,parts:1})).status,200);
  assert.equal((await send('part',fields)).status,200);
  assert.equal((await send('commit')).status,200);
  assert.deepEqual((await (await api(db)).json()).records.demands,[row]);
});
