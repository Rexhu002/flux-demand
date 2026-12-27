import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,owner,project,doc,date} from './history-fixture.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';
import {companyManager} from '../server/team-access.mjs';
import {projectHistoryPolicy} from '../server/project-history.mjs';
import {readWorkspaceProject,readWorkspaceDocument,workspaceProjects} from '../server/workspace-projects.mjs';

function scope(company='default',changes={}){
  const {manager}=companyManager(owner,[],company);
  return {company,principal:visibilityPrincipal(manager),actor:{...manager,historyPolicy:projectHistoryPolicy({},company),...changes}};
}
function read(db,query='',actor=scope(),method='GET'){
  return workspaceProjects(new Request('https://local.example/api/workspace-projects?'+query,{method}),db,actor);
}
const ref={projectId:1,id:doc.id,version:1};
const exact='view=document&projectId=1&id=plan&version=1';
const rows=async(db,query,actor)=>(await (await read(db,query,actor)).json()).items;

test('workspace discovery finds non-experiment work and bounded current context without disclosing the raw row',async t=>{
  const {db,save,version}=await historyFixture(t);
  const hiddenDoc={...doc,id:'draft',title:'已归档',archived:true};
  const places=Array.from({length:34},(_,i)=>'版位'+i);
  await save(project(10,{title:'测试百分号%_',projectDocs:[doc,hiddenDoc]}));
  await save(project(2,{title:'排序测试',state:'实验中',analysisMetric:'ctr',placements:['A'],trackingPlacements:places,
    segmentHistory:[{number:1}],sid:'hidden',prdUrl:'https://example.test/document',demandSummary:'hidden'}));
  const res=await read(db,'limit=1');
  assert.match(res.headers.get('cache-control'),/no-store/);
  const first=await res.json();
  assert.equal(first.nextOffset,1);
  const item=await readWorkspaceProject(db,scope(),2);
  assert.deepEqual(first.items,[item]);
  assert.deepEqual(item,{id:2,title:'排序测试',state:'实验中',primaryMetric:'ctr',segment:2,
    placements:places.slice(0,32),placementCount:34,version:await version(2),
    documents:[{id:doc.id,title:doc.title,kind:doc.kind,version:1,updated:date}]});
  const last=await (await read(db,'limit=1&offset=1')).json();
  assert.equal(last.nextOffset,null);
  assert.equal(last.items[0].id,10);
  assert.equal(last.items[0].state,'待排期');
  assert.equal(last.items[0].documents.length,1);
  assert.deepEqual(await rows(db,'q=%25_'),last.items);
  assert.deepEqual(await rows(db,'q=2'),first.items);
  assert.deepEqual(await rows(db,'view=documents&q='+doc.body),[]);
  assert.deepEqual(await rows(db,'view=documents&projectId=10&q=策略'),
    [{projectId:10,projectTitle:last.items[0].title,projectVersion:last.items[0].version,
      id:doc.id,title:doc.title,kind:doc.kind,version:1,updated:date}]);
  assert.deepEqual(await rows(db,'view=documents&limit=1&offset=1'),await rows(db,'view=documents&projectId=10'));
});

test('workspace picker isolates companies, rechecks both privacy records, archive, deletion and document policy',async t=>{
  const {db,save}=await historyFixture(t);
  await save(project(1));
  await save(project(2,{archived:true}));
  await save(project(3,{visibility:'private'}));
  await save(project(4));
  db.batch([db.prepare("UPDATE demand_visibility SET is_private=1 WHERE company_id='default' AND demand_id=4")]);
  await save(project(1,{title:'西区策略',projectDocs:[{...doc,body:'另一个公司的材料'}]}),'west');
  db.batch([db.prepare("UPDATE company_profiles SET markdown=? WHERE id='west'").bind('---\nprimary_metric: deep\n---')]);
  assert.deepEqual((await rows(db)).map(n=>n.id),[1]);
  assert.deepEqual((await rows(db,'view=documents')).map(n=>n.projectId),[1]);
  for(const id of [2,3,4]){
    assert.equal(await readWorkspaceProject(db,scope(),id),null);
    assert.equal(await readWorkspaceDocument(db,scope(),{...ref,projectId:id}),null);
  }
  assert.equal((await readWorkspaceProject(db,scope('west'),1)).primaryMetric,'deep');
  assert.equal((await readWorkspaceDocument(db,scope('west'),ref)).text,'另一个公司的材料');
  assert.equal((await read(db,'company=west')).status,403);
  const disabled=scope('default',{historyPolicy:{documents:false}});
  assert.deepEqual((await readWorkspaceProject(db,disabled,1)).documents,[]);
  assert.equal((await read(db,'view=documents',disabled)).status,403);
  assert.equal(await readWorkspaceDocument(db,disabled,ref),null);
  await save(project(1),'default',200,true);
  assert.equal(await readWorkspaceProject(db,scope(),1),null);
  assert.equal((await read(db,exact)).status,404);
});

test('workspace exact document references use current, previous and retained editions only while active',async t=>{
  const {db,save,version,call}=await historyFixture(t);
  const row=project();
  await save(row);
  const v1=await version(1);
  await call(1,'view=editions&doc=plan',{revision:1,demandVersion:v1});
  const {document}=await (await read(db,exact)).json();
  assert.deepEqual(document,{...ref,title:doc.title,updated:date,kind:doc.kind,text:doc.body,
    hasReferences:false,latestVersion:1,projectVersion:v1});
  for(let i=2;i<=4;i++){
    row.projectDocs=ProjectDocs.put(row.projectDocs,{...row.projectDocs[0],body:i===4?'[查看记录](#projects/1/memory/demo/v1)':'更新'+i,
      ...(i===4?{assistant:'company'}:{})},date);
    await save(row);
  }
  const current=await readWorkspaceDocument(db,scope(),{...ref,version:4});
  assert.equal(current.assistant,'company');
  assert.equal(current.hasReferences,true);
  assert.equal(current.projectVersion,await version(1));
  assert.equal((await readWorkspaceDocument(db,scope(),{...ref,version:3})).text,'更新3');
  assert.equal(await readWorkspaceDocument(db,scope(),{...ref,version:2}),null);
  const retained=await readWorkspaceDocument(db,scope(),ref);
  assert.equal(retained.text,doc.body);
  assert.equal(retained.latestVersion,4);
  row.projectDocs[0].archived=true;
  await save(row);
  assert.equal(await readWorkspaceDocument(db,scope(),ref),null);
  assert.deepEqual(await rows(db,'view=documents'),[]);
});

test('workspace filtering uses verified account IDs and the live entitlement, not display names',async t=>{
  const {db,save}=await historyFixture(t);
  await save(project(1));await save(project(2));
  db.batch([db.prepare("UPDATE workspace_records SET payload=json_set(payload,'$.owners',json_array('another',?)) WHERE record_id='2'").bind(owner.subject)]);
  assert.deepEqual((await rows(db,'mine=1')).map(r=>r.id),[2]);
  for(const actor of [scope('default',{workAssistant:false}),scope('default',{kind:'service'}),{...scope(),principal:'other'}]){
    assert.equal((await read(db,'',actor)).status,403);
    assert.equal(await readWorkspaceDocument(db,actor,ref),null);
  }
  const until=expiresAt=>scope('default',{entitlement:{revision:0,expiresAt}});
  assert.equal(await readWorkspaceProject(db,until(Date.now()-1),1),null);
  assert.equal((await readWorkspaceProject(db,until(null),1)).id,1);
  db.batch([db.prepare("INSERT INTO company_access_configs VALUES('default',1,'test','{}')")]);
  assert.equal(await readWorkspaceProject(db,until(null),1),null);
  assert.equal(await readWorkspaceDocument(db,until(null),ref),null);
});

test('workspace directory requires explicit versions and validates bounded read-only queries',async t=>{
  const {db}=await historyFixture(t);
  assert.equal((await read(db,'',scope(),'POST')).status,405);
  for(const query of ['q='+'x'.repeat(101),'limit=51','offset=-1','offset=1.2','mine=2','company=default&company=west',
    'view=unknown','view=documents&id=no','view=document&projectId=1&id=plan',exact+'&q=no',exact+'&version=3',
    exact.replace('plan','bad.id'),exact.replace('projectId=1','projectId=1e2')]){
    assert.equal((await read(db,query)).status,400,query);
  }
});

test('signed-in project HTTP routes use the same company, role and history policy as the assistant',async t=>{
  const {api,save,env}=await historyFixture(t);
  await save(project(1));
  await save(project(1,{title:'西区项目'}),'west');
  const path='/api/workspace-projects';
  assert.equal((await api(path+'?'+exact)).document.text,doc.body);
  assert.equal((await api(path,null,200,'west')).items[0].title,'西区项目');
  await api(path,null,403,'default',{issuer:'sites',subject:'viewer'});
  env.FLOWDESK_HISTORY_POLICY=JSON.stringify({west:{documents:false}});
  await api(path+'?'+exact,null,403,'west');
  assert.deepEqual((await api(path,null,200,'west')).items[0].documents,[]);
  assert.equal((await api(path+'?view=documents')).items.length,1);
});
