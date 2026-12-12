import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';

const owner={issuer:'sites',subject:'admin',owner:true},dev={issuer:'sites',subject:'u-123'};
const read='demand.read',edit='delivery.progress.update',revenue='revenue.summary.read';
const role={type:'saveRole',id:'coordinator',name:'排期协调',permissions:[read,edit]};
const member={type:'saveMember',id:'assignment',subject:dev.subject,displayName:'阿林',roleId:role.id,demandIds:[1],revenueScopes:[],expiresAt:null};
function client(getDb,env={}){
  const call=(path,actor,body,headers={})=>workbenchApi(new Request('https://work.test'+path,body?{method:'POST',
    headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}:{}),getDb(),env,'',actor);
  return {call,set:(revision,operation,actor=owner,company='default')=>call('/api/team-access?company='+company,actor,{revision,operation}),
    config:async(company='default')=>(await call('/api/team-access?company='+company,owner)).json(),
    snapshot:async(actor=dev)=>(await call('/api/workspace',actor)).json()};
}
const row=id=>({id,title:'需求'+id,owner:'',cat:'广告体验',priority:'P1 高',state:'开发中',created:'2026-12-01',updated:'2026-12-01',logs:[]});
const editDates=(id,revision)=>({revision,deliveryUpdate:{id,planStart:'2026-12-01',planEnd:'2026-12-04'}});
async function seed(call){
  const changes=[1,2,3].map(id=>({c:'demands',k:String(id),v:{...row(id),...(id===3?{visibility:'private'}:{})}}));
  for(const scene of ['推荐','导航'])changes.push({c:'revenue',k:JSON.stringify(['2026-12-01',scene]),v:{date:'2026-12-01',scene,revenue:22,impressions:44}});
  assert((await call('/api/workspace',owner,{revision:0,changes})).ok);
}
test('a saved custom role is enforced after restart and its member is scoped, downgraded and revoked',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'team-access-')),file=join(dir,'db');let db=openDatabase(file);
  const {call,set,config,snapshot}=client(()=>db);
  try{
    await seed(call);
    assert.deepEqual((await config()).config.members,[]);
    assert.equal((await call('/api/account',dev)).status,200);
    assert.equal((await call('/api/workspace',dev)).status,403);
    assert.equal((await set(0,role,dev)).status,403);
    assert.equal((await call('/api/team-access',null)).status,401);
    assert.equal((await call('/api/team-access',owner,{revision:0,operation:role},{'Sec-Fetch-Site':'cross-site'})).status,403);
    assert((await set(0,role)).ok);
    assert.equal((await set(0,member)).status,409);
    assert((await set(1,{...member,demandIds:[1,3]})).ok);
    db.close();db=openDatabase(file);
    const records=(await snapshot()).records;
    assert.deepEqual(records.demands.map(r=>[r.id,r.canEditDelivery]),[[1,true]]);
    assert.equal((await call('/api/workspace?company=another',dev)).status,403);
    assert.equal((await call('/api/workspace',{...dev,issuer:'company-sso'})).status,403);
    assert.equal((await call('/api/workspace',dev,editDates(2,1))).status,403);
    assert((await call('/api/workspace',dev,editDates(1,1))).ok);
    assert.equal((await set(2,{type:'removeRole',id:role.id})).status,400);
    assert((await set(2,{...role,permissions:[read]})).ok);
    assert.equal((await snapshot()).records.demands[0].canEditDelivery,false);
    assert.equal((await call('/api/workspace',dev,editDates(1,2))).status,403);
    assert((await set(3,{...member,id:'view-income',roleId:'executive',demandIds:[],revenueScopes:['推荐']})).ok);
    assert.deepEqual((await snapshot()).records.revenue,[{date:'2026-12-01',revenue:22}]);
    assert((await set(4,{type:'removeMember',id:'assignment'})).ok);
    assert.deepEqual((await snapshot()).records.demands,[]);
    assert((await set(5,{...member,id:'view-income',roleId:'executive',demandIds:[],revenueScopes:['推荐'],expiresAt:'2000-01-01T00:00:00.000Z'})).ok);
    assert.equal((await call('/api/workspace',dev)).status,403);
    assert((await set(6,{type:'removeRole',id:role.id})).ok);
    assert.equal((await set(7,{...role,permissions:['members.manage']})).status,400);
    assert.equal((await config()).revision,7);
    const {results}=db.prepare('SELECT revision,detail FROM company_access_changes ORDER BY revision DESC LIMIT 1').all();
    assert.equal(results[0].revision,7);assert.equal(JSON.parse(results[0].detail).before.id,role.id);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('legacy grants are managed per company and revocation survives unchanged deployment configuration',async()=>{
  const db=openDatabase(':memory:'),company='c-2';
  const env={FLOWDESK_MEMBERS:JSON.stringify(['default',company].map(companyId=>({companyId,subject:dev.subject,role:'engineer',demandIds:[1],workstreams:['广告体验']})))};
  const {call,set,config}=client(()=>db,env);
  try{
    db.batch([db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(company,'第二空间','')]);
    await seed(call);
    assert((await call('/api/workspace',dev)).ok);
    const m=(await config()).config.members[0];
    assert.deepEqual(m.demandWorkstreams,['广告体验']);
    assert((await set(0,{type:'removeMember',id:m.id})).ok);
    assert.equal((await call('/api/workspace',dev)).status,403);
    assert((await call('/api/workspace?company='+company,dev)).ok);
    const directory=await (await call('/api/companies',dev)).json();
    assert.deepEqual(directory.companies.map(c=>c.id),[company]);
    const concurrent=await Promise.all([set(1,role),set(1,{...role,id:'other-role'})]);
    assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  }finally{db.close();}
});

test('revocation during a scheduling save prevents the in-flight edit from committing',async()=>{
  const db=openDatabase(':memory:'),real=client(()=>db);
  try{
    await seed(real.call);assert((await real.set(0,role)).ok);assert((await real.set(1,member)).ok);
    let armed=true;
    const intercepted={prepare:(...args)=>db.prepare(...args),batch:async statements=>{
      if(armed){armed=false;assert((await real.set(2,{type:'removeMember',id:member.id})).ok);}
      return db.batch(statements);
    }};
    const res=await client(()=>intercepted).call('/api/workspace',dev,editDates(1,1));
    assert.equal(res.status,409);
    assert.equal((await real.snapshot(owner)).records.demands[0].planStart,undefined);
  }finally{db.close();}
});

test('system roles follow company grants, protect reminders and take effect on demotion',async()=>{
  const db=openDatabase(':memory:');
  const {call,set,config,snapshot}=client(()=>db);
  const {superRole,adminRole}=globalThis.FlowTeam;
  const leader={issuer:dev.issuer,subject:'leader'};
  const assignment=(id,actor,roleId)=>({...member,id,subject:actor.subject,roleId,demandIds:[]});
  try{
    await seed(call);
    assert.equal((await snapshot(owner)).access.workAssistant,true);
    assert((await set(0,assignment('admin-access',dev,adminRole))).ok);
    assert((await set(1,assignment('super-access',leader,superRole))).ok);
    const admin=await snapshot(),adminTeam=await (await call('/api/team-access',dev)).json();
    assert.equal(admin.access.workAssistant,false);assert.equal(admin.access.manageMembers,true);
    assert.deepEqual(admin.records.demands.map(row=>row.id),[1,2]);
    assert.equal(adminTeam.canGrantSuper,false);
    assert((await set(2,role,dev)).ok);
    assert((await call('/api/workspace',dev,{revision:1,changes:[{c:'demands',k:'4',v:{...row(4),owner:dev.subject}}]})).ok);
    for(const operation of [assignment('another',dev,superRole),assignment('super-access',leader,adminRole),{type:'removeMember',id:'super-access'}])
      assert.equal((await set(3,operation,dev)).status,403);
    assert.equal((await set(3,{...role,id:adminRole},dev)).status,400);
    assert.equal((await set(3,{...role,permissions:['assistant.own.manage']},dev)).status,400);
    assert.equal((await call('/api/assistant/models',dev)).status,403);
    assert.equal((await call('/api/assistant/summary',dev,{model:'test'})).status,403);
    assert.equal((await call('/api/assistant/models?company=other',leader)).status,403);
    assert.equal((await call('/api/companies?md=other',dev)).status,403);
    assert.equal((await call('/api/companies',dev,{id:'other'})).status,403);
    assert.equal((await call('/api/assistant/models',leader)).status,200);
    const time='2026-12-01T00:00:00.000Z',id=crypto.randomUUID();
    const item={id,kind:'date',status:'open',title:'提醒',owner:leader.subject,demandId:null,segment:0,sid:'',controlSid:'',placement:'',dueAt:time,minDays:0,snoozeUntil:'',ruleKey:'',reason:'',createdAt:time,updatedAt:time};
    const changes=[{c:'assistantItems',k:id,v:item}];
    assert((await call('/api/workspace',leader,{revision:2,changes})).ok);
    assert.equal((await snapshot(leader)).records.assistantItems.length,1);
    assert.deepEqual((await snapshot()).records.assistantItems,[]);
    assert.equal((await call('/api/workspace',dev,{revision:3,changes})).status,403);
    const restore={id:'a'.repeat(64),action:'begin',parts:1,revision:3};
    assert((await call('/api/workspace',leader,{restore})).ok);
    assert((await call('/api/workspace',leader,{restore:{...restore,action:'part',index:0,changes}})).ok);
    assert((await set(3,assignment('super-access',leader,adminRole))).ok);
    assert.equal((await call('/api/assistant/models',leader)).status,403);
    assert.equal((await call('/api/workspace',leader,{restore:{...restore,action:'commit'}})).status,409);
    assert.deepEqual((await snapshot(leader)).records.assistantItems,[]);
    assert.equal((await snapshot(owner)).records.assistantItems.length,1);
    assert.equal((await config()).revision,4);
  }finally{db.close();}
});

test('older company configs gain fixed system roles without elevating custom roles with the same name',async()=>{
  const db=openDatabase(':memory:'),{config,call,set}=client(()=>db);
  try{
    const legacy={roles:[{id:'admin',name:'管理员',permissions:[read]}],members:[{...member,issuer:dev.issuer,roleId:'admin'}]};
    db.batch([db.prepare('INSERT INTO company_access_configs(company_id,revision,token,config) VALUES(?,?,?,?)').bind('default',1,'old',JSON.stringify(legacy))]);
    const migrated=await config();
    assert.deepEqual(migrated.config.roles.map(r=>r.id),['admin','system:member','system:super','system:admin']);
    assert.equal((await call('/api/team-access',dev)).status,403);
    assert.equal((await call('/api/assistant/models',dev)).status,403);
    assert((await set(1,{...member,roleId:'system:super',expiresAt:'2000-01-01T00:00:00.000Z'})).ok);
    assert.equal((await call('/api/assistant/models',dev)).status,403);
  }finally{db.close();}
});

test('new assignments use current company member accounts, while legacy assignments can be retained or removed',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const {call,set}=client(()=>db);
  const work=(revision,change)=>call('/api/workspace',owner,{revision,changes:[change]});
  const demand=(v)=>({c:'demands',k:String(v.id),v});
  const legacy={...row(1),owner:'原负责人',engineers:['原研发']};
  // Simulate a database written before the directory restriction.
  const {workspaceApi}=await import('../server/api.mjs');
  await workspaceApi(new Request('https://work.test/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({revision:0,changes:[demand(legacy)]})}),db);
  assert.ok((await set(0,{...member,roleId:'engineer'})).ok);
  const directory=await (await call('/api/workspace',owner)).json();
  assert.deepEqual(directory.access.assignmentPeople.find(p=>p.id===dev.subject),{label:'阿林',id:dev.subject,until:null});
  assert.ok((await work(1,demand({...legacy,title:'允许修改标题'}))).ok);
  assert.equal((await work(2,demand({...row(2),owner:'原负责人'}))).status,400);
  assert.equal((await work(2,demand({...row(2),engineers:['原研发']}))).status,400);
  assert.equal((await work(2,demand({...row(2),owner:'阿林'}))).status,400);
  assert.equal(directory.access.assignmentPeople.some(p=>p.id===owner.subject),false);
  assert.equal((await work(2,demand({...row(2),owner:owner.subject}))).status,400);
  assert.equal((await call('/api/workspace',owner,{revision:2,assignmentRevision:0,changes:[demand(legacy)]})).status,409);
  const mixed={...legacy,owners:['原负责人',dev.subject],owner:'原负责人、'+dev.subject};
  assert.equal((await work(2,demand(mixed))).status,200);
  assert.ok((await set(1,{...member,id:'owner-registration',subject:owner.subject,roleId:'system:super'})).ok);
  const changed={...legacy,owners:[owner.subject,dev.subject],owner:[owner.subject,dev.subject].join('、'),engineers:[dev.subject]};
  assert.ok((await work(3,demand(changed))).ok);
  assert.equal((await work(4,demand(legacy))).status,400);
  const fb={id:'fb',text:'测试',meeting:'',meetingDate:'2026-12-07',dueDate:'',owner:'不存在',status:'待跟进',demandId:null,updates:[],createdAt:'2026-12-07T10:00:00.000Z',updatedAt:'2026-12-07T10:00:00.000Z'};
  const feedback={c:'feedback',k:'fb',v:fb};
  assert.equal((await work(4,feedback)).status,400);
  assert.ok((await work(4,{...feedback,v:{...fb,owner:dev.subject}})).ok);
  const at='2026-12-07T10:00:00.000Z',id=crypto.randomUUID();
  const reminder={id,kind:'date',status:'open',title:'复核结果',owner:'未登记',demandId:null,segment:0,sid:'',controlSid:'',placement:'',dueAt:at,minDays:0,snoozeUntil:'',ruleKey:'',reason:'',createdAt:at,updatedAt:at};
  assert.equal((await work(5,{c:'assistantItems',k:id,v:reminder})).status,400);
  assert.ok((await work(5,{c:'assistantItems',k:id,v:{...reminder,owner:dev.subject}})).ok);
  const job={id:'8'.repeat(64),revision:6,parts:1};
  const restore=op=>call('/api/workspace',owner,{restore:{...job,...op}});
  assert.ok((await restore({action:'begin'})).ok);
  assert.equal((await restore({action:'part',index:0,changes:[demand({...row(3),owner:'任意姓名'})]})).status,400);
  assert.ok((await restore({action:'part',index:0,changes:[demand({...row(3),owner:dev.subject})]})).ok);
  assert.ok((await set(2,{type:'removeMember',id:member.id})).ok);
  assert.equal((await restore({action:'commit'})).status,409);
  assert.ok((await work(6,demand({...changed,engineers:[]}))).ok);
});

test('ordinary members read only live assigned project schedules and experiment progress',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const {call,set,snapshot}=client(()=>db);
  const outsider={...dev,subject:'u-1234'};
  const assign=(id,actor)=>({...member,id,subject:actor.subject,roleId:FlowTeam.memberRole,displayName:'同名'});
  assert.ok((await set(0,assign('ordinary',dev))).ok);
  assert.ok((await set(1,assign('other',outsider))).ok);
  assert.equal((await set(2,{...member,id:'extra',roleId:'engineer'})).status,400);
  const data={...row(1),prdUrl:'https://internal.test/secret',owner:dev.subject,state:'实验中',planStart:'2026-11-01',
    expStart:'2026-11-04',expEnd:'2026-11-10',sidStart:'2026-11-04',
    dailyMeasurements:[],metricGroups:[],guardrail:'private metrics'};
  const demands=[data,{...row(2),engineers:[dev.subject]},{...row(3),owner:outsider.subject},
    {...row(4),engineers:[dev.subject],visibility:'private'},{...row(5),owner:dev.subject,archived:true},
    {...row(6),owners:[outsider.subject,dev.subject],owner:[outsider.subject,dev.subject].join('、')}];
  const write=(revision,rows)=>call('/api/workspace',owner,{revision,changes:rows.map(v=>({c:'demands',k:String(v.id),v}))});
  const review={id:'review-a',at:'2026-11-05T00:00:00Z',date:'2026-11-05',review:'2026-11-06',owner:dev.subject,
    action:'核对实验消耗',segment:1,source:'workspace',method:'ordinary',meeting:false,week:false,result:'已询问',state:'waiting',places:[],lines:[]};
  assert.equal((await write(0,[{...data,reportReferences:[{...review,owner:outsider.subject}]}])).status,400);
  data.reportReferences=[review,{...review,id:'review-b',owner:outsider.subject,action:'其他人的事项'}];data.engineers=[outsider.subject];
  const seeded=await write(0,demands);assert.equal(seeded.status,200,await seeded.text());
  // A prior release's stored sample also exercises the projection over measurement dates.
  await db.batch([db.prepare("UPDATE workspace_records SET payload=json_set(payload,'$.dailyMeasurements',json(?)) WHERE collection='demands' AND record_id='1'").bind(JSON.stringify([{date:'2026-11-04',value:123},{date:'2026-11-05',control:100,treatment:104,metric:'消耗',unit:'元',privateNote:'never-return'},{date:'2026-11-15',value:456}]))]);
  const state=await snapshot(dev);
  assert.equal(state.access.assignedProgress,true);
  assert.deepEqual(Object.keys(state.records),['demands']);
  assert.deepEqual(state.records.demands.map(r=>r.id),[6,2,1]);
  assert.deepEqual(state.records.demands.at(-1),{id:1,title:data.title,state:'实验中',planStart:data.planStart,expStart:data.expStart,expEnd:data.expEnd,sidStart:data.sidStart,latestDay:'2026-11-05',segment:1,analysisMetric:'cost',reviews:[{action:review.action,review:review.review,segment:1,state:'waiting'}]});
  const timeline=id=>call('/api/workspace?view=member-timeline&id='+id,dev);
  const timelineResult=await (await timeline(1)).json();
  assert.equal(timelineResult.id,1);
  assert.deepEqual(timelineResult.reviews,[{action:review.action,segment:1,review:review.review,state:'waiting',result:review.result}]);
  assert.ok(timelineResult.timeline.some(event=>event.title==='研发开始'));
  assert.doesNotMatch(JSON.stringify(timelineResult),/never-return|private metrics|internal.test|prdUrl|owner|engineers/);
  for(const id of [3,4,5,888])assert.equal((await timeline(id)).status,404);
  assert.equal((await timeline('invalid')).status,400);
  const detail=id=>call('/api/workspace?view=member-experiment&id='+id,dev);
  const detailResponse=await detail(1);
  assert.equal(detailResponse.status,200);
  const {experiment}=await detailResponse.json();
  assert.equal(experiment.dailyMeasurements[1].treatment,104);
  assert.equal(experiment.dailyMeasurements[1].unit,'元');
  assert.doesNotMatch(JSON.stringify(experiment),/never-return|private metrics|internal.test|prdUrl|owner|engineers/);
  for(const id of [3,4,5,888])assert.equal((await detail(id)).status,404);
  assert.equal((await detail('invalid')).status,400);
  for(const path of ['/api/audit?demand=1','/api/deployment','/api/team-access','/api/assistant/models','/api/workspace?company=elsewhere']){
    assert.equal((await call(path,dev)).status,403,path);
  }
  assert.equal((await call('/api/workspace',dev,editDates(1,1))).status,403);
  assert.ok((await write(1,[{...row(1),owner:outsider.subject,reportReferences:data.reportReferences.map(r=>({...r,owner:outsider.subject}))},{...row(2),engineers:[]}])).ok);
  assert.deepEqual((await snapshot(dev)).records.demands.map(r=>r.id),[6]);
  assert.equal((await detail(1)).status,404);
  assert.equal((await timeline(1)).status,404);
  assert.ok((await set(2,{type:'removeMember',id:'ordinary'})).ok);
  assert.equal((await call('/api/workspace',dev)).status,403);
});

test('account badge uses the authenticated member name and effective role names for the selected company',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const {call,set,snapshot}=client(()=>db,{FLOWDESK_OWNER_DISPLAY_NAME:'Rex'});
  await db.batch([db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind('second','第二空间','')]);
  assert.ok((await set(0,role)).ok);
  assert.ok((await set(1,member)).ok);
  assert.ok((await set(2,{...member,id:'second-grant',roleId:'engineer'})).ok);
  assert.ok((await set(0,{...member,roleId:FlowTeam.memberRole,displayName:'第二空间同事'},owner,'second')).ok);
  const expected={name:member.displayName,roles:[role.name,'研发'].sort()};
  assert.deepEqual((await snapshot(dev)).access.viewer,expected);
  assert.deepEqual((await (await call('/api/account',dev)).json()).viewer,expected);
  assert.deepEqual((await (await call('/api/workspace?company=second',dev)).json()).access.viewer,{name:'第二空间同事',roles:['普通成员']});
  assert.deepEqual((await snapshot(owner)).access.viewer,{name:'Rex',roles:['超级管理员']});
  assert.ok((await set(3,{...member,roleId:'system:admin',displayName:''})).ok);
  assert.ok((await set(4,{type:'removeMember',id:'second-grant'})).ok);
  assert.deepEqual((await snapshot(dev)).access.viewer,{name:dev.subject,roles:['管理员']});
  assert.ok((await set(5,{...member,id:'owner-profile',subject:owner.subject,roleId:'system:super',displayName:'登记姓名'})).ok);
  assert.deepEqual((await snapshot(owner)).access.viewer,{name:'登记姓名',roles:['超级管理员']});
  assert.deepEqual((await (await call('/api/account',owner)).json()).viewer,{name:'登记姓名',roles:['超级管理员']});
});

function openFollowup(subject){
  return {id:'follow',at:'2026-12-07T00:00:00Z',date:'2026-12-07',review:'2026-12-10',owner:subject,
    action:'核对消耗',segment:1,source:'workspace',method:'ordinary',meeting:true,week:true,result:'',state:'open',places:[],lines:[]};
}
test('changing project participants preserves open reviews and hands them to the incoming member',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());const {call,set,snapshot}=client(()=>db);
  for(const [i,subject] of [dev.subject,'newowner'].entries()){
    assert.ok((await set(i,{...member,id:'member'+i,subject,roleId:FlowTeam.memberRole})).ok);
  }
  const ref=openFollowup(dev.subject),done={...ref,id:'prior',state:'done'};
  const v={...row(1),owner:dev.subject,reportReferences:[ref,done]};
  const save=(revision,v)=>call('/api/workspace',owner,{revision,changes:[{c:'demands',k:'1',v}]});
  assert.ok((await save(0,v)).ok);
  assert.equal((await snapshot(dev)).records.demands[0].reviews.length,1);
  for(const references of [[ref,done],[done]]){
    assert.equal((await save(1,{...v,owner:'newowner',reportReferences:references})).status,400);
  }
  const next={...ref,owner:'newowner',previous:[ref]};
  assert.ok((await save(1,{...v,owner:'newowner',reportReferences:[next,done]})).ok);
  assert.equal((await snapshot(dev)).records.demands.length,0);
  assert.equal((await snapshot({...dev,subject:'newowner'})).records.demands[0].reviews.length,1);
  assert.deepEqual((await snapshot(owner)).records.demands[0].reportReferences,[next,done]);
});
test('follow-up appends and delivery dates survive either write order, retries and competing notes',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());const {call,set,snapshot}=client(()=>db);
  assert.ok((await set(0,role)).ok);assert.ok((await set(1,member)).ok);
  const ref=openFollowup(dev.subject),v={...row(1),owner:dev.subject,reportReferences:[ref]};
  assert.ok((await call('/api/workspace',owner,{revision:0,changes:[{c:'demands',k:'1',v}]})).ok);
  const append=(key,note,extra={},as=owner)=>call('/api/workspace',as,{appendFollowup:{
    id:1,ref:ref.id,key,note,action:ref.action,owner:ref.owner,expectedState:'open',state:'open',...extra}});
  assert.equal((await append('denied','备注',{},dev)).status,403);
  assert.ok((await append('first','排期前')).ok);
  const schedule={...editDates(1,1),demandVersion:'r1',previousDates:['','']};
  assert.ok((await call('/api/workspace',dev,schedule)).ok);
  for(const r of await Promise.all([append('second','排期后'),append('third','等待答复',{state:'waiting'})]))assert.ok(r.ok,await r.text());
  assert.ok((await append('second','排期后')).ok);
  assert.equal((await append('second','不同内容')).status,409);
  assert.equal((await append('other','完成',{state:'done'})).status,409);
  assert.equal((await call('/api/workspace',dev,{...schedule,deliveryUpdate:{...schedule.deliveryUpdate,planEnd:'2026-12-08'}})).status,409);
  const result=(await snapshot(owner)).records.demands[0];
  assert.equal(result.planEnd,'2026-12-04');assert.equal(result.reportReferences[0].state,'waiting');
  assert.deepEqual(result.reportReferences[0].notes.map(n=>n.text).sort(),['排期前','排期后','等待答复'].sort());
});

test('member directory and report follow explicit and company metrics without exposing the company profile',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const {call,set,snapshot}=client(()=>db);
  const markdown='---\ncompany: 示例\nprimary_metric: cvr\nexperiment_table: private_table\n---\nprivate_notes\nprimary_metric: deep';
  await db.batch([db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind('default','示例',markdown)]);
  assert.ok((await set(0,{...member,roleId:FlowTeam.memberRole})).ok);
  const data={...row(1),state:'实验中',owner:dev.subject,analysisMetric:'ctr',segmentHistory:[
    {number:1,analysisMetric:'click'},{number:2,analysisMetric:''},{number:3,analysisMetric:'private_notes'}]};
  const changes=[data,{...row(2),state:'实验中',owner:dev.subject}].map(v=>({c:'demands',k:String(v.id),v}));
  const result=await call('/api/workspace',owner,{revision:0,changes});
  assert.equal(result.status,200,await result.text());
  const list=await snapshot();
  assert.deepEqual(list.records.demands.map(r=>[r.id,r.analysisMetric]),[[2,'cvr'],[1,'ctr']]);
  const read=async id=>(await (await call('/api/workspace?view=member-experiment&id='+id,dev)).json()).experiment;
  const report=await read(1);
  assert.equal(report.analysisMetric,'ctr');
  assert.equal((await read(2)).analysisMetric,'cvr');
  assert.deepEqual(report.segmentHistory.map(s=>s.analysisMetric),['click','cvr','cvr']);
  assert.doesNotMatch(JSON.stringify({report,list}),/private_notes|private_table|markdown/);
});
