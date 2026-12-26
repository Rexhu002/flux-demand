import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,json,day} from './review-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';

const feed='/api/project-memory?view=reviews';
const focus=globalThis.ProjectFocus;
const simple='等干预后满三个完整日再提醒我复核';
const compound='等有效线索去重通过且干预后满三个完整日再提醒我复核';
const sentence=action=>'先不放量，'+action;
async function tick(h,n,created=0){
  const stats=await tickProjectReviews(h.db,h.env,n?Date.parse(day(n)+'T00:00:01+08:00'):Date.now());
  assert.equal(stats.errors,0);assert.equal(stats.created,created);
}
test('compound waits retain both clauses regardless of order, punctuation or labels; no threshold-only event',async t=>{
  const h=reviewHost(t),row=experiment();
  await h.save(row);
  const cases=[
    [compound,/有效线索去重/],
    ['等干预后满三个完整日且有效线索去重通过再提醒我复核',/有效线索去重/],
    ['等研发确认且干预后满三个完整日再提醒我复核',/研发确认/],
    ['等干预后满三个完整日且研发确认后再提醒我复核',/研发确认/],
    ['等研发确认，干预后满三个完整日再提醒我复核',/研发确认/],
    ['等干预后连续满三个完整日再提醒我复核',/连续/],
    ['等干预后满三个完整日或研发确认后再提醒我复核',/人工/],
    ['等有效线索去重通过且研发确认且干预后满三个完整日再提醒我复核',/去重.*研发确认/]
  ];
  for(const [text,why] of cases){
    const [,action]=await h.capture(sentence(text));
    assert.equal(action.text,text);
    const rule=focus.waitRule(text);
    assert.equal(rule.manual,true,text);
    assert.match(focus.waitHint(rule),why);
    assert.equal(focus.analysisWatch([{kind:'decision',text:'先不放量'},action]),false);
  }
  await tick(h,7);await tick(h,8);h.restart();await tick(h,9);
  const review=await h.review();
  assert.equal(review.coverage.pairedDays,3);
  assert.equal(review.checks.length,cases.length);
  for(const [i,c] of [...review.checks].reverse().entries()){
    assert.equal(c.status,'manual');assert.match(c.message,cases[i][1]);
    assert.match(c.message,/人工/);assert.doesNotMatch(c.message,/达到|已满足/);
    assert.ok(c.decision);
  }
  const check=review.checks.at(-1);
  assert.match(check.message,/3\/3 天/);
  assert.match(check.message,/待核实/);
  assert.doesNotMatch(JSON.stringify(review),/先不放量|提醒我复核|fixture-sid|watchKey/);
  assert.deepEqual((await json(h.call(feed))).items,[]);
  await h.save({...row,title:'仅改标题'});assert.equal((await h.review()).checks.at(-1).status,'manual');
  await h.save({...row,analysisMetric:'deep'});assert.equal((await h.review()).checks.at(-1).status,'paused');
  await tick(h);
});

test('explicit refusals stay in the journal without day, analysis-change or local action reminders',async t=>{
  const h=reviewHost(t),row=experiment();
  await h.save(row);
  for(const text of ['等干预后满三个完整日不用提醒我','等干预后满三个完整日，不要再提醒我','等干预后满三个完整日无需提醒我复核']){
    const [decision,action]=await h.capture(sentence(text));
    assert.equal(action.text,text);
    assert.equal(action.watchKey,undefined);
    assert.equal(focus.waitRule(text),null);
    assert.equal(focus.analysisWatch([decision,action]),false);
    const local=focus.projectNotes([{...action,mine:true}],{segment:1});
    assert.deepEqual(focus.detect({row,stage:{number:1},notes:local.items}),[]);
  }
  await tick(h,8);assert.deepEqual((await h.review()).checks,[]);
});

test('unrecognized prerequisites cannot be stripped from the front, rear or a data-completeness rule',()=>{
  for(const text of [
    '等上游口径签字且数据齐全后再复核','等数据齐全且上游口径签字后再复核',
    '等研发确认，等够三天再看','等数据齐全且干预后满三个完整日并得到批准再复核',
    '等只有详情页的干预后满三个完整日再提醒我','等干预后满三个完整日之后再等七天再看',
    '等不需要研发确认且干预后满三个完整日再复核','假设口径签字通过，等够三天再看',
    '等先通过其他两个关卡再等满三个完整日再提醒我','等我同意后满3个完整日再提醒我',
    '等连续三个完整日再提醒我复核','等干预后满三个完整日和我的手动验收完成才提醒我复核'
  ]){
    const rule=focus.waitRule(text);
    assert.equal(rule?.manual,true,text);
    const view=focus.condition({text,rule,segment:1},1,{segment:1,method:'did',comparable:true,pairedDays:9,
      pairedThrough:day(10),incomplete:false,baselineDays:3,expected:{pre:3,post:9}});
    assert.ok(!view?.met,text);
    assert.match(view.message,/人工/);
  }
});

test('phase and data gaps remain visible in compound progress and recognized simple requests still fire once',async t=>{
  const h=reviewHost(t);
  const row=experiment({arms:3,places:['卡片','列表']});
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(2))});
  await h.capture(sentence(compound));
  await h.capture(sentence(simple));
  await tick(h,8);
  let review=await h.review();
  assert.match(review.checks[1].message,/基线.*2\/3/);
  assert.match(review.checks[1].message,/2025-01-02/);
  assert.match(review.checks[1].message,/去重/);
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(7)||d.placement!=='列表')});
  await tick(h,8);review=await h.review();
  assert.match(review.checks[1].message,/2\/3/);
  assert.match(review.checks[1].message,/配对|版位/);
  assert.match(review.checks[1].message,/2025-01-07.*列表/);
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(7)||d.sid!=='fixture-sid-2')});
  await tick(h,8);review=await h.review();
  assert.match(review.checks[0].message,/2025-01-07.*实验组 2/);
  assert.doesNotMatch(JSON.stringify(review),/fixture-sid/);
  await h.save(row);
  await tick(h,7);await tick(h,8,1);h.restart();await tick(h,9);
  const {items}=await json(h.call(feed));
  assert.equal(items.length,1);assert.equal(items[0].note.text,simple);
});

test('legacy events which omitted a prerequisite remain auditable without claiming their rule is met',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());
  const [,action]=await h.capture(sentence(simple));
  await tick(h,8,1);
  // Simulate a pre-upgrade record whose timing parser silently discarded a prerequisite.
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_set(payload,'$.text',?) WHERE thread=?")
    .bind(compound,action.id)]);
  const read=async()=>(await json(h.call(feed))).items[0];
  const before=h.sql('SELECT * FROM project_review_events');
  const event=await read();
  assert.equal(event.recheckRequired,true);
  assert.equal(event.note.text,compound);
  assert.equal(event.evidence.coverage.pairedDays,3);
  assert.equal((await h.review()).checks[0].status,'manual');
  await tick(h,9);h.restart();await tick(h);
  assert.deepEqual(h.sql('SELECT * FROM project_review_events'),before);
  await json(h.call(feed,{op:'ignore',eventId:event.eventId,version:event.version}));
  assert.equal((await read()).disposition,'ignored');
  assert.equal((await json(h.call(feed+'&summary=1'))).pending,0);
  await h.command({op:'withdraw',id:action.id,baseVersion:action.version});
  assert.deepEqual((await json(h.call(feed))).items,[]);
});

test('a historical bound but unevaluated compound rule is rechecked, never grandfathered as automatic',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());
  const [,action]=await h.capture(sentence(simple));
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_set(payload,'$.text',?) WHERE thread=?")
    .bind(compound,action.id)]);
  await tick(h,8);h.restart();await tick(h);
  assert.deepEqual((await json(h.call(feed))).items,[]);
});

test('a prerequisite separated into the accompanying decision cannot be skipped, including an older capture',async t=>{
  const h=reviewHost(t);
  await h.save(experiment());
  const detached='先不放量，等研发确认';
  const parts=[{kind:'decision',text:detached},{kind:'action',text:simple}];
  const {items:[,action]}=await h.command({op:'capture',parts});
  assert.equal(action.watchSilent,true);
  await tick(h,8);
  // A legacy split attached “等研发确认” to the decision and kept only a
  // day rule in the action. A same-capture guard is needed on every read.
  const [decision]=await h.capture(sentence(simple));
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_set(payload,'$.text',?) WHERE thread=?")
    .bind(detached,decision.id)]);
  const review=await h.review();
  assert.equal(review.checks[0].status,'manual');
  assert.match(review.checks[0].message,/同次决定/);
  assert.doesNotMatch(JSON.stringify(review),/先不放量|研发确认/);
  await tick(h,8);
  assert.equal((await json(h.call(feed))).items.length,0);
});
