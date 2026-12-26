import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Keep the VM, reminder cache and stored rows alive while the Beijing clock advances.
function workspace(at,row,minDays,alarms=[]){
  let now=Date.parse(at);
  class Clock extends Date {
    constructor(...args){super(...(args.length?args:[now]));}
    static now(){return now;}
  }
  const saved=[
    {kind:'ruleSettings',id:'assistant-rule-settings',agenda:false,metrics:false,quality:false,threshold:null},
    {id:'count',kind:'days',title:'完整日',status:'open',demandId:row.id,segment:1,controlSid:'A',sid:'B',placement:'推荐',minDays},
    ...alarms
  ];
  const app=vm.createContext({
    Date:Clock,URL,document:{addEventListener(){}},window:{addEventListener(){}},esc:value=>String(value??''),
    demoMode:false,companyId:'test',companyProfile:{primary_metric:'cost',metricLabel:'消耗',threshold:10},
    workspaceState:{revision:1,access:{assignmentPeople:[]}},rows:[row],canUseWorkAssistant:()=>true,
    databaseRecords:key=>key==='assistantItems'?saved:[]
  });
  const reportClicks=[];
  for(const file of ['experiment-core','china-calendar','workflow','did','segment-model','segments','experiments','revenue','group-report','demand-daily','reports','assistant']){
    app.document.addEventListener=(type,listener)=>{if(file==='reports'&&type==='click')reportClicks.push(listener);};
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),app,{filename:file+'.js'});
  }
  return {
    app,advance:instant=>{now=Date.parse(instant);},
    bucket:id=>app.assistantCurrent().find(item=>item.id===id).bucket,
    daily:()=>app.createWorkReport(app.workPeriod('day',app.reportToday()),{records:[]},app.rows,'全部').demandRows[0],
    clickPeriod:async selector=>{
      app.renderWorkReports=()=>{};
      app.document.querySelector=()=>({focus(){}});
      const target={closest:key=>key===selector?target:null};
      for(const listener of reportClicks)await listener({target});
      return app.currentWorkPeriod();
    },
    week:selection=>{
      app.selection={mode:'week',date:app.reportToday(),weekThroughYesterday:false,weekCutoff:'',...selection};
      return vm.runInContext('Object.assign(workReportView,selection);currentWorkPeriod()',app);
    }
  };
}

function experiment(launch,days,logs=[]){
  return {id:1,title:'日界线',state:'实验中',logs,launchDate:launch,sid:'B',
    experimentArms:[{role:'control',sid:'A',name:'对照'},{role:'treatment',sid:'B',name:'实验'}],
    metricGroups:[{name:'样本',controlSid:'A',sid:'B',placement:'推荐',controlShare:50,share:50,days}]};
}
function sample(date,confirmedAt,cost=100){
  return {date,confirmedAt,updatedAt:confirmedAt,values:[100,100,10,10,100,cost,1,1]};
}
const dailyDays=report=>Array.from(report.stages[0].placements.get('推荐')[0].days,day=>day.date);
const alarm=(id,dueAt,reviewAt='')=>({id,title:id,kind:'date',status:'open',dueAt,reviewAt});

test('leap-day midnight moves the daily report and timed reminder, but an early sample still requires confirmation',()=>{
  const before='2024-02-29T15:59:59.999Z',midnight='2024-02-29T16:00:00.000Z';
  const days=[sample('2024-02-28','2024-02-28T16:00:00Z'),sample('2024-02-29',before,200)];
  const logs=[{at:before,text:'二月'},{at:midnight,text:'三月'}];
  const {app,advance,bucket,daily}=workspace(before,experiment('2024-02-27',days,logs),2,[alarm('time',midnight)]);
  assert.equal(app.reportToday(),'2024-02-29');
  assert.deepEqual([...daily().logs],['二月']);
  assert.deepEqual(dailyDays(daily()),['2024-02-28']);
  assert.deepEqual([bucket('count'),bucket('time')],['waiting','waiting']);

  advance(midnight);
  assert.equal(app.reportToday(),'2024-03-01');
  assert.deepEqual([...daily().logs],['三月']);
  assert.deepEqual([bucket('count'),bucket('time')],['waiting','today']);
  assert.deepEqual(dailyDays(daily()),['2024-02-28']);

  // A fresh snapshot at the first valid millisecond confirms the leap day.
  app.rows=[experiment('2024-02-27',[days[0],sample('2024-02-29',midnight,200)],logs)];
  app.workspaceState.revision++;
  assert.deepEqual(dailyDays(daily()),['2024-02-28','2024-02-29']);
  const reading=daily().stages[0].placements.get('推荐')[0];
  assert.equal(reading.costChange,50);
  assert.match(reading.mainText,/消耗.*\+50(?:\.0+)?%/);
  app.companyProfile.primary_metric='ctr';
  const ctr=daily().stages[0].placements.get('推荐')[0];
  assert.equal(ctr.costChange,50);
  assert.match(ctr.mainText,/CTR.*0(?:\.0+)?%/);
  assert.equal(bucket('count'),'today');
});

test('a cross-year weekly report clips both periods and the experiment sample at the selected cutoff',()=>{
  const midnight='2026-12-31T16:00:00Z';
  const row=experiment('2026-12-29',[
    sample('2026-12-29','2026-12-29T16:00:00Z',999),
    sample('2026-12-30','2026-12-30T16:00:00Z'),
    sample('2026-12-31',midnight,200)
  ],[{at:'2026-12-31T15:59:59.999Z',text:'年末记录'},{at:midnight,text:'年初记录'}]);
  const {app,week,bucket}=workspace(midnight,row,2);
  const throughYesterday=week({date:'2026-12-31',weekThroughYesterday:true});
  assert.deepEqual([throughYesterday.start,throughYesterday.through,throughYesterday.end,throughYesterday.days],
    ['2026-12-28','2026-12-31','2027-01-03',4]);
  assert.deepEqual([throughYesterday.comparison.start,throughYesterday.comparison.end],['2026-12-21','2026-12-24']);
  const report=period=>app.createWorkReport(period,{records:[]},app.rows,'全部').weeklyItems[0];
  const item=report(throughYesterday);
  assert.ok(item.lines.includes('年末记录'));assert.ok(!item.lines.includes('年初记录'));
  assert.equal(item.details.length,1);
  const reading=period=>app.periodReading(row,row.metricGroups[0],'cost',app.groupDays(row,row.metricGroups[0],period));
  assert.equal(reading(throughYesterday).treatment,150);
  assert.equal(bucket('count'),'today');
  const current=week();
  assert.deepEqual([current.through,current.days,current.comparison.end],['2027-01-01',5,'2026-12-25']);
  assert.ok(report(current).lines.includes('年初记录'));
  assert.equal(reading(current).days,2);
  const clipped=week({weekCutoff:'2026-12-30'});
  assert.equal(reading(clipped).days,1);
  assert.ok(!report(clipped).lines.includes('年末记录'));
  assert.equal(bucket('count'),'today');
});

test('on a New Year Monday the two week shortcuts coincide and on Tuesday they cover different years',async()=>{
  const midnight='2023-12-31T16:00:00Z';
  const row=experiment('2023-12-30',[sample('2023-12-31',midnight)]);
  const {app,week,advance,clickPeriod,bucket}=workspace(midnight,row,1);
  const monday=week({weekCutoff:'2024-01-01'});
  assert.equal(monday.days,1);
  const last=await clickPeriod('[data-report-yesterday]');
  assert.deepEqual([last.start,last.through,last.days],['2023-12-25','2023-12-31',7]);
  assert.equal((await clickPeriod('[data-report-full-week]')).key,last.key);
  assert.equal(app.createWorkReport(last,{records:[]},app.rows,'全部').matrices.length,1);

  advance('2024-01-01T16:00:00Z');
  const short=await clickPeriod('[data-report-yesterday]');
  assert.deepEqual([short.start,short.through,short.days],['2024-01-01','2024-01-01',1]);
  assert.equal(app.createWorkReport(short,{records:[]},app.rows,'全部').matrices.length,0);
  assert.equal(bucket('count'),'today');
  assert.equal((await clickPeriod('[data-report-full-week]')).key,last.key);
});

test('holiday samples count as calendar days while a follow-up waits until 09:00 on the makeup Sunday',()=>{
  const row=experiment('2027-02-04',[
    sample('2027-02-05','2027-02-05T16:00:00Z'),
    sample('2027-02-12','2027-02-12T16:00:00Z'),
    sample('2027-02-13','2027-02-13T16:00:00Z')
  ]);
  const review=alarm('review','2027-02-04T01:00:00Z');
  const {app,advance,bucket,daily,week}=workspace('2027-02-04T01:00:00Z',row,3,[review]);
  const next=app.chinaNextWorkday(app.reportToday());
  assert.equal(next,'2027-02-14');
  assert.equal(app.chinaCalendarDay(next).kind,'makeup');
  review.reviewAt=new Date(next+'T09:00:00+08:00').toISOString();
  advance('2027-02-14T00:59:59.999Z');
  assert.deepEqual(dailyDays(daily()),['2027-02-05','2027-02-12','2027-02-13']);
  const period=week({date:'2027-02-13',weekThroughYesterday:true});
  assert.deepEqual(Array.from(app.groupDays(row,row.metricGroups[0],period),d=>d.date),['2027-02-12','2027-02-13']);
  assert.deepEqual([bucket('count'),bucket('review')],['today','waiting']);
  advance('2027-02-14T01:00:00.000Z');
  assert.equal(bucket('review'),'today');
});
