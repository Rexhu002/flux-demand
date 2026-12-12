import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,symlink} from 'node:fs/promises';
import {spawnSync,execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {startContractHost} from '../scripts/company-contract.mjs';
import {verifyTree} from '../scripts/verify-tree.mjs';
const root=new URL('../',import.meta.url);
const sample={id:1,title:'迁移演练',owner:'假名甲、假名乙',engineers:['假名乙'],logs:[],state:'开发中',priority:'P2 中',cat:'流量策略',created:'2025-01-01',updated:'2025-01-02'};
async function temp(t){const d=await mkdtemp(join(tmpdir(),'flow-up-'));t.after(()=>rm(d,{recursive:true,force:true}));return d;}
test('personnel mapping dry-run, rollback and retry; fixture upgrades an independent SQLite snapshot',async t=>{
  const dir=await temp(t),file=join(dir,'flowdesk.sqlite'),map=join(dir,'map.json');
  const db=openDatabase(file);
  t.after(()=>db.close());
  db.batch([db.prepare("INSERT INTO workspace_head VALUES(1,1,'seed')"),db.prepare("INSERT INTO workspace_records VALUES('demands','1',?,'r1')").bind(JSON.stringify(sample))]);
  const rows=(sql)=>db.prepare(sql).all().results;
  const members=[{companyId:'default',role:'engineer',subject:'u10'}];
  const migrate=(...args)=>spawnSync(process.execPath,['scripts/migrate-personnel.mjs','default',map,...args],{cwd:root,encoding:'utf8',env:{DATA_DIR:dir,FLOWDESK_MEMBERS:JSON.stringify(members)}});
  await writeFile(map,JSON.stringify({'假名甲':'u10'}));
  const preview=migrate();assert.equal(preview.status,0,preview.stderr);
  assert.ok(JSON.parse(preview.stdout).unmatched['假名乙']);
  assert.equal(rows('SELECT revision FROM workspace_head')[0].revision,1);
  const {request}=await startContractHost(t,{databaseCopy:file,members});
  assert.equal((await request('/api/workspace',{body:{revision:1,changes:[{c:'demands',k:'1',v:{...sample,owner:'',owners:[],title:'仅在副本修改'}}]}})).status,200);
  assert.equal(JSON.parse(rows('SELECT payload FROM workspace_records')[0].payload).title,sample.title);
  await writeFile(map,JSON.stringify({'假名甲':'missing'}));assert.notEqual(migrate('--apply').status,0);
  await writeFile(map,JSON.stringify({'假名甲':'u10'}));
  assert.equal(migrate('--apply').status,0);assert.equal(JSON.parse(migrate('--apply').stdout).changed,0);
  const saved=JSON.parse(rows('SELECT payload FROM workspace_records')[0].payload);
  assert.deepEqual(saved.owners,['u10','假名乙']);assert.deepEqual(saved.engineers,['假名乙']);
  assert.equal(rows('SELECT revision FROM workspace_head')[0].revision,2);
  assert.equal(rows('SELECT id FROM audit_events').length,1);assert.equal(rows('SELECT revision FROM demand_change_feed').length,1);
});
test('tree verification includes content, added files, removed files and literal symlink targets',async t=>{
  const d=await temp(t),git=(...args)=>execFileSync('git',args,{cwd:d,encoding:'utf8'}).trim();
  git('init','-q');await writeFile(join(d,'old'),'a');await writeFile(join(d,'missing'),'b');await symlink('old',join(d,'link'));
  git('add','.');git('-c','user.name=QA','-c','user.email=qa@example.test','commit','-qm','base');
  const sha=git('rev-parse','HEAD');await rm(join(d,'missing'));await writeFile(join(d,'old'),'changed');await writeFile(join(d,'new'),'new');
  assert.deepEqual(verifyTree(d,sha,{mirror:d}),{added:['new'],modified:['old'],deleted:['missing']});
});
test('policy metadata, self-only creation, delete validation and revision replay survive delayed notifications',async t=>{
  const dir=await temp(t),policyFile=join(dir,'policy.mjs');
  await writeFile(policyFile,`export default {apiVersion:1,companies:{default:{
    personnelEditors:[],selfAssignOnCreate:true,placementPresets:['模拟版位'],
    beforeSaveDemand({changedFields,operation}){if(!changedFields.includes('title')||operation!=='edit')return '操作来源错误';},
    beforeDeleteDemand({previous,changedFields}){if(!changedFields.includes('title')||previous.id===1)return '保留第一条';},
    afterSaveDemand:async()=>new Promise(resolve=>setTimeout(resolve,2500))
  }}}`);
  const owner='u-self',members=[{companyId:'default',role:'engineer',subject:owner},{companyId:'default',role:'engineer',subject:'someone'}];
  const {request}=await startContractHost(t,{policyFile,members,owner});
  const dep=await (await request('/api/deployment')).json();
  assert.match(dep.policy.sha256,/^[0-9a-f]{64}$/);assert.ok(dep.policy.hooks.includes('beforeDeleteDemand'));
  const access=(await (await request('/api/workspace')).json()).access;
  assert.deepEqual(access.placementPresets,['模拟版位']);assert.equal(access.selfAssignSubject,owner);
  const save=(revision,k,v)=>request('/api/workspace',{body:{revision,changes:[{c:'demands',k:String(k),v}]}});
  const row={...sample,owner,owners:[owner],engineers:[]};
  assert.equal((await save(0,1,{...row,owner:'someone',owners:['someone']})).status,403);
  const start=Date.now();assert.equal((await save(0,1,row)).status,200);assert.ok(Date.now()-start<1900);
  assert.equal((await save(1,1,null)).status,422);
  assert.equal((await save(1,2,{...row,id:2})).status,200);assert.equal((await save(2,2,null)).status,200);
  const feed=await (await request('/api/deployment/changes?afterRevision=1')).json();
  assert.equal(feed.nextRevision,3);assert.deepEqual(feed.changes.map(c=>c.items),[[{id:2,action:'save'}],[{id:2,action:'delete'}]]);
  assert.equal((await request('/api/deployment/changes',{subject:'someone'})).status,403);
});

test('unpacked baseline checks detect local edits and reject mismatched packages',async t=>{
  const {mkdir}=await import('node:fs/promises');
  const base='1'.repeat(40),original=await temp(t),deployed=await temp(t);
  for(const dir of [original,deployed]){
    await mkdir(join(dir,'server'));
    await writeFile(join(dir,'BASELINE'),base+'\n');
    await writeFile(join(dir,'.dockerignore'),'**\n!BASELINE\n!server/api.mjs\n');
    await writeFile(join(dir,'server/api.mjs'),'original');
  }
  const compare=()=>JSON.parse(execFileSync(process.execPath,['scripts/check-upstream.mjs','--verify-tree',deployed,'--release-dir',original,'--baseline',join(deployed,'BASELINE')],{cwd:root,encoding:'utf8'})).tree;
  assert.deepEqual(compare(),{added:[],modified:[],deleted:[]});
  await writeFile(join(deployed,'server/api.mjs'),'changed');
  await symlink('missing',join(deployed,'custom-link'));
  assert.deepEqual(compare(),{added:['custom-link'],modified:['server/api.mjs'],deleted:[]});
  assert.throws(()=>verifyTree(deployed,'2'.repeat(40),{'release-dir':original}),/基准不符/);
  assert.throws(()=>verifyTree(deployed,base,{'release-dir':deployed}),/独立解压/);
});
