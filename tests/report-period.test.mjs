import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function reportApp(){
  const app=vm.createContext({document:{addEventListener(){}},reportToday:()=> '2026-12-01'});
  for(const file of ['experiment-core','experiments','revenue','group-report','demand-daily','reports']){
    const js=readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8');
    vm.runInContext(js,app,{filename:file+'.js'});
  }
  return app;
}
function range(period){return [period.kind,period.start,period.end];}
const row=(date,scene,revenue,impressions=1000)=>({date,scene,revenue,impressions});

test('daily comparisons cross month and year boundaries and reject overlapping or invalid custom dates',()=>{
  const app=reportApp(),period=app.workPeriod('day','2026-01-01','2026-01-01');
  assert.deepEqual(range(app.reportComparison(period)),['weekAgo','2025-12-25','2025-12-25']);
  assert.deepEqual(range(app.reportComparison(period,'previous')),['previous','2025-12-31','2025-12-31']);
  assert.deepEqual(range(app.reportComparison(period,'custom','2024-02-29')),['custom','2024-02-29','2024-02-29']);
  for(const date of ['2025-02-29','2026-01-01','2026-01-02','invalid']){
    assert.equal(app.reportComparison(period,'custom',date).kind,'weekAgo');
  }
});

test('weekly comparisons contain only the matching elapsed days, including a Monday-only report',()=>{
  const app=reportApp(),period=app.workPeriod('week','2026-12-01','2026-12-01');
  assert.deepEqual(range(app.reportComparison(period)),['previous','2026-11-23','2026-11-24']);
  assert.deepEqual(range(app.reportComparison(period,'fourWeeks')),['fourWeeks','2026-11-02','2026-11-03']);
  assert.deepEqual(range(app.reportComparison(period,'custom','2026-11-29')),['custom','2026-11-28','2026-11-29']);
  assert.deepEqual(range(app.reportComparison(app.workPeriod('week','2026-11-30','2026-11-30'))),['previous','2026-11-23','2026-11-23']);
  assert.deepEqual(range(app.reportComparison(app.workPeriod('week','2026-11-19','2026-12-01'))),['previous','2026-11-09','2026-11-15']);
});

test('report preview and exported text identify both periods; ratios use totals and the chosen comparator',()=>{
  const app=reportApp(),period=app.workPeriod('week','2026-12-01','2026-12-01');
  period.comparison=app.reportComparison(period,'custom','2026-11-26');
  const source={records:[row('2026-11-30','A',100,1000),row('2026-12-01','A',150,9000),
    row('2026-11-25','A',50,2000),row('2026-11-26','A',50,8000),
    row('2026-11-23','A',999,111),row('2026-11-24','A',999,222)]};
  const report=app.createWorkReport(period,source,[],'全部');
  const text=app.workMarkdown(report);
  assert.match(report.note,/本期 2026-11-30 至 2026-12-01/);
  assert.match(text,/对比期（自定义）2026-11-25 至 2026-11-26/);
  assert.match(text,/广告收入.*250 元.*100 元.*\+150%/);
  assert.match(text,/广告展示.*10,000 次.*10,000 次.*0%/);
  assert.match(text,/展示 eCPM.*25 元.*10 元.*\+150%/);
  assert.doesNotMatch(text,/999/);
});

test('incomplete scene/day coverage is explicit and never produces a growth rate',()=>{
  const app=reportApp(),period=app.workPeriod('day','2026-12-01','2026-12-01');
  const source={records:[row('2026-12-01','推荐',100),row('2026-11-24','推荐',100),row('2026-11-24','搜索',100)]};
  const text=app.workMarkdown(app.createWorkReport(period,source,[],'全部'));
  assert.match(text,/2026-12-01 缺 搜索/);
  assert.match(text,/本期已到数据 100 元/);
  assert.doesNotMatch(text,/[+-]?[\d.]+%/);
  const emptyPrior=app.workMarkdown(app.createWorkReport({...period,comparison:app.reportComparison(period,'previous')},source,[],'全部'));
  assert.match(emptyPrior,/2026-11-30 暂无记录/);
  assert.doesNotMatch(emptyPrior,/[+-]?[\d.]+%/);
});

test('a zero comparison value or missing eCPM denominator is not reported as a rate',()=>{
  const app=reportApp(),period=app.workPeriod('day','2026-12-01','2026-12-01');
  const source={records:[row('2026-12-01','A',100),row('2026-11-24','A',0,0)]};
  const text=app.workMarkdown(app.createWorkReport(period,source,[],'全部'));
  assert.match(text,/对比值为零/);assert.match(text,/无法计算 eCPM 变动/);
  assert.doesNotMatch(text,/NaN|Infinity|[+-]?[\d.]+%/);
});

test('daily and weekly comparisons count changed demands separately from their logged updates, by Shanghai date',()=>{
  const app=reportApp();
  // These development-only demands have no linked experiments.
  app.reportDemandStatus=()=>({state:'开发中'});app.hasLinkedExperiment=()=>false;
  app.dailyDemandRows=()=>[];
  const logs=dates=>dates.map(at=>({at,text:'维护排期'}));
  const records=[
    {id:1,title:'导航广告',state:'开发中',logs:logs(['2026-11-23T16:01:00Z','2026-11-24T02:00:00Z',
      '2026-11-29T17:15:00Z','2026-11-30T17:00:00Z','2026-12-01T16:01:00Z'])},
    {id:2,title:'搜索广告',state:'开发中',logs:logs(['2026-11-24T06:00:00Z','2026-12-02T03:00:00Z'])}
  ];
  for(const [mode,count] of [['day',1],['week',2]]){
    const period=app.workPeriod(mode,'2026-12-01','2026-12-01');
    const report=app.createWorkReport(period,{records:[]},records,'全部');
    const last=report.sections.at(-1);
    assert.equal(last.heading,'需求进展对比');
    assert.match(last.lines[0],new RegExp('有更新记录的需求 1 条，变更记录 '+count+' 条'));
    assert.match(last.lines[1],/有更新记录的需求 2 条，变更记录 3 条/);
    assert.ok(app.workMarkdown(report).includes('## 需求进展对比'));
    assert.equal(app.createWorkReport(period,{records:[]},[],'全部').sections.at(-1).lines[0],'两期均无工作台需求变更记录。');
  }
});
