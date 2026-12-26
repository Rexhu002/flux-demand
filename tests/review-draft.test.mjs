import test from 'node:test';
import assert from 'node:assert/strict';
import {experiment,reviewHost,day,json,sentence,reviewRoster,concurrentReviewPasses} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';

const feed='/api/project-memory?view=reviews&id=1',read=id=>feed+'&draft='+id;
async function run(h,n){
  const result=await tickProjectReviews(h.db,h.env);
  assert.deepEqual([result.created,result.errors],[n,0]);
}

test('closed-page draft is frozen with the event, not an automatic analysis, document, decision or publication',async t=>{
  const h=reviewHost(t),row=experiment({arms:3,places:['首页','列表'],metric:'ctr'});
  for(const d of row.sidDaily){
    d.clicks=d.date===day(4)?960:d.sid.endsWith('0')?(d.date<day(4)?200:240):
      d.sid.endsWith('1')?(d.date<day(4)?210:220):100;
  }
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(7))});
  const [decision,action]=await h.capture();
  await run(h,0);
  await h.save(row);
  await concurrentReviewPasses(t,h);
  const signed=h.sql('SELECT event_id id,evidence FROM project_review_events');
  assert.equal(signed.length,1);
  const original=JSON.parse(signed[0].evidence);
  assert.doesNotMatch(signed[0].evidence,/fixture-sid|先不放量|owner|样例策略|实验 1/);
  assert.deepEqual(original.draft.comparisons.map(c=>[c.reference,c.effect,c.relative]),[[25,-3,-12],[14,-4,-4/14*100]]);
  assert.equal(h.sql('SELECT count(*) n FROM project_memory')[0].n,2);
  assert.equal(h.sql('SELECT count(*) n FROM project_analysis')[0].n,0);
  assert.equal(h.sql("SELECT payload->'$.projectDocs' docs FROM workspace_records WHERE collection='demands'")[0].docs,null);
  h.restart();
  const before=h.sql('SELECT total_changes() n')[0].n;
  const {items:[item]}=await json(h.call(feed));
  assert.equal(item.hasDraft,true);
  assert.equal(item.evidence.draft,undefined);
  const summary=await json(h.call(feed+'&summary=projects'));
  assert.doesNotMatch(JSON.stringify(summary),/draft|comparisons|先不放量|memory/);
  assert.doesNotMatch(JSON.stringify(await h.review()),/draft|relative|fixture-sid/);
  const answer=await json(h.call(read(item.eventId)));
  assert.equal(answer.state,'current');
  const {basis,body}=answer.trigger;
  assert.match(body,/相对净变化 -12\.00%/);
  assert.match(body,/净变化 -3\.00 个百分点/);
  assert.match(body,/未核实平行趋势/);
  assert.match(body,/实验 1 对比 对照/);
  assert.equal(basis.last,day(7));
  assert.equal(ProjectDocs.retained(basis,body),basis);
  assert.equal(ProjectDocs.retained(basis,body.replace('25.00','23.00')),undefined);
  assert.deepEqual([...ProjectDocs.localLinks(body)],[action,decision].map(n=>'#projects/1/memory/'+n.id+'/v1'));
  assert.equal(h.sql('SELECT total_changes() n')[0].n,before);
  await h.save({...row,title:'只改标题'});
  assert.deepEqual((await json(h.call(read(item.eventId)))).trigger,answer.trigger);
  await run(h,0);
});

test('same-period correction, missing denominator and a later release never relabel the trigger',async t=>{
  const h=reviewHost(t),row=experiment({did:false,metric:'cpa'});
  for(const d of row.sidDaily)d.spend=d.sid.endsWith('0')?0:44;
  await h.save(row);const [decision,action]=await h.capture('先不放量，等够三天再看');
  await run(h,1);
  const {event_id:id,evidence}=h.sql('SELECT event_id,evidence FROM project_review_events')[0];
  const page=async()=>json(h.call(read(id)));
  const {trigger:original}=await page();
  assert.match(original.body,/对照 0.00 元 → 实验 22.00 元/);
  assert.match(original.body,/不算涨幅/);
  assert.doesNotMatch(original.body,/Infinity|NaN|等够三天/);
  assert.match(original.body,/有效 CPA/);
  row.sidDaily.find(d=>d.date===day(6)&&d.sid.endsWith('1')).spend=56;
  await h.save(row);
  const {trigger,updated,state}=await page();
  assert.equal(state,'updated');
  assert.equal(trigger.basis.key,original.basis.key);
  assert.match(trigger.body,/22.00 元/);
  assert.match(updated.body,/24.00 元/);
  assert.notEqual(updated.basis.key,trigger.basis.key);
  row.sidDaily.find(d=>d.date===day(7)&&d.sid.endsWith('1')).deep=0;
  await h.save(row);
  const historical=await page();
  assert.equal(historical.state,'historical');
  assert.equal(historical.updated,null);
  assert.match(historical.reason,/配对|主指标/);
  await run(h,0);
  assert.equal(h.sql('SELECT evidence FROM project_review_events')[0].evidence,evidence);
  await h.command({op:'withdraw',id:decision.id,baseVersion:1});
  assert.doesNotMatch((await page()).trigger.body,new RegExp(decision.id));
  await h.command({op:'withdraw',id:action.id,baseVersion:1});
  await json(h.call(read(id)),404);
});

test('draft reads recheck the principal, company, segment and policy even when an event ID is known',async t=>{
  const actor={issuer:'company-sso',subject:'pm'};
  const h=reviewHost(t,{actor,env:{FLOWDESK_PROXY_KEY:'test'}}),peer={issuer:actor.issuer,subject:'peer'};
  reviewRoster(h,[actor,peer]);
  await h.save(experiment());await h.capture(sentence);await run(h,1);
  const id=h.sql('SELECT event_id id FROM project_review_events')[0].id;
  for(const suffix of ['&summary=projects','&before=3','&draft='+id])await json(h.call(read(id)+suffix),400);
  await json(h.call(read(id).replace('id=1','id=2')),404);
  await json(h.call(read(id).replace('&id=1','')),400);
  await json(h.call(read(id),null,peer),404);
  await json(h.call(read(id),null,actor,'west'),403);
  await json(h.call(read(id),{op:'approve'}),400);
  await h.save({...experiment(),analysisMetric:'deep'});
  await json(h.call(read(id)),404);
  await h.save(experiment());await json(h.call(read(id)));
  h.env.FLOWDESK_REVIEW_INTERVAL_MS=0;
  await json(h.call(read(id)),403);
  delete h.env.FLOWDESK_REVIEW_INTERVAL_MS;
  reviewRoster(h,[peer]);
  await json(h.call(read(id)),403);
});

test('legacy receipt remains readable and does not borrow a draft from newer data',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());await h.capture();await run(h,1);
  h.db.batch([h.db.prepare("UPDATE project_review_events SET evidence=json_remove(evidence,'$.draft')")]);
  const [e]=(await json(h.call(feed))).items;
  assert.equal(e.hasDraft,undefined);
  assert.equal(e.evidence.coverage.pairedDays,3);
  await json(h.call(read(e.eventId)),404);
});
