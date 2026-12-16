import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const today='2026-11-30',yesterday='2026-11-29',now=Date.parse(today+'T09:00:00+08:00');
const records=[
  {id:1,title:'推荐流底价',owner:'李明',state:'实验中',expEnd:yesterday},
  {id:2,title:'素材回传',owner:'陈青',state:'实验中'},
  {id:3,title:'消息广告',owner:'李明',state:'待排期'},
  {id:4,title:'比例校准',owner:'李明',state:'实验中'},
  {id:5,title:'已归档实验',owner:'陈青',state:'实验中',archived:true},
];

function workspace(){
  const ctx=vm.createContext({
    document:{addEventListener(){}},window:{addEventListener(){}}, rows:records,
    esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    runNumber:()=>2,byPoolRank:(a,b)=>a.id-b.id,allSegments:()=>[{number:2}],
    reportToday:()=>today,revDay:()=>yesterday,groupNumber:String,companyProfile:{metricLabel:'消耗'},
    yesterdayEvidence:rows=>rows.filter(r=>[2,4].includes(r.id)).map(r=>({
      id:r.id,date:yesterday,segment:2,sid:'T'+r.id,controlSid:'A',placement:'推荐',armName:'新方案',
      state:r.id===2?'零消耗':'待出数',reason:r.id===2?'核对消耗回传':'数据源标记分区延迟',
    })),
  });
  for(const name of ['home','assistant']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name+'.js'});
  }
  ctx.current=(saved=[],owner='')=>ctx.assistantInbox(records,saved,owner,today,now);
  return ctx;
}

test('home shows two priority actions, expandable remaining items, and a stable standup entry',()=>{
  const ctx=workspace(),items=ctx.current(),entries=ctx.homeInboxEntries(items,records);
  const html=ctx.homeInboxCard(entries,today,'');
  const [visible,overflow]=html.split('<details');
  assert.equal((visible.match(/<li>/g)||[]).length,2);
  assert.match(visible,/今日待处理 <small>4 项/);
  assert.match(visible,/data-standup-open>日会草稿/);
  assert.match(visible,/SID A \/ T2/);
  assert.match(visible,/data-experiment-link="2" data-run="2" data-control-sid="A" data-sid="T2" data-placement="推荐"/);
  assert.match(visible,/data-recovery-action data-experiment-settings="1"/);
  assert.match(overflow,/data-home-schedule="3"/);
  assert.match(overflow,/其余 2 项/);
  assert.match(overflow,/分区延迟/);
  ctx.assistantCurrent=()=>items;
  assert.deepEqual(Array.from(ctx.homeStandupDemandIds()),[2,1,3]);
});

test('assistant status, owner scope, archived rows and orphan reminders do not leak into the home list',()=>{
  const ctx=workspace(),initial=ctx.current();
  const done={...initial.find(i=>i.demandId===1),status:'done'};
  const later={...initial.find(i=>i.demandId===3),snoozeUntil:'2026-12-01T09:00:00+08:00'};
  const items=ctx.current([done,later],'李明');
  const orphan={kind:'date',demandId:999,bucket:'today',title:'其他工作区的需求'};
  const archived={...orphan,demandId:5};
  const entries=ctx.homeInboxEntries([...items,orphan,archived],records);
  assert.deepEqual(Array.from(entries,e=>e.row.id),[4]);
  assert.match(ctx.homeInboxCard(entries,today,'李明'),/关注 李明/);
  const free={kind:'date',bucket:'today',title:'确认<目标>',owner:'李明'};
  const single=ctx.homeInboxCard(ctx.homeInboxEntries([free],records),today,'');
  assert.match(single,/确认&lt;目标>/);
  assert.match(single,/data-home-assistant data-nav="工作助理" aria-label=/);
  assert.doesNotMatch(single,/<details/);
  const empty=ctx.homeInboxCard([],today,'');
  assert.match(empty,/暂无待处理事项/);
  assert.match(empty,/data-standup-open/);
  assert.doesNotMatch(empty,/<ol|<details/);
});

test('home shows the due time and trigger together and links the exact reminder',()=>{
  const ctx=workspace();
  const item={key:'personal/"review"',kind:'date',demandId:1,owner:'李明',bucket:'today',
    title:'联系实验负责人',when:'2026-11-30 09:00',reason:'确认本轮回收口径'};
  const html=ctx.homeInboxCard(ctx.homeInboxEntries([item],records),today,'');
  assert.match(html,/data-home-as-key="personal\/&quot;review&quot;"/);
  assert.match(html,/2026-11-30 09:00 · 确认本轮回收口径/);
  assert.match(html,/推荐流底价/);
  assert.match(html,/data-id="1"/);
});

test('opening an exact reminder follows its latest bucket and reveals collapsed items',()=>{
  const ctx=workspace(),key='rule/["A","B"]',opened=[];
  const details={tagName:'DETAILS',open:false},item={dataset:{assistantItemKey:key},parentElement:details,
    focus(){opened.push('focus')},scrollIntoView(){opened.push('scroll')}};
  ctx.view={nav:'工作助理'};
  ctx.assistantCurrent=()=>[{key,bucket:'waiting'}];
  ctx.requestAnimationFrame=fn=>fn();
  ctx.document.querySelectorAll=()=>[{dataset:{assistantItemKey:'another'}},item];
  ctx.homeOpenReminder(key);
  assert.equal(vm.runInContext('assistantView.tab',ctx),'waiting');
  assert.equal(details.open,true);
  assert.deepEqual(opened,['focus','scroll']);
  ctx.toast=message=>opened.push(message);
  ctx.homeOpenReminder('removed');
  assert.match(opened.at(-1),/状态已变化/);
  ctx.homeOpenReminder(undefined);
  assert.equal(vm.runInContext('assistantView.tab',ctx),'today');
});

test('explicit focus wins over automatic priority and includes open items awaiting a review',()=>{
  const ctx=workspace();
  const focus=(demandId,date,overrides={})=>({key:'saved/'+demandId,title:'核对需求 '+demandId,demandId,
    focusDate:date,kind:'date',status:'open',bucket:'waiting',...overrides});
  const entries=ctx.homeInboxEntries([
    ...ctx.current(),focus(3,today,{followups:[{at:today+'T08:30:00+08:00',note:'工程师已收到样例'}],reviewAt:today+'T16:30:00+08:00'}),
    focus(4,today,{bucket:'handled',status:'done'}),focus(1,yesterday),focus(5,today),focus(999,today)
  ],records,today);
  assert.deepEqual(Array.from(ctx.homeStandupDemandIds(entries)),[3]);
  const [first,more]=ctx.homeInboxCard(entries,today,'').split('<details');
  assert.match(first,/今天跟进 <small>1 项/);
  assert.match(first,/工程师已收到样例/);assert.match(first,/复查 2026-11-30 16:30/);
  assert.match(more,/其他待处理/);
  assert.match(first,/data-home-as-key="saved\/3"/);
  assert.doesNotMatch(first,/核对需求 (?:1|4|5|999)</);
});

function projects(){
  const ctx=workspace();
  Object.assign(ctx,{companyId:'default',assignmentDisplay:String,demandOwnerText:row=>row.owner,feedbackRecords:()=>[],
    demandReferences:r=>r.reportReferences||[],referenceState:r=>r.state||'open',workspaceState:{access:{}},
    referenceStatusNames:{done:'已完成'},safeHttpUrl:s=>s,activeSegment:r=>({...r,number:2}),
    referenceBrief:r=>r.lines[0],referenceText:r=>r.lines[0],referenceLink:()=>'#review',reportShareLink:s=>s,
    canRecordExperiment:()=>true,hasLinkedExperiment:()=>false});
  vm.runInContext(readFileSync(new URL('../dist/project-progress.js',import.meta.url),'utf8'),ctx);
  return {ctx,...vm.runInContext('projectProgress',ctx)};
}
test('an in-flight project appears once with its earliest deadline, optional materials and direct actions, independently of the personal assistant',()=>{
  const {list,copyText,detail}=projects();
  const action={id:'x',segment:2,at:today,review:'2026-12-12',action:'核对策略',owner:'组员',date:today,lines:['引用快照']};
  const a={...records[0],reportReferences:[action]};
  const b={...records[1],reportReferences:[{...action,review:today}, {...action,review:yesterday,state:'done'}]};
  const c={...records[2],reportReferences:[{...action,review:yesterday}],visibility:'private'};
  const notes=[{id:'N',demandId:b.id,dueDate:'2026-11-21',text:'核对延迟'}, {demandId:b.id,text:'忽略',status:'已处理'},
    {demandId:c.id,text:'不引入私密跟进'}];
  const rows=[a,b,c,records[4],{...records[3],state:'已结束'}];
  const original=structuredClone({rows,notes});
  const ordered=list(rows,notes,today);
  assert.deepEqual(Array.from(ordered,p=>p.row.id),[2,1,3]);
  assert.equal(ordered[0].lead.feedback.id,'N');
  assert.equal(ordered[0].recorded.length,2);
  assert.equal(ordered[1].lead.date,yesterday);
  assert.equal(ordered[1].recorded.length,1);
  assert.equal(ordered[2].recorded.length,0);
  assert.equal(ordered[2].refs.length,0);
  assert.equal(copyText(c),'');
  assert.doesNotMatch(detail(c),/data-copy-project|核对策略|引用快照/);
  assert.match(detail(a),/data-edit-reference="x".*引用快照/s);
  assert.match(copyText(a),/核对策略\n最近引用快照.*引用快照.*核对原引用/s);
  assert.doesNotMatch(copyText(a),/PRD|已填目标/);
  assert.match(copyText({...a,prdUrl:'https://example.org/brief'}),/PRD 链接（未读取正文）/);
  assert.deepEqual({rows,notes},original);
});
test('standalone follow-ups do not masquerade as citations, and a read-only page cannot copy project data',()=>{
  const {ctx,copyText,detail}=projects();
  const row={...records[0],reportReferences:[{id:'R',at:today,date:today,segment:2,action:'<核对>',state:'done',lines:[]}]};
  const html=detail(row);
  assert.match(html,/独立跟进.*&lt;核对>/s);
  assert.doesNotMatch(html,/data-open-reference|1 条引用/);
  assert.doesNotMatch(copyText(row),/最近引用快照/);
  for(const permission of ['publicReadOnly','restricted']){
    ctx.workspaceState.access={[permission]:true};
    assert.doesNotMatch(detail(row),/data-copy-project/);
    assert.equal(copyText(row),'');
  }
});
