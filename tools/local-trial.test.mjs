import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,readFile,readdir,writeFile,stat,rename} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {prepareTrial,startTrial} from './local-trial.mjs';

async function workspace(t){
  const dir=await mkdtemp(join(tmpdir(),'local-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const folder=join(dir,'流策 试用');
  await prepareTrial(folder);
  return folder;
}

async function readTrial(session,path){
  const response=await fetch(session.url+path,{redirect:'error',headers:{
    authorization:'Basic '+Buffer.from('owner:'+session.password).toString('base64')}});
  assert.equal(response.status,200);
  return response.json();
}

test('trial creates only a clean application, refuses captured credentials and preserves its sample on restart',async t=>{
  const folder=await workspace(t);
  assert.deepEqual((await readdir(folder)).sort(),['打开流策.command','程序','试用说明.txt'].sort());
  const app=join(folder,'程序');
  const run=spawnSync(process.execPath,['tools/local-trial.mjs','--serve'],{cwd:app,encoding:'utf8'});
  assert.equal(run.status,1);assert.match(run.stderr,/终端/);assert.equal(run.stdout,'');
  assert.match(await readFile(join(app,'dist/workspace.md'),'utf8'),/本机试用/);
  assert.ok((await stat(join(folder,'打开流策.command'))).mode&0o100);
  await assert.rejects(prepareTrial(folder),{code:'EEXIST'});
  const {startTrial:open}=await import(join(app,'tools/local-trial.mjs'));
  const questions='/api/agent/v1/analysis-results?company=default&view=questions&demandId=2304&page=3';
  const first=await open(folder);
  let original;
  try{
    assert.ok(first.first);
    assert.equal((await fetch(first.url)).status,401);
    const {records}=await readTrial(first,'/api/workspace');
    assert.equal(records.demands.length,25);
    assert.deepEqual(records.demands.filter(row=>row.owner).map(row=>[row.id,row.owner]),[[2304,'sample-2304']]);
    original=await readTrial(first,questions);
    assert.ok(original.items.some(q=>q.status==='needs_review'&&q.question.label==='线索有效率'));
    await assert.rejects(open(folder),/已经运行/);
  }finally{await first.stop();}
  const socket=createServer(connection=>connection.destroy());
  socket.listen(+new URL(first.url).port,'127.0.0.1');
  await once(socket,'listening');
  try{
    const second=await open(folder);
    try{
      assert.equal(second.first,false);assert.notEqual(second.url,first.url);
      assert.ok(second.password===first.password);
      const saved=await readTrial(second,questions);
      assert.deepEqual(saved.items.map(x=>x.latestAttempt.id),original.items.map(x=>x.latestAttempt.id));
    }finally{await second.stop();}
  }finally{socket.close();}
  const dir=join(folder,'试用记录','空间');
  await rename(join(dir,'sample-token'),join(dir,'simulated-missing'));
  await assert.rejects(open(folder),/不完整/);
  assert.ok((await stat(join(dir,'flowdesk.sqlite'))).size>0);
});

test('interrupted initialization cannot be mistaken for a ready trial',async t=>{
  const folder=await workspace(t);
  const c=new AbortController();
  c.abort();
  await assert.rejects(startTrial(folder,c.signal),{name:'AbortError'});
  const state=join(folder,'试用记录');
  assert.ok(!(await readdir(state)).includes('空间'));
  await writeFile(join(state,'空间'),'existing',{flag:'wx'});
  await assert.rejects(startTrial(folder),/空间异常/);
  assert.equal(await readFile(join(state,'空间'),'utf8'),'existing');
});
