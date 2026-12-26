import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const context=vm.createContext({document:{addEventListener(){}},knownArms:s=>s.experimentArms});
for(const file of ['experiment-core','group-report','segment-overview','experiment-summary','report-review','project-docs','project-update']){
  new vm.Script(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),{filename:file+'.js'}).runInContext(context);
}
const first='2026-12-03',last='2026-12-08';
const pair={split:true,control:'demo-control',treatment:'demo-test',first,last,n:4,
  a:{spend:100,clicks:7,impressions:1000},b:{spend:150,clicks:9,impressions:1000}};
const stage={number:2,experimentArms:[{sid:'demo-control',name:'基线',role:'control',share:40},
  {sid:'demo-test',name:'策略 B',role:'treatment',share:60}]};
const arms=stage.experimentArms.map(({sid,...a})=>({id:sid,...a}));
function sample({pairs=[pair],aggregation='source_group_sum',places=1,key='cost',label='消耗',method='ordinary',extra={},current=stage,armList=arms,days=['有效 4/6 天']}={}){
  const did=method==='did';
  const run={segment:current.number,arms:armList,aggregation,analysisMetric:key,overview:{places,[did?'didPairs':'pairs']:pairs},...(did?{did:{}}:{})};
  const groups=did?context.externalDidCandidates(run):context.externalOrdinaryCandidates(run);
  const readings=groups.map(g=>context.projectMetricChange(g,key));
  const snapshot={segment:current.number,method,source:aggregation==='workspace'?'workspace':'external',
    readings,analysisMetric:key,metricLabel:label,overviewKey:'observation-a',time:'2026-12-09',versions:['cfg-1'],...extra};
  const bounds={start:first,through:last,preEnd:'2026-12-05',cut:'2026-12-06'};
  return context.ProjectUpdate.measurement({snapshot,stage:current,run,groups,days,bounds});
}
test('team observation retains raw vs planned vs actual, flags allocation doubt and never normalizes ratios or means',()=>{
  const raw=sample();
  assert.match(raw.body,/原值变化/);
  assert.match(raw.body,/策略 B 对比 基线　\+50% · 计划估算 0% · 分流暂不能判断/);
  assert.doesNotMatch(raw.body,/demo-control|demo-test|cfg-1/);
  const withCount=traffic=>sample({aggregation:'workspace',pairs:[{...pair,flow:context.groupTraffic(
    {controlShare:40,share:60},[{date:first,traffic,assignmentUnit:'user'}])}]});
  const actual=withCount([400,600]);
  assert.match(actual.body,/工作区数据/);
  assert.match(actual.body,/\+50% · 按入组量 0% · 本次未见明显偏离/);
  assert.doesNotMatch(actual.body,/demo-control|demo-test/);
  const suspect=withCount([800,200]);
  assert.match(suspect.body,/\+50% · 疑似分流异常/);
  assert.doesNotMatch(suspect.body,/计划估算|按入组量/);
  const mean=sample({aggregation:'source_group_mean'});
  assert.match(mean.body,/源端组均值/);assert.doesNotMatch(mean.body,/计划估算|按入组量/);
  const ratio=sample({key:'ctr',label:'CTR'});
  assert.match(ratio.body,/CTR · 普通实验/);assert.match(ratio.body,/\+28\.57%/);
  assert.doesNotMatch(ratio.body,/计划估算|按入组量/);
  const mixed=sample({places:2});
  assert.match(mixed.body,/全部 2 个版位/);assert.doesNotMatch(mixed.body,/计划估算|按入组量/);
});
test('zero controls, unsafe labels, empty coverage, changing versions and overlapping stages are explicit',()=>{
  const zero=sample({pairs:[{...pair,a:{spend:0}}],armList:[{...arms[0],name:'名称 demo-control'},{...arms[1],name:'https://example.test/'}]});
  assert.match(zero.body,/实验组 对比 对照组　对照为零，实验 150 元，不计算涨幅/);
  assert.doesNotMatch(zero.body,/demo-control|http|Infinity|NaN|计划估算/);
  const previous=sample({current:{...stage,expStartMode:'inherit',start:'2026-12-06'}});
  assert.match(previous.body,/不与上段相加/);
  assert.equal(sample({pairs:[]}),undefined);
  assert.equal(sample({days:[]}),undefined);
  assert.equal(sample({extra:{segment:1}}),undefined);
  const initial=sample();
  assert.equal(initial.stamp,sample({extra:{time:'2026-12-10'}}).stamp);
  for(const extra of [{incomplete:true},{versions:['new']},{failed:true},{overviewKey:'other'}])
    assert.notEqual(initial.stamp,sample({extra}).stamp);
});
test('DID statement keeps all available arms, distinct coverage and nonpositive reference without assuming a relative lift',()=>{
  const did={...pair,values:{cost:{effect:0,reference:80}},last:'2026-12-07'};
  const next={...pair,treatment:'second',values:{cost:{effect:4,reference:0}}};
  const s=sample({pairs:[did,next],method:'did',extra:{failed:true,incomplete:true},
    armList:[...arms,{role:'treatment',id:'second',name:'策略 C'}],days:['干预前 3/3 天 · 干预后 1/2 天','干预前 3/3 天 · 干预后 2/2 天']});
  assert.match(s.body,/DID 净变化/);assert.match(s.body,/空转 2026-12-03 至 2026-12-05 · 生效 2026-12-06/);
  assert.match(s.body,/策略 B 对比 基线　0% · 干预前 3\/3 天 · 干预后 1\/2 天 · 配对至 2026-12-07/);
  assert.match(s.body,/策略 C 对比 基线　\+4 元（推算值非正，不计算涨幅）/);
  assert.match(s.body,/覆盖未齐/);assert.match(s.body,/刷新失败/);
  assert.doesNotMatch(s.body,/按入组量|计划估算/);
});

test('compare the same measured pair only, without crossing configuration, method or source boundaries',()=>{
  const a=sample();
  const adjust=extra=>sample({pairs:[{...pair,b:{...pair.b,spend:90}}],days:['有效 6/6 天'],...extra});
  const diff=context.ProjectUpdate.differences(a,adjust());
  assert.match(diff.label,/配对覆盖/);
  assert.equal(diff.rows.length,1);
  assert.equal(diff.rows[0].before,'+50%');assert.equal(diff.rows[0].amount,'-10%');
  for(const value of [adjust({extra:{versions:['new']}}),adjust({aggregation:'workspace'}),adjust({key:'ctr',label:'CTR'})]){
    const d=context.ProjectUpdate.differences(a,value);
    assert.match(d.label,/口径已变化/);assert.equal(d.rows.length,0);
  }
  assert.doesNotMatch(JSON.stringify(a),/demo-control|demo-test|cfg-1/);
});
