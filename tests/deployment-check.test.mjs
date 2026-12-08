import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';

test('deployment reports are super-admin-only, baseline-specific, and a rejected import keeps the last result',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const base='1'.repeat(40),head='2'.repeat(40);
  const owner={issuer:'sites',subject:'owner',owner:true},reader={issuer:'sites',subject:'reader'};
  const admin={issuer:'sites',subject:'admin'},delegated={issuer:'sites',subject:'super'};
  const cfg=globalThis.FlowTeam.defaults();
  cfg.members=[{...admin,roleId:globalThis.FlowTeam.adminRole},{...delegated,roleId:globalThis.FlowTeam.superRole}];
  await db.batch([db.prepare('INSERT INTO company_access_configs VALUES(?,?,?,?)').bind('default',1,'test',JSON.stringify(cfg))]);
  const call=(actor,body,baseline=base,headers={})=>workbenchApi(new Request('https://desk.test/api/deployment',body?{
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}:{}),db,{},'',actor,baseline);
  assert.equal((await call(null)).status,401);
  assert.equal((await call(reader)).status,403);
  assert.deepEqual(await (await call(owner)).json(),{baseline:base,last:null});
  const report={baseline:base,upstream:head,behindBy:1,commits:['2222222 更新排期'],commitsComplete:true,changedFiles:['dist/app.js'],filesComplete:true,patchOverlap:['dist/app.js']};
  const body={source:'agent',report};
  assert.equal((await call(admin)).status,403);
  assert.equal((await call(admin,body)).status,403);
  assert.equal((await call(delegated)).status,200);
  assert.equal((await call(delegated,body)).status,200);
  assert.equal((await call(reader,body)).status,403);
  assert.equal((await call(owner,body,base,{'Sec-Fetch-Site':'cross-site'})).status,403);
  const saved=await (await call(owner,body)).json();
  assert.deepEqual(saved.last.report,report);
  assert.equal((await call(owner,{...body,report:{...report,patchOverlap:['unknown']}})).status,400);
  assert.equal((await call(owner,body,head)).status,400);
  assert.equal((await call(owner,body,null)).status,409);
  assert.deepEqual(await (await call(owner)).json(),saved);
  assert.deepEqual(await (await call(owner,undefined,head)).json(),{baseline:head,last:null});
});

test('browser update action compares pinned public SHAs, saves the result and retains it on a network failure',async()=>{
  const {readFileSync}=await import('node:fs');
  const {createContext,runInContext}=await import('node:vm');
  const base='1'.repeat(40),head='2'.repeat(40);
  const tab={},pane={dataset:{},closest:()=>({querySelector:()=>tab}),snapshot:{baseline:base,last:null}};
  const calls=[];let online=true,saved;
  const ctx=createContext({companyId:'default',document:{addEventListener(){}},esc:String,AbortSignal,fetch:async(url,options)=>{
    calls.push(url);
    if(url.startsWith('/api/')){
      if(options.body){
        const {report,source}=JSON.parse(options.body);
        saved={baseline:base,last:{at:new Date().toISOString(),report,source}};
      }
      return Response.json(saved);
    }
    assert.equal(options.credentials,'omit');
    if(!online)throw Error('模拟离线');
    if(url.includes('actions/workflows'))return Response.json({workflow_runs:[{head_sha:head,id:123,event:'push',conclusion:'success'}]});
    if(url.endsWith('/commits/stable'))return Response.json({sha:head});
    assert.ok(url.endsWith('/compare/'+base+'...'+head));
    return Response.json({url,base_commit:{sha:base},merge_base_commit:{sha:base},status:'ahead',behind_by:0,
      total_commits:1,ahead_by:1,files:[{filename:'dist/app.js'}],commits:[{sha:head,commit:{message:'新增版本更新入口'}}]});
  }});
  for(const file of ['update-compare.js','deployment.js'])
    runInContext(readFileSync(new URL('../dist/'+file,import.meta.url),'utf8'),ctx);
  await ctx.saveDeploymentCheck(pane,'browser',()=>ctx.browserUpdateReport(base));
  assert.equal(calls.length,4);assert.equal(saved.last.report.ci.state,'success');assert.match(pane.innerHTML,/新增版本更新入口/);assert.equal(tab.textContent,'版本更新 · 1');
  online=false;
  await ctx.saveDeploymentCheck(pane,'browser',()=>ctx.browserUpdateReport(base));
  assert.match(pane.innerHTML,/复制 Agent 指令/);assert.match(pane.innerHTML,/新增版本更新入口/);
  await ctx.loadDeployment(pane);
  assert.equal(pane.snapshot.last.source,'browser');assert.match(pane.innerHTML,/新增版本更新入口/);
});
