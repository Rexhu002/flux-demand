import test from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {day,experiment,json,reviewPath} from './review-fixture.mjs';
import {setup,later,manual,registry} from './review-directory.mjs';

const lookup=['project.memory.lookup'];
const route=reviewPath+'?view=trace';
const noRaw=packet=>assert.doesNotMatch(JSON.stringify(packet),
  /先不放量|等够三天|等研发确认|等满五个|fixture-sid|owner|watchKey|private_to|sourceMemory|disposition|eventId|overviewKey|fingerprint|d\.payload/);
const ref=({id,version})=>({id,version});

test('one GET from the pending list retrieves just the elected watch, all DID arms and no personal state',async t=>{
  const h=await setup(t,1,'team',lookup);
  const row=experiment({arms:3,places:['推荐卡','附近列表'],metric:'ctr'});
  for(const d of row.sidDaily)if(d.date>day(4))d.clicks+=Number(d.sid.at(-1))*20;
  await h.save(row,'team');
  const [decision,watch]=await h.capture(1);
  const client=h.client(0,undefined,'reader');
  const box=await client.reviewInbox({start:true});
  const {demandId,revision,examples:[{note}]}=box.items[0];
  assert.deepEqual(note,ref(watch));
  const requests=[];
  const inspect=h.client(0,(url,opts)=>{
    requests.push([opts.method,url.pathname,url.searchParams.get('view')]);
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  const writes=h.sql('SELECT total_changes() AS n');
  const trace=await inspect.reviewTrace(demandId,{revision,note});
  assert.deepEqual(requests,[['GET',reviewPath,'trace']]);
  assert.equal(trace.state,'ready');assert.equal(trace.others,0);assert.equal(trace.company,'team');
  assert.deepEqual(trace.selected.decision,ref(decision));assert.equal(trace.records.state,'not_requested');
  assert.deepEqual(trace.analysis,{state:'missing_grant'});noRaw(trace);
  assert.equal(trace.draft.facts.method,'did');assert.equal(trace.draft.facts.baselineDays,3);
  assert.equal(trace.draft.facts.pairedDays,3);
  assert.deepEqual(trace.draft.facts.comparisons.map(p=>p.effect),[2,4]);
  const original=(await client.reviewMaterials(demandId,revision)).draft;
  assert.deepEqual({...trace.draft,body:original.body},original);
  assert.ok(trace.draft.body.endsWith(original.body));
  assert.match(trace.draft.body,/复核不等于同意放量/);
  const withNotes=await client.reviewTrace(demandId,{revision,note,notes:true});
  assert.equal(withNotes.records.decision.text,decision.text);assert.equal(withNotes.records.note.text,watch.text);
  assert.notEqual(withNotes.traceRevision,trace.traceRevision);noRaw({...withNotes,records:null});
  assert.deepEqual(h.sql('SELECT total_changes() AS n'),writes);
  h.restart();
  assert.deepEqual(await client.reviewTrace('1',{revision,note,traceRevision:trace.traceRevision}),trace);
  const again=await client.reviewInbox({state:box.state});
  assert.equal(again.freshCount,0);assert.equal(again.totals.pending,1);
});

test('never choose the newest or most favorable rule, even outside the last five notes',async t=>{
  const h=await setup(t,2,'default',lookup);
  const [first,watch]=await h.capture(1);
  const [,second]=await h.capture(1);
  const [,wait]=await h.capture(1,later);
  const [,human]=await h.capture(1,manual);
  const [,unrelated]=await h.capture(2);
  const c=h.client(),read=opts=>c.reviewTrace('1',opts);
  const choices=await read();
  const {revision}=choices;
  assert.equal(choices.state,'choose');assert.equal(choices.selected,null);assert.equal(choices.draft,null);
  assert.equal(choices.choices.length,4);noRaw(choices);
  assert.deepEqual(choices.analysis,{state:'not_selected'});
  assert.equal((await read({revision,notes:true})).records.state,'not_requested');
  assert.ok(!(await c.context('1')).memory.some(n=>n.id===watch.id));
  const one=await read({revision,note:watch,notes:true});
  assert.equal(one.others,3);assert.equal(one.records.decision.id,first.id);assert.equal(one.draft.basis.length,1);
  assert.equal(one.draft.basis[0].note.id,watch.id);
  assert.match(one.draft.body,/另有 3 条约定，1 条需人工核对（含研发确认），1 条仍在等待（最近目标 5 天），1 条另可复核/);
  assert.doesNotMatch(one.draft.body,/先不放量|等研发确认|等满五个/);
  assert.equal((await c.reviewMaterials('1',revision)).draft.basis.length,2);
  for(const [note,state] of [[wait,'waiting'],[human,'manual']]){
    const held=await read({revision,note});
    assert.equal(held.state,state);assert.equal(held.draft,null);noRaw(held);
  }
  for(const note of [unrelated,first,{...watch,version:2}])await assert.rejects(read({revision,note}),{status:409});
  await assert.rejects(read({revision,note:second,notes:true,traceRevision:one.traceRevision}),{status:409});
  await assert.rejects(read({revision,note:watch,notes:true,traceRevision:choices.traceRevision}),{status:409});
});

test('raw paired days, an incomplete baseline, corrections and a changed segment invalidate stale reads',async t=>{
  const h=await setup(t,1,'default',lookup),row=h.rows[0],read=opts=>h.client().reviewTrace('1',opts);
  assert.equal((await read()).state,'no_rule');
  await h.capture(1);
  const initial=await read();
  const stale={revision:initial.revision,note:initial.selected.note,notes:true};
  for(const excluded of [2,7]){
    await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(excluded)||d.sid.endsWith('0'))});
    await assert.rejects(read(stale),{status:409});
    const held=await read();
    assert.equal(held.state,'waiting');assert.equal(held.draft,null);
    assert.ok(held.coverage.incomplete);assert.ok(held.coverage.gaps.length);
  }
  const changed=structuredClone(row);
  changed.sidDaily.find(d=>d.date===day(6)&&d.sid.endsWith('1')).spend=30;
  await h.save(changed);
  const adjusted=await read();assert.equal(adjusted.state,'ready');
  assert.notDeepEqual(adjusted.draft.facts.comparisons,initial.draft.facts.comparisons);
  await assert.rejects(read(stale),{status:409});
  await h.save({...row,placements:[]});
  const incomplete=await read({revision:(await read()).revision,notes:true});
  assert.equal(incomplete.state,'paused');assert.equal(incomplete.records.state,'unavailable');
  assert.match(incomplete.text,/配置不完整/);noRaw(incomplete);
  await h.save({...row,analysisMetric:'deep'});
  assert.equal((await read()).state,'paused');
  await h.save({...row,segmentHistory:[{...row,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  const second=await read();
  const paused=await read({revision:second.revision,notes:true});
  assert.equal(paused.state,'paused');assert.equal(paused.coverage.segment,2);
  assert.equal(paused.records.state,'different_segment');assert.equal(paused.analysis.state,'different_segment');
  assert.match(paused.text,/第 1 段/);assert.match(paused.text,/第 2 段/);noRaw(paused);
  await h.save({...row,state:'暂停'});
  const inactive=await read();assert.equal(inactive.state,'inactive');assert.equal(inactive.selected,null);
  assert.deepEqual(inactive.choices,[]);assert.equal(inactive.draft,null);
});

test('withdrawal and completed follow-ups invalidate one exact trace without consulting unrelated memory',async t=>{
  const h=await setup(t,1,'default',lookup),read=opts=>h.client().reviewTrace('1',opts);
  const [decision,watch]=await h.capture(1);
  const before=await read();
  await h.command({op:'withdraw',id:decision.id,baseVersion:decision.version});
  await assert.rejects(read({revision:before.revision,notes:true}),{status:409});
  const {revision}=await read();
  const after=await read({revision,notes:true});
  assert.equal(after.records.decision,null);assert.equal(after.analysis.state,'no_decision');
  assert.equal(after.draft.basis[0].decision,null);
  await h.command({op:'withdraw',id:watch.id,baseVersion:watch.version});
  await assert.rejects(read({revision,note:watch}),{status:409});assert.equal((await read()).state,'no_rule');
  const [,next]=await h.capture(1);
  const linked=await read();
  const at=day(8)+'T01:00:00.000Z';
  await h.write([{c:'feedback',k:'task',v:{id:'task',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'已处理',createdAt:at,updatedAt:at,updates:[],sourceMemory:ref(next)}}]);
  await assert.rejects(read({revision:linked.revision,notes:true}),{status:409});
  assert.equal((await read()).state,'no_rule');
});

test('material access, company, project, individual note access and active consent remain separate',async t=>{
  const h=await setup(t);
  const [,note]=await h.capture(1);
  const kit=h.client(),{revision}=await kit.reviewTrace('1');
  const read=()=>kit.reviewTrace('1',{revision,note,notes:true});
  assert.equal((await read()).records.state,'missing_grant');noRaw(await read());
  await json(h.call(route),403);
  await assert.rejects(h.client(2).reviewTrace('1'),{status:403});
  await assert.rejects(h.client(1).reviewTrace('1',{revision}),{status:409});
  await assert.rejects(kit.reviewTrace('2'),{status:404});
  const wrong=h.client(0,(url,opts)=>{
    url.searchParams.set('company','other');
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  await assert.rejects(wrong.reviewTrace('1'),{status:401});
  const {connectors}=await json(h.call(registry));
  const {generation}=connectors.find(a=>a.id==='kit');
  await json(h.call(registry,{connector:'kit',generation,enabled:false}));
  await assert.rejects(read(),{status:401});
  await h.save({...h.rows[0],visibility:'private'});
  await assert.rejects(h.client(1).reviewTrace('1'),{status:404});
  await h.save({...h.rows[0],archived:true});
  await assert.rejects(h.client(1).reviewTrace('1'),{status:404});
});

test('a late withdrawal invalidates the answer even after the originals have been read',async t=>{
  const h=await setup(t,1,'default',lookup);
  const [,watch]=await h.capture(1);
  const kit=h.client(),{revision}=await kit.reviewTrace('1');
  const prepare=h.db.prepare;
  let interleaved=false;
  h.db.prepare=sql=>{
    if(!sql.startsWith('SELECT 1 WHERE EXISTS'))return prepare(sql);
    h.db.prepare=prepare;
    return {bind:(...args)=>({all:async()=>{
      await h.command({op:'withdraw',id:watch.id,baseVersion:watch.version});
      interleaved=true;
      return prepare(sql).bind(...args).all();
    }})};
  };
  await assert.rejects(kit.reviewTrace('1',{revision,notes:true}),{status:409});
  assert.ok(interleaved);
  assert.equal((await kit.reviewTrace('1')).state,'no_rule');
});

test('reject unpinned, mixed, repeated and malformed trace options before releasing data',async t=>{
  const h=await setup(t,1,'default',lookup);
  const [,note]=await h.capture(1);
  const c=h.client(),{revision,traceRevision}=await c.reviewTrace('1');
  const suffixes=['&thread='+note.id+'&version=1','&revision='+revision+'&version=1','&revision='+revision+'&thread='+note.id,
    '&notes=1','&traceRevision='+traceRevision,'&revision=','&revision='+revision+'&traceRevision=bad',
    '&revision='+revision+'&notes=true','&revision='+revision+'&notes=1&notes=1','&view=materials','&page=1'];
  for(const suffix of suffixes){
    const invalid=h.client(0,(url,opts)=>agentApi(new Request(url.href+suffix,opts),h.db,h.env));
    await assert.rejects(invalid.reviewTrace('1'),{status:422});
  }
  let calls=0;
  const offline=h.client(0,()=>{calls++;});
  for(const p of [{notes:true},{note},{traceRevision},{revision,note:{...note,version:'1'}},
    {revision,notes:1},{revision,traceRevision:'bad'},{revision:'other'}])
    await assert.rejects(offline.reviewTrace('1',p));
  assert.equal(calls,0);
});

test('client rejects a mixed response, even when caller omitted the option to read original notes',async t=>{
  const h=await setup(t,1,'default',lookup);
  const [,note]=await h.capture(1);
  const c=h.client(),plain=await c.reviewTrace('1'),{revision}=plain;
  const raw=await c.reviewTrace('1',{revision,note,notes:true});
  const bad=data=>h.client(0,()=>Response.json(data));
  for(const data of [
    {...plain,records:raw.records},
    {...plain,records:{...raw.records,state:'not_requested'}},
    {...plain,analysis:{state:'unavailable',comparison:{}}},
    {...plain,selected:{...plain.selected,note:{...plain.selected.note,id:'another'}}},
    {...plain,draft:{...plain.draft,basis:[]}},
    {...plain,state:'waiting',selected:{...plain.selected,status:'waiting'}},
    {...plain,requiresHumanDecision:false}
  ])await assert.rejects(bad(data).reviewTrace('1',{revision,note}));
  const mixed={...raw,records:{...raw.records,decision:{...raw.records.decision,version:77}}};
  await assert.rejects(bad(mixed).reviewTrace('1',{revision,note,notes:true}));
  await h.capture(1,manual);
  const choices=await c.reviewTrace('1');
  await assert.rejects(bad({...choices,choices:[choices.choices[0],choices.choices[0]]}).reviewTrace('1'));
});
