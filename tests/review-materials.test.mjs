import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {reviewHost,reviewPath,experiment,json,day,sentence} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/agent/v1/connectors',endpoint=reviewPath+'?view=materials';
const required=['project.context.read','project.memory.read','project.review.read'];
const app=(id,extra={})=>({id,company:'default',token:crypto.randomUUID(),label:'模拟核对',demandIds:['1'],
  actions:required,reviewMaterials:true,...extra});
async function host(t,row=experiment()){
  const apps=[app('one'),app('two'),app('basic',{reviewMaterials:false}),app('limited',{demandIds:['2']})];
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  await h.save(row);
  const set=async(id,enabled)=>{
    const {generation}=(await json(h.call(path))).connectors.find(p=>p.id===id);
    await json(h.call(path,{connector:id,generation,enabled}));
  };
  for(const item of apps)await set(item.id,true);
  const send=(url,opts)=>agentApi(new Request(url,opts),h.db,h.env);
  const client=(id='one',extra={},handler=send)=>projectClient({url:'https://example.test',...apps.find(a=>a.id===id),...extra},handler);
  const read=(version,id)=>client(id).reviewMaterials('1',version);
  return Object.assign(h,{apps,row,client,read,set,send});
}
const noSecrets=value=>assert.doesNotMatch(JSON.stringify(value),
  /owner|fixture-sid|样例策略|实验 1"|先不放量|watchKey|eventId|disposition|handledAt|overviewKey|leadBasis|fingerprint|private_to|d\.payload/);
const sequence='先不放量，等够三天再看';

test('materials from actual DID observations wait for both windows and use the same complete comparisons as the personal draft',async t=>{
  const row=experiment({arms:3,places:['首页','列表'],metric:'ctr'});
  for(const d of row.sidDaily)
    d.clicks=d.date===day(4)?960:d.sid.endsWith('0')?(d.date<day(4)?200:240):
      d.sid.endsWith('1')?(d.date<day(4)?210:220):100;
  const h=await host(t,{...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(7))});
  assert.equal((await h.read()).state,'no_rule');
  const [decision,note]=await h.capture(sentence);
  const two=await h.read();
  assert.equal(two.state,'waiting');assert.equal(two.coverage.pairedDays,2);assert.equal(two.draft,null);
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(2))});
  const base=await h.read();
  assert.equal(base.state,'waiting');assert.equal(base.draft,null);
  assert.ok(base.coverage.gaps.some(g=>g.code==='BASELINE_GAP'));
  await h.save(row);
  await assert.rejects(h.read(two.revision),{status:409});
  const before=h.sql('SELECT total_changes() n');
  const current=await h.read();
  assert.equal(current.state,'ready');noSecrets(current);
  assert.deepEqual(current.draft.facts.comparisons.map(c=>[c.reference,c.effect]),[[25,-3],[14,-4]]);
  assert.deepEqual(current.draft.armRefs.map(a=>[a.id,a.role,a.index]),[
    ['arm-1','control',1],['arm-2','treatment',1],['arm-3','treatment',2]]);
  assert.equal(current.draft.basis[0].note.id,note.id);
  assert.deepEqual(current.draft.basis[0].decision,{id:decision.id,version:decision.version});
  assert.match(current.draft.body,/净变化 -3\.00 个百分点/);
  assert.match(current.draft.body,/平行趋势/);
  assert.equal(current.draft.facts.leadEvidence.state,'missing_grant');
  assert.equal(current.requiresHumanDecision,true);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  assert.equal(h.sql('SELECT * FROM project_review_events').length,0);
  assert.equal((await tickProjectReviews(h.db,h.env)).created,1);
  const feed='/api/project-memory?view=reviews&id=1';
  const [event]=(await json(h.call(feed))).items;
  const personal=await json(h.call(feed+'&draft='+event.eventId));
  assert.deepEqual(personal.trigger.facts.comparisons,current.draft.facts.comparisons);
  await json(h.call('/api/project-memory?view=reviews',{op:'ignore',eventId:event.eventId,version:event.version}));
  h.restart();
  assert.deepEqual(await h.read(current.revision),current,'personal delivery state is not a shared fact');
});

test('current observations and decision changes invalidate old material, waiting rules do not enter a ready draft',async t=>{
  const row=experiment({did:false,metric:'cpa'});
  for(const d of row.sidDaily)d.spend=d.sid.endsWith('0')?0:44;
  const h=await host(t,row),[decision,note]=await h.capture(sequence);
  await h.capture('先不放量，等满五个完整日再复核');
  const current=await h.read();
  assert.equal(current.state,'ready');
  assert.equal(current.checks.length,2);
  assert.equal(current.draft.basis.length,1);
  assert.equal(current.draft.facts.comparisons[0].relative,null);
  assert.match(current.draft.body,/对照 0\.00 元 → 实验 22\.00 元/);
  row.sidDaily.find(d=>d.date===day(6)&&d.sid.endsWith('1')).spend=56;
  await h.save(row);
  await assert.rejects(h.read(current.revision),{status:409});
  const updated=await h.read();assert.equal(updated.draft.facts.comparisons[0].treatmentValue,24);
  await h.command({op:'withdraw',id:decision.id,baseVersion:decision.version});
  await assert.rejects(h.read(updated.revision),{status:409});
  assert.equal((await h.read()).draft.basis[0].decision,null);
  await h.command({op:'withdraw',id:note.id,baseVersion:note.version});
  const after=await h.read();assert.equal(after.state,'waiting');assert.equal(after.draft,null);
});

test('materials honor explicit review permission, user and company isolation, membership and version boundaries',async t=>{
  const h=await host(t);
  await h.capture();
  const first=await h.read();
  await json(h.call(endpoint),403);
  for(const id of ['one','basic']){
    const basic=await h.client(id).readReview('1');
    assert.doesNotMatch(JSON.stringify(basic),/treatmentValue|relative|draft/);
  }
  await assert.rejects(h.read(undefined,'basic'),{status:403});
  await assert.rejects(h.read(undefined,'limited'),{status:404});
  await assert.rejects(h.read(first.revision,'two'),{status:409});
  await assert.rejects(h.client('one',{company:'other'}).reviewMaterials('1'),{status:401});
  await assert.rejects(h.client().reviewMaterials('1','bad'),/范围版本/);
  for(const p of ['&revision=x','&revision=','&thread=1','&view=lead']){
    const r=await h.send('https://example.test'+endpoint+p,{headers:{Authorization:'Bearer '+h.apps[0].token}});
    assert.equal(r.status,422);
  }
  await h.set('one',false);await assert.rejects(h.read(first.revision),{status:401});
  await h.set('one',true);await assert.rejects(h.read(first.revision),{status:409});
  for(const patch of [{analysisMetric:'deep'},{experimentArms:h.row.experimentArms.map(a=>({...a,share:50}))},
    {segmentHistory:[{...h.row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)}]){
    await h.save({...h.row,...patch});
    const changed=await h.read();
    assert.equal(changed.state,'needs_human');assert.equal(changed.draft,null);
    assert.equal(changed.checks[0].status,'paused');
  }
  await h.save({...h.row,state:'暂停'});assert.equal((await h.read()).state,'inactive');
  await h.save({...h.row,archived:true});await assert.rejects(h.read(),{status:404});
  await h.save({...h.row,visibility:'private'});await assert.rejects(h.read(),{status:404});
});

test('opting in requires new consent; previous deployments and broad grants cannot imply numeric access',async t=>{
  const h=await host(t);
  const entries=structuredClone(h.apps),candidate=entries[2];
  candidate.reviewMaterials=true;
  const apply=()=>{h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(entries);};
  apply();
  await assert.rejects(h.read(undefined,'basic'),{status:401});
  await h.set('basic',true);
  assert.ok((await h.client('basic').capabilities()).actions.includes('project.review.materials'));
  assert.equal((await h.read(undefined,'basic')).state,'no_rule');
  for(const action of ['analysis.submit','project.sid.read','experiment.groups','memory.propose']){
    candidate.actions=[...required,action];apply();await json(h.call(path),503);
  }
  for(const actions of [required.slice(0,2),[...required,'project.review.materials']]){
    candidate.actions=actions;apply();await json(h.call(path),503);
  }
});

test('an extra human precondition and an existing follow-up never release a numeric draft',async t=>{
  const h=await host(t);
  await h.capture('先不放量，等研发确认且干预后满三个完整日再复核');
  const held=await h.read();assert.equal(held.state,'needs_human');
  assert.equal(held.draft,null);assert.equal(held.checks[0].status,'manual');
  const [,action]=await h.capture();
  const ready=await h.read();
  assert.equal(ready.draft.basis.length,1);assert.equal(ready.draft.basis[0].note.id,action.id);
  const at='2025-01-10T01:00:00.000Z',task={id:'sample',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'待跟进',createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:action.id,version:action.version}};
  for(const status of ['待跟进','已处理']){
    await h.write([{c:'feedback',k:task.id,v:{...task,status}}]);
    await assert.rejects(h.read(ready.revision),{status:409});
    assert.equal((await h.read()).draft,null);
  }
});

test('a late revocation during packet construction prevents the prepared response',async t=>{
  const h=await host(t);
  await h.capture();
  let raced=false;
  const prepare=h.db.prepare;
  h.db.prepare=sql=>{
    if(sql.includes("f.payload->>'$.sourceMemory.id' IN")){
      h.db.prepare=prepare;raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='one'")]);
    }
    return prepare(sql);
  };
  await assert.rejects(h.read(),{status:409});
  assert.ok(raced);await assert.rejects(h.read(),{status:401});
});

test('client refuses stale, mixed, incomplete, and substituted packets',async t=>{
  const h=await host(t);
  await h.capture();
  const valid=await h.read();
  for(const edit of [
    p=>p.company='wrong',p=>p.demandId='2',p=>p.requiresHumanDecision=false,p=>p.revision='not-a-version',
    p=>p.coverage.incomplete=true,p=>p.draft.facts.comparisons.length=0,p=>p.draft.basis[0].note.version++,
    p=>p.draft.facts.comparisons[0].effect=null,p=>p.draft.facts.allocation='clear',p=>p.draft.limitations=[],
    p=>p.draft.facts.period.start=day(3),p=>p.state='waiting'
  ]){
    const fake=structuredClone(valid);edit(fake);
    const reader=h.client('one',{},()=>Response.json(fake));
    await assert.rejects(reader.reviewMaterials('1'));
  }
});
