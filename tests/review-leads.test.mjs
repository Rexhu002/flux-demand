import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day,sentence} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/project-memory?view=reviews';
const check={type:'lead_dedup',connector:'source',skill:'leads',version:'1',question:'quality',
  provider:'fixture',aggregation:'group_sum',check:'duplicates',unit:'条',maxAgeMinutes:60,notBefore:'2025-01-01T00:00:00.000Z'};
const approved={default:check};
const group=index=>index===0?{spend:520,deep:10,valid:8}:index===1?{spend:572,deep:20,valid:8}:{spend:450,deep:12,valid:9};
const daily=(date,n,places)=>({date,unlinked:0,duplicates:0,conflicts:0,
  groups:Object.fromEntries(Array.from({length:n},(_,i)=>['arm-'+(i+1),
    Object.fromEntries(Object.entries(group(i)).map(([k,v])=>[k,v*places]))]))});

async function fixture(t,{did=false,arms=2,places=['卡片'],external,configure=true}={}){
  const app=(id,actions)=>({company:'default',id,label:'样例'+id,token:crypto.randomUUID(),demandIds:['1'],actions:['project.context.read',...actions]});
  const sources=[app('source',['analysis.submit']),app('reader',['project.review.read','project.analysis.read']),
    app('basic',['project.review.read']),
    {...app('preparer',['project.review.read','project.memory.read','project.analysis.read']),reviewMaterials:true}];
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify(sources),
    ...(configure?{FLOWDESK_REVIEW_CHECKS:JSON.stringify(approved)}:{}),
    ...(external?{FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[{id:'mock',label:'示例',url:'http://localhost:8081/v1/experiment-data/query'}]})}:{})}});
  const row=experiment({did,places,arms,metric:'cpa'});
  for(const d of row.sidDaily){
    const {spend,deep}=group(Number(d.sid.at(-1)));d.spend=spend;d.deep=deep;
  }
  // The workspace and the canonical arm list can have different orders.
  row.experimentArms.reverse();
  if(external)row.sidDaily=[];
  await h.save(row);
  const settings='/api/agent/v1/connectors';
  const toggle=async(id,enabled)=>{
    const {generation}=(await json(h.call(settings))).connectors.find(a=>a.id===id);
    await json(h.call(settings,{connector:id,enabled,generation}));
  };
  for(const s of sources)await toggle(s.id,true);
  const [writer,reader,basic,preparer]=sources.map(s=>projectClient({...s,url:'https://example.test',reviewReader:'test-reader'},(u,o)=>agentApi(new Request(u,o),h.db,h.env)));
  let clock=Date.now()-10000;
  const submit=async(edit=()=>{})=>{
    const context=await writer.context('1'),e=context.experiment;
    const leadDays=[5,6,7].map(i=>daily(day(i),arms,places.length));
    const body={schemaVersion:1,analysisId:crypto.randomUUID(),generatedAt:new Date(++clock).toISOString(),demandId:'1',segment:e.segment,
      configVersion:e.configVersion,skill:{id:'leads',version:'1'},question:{id:'quality',label:'线索'},
      scope:{...e.ordinary,placements:[...e.placements].reverse(),armIds:e.arms.map(a=>a.id),aggregation:check.aggregation},
      provenance:{provider:'fixture',jobRef:'not-exported',coverage:'complete',dataThrough:day(7)},
      facts:[{key:'other',unit:'个',label:'另项',values:Object.fromEntries(e.arms.map(a=>[a.id,3]))}],
      qualityChecks:[{key:'duplicates',label:'去重',status:'ok',value:0,unit:'条'}],leadDays,
      limitations:[],inferences:['不可公开的推断'],recommendations:[]};
    edit(body);return writer.analysis(context,body);
  };
  const externalQueries=[];
  if(external){
    await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
    await tickExperimentSources(h.db,h.env,async(url,options)=>{
      const q=JSON.parse(options.body);externalQueries.push(q);
      const groups=Object.fromEntries(q.arms.map((a,i)=>{
        const {spend,deep}=group(i);
        return [a.id,{spend,deep,impressions:1000,clicks:200}];
      }));
      const block={status:'ready',groups};
      const days=[5,6,7].map(i=>({date:day(i),status:'ready',placements:Object.fromEntries(places.map(p=>[p,block]))}));
      return Response.json({schemaVersion:1,requestId:q.requestId,configVersion:q.configVersion,aggregation:external,days,dataThrough:day(7)});
    });
  }
  const fire=async()=>{
    await h.capture(did?sentence:'先不放量，等够三天再看');
    assert.deepEqual(await tickProjectReviews(h.db,h.env),{examined:1,created:1,errors:0});
    const [event]=(await json(h.call(path))).items;
    return path+'&id=1&draft='+event.eventId;
  };
  return Object.assign(h,{row,writer,reader,basic,preparer,submit,toggle,fire,externalQueries,
    lead:async()=>(await reader.reviewLeads('1')).leadEvidence});
}

test('an approved current source reconciles daily values and adds the reversal to the exact draft only',async t=>{
  const h=await fixture(t),r=await h.submit();
  const draft=await h.fire();
  const [signed]=h.sql('SELECT evidence FROM project_review_events');
  assert.doesNotMatch(signed.evidence,/leadDays|validCpa|not-exported|fixture-sid|ratePoints/);
  h.restart();
  const doc=await json(h.call(draft)),live=await h.reader.reviewLeads('1');
  assert.equal(doc.state,'current');
  assert.equal(doc.leadEvidence.state,'matched',JSON.stringify(doc.leadEvidence));
  assert.deepEqual(live.leadEvidence,doc.leadEvidence);
  assert.equal(live.checks,undefined);
  const m=doc.leadEvidence;
  assert.equal(m.receipt,r.id);
  assert.equal(m.attention,true);assert.equal(m.pairs[0].costConflict,true);
  assert.match(doc.trigger.body,/普通 CPA -45\.00% · 有效 CPA \+10\.00% · 线索有效率变化 -40\.00 个百分点/);
  assert.equal(ProjectDocs.retained(doc.trigger.basis,doc.trigger.body),doc.trigger.basis);
  assert.equal(ProjectDocs.retained(doc.trigger.basis,doc.trigger.body.replace('+10.00%','+00.00%')),undefined);
  assert.doesNotMatch(JSON.stringify(doc),/fixture-sid|duplicates|不可公开|leadDays|not-exported|binding|threshold/);
  assert.doesNotMatch(JSON.stringify(await h.reader.readReview('1')),/leadEvidence|有效 CPA|ratePoints/);
  assert.doesNotMatch(JSON.stringify(await json(h.call(path))),/leadBasis|ratePoints|leadEvidence/);
  const inspected=await h.reader.inspect('1');
  assert.deepEqual(inspected.leadEvidence.pairs,live.leadEvidence.pairs);
  assert.equal(inspected.leadEvidence.omitted,0);
  assert.equal(inspected.attention.review,1);
  const basic=await h.basic.inspect('1');
  assert.equal(basic.coverage.pairedDays,live.coverage.pairedDays);
  assert.equal(basic.leadEvidence.state,'missing_grant');
  assert.equal(basic.attention.state,'missing_grant');
  await assert.rejects(h.basic.reviewLeads('1'),e=>e.status===403);
  await assert.rejects(h.writer.reviewLeads('1'),e=>e.status===403);
  await json(h.call('/api/agent/v1/projects/1/review?view=all'),422);
  await h.save({...h.row,title:'新标题'});
  assert.deepEqual((await json(h.call(draft))).trigger,doc.trigger);
  const next=await h.submit(b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=16;});
  const changed=await json(h.call(draft));
  assert.equal(changed.state,'updated');assert.equal(changed.leadEvidence.receipt,next.id);
  assert.equal(changed.updated.facts.leadEvidence.pairs[0].costConflict,false);
  assert.doesNotMatch(changed.trigger.body,/有效 CPA [+-]/);
  assert.equal(h.sql('SELECT evidence FROM project_review_events')[0].evidence,signed.evidence);
  await h.toggle('source',false);
  const lost=await json(h.call(draft));
  assert.equal(lost.leadEvidence.state,'unconfigured');
  assert.doesNotMatch(JSON.stringify(lost),new RegExp(r.id+'|'+next.id+'|ratePoints|leadBasis'));
  assert.match(lost.updated.body,/普通实验/);
});

test('a later attempt, unmatched day, pending record, gap or unbound definition cannot borrow the earlier values',async t=>{
  const h=await fixture(t);
  await h.submit();
  for(const [state,edit] of [
    ['mismatch',b=>{b.leadDays[0].groups['arm-2'].spend++;b.leadDays[1].groups['arm-2'].spend--;}],
    ['mismatch',b=>{b.leadDays[0].groups['arm-1'].deep++;b.leadDays[1].groups['arm-1'].deep--;}],
    ['different_scope',b=>{b.skill.version='2';}],
    ['different_scope',b=>{b.provenance.provider='other';}],
    ['different_scope',b=>{b.scope.excludedDates=[day(6)];b.leadDays.splice(1,1);}],
    ['different_scope',b=>{b.scope.startDate=day(6);b.leadDays.shift();}],
    ['failed',b=>{b.qualityChecks[0].value=1;}],
    ['incomplete',b=>{b.leadDays[0].unlinked=3;}],
    ['missing_daily',b=>{delete b.leadDays;}],
    ['incomplete',b=>{
      b.provenance.coverage='pending';b.provenance.dataThrough=null;b.facts=[];b.inferences=[];
      b.limitations=['等待产出'];delete b.leadDays;
    }]
  ]){
    await h.submit(edit);
    const evidence=await h.lead();
    assert.equal(evidence.state,state,JSON.stringify(evidence));
    assert.equal(evidence.pairs,undefined);
    if(state==='mismatch')assert.equal(evidence.date,day(5));
  }
  const draft=await json(h.call(await h.fire()));
  assert.match(draft.trigger.body,/线索回执覆盖不足/);
  assert.doesNotMatch(draft.trigger.body,/有效 CPA [+-]/);
  assert.equal(draft.trigger.facts.comparisons[0].relative.toFixed(2),'-45.00');
  await h.submit(b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=0;});
  const absent=await h.lead();
  assert.equal(absent.state,'missing_base');
  assert.equal(absent.pairs[0].effective,null);
  assert.equal(absent.pairs[0].ratePoints,-80);
  assert.equal(absent.pairs[0].ordinary.toFixed(2),'-45.00');
  assert.equal(absent.pairs[0].costConflict,false);
});

test('multi-arm comparisons use actual display order, require every placement and match all groups',async t=>{
  const h=await fixture(t,{arms:3,places:['卡片','列表']});
  await h.submit();
  const full=await h.lead();
  assert.equal(full.state,'matched',JSON.stringify(full));
  assert.deepEqual(full.pairs.map(p=>[p.treatmentIndex,p.costConflict]),[[2,true],[1,false]]);
  const draft=await json(h.call(await h.fire()));
  assert.match(draft.trigger.body,/实验 1 对比 对照 · 普通 CPA -45.00%/);
  assert.match(draft.trigger.body,/实验 2 对比 对照 · 普通 CPA -27.88%/);
  await h.submit(b=>{b.scope.placements.pop();});
  assert.equal((await h.lead()).state,'different_scope');
  await h.submit(b=>{
    b.scope.armIds.pop();delete b.facts[0].values['arm-3'];
    for(const d of b.leadDays)delete d.groups['arm-3'];
  });
  assert.equal((await h.lead()).state,'different_scope');
});

test('external multi-placement groups are read locally, pooled totals are never joined to group means',async t=>{
  for(const external of ['source_group_sum','source_group_mean']){
    const h=await fixture(t,{arms:3,places:['卡片','列表'],external});
    await h.submit();
    const draft=await json(h.call(await h.fire()));
    const evidence=await h.lead();
    assert.deepEqual(draft.leadEvidence,evidence);
    assert.equal(evidence.state,external==='source_group_sum'?'matched':'different_aggregation',JSON.stringify(evidence));
    if(evidence.pairs)assert.equal(evidence.pairs.find(p=>p.treatment==='arm-2').costConflict,true);
    else assert.match(draft.trigger.body,/组均值/);
    const doc=await h.preparer.reviewReport({items:[{demandId:'1'}]});
    const guide=await h.preparer.reviewReport({check:doc});
    assert.match(guide.text,evidence.pairs?/有效线索需核对/:/组均值/);
    assert.doesNotMatch(guide.text,/有效 CPA [+-]|相对变化/);
    assert.equal(doc.items[0].figures.leads.state,evidence.state);
    assert.equal(doc.items[0].coverage.aggregation,external);
    assert.match(doc.text,/外部取数/);assert.match(doc.text,/卡片、列表/);
    if(evidence.pairs){
      assert.match(doc.text,/普通 CPA -45\.00% · 有效 CPA \+10\.00%/);
      assert.match(doc.text,/成本反向，请核对/);
      assert.deepEqual(await h.preparer.reviewReport({verify:doc}),doc);
      assert.ok(!JSON.stringify(doc).includes(evidence.receipt));
      await h.submit(b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=16;});
      await assert.rejects(h.preparer.reviewReport({verify:doc}),{status:409});
    }else{
      assert.match(doc.text,/组均值/);assert.doesNotMatch(doc.text,/有效 CPA [+-]/);
    }
    assert.doesNotMatch(JSON.stringify(doc),/leadDays|不可公开|not-exported|mock|fixture-sid/);
    assert.equal(h.externalQueries.length,1);
  }
});

test('the first complete lead result arriving during report verification invalidates an earlier missing state',async t=>{
  const h=await fixture(t);
  await h.fire();
  const input={items:[{demandId:'1'}]},read=h.preparer.reviewReport;
  const initial=await read(input);
  assert.equal(initial.items[0].figures.leads.state,'missing');
  const prepare=h.db.prepare;
  let arrived=false;
  h.db.prepare=sql=>{
    if(!sql.startsWith('SELECT 1 WHERE EXISTS'))return prepare(sql);
    h.db.prepare=prepare;
    return {bind:(...args)=>({all:async()=>{
      await h.submit();
      arrived=true;
      return prepare(sql).bind(...args).all();
    }})};
  };
  await assert.rejects(read({verify:initial}),{status:409});assert.ok(arrived);
  const corrected=await read({refresh:initial});
  assert.equal(corrected.items[0].figures.leads.state,'matched');
  assert.match(corrected.text,/成本反向/);
  assert.ok(corrected.updates.items[0].reasons.includes('有效线索证据'));
});

test('unconfigured connectors, DID and incomplete observations never receive an ordinary CPA supplement',async t=>{
  for(const [options,state] of [[{configure:false},'unconfigured'],[{did:true},'unsupported_method']]){
    const h=await fixture(t,options);
    await h.submit();
    const draft=await json(h.call(await h.fire()));
    assert.equal(draft.leadEvidence.state,state);
    assert.equal((await h.lead()).state,state);
    assert.doesNotMatch(draft.trigger.body,/有效 CPA [+-]/);
  }
  const h=await fixture(t);
  await h.submit();await h.save({...h.row,sidDaily:h.row.sidDaily.slice(0,-1)});
  assert.equal((await h.lead()).state,'observations');
});

test('new analysis after a time-only event supplements the new draft and revocation during a read wins',async t=>{
  const h=await fixture(t),id=await h.fire();
  const empty=await json(h.call(id));
  assert.equal(empty.leadEvidence.state,'missing');
  await h.submit();
  const withLead=await json(h.call(id));
  assert.equal(withLead.state,'updated');
  assert.equal(withLead.leadEvidence.state,'matched');
  assert.doesNotMatch(withLead.trigger.body,/有效 CPA [+-]/);
  assert.match(withLead.updated.body,/有效 CPA \+10\.00%/);
  const prepare=h.db.prepare;
  let raced=false;
  h.db.prepare=sql=>{
    if(sql.includes('SELECT 1')&&sql.includes('e.version=? AND EXISTS')){
      h.db.prepare=prepare;raced=true;
      h.db.batch([prepare("UPDATE agent_connectors SET enabled=0 WHERE connector='source'")]);
    }
    return prepare(sql);
  };
  await json(h.call(id),409);assert.ok(raced);
  assert.doesNotMatch(JSON.stringify(await json(h.call(id))),/ratePoints|leadDays/);
});

test('current shared materials use the same authorized CPA evidence, even after reordering arms, superseding or revoking a receipt',async t=>{
  for(const external of [false,'source_group_sum']){
    const h=await fixture(t,{external,arms:3,places:['卡片','列表']});
    await h.submit();
    const draft=await json(h.call(await h.fire()));
    const current=await h.preparer.reviewMaterials('1');
    assert.equal(current.state,'ready');
    assert.deepEqual(current.draft.facts,draft.trigger.facts);
    const brief=await h.preparer.reviewBrief();
    const base=await h.preparer.reviewChanges();
    const requests=h.externalQueries.length,day=await h.preparer.reviewDaily();
    const first=await h.preparer.reviewInbox({start:true});
    const muted=await h.preparer.reviewInbox({state:first.state,action:{...first.controls[0],op:'ignore'}});
    assert.equal(muted.currentRisks,1);assert.equal(muted.totals.ignored,1);
    assert.equal(day.currentRisks,1);
    assert.equal(day.items[0].priority,'risk');
    if(external)assert.match(day.text,/外部取数 · 组总量/);
    const cost=day.items[0].evidence.comparisons.find(p=>p.ordinaryCPAChange===-45);
    assert.equal(cost.effectiveCPAChange,10);
    assert.match(day.text,/普通 CPA -45\.00% · 有效 CPA \+10\.00%/);
    assert.doesNotMatch(JSON.stringify(day),/leadDays|fixture-sid|not-exported|binding|threshold|receipt|不可公开/);
    assert.deepEqual(day.checkpoint,base.checkpoint);
    assert.equal(h.externalQueries.length,requests);
    assert.equal(brief.items[0].revision,current.revision);
    assert.equal(brief.items[0].leadAttention,true);
    assert.match(brief.items[0].leadMessage,/普通 CPA 与有效 CPA 方向相反/);
    assert.doesNotMatch(JSON.stringify(brief),/leadDays|fixture-sid|not-exported|binding|threshold|receipt|pairs/);
    assert.match(current.draft.body,/普通 CPA -45\.00% · 有效 CPA \+10\.00%/);
    for(const p of current.draft.facts.leadEvidence.pairs){
      for(const role of ['control','treatment']){
        const arm=current.draft.armRefs.find(a=>a.id===p[role]);
        assert.deepEqual([arm.role,arm.index],[role,p[role+'Index']]);
      }
    }
    assert.doesNotMatch(JSON.stringify(current),/fixture-sid|不可公开|leadDays|not-exported|binding|threshold/);
    await h.submit(b=>{for(const d of b.leadDays)d.groups['arm-2'].valid=30;});
    await assert.rejects(h.preparer.reviewBrief({revision:brief.revision}),{status:409});
    await assert.rejects(h.preparer.reviewMaterials('1',current.revision),{status:409});
    const revised=await h.preparer.reviewChanges(base.checkpoint);
    assert.deepEqual(revised.items[0].reasons.map(r=>r.code),['leads_changed']);
    assert.doesNotMatch(JSON.stringify(revised),/leadDays|fixture-sid|binding|threshold|receipt|pairs/);
    const reopened=await h.preparer.reviewInbox({state:muted.state});
    assert.equal(reopened.freshCount,1);
    assert.deepEqual(reopened.items[0].reasons,revised.items[0].reasons);
    assert.doesNotMatch(reopened.text,/有效 CPA \+10\.00%/);
    assert.equal(h.externalQueries.length,requests);
    const fresh=await h.preparer.reviewMaterials('1',revised.items[0].revision);
    assert.doesNotMatch(fresh.draft.body,/有效 CPA \+10\.00%/);
    await h.toggle('source',false);
    await assert.rejects(h.preparer.reviewMaterials('1',fresh.revision),{status:409});
    const loss=await h.preparer.reviewChanges(revised.checkpoint);
    assert.deepEqual(loss.items[0].reasons.map(r=>r.code),['leads_changed']);
    assert.equal(loss.items[0].leadState,'unconfigured');
    assert.doesNotMatch(JSON.stringify(loss),/有效 CPA [+-]|方向相反/);
    const lost=await h.preparer.reviewMaterials('1');
    assert.equal(lost.draft.facts.leadEvidence.state,'unconfigured');
    assert.doesNotMatch(lost.draft.body,/有效 CPA [+-]/);
    assert.equal(lost.draft.facts.comparisons.length,2);
  }
});
