import test from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,lstatSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {localInbox} from '../adapters/project/review-local.mjs';
import {setup,manual,later,registry} from './review-directory.mjs';
import {day,json,experiment} from './review-fixture.mjs';
import {agentApi} from '../server/agent.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';

const initial={start:true};
const reader=(h,name='test-reader',handler)=>h.client(0,handler,name).reviewInbox;
const control=(box,id='1')=>box.controls.find(c=>c.demandId===id);
const act=(box,op,id,extra={})=>({state:box.state,action:{...control(box,id),op,...extra}});
const stale={cliCode:'INBOX_STALE',status:409};
const codes=item=>item.reasons.map(r=>r.code);
const ids=box=>box.items.map(i=>i.demandId);
const changes=h=>h.sql('SELECT total_changes() n')[0].n;

test('reading preserves the fourth and later projects, dispositions survive restart and never touch personal events',async t=>{
  const h=await setup(t,7);
  for(const {id} of h.rows)await h.capture(id);
  await h.capture(7,manual);await h.capture(7,later);
  assert.ok((await tickProjectReviews(h.db,h.env)).created);
  const events=()=>h.sql('SELECT event_id,disposition,version FROM project_review_events ORDER BY event_id');
  const original=events(),paths=[];
  const read=reader(h,'test-reader',(url,opts)=>{
    assert.equal(opts.method,'GET');assert.equal(opts.body,undefined);
    assert.doesNotMatch(String(url),/reader|ticket|state/);
    paths.push(url);
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  const before=changes(h);
  const first=await read(initial);
  assert.equal(first.view,'review-inbox');assert.equal(first.requiresHumanDecision,true);
  assert.equal(first.freshCount,7);assert.equal(first.currentCount,7);assert.equal(first.previewCount,3);
  assert.deepEqual(ids(first),['7','1','2','3','4','5','6']);
  assert.match(first.text,/3\/5/);assert.match(first.text,/人工/);
  assert.equal(paths.length,6); // two pages + three drafts + a directory fence
  assert.equal(first.items[3].evidence,null);
  const repeat=await read({state:first.state});
  assert.equal(repeat.quiet,true);assert.equal(repeat.freshCount,0);
  assert.deepEqual(ids(repeat),ids(first));assert.deepEqual(repeat.state,first.state);
  const seen=await read(act(repeat,'acknowledge','1'));
  assert.deepEqual(seen.totals,{pending:6,acknowledged:1,ignored:0,snoozed:0});
  assert.ok(seen.items.find(i=>i.demandId==='3').evidence);
  assert.equal(seen.handled[0].status,'acknowledged');
  assert.equal(seen.applied.op,'acknowledge');
  assert.equal(seen.changedCount,0);
  const muted=await read(act(seen,'ignore','2'));
  const laterBox=await read(act(muted,'snooze','3'));
  assert.deepEqual(laterBox.totals,{pending:4,acknowledged:1,ignored:1,snoozed:1});
  assert.equal(changes(h),before);
  h.restart();
  const reopened=await reader(h)({state:JSON.parse(JSON.stringify(laterBox.state))});
  assert.deepEqual(reopened.totals,laterBox.totals);
  assert.deepEqual(events(),original);
  assert.deepEqual(ids(await reader(h,'different-reader')(initial)),ids(first));
  assert.doesNotMatch(JSON.stringify(reopened.state),/test-reader|demandId|模拟|先不放量|note|fixture-sid|treatment|title|event_id/);
  assert.doesNotMatch(reopened.text,/模拟项目 [123]|ticket|nonce/);
});

test('snooze uses the Beijing calendar, wakes once with unchanged data, and explicit restore invalidates old buttons',async t=>{
  const h=await setup(t);
  await h.capture(1);
  const now=Date.parse('2028-02-28T23:59:59+08:00');
  t.mock.timers.enable({apis:['Date'],now});
  const read=reader(h),a=await read(initial),b=await read(act(a,'snooze'));
  assert.equal(b.handled[0].until,'2028-02-29');
  assert.ok(b.quiet);assert.equal(b.items.length,0);
  const oldRestore=act(b,'restore');
  t.mock.timers.tick(999);
  assert.equal((await read({state:b.state})).totals.snoozed,1);
  t.mock.timers.tick(1);
  await assert.rejects(read(oldRestore),stale);
  const due=await read({state:b.state});
  assert.equal(due.changedCount,0);assert.equal(due.freshCount,1);assert.equal(due.quiet,false);
  assert.deepEqual(codes(due.items[0]),['snooze_due']);assert.match(due.text,/暂缓已到期/);
  const again=await read({state:due.state});
  assert.equal(again.quiet,true);assert.equal(again.items.length,1);
  assert.equal(again.items[0].pendingSince,due.items[0].pendingSince);
  const c=await read(act(again,'snooze','1',{until:'2028-03-03'}));
  assert.equal(c.applied.until,'2028-03-03');
  const d=await read(act(c,'restore'));
  assert.equal(d.totals.pending,1);assert.deepEqual(codes(d.items[0]),['restored']);
  assert.equal(d.quiet,true);
  await assert.rejects(read({...act(again,'ignore'),state:d.state}),stale);
  const e=await read(act(d,'acknowledge'));
  await assert.rejects(read(act(e,'ignore')),stale);
  const f=await read(act(e,'restore'));
  await assert.rejects(read(act(f,'restore')),stale);
  for(const until of [null,'2028-02-29','2028-02-30','2028-03-03T00:00:00Z','2028-06-01']){
    await assert.rejects(read(act(f,'snooze','1',{until})),{cliCode:'INVALID_ACTION'});
  }
});

test('pure paired-day growth respects a snooze and ignore, completion of another agreement reopens the project',async t=>{
  const h=await setup(t,3,'east');
  const clock=last=>Date.parse(day(last+1)+'T09:00:00+08:00');
  t.mock.timers.enable({apis:['Date'],now:clock(5)});
  async function supply(last){
    t.mock.timers.setTime(clock(last));
    for(const {id} of h.rows)await h.save({...experiment({last,end:9}),id},'east');
  }
  await supply(5);
  for(const {id} of h.rows){await h.capture(id);await h.capture(id,later);}
  const read=reader(h);
  const first=await read(initial);
  assert.ok(first.items.every(i=>i.pairedDays===1&&i.counts.waiting===2));
  assert.equal(first.items[0].examples[0].days,5);
  assert.equal(first.items[0].progress.nextDays,3);
  assert.match(first.text,/最近的天数约定 1\/3/);
  assert.match(first.text,/1\/5/);
  const a=await read(act(first,'snooze','1',{until:day(15)}));
  const b=await read(act(a,'ignore','2'));
  const c=await read(act(b,'acknowledge','3'));
  await supply(6);
  const two=await read({state:c.state});
  assert.equal(two.changedCount,3);assert.equal(two.freshCount,1);
  assert.deepEqual(ids(two),['3']);assert.equal(two.items[0].pairedDays,2);
  assert.equal(two.totals.snoozed,1);assert.equal(two.totals.ignored,1);
  await supply(7);
  const three=await read({state:two.state});
  assert.deepEqual(ids(three),['1','2','3']);assert.equal(three.freshCount,3);
  assert.ok(three.items.every(i=>i.counts.ready===1&&i.counts.waiting===1&&codes(i).includes('became_ready')));
  const muted=await read(act(three,'ignore','2'));
  t.mock.timers.setTime(clock(8));
  await h.save({...experiment({last:8,end:9}),id:2},'east');
  const four=await read({state:muted.state});
  assert.equal(four.totals.ignored,1);assert.ok(!ids(four).includes('2'));
  t.mock.timers.setTime(clock(9));
  await h.save({...experiment({last:9,end:9}),id:2},'east');
  const five=await read({state:four.state});
  assert.equal(five.totals.pending,3);assert.ok(five.items.find(i=>i.demandId==='2')?.fresh);
  assert.equal(five.items[0].demandId,'2');
  assert.deepEqual(five.items[0].counts,{ready:2,waiting:0,manual:0,paused:0});
  assert.ok(codes(five.items[0]).includes('condition_changed'));
});

test('eligibility loss, an edited figure, suspected allocation and a new manual condition wake a muted project',async t=>{
  const h=await setup(t,4);
  for(const {id} of h.rows)await h.capture(id);
  const read=reader(h);
  let box=await read(initial);
  for(const id of ids(box))box=await read(act(box,'ignore',id));
  assert.ok(box.quiet);assert.equal(box.items.length,0);
  await h.save({...h.rows[0],title:'换个名字'});
  const renamed=await read({state:box.state});
  assert.equal(renamed.totals.ignored,4);
  assert.equal(renamed.handled[0].title,'换个名字');
  assert.equal(renamed.freshCount,0);
  await assert.rejects(read(act(box,'restore')),stale);
  await h.save({...h.rows[0],sidDaily:h.rows[0].sidDaily.slice(0,-1)});
  const row=structuredClone(h.rows[1]);
  row.sidDaily.at(-1).spend+=8;await h.save(row);
  const risk=structuredClone(h.rows[2]);
  for(const d of risk.sidDaily){d.assigned=d.sid.endsWith('0')?3000:10;d.assignmentUnit='user';}
  await h.save(risk);
  await h.capture(4,manual);
  const changed=await read({state:renamed.state});
  assert.deepEqual(ids(changed),['3','1','2','4']);
  assert.deepEqual(changed.items.map(i=>codes(i)[0]),['allocation_changed','no_longer_ready','figures_changed','agreement_changed']);
  assert.equal(changed.freshCount,4);assert.equal(changed.currentRisks,1);
  assert.match(changed.text,/疑似分流异常/);
  const review=await read({state:changed.state});
  assert.ok(review.quiet);assert.deepEqual(ids(review),ids(changed));
  assert.deepEqual(review.items.map(codes),changed.items.map(codes));
  const seen=await read(act(review,'acknowledge','3'));
  assert.equal(seen.currentRisks,1);assert.equal(seen.totals.acknowledged,1);
  assert.match(seen.text,/1 个有风险提示/);
  await h.save({...risk,analysisMetric:'ctr'});
  const metric=await read({state:seen.state});
  assert.ok(codes(metric.items[0]).includes('definition_changed'));
  assert.equal(metric.items[0].counts.paused,1);
});

test('live versions, clock, authorization and follow-ups override a pending or previously handled selection',async t=>{
  const h=await setup(t,7);
  const [,note]=await h.capture(1);
  for(const {id} of h.rows.slice(1))await h.capture(id);
  const read=reader(h),a=await read(initial);
  const muted=await read(act(a,'snooze','2'));
  const at=day(8)+'T01:00:00.000Z';
  await h.write([{c:'feedback',k:'task',v:{id:'task',demandId:1,text:'跟进',owner:'',dueDate:'',meetingDate:day(8),
    meeting:'',status:'已处理',createdAt:at,updatedAt:at,updates:[],sourceMemory:{id:note.id,version:note.version}}}]);
  await h.save({...h.rows[1],visibility:'private'});
  await h.save({...h.rows[2],archived:true});
  await assert.rejects(read(act(muted,'restore','2')),stale);
  await assert.rejects(read(act(muted,'acknowledge','1')),stale);
  const reduced=await read({state:muted.state});
  assert.deepEqual(ids(reduced),['4','5','6','7']);
  assert.equal(reduced.state.slots.length,4);
  assert.equal(reduced.handled.length,0);assert.equal(reduced.controls.length,4);
  assert.doesNotMatch(JSON.stringify(reduced),/模拟项目 [123]/);
  assert.ok(!JSON.stringify(reduced).includes(note.id));
  let changed=false;
  const race=reader(h,'test-reader',async(url,opts)=>{
    if(url.pathname.endsWith('/5/review')){
      changed=true;await h.save({...h.rows[3],state:'暂停'});
    }
    return agentApi(new Request(url,opts),h.db,h.env);
  });
  const copy=structuredClone(reduced.state);
  await assert.rejects(race(act(reduced,'ignore','4')),{status:409});
  assert.ok(changed);assert.deepEqual(reduced.state,copy);
  const current=await read({state:copy});
  assert.deepEqual(ids(current),['5','6','7']);
  for(const enabled of [false,true]){
    const {generation}=(await json(h.call(registry))).connectors.find(p=>p.id==='kit');
    await json(h.call(registry,{connector:'kit',generation,enabled}));
    await assert.rejects(read({state:copy}),enabled?{cliCode:'CHECKPOINT_INVALID'}:{status:401});
  }
});

test('state and controls cannot be substituted, moved to another reader, or used as authority to mutate a project',async t=>{
  const h=await setup(t,2);
  await h.capture(1);await h.capture(2);
  const read=reader(h),a=await read(initial),other=await reader(h,'second')(initial);
  const invalid={cliCode:'INBOX_INVALID'};
  await assert.rejects(h.client().reviewInbox(initial),{cliCode:'READER_REQUIRED'});
  await assert.rejects(h.client(2,undefined,'test-reader').reviewInbox(initial),{status:403});
  await assert.rejects(h.client(1,undefined,'test-reader').reviewInbox({state:a.state}),invalid);
  for(const request of [null,{},undefined,{state:null},{start:true,state:a.state},{state:{}},{state:other.state},
    {state:a.state,reader:'a'},{state:a.state.checkpoint},{state:{...a.state,slots:[]}},
    {state:{...a.state,slots:a.state.slots.slice().reverse()}}])
    await assert.rejects(read(request),invalid);
  const reordered=JSON.parse(JSON.stringify(a.state,(k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.entries(v).reverse()):v));
  assert.ok((await read({state:reordered})).quiet);
  const corrupt=structuredClone(a.state);
  corrupt.checkpoint.entries[0].risk='a'.repeat(64);
  await assert.rejects(read({state:corrupt}),{cliCode:'CHECKPOINT_INVALID'});
  for(const extra of [{demandId:'2'},{ticket:control(other).ticket},{ticket:'a'.repeat(64)}])
    await assert.rejects(read(act(a,'ignore','1',extra)),stale);
  for(const extra of [{op:'approve'},{op:'toString'},{demandId:1},{version:1},{until:'2027-01-01'},{ticket:'invalid'}])
    await assert.rejects(read(act(a,'ignore','1',extra)),{cliCode:'INVALID_ACTION'});
  await assert.rejects(read({state:a.state,action:null}),{cliCode:'INVALID_ACTION'});
  const extra=await read(act(a,'snooze'));
  const delayed=await read(act(extra,'acknowledge','2'));
  assert.equal(delayed.totals.snoozed,1);
  assert.equal(delayed.totals.acknowledged,1);
});

function privateDir(t){
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-inbox-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}

test('local reader requires an explicit private store and consent, no raw observations or prompt reach disk',async t=>{
  const h=await setup(t);
  await h.capture(1);
  const app=h.client(0,undefined,'sample-actor');
  const dir=privateDir(t),name=join(dir,'review-inbox-v1.sqlite');
  const local=(options,client=app)=>localInbox(client,dir,options);
  const noStore={cliCode:'INBOX_STORAGE'};
  await assert.rejects(localInbox(app,'relative',initial),noStore);
  chmodSync(dir,0o755);
  await assert.rejects(local(initial),noStore);
  chmodSync(dir,0o700);
  await assert.rejects(local(),{cliCode:'INBOX_MISSING'});
  await assert.rejects(local(initial,h.client(2,undefined,'sample-actor')),{status:403});
  assert.deepEqual(readdirSync(dir),[]);
  const first=await local(initial);
  assert.ok(!('state' in first||'checkpoint' in first));
  assert.equal(lstatSync(name).mode&0o777,0o600);
  await assert.rejects(local(initial),{cliCode:'INBOX_EXISTS'});
  const quiet=await local();
  assert.equal(quiet.quiet,true);
  const seen=await local({action:{...control(first),op:'acknowledge'}});
  assert.equal(seen.totals.acknowledged,1);
  assert.deepEqual(readdirSync(dir),['review-inbox-v1.sqlite']);
  const before=readFileSync(name);
  assert.doesNotMatch(before.toString(),/sample-actor|模拟项目|先不放量|fixture-sid|local\.test|demandId|cost|treatmentValue/);
  await assert.rejects(local({action:{...control(first),op:'ignore'}}),stale);
  await assert.rejects(local(undefined,h.client(0,undefined,'another-reader')),{cliCode:'INBOX_INVALID'});
  await assert.rejects(local(undefined,h.client(0,()=>new Response(null,{status:401}),'sample-actor')),{status:401});
  assert.deepEqual(readFileSync(name),before);
  const other=privateDir(t);
  symlinkSync(name,join(other,'review-inbox-v1.sqlite'));
  await assert.rejects(localInbox(app,other),noStore);
  chmodSync(name,0o644);
  await assert.rejects(local(),noStore);
});

test('local store checks both writers and readers after overlapping HTTP reads without locking the network',async t=>{
  const h=await setup(t);
  await h.capture(1);
  const dir=privateDir(t),app=h.client(0,undefined,'author');
  const local=options=>localInbox(app,dir,options);
  const overlap=async(options,other)=>{
    const {resolve:release,promise:gate}=Promise.withResolvers();
    const {resolve:reached,promise:pending}=Promise.withResolvers();
    const slow={async reviewInbox(input){
      const result=await app.reviewInbox(input);
      reached();await gate;return result;
    }};
    const read=localInbox(slow,dir,options);
    await Promise.race([pending,read]);
    const win=await local(other);
    release();
    await assert.rejects(read,{cliCode:'INBOX_CONFLICT'});
    return win;
  };
  const a=await overlap(initial,initial);
  const b=await overlap({action:{...control(a),op:'ignore'}},{action:{...control(a),op:'snooze'}});
  assert.equal(b.totals.snoozed,1);
  const c=await overlap(undefined,{action:{...control(b),op:'restore'}});
  assert.equal(c.totals.pending,1);assert.equal((await local()).totals.ignored,0);
});


test('more paired days do not hide an incomplete placement or an older server with no quality projection',async t=>{
  const h=await setup(t),read=reader(h);
  const row=last=>experiment({last,end:8,places:['卡片','列表'],arms:3});
  await h.save(row(5));await h.capture(1,later);
  const a=await read(initial);
  const b=await read(act(a,'snooze'));
  const updated=row(7);
  updated.sidDaily=updated.sidDaily.filter(d=>!(d.date===day(7)&&d.placement==='列表'));
  await h.save(updated);
  const changed=await read({state:b.state});
  const [item]=changed.items;
  assert.equal(item.pairedDays,2);assert.equal(item.progress.expectedDays,4);
  assert.ok(item.progress.gaps.includes('PAIR_GAP'));
  assert.match(changed.text,/2025-01-07 · 列表/);
  assert.ok(!item.progress.complete);assert.equal(item.evidence,null);
  assert.deepEqual(codes(item),['coverage_changed']);
  assert.ok(item.fresh);assert.equal(changed.totals.snoozed,0);
  const simulate=patch=>reader(h,'test-reader',async(url,opts)=>{
    const response=await agentApi(new Request(url,opts),h.db,h.env);
    const data=await response.json();
    if(data.view==='review-brief')patch(data.items[0]);
    return Response.json(data);
  })({state:b.state});
  const legacy=await simulate(item=>delete item.progress);
  assert.equal(legacy.freshCount,1);assert.match(legacy.text,/缺/);
  for(const corrupt of [p=>p.complete=true,p=>p.expectedDays=-1,p=>p.nextDays=1,p=>p.gaps=[null]]){
    await assert.rejects(simulate(i=>corrupt(i.progress)),/复核目录/);
  }
});
