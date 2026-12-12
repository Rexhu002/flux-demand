import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('meeting workspace admin can create a role, assign a member and revoke it in the isolated rehearsal',async()=>{
  const store=new Map(),events={},host={},button={},error={},form={id:'team-editor',dataset:{},querySelector:key=>key==='[type="submit"]'?button:error};
  const ctx=vm.createContext({companyId:'one',demoMode:true,workspaceState:{access:{}},rows:[],databaseRecords:()=>[],
    localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},document:{querySelector:()=>host,addEventListener:(k,fn)=>events[k]=fn},
    dialog:{querySelector:()=>form,close(){}},esc:x=>String(x??''),toast(){},FormData:class{get(k){return form.values[k]??'';}getAll(k){return form.values[k]||[];}}});
  for(const f of ['team-policy','team-admin'])vm.runInContext(readFileSync(new URL('../dist/'+f+'.js',import.meta.url),'utf8'),ctx);
  await ctx.loadTeamPage();
  assert.match(host.innerHTML,/分配成员/);
  const submit=async(type,id,revision,values)=>{
    Object.assign(form,{dataset:{company:ctx.companyId,operation:type,key:id,revision:String(revision)},values});button.disabled=false;
    await events.submit({target:form,preventDefault(){}});
    assert.equal(error.textContent,undefined);
  };
  await submit('saveRole','r-1',0,{name:'研发只读',permission:['demand.read']});
  await submit('saveMember','u-1',1,{subject:'dev-1',displayName:'阿林',roleId:'r-1',demandIds:['1001']});
  await ctx.loadTeamPage();
  assert.match(host.innerHTML,/阿林/);assert.match(host.innerHTML,/1 条需求/);
  ctx.companyId='two';await ctx.loadTeamPage();assert.doesNotMatch(host.innerHTML,/阿林/);
  ctx.companyId='one';await ctx.loadTeamPage();
  await submit('removeMember','u-1',2,{});
  assert.doesNotMatch(host.innerHTML,/阿林/);assert.match(host.innerHTML,/尚未分配成员/);
});

test('saving a grant updates both the picker and revision before an immediate engineering assignment',async t=>{
  const {openDatabase}=await import('../server/sqlite.mjs');
  const {workbenchApi}=await import('../server/member-access.mjs');
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const owner={issuer:'sites',subject:'admin',owner:true};
  const fetch=(path,options)=>workbenchApi(new Request('https://workspace.test'+path,options),db,{},'',owner);
  const row={id:1,title:'新需求',owner:'',cat:'广告体验',priority:'P1 高',state:'开发中',created:'2026-12-01',updated:'2026-12-01',logs:[]};
  const form={id:'team-editor',dataset:{company:'default',operation:'saveMember',key:'grant',revision:'0'},
    values:{subject:'rd',displayName:'新研发',roleId:'engineer',demandIds:['1']}};
  const handlers={},button={},error={};
  form.querySelector=key=>key==='[type="submit"]'?button:error;
  const ctx=vm.createContext({companyId:'default',demoMode:false,fetch,activityUuid:()=>crypto.randomUUID(),
    document:{querySelector:()=>({}),addEventListener:(k,fn)=>{handlers[k]=fn;}},
    dialog:{querySelector:()=>form,close(){}},esc:x=>String(x??''),toast(){},
    FormData:class{get(k){return form.values[k]??'';}getAll(k){return form.values[k]||[];}}});
  for(const f of ['database','team-policy','team-admin'])vm.runInContext(readFileSync(new URL('../dist/'+f+'.js',import.meta.url),'utf8'),ctx);
  ctx.initial=await ctx.workspaceRequest();
  vm.runInContext('workspaceState=initial;',ctx);
  await ctx.writeCollections({demands:[row]});
  await ctx.loadTeamPage();
  const {access}=ctx.initial;
  assert.equal(access.assignmentRevision,0);
  await handlers.submit({target:form,preventDefault(){}});
  assert.equal(error.textContent,undefined);
  assert.equal(access.assignmentRevision,1);
  assert.equal(access.assignmentPeople[0].id,'rd');
  ctx.syncAssignmentDirectory({assignmentRevision:0,assignmentPeople:[],canEditDemandPersonnel:false});
  assert.equal(access.assignmentRevision,1);
  assert.equal(access.assignmentPeople[0].id,'rd');
  assert.equal(access.canEditDemandPersonnel,true);
  await ctx.writeCollections({demands:[{...row,engineers:['rd']}]});
  assert.deepEqual((await ctx.workspaceRequest()).records.demands[0].engineers,['rd']);
  access.assignmentPeople=[];access.assignmentRevision=0;
  await ctx.loadTeamPage();
  assert.equal(access.assignmentRevision,1);
  assert.equal(access.assignmentPeople[0].id,'rd');
});
