import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,owner,project,doc,date} from './history-fixture.mjs';
import {companyManager} from '../server/team-access.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';
import {workspaceVersions,retainedPrd} from '../server/workspace-versions.mjs';

function scope(company='default',override={}){
  const {manager}=companyManager(owner,[],company);
  return {company,principal:visibilityPrincipal(manager),actor:{...manager,historyPolicy:{documents:true},...override}};
}
const run=(db,args='versions',who=scope())=>workspaceVersions(db,who,new URLSearchParams('projectId=1&id=plan&view='+args));
async function prepared(t){
  const h=await historyFixture(t);
  const row=project(1,{projectDocs:[{...doc,body:'目标\n原版\n附录',assistant:'local'}]});
  for(let i=1;i<=4;i++){
    if(i>1)row.projectDocs=ProjectDocs.put(row.projectDocs,{...row.projectDocs[0],title:'标题'+i,body:'目标\n调整'+i+'\n附录'},date);
    await h.save(row);
    if(i!==2)await h.call(1,'view=editions&doc=plan',{revision:i,demandVersion:await h.version(1)});
  }
  return {...h,row,ref:{id:1,version:await h.version(1)}};
}

test('PRD version cursor skips unretained gaps and does not repeat pinned current or previous versions',async t=>{
  const {db,ref,select}=await prepared(t);
  const changes=()=>select('SELECT total_changes() n')[0].n,initial=changes();
  const page=await run(db,'versions&limit=2');
  assert.equal(page.projectVersion,ref.version);
  assert.equal(page.latestVersion,4);
  assert.equal(page.before,3);
  assert.deepEqual(page.items.map(d=>d.version),[4,3]);
  assert.deepEqual(page.items[0],{version:4,title:'标题4',updated:date,assistant:'local',current:true});
  const rest=await run(db,'versions&before='+page.before+'&limit=2');
  assert.equal(rest.before,null);
  assert.deepEqual(rest.items,[{version:1,title:doc.title,updated:date,assistant:'local',current:false}]);
  assert.deepEqual((await run(db,'versions&before=1')).items,[]);
  assert.doesNotMatch(JSON.stringify(page),/调整|附录|owner|nonce|payload|body/);
  assert.equal(changes(),initial);
});

test('exact comparison and restoration resolve a retained older draft; missing editions never fall forward',async t=>{
  const {db,ref}=await prepared(t);
  const diff=await run(db,'compare&from=1&to=4');
  assert.deepEqual(diff.diff,{line:2,removed:'原版',added:'调整4',addedLines:1,removedLines:1,truncated:false});
  assert.doesNotMatch(JSON.stringify(diff),/附录|body|payload/);
  assert.equal((await run(db,'compare&from=4&to=3')).diff.added,'调整3');
  assert.deepEqual(await retainedPrd(db,scope(),ref,'plan',1),
    {kind:'方案',title:doc.title,body:'目标\n原版\n附录',version:1,updated:date,assistant:'local'});
  await assert.rejects(run(db,'compare&from=2&to=4'),{status:404});
  await assert.rejects(retainedPrd(db,scope(),ref,'plan',2),{status:404});
  await assert.rejects(retainedPrd(db,scope(),ref,'plan',4),{status:409});
  await assert.rejects(retainedPrd(db,scope(),{...ref,version:0},'plan',1),{status:409});
});

test('native history works without pins, bounds diff size and never promotes a different document kind',async t=>{
  const {db,save,version}=await historyFixture(t);
  const change=(kind,body)=>ProjectDocs.put([doc],{...doc,kind,body},date);
  await save(project(1,{projectDocs:change('方案','长'.repeat(2000))}));
  assert.deepEqual((await run(db)).items.map(d=>d.version),[2,1]);
  const {diff}=await run(db,'compare&from=1&to=2');
  assert.equal(diff.truncated,true);
  assert.equal(diff.added.length,1500);
  const notes=change('笔记','记录');
  await save(project(1,{projectDocs:notes}));
  await assert.rejects(run(db),{status:404});
  await assert.rejects(retainedPrd(db,scope(),{id:1,version:await version(1)},'plan',1),{status:404});
  await save(project(1,{projectDocs:ProjectDocs.put(notes,{...notes[0],kind:'方案'},date)}));
  assert.deepEqual((await run(db)).items.map(d=>d.version),[3]);
  await assert.rejects(run(db,'compare&from=2&to=3'),{status:404});
});

test('version operations respect live history policy, company, grants, archives and strict query fields',async t=>{
  const {db,ref,row,save}=await prepared(t);
  for(const q of ['x','versions&before=0','versions&from=2','versions&limit=51','versions&limit=01',
    'versions&id=plan','compare&from=2','compare&from=1e0&to=4','compare&from=1&to=4&limit=3'])
    await assert.rejects(run(db,q),{status:400});
  await assert.rejects(run(db,'versions&company=west'),{status:403});
  for(const actor of [scope('west'),scope('default',{entitlement:{revision:0,expiresAt:1}}),
    scope('default',{workAssistant:false}),scope('default',{historyPolicy:{documents:false}}),scope('default',{kind:'service'})]){
    await assert.rejects(run(db,'versions',actor));
    await assert.rejects(retainedPrd(db,actor,ref,'plan',1));
  }
  for(const changed of [{...row,archived:true},{...row,projectDocs:[{...row.projectDocs[0],archived:true}]},
    {...row,visibility:'private'}]){
    await save(changed);
    await assert.rejects(run(db),{status:404});
    await assert.rejects(run(db,'compare&from=1&to=4'),{status:404});
  }
});
