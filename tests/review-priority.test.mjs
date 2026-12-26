import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,day,json,sentence,concurrentReviewPasses} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';

const queue=h=>h.sql('SELECT signal,memory_seq,generation FROM project_review_signals ORDER BY signal');
const pass=(h,at=8)=>tickProjectReviews(h.db,h.env,Date.parse(day(at)+'T00:00:01+08:00'));
const id=(n,last=6)=>({...experiment({last,end:n===65?8:7}),id:n,title:'模拟 '+n});
const insert=async(h,rows)=>{
  await h.write(rows.map(v=>({c:'demands',k:String(v.id),v})));
  for(const v of rows)await h.capture(sentence,h.actor,'default',v.id);
};
const feed=async(h,company)=>json(h.call('/api/project-memory?view=reviews',null,h.actor,company));

test('one update behind 64 waiting experiments takes the next pass even if the process was stopped',async t=>{
  const h=reviewHost(t);
  await insert(h,Array.from({length:65},(_,i)=>id(i+1)));
  assert.equal(queue(h).length,0);
  await h.save({...id(65),title:'改标题'});
  assert.equal(queue(h).length,0);
  await h.save(id(65,7));
  await h.save(id(65,6));
  await h.save(id(65,7));
  assert.deepEqual(queue(h).map(q=>q.generation),[3]);
  h.env.FLOWDESK_REVIEW_INTERVAL_MS='0';
  assert.deepEqual(await pass(h),{examined:0,created:0,errors:0});
  h.restart();
  delete h.env.FLOWDESK_REVIEW_INTERVAL_MS;
  assert.deepEqual(await pass(h),{examined:16,created:1,errors:0});
  assert.deepEqual(queue(h),[]);
  const [event]=(await feed(h)).items;
  assert.equal(event.demand,65);
  assert.equal(event.evidence.coverage.pairedDays,3);
  assert.equal(event.evidence.coverage.baselineDays,3);
  await h.save(id(65,8));
  assert.deepEqual(queue(h),[]);
  for(let i=0;i<6;i++)assert.equal((await pass(h,9)).created,0);
  assert.equal((await feed(h)).items.length,1);
});

test('a newer commit during acknowledgement survives for a second pass; the event is still unique',async t=>{
  const h=reviewHost(t);
  await h.save(id(1,5));await h.capture();
  await h.save(id(1,6));
  const batch=h.db.batch;
  let ran=false;
  h.db.batch=async statements=>{
    if(statements.some(s=>s.sql.includes('DELETE FROM project_review_signals'))){
      ran=true;h.db.batch=batch;
      await h.save(id(1,7));
    }
    return batch(statements);
  };
  assert.deepEqual(await pass(h),{examined:1,created:0,errors:0});
  assert.ok(ran);
  assert.deepEqual(queue(h).map(q=>q.generation),[2]);
  await concurrentReviewPasses(t,h);
  assert.equal((await feed(h)).items.length,1);
  assert.deepEqual(queue(h),[]);
});

test('the Worker reserves half its pass for a cold watch under continual out-of-order writes',async t=>{
  const actor={issuer:'sites',subject:'fixture-owner',owner:true};
  const h=reviewHost(t,{actor,env:{FLOWDESK_OWNER_SUBJECT:actor.subject}});
  h.env.DB=h.db;
  await insert(h,[id(1),id(2),id(3),id(4),id(5,7),id(6),id(7)]);
  for(let i=0;i<3;i++){
    for(const n of [6,7])await h.save(id(n,i%2?6:5));
    assert.equal(queue(h).length,2);
    const result=await pass(h);
    assert.deepEqual(result,{examined:i<2?4:3,created:i===2?1:0,errors:0});
  }
  assert.deepEqual((await feed(h)).items.map(e=>e.demand),[5]);
});

test('same numbered projects in two companies wake separately and a withdrawn watch cannot fire',async t=>{
  const h=reviewHost(t);
  h.db.batch([h.db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  const row=id(1);
  for(const company of ['default','west']){
    await h.save(row,company);
    await h.capture(sentence,h.actor,company);
  }
  await h.save(id(1,7),'west');
  assert.deepEqual(h.sql('SELECT m.company FROM project_review_signals s JOIN project_memory m ON m.seq=s.memory_seq').map(r=>r.company),['west']);
  assert.deepEqual(await pass(h),{examined:2,created:1,errors:0});
  assert.equal((await feed(h,'west')).items[0].evidence.asOf.length,10);
  assert.deepEqual((await feed(h)).items,[]);
  const watch=(await h.review()).checks[0].note;
  await h.save(id(1,7));
  assert.equal(queue(h).length,1);
  await h.command({op:'withdraw',id:watch.id,baseVersion:watch.version});
  assert.deepEqual(await pass(h),{examined:0,created:0,errors:0});
  assert.deepEqual(queue(h),[]);
  assert.deepEqual((await feed(h)).items,[]);
});

test('an in-flight edit keeps its own next check without holding up other projects that are already queued',async t=>{
  const actor={issuer:'sites',subject:'fixture-owner',owner:true};
  const h=reviewHost(t,{actor,env:{FLOWDESK_OWNER_SUBJECT:actor.subject}});
  h.env.DB=h.db;
  await insert(h,Array.from({length:9},(_,i)=>id(i+1,5)));
  for(const n of [7,8,9])await h.save(id(n,n===9?7:6));
  const batch=h.db.batch;
  h.db.batch=async statements=>{
    if(statements.some(s=>s.sql.includes('DELETE FROM project_review_signals'))){
      h.db.batch=batch;
      for(const n of [7,8])await h.save(id(n,5));
    }
    return batch(statements);
  };
  assert.deepEqual(await pass(h),{examined:4,created:0,errors:0});
  assert.deepEqual(queue(h).map(q=>q.generation),[1,2,2]);
  assert.deepEqual(await pass(h),{examined:4,created:1,errors:0});
  assert.deepEqual((await feed(h)).items.map(e=>e.demand),[9]);
  assert.equal(queue(h).length,1);
  assert.equal((await pass(h)).created,0);
  assert.deepEqual(queue(h),[]);
});
