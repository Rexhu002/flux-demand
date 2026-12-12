import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function assess(schedule,retired=true){
  const app=vm.createContext({document:{addEventListener(){}},companyProfile:{revenue_schedule:JSON.stringify(schedule)},
    esc:String,inputs:()=>'',groupNumber:v=>v==null?'—':String(v),relativeLift:(a,b)=>(b/a-1)*100});
  for(const file of ['revenue','monitor-diagnostics','home']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),app);
  }
  const row=(date,scene,revenue)=>({date,scene,revenue,impressions:10,customers:[{tag:'餐饮',clicks:1,revenue}]});
  const prior=app.businessRange([row('2026-11-30','常驻',10),...(retired?[row('2026-11-30','退场',50)]:[])],'2026-11-30',1);
  const current=app.businessRange([row('2026-12-01','常驻',25)],'2026-12-01',1);
  const coverage=app.assessRevenueCoverage(current,prior,'');
  return {app,coverage,prior,current};
}

test('a scheduled retirement suppresses overall and customer changes while retaining comparable scenes',()=>{
  const {app,coverage,prior,current}=assess('退场||||2026-11-30');
  assert.equal(coverage.current.full,1);
  assert.equal(coverage.prior.full,1);
  assert.equal(coverage.complete,false);
  const changes=app.sceneRevenueChanges(current,prior,coverage);
  assert.equal(changes.length,1);
  assert.equal(changes[0].scene,'常驻');
  assert.equal(changes[0].diff,15);
  assert.doesNotMatch(app.revenuePulse(current,prior,coverage),/差值 |NaN/);
  assert.doesNotMatch(app.customerDiagnosis(current,prior,coverage,[]),/-35/);
  const evidence=app.evidencePanel(current,prior,coverage);
  assert.match(evidence,/应到范围发生变化/);
  assert.doesNotMatch(evidence,/NaN/);
});

test('invalid schedules suppress scene rankings and aggregate comparisons',()=>{
  const {app,coverage,prior,current}=assess('常驻|||bad-date',false);
  assert.equal(coverage.complete,false);
  assert.equal(app.sceneRevenueChanges(current,prior,coverage).length,0);
  assert.doesNotMatch(app.revenuePulse(current,prior,coverage),/差值 /);
});

test('home history uses scheduled dates for missing and retired slices',()=>{
  const {app,prior,current}=assess('退场||||2026-11-30\n新场景|||2026-11-30|2026-11-30');
  const history=app.homeRevenueHistory([...prior.selected,...current.selected],'2026-12-01');
  assert.match(history,/2026-11-30[^"]+仅含已到明细/);
  assert.doesNotMatch(history,/2026-12-01[^"]+仅含已到明细/);
});

test('contiguous validity windows for the same slice keep periods comparable',()=>{
  const {coverage}=assess('常驻||||2026-11-30\n常驻|||2026-12-01',false);
  assert.equal(coverage.complete,true);
});

test('a new ad type makes its parent scene incomparable even when the scene is present in both periods',()=>{
  const {app,prior,current}=assess('常驻|视频||2026-12-01',false);
  const expanded=app.businessRange([...current.selected,{...current.selected[0],adType1:'视频'}],current.end,1);
  const coverage=app.assessRevenueCoverage(expanded,prior,'常驻');
  assert.equal(coverage.current.full,1);
  assert.equal(coverage.prior.full,1);
  assert.equal(coverage.complete,false);
  assert.equal(app.sceneRevenueChanges(expanded,prior,coverage).length,0);
});
