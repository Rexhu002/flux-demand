import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareTrial,startTrial} from './local-trial.mjs';
import {run} from './project-rehearsal.mjs';

function sdk(session){
  const headers={authorization:'Basic '+Buffer.from('owner:'+session.password).toString('base64')};
  return fetch(session.url+'/api/workspace-client.mjs',{headers,redirect:'error'});
}

test('temporary rehearsal serves the real authenticated SDK and leaves the legacy sample unchanged',async()=>{
  await run({},async session=>{
    assert.equal((await fetch(session.url+'/api/workspace-client.mjs')).status,401);
    const response=await sdk(session);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(await response.text(),await readFile(new URL('../adapters/workspace/client.mjs',import.meta.url),'utf8'));
    assert.equal(session.trial,undefined);
    assert.deepEqual((await session.request('/api/workspace-prds?projectId=2304')).items,[]);
  });
});

test('Mac sample omits CLI, serves the module and survives a missing client file',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'verify-local-sdk-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const folder=join(dir,'sample');
  await prepareTrial(folder);
  const modules=join(folder,'程序','adapters','workspace');
  await assert.rejects(readFile(join(modules,'desk.mjs')),{code:'ENOENT'});
  const trial=await startTrial(folder);
  try{
    assert.equal((await sdk(trial)).status,200);
    await rename(join(modules,'client.mjs'),join(modules,'disabled'));
    assert.equal((await sdk(trial)).status,404);
    assert.equal((await fetch(trial.url)).status,401);
  }finally{await trial.stop();}
});

test('workspace rehearsal verifies two updates, a stale approval and draft recovery with real local HTTP',async()=>{
  await run({workspace:true},async({trial,request})=>{
    assert.match(await trial.command('proof'),/v2.*最新/);
    assert.match(await trial.verify(),/过期确认/);
    const {records}=await request('/api/workspace');
    const doc=records.demands.find(r=>r.id===2304).projectDocs[0];
    assert.equal(doc.version,3);
    assert.match(doc.body,/模拟协作者/);
    assert.doesNotMatch(doc.body,/这是个人草稿|复核清单|24\.00%/);
    assert.deepEqual((await request('/api/workspace-threads?projectId=2303')).items,[]);
  });
});

test('repeated corrections cannot compound or overwrite a manual observation or edit',async()=>{
  await run({workspace:true},async({trial,request})=>{
    const url='/api/workspace';
    const summary=await trial.command('amend');
    assert.match(summary,/默认范围有变化[\s\S]*\+14\.00%[\s\S]*探索性筛选显示内容相同[\s\S]*\+4\.00%/);
    const snapshot=await request(url);
    assert.equal(await trial.command('amend'),summary);
    assert.deepEqual(await request(url),snapshot);
    const row=snapshot.records.demands.find(r=>r.id===2304);
    for(const record of row.sidDaily)record.spend=123;
    await request(url,{revision:snapshot.revision,changes:[{c:'demands',k:'2304',v:row}]});
    const manual=await request(url);
    await assert.rejects(trial.command('correct'));
    assert.deepEqual(await request(url),manual);
    await trial.command('edit');
    const edited=await request(url);
    assert.match(await trial.command('edit'),/保留现有版本/);
    assert.deepEqual(await request(url),edited);
  });
});
