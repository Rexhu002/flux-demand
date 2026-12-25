import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function readouts(){
  const app=vm.createContext({document:{addEventListener(){}},esc:String,reportToday:()=> '2026-12-02'});
  for(const file of ['experiment-core','experiments','revenue','group-report','monitor-diagnostics','data-board','reports','home']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),app,{filename:file+'.js'});
  }
  return app;
}
function facts(date,multiplier=1){
  return [['图片','推荐',12],['视频','推荐',30],['视频','搜索',18]].map(([adType1,workstreamId,amount])=>({
    date,adType1,workstreamId,scene:'信息流',impressions:100,revenue:amount*multiplier,
    customers:[{tag:'餐饮',clicks:2,revenue:amount*multiplier/2},{tag:'休闲',clicks:1,revenue:amount*multiplier/2}]
  }));
}

test('multi-slice revenue is summed before daily averaging, and a missing business line suppresses growth',()=>{
  const app=readouts(),records=[...facts('2026-11-23'),...facts('2026-11-24'),
    ...facts('2026-11-30',2),...facts('2026-12-01',3)];
  const prior=app.businessRange(records,'2026-11-24',2),current=app.businessRange(records,'2026-12-01',2);
  const coverage=app.assessRevenueCoverage(current,prior,'');
  assert.equal(coverage.complete,true);
  const [change]=app.sceneRevenueChanges(current,prior,coverage);
  assert.equal(change.before,60);assert.equal(change.after,150);assert.equal(change.diff,90);
  const partialRecords=records.slice(0,-1);
  const partial=app.businessRange(partialRecords,'2026-12-01',2);
  const gaps=app.assessRevenueCoverage(partial,prior,'');
  assert.equal(gaps.current.full,1);assert.equal(gaps.prior.full,2);assert.equal(gaps.complete,false);
  assert.match(gaps.current.missing[0].scenes[0],/信息流.*视频.*搜索/);
  assert.equal(app.sceneRevenueChanges(partial,prior,gaps).length,0);
  const report=app.reportBusinessLines({records:partialRecords},{through:'2026-12-01',days:2},{end:'2026-11-24'}).join('\n');
  assert.match(report,/2026-12-01 缺 信息流.*视频.*搜索/);assert.doesNotMatch(report,/\d%/);
  assert.match(app.homeRevenue(partialRecords,'2026-12-01'),/已到明细/);
  assert.match(app.homeRevenueHistory(partialRecords,'2026-12-01'),/2026-12-01[^"]+仅含已到明细/);
});

test('board totals, filtered customer revenue and drill-down preserve separate business lines',()=>{
  const app=readouts(),records=[...facts('2026-11-30'),...facts('2026-12-01',2)];
  const current=app.businessRange(records,'2026-12-01',2);
  const [scene]=app.boardGroups(current,['scene'],['revenue','ecpm']);
  assert.equal(scene.expected,6);assert.equal(scene.values.revenue,90);assert.equal(scene.values.ecpm,300);
  const video=app.boardGroups(current,['adType','tag'],['revenue','acp'],'餐饮').find(row=>row.fields.adType==='视频');
  assert.equal(video.expected,4);assert.equal(video.values.revenue,36);assert.equal(video.values.acp,9);
  const html=app.boardDetail(video);
  assert.match(html,/业务线/);assert.match(html,/推荐/);assert.match(html,/搜索/);
  const missing=app.businessRange(records.slice(0,-1),'2026-12-01',2);
  const day=app.boardGroups(missing,['date','scene'],['revenue']).find(row=>row.fields.date==='2026-12-01');
  assert.equal(day.expected,3);assert.equal(day.records.length,2);assert.equal(day.values.revenue,null);
  const [picture]=app.boardGroups(app.businessRange(records.filter(r=>r.adType1==='图片'),'2026-12-01',2),['scene'],['revenue']);
  assert.equal(picture.values.revenue,18);assert.equal(picture.expected,2);
  const noTag=records.map((r,i)=>i===records.length-1?{...r,customers:r.customers.slice(1)}:r);
  const incompleteCustomer=app.boardGroups(app.businessRange(noTag,'2026-12-01',2),['scene'],['revenue'],'餐饮');
  assert.equal(incompleteCustomer[0].expected,6);assert.equal(incompleteCustomer[0].values.revenue,null);
});
