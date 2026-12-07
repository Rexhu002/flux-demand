import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
const dueAt='2026-12-01T01:00:00.000Z';
function reminder(){
  return {id:crypto.randomUUID(),kind:'date',status:'open',title:'跟进研发排期',owner:'Rex',demandId:null,segment:0,sid:'',controlSid:'',
    placement:'',dueAt,minDays:0,snoozeUntil:'',ruleKey:'',reason:'',createdAt:dueAt,updatedAt:dueAt};
}
function request(db,path,body){
  return workspaceApi(new Request('http://local'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,template);
}
const changes=(revision,row)=>({revision,changes:[{c:'assistantItems',k:row.id,v:row}]});

test('assistant reminders persist after upgrading a pre-assistant DB and retain existing workspace records',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-assistant-')),file=join(dir,'workspace.db');
  let db;
  try{
    const old=new DatabaseSync(file);
    try{
      old.exec('CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)');
      for(const name of ['0000_workspace.sql','0001_companies.sql','0002_saved_work.sql']){
        old.exec(readFileSync(new URL('../drizzle/'+name,import.meta.url),'utf8'));
        old.prepare('INSERT INTO schema_migrations VALUES (?)').run(name);
      }
      old.prepare('INSERT INTO workspace_records VALUES (?,?,?)').run('tools','original',JSON.stringify({id:'original',name:'历史链接',url:'https://example.org/'}));
    }finally{old.close();}
    db=openDatabase(file);
    const item=reminder(),path='/api/workspace';
    const initial=await (await request(db,path)).json();
    assert.deepEqual(initial.records.assistantItems,[]);
    assert.equal(initial.records.tools[0].id,'original');
    assert.equal((await request(db,path,changes(0,item))).status,200);
    assert.equal((await request(db,path,changes(1,{...item,kind:'days',dueAt:''}))).status,400);
    assert.equal((await request(db,path,changes(0,{...item,status:'done'}))).status,409);
    db.close();db=openDatabase(file);
    assert.deepEqual((await (await request(db,path)).json()).records.assistantItems,[item]);
  }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});

test('assistant actions are scoped to the selected company',async()=>{
  const db=openDatabase(':memory:');
  try{
    const id=crypto.randomUUID(),path='/api/workspace?company='+id;
    assert.equal((await request(db,'/api/companies',{id,markdown:template,version:0})).status,200);
    const rule={...reminder(),kind:'rule',demandId:9,dueAt:'',ruleKey:'agenda:9:2026-12-01',status:'ignored'};
    const experiment={...reminder(),kind:'days',demandId:9,segment:1,controlSid:'A',sid:'B',dueAt:'',minDays:3};
    assert.equal((await request(db,path,changes(0,rule))).status,200);
    assert.equal((await request(db,path,changes(1,experiment))).status,200);
    const loaded=(await (await request(db,path)).json()).records.assistantItems;
    assert.ok(loaded.some(r=>r.ruleKey===rule.ruleKey&&r.status==='ignored'));
    assert.ok(loaded.some(r=>r.sid==='B'&&r.minDays===3));
    assert.deepEqual((await (await request(db,'/api/workspace')).json()).records.assistantItems,[]);
  }finally{db.close();}
});

test('demo assistant items survive reload and importing a backup that predates reminders',async()=>{
  const source=readFileSync(new URL('../dist/database.js',import.meta.url),'utf8'),store=new Map();
  const localStorage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)};
  const element={};
  function page(companyId,workAssistant=true){
    const ctx=vm.createContext({companyId,demoMode:true,localStorage,fetch:async()=>Response.json({workAssistant}),document:{addEventListener(){},querySelector(){return element;}},
      loadCompanyProfile(){},readCompanyDirectory(){},loadHiveDemo(){return {revision:0,records:{demands:[],revenue:[],tools:[]}};},
      hiveFixture:{asOf:'2026-12-01'},esc:String,rankPool:a=>a,readDemands:JSON.parse,rows:[],render(){},toast(){}});
    vm.runInContext(source,ctx);return ctx;
  }
  const item=reminder(),a=page('one');
  await vm.runInContext('startWorkspace()',a);a.item=item;
  await vm.runInContext('writeCollections({assistantItems:[item]})',a);
  const b=page('one');await vm.runInContext('startWorkspace()',b);
  assert.equal(vm.runInContext('databaseRecords("assistantItems")[0].title',b),item.title);
  await vm.runInContext('mergeBackup({demands:[],revenue:[],tools:[]})',b);
  assert.equal(vm.runInContext('databaseRecords("assistantItems")[0].id',b),item.id);
  const limited=page('one',false);await vm.runInContext('startWorkspace()',limited);
  assert.equal(vm.runInContext('databaseRecords("assistantItems").length',limited),0);
  const c=page('two');await vm.runInContext('startWorkspace()',c);
  assert.equal(vm.runInContext('databaseRecords("assistantItems").length',c),0);
});

test('follow-up notes survive old clients, conflicting edits, and database reloads',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-followups-')),file=join(dir,'notes.db');
  let db=openDatabase(file);t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const first={at:dueAt,note:'研发正在核对分流',reviewAt:'2026-12-02T02:00:00Z'};
  const row={...reminder(),followups:[first],reviewAt:first.reviewAt};
  const post=(rev,value)=>request(db,'/api/workspace',changes(rev,value));
  assert.equal((await post(0,row)).status,200);
  assert.equal((await post(1,{...row,followups:[]})).status,409);
  assert.equal((await post(1,{...row,reviewAt:'bad time'})).status,400);
  assert.equal((await post(1,{...row,followups:[first,{...first,note:''}]})).status,400);
  const {followups,reviewAt,...oldClient}=row;
  assert.equal((await post(1,{...oldClient,title:'等待复核'})).status,200);
  const next={at:'2026-12-02T02:05:00Z',note:'已核对',reviewAt:''};
  assert.equal((await post(2,{...row,reviewAt:'',followups:[first,next]})).status,200);
  assert.equal((await post(2,{...row,followups:[first,{...next,note:'另一草稿'}]})).status,409);
  db.close();db=openDatabase(file);
  const [saved]=(await (await request(db,'/api/workspace')).json()).records.assistantItems;
  assert.deepEqual(saved.followups,[first,next]);assert.equal(saved.reviewAt,'');
});

test('assistant rule settings validate the company record and require assistant access',async()=>{
  const db=openDatabase(':memory:'),path='/api/workspace';
  try{
    const row={id:'assistant-rule-settings',kind:'ruleSettings',metrics:true,quality:true,agenda:false,threshold:12.5};
    const post=(v,actor)=>workspaceApi(new Request('http://local'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(changes(0,v))}),db,template,actor);
    assert.equal((await post(row,{workAssistant:false})).status,403);
    assert.equal((await post({...row,threshold:-1})).status,400);
    assert.equal((await post({...row,quality:'true'})).status,400);
    for(const invalid of [{off:['unknown']},{streak:1.5},{overdueDays:0},{cpa:-5},{placement:123}]){
      assert.equal((await post({...row,...invalid})).status,400);
    }
    assert.equal((await post(row,{workAssistant:true})).status,200);
    assert.deepEqual((await (await request(db,path)).json()).records.assistantItems[0],row);
  }finally{db.close();}
});
