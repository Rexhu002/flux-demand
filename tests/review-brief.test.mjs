import test from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {json,experiment,reviewHost,day} from './review-fixture.mjs';

const endpoint='/api/agent/v1/projects?view=review-brief',registry='/api/agent/v1/connectors';
const required=['project.context.read','project.memory.read','project.review.read'];
const agreement='先不放量，等够三天再看';
const manual='先不放量，等研发确认且干预后满三个完整日再复核';
const later='先不放量，等满五个完整日再复核';
async function setup(t,n=1,company='default'){
  const demandIds=Array.from({length:n},(_,i)=>String(i+1));
  const apps=['kit','other','ordinary'].map(id=>({id,company,token:crypto.randomUUID(),demandIds,actions:required,
    label:'演练',reviewMaterials:id!=='ordinary'}));
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  if(company!=='default')
    h.db.batch([h.db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(company,'模拟空间','-')]);
  for(const app of apps)await json(h.call(registry,{connector:app.id,generation:'',enabled:true},h.actor,company));
  const send=(url,opts)=>agentApi(new Request(url,opts),h.db,h.env);
  const client=(i=0,handler=send)=>projectClient({url:'https://local.test',...apps[i]},handler);
  const rows=Array.from({length:n},(_,i)=>({...experiment(),id:i+1,title:'模拟项目 '+(i+1)}));
  await h.write(rows.map(v=>({c:'demands',k:String(v.id),v})),company);
  const record=h.capture,capture=(id,text=agreement)=>record(text,h.actor,company,id);
  const raw=(extra,status)=>json(send('https://local.test'+endpoint+'&company='+company+extra,
    {headers:{authorization:'Bearer '+apps[0].token}}),status);
  return Object.assign(h,{rows,capture,client,read:client().reviewBrief,raw});
}

test('one read identifies all shared watch states without quoting notes, personal events, SIDs or draft figures',async t=>{
  const h=await setup(t,5);
  await h.capture(1);
  await h.capture(1,later);
  await h.capture(1,manual);
  await h.capture(1,'先不放量，等满七个完整日再复核');
  await h.save({...h.rows[1],sidDaily:h.rows[1].sidDaily.filter(d=>d.date!==day(7))});
  await h.capture(2);
  await h.capture(3);
  await h.save({...h.rows[2],analysisMetric:'deep'});
  await h.command({op:'add',kind:'action',text:'核对一段不应外发的原始手记'},h.actor,'default',4);
  const before=h.sql('SELECT total_changes() n');
  const page=await h.read();
  assert.equal(page.activeProjects,5);
  assert.equal(page.candidates,4);
  assert.equal(page.checked,4);assert.equal(page.next,null);
  assert.deepEqual(page.counts,{ready:1,waiting:2,needsHuman:2,unavailable:0,noRule:1});
  assert.deepEqual(page.items.map(v=>v.state),['ready','waiting','needs_human']);
  const [first,second,third]=page.items;
  assert.deepEqual(first.counts,{ready:1,waiting:2,manual:1,paused:0});
  assert.equal(first.examples.length,3);assert.equal(first.omitted,1);
  assert.equal(first.leadState,'missing_grant');
  assert.equal(second.pairedDays,2);assert.match(second.examples[0].message,/2\/3/);
  assert.equal(third.counts.paused,1);
  const packet=await h.client().reviewMaterials(first.demandId,first.revision);
  assert.equal(packet.coverage.pairedDays,first.pairedDays);
  assert.equal(packet.draft.basis[0].note.id,first.examples.find(c=>c.status==='ready').note.id);
  assert.doesNotMatch(JSON.stringify(page),/原始手记|先不放量|fixture-sid|watchKey|eventId|fingerprint|disposition|comparisons|controlValue|treatmentValue|body|trigger/);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  assert.equal(h.sql('SELECT count(*) n FROM project_review_events')[0].n,0);
});

test('5+2 paging is deterministic across restart, tied to one company, application and current observations',async t=>{
  const h=await setup(t,7,'west');
  for(const row of h.rows)await h.capture(row.id);
  const a=await h.read();
  assert.equal(a.checked,5);assert.equal(a.next,2);
  assert.equal(a.counts.ready,5);
  h.restart();
  const b=await h.read({page:a.next,revision:a.revision});
  assert.deepEqual([...a.items,...b.items].map(r=>r.demandId),['1','2','3','4','5','6','7']);
  assert.equal(b.checked,2);assert.equal(b.next,null);
  await assert.rejects(h.client(1).reviewBrief({page:2,revision:a.revision}),{status:409});
  await assert.rejects(h.read({page:2}),/范围版本/);
  await assert.rejects(h.read({page:3,revision:a.revision}),{status:409});
  const updated=structuredClone(h.rows[0]);
  updated.sidDaily[0].clicks++;
  await h.save(updated,'west');
  await assert.rejects(h.read({page:2,revision:a.revision}),{status:409});
  await assert.rejects(h.client().reviewMaterials('1',a.items[0].revision),{status:409});
  const fresh=await h.read();
  assert.notEqual(fresh.revision,a.revision);
  await h.save({...updated,visibility:'private'},'west');
  await assert.rejects(h.read({page:2,revision:fresh.revision}),{status:409});
  assert.equal((await h.read()).activeProjects,6);
});

test('existing permissions, private, archived, inactive, out-of-scope and withdrawn records never expand the directory',async t=>{
  const h=await setup(t,4);
  await h.save({...experiment(),id:5});await h.capture(5);
  for(const {id} of h.rows)await h.capture(id);
  await h.save({...h.rows[0],visibility:'private'});
  await h.save({...h.rows[1],archived:true});
  await h.save({...h.rows[2],state:'暂停'});
  const {items}=await json(h.call('/api/project-memory?id=4'));
  const note=items.find(n=>n.kind==='action');
  await h.command({op:'withdraw',id:note.id,baseVersion:note.version},h.actor,'default',4);
  const page=await h.read();
  assert.equal(page.activeProjects,1);assert.equal(page.candidates,0);
  assert.deepEqual(page.items,[]);assert.equal(page.next,null);
  await json(h.call(endpoint),403);
  await assert.rejects(h.client(2).reviewBrief(),{status:403});
  for(const extra of ['&page=2','&page=0','&state=实验中','&revision=','&view=materials','&company=other','&id=1'])
    await h.raw(extra,422);
});

test('an earlier project revoked during the page assembly discards the entire page',async t=>{
  const h=await setup(t,3);
  for(const {id} of h.rows)await h.capture(id);
  const prepare=h.db.prepare;
  let changed=false;
  h.db.prepare=sql=>{
    if(sql.includes('live AS MATERIALIZED')&&sql.includes("f.payload->>'$.sourceMemory.id' IN")){
      h.db.prepare=prepare;changed=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='kit'")]);
    }
    return prepare(sql);
  };
  await assert.rejects(h.read(),{status:409});
  assert.ok(changed);await assert.rejects(h.read(),{status:401});
});

test('an invalid summary, crossed states, duplicate project or missing page cannot become an all-clear',async t=>{
  const h=await setup(t,2);
  await h.capture(1);await h.capture(2);
  const page=await h.read();
  for(const modify of [p=>p.items[0].revision='invalid',p=>p.items[0].state='waiting',p=>p.next=2,
    p=>p.items[1]=p.items[0],p=>p.items[0].examples=[],p=>p.counts.ready=1,p=>p.items.pop(),
    p=>p.requiresHumanDecision=false,p=>p.company='other']){
    const fake=structuredClone(page);modify(fake);
    await assert.rejects(h.client(0,()=>Response.json(fake)).reviewBrief());
  }
});

test('one CLI-sized batch uses only directory GETs, reuses the exact item revision and rejects a mid-batch change',async t=>{
  const h=await setup(t,7);
  for(const {id} of h.rows)await h.capture(id);
  const paths=[];
  const kit=h.client(0,(url,opts)=>{
    assert.equal(opts.method,'GET');
    paths.push(new URL(url));
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  const result=await kit.reviewBriefAll();
  assert.equal(result.checked,7);
  assert.equal(result.counts.ready,7);
  assert.equal(result.pages,2);
  assert.deepEqual(paths.map(p=>[p.pathname,p.searchParams.get('view'),p.searchParams.get('page')]),[
    ['/api/agent/v1/projects','review-brief','1'],['/api/agent/v1/projects','review-brief','2']]);
  assert.equal(paths[1].searchParams.get('revision'),result.revision);
  const selected=result.items[5];
  assert.equal((await kit.reviewMaterials(selected.demandId,selected.revision)).state,'ready');
  const edited=h.client(0,async(url,opts)=>{
    if(new URL(url).searchParams.get('page')==='2')await h.save({...h.rows[0],title:'读取期间修改'});
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  await assert.rejects(edited.reviewBriefAll(),{status:409});
  const first=await h.read();
  const large=h.client(0,()=>Response.json({...first,candidates:51,activeProjects:51}));
  await assert.rejects(large.reviewBriefAll(),{cliCode:'USE_PAGES'});
  const expired=h.client(0,(url,opts)=>agentApi(new Request(url,opts),h.db,h.env).then(async r=>{
    const data=await r.json();
    data.items[0].validUntil='2000-01-01T00:00:00Z';
    return Response.json(data);
  }));
  await assert.rejects(expired.reviewBriefAll(),{status:409});
});

test('a shared follow-up retires only that agreement, even across a directory page boundary',async t=>{
  const h=await setup(t,6);
  const [,watch]=await h.capture(1);
  for(const {id} of h.rows.slice(1))await h.capture(id);
  const old=await h.read();
  const at='2025-01-10T01:00:00.000Z',task={id:'sample',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'已处理',createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:watch.id,version:watch.version}};
  await h.write([{c:'feedback',k:task.id,v:task}]);
  await assert.rejects(h.read({page:2,revision:old.revision}),{status:409});
  const next=await h.read();
  assert.equal(next.candidates,5);
  assert.equal(next.next,null);
  assert.deepEqual(next.items.map(r=>r.demandId),['2','3','4','5','6']);
  await h.capture(1,later);
  const changed=await h.read();assert.equal(changed.items[0].counts.waiting,1);assert.equal(changed.items[0].counts.ready,0);
});
