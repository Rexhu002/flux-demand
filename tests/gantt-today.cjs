// Run with node tests/gantt-today.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '../dist', name), 'utf8');
const source = read('china-calendar.js') + '\n' + read('workflow.js');

for (const [instant, date, kind, weekday, marker, label] of [
  ['2026-11-19T16:00:00Z', '2026-11-20', 'workday', '五', '五', '工作日'],
  ['2026-11-20T16:00:00Z', '2026-11-21', 'weekend', '六', '六', '周末'],
  ['2026-09-30T16:00:00Z', '2026-10-01', 'holiday', '四', '休', '国庆节 · 放假'],
  ['2026-10-09T16:00:00Z', '2026-10-10', 'makeup', '六', '班', '国庆节 · 调休上班']
]) {
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
  }
  const html = vm.runInNewContext(source + '\nganttView([])', {Date:Clock, document:{addEventListener(){}}, esc:String, icon:()=>''});
  const tick = html.match(/<span class="gday [^"]*gtoday"[^>]*>[\s\S]*?<\/span>/g);
  assert.equal(tick?.length, 1);
  assert.ok(tick[0].includes('class="gday ' + kind + ' gtoday" aria-current="date"'));
  assert.ok(tick[0].includes('今天 · ' + date + ' 星期' + weekday + ' · ' + label));
  assert.ok(tick[0].includes('<small>' + marker + '</small>'));
  assert.ok(html.includes('今天 ' + date.slice(5).replace('-', '/') + ' 周' + weekday + ' · ' + label));
  assert.ok(tick[0].includes('<b class="gdate-current">'+Number(date.slice(-2))+'</b>'));
  assert.ok(html.includes('data-has-today style="--today-index:'+(new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7))-1,0)).getUTCDate()+Number(date.slice(-2))-1)+';'));
  const other=vm.runInNewContext(source+"\nganttView([],{monthKey:'2027-02'})",{Date:Clock,document:{addEventListener(){}},esc:String,icon:()=>''});
  assert.doesNotMatch(other,/data-has-today|aria-current="date"|gdate-current/);
  if (date === '2026-11-20') assert.ok(html.includes('11 月 21 个工作日'));
}
// Keep the date cell's holiday or makeup-day background visible around the numeral.
for (const rule of read('style.css').matchAll(/[^{}]*\.gtoday\s*\{([^{}]*)\}/g)){
  assert.doesNotMatch(rule[1],/background/);
}
console.log('PASS Shanghai dates, November workdays, distinct today marker and retained holiday types');

const context=vm.createContext({document:{addEventListener(){}}, esc:String, icon:()=>''});
vm.runInContext(source,context);
context.records=[
  {id:1,title:'并行开发与观察',planStart:'2026-11-03',planEnd:'2026-11-08',expStart:'2026-11-07',expEnd:'2026-11-15',demandEnd:'2026-11-15'},
  {id:2,title:'待排期'}
];
const render=()=>vm.runInContext("ganttMonth='2026-11';ganttView(records)",context);
let html=render();
assert.ok(html.indexOf('class="unscheduled"')>html.indexOf('class="gscroll"'));
assert.doesNotMatch(html,/<details class="unscheduled"/);
assert.match(html,/data-track="dev"[^>]+grid-row:1;grid-column:34 \/ 40/);
assert.match(html,/data-track="exp"[^>]+grid-row:2;grid-column:38 \/ 47/);
assert.match(html,/data-track="end"[^>]+grid-row:1;grid-column:46 \/ 47/);
assert.match(html,/class="backlog-card" data-id="2"/);
console.log('PASS overlapping phases, reuse of released lanes and expanded backlog after the timeline');

const slot = (id,rank,start,end=start) => ({
  id,rank,title:'需求 '+id,planStart:start,planEnd:end,updated:'2026-11-01'
});
context.records = [slot(8,2,'2026-11-05'),slot(6,1,'2026-11-02'),slot(3,2,'2026-11-07'),slot(1,undefined,'2026-11-06')];
const rowOrder = () => [...render().matchAll(/class="gname" data-id="(\d+)"/g)].map(match=>Number(match[1]));
assert.deepEqual(rowOrder(),[6,3,8,1]);
Object.assign(context.records[1],{planStart:'2026-11-19',planEnd:'2026-11-19',updated:'2026-11-20'});
context.records.reverse();
assert.deepEqual(rowOrder(),[6,3,8,1]);
console.log('PASS stable Gantt rows across date changes, duplicate ranks and unranked records');

context.records=[
  {...slot(1,1,'2026-11-04'),demandEnd:'2026-11-05'},
  {id:2,title:'无研发排期',rank:2},
  {...slot(3,3,'2026-11-06'),archived:true}
];
html=render();
assert.doesNotMatch(html,/data-create-node|gstage-picker|添加排期/);
const backlog = html.match(/<section class="unscheduled"[^>]*>[\s\S]*?<\/section>/)[0];
assert.match(backlog,/<button type="button" class="backlog-card" data-id="2" data-rank-target="2" title="无研发排期">无研发排期<\/button>/);
assert.doesNotMatch(backlog,/data-create-node|data-person-field|data-rank-row|backlog-grip|gnode-tools/);
assert.match(html,/data-clear-period="dev" data-demand="1"/);
assert.doesNotMatch(html,/data-clear-period="[^"]+" data-demand="3"|data-rank-row="3"|data-create-node="(?:exp|end)" data-owner="3"/);
console.log('PASS title-only draggable backlog, scheduled nodes and archived restrictions');

assert.deepEqual([...html.matchAll(/data-legend-node="([^"]+)"[^>]+>([^<]+)</g)].map(m=>[m[1],m[2]]),[
  ['product','产品方案设计'],['technical','技术/设计方案产出'],['waiting','待排期'],['dev','开发中'],
  ['exp','实验中'],['end','已结束'],['pause','暂停']
]);
// The September overlap determines the lane even when only its October tail is loaded.
context.records=[
  {id:1,rank:1,title:'跨月重叠',planStart:'2026-09-01',planEnd:'2026-09-30',expStart:'2026-09-15',expEnd:'2026-11-10'},
  {id:2,rank:2,title:'远期需求',demandEnd:'2027-03-01'}
];
for(const monthKey of ['2026-10','2026-11','2026-12']){
  for(const readOnly of [false,true]){
    const view=vm.runInContext('ganttView(records,'+JSON.stringify({monthKey,readOnly})+')',context);
    assert.equal((view.match(/class="grow gtask"/g)||[]).length,2);
    assert.ok(view.indexOf('跨月重叠')<view.indexOf('远期需求'));
    assert.match(view,/--lanes:2/);
    assert.match(view,/class="gbar exp"[^>]*?grid-row:2/);
  }
}
context.records=[{id:1,title:'仅有实验回收',collected:'2026-11-05'}];
assert.doesNotMatch(render(),/data-track="end"/);

context.demoMode=false;
context.workspaceState={access:{assignmentPeople:[{id:'pm-1',label:'产品甲'}]}};
context.records=[{...slot(5,1,'2026-11-03'),owner:'pm-1',engineers:['研发乙','研发丙']}];
html=render();
assert.match(html,/>需求名称<\/b><b class="gperson-head">负责人<\/b><b class="gperson-head">研发<\/b>/);
assert.match(html,/data-person-field="owner" data-person-row="5"[^>]*>产品甲<\/button>/);
assert.match(html,/data-person-field="engineers" data-person-row="5"[^>]*>研发乙、研发丙<\/button>/);

context.workspaceState.access.assignmentPeople=[];
assert.match(render(),/data-person-field="owner" data-person-row="5"[^>]*>pm-1（历史）<\/button>/);

context.window={addEventListener(){}};
vm.runInContext(read('drag.js'),context);
for(const [track,{fields}] of Object.entries(vm.runInContext('ganttStages',context))){
  for(const key of fields){
    const row=Object.fromEntries(fields.map(field=>[field,field===key?'2026-11-29':'']));
    const patch=context.shiftTimeline(row,track,'move',2);
    assert.deepEqual({...patch},{[key]:'2026-12-01'});
    assert.equal(context.timelineIssue(row,patch),'');
  }
}
const demo={expStart:'2026-11-29',expEnd:'',collected:'2026-12-05',sidStart:'2026-11-28'};
assert.equal(context.timelineIssue(demo,{expStart:'2026-11-27'}),''); // SID mismatch is reviewed on save.
assert.match(context.timelineIssue(demo,{expStart:'2026-12-06'}),/回收/);
assert.match(context.timelineIssue(demo,{expEnd:'2026-11-28'}),/结束日期/);
assert.equal(context.timelineIssue({...demo,expEnd:'2026-11-27'},{planStart:'2026-11-25'}),'');
console.log('PASS dragging partial date ranges across months and validating the affected stage');

for(const [month,start,end] of [['2026-12','2026-12-30','2027-01-04'],['2024-02','2024-02-29','2024-03-02']]){
  context.records=[{id:1,title:'跨月',planStart:start,planEnd:end},{id:2,title:'未排期'}];
  for(const readOnly of [false,true]){
    const view=vm.runInContext('ganttView(records,'+JSON.stringify({readOnly,monthKey:month})+')',context);
    const ticks=[...view.matchAll(/class="gday [^"]*"[^>]*?data-date="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(new Set(ticks).size,ticks.length);
    for(let i=1;i<ticks.length;i++)assert.equal(Date.parse(ticks[i])-Date.parse(ticks[i-1]),86400000);
    const first=ticks.indexOf(start)+1,last=ticks.indexOf(end)+1;
    assert.ok(first>0&&last>first);
    assert.ok(view.includes('grid-column:'+first+' / '+(last+1)+';'));
    assert.ok(view.indexOf('class="unscheduled"')>view.indexOf('class="gbar '));
    assert.doesNotMatch(view,/<details class="unscheduled"/);
    if(readOnly)assert.doesNotMatch(view,/data-clear-period|data-edge|data-create-node|data-rank-target/);
  }
}
console.log('PASS year boundary, leap day, single continuous bars and read-only backlog');

{
  const row={expStart:'2020-11-20',expEnd:'2020-11-22',segmentHistory:[]};
  const ctx=vm.createContext({row,document:{addEventListener(){}}});
  vm.runInContext(source,ctx);
  const cleared={...row,...ctx.ganttExperimentPatch(row,{expStart:'',expEnd:''})};
  assert.equal(ctx.hasGanttStage(cleared,'exp'),false);
  assert.equal(cleared.expStart,'2020-11-20');assert.equal(cleared.expEnd,'2020-11-22');
  assert.equal(ctx.hasGanttStage({...cleared,segmentHistory:[row]},'exp'),true);
  assert.equal(ctx.hasGanttStage({...cleared,segmentHistory:undefined,segment:1},'exp'),false);
  const shifted={...cleared,...ctx.ganttExperimentPatch(cleared,{expStart:'2020-12-02',expEnd:'2020-12-05'})};
  assert.equal(ctx.ganttScheduleRow(shifted).expStart,'2020-12-02');assert.equal(shifted.expEnd,'2020-11-22');
}

context.records=[slot(8,1,'2026-11-04'),slot(9,2,'2026-11-05','2026-11-12')];
const shortMarkup=render();
assert.match(shortMarkup,/class="gremove-slot short-period"[^>]*><button[^>]*data-demand="8"/);
assert.match(shortMarkup,/class="gremove-slot"[^>]*><button[^>]*data-demand="9"/);
console.log('PASS short schedule bars place their removal control outside the drag target');
