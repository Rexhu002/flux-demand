import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
const source=readFileSync(new URL('../dist/database.js',import.meta.url),'utf8');
function api(db,body,path='/api/workspace'){
  return workspaceApi(new Request('http://local'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,template);
}
const tool=(id,name=id)=>({c:'tools',k:id,v:{id,name,url:'https://example.org'}});
const job=(id,action,rest={})=>({restore:{id,action,...rest}});
const history=(id,markdown)=>({id,markdown,mode:'day',scope:'实验中',start:'2026-11-23',end:'2026-11-23',through:'2026-11-23',
  comparison:{kind:'weekAgo',start:'2026-11-16',end:'2026-11-16'},savedAt:'2026-11-24T01:00:00Z'});

test('large exported records upload below the request cap, remain invisible until commit, and resume after a lost final acknowledgement',async()=>{
  const db=openDatabase(':memory:');
  try{
    const uploads=[],sizes=[];
    let loseAck=true;
    const ctx=vm.createContext({Blob,crypto,console,companyId:'default',demoMode:false,document:{addEventListener(){},querySelector(){return null;}},
      rankPool:r=>r,readDemands:JSON.parse,render(){},toast(){},rows:[],fetch:async(path,options)=>{
        const body=options.body&&JSON.parse(options.body);
        if(body?.restore){uploads.push(body.restore.action);sizes.push(Buffer.byteLength(options.body));}
        const res=await api(db,body,path);
        if(body?.restore?.action==='part'){
          const {results}=await db.prepare("SELECT COUNT(*) AS count FROM workspace_records").all();
          assert.equal(results[0].count,0);
        }
        if(body?.restore?.action==='commit'&&loseAck&&res.ok){loseAck=false;throw Error('acknowledgement lost');}
        return res;
      }});
    vm.runInContext(source,ctx);
    ctx.backup={demands:[],revenue:[],tools:[],reportHistory:Array.from({length:19},(_,i)=>history('v'+i,'每日报告'.repeat(40000)))};
    assert.ok(Buffer.byteLength(JSON.stringify(ctx.backup))>8*1024*1024);
    vm.runInContext('workspaceState={revision:0,records:{demands:[],tools:[],revenue:[]}}',ctx);
    await assert.rejects(vm.runInContext('mergeBackup(backup)',ctx),/acknowledgement lost/);
    const firstParts=uploads.filter(a=>a==='part').length;
    assert.ok(firstParts>1);
    await vm.runInContext('mergeBackup(backup)',ctx);
    assert.equal(uploads.filter(a=>a==='part').length,firstParts);
    assert.ok(Math.max(...sizes)<1024*1024);
    const restored=await (await api(db)).json();
    assert.equal(restored.revision,1);
    assert.equal(restored.records.reportHistory.length,19);
    assert.equal(restored.records.reportHistory.find(r=>r.id==='v13').markdown,ctx.backup.reportHistory[13].markdown);
    assert.equal(vm.runInContext('workspaceState.revision',ctx),1);
    assert.equal(db.prepare('SELECT count(*) AS n FROM backup_restore_parts').all().results[0].n,0);
  }finally{db.close();}
});

test('restore rejects conflicts atomically, accepts duplicate part delivery and isolates companies and expired jobs',async()=>{
  const db=openDatabase(':memory:'),id='a'.repeat(64),company=crypto.randomUUID(),path='/api/workspace?company='+company;
  try{
    assert.equal((await api(db,{id:company,version:0,markdown:template},'/api/companies')).status,200);
    assert.equal((await api(db,{revision:0,changes:[tool('existing')]})).status,200);
    const start=job(id,'begin',{revision:1,parts:2}),part1=job(id,'part',{index:0,changes:[tool('new')]}),
      part2=job(id,'part',{index:1,changes:[tool('existing','conflicting')]}),commit=job(id,'commit');
    assert.equal((await api(db,start)).status,200);
    assert.equal((await api(db,part1)).status,200);
    assert.equal((await api(db,part1)).status,200);
    assert.equal((await api(db,job(id,'part',{index:0,changes:[tool('wrong')]}))).status,409);
    assert.equal((await api(db,commit)).status,409);
    assert.equal((await api(db,part2)).status,200);
    assert.equal((await api(db,commit)).status,409);
    const unchanged=await (await api(db)).json();
    assert.equal(unchanged.revision,1);
    assert.deepEqual(unchanged.records.tools,[tool('existing').v]);
    assert.equal((await api(db,part1,path)).status,404);
    assert.equal((await api(db,job(id,'begin',{revision:0,parts:1}),path)).status,200);
    assert.equal((await api(db,part1,path)).status,200);
    assert.equal((await api(db,commit,path)).status,200);
    assert.equal((await api(db,commit,path)).status,200);
    assert.deepEqual((await (await api(db,null,path)).json()).records.tools,[tool('new').v]);
    db.batch([db.prepare('UPDATE backup_restore_jobs SET expires_at=0 WHERE scope=?').bind('default')]);
    assert.equal((await api(db,commit)).status,404);
    const next='b'.repeat(64);
    assert.equal((await api(db,job(next,'begin',{revision:1,parts:1}))).status,200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM backup_restore_parts').all().results[0].n,0);
    assert.equal((await api(db,job(next,'part',{index:0,changes:[tool('pending')]}))).status,200);
    assert.equal((await api(db,{revision:1,changes:[tool('concurrent')]})).status,200);
    assert.equal((await api(db,job(next,'commit'))).status,409);
    assert.equal((await (await api(db)).json()).records.tools.some(r=>r.id==='pending'),false);
  }finally{db.close();}
});

test('a historical report concurrently appended under the same ID is preserved or conflicts as one transaction',async()=>{
  const db=openDatabase(':memory:');
  try{
    const snapshot=history('same','原文');
    for(const [idx,match] of [[0,true],[1,false]]){
      const id=String(idx).repeat(64),record={...snapshot,id:'report-'+idx};
      const op=(action,rest)=>api(db,job(id,action,rest));
      assert.equal((await op('begin',{revision:idx,parts:1})).status,200);
      assert.equal((await op('part',{index:0,changes:[tool('tool-'+idx),{c:'reportHistory',k:record.id,v:record}]})).status,200);
      const first={...record,savedAt:'2026-11-26T02:00:00Z',markdown:match?record.markdown:'另一版'};
      assert.equal((await api(db,{appendReport:first})).status,201);
      assert.equal((await op('commit')).status,match?200:409);
      const workspace=await (await api(db)).json();
      assert.deepEqual(workspace.records.reportHistory.find(r=>r.id===record.id),first);
      assert.equal(workspace.records.tools.some(r=>r.id==='tool-'+idx),match);
    }
  }finally{db.close();}
});
