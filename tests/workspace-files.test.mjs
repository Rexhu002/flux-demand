import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceFiles,readWorkspaceFile,workspaceFileInfo} from '../server/workspace-files.mjs';

const owner={company:'default',principal:'["local","p1"]'};
const uri='http://localhost/api/workspace-files';
const result=async(response,status=200)=>{
  assert.equal(response.status,status);
  assert.match(response.headers.get('cache-control'),/no-store/);
  return response.json();
};
function library(t,filename=':memory:'){
  const db=openDatabase(filename);
  let closed=false;
  const close=()=>{if(!closed)db.close();closed=true;};
  t.after(close);
  return {db,close,
    get:(params={},ctx=owner)=>workspaceFiles(new Request(uri+'?'+new URLSearchParams(params)),db,ctx),
    post:(body,ctx=owner)=>workspaceFiles(new Request(uri,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),db,ctx)};
}
const seed={op:'save',name:'讨论稿.md',kind:'draft',text:'私有讨论记录'};
const pin=file=>({id:file.id,version:file.version});

test('pinned drafts survive reopening, expose current metadata and search current names only',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-files-')),filename=join(dir,'files.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a=library(t,filename);
  const {file}=await result(await a.post(seed),201);
  assert.equal(file.kind,'draft');
  assert.equal(file.version,1);
  assert.equal(file.size,Buffer.byteLength(seed.text));
  assert.equal(file.sha256,createHash('sha256').update(seed.text).digest('hex'));
  assert.ok(Date.parse(file.createdAt));
  const next={...seed,id:file.id,baseVersion:1,name:'结论稿.md',text:'新结论'};
  await result(await a.post(next),201);
  await result(await a.post(next),409);
  await result(await a.post({op:'delete',id:file.id,baseVersion:1}),409);
  a.close();
  const b=library(t,filename),ref=pin(file);
  const prior=await readWorkspaceFile(b.db,owner,ref);
  assert.deepEqual({...await workspaceFileInfo(b.db,owner,ref)},{...file,latestVersion:2});
  assert.deepEqual(prior,{...file,latestVersion:2,text:seed.text,textTruncated:false});
  assert.deepEqual((await result(await b.get(ref))).file,prior);
  assert.equal((await result(await b.get({q:'讨论'}))).total,0);
  assert.equal((await result(await b.get({q:'结论'}))).files[0].version,2);
  assert.equal((await result(await b.get({q:'%'}))).total,0);
  const page=await result(await b.get({id:ref.id,limit:1,offset:1}));
  assert.deepEqual(page,{files:[{...file,latestVersion:2}],limit:1,offset:1,total:2});
  const history=await result(await b.get({id:ref.id}));
  assert.deepEqual(history.files.map(f=>f.version),[2,1]);
  assert.ok(!/私有讨论记录|新结论|receipt|principal/.test(JSON.stringify(history)));
  await result(await b.post({op:'delete',id:ref.id,baseVersion:2}));
  assert.equal(await readWorkspaceFile(b.db,owner,ref),null);
  assert.deepEqual(b.db.prepare('SELECT * FROM workspace_file_chunks').all().results,[]);
  assert.equal((await result(await b.get())).total,0);
  await result(await b.post(next),404);
});

test('a known id and version give no read, update or delete authority outside the verified scope',async t=>{
  const {db,get,post}=library(t),{file}=await result(await post(seed),201);
  for(const ctx of [{...owner,company:'branch'},{...owner,principal:'["local","p2"]'}]){
    assert.equal((await result(await get({id:file.id},ctx))).total,0);
    await result(await get({...pin(file),company:owner.company},ctx),404);
    await result(await get({...pin(file),view:'download'},ctx),404);
    assert.equal(await readWorkspaceFile(db,ctx,pin(file)),null);
    assert.equal(await workspaceFileInfo(db,ctx,pin(file)),null);
    await result(await post({...seed,id:file.id,baseVersion:1},ctx),404);
    await result(await post({op:'delete',id:file.id,baseVersion:1},ctx),404);
  }
  await result(await post({...seed,principal:owner.principal}),400);
  await result(await get({},{}),403);
  await result(await post(seed,{...owner,principal:''}),403);
  assert.equal((await readWorkspaceFile(db,owner,pin(file))).text,seed.text);
});

test('binary originals round-trip across chunks with forced download and no implicit text extraction',async t=>{
  const {db,post,get}=library(t);
  const data=Buffer.alloc(700000,0xff);data.write('mock');
  const {file}=await result(await post({op:'save',name:"数据 (A)'.xlsx",base64:data.toString('base64')}),201);
  assert.equal(file.kind,'upload');
  assert.equal(file.sha256,createHash('sha256').update(data).digest('hex'));
  assert.equal((await readWorkspaceFile(db,owner,pin(file))).text,undefined);
  const response=await get({...pin(file),view:'download'});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-disposition'),/^attachment; filename\*=UTF-8''%E6%95%B0%E6%8D%AE%20%28A%29%27\.xlsx$/);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.equal(response.headers.get('content-type'),'application/octet-stream');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),data);
  db.batch([db.prepare('DELETE FROM workspace_file_chunks WHERE part=1')]);
  assert.deepEqual({...await workspaceFileInfo(db,owner,pin(file))},file);
  const broken=await result(await get({...pin(file),view:'download'}),503);
  assert.deepEqual(Object.keys(broken),['error']);
});

test('text evidence is explicit, UTF-8 only and bounded without splitting surrogate pairs',async t=>{
  const {db,post}=library(t);
  for(const entry of [{name:'伪装.txt',base64:'/w=='},{name:'空字节.md',text:'\0test'},{name:'网页.html',text:'<p>text</p>'}]){
    const {file}=await result(await post({op:'save',...entry}),201);
    assert.equal((await readWorkspaceFile(db,owner,pin(file))).text,undefined);
  }
  const long='x'.repeat(11999)+'🌿';
  const {file}=await result(await post({...seed,text:long+'尾部'}),201);
  const preview=await readWorkspaceFile(db,owner,pin(file));
  assert.equal(preview.text,long);
  assert.equal(preview.textTruncated,true);
});

test('file input rejects invalid selectors, oversized or ambiguous uploads and non-JSON writes',async t=>{
  const {db,get,post}=library(t);
  for(const body of [{id:crypto.randomUUID()},{baseVersion:1},{text:''},{base64:'YWJj'},{kind:'approved'},
    {name:'../test.md'},{name:'x\ny'},{name:'\ud801'},{op:'update'},{name:'..'}])await result(await post({...seed,...body}),400);
  await result(await post({op:'save',name:'x',base64:'%%%='}),400);
  await result(await post({...seed,text:'x'.repeat(5242881)}),413);
  for(const query of [{version:1},{id:'unknown'},{view:'download'},{limit:101},{offset:-1}])await result(await get(query),400);
  await result(await workspaceFiles(new Request(uri,{method:'POST',body:'{}'}),db,owner),415);
  await result(await workspaceFiles(new Request(uri,{method:'PUT'}),db,owner),405);
  assert.equal((await result(await get())).total,0);
});

test('one concurrent version wins and quota rejections cannot leave orphan chunks',async t=>{
  const {post,db,get}=library(t),{file}=await result(await post(seed),201);
  const run=text=>post({...seed,id:file.id,baseVersion:1,text});
  const writes=await Promise.all([run('a'),run('b')]);
  assert.deepEqual(writes.map(r=>r.status).sort(),[201,409]);
  assert.equal((await result(await get({id:file.id}))).total,2);
  const chunks=()=>db.prepare('SELECT COUNT(*) AS n FROM workspace_file_chunks').all().results[0].n;
  assert.equal(chunks(),2);
  // Reserve remaining quota with metadata only, never allocate a 100 MiB fixture.
  db.batch([db.prepare(`INSERT INTO workspace_file_versions(company,principal,id,version,name,kind,size,sha256,created_at,receipt)
    WITH RECURSIVE n(v) AS (SELECT 1 UNION ALL SELECT v+1 FROM n WHERE v<20)
    SELECT ?,?,'quota',v,'simulated','upload',5242880,'mock','mock','mock-'||v FROM n`).bind(owner.company,owner.principal)]);
  await result(await post(seed),413);
  assert.equal(chunks(),2);
  await result(await post(seed,{...owner,company:'other'}),201);
});

test('an access change in the write transaction blocks new files, appends, deletes and exact-version reads',async t=>{
  const {db,get,post}=library(t);
  const {file}=await result(await post(seed),201);
  const key={id:file.id,baseVersion:1};
  const inactive={...owner,access:{sql:"(? IS NULL OR (julianday('now')-2440587.5)*86400000<?)",args:[1,1]}};
  // The HTTP wrapper translates a changed grant into 403. Check the SQL
  // transaction here even when no outer preflight or postflight has run.
  for(const change of [seed,{...seed,...key},{op:'delete',...key}]){
    assert.equal((await post(change,inactive)).ok,false);
  }
  assert.equal(await workspaceFileInfo(db,inactive,pin(file)),null);
  assert.equal(await readWorkspaceFile(db,inactive,pin(file)),null);
  assert.equal((await result(await get({},inactive))).total,0);
  assert.equal((await result(await get())).total,1);
  assert.equal((await readWorkspaceFile(db,owner,pin(file))).latestVersion,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM workspace_file_chunks').all().results[0].n,1);
});
