import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import vm from 'node:vm';
import {startContractHost} from '../scripts/company-contract.mjs';
import {loadCompanyPolicies} from '../server/company-policy.mjs';

const people=['pm1','pm2','dev','fixture-owner'];
const members=people.map(subject=>({subject,companyId:'default',role:'engineer',workstreams:['广告体验'],demandIds:[1]}));
const policy={personnel:{owners:['pm1','pm2','unregistered'],engineers:['dev']},personnelEditors:[{issuer:'company-sso',subject:'fixture-owner'}]};
const sample={id:1,title:'样例',owner:'pm1、pm2',owners:['pm1','pm2'],engineers:['dev'],created:'2025-01-01',updated:'2025-01-02',logs:[],cat:'广告体验',state:'待排期',priority:'P2 中'};
async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'company-policy-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;
}
const change=v=>({c:'demands',k:String(v.id),v});
test('v1 local deployment applies company rules to the roster, multi-owner saves, API, restore and scoped member writes',async t=>{
  const dir=await temp(t),file=join(dir,'policy.mjs'),log=join(dir,'events');
  await writeFile(file,`import {appendFileSync} from 'node:fs';
    export default {apiVersion:1,companies:{default:{...${JSON.stringify(policy)},
      onValidatePersonnel({personnel}){if(personnel.owners.length<2)return '需要两位负责人';},
      beforeSaveDemand({previous,demand}){if(demand.title==='拒绝'||demand.planStart==='2025-01-10')return '公司校验未通过';demand.title='不能修改写入内容';},
      afterSaveDemand(event){appendFileSync(${JSON.stringify(log)},JSON.stringify(event)+'\\n');}
    }}};`);
  const {request}=await startContractHost(t,{policyFile:file,members});
  const write=(revision,rows,options={})=>request('/api/workspace',{body:{revision,changes:rows.map(change)},...options});
  const state=async()=> (await request('/api/workspace')).json();
  assert.equal((await request('/api/workspace',{subject:null})).status,401);
  const access=(await state()).access;
  const directory=await (await request('/api/team-access?view=assignment')).json();
  assert.deepEqual(directory.assignmentPeople,access.assignmentPeople);
  assert.deepEqual(directory.assignmentPeople.find(p=>p.id==='dev').assignableAs,['engineers']);
  assert.equal(directory.assignmentPeople.some(p=>p.id==='unregistered'),false);
  assert.equal((await write(0,[sample])).status,200);
  assert.equal((await write(1,[{...sample,title:'拒绝'}])).status,422);
  assert.equal((await write(1,[{...sample,owners:['pm1'],owner:'pm1'}])).status,422);
  assert.equal((await write(1,[{...sample,owners:['pm1','unregistered'],owner:'pm1、unregistered'}])).status,400);
  assert.equal((await write(1,[{...sample,title:'批次'},{...sample,id:2,engineers:['pm2']}])).status,422);
  assert.equal((await write(0,[sample])).status,409);
  const record=(await state()).records.demands[0];
  assert.deepEqual(record,sample);
  assert.equal((await request('/api/workspace',{subject:'dev',body:{revision:1,deliveryUpdate:{id:1,planStart:'2025-01-10',planEnd:''}}})).status,422);
  assert.equal((await request('/api/workspace',{subject:'dev',body:{revision:1,changes:[change(sample)]}})).status,403);
  const restore=(op)=>request('/api/workspace',{body:{restore:{id:'c'.repeat(64),...op}}});
  assert.equal((await restore({action:'begin',revision:1,parts:1})).status,200);
  assert.equal((await restore({action:'part',index:0,changes:[change({...sample,id:3,title:'拒绝'})]})).status,422);
  assert.equal((await restore({action:'part',index:0,changes:[change({...sample,id:3})]})).status,200);
  assert.equal((await restore({action:'commit'})).status,200);
  assert.equal((await restore({action:'commit'})).status,200);
  // afterSaveDemand runs after the HTTP response, including on a committed restore.
  await t.waitFor(async()=>{
    const events=(await readFile(log,'utf8')).trim().split('\n').map(line=>JSON.parse(line).demandIds);
    assert.deepEqual(events,[[1],[3]]);
  },{interval:20,timeout:3000});
  assert.equal((await state()).revision,2);
});
test('public contract grants no access; a delegated administrator can edit a title without changing historical assignments',async t=>{
  const dir=await temp(t),file=join(dir,'company-config.json');
  await writeFile(file,JSON.stringify({apiVersion:1,companies:{default:policy}}));
  const {request}=await startContractHost(t,{policyFile:file,members});
  const admin={type:'saveMember',id:'admin-grant',subject:'manager',roleId:'system:admin',displayName:'样例管理员',expiresAt:null,demandIds:[],revenueScopes:[]};
  const ok=await request('/api/team-access',{body:{revision:0,operation:admin}});assert.equal(ok.status,200,await ok.text());
  const write=(subject,v,revision)=>request('/api/workspace',{subject,body:{revision,changes:[change(v)]}});
  assert.equal((await write('fixture-owner',sample,0)).status,200);
  assert.equal((await write('manager',{...sample,title:'更新需求名称'},1)).status,200);
  const access=await (await request('/api/team-access?view=assignment',{subject:'manager'})).json();
  assert.equal(access.canEditDemandPersonnel,false);
  assert.equal((await write('manager',{...sample,owners:['pm1'],owner:'pm1'},2)).status,403);
  assert.equal((await request('/api/workspace?company=unrelated',{subject:'manager'})).status,403);
  const ctx=vm.createContext({reportToday:()=>'2025-01-10',demoMode:false,workspaceState:{access},document:{addEventListener(){}},esc:String});
  vm.runInContext(await readFile(new URL('../dist/workflow.js',import.meta.url),'utf8'),ctx);
  assert.match(ctx.personPicker('owner',['pm1','pm2']),/人员分配只读/);
  assert.doesNotMatch(ctx.personPicker('owner',['pm1','pm2']),/type="checkbox"/);
  access.canEditDemandPersonnel=true;
  assert.doesNotMatch(ctx.personPicker('owner',[]),/value="dev"/);
  assert.match(ctx.personPicker('engineers',[]),/value="dev"/);
  assert.match(ctx.personPicker('owner',['dev']),/历史分配，可移除/);
});
test('private policy files fail closed on invalid versions and unknown fields; omitted company is independent',async t=>{
  const dir=await temp(t),file=join(dir,'company-config.json');
  for(const doc of [{apiVersion:2,companies:{}},{apiVersion:1,companies:{default:{personell:{}}}},
    {apiVersion:1,companies:{default:{personnel:{owners:'any'}}}}]){
    await writeFile(file,JSON.stringify(doc));await assert.rejects(loadCompanyPolicies(file));
  }
  await writeFile(file,JSON.stringify({apiVersion:1,companies:{default:policy}}));
  const loaded=await loadCompanyPolicies(file);
  assert.equal(loaded.has('other'),false);
  const previous={...sample,owner:'legacy',owners:undefined},actor={issuer:'company-sso',subject:'manager'};
  await loaded.get('default').validate(actor,previous,{...previous,title:'保留历史单负责人'});
  await assert.rejects(loaded.get('default').validate(actor,previous,sample),{status:403});
});

test('scoped SID ingestion uses the same save policy; credentials remain company-scoped',async t=>{
  const dir=await temp(t),file=join(dir,'policy.mjs');
  await writeFile(file,"export default {apiVersion:1,companies:{default:{beforeSaveDemand({actor}){if(actor.kind==='service')return '观测同步暂停';}}}}");
  const key='k'.repeat(36);
  const {request}=await startContractHost(t,{policyFile:file,members,ingestKeys:{default:{experiments:key}}});
  const arms=[{role:'control',name:'对照',sid:'A',strategy:'原版'},{role:'treatment',name:'实验',sid:'B',strategy:'新版'}];
  const observed={...sample,experimentArms:arms,placements:['信息流']};
  assert.equal((await request('/api/workspace',{body:{revision:0,changes:[change(observed)]}})).status,200);
  const body={schemaVersion:1,timezone:'Asia/Shanghai',records:[{demandId:1,segment:1,date:'2025-01-04',placement:'信息流',sid:'A',impressions:100,clicks:5,spend:8,deep:1}]};
  const result=await request('/api/integrations/v1/experiments',{subject:null,headers:{Authorization:'Bearer '+key},body});
  assert.equal(result.status,422);assert.match((await result.json()).error,/观测同步暂停/);
  const ws=await (await request('/api/workspace')).json();
  assert.equal(ws.revision,1);assert.equal(ws.records.demands[0].sidDaily,undefined);
  assert.equal((await request('/api/integrations/v1/experiments?company=other',{subject:null,headers:{Authorization:'Bearer '+key},body})).status,401);
});

test('versioned scripts get private caching and compression, unversioned and account responses stay uncached',async t=>{
  const {request}=await startContractHost(t);
  const html=await (await request('/')).text();
  const script=html.match(/src="(app\.js\?v=[a-f0-9]+)"/)[1];
  const asset=await request('/'+script,{headers:{'Accept-Encoding':'gzip'}});
  assert.equal(asset.status,200);
  assert.equal(asset.headers.get('Content-Encoding'),'gzip');
  assert.match(asset.headers.get('Cache-Control'),/^private, .*immutable$/);
  assert.match(await asset.text(),/function deferBoardPage/);
  for(const path of ['/','/app.js','/app.js?v=stale','/api/workspace']){
    const r=await request(path);
    assert.equal(r.headers.get('Cache-Control'),'no-store');
    await r.arrayBuffer();
  }
  assert.equal((await request('/'+script,{subject:null})).status,401);
});
