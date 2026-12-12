import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {hydrateSidDaily,splitSidChange,sidPageStatements} from '../server/sid-storage.mjs';

const actor={issuer:'example',subject:'editor',owner:true};
const change=v=>({c:'demands',k:'11',v});
const sample=(cost=1.25)=>({date:'2025-01-10',sid:'123',placement:'推荐',impressions:20,clicks:1,spend:cost,deep:0,updatedAt:'2025-01-12T00:00:00Z'});
const demand=()=>({id:11,title:'换组',cat:'流量策略',state:'实验中',priority:'P1 高',owner:'',created:'2025-01-01',updated:'2025-01-12',logs:[],
  segmentHistory:[{number:1,closed:'2025-01-09',sidDaily:[{...sample(0),sid:'old',date:'2025-01-02'}]}],
  sidDaily:[sample(),{...sample(2),sid:'234',placement:'搜索'}]});
const request=(db,body=null,company='default',user=actor,tail='')=>workspaceApi(new Request('https://local/api/workspace?company='+company+tail,
  body?{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}:{}),db,'',user);
const write=(db,revision,v,company)=>request(db,{revision,changes:[change(v)]},company);
async function read(db,company,user,view){
  const res=await request(db,null,company,user,view),data=await res.json();
  assert.equal(res.status,200,data.error);
  if(data.seriesFormat)FlowHomeSeries.expandWorkspace(data.records.demands);
  return data.records.demands;
}
function fixture(t){
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('north','北方','',1)")]);
  return db;
}
test('separate SID pages survive changes, segment switch, pruning and scoped deletion',async t=>{
  const db=fixture(t),n=()=>db.prepare('SELECT count(*) AS n FROM workspace_sid_pages').all().results[0].n;
  const original=demand(),other={...demand(),title:'同编号',sidDaily:[sample(6)]};
  assert.equal((await write(db,0,original)).status,200);
  assert.equal((await write(db,0,other,'north')).status,200);
  assert.equal(n(),4);
  const raw=db.prepare("SELECT payload FROM workspace_records WHERE collection='demands'").all().results[0].payload;
  assert.doesNotMatch(raw,/impressions/);
  assert.equal((await write(db,1,JSON.parse(raw))).status,400,'reject forged page references');
  assert.deepEqual(await read(db),[original]);
  const switched={...original,segmentHistory:[...original.segmentHistory,{number:2,sidDaily:original.sidDaily}],sidDaily:[sample(18)]};
  assert.equal((await write(db,1,switched)).status,200);
  assert.equal(n(),5);
  assert.equal((await write(db,1,original)).status,409);
  assert.deepEqual(await read(db,'default',actor,'&view=reporting&series=1'),[switched]);
  assert.deepEqual(await read(db,'north'),[other]);
  assert.equal((await write(db,2,{...original,segmentHistory:[],sidDaily:[]})).status,200);
  assert.equal(n(),2);
  assert.equal((await write(db,1,null,'north')).status,200);
  assert.equal(n(),0);
});
test('page mutations share revision guards and a failed page insert rolls back the parent and audit',async t=>{
  const db=fixture(t),original=demand();
  assert.equal((await write(db,0,original)).status,200);
  const next={...original,title:'不要提交',sidDaily:[sample(15)]};
  const {change:core,pages}=await splitSidChange(change(next));
  db.batch(sidPageStatements(db,null,[core],pages,{guardSql:'SELECT 1 WHERE 0',guardArgs:[]}));
  assert.deepEqual(await read(db),[original]);
  const before=db.prepare('SELECT count(*) n FROM audit_events').all().results[0].n;
  db.batch([db.prepare("CREATE TRIGGER simulate_failure BEFORE INSERT ON workspace_sid_pages BEGIN SELECT RAISE(ABORT,'disk');END")]);
  assert.equal((await write(db,1,next)).status,503);
  assert.deepEqual(await read(db),[original]);
  assert.equal(db.prepare('SELECT revision FROM workspace_head').all().results[0].revision,1);
  assert.equal(db.prepare('SELECT count(*) n FROM audit_events').all().results[0].n,before);
});
test('private results stay private, incomplete or replaced generations cannot silently read as empty or current',async t=>{
  const db=fixture(t),original={...demand(),visibility:'private'};
  assert.equal((await write(db,0,original)).status,200);
  const parent=JSON.parse(db.prepare("SELECT payload FROM workspace_records WHERE record_id='11'").all().results[0].payload);
  const next={...original,sidDaily:[sample(9)]};
  assert.equal((await write(db,1,next)).status,200);
  await assert.rejects(hydrateSidDaily(db,null,[parent]),e=>e.status===409);
  db.batch([db.prepare("UPDATE workspace_sid_pages SET payload='[{}]' WHERE segment=2")]);
  assert.deepEqual(await read(db,'default',{...actor,subject:'other'}),[]);
  assert.equal((await request(db)).status,409);
  db.batch([db.prepare('DELETE FROM workspace_sid_pages WHERE segment=2')]);
  assert.equal((await request(db)).status,409);
});
test('offline copy checks both scopes, keeps source intact, preserves queue and creates a reversible inline copy',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sid-upgrade-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=name=>join(dir,name+'.sqlite');
  const run=(from,to,...args)=>spawnSync(process.execPath,['scripts/sid-storage-copy.mjs','--input',file(from),'--output',file(to),...args],
    {cwd:new URL('../',import.meta.url),encoding:'utf8'});
  const row=demand(),data=JSON.stringify(row);
  let db=openDatabase(file('legacy'));
  db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('north','北方','',1)"),
    db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','11',?)").bind(data),
    db.prepare("INSERT INTO company_records(company_id,collection,record_id,payload) VALUES('north','demands','11',?)").bind(data),
    db.prepare("INSERT INTO experiment_sources VALUES('default','mock')")]);
  db.close();
  const forward=run('legacy','new');
  assert.equal(forward.status,0,forward.stderr);
  assert.equal(JSON.parse(forward.stdout).observations,6);
  assert.notEqual(run('new','legacy').status,0);
  const back=run('new','rollback','--inline');assert.equal(back.status,0,back.stderr);
  for(const name of ['legacy','new','rollback']){
    db=openDatabase(file(name));
    assert.deepEqual(await read(db),[row]);
    assert.deepEqual(await read(db,'north'),[row]);
    assert.equal(db.prepare('SELECT count(*) n FROM workspace_sid_pages').all().results[0].n,name==='new'?4:0);
    assert.equal(db.prepare('SELECT count(*) n FROM experiment_seed').all().results[0].n,0);
    db.close();
  }
  db=openDatabase(file('new'));
  db.batch([db.prepare("UPDATE workspace_sid_pages SET payload='[]'")]);db.close();
  assert.notEqual(run('new','bad','--inline').status,0);
  assert.equal(existsSync(file('bad')),false);
});
test('personnel rules see both full generations and never load another principal’s private pages',async t=>{
  const db=fixture(t),first={...demand(),visibility:'private'},next={...first,title:'同组改名'};
  assert.equal((await write(db,0,first)).status,200);
  let calls=0;
  const demandPolicy={needsPrevious:true,validate:async(_actor,previous,value)=>{
    calls++;
    assert.deepEqual(previous,first);
    assert.deepEqual(value,next);
    return ['title'];
  }};
  const apply=(revision,user)=>request(db,{revision,changes:[change(next)]},'default',{...user,demandPolicy});
  assert.equal((await apply(1,actor)).status,200);
  assert.equal(calls,1);
  db.batch([db.prepare('DELETE FROM workspace_sid_pages')]);
  assert.equal((await apply(2,{...actor,subject:'other'})).status,403);
  assert.equal(calls,1);
});
test('rollback refuses a single demand beyond the legacy limit and keeps the whole paged source',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sid-large-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'source.sqlite'),out=join(dir,'old.sqlite');
  const row=demand();
  row.sidDaily=Array.from({length:6800},(_,i)=>({...sample(),sid:String(i)}));
  assert.ok(Buffer.byteLength(JSON.stringify(row))>900000);
  let db=openDatabase(file);
  try{assert.equal((await write(db,0,row)).status,200);}finally{db.close();}
  const res=spawnSync(process.execPath,['scripts/sid-storage-copy.mjs','--input',file,'--output',out,'--inline'],
    {cwd:new URL('../',import.meta.url),encoding:'utf8'});
  assert.notEqual(res.status,0);
  assert.match(res.stderr,/900 KB/);
  assert.equal(existsSync(out),false);
  db=openDatabase(file);
  try{assert.deepEqual(await read(db),[row]);}finally{db.close();}
});
