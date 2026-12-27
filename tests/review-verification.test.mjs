import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day,concurrentReviewPasses} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const feed='/api/project-memory?view=reviews',connectors='/api/agent/v1/connectors';
const onHold=text=>globalThis.ProjectSense.split('先不放量，'+text);
const lead='等有效线索去重通过且干预后满三个完整日再提醒我复核';
const profile={type:'lead_dedup',connector:'trial',skill:'quality',version:'1',question:'quality',
  provider:'test',aggregation:'group_sum',check:'duplicates_left',unit:'条',maxAgeMinutes:60,notBefore:'2025-01-01T00:00:00.000Z'};
const policy=changes=>JSON.stringify({default:{...profile,...changes}});
async function fixture(t,{did=true,disabled=false,last=7}={}){
  const app={id:'trial',token:crypto.randomUUID(),company:'default',label:'模拟核对来源',demandIds:['1'],
    actions:['project.context.read','analysis.submit','project.review.read','project.memory.read']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app]),
    ...(!disabled?{FLOWDESK_REVIEW_CHECKS:policy()}:{} )}});
  h.data=()=>experiment({arms:3,places:['卡片','列表'],did});
  await h.save({...h.data(),sidDaily:h.data().sidDaily.filter(d=>d.date<=day(last))});
  h.toggle=async enabled=>{
    const {generation}=(await json(h.call(connectors))).connectors[0];
    await json(h.call(connectors,{connector:app.id,generation,enabled}));
  };
  await h.toggle(true);
  h.client=projectClient({...app,url:'https://flowdesk.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  let clock=Date.now()-20000;
  h.submit=async(edit=b=>b)=>{
    const context=await h.client.context('1'),e=context.experiment;
    const b={schemaVersion:1,analysisId:crypto.randomUUID(),demandId:'1',segment:e.segment,configVersion:e.configVersion,
      generatedAt:new Date(++clock).toISOString(),skill:{id:'quality',version:'1'},question:{id:'quality',label:'线索'},
      scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
      provenance:{provider:'test',jobRef:'not-public',coverage:'complete',dataThrough:day(7)},
      facts:[{key:'valid',label:'有效线索数量',unit:'条',values:{'arm-1':0,'arm-2':31,'arm-3':34}}],
      qualityChecks:[{key:'duplicates_left',label:'去重残余',value:0,unit:'条',status:'ok'}],
      limitations:[],inferences:[],recommendations:[]};
    edit(b);return h.client.analysis(context,b);
  };
  h.attach=async(text=did?lead:'等满三个完整日且有效线索去重通过再提醒我复核')=>{
    const {availableCheck}=await h.review();assert.equal(availableCheck?.type,'lead_dedup');
    return (await h.command({op:'capture',parts:onHold(text),reviewPlan:availableCheck.binding})).items[1];
  };
  h.feed=async()=>(await json(h.call(feed))).items;
  h.tick=async(created=0,when=Date.now())=>{
    const stats=await tickProjectReviews(h.db,h.env,when);
    assert.equal(stats.errors,0);assert.equal(stats.created,created);
  };
  return h;
}

test('opt-in check is tied to a reviewed current definition, never inferred from a matching label or an old watch',async t=>{
  const h=await fixture(t,{disabled:true});
  await h.submit();await h.capture('先不放量，'+lead);
  for(const config of [undefined,'{',policy({provider:null}),policy({maxAgeMinutes:0}),policy({unexpected:'x'}),policy({connector:'unknown'})]){
    h.env.FLOWDESK_REVIEW_CHECKS=config;
    assert.equal((await h.review()).availableCheck,undefined);
    await h.tick();
  }
  h.env.FLOWDESK_REVIEW_CHECKS=policy();
  const first=await h.review();
  assert.equal(first.checks[0].status,'manual');
  await h.tick();
  const binding=first.availableCheck.binding;
  h.env.FLOWDESK_REVIEW_CHECKS=JSON.parse(policy());
  assert.equal((await h.review()).availableCheck.binding,binding);
  const draft={op:'capture',parts:onHold(lead),reviewPlan:binding,demandVersion:first.demandVersion,eventId:'submit'};
  await json(h.call('/api/project-memory?id=1',{...draft,reviewPlan:'f'.repeat(64)}),409);
  await json(h.call('/api/project-memory?id=1',{...draft,parts:onHold('等研发确认且干预后满三个完整日再复核')}),400);
  await json(h.call('/api/project-memory?id=1',{...draft,parts:onHold('等研发确认且有效线索去重通过且干预后满三个完整日再复核')}),400);
  await h.attach();
  h.env.FLOWDESK_REVIEW_CHECKS=policy({maxAgeMinutes:120});
  await h.tick();assert.equal((await h.review()).checks[0].status,'paused');
  h.env.FLOWDESK_REVIEW_CHECKS=policy();
  await h.tick(1);
  const [event]=await h.feed();
  assert.equal(event.recheckRequired,undefined);
  assert.equal(event.evidence.verification.state,'passed');
  assert.doesNotMatch(JSON.stringify(event),/not-public|duplicates_left|fixture-sid|有效线索数量/);
  // A service lacking the independent analysis read grant gets no receipt or verification.
  const restricted=await h.client.readReview('1');
  assert.equal(restricted.availableCheck,undefined);
  assert.doesNotMatch(JSON.stringify(restricted),/模拟核对来源|verification|passed|not-public/);
  const draftPath=feed+'&id=1&draft='+event.eventId;
  assert.equal((await json(h.call(draftPath))).state,'current');
  await h.toggle(false);
  await json(h.call(draftPath),404);
  assert.deepEqual(await h.feed(),[]);
  assert.equal((await json(h.call(feed+'&summary=1'))).pending,0);
  await h.toggle(true);await h.submit();await h.tick();
  assert.deepEqual(await h.feed(),[]);
});

test('only a current, fully covered and explicit pass may satisfy the additional check',async t=>{
  const h=await fixture(t);
  await h.attach();await h.tick();
  const verification=async()=>(await h.review()).checks[0].verification;
  assert.equal((await verification()).state,'missing');
  for(const [state,change] of [
    ['expired',b=>b.generatedAt=new Date(Date.now()-7200000).toISOString()],
    ['different_scope',b=>b.scope.startDate=day(6)],
    ['different_scope',b=>b.scope.placements.pop()],
    ['different_scope',b=>{b.scope.armIds.pop();delete b.facts[0].values['arm-3'];}],
    ['different_scope',b=>b.scope.excludedDates=[day(6)]],
    ['different_scope',b=>b.scope.aggregation='group_mean'],
    ['different_scope',b=>b.provenance.provider='other'],
    ['different_scope',b=>b.skill.version='2'],
    ['incomplete',b=>{b.provenance.coverage='partial';b.scope.coveredDates=[day(5),day(7)];b.limitations=['缺一天'];}],
    ['missing',b=>b.qualityChecks=[]],
    ['different_scope',b=>b.qualityChecks[0].unit='人'],
    ['unknown',b=>b.qualityChecks[0].status='unknown'],
    ['failed',b=>b.qualityChecks[0].status='review'],
    ['failed',b=>b.qualityChecks[0].value=1]
  ]){
    await h.submit(change);await h.tick();
    assert.equal((await verification()).state,state,change.toString());
  }
  await h.submit();
  await h.tick(0,Date.now()+7200000);
  const verified=await verification();
  assert.equal(verified.state,'passed');
  assert.equal(verified.startDate,day(5));assert.equal(verified.endDate,day(7));
  assert.equal((await h.review()).checks[0].status,'ready');
  await concurrentReviewPasses(t,h);
  h.restart();await h.tick();
  assert.equal((await h.feed()).length,1);
  // An adverse later receipt blocks a new read and changes the old receipt's presentation.
  await h.submit(b=>b.qualityChecks[0].status='review');await h.tick();
  assert.equal((await verification()).state,'failed');
  assert.equal((await h.feed())[0].recheckRequired,true);
});

test('verified quality never supplies missing paired days; withdrawal and an arriving correction win at the insert fence',async t=>{
  const h=await fixture(t,{did:false,last:6});
  await h.attach();await h.submit();await h.tick();
  let check=(await h.review()).checks[0];
  assert.equal(check.status,'waiting');assert.match(check.message,/2\/3/);
  await h.save(h.data());
  const batch=h.db.batch;
  let intercepted=false;
  h.db.batch=async list=>{
    if(list.some(s=>s.sql.includes('INSERT INTO project_review_events'))){
      h.db.batch=batch;intercepted=true;
      await h.submit(b=>b.qualityChecks[0].status='review');
    }
    return batch(list);
  };
  await h.tick();assert.ok(intercepted);
  assert.equal(h.sql('SELECT * FROM project_review_signals').length,1,'the raced correction keeps its own priority');
  assert.deepEqual(await h.feed(),[]);
  await h.submit();
  h.db.batch=async list=>{
    if(list.some(s=>s.sql.includes('INSERT INTO project_review_events'))){
      h.db.batch=batch;await h.toggle(false);
    }
    return batch(list);
  };
  await h.tick();check=(await h.review()).checks[0];assert.equal(check.status,'paused');
  await h.toggle(true);await h.submit();await h.tick();
  assert.deepEqual(await h.feed(),[]);
});

test('a person may keep the action and decline the time reminder without weakening a confirmed rule',async t=>{
  const h=await fixture(t);
  const parts=onHold('等满三个完整日再复核');
  const {items:[,action]}=await h.command({op:'capture',parts,reviewPlan:'note'});
  assert.equal(action.text,parts[1].text);
  assert.equal(action.watchSilent,true);
  assert.deepEqual((await h.review()).checks,[]);
  await h.tick();
  const {item}=await h.command({op:'correct',kind:'action',id:action.id,baseVersion:1,text:parts[1].text+'。'});
  assert.equal(item.watchSilent,true);
  await h.tick();
  assert.deepEqual(await h.feed(),[]);
  await h.command({op:'capture',parts});await h.tick(1);
});


test('a connector revoked in flight cannot bind a fresh check or disclose a prior verdict',async t=>{
  const h=await fixture(t),plan=(await h.review()).availableCheck.binding;
  const {demandVersion}=await h.review();
  const batch=h.db.batch;
  h.db.batch=async list=>{
    if(list.some(s=>s.sql.includes('INSERT INTO project_memory'))){
      h.db.batch=batch;await h.toggle(false);
    }
    return batch(list);
  };
  await json(h.call('/api/project-memory?id=1',{eventId:'revoked-before-write',op:'capture',
    demandVersion,parts:onHold(lead),reviewPlan:plan}),409);
  assert.deepEqual((await h.review()).checks,[]);
  await h.toggle(true);await h.attach();await h.submit();
  const prepare=h.db.prepare;
  let interrupted=false;
  h.db.prepare=sql=>{
    const s=prepare(sql);
    if(!sql.includes('SELECT p.seq,p.payload,p.receipt,p.generated_at'))return s;
    return {bind:(...a)=>({all:async()=>{
      const read=s.bind(...a).all();
      h.db.prepare=prepare;interrupted=true;await h.toggle(false);
      return read;
    }})};
  };
  const blocked=await h.call('/api/agent/v1/projects/1/review');
  assert.equal(interrupted,true);assert.equal(blocked.status,404);
  assert.doesNotMatch(await blocked.text(),/passed|模拟核对来源|receipt/);
});

test('neither another segment nor another project can lend a valid approval to this watch',async t=>{
  const h=await fixture(t,{did:false}),row=h.data();
  await h.attach();
  await h.submit();
  // Close the old segment before the periodic worker runs. The same date
  // range and arm labels in the next segment do not confer approval.
  const switched={...row,segmentHistory:[{...row,number:1,start:day(1),closed:day(4)}]};
  await h.save(switched);
  await h.attach();await h.tick();
  let [current,old]=(await h.review()).checks;
  assert.equal(current.status,'waiting');
  assert.equal(current.verification.state,'missing');
  assert.equal(old.status,'paused');
  await h.save({...switched,id:2});
  const second=await json(h.call('/api/agent/v1/projects/2/review'));
  assert.equal(second.availableCheck,undefined);
  const first=(await h.review()).availableCheck;
  await json(h.call('/api/project-memory?id=2',{eventId:'cross-project',op:'capture',
    demandVersion:second.demandVersion,parts:onHold(lead),reviewPlan:first.binding}),409);
  await h.submit();
  await h.save({...switched,title:'仅修改标题'});
  await h.tick(1);
  const [item]=await h.feed();
  assert.equal(item.evidence.coverage.segment,2);
  assert.equal(item.note.id,current.note.id);
  await h.save({...switched,experimentArms:[...switched.experimentArms].reverse()});
  await h.tick();
  assert.notEqual((await h.review()).checks[0].status,'paused');
  await h.submit();await h.tick();
  assert.equal(h.sql('SELECT count(*) n FROM project_review_events')[0].n,1);
  await h.save({...switched,experimentArms:row.experimentArms.map((a,i)=>({...a,share:i?25:50}))});
  await h.submit();await h.tick();
  assert.equal((await h.review()).checks[0].status,'paused');
  assert.deepEqual(await h.feed(),[]);
});

function daily(problem){
  return b=>{
    b.facts[0]={key:'valid_leads',label:'有效线索数量',unit:'条',values:{'arm-1':3,'arm-2':3,'arm-3':3}};
    b.leadDays=[5,6,7].map(i=>({date:day(i),unlinked:0,duplicates:0,conflicts:0,...(i===6?problem:{}),
      groups:Object.fromEntries(b.scope.armIds.map(id=>[id,{spend:10,deep:3,valid:1}]))}));
    if(Object.values(problem).includes(null))b.limitations=['关联质量待核对'];
  };
}

test('an aggregate dedup pass cannot override a daily join issue, including a later correction',async t=>{
  const h=await fixture(t);
  await h.attach();
  const verify=async()=>{
    const [check]=(await h.review()).checks;
    assert.equal(check.status,'waiting');
    assert.equal(check.verification.state,'incomplete');
    await h.tick();
  };
  for(const issue of [{duplicates:1},{unlinked:2},{conflicts:3},{duplicates:null}]){
    await h.submit(daily(issue));
    await verify();
    assert.deepEqual(await h.feed(),[]);
  }
  await h.submit(daily({}));
  await h.tick(1);
  const [event]=await h.feed();
  assert.equal(event.evidence.verification.state,'passed');
  assert.equal(event.recheckRequired,undefined);
  await h.submit(daily({conflicts:1}));
  await verify();
  assert.equal((await h.feed())[0].recheckRequired,true);
});

test('daily issue cannot be masked by a later DID receipt for the same question',async t=>{
  const h=await fixture(t);
  await h.attach();
  await h.submit(daily({duplicates:1}));
  await h.submit(b=>{
    b.scope.did={startDate:day(1),baselineEnd:day(3),intervention:day(4),coveredDates:[day(1),day(2),day(3)],excludedDates:[]};
    b.facts[0].basis='daily_mean';b.facts[0].before={...b.facts[0].values};
  });
  assert.equal((await h.review()).checks[0].verification.state,'incomplete');
  await h.tick();
  assert.deepEqual(await h.feed(),[]);
});
