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

const codes=item=>item.reasons.map(r=>r.code);
test('track paired days and same-period revisions from raw DID observations without repeating edits or stale citations',async t=>{
  const h=await setup(t),client=h.client();
  const row=experiment({metric:'ctr',places:['卡片','列表'],arms:3});
  const waiting={...row,sidDaily:row.sidDaily.slice(0,-1)};
  await h.save(waiting);await h.capture(1);await h.capture(1,manual);await h.capture(1,later);
  const init=await client.reviewChanges();
  assert.equal(init.mode,'baseline');assert.equal(init.currentCount,1);
  assert.deepEqual(init.items,[]);assert.equal(init.counts.waiting,1);
  assert.doesNotMatch(JSON.stringify(init.checkpoint),/fixture|卡片|测试排序|先不放量|demandId|token|note|decision|2025-|ctr|https:|default/);
  await h.save(row);
  const first=await client.reviewChanges(init.checkpoint);
  assert.equal(first.mode,'changes');assert.equal(first.changedCount,1);
  assert.deepEqual(first.items[0].counts,{ready:1,waiting:1,manual:1,paused:0});
  assert.deepEqual(codes(first.items[0]),['became_ready','coverage_changed']);
  const {revision}=first.items[0];
  const original=await client.reviewMaterials('1',revision);
  assert.equal(original.coverage.pairedDays,3);
  assert.equal(original.draft.facts.comparisons.length,2);
  h.restart();
  const after=await client.reviewChanges(first.checkpoint);
  assert.equal(after.changedCount,0);assert.deepEqual(after.checkpoint,first.checkpoint);
  row.title='标题更新';
  await h.save(row);
  const renamed=await client.reviewChanges(first.checkpoint);
  assert.notEqual(renamed.revision,first.revision);
  assert.deepEqual(renamed.checkpoint,first.checkpoint);
  assert.deepEqual(renamed.items,[]);
  await assert.rejects(client.reviewMaterials('1',revision),{status:409});
  row.sidDaily.at(-1).clicks++;
  await h.save(row);
  const next=await client.reviewChanges(renamed.checkpoint);
  assert.deepEqual(codes(next.items[0]),['figures_changed']);
  const revised=await client.reviewMaterials('1',next.items[0].revision);
  assert.notDeepEqual(original.draft.facts.comparisons,revised.draft.facts.comparisons);
  assert.doesNotMatch(JSON.stringify(next),/comparisons|fixture|先不放量|watchKey|marks|overviewKey/);
  await h.save(waiting);
  const lost=await client.reviewChanges(next.checkpoint);
  assert.ok(codes(lost.items[0]).includes('no_longer_ready'));
  assert.equal(lost.items[0].state,'waiting');
  assert.equal(lost.items[0].pairedDays,2);
  row.experimentArms[0].share=30;row.experimentArms[1].share=40;
  await h.save(row);
  const changed=await client.reviewChanges(lost.checkpoint);
  assert.ok(codes(changed.items[0]).includes('definition_changed'));
  assert.ok(changed.items[0].counts.paused>0);
});

test('re-check all pages but emit only new and changed shared projects, silently dropping withdrawn or hidden ones',async t=>{
  const h=await setup(t,8,'west'),requests=[];
  const kit=h.client(0,(url,opts)=>{
    assert.equal(opts.method,'GET');assert.equal(opts.body,undefined);
    assert.equal(url.searchParams.get('track'),'1');requests.push(url.searchParams.get('page'));
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  for(let id=1;id<=6;id++)await h.capture(id);
  const [,old]=await h.capture(7);
  const initial=await kit.reviewChanges();
  const [,extra]=await h.capture(2,later);
  await h.save({...h.rows[0],visibility:'private'},'west');
  await h.command({op:'withdraw',id:old.id,baseVersion:old.version},h.actor,'west',7);
  await h.capture(8);
  const before=h.sql('SELECT total_changes() n');
  const result=await kit.reviewChanges(initial.checkpoint);
  assert.deepEqual(requests,['1','2','1','2']);
  assert.deepEqual(result.items.map(i=>[i.demandId,codes(i)]),[['2',['agreement_changed']],['8',['first_seen']]]);
  assert.equal(result.currentCount,6);
  assert.equal(result.counts.ready,6);
  assert.equal(result.checkpoint.entries.length,6);
  assert.doesNotMatch(JSON.stringify(result),/模拟项目 [17]|marks|tracker.*title/);
  assert.ok(!JSON.stringify(result).includes(old.id));
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  await h.command({op:'withdraw',id:extra.id,baseVersion:extra.version},h.actor,'west',2);
  const withdrawn=await kit.reviewChanges(result.checkpoint);
  assert.deepEqual(withdrawn.items.map(i=>[i.demandId,codes(i)]),[['2',['agreement_changed']]]);
  assert.ok(!JSON.stringify(withdrawn).includes(extra.id));
  const stale=h.client(0,async(url,opts)=>{
    if(url.searchParams.get('page')==='2')await h.save({...h.rows[1],state:'暂停'},'west');
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  await assert.rejects(stale.reviewChanges(withdrawn.checkpoint),{status:409});
});

test('checkpoint requires the same live application, complete marks and an explicit baseline',async t=>{
  const h=await setup(t);
  await h.capture(1);
  const client=h.client(),old=await h.read();
  assert.ok(!('tracker' in old)&&!('marks' in old.items[0]));
  for(const arg of ['&track=0','&track=1&track=1','&track=yes'])await h.raw(arg,422);
  const {checkpoint}=await client.reviewChanges();
  const invalid={cliCode:'CHECKPOINT_INVALID'};
  for(const data of [null,{},old,{...checkpoint,entries:[]},{...checkpoint,tracker:'a'.repeat(64)},
    {...checkpoint,entries:[{...checkpoint.entries[0],risk:'0'.repeat(64)}]}])
    await assert.rejects(client.reviewChanges(data),invalid);
  await assert.rejects(h.client(1).reviewChanges(checkpoint),invalid);
  await assert.rejects(h.client(2).reviewChanges(),{status:403});
  const fresh=await client.reviewBrief({track:true});
  for(const mutate of [p=>delete p.tracker,p=>delete p.items[0].marks,p=>p.items[0].marks.coverage='bad']){
    const raw=structuredClone(fresh);mutate(raw);
    await assert.rejects(h.client(0,()=>Response.json(raw)).reviewChanges(checkpoint));
  }
  for(const enabled of [false,true]){
    const {generation}=(await json(h.call(registry))).connectors.find(p=>p.id==='kit');
    await json(h.call(registry,{connector:'kit',generation,enabled}));
    await assert.rejects(client.reviewChanges(checkpoint),enabled?invalid:{status:401});
  }
  assert.equal((await client.reviewChanges()).currentCount,1);
});

test('unchanged metrics still surface assignment evidence and edits outside the preview',async t=>{
  const h=await setup(t),kit=h.client(),row=experiment({did:false});
  await h.save(row);
  const [,earliest]=await h.capture(1,later);
  await h.capture(1,'先不放量，等满七个完整日再复核');
  await h.capture(1);
  const base=await kit.reviewChanges();
  assert.equal((await h.read()).items[0].omitted,1);
  await h.command({op:'withdraw',id:earliest.id,baseVersion:earliest.version});
  const updated=await kit.reviewChanges(base.checkpoint);
  assert.deepEqual(codes(updated.items[0]),['agreement_changed']);
  assert.equal(updated.items[0].allocation,'unknown');
  for(const d of row.sidDaily){d.assigned=d.sid.endsWith('0')?2000:100;d.assignmentUnit='user';}
  await h.save(row);
  const flagged=await kit.reviewChanges(updated.checkpoint);
  assert.deepEqual(codes(flagged.items[0]),['allocation_changed']);
  assert.equal(flagged.items[0].allocation,'suspect');
  assert.match(flagged.items[0].risk,/不能据此放量/);
  assert.equal(flagged.requiresHumanDecision,true);
  assert.ok(flagged.items[0].counts.waiting);
  assert.ok(flagged.items[0].counts.ready);
});

test('daily review ranks shared projects once, limits details, keeps mixed conditions and uses the existing checkpoint',async t=>{
  const h=await setup(t,8,'east');
  for(const {id} of h.rows)await h.capture(id);
  const last=h.rows.at(-1);
  for(const d of last.sidDaily){d.assigned=d.sid.endsWith('0')?3000:10;d.assignmentUnit='user';}
  await h.save(last,'east');
  await h.capture(8,manual);await h.capture(8,later);
  await h.save({...h.rows[1],sidDaily:h.rows[1].sidDaily.slice(0,-1)},'east');
  await h.save({...h.rows[2],analysisMetric:'ctr'},'east');
  const seen=[];
  const client=h.client(0,(url,opts)=>{
    assert.equal(opts.method,'GET');seen.push(url);
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  const before=h.sql('SELECT total_changes() n');
  const baseline=await client.reviewDaily();
  assert.equal(baseline.mode,'baseline');
  assert.equal(baseline.view,'review-daily');
  assert.equal(baseline.currentCount,8);assert.equal(baseline.changedCount,0);
  assert.equal(baseline.previewCount,3);
  assert.equal(baseline.currentRisks,1);
  assert.equal(baseline.quiet,false);
  assert.equal(baseline.requiresHumanDecision,true);
  assert.deepEqual(baseline.items.map(i=>i.demandId),['8','3','1','4','5','6','7','2']);
  assert.deepEqual(baseline.items.slice(0,3).map(i=>i.priority),['risk','recheck','ready']);
  const [risk,paused]=baseline.items;
  assert.deepEqual(risk.counts,{ready:1,waiting:1,manual:1,paused:0});
  assert.match(baseline.text,/疑似分流异常/);assert.match(baseline.text,/研发确认/);
  assert.match(baseline.text,/3\/5/);assert.match(baseline.text,/其余 5 个项目/);
  assert.match(baseline.text,/相对净变化 0\.00%/);
  assert.equal(paused.evidence,null);
  assert.equal(seen.length,5); // two pages, two ready projects, one final revision check
  for(const i of [risk,baseline.items[2]]){
    const url=seen.find(u=>u.pathname.endsWith('/'+i.demandId+'/review'));
    assert.equal(url.searchParams.get('revision'),i.revision);
    assert.equal(i.evidence.comparisons.length,1);
  }
  assert.equal(seen.at(-1).searchParams.get('revision'),baseline.revision);
  assert.doesNotMatch(JSON.stringify(baseline),/fixture-sid|先不放量|"assigned"|"eventId"|"watchKey"|"receipt"|"marks"/);
  assert.doesNotMatch(baseline.text,/3000|放量通过/);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  const ordinary=await client.reviewChanges();
  assert.deepEqual(baseline.checkpoint,ordinary.checkpoint);
  seen.length=0;
  const same=await client.reviewDaily(ordinary.checkpoint);
  assert.equal(same.quiet,true);assert.deepEqual(same.items,[]);
  assert.equal(same.currentRisks,1);assert.match(same.text,/未发现变化/);
  assert.doesNotMatch(same.text,/模拟项目|AD-/);
  assert.ok(seen.every(u=>u.searchParams.get('view')==='review-brief'));
  assert.deepEqual((await client.reviewChanges(same.checkpoint)).items,[]);
  await h.save(h.rows[1],'east');
  const arriving=await client.reviewDaily(same.checkpoint);
  assert.equal(arriving.quiet,false);assert.equal(arriving.changedCount,1);
  assert.deepEqual(arriving.items.map(i=>i.demandId),['2']);
  assert.equal(arriving.items[0].evidence.comparisons.length,1);
  assert.match(arriving.text,/已有约定满足条件/);
  await assert.rejects(h.client(1).reviewDaily(arriving.checkpoint),{cliCode:'CHECKPOINT_INVALID'});
  await assert.rejects(h.client(2).reviewDaily(),{status:403});
});

test('daily review discards a draft if a previously read project goes private while another is read',async t=>{
  const h=await setup(t,2);
  await h.capture(1);await h.capture(2);
  let changed=false;
  const racing=h.client(0,async(url,opts)=>{
    if(url.pathname.endsWith('/2/review')){
      changed=true;await h.save({...h.rows[0],visibility:'private'});
    }
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  await assert.rejects(racing.reviewDaily(),{status:409});assert.ok(changed);
  const fresh=await h.client().reviewDaily();
  assert.deepEqual(fresh.items.map(i=>i.demandId),['2']);
  assert.doesNotMatch(fresh.text,/模拟项目 1/);
});

test('daily review distinguishes missing evidence, zero denominators and large multi-arm comparisons',async t=>{
  const h=await setup(t,2),client=h.client();
  const empty=await client.reviewDaily();
  assert.equal(empty.currentCount,0);assert.equal(empty.quiet,true);
  const row=experiment({did:false,metric:'deep'});
  for(const d of row.sidDaily)if(d.sid.endsWith('0'))d.deep=0;
  await h.save(row);await h.capture(1);
  await h.save({...experiment({arms:4}),id:2});await h.capture(2);
  const next=await client.reviewDaily(empty.checkpoint);
  const [a,b]=next.items;
  assert.equal(a.evidence.comparisons[0].controlValue,0);
  assert.equal(a.evidence.comparisons[0].relative,null);
  assert.match(next.text,/无有效比较基数/);
  assert.equal(b.evidence.comparisons.length,3);
  assert.match(next.text,/共 3 对比较/);assert.doesNotMatch(next.text,/相对净变化|NaN|Infinity/);
  assert.match(next.text,/不能判断有效 CPA/);
  const broken=h.client(0,async(url,opts)=>{
    const response=await agentApi(new Request(url,opts),h.db,h.env);
    if(!url.pathname.endsWith('/1/review'))return response;
    const packet=await response.json();packet.coverage.segment++;
    return Response.json(packet);
  });
  await assert.rejects(broken.reviewDaily(empty.checkpoint));
});
