import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

test('local read reuse checks other connections, interrupted reads, direct writes and memory bounds',t=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-memo-')),path=join(dir,'state.sqlite');
  const db=openDatabase(path),other=openDatabase(path);
  t.after(()=>{db.close();other.close();rmSync(dir,{recursive:true,force:true});});
  db.readMemo('first').put('old');
  const pending=db.readMemo('pending');
  assert.equal(db.readMemo('first').value,'old');
  other.batch([other.prepare("INSERT INTO workspace_head VALUES(1,1,'init')")]);
  pending.put('stale');
  assert.equal(db.readMemo('first').value,undefined);
  assert.equal(db.readMemo('pending').value,undefined);
  db.readMemo('next').put('should expire');
  db.batch([db.prepare("UPDATE workspace_head SET revision=2")]);
  assert.equal(db.readMemo('next').value,undefined);
  for(let i=0;i<257;i++)db.readMemo('id'+i).put('v');
  assert.equal(db.readMemo('id0').value,undefined);
  assert.equal(db.readMemo('id256').value,'v');
});

test('workspace reuse never crosses users, access projections, companies, visibility changes or database instances',async t=>{
  const db=openDatabase(':memory:'),empty=openDatabase(':memory:');
  t.after(()=>{db.close();empty.close();});
  const principal=JSON.stringify(['company','a']);
  db.batch([
    db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify({id:1,title:'甲的私密任务',visibility:'private'})),
    db.prepare("INSERT INTO demand_visibility(company_id,demand_id,principal,is_private) VALUES('default',1,?,1)").bind(principal),
    db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('assistantItems','1',?)").bind(JSON.stringify({id:1,title:'私密提醒'}))
  ]);
  const request=(subject='a',assistant=true,revision=1,store=db,company='default')=>workspaceApi(
    new Request('http://local/api/workspace?view=home&series=1&company='+company),store,'',
    {issuer:'company',subject,owner:true,workAssistant:assistant},{assignmentRevision:revision});
  const first=await request();
  assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'no-store');
  const data=await first.json();
  assert.equal(data.records.demands.length,1);
  assert.equal(data.records.assistantItems.length,1);
  assert.deepEqual(await (await request()).json(),data);
  assert.equal((await (await request('b')).json()).records.demands.length,0);
  assert.equal((await (await request('a',false)).json()).records.assistantItems.length,0);
  assert.equal((await (await request('a',true,2)).json()).access.assignmentRevision,2);
  assert.equal((await (await request('a',true,1,empty)).json()).records.demands.length,0);
  assert.equal((await request('a',true,1,db,'other')).status,404);
  db.batch([db.prepare('UPDATE demand_visibility SET principal=?').bind(JSON.stringify(['company','b']))]);
  assert.equal((await (await request()).json()).records.demands.length,0);
  assert.equal((await (await request('b')).json()).records.demands.length,1);
});

test('local and uncached home projections agree and exclude editing-only fields',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const row={id:1,title:'公开标题',desc:'内部说明',weeklyNotes:{note:'旧周报'},manualObservations:[{id:1}],dailyProgress:[{}],dailyRevisions:[{}]};
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify(row))]);
  const read=async source=>(await workspaceApi(new Request('http://local/api/workspace?view=home&series=1'),source,'',{owner:true,subject:'a',issuer:'x'})).json();
  const home=await read(db);
  assert.deepEqual(home,await read({prepare:db.prepare}));
  assert.deepEqual(home.records.demands,[{id:1,title:'公开标题'}]);
});
