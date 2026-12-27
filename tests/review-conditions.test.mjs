import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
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

// Run the actual browser projection and local questions against the same
// authorized request handler. No browser storage, network or extra timer.
async function attention(h,row){
  const stage=FlowExperimentCore.stage(row,'cost',day(8));
  const snapshot={...focus.reviewSnapshot({row,stage,run:FlowExperimentCore.workspace(stage),method:'did',
    metric:'cost',source:'workspace'}),overviewKey:'demo',lines:['实验概览']};
  const batch=async()=>(await json(h.call('/api/project-memory?view=attention&ids=1'))).projects;
  const {version}=await json(h.call('/api/project-memory?id=1'));
  const ui={demoMode:false,rows:[row],companyId:'default',location:{origin:'https://flowdesk.example'},URL,URLSearchParams,
    // The personal review board listens for visibility changes to expire navigation hints.
    document:Object.assign(new EventTarget(),{hidden:false}),
    workspaceState:{access:{managementRole:'superadmin',demandVersions:{1:version}}},
    ProjectSpace:{userKey:()=>'fixture',read:()=>[]},ProjectFocus:focus,FlowMemory,FlowMemoryStore:{attention:batch},
    projectProgress:{active:()=>true,one:()=>({row,recorded:[]})},ProjectInbox:{canTalk:()=>false,topicsUnavailable:()=>false},
    ProjectIntake:{topic:()=>null},ProjectWriter:{cardSnapshot:()=>snapshot,docs:()=>[]},
    activeSegment:()=>stage,hasLinkedExperiment:()=>true,reportToday:()=>day(8),experimentMetricSpec:()=>({label:'消耗'}),
    fetch:u=>h.call(u.pathname+u.search)};
  for(const name of ['project-reviews','project-attention'])
    runInNewContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ui);
  ui.cues=async()=>focus.detect({row,stage,snapshot,notes:(await batch())[0].items,today:day(8)});
  return ui;
}

test('turning off delivery never recreates ignored or qualified watches from browser day counts',async t=>{
  const h=reviewHost(t),row=experiment();
  await h.save(row);
  const [decision,qualified]=await h.capture(sentence(simple));
  const [,normal]=await h.capture(sentence(simple));
  await tick(h,8,2);
  // 799efa1 could leave the other prerequisite in the decision. No part of
  // the current note, event or disposition may be rewritten on an upgrade.
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_set(payload,'$.text',?) WHERE thread=?")
    .bind('先不放量，等研发确认',decision.id)]);
  const event=(await json(h.call(feed))).items.find(r=>r.note.id===normal.id);
  await json(h.call(feed,{op:'ignore',eventId:event.eventId,version:event.version}));
  const persisted=h.sql('SELECT * FROM project_review_events');
  h.env.FLOWDESK_REVIEW_INTERVAL_MS='0';h.restart();
  const ui=await attention(h,row);
  const list=await ui.ProjectReviews.list(row),local=await ui.cues();
  assert.equal(list.enabled,false);
  const bound=i=>[normal.id,qualified.id].includes(i.note?.id);
  assert.equal(ui.ProjectReviews.merge(local,list,()=>true).filter(bound).length,0);
  assert.doesNotMatch(JSON.stringify(await ui.ProjectAttention.reply(row)),/可复核|达到 3 天/);
  const progress=async()=>ui.ProjectAttention.reply(row,'还差几天能复核');
  const reply=await progress();
  assert.match(reply.lines.find(i=>i.source.id===qualified.id).title,/同次决定.*人工/);
  assert.match(reply.lines.find(i=>i.source.id===normal.id).title,/达到 3 天/);
  assert.match(reply.notice,/未启用|停用/);
  const send=ui.fetch;
  ui.fetch=()=>{throw Error('isolated read failed');};
  const failed=await progress();
  assert.doesNotMatch(JSON.stringify(failed),/达到 3 天|已配对齐全/);
  assert.match(JSON.stringify(failed),/人工|未能核对/);
  ui.demoMode=true;
  assert.ok(ui.ProjectReviews.merge(local,list,()=>true).some(bound));
  assert.match(JSON.stringify(await progress()),/达到 3 天/);
  ui.demoMode=false;ui.fetch=send;
  delete h.env.FLOWDESK_REVIEW_INTERVAL_MS;
  const active=ui.ProjectReviews.merge(local,await ui.ProjectReviews.list(row),()=>true);
  assert.equal(active.filter(bound).length,2);
  assert.equal(active.find(i=>i.note?.id===qualified.id).receipt.recheckRequired,true);
  assert.equal(active.find(i=>i.note?.id===normal.id).receipt.disposition,'ignored');
  await tick(h,9);
  assert.deepEqual(h.sql('SELECT * FROM project_review_events'),persisted);
});

test('legacy external previews allow a manual cue only after a full enabled read with no receipt',async t=>{
  const h=reviewHost(t),row=experiment();
  await h.save(row);
  const {item:watch}=await h.command({op:'add',kind:'hypothesis',text:'我怀疑消耗变化来自新品。等数据齐全后再复核。'});
  const ui=await attention(h,row),bound=(await ui.cues()).find(i=>i.note?.id===watch.id);
  assert.ok(bound.note.watchKey);
  const preview={...bound,snapshot:{...bound.snapshot,source:'external',watchSource:undefined}};
  const merge=(feed,item=preview)=>ui.ProjectReviews.merge([item],feed,()=>true);
  const enabled=await ui.ProjectReviews.list(row);
  assert.equal(merge(enabled,bound).length,0);
  const identified={...preview,snapshot:{...preview.snapshot,watchSource:'external:registered'}};
  assert.equal(merge(enabled,identified).length,0,'identified sources still require a receipt');
  assert.equal(merge({enabled:true,items:[]}).length,0,'pending read');
  assert.equal(merge({enabled:true,items:[],error:true}).length,0,'failed read');
  assert.equal(merge(await ui.ProjectReviews.list(row,undefined,true)).length,0,'summary only');
  assert.equal(merge({enabled:false,items:[]}).length,0,'delivery disabled');
  const cues=merge(enabled);
  assert.equal(cues.length,1);
  assert.match(cues[0].title,/人工核对.*新品/);
  assert.doesNotMatch(cues[0].reason+cues[0].brief,/可复核|达到|已配对齐全/);
  await tick(h,8,1);
  const [event]=(await json(h.call(feed))).items;
  await json(h.call(feed,{op:'ignore',eventId:event.eventId,version:event.version}));
  const existing=merge(await ui.ProjectReviews.list(row));
  assert.equal(existing.length,1);
  assert.equal(existing[0].receipt.disposition,'ignored');
});

test('disabled delivery keeps old unbound manual cues, unrelated tasks and demo-only reminders',async t=>{
  const h=reviewHost(t,{env:{FLOWDESK_REVIEW_INTERVAL_MS:'0'}}),row=experiment();
  await h.save(row);
  const add=async(kind,text)=>(await h.command({op:'add',kind,text})).item;
  const old=await add('action',simple),task=await add('action','周五检查数据');
  const watch=await add('hypothesis','我怀疑素材影响，等干预后满三个完整日再复核');
  h.db.batch([h.db.prepare("UPDATE project_memory SET payload=json_remove(payload,'$.watchKey','$.watchMetric','$.watchSource') WHERE thread=?")
    .bind(old.id)]);
  const ui=await attention(h,row),local=await ui.cues(),list=await ui.ProjectReviews.list(row);
  const combined=ui.ProjectReviews.merge(local,list,()=>true);
  assert.ok(combined.some(i=>i.note?.id===task.id));
  assert.ok(!combined.some(i=>i.note?.id===watch.id));
  const manual=combined.find(i=>i.note?.id===old.id);
  assert.match(manual.title,/人工/);
  assert.doesNotMatch(manual.title+manual.reason+manual.brief,/可复核|达到 3 天/);
  assert.match((await ui.ProjectAttention.reply(row,'本段复核条件')).lines.find(i=>i.source.id===old.id).title,/人工/);
  ui.demoMode=true;
  assert.ok(ui.ProjectReviews.merge(local,list,()=>true).some(i=>i.note?.id===watch.id));
});
