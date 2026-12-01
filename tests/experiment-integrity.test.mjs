import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const dates=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28'];
const updatedAt='2026-11-29T09:00:00+08:00';
function app(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,
    reportToday:()=> '2026-11-30',esc:String,companyProfile:{primary_metric:'cost'}});
  for(const file of ['segments','did','experiments','workflow','revenue','group-report','demand-daily','reports']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx,{filename:file+'.js'});
  }
  return ctx;
}
const data=(date,unit='%')=>({date,updatedAt,experimentId:'E',metric:unit==='%'?'点击率':'消耗',unit,source:'test',control:1,treatment:2});

test('reports and ordinary experiments agree on observation days; DID keeps its baseline',()=>{
  const ctx=app(), row={id:3,title:'素材',state:'实验中',logs:[],launchDate:dates[1],expEnd:dates[4],
    experimentId:'E',primaryMetric:'点击率',unit:'%',dailyMeasurements:dates.map(d=>data(d))};
  const period={start:dates[0],through:dates[5],weekly:true};
  assert.deepEqual(Array.from(ctx.completeDaily(row),s=>s.date).sort(),dates.slice(2,5));
  assert.match(ctx.dailyStage(row,ctx.activeSegment(row),period.through).lines.join(' '),/最近完整日 2026-11-27/);
  const weekly=ctx.reportExperiments([row],period).observations.join(' ');
  assert.match(weekly,/2026-11-27/);
  assert.match(weekly,/本期观测 3 天/);
  const w={...ctx.didSeries(row),start:dates[0],end:dates[4],intervention:dates[1]};
  assert.equal(ctx.didEstimate(row,w,period.through).pre.count,1);
  assert.equal(ctx.didEstimate(row,w,period.through).post.count,3);
});

test('late SID members on either arm withhold only affected pairs and their aggregate fallback',()=>{
  const ctx=app(), day=dates[2], metricDay={date:day,updatedAt,values:[20,20,5,4,12,11,2,2]};
  const pair={sid:'B1, B2',controlSid:'A1，A2',days:[metricDay]};
  const other={...pair,sid:'C',controlSid:'D'};
  const row={state:'实验中',primaryMetric:'消耗',unit:'元',experimentId:'E',launchDate:dates[0], metricGroups:[pair,other],
    dailyMeasurements:[data(day,'元')],partitionDelays:[]};
  for(const member of ['A2','B2']){
    row.partitionDelays=[{dt:day,sid:member}];
    assert.equal(ctx.groupDays(row,pair).length,0);
    assert.equal(ctx.groupDays(row,other).length,1);
    assert.equal(ctx.completeSpendDays(row).length,0);
  }
  row.partitionDelays=[{dt:day,sid:'B20'}];
  assert.equal(ctx.groupDays(row,pair).length,1);
});

test('saving group notes preserves partial rows; only the selected complete days are confirmed',()=>{
  const ctx=app(), day=dates[2];
  const old={date:day,updatedAt:day+'T14:00:00+08:00',values:[20,20,5,4,12,11,2,2]};
  const next={...old,updatedAt};
  assert.match(ctx.confirmGroupDates([old],dates[3]),/name="confirmDay"/);
  assert.equal(ctx.confirmGroupDates([old],day),'');
  const edited=ctx.reconcileGroupDays({days:[old]},[next],new Set(),updatedAt);
  assert.equal(edited.days[0],old);
  assert.equal(edited.revisions.length,0);
  assert.equal(ctx.savedBeforeDayEnd(edited.days[0]),true);
  const revised=ctx.reconcileGroupDays(edited,[{...next,values:[21,...next.values.slice(1)]}],new Set(),updatedAt);
  assert.equal(ctx.savedBeforeDayEnd(revised.days[0]),true);
  const updatedInput={...next,values:revised.days[0].values};
  const confirmed=ctx.reconcileGroupDays(revised,[updatedInput],new Set([day]),updatedAt);
  assert.equal(ctx.savedBeforeDayEnd(confirmed.days[0]),false);
  assert.equal(confirmed.days[0].confirmedAt,updatedAt);
  assert.equal(confirmed.revisions.length,2);
  const duringDay=ctx.reconcileGroupDays({days:[old]},[old],new Set([day]),old.updatedAt);
  assert.equal(ctx.savedBeforeDayEnd(duringDay.days[0]),true);
});
