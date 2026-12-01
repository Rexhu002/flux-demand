import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const dates=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28'];
const updatedAt='2026-11-29T09:00:00+08:00';
function app(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,
    reportToday:()=> '2026-11-30',esc:String,companyProfile:{primary_metric:'cost'}});
  for(const file of ['segments','did','experiments','workflow','revenue','group-report','manual-tracking','demand-daily','reports']){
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

test('preparation, first SID assignment and a genuine rollout preserve the plan and seal only observed data',()=>{
  const ctx=app(), arms=[{role:'control',name:'基线',sid:'C-01',strategy:'原排序',share:20},
    {role:'treatment',name:'实验',sid:'T-01',strategy:'新排序',share:20}];
  const prepared={id:7,state:'开发中',logs:[],launchDate:'2026-11-21',guardrail:'CPA 上涨不超过 5%',expEnd:'2026-11-30',experimentArmDraft:arms};
  assert.match(ctx.workflowDetail(prepared),/准备实验/);
  const first=ctx.switchSegment(prepared,{arms,sid:'T-01',original:'',start:prepared.launchDate,reason:''},updatedAt,'2026-11-30');
  assert.equal(ctx.runNumber(first),1);
  assert.equal(first.state,'开发中');
  assert.equal(first.guardrail,prepared.guardrail);
  assert.equal(first.expEnd,prepared.expEnd);
  assert.equal(first.experimentArmDraft,undefined);
  const change={sid:'T-02',original:'T-01',start:'2026-11-25',reason:'扩大流量',arms:arms.map(a=>({...a,sid:a.sid.replace('01','02'),share:40}))};
  const next=ctx.switchSegment(first,change,updatedAt,'2026-11-30');
  assert.equal(ctx.runNumber(next),2);
  assert.equal(next.guardrail,first.guardrail);
  assert.equal(next.expEnd,first.expEnd);
  assert.equal(next.segmentHistory[0].experimentArms[0].share,20);
  assert.equal(next.experimentArms[0].share,40);
  assert.equal(next.dailyMeasurements.length,0);
  assert.throws(()=>ctx.switchSegment(first,{...change,expEnd:'2026-11-24'},updatedAt,'2026-11-30'),/结束日/);
});

test('ordinary four-day spend and DID +75 use the same SID observations without duplicating days',()=>{
  const ctx=app(), row={id:7,experimentId:'E',primaryMetric:'消耗',unit:'元',sidStart:'2026-11-25',logs:[]};
  const days=[9000,1100,1150,1175,1175].map((cost,i)=>({date:'2026-11-'+(25+i),updatedAt:'2026-11-30T10:00:00+08:00',values:[1,1,1,1,1000,cost,1,1]}));
  const g={name:'信息流',sid:'T-02',controlSid:'C-02',days};row.metricGroups=[g];
  const w={...ctx.didSeries(row),start:'2026-11-26',intervention:'2026-11-27',end:'2026-11-29'};
  assert.equal(ctx.groupDays(row,g).length,4);
  row.didWindows=[w];
  assert.equal(ctx.groupDays(row,g).length,4);
  assert.equal(ctx.groupTotals(ctx.groupDays(row,g),1,false).cost,1150);
  assert.equal(ctx.didEstimate(row,w,w.end).effect,75);
  assert.match(ctx.didReportLine(row,w,w.end),/75 元.*C-02 \/ T-02.*干预后纳入 2026-11-28、2026-11-29/);
  row.dailyMeasurements=days.map(d=>({...w,date:d.date,control:1000,treatment:9500,updatedAt:d.updatedAt}));
  const once=ctx.didEstimate(row,w,w.end);
  assert.equal(once.effect,75);assert.equal(once.pre.count,1);assert.equal(once.post.count,2);
  row.metricGroups.push({...g,name:'另一策略',sid:'T-03',days:[]});
  const selected={...w,observationSource:ctx.didSources(row,w)[0].key};
  assert.equal(ctx.didEstimate(row,selected,w.end).effect,75);
  assert.equal(ctx.didEstimate(row,{...w,observationSource:ctx.didSources(row,w)[1].key},w.end).effect,null);
  assert.equal(ctx.didEstimate(row,{...w,observationSource:'daily'},w.end).effect,0);
});

test('future manual and imported observations use the same Beijing cutoff before mutating a batch',()=>{
  const ctx=app();ctx.dailyTimezone='Asia/Shanghai';
  const row={id:1,logs:[]}, record={...data('2026-11-29','元'),demandId:1};
  assert.throws(()=>ctx.applyDailyBatch([row],{schemaVersion:1,timezone:'Asia/Shanghai',records:[record,{...record,date:'2026-12-01'}]}),/不能晚于/);
  assert.equal(row.dailyMeasurements,undefined);
});

test('editing a demand exposes draft and live SID mappings and keeps prior observations on rollout',()=>{
  const ctx=app();
  const row={id:8,title:'版位策略',state:'实验中',logs:[],placements:['信息流','搜索'],experimentId:'E8',sid:'B1,B2',
    experimentArms:[{role:'control',name:'基线',sid:'A1,A2',strategy:'原排序',share:40},{role:'treatment',name:'新排序',sid:'B1,B2',strategy:'调权',share:40}],
    manualObservations:[{id:'old'}]};
  const summary=ctx.demandExperimentSummary(row);
  for(const text of ['信息流、搜索','A1,A2','B1,B2','调权','40%','编辑分组与 SID','查看实验数据'])assert.ok(summary.includes(text),text);
  const choices=row.experimentArms.map(a=>({...a}));
  const field=(value='')=>({value,defaultValue:value});
  const scope={hidden:false,dataset:{run:'1'},querySelectorAll:()=>choices.map(a=>({
    dataset:{armRole:a.role},querySelector:selector=>field(String(a[{'[data-arm-name]':'name','[data-arm-strategy]':'strategy','[data-arm-sid]':'sid','[data-arm-share]':'share'}[selector]]??''))}))};
  scope.dataset.initial=JSON.stringify(ctx.armInputs(scope));
  const form={querySelector:()=>scope,elements:{armStart:field('2026-11-30'),armEnd:field(),armReason:field()}};
  assert.equal(ctx.applyDemandArms(row,form,updatedAt),row);
  choices[1].sid='B2,B3';
  assert.throws(()=>ctx.applyDemandArms(row,form,updatedAt),/原因/);
  form.elements.armReason.value='扩量';
  const next=ctx.applyDemandArms(row,form,updatedAt);
  assert.equal(next.experimentArms[1].sid,'B2,B3');
  assert.equal(next.segmentHistory[0].experimentArms[1].sid,'B1,B2');
  assert.deepEqual(next.segmentHistory[0].manualObservations,row.manualObservations);
  assert.deepEqual(next.segmentHistory[0].placements,row.placements);
  choices[1].sid='A1';assert.throws(()=>ctx.applyDemandArms(row,form,updatedAt),/重复/);
  choices[1].sid='';
  const draft=ctx.applyDemandArms({id:9,logs:[]},form,updatedAt);
  assert.equal(draft.experimentArmDraft[1].sid,'');assert.equal(draft.sid,undefined);
  choices[1].sid='B1,B2';form.elements.activateDraft={checked:true};
  const first=ctx.applyDemandArms({...draft,experimentArmDraft:choices},form,updatedAt);
  assert.equal(first.sid,'B1,B2');assert.equal(ctx.runNumber(first),1);assert.equal(first.experimentArmDraft,undefined);
});
