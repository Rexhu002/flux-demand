import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function engine(){
  const ctx=vm.createContext({revDay:(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10),document:{addEventListener(){}}});
  for(const file of ['data-board','board-analysis','hive-board'])
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  vm.runInContext("boardDatasets.sales={hive:{metrics:[{agg:'sum'}]},dims:['date','channel'],measures:['count']}",ctx);
  return ctx;
}
test('calendar comparisons include complete months and preserve rolling windows',()=>{
  const c=engine(),prior=(from,to,kind)=>c.comparisonRange(c.rangeOf(from,to),kind);
  assert.equal(prior('2026-11-01','2026-11-30','previous').end,'2026-10-31');
  assert.equal(prior('2026-11-01','2026-11-30','previous').start,'2026-10-01');
  assert.equal(prior('2024-02-01','2024-02-29','yoy').end,'2023-02-28');
  assert.equal(prior('2026-11-10','2026-11-16','previous').start,'2026-11-03');
});
test('monthly Hive aggregations and comparisons match filters and all split keys',()=>{
  const c=engine(),period=c.rangeOf('2026-11-01','2026-11-30');
  const q={dataset:'sales',grain:'month',dimensions:['channel','date'],metrics:['count'],filters:['channel'],criteria:{channel:['App','Web']}};
  const facts=[['2026-11-01','App',300],['2026-11-05','App',600],['2026-11-05','Other',999],['2026-10-31','App',250],['2025-11-30','App',450]].map(([date,channel,n])=>({date,channel,parts:[[n,1]]}));
  const current=c.analysisGroups(facts,q,period);
  assert.equal(current.length,1);assert.equal(current[0].values.count,900);
  for(const [kind,num] of [['previous',250],['yoy',450]]){
    const prior=c.comparisonRange(period,kind);
    c.comparisonValues(current,c.analysisGroups(facts,q,prior),q,period,prior,kind);
    assert.equal(current[0][kind].count,num);
  }
});
test('Top N can retain others and distinguishes filtered and displayed denominators',()=>{
  const c=engine(),q={dataset:'sales',dimensions:['channel'],metrics:['count'],rankMetric:'count',sort:'desc',limit:'3',share:true,others:true};
  const rows=[4,3,2,1].map((count,i)=>({id:String(i),label:String(i),fields:{channel:String(i)},values:{count},records:[]}));
  const all=c.prepareAnalysis(rows,q);assert.equal(all.length,4);assert.equal(all[3].label,'其他');assert.equal(all[3].share,10);
  assert.equal(all[0].share,40);
  const top=c.prepareAnalysis(rows,{...q,others:false,shareBase:'visible'});assert.equal(top.length,3);assert.ok(Math.abs(top[0].share-400/9)<1e-9);
});
test('rolling windows use chronological observations within each series before ranking',()=>{
  const c=engine(),q={dataset:'sales',dimensions:['date','channel'],metrics:['count'],rankMetric:'count',sort:'desc',limit:'0',running:true,average:true,grain:'day'};
  const rows=Array.from({length:8},(_,i)=>({label:String(i),fields:{date:'2026-12-0'+(i+1),channel:'A'},values:{count:i+1},records:[]}));
  const result=c.prepareAnalysis(rows,q);assert.equal(result[0].average,5);assert.equal(result[0].running,36);
  assert.equal(result.at(-1).average,null);
});

test('field aggregation preserves weighted Hive means and source counts across calendar quarters',()=>{
  const c=engine(),q={dataset:'sales',dimensions:['date'],metrics:['count'],filters:[],criteria:{},grain:'quarter',metricAgg:{count:'avg'}};
  const period=c.rangeOf('2025-12-31','2026-04-01');
  const facts=[['2025-12-31',9,1],['2026-01-01',10,2],['2026-03-31',80,8],['2026-04-01',null,0]].map(([date,n,size])=>({date,parts:[[n,size]]}));
  const values=query=>Array.from(c.analysisGroups(facts,query,period),r=>[r.fields.date,r.values.count]);
  assert.deepEqual(values(q),[['2025-10-01',9],['2026-01-01',9],['2026-04-01',null]]);
  assert.deepEqual(values({...q,grain:'year',metricAgg:{count:'count'}}),[['2025-01-01',1],['2026-01-01',10]]);
  assert.equal(c.grainNext('2025-10-01','quarter'),'2026-01-01');
  assert.equal(c.grainNext('2024-01-01','year'),'2025-01-01');
});
test('per-metric changes follow aggregation and leave other metrics in original units',()=>{
  const c=engine(),rows=[{values:{a:120,b:30,c:10},previous:{a:100},yoy:{b:0}}];
  c.applyMetricCalculations(rows,{metricCalc:{a:'previous',b:'yoy'}});
  assert.equal(rows[0].values.a,20);assert.equal(rows[0].values.b,null);assert.equal(rows[0].values.c,10);
  assert.equal(rows[0].baseValues.a,120);
  assert.equal(c.aggregateBoardRecords([null,0,6],v=>v,'avg'),3);
});

test('metric availability distinguishes real zero from missing days and omits empty axes',()=>{
  const c=engine();
  const q=vm.runInContext("Object.assign(dataBoard,{metrics:['revenue','clicks']})",c);
  const rows=[0,10,null].map((revenue,i)=>({fields:{date:'2026-12-0'+(i+1)},values:{revenue,clicks:null}}));
  const coverage=c.boardValueCoverage(rows,q,{days:7});
  assert.equal(coverage[0].count,2);
  assert.equal(coverage[0].total,7);
  assert.equal(coverage[1].count,0);
  const chart=c.boardChartSeries(rows);
  assert.equal(chart.datasets.length,1);
  assert.equal(chart.datasets[0].data[0],0);
  assert.equal(chart.scales.y1,undefined);
  rows[1].values.clicks=0;
  assert.equal(c.boardChartSeries(rows).datasets.length,2);
});

test('group focus switches every subheading and metric cell, leaving the shared baseline intact',()=>{
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}}});
  vm.runInContext(readFileSync(new URL('../dist/experiment-core.js',import.meta.url),'utf8'),ctx);
  vm.runInContext(readFileSync(new URL('../dist/group-report.js',import.meta.url),'utf8'),ctx);
  const cell=()=>{const item={};item.classList={toggle:(key,on)=>item[key]=on};return item;};
  for(const shared of [false,true]){
    const span=shared?2:4;
    const groups=['B','C'].map(key=>Object.assign(cell(),{dataset:{overviewPair:key},colSpan:span}));
    const headers={cells:Array.from({length:span*2},cell)};
    const row={cells:Array.from({length:span*2+1+Number(shared)},cell)};
    const table={rows:[{},headers,row],tHead:{rows:[{querySelectorAll:()=>groups}]},parentElement:{dataset:{},scrollLeft:440}};
    ctx.focusStrategyMatrix(table,'C');
    assert.equal(table.parentElement.scrollLeft,0);
    assert.ok(groups[1]['active-pair']);
    assert.equal(row.cells[0]['other-pair'],undefined);
    if(shared)assert.equal(row.cells[1]['other-pair'],undefined);
    for(const cells of [headers.cells,row.cells.slice(1+Number(shared))]){
      assert.ok(cells.slice(0,span).every(c=>c['other-pair']));
      assert.ok(cells.slice(span).every(c=>!c['other-pair']));
    }
    ctx.focusStrategyMatrix(table,'B');
    assert.equal(row.cells.at(-1)['other-pair'],true);
    ctx.focusStrategyMatrix(table,'unknown');
    assert.ok(row.cells.every(c=>!c['other-pair']));
  }
});
