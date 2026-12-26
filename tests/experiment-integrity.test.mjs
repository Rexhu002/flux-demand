import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const dates=['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28'];
const updatedAt='2026-11-29T09:00:00+08:00';
function app(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,
    reportToday:()=> '2026-11-30',esc:String,companyProfile:{primary_metric:'cost'}});
  for(const file of ['experiment-core','segment-model','segments','did','experiments','workflow','revenue','group-report','manual-tracking','demand-daily','reports']){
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
  assert.match(ctx.workflowDetail(prepared),/编辑实验配置/);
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
  for(const text of ['A1,A2','B1,B2','调权','40%','编辑实验配置','查看实验数据'])assert.ok(summary.includes(text),text);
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
  assert.equal(draft.armDraftStart,'2026-11-30');
  form.elements.activateDraft.checked=false;
  form.elements.armEnd.value='2026-12-10';
  const complete=ctx.applyDemandArms(draft,form,updatedAt);
  assert.equal(complete.sid,undefined);assert.equal(complete.expEnd,'2026-12-10');
  scope.dataset.initial=JSON.stringify(ctx.armInputs(scope));
  form.elements.armEnd.value='2026-12-12';
  assert.equal(ctx.applyDemandArms(complete,form,updatedAt).expEnd,'2026-12-12');
  form.elements.activateDraft.checked=true;
  const first=ctx.applyDemandArms({...draft,experimentArmDraft:choices},form,updatedAt);
  assert.equal(first.sid,'B1,B2');assert.equal(ctx.runNumber(first),1);assert.equal(first.experimentArmDraft,undefined);
});

test('daily import retains distinct placements and their revisions, and explains how many records can be counted',()=>{
  const ctx=app();ctx.dailyTimezone='Asia/Shanghai';
  const row={id:8,state:'实验中',logs:[],placements:['信息流','详情页']};
  const date=dates[2],entry={...data(date,'元'),demandId:8,placement:'信息流',control:100,treatment:105};
  const second={...entry,placement:'详情页',control:50,treatment:55};
  const load=(r,...records)=>ctx.applyDailyBatch([r],{schemaVersion:1,timezone:'Asia/Shanghai',records},updatedAt);
  assert.throws(()=>load(row,{...entry,placement:''}),/多个流量版位/);
  assert.throws(()=>load(row,entry,{...entry,placement:' 信息流 '}),/重复/);
  const partial=load(row,entry);
  assert.equal(partial.count,1);assert.equal(partial.eligible,0);
  assert.match(ctx.dailyImportMessage(partial),/缺少版位日报：详情页/);
  const full=load(partial.next[0],second);
  const demand=full.next[0],all=ctx.completeDaily(demand);
  assert.equal(demand.dailyMeasurements.length,2);assert.equal(all.length,1);
  assert.deepEqual([all[0].control,all[0].treatment],[150,160]);assert.equal(full.eligible,1);
  const repeated=load(demand,entry,second);
  assert.equal(repeated.count,0);assert.equal(repeated.eligible,2);assert.equal(repeated.unchanged,2);
  const revision=load(demand,{...second,treatment:58}).next[0];
  assert.deepEqual(Array.from(revision.dailyRevisions,s=>[s.placement,s.treatment]),[['详情页',55]]);
  assert.equal(ctx.completeDaily(revision)[0].treatment,163);
  assert.equal(ctx.completeDaily({...demand,trackingPlacements:['信息流']})[0].control,100);
  assert.match(ctx.dailyImportMessage(load({...demand,trackingPlacements:['信息流']},second)),/所选版位之外/);
  assert.equal(ctx.didObservations(demand,{...ctx.didSeries(demand),placements:row.placements}).samples.get(date).control,150);
  const daily=ctx.dailyStage(demand,ctx.activeSegment(demand),date);
  assert.match(daily.lines.join(' '),/150元/);
  const weekly=ctx.reportExperiments([demand],{start:dates[0],through:dates[5],weekly:true});
  assert.match(weekly.observations.join(' '),/对照组 150 元.*实验组 160 元/);
  const rate={...demand,primaryMetric:'点击率',unit:'%',dailyMeasurements:demand.dailyMeasurements.map(d=>({...d,metric:'点击率',unit:'%'}))};
  assert.equal(ctx.completeDaily(rate).length,0);
  assert.match(ctx.dailyRollups(rate,rate.dailyMeasurements)[0].rollupReason,/分子和分母/);
});

test('legacy full days remain readable and attributable with one configured placement, while ambiguous legacy values stay separate',()=>{
  const ctx=app();ctx.dailyTimezone='Asia/Shanghai';
  const sample=data(dates[2],'元');
  const row={id:1,state:'实验中',logs:[],experimentId:'E',primaryMetric:'消耗',unit:'元',placements:['信息流'],dailyMeasurements:[sample]};
  const input={...sample,demandId:1};
  const load=(r,entry)=>ctx.applyDailyBatch([r],{schemaVersion:1,timezone:'Asia/Shanghai',records:[entry]},updatedAt);
  assert.equal(ctx.completeDaily(row)[0].control,sample.control);
  const changed=load(row,input).next[0];
  assert.equal(changed.dailyMeasurements.length,1);assert.equal(changed.dailyMeasurements[0].placement,'信息流');
  assert.equal(changed.dailyRevisions.length,1);assert.equal(changed.dailyRevisions[0].placement,undefined);
  assert.equal(load(changed,input).unchanged,1);
  const multiple={...row,placements:['信息流','详情页']};
  assert.equal(ctx.completeDaily(multiple).length,0);
  assert.match(ctx.dailyRollups(multiple,[sample])[0].rollupReason,/未标注版位/);
  assert.equal(load(multiple,{...input,placement:'信息流'}).next[0].dailyMeasurements.length,2);
  const launch=load({...row,launchDate:sample.date},input);
  assert.equal(launch.eligible,0);assert.match(ctx.dailyImportMessage(launch),/上线日/);
});

test('manual entry switches placement without reusing another placement’s figures',()=>{
  const ctx=app(),date=dates[2];
  const row={id:1,state:'实验中',logs:[],title:'版位录入',placements:['搜索','信息流'],experimentId:'E',primaryMetric:'消耗',unit:'元',
    dailyMeasurements:[{...data(date,'元'),placement:'搜索',control:71,treatment:81},{...data(date,'元'),placement:'信息流',control:41,treatment:51}]};
  let html='';
  Object.assign(ctx,{rows:[row],dhead:()=>'',openDialog:value=>{html=value;},byPoolRank:()=>0});
  ctx.dailyForm(1,date,{placement:'信息流'},'实验中',true);
  assert.match(html,/data-fixed-demand/);
  assert.match(html,/type="hidden" name="demandId" value="1"/);
  assert.doesNotMatch(html,/<select name="(?:demandId|entryScope)"/);
  ctx.dailyForm(1,date,{placement:'信息流'});
  assert.match(html,/<select name="demandId"/);
  assert.match(html,/name="placement" required/);assert.match(html,/value="信息流" selected/);
  assert.match(html,/name="control"[^>]*value="41"/);assert.match(html,/name="treatment"[^>]*value="51"/);
  ctx.dailyForm(1,date);
  assert.match(html,/请选择版位/);assert.doesNotMatch(html,/name="control"[^>]*value="(41|71)"/);
  row.placements=['搜索'];
  ctx.dailyForm(1,date);
  assert.match(html,/value="搜索" selected/);assert.match(html,/name="control"[^>]*value="71"/);
});

test('cosmetic edits keep exact SID joins, observations and segment; a strategy change opens a new segment',()=>{
  const ctx=app(),arms=[
    {role:'control',name:'基线',sid:'A1,A2',strategy:'线上',share:50},
    {role:'treatment',name:'算法',sid:'B1,B2',strategy:'调权',share:50}
  ];
  const row={sid:'B1,B2',sidStart:'2026-11-22',logs:[],experimentArms:arms,
    dailyMeasurements:[data('2026-11-24')],metricGroups:[{name:'算法',sid:'B1,B2',controlSid:'A1,A2',days:[]}]};
  const opts={start:'2026-11-29',reason:''};
  const reordered=arms.map(a=>({...a,sid:a.sid.split(',').reverse().join('，')}));
  assert.equal(ctx.saveArmConfiguration(row,reordered,opts,updatedAt),row);
  reordered[1].name='算法乙';
  const renamed=ctx.saveArmConfiguration(row,reordered,opts,updatedAt);
  assert.equal(ctx.runNumber(renamed),1);
  assert.equal(renamed.experimentArms[1].sid,'B1,B2');
  assert.equal(renamed.metricGroups[0].name,'算法乙');
  assert.equal(renamed.dailyMeasurements,row.dailyMeasurements);
  assert.equal(renamed.sidStart,row.sidStart);
  reordered[1].strategy='换排序';
  assert.throws(()=>ctx.saveArmConfiguration(renamed,reordered,opts,updatedAt),/原因/);
  const next=ctx.saveArmConfiguration(renamed,reordered,{...opts,reason:'新策略'},updatedAt);
  assert.equal(ctx.runNumber(next),2);
  assert.deepEqual(next.segmentHistory[0].dailyMeasurements,row.dailyMeasurements);
});

test('shared experiment setup applies settings and SID changes atomically to the selected segment',()=>{
  const ctx=app(),row={id:9,logs:[],sid:'B',sidStart:'2026-11-21',experimentId:'old',
    placements:['feed'],trackingPlacements:['old-feed','search'],mergeTrackingPlacements:true,source:'historic note',guardrail:'old guardrail',experimentArms:[
      {role:'control',name:'control',sid:'A',strategy:'baseline'},
      {role:'treatment',name:'variant',sid:'B',strategy:'variant'}]};
  const field=(value='')=>({value,defaultValue:value});
  const elements=Object.fromEntries(['experimentId','launchDate','expStart','primaryMetric','unit','guardrail','source','armStart','armEnd','armReason'].map(k=>[k,field(row[k]||'')]));
  elements.armStart=field('2026-11-30');
  const arms=row.experimentArms.map(a=>({...a}));
  const panel={dataset:{baseline:ctx.experimentSetupBaseline(row),run:'1',draftBaseline:'original'},
    querySelectorAll:()=>arms.map(a=>({dataset:{armRole:a.role},
      querySelector:key=>field(a[{'[data-arm-name]':'name','[data-arm-strategy]':'strategy','[data-arm-sid]':'sid','[data-arm-share]':'share'}[key]])}))};
  const form={elements,querySelector:()=>panel};
  panel.dataset.initial=JSON.stringify(ctx.armInputs(panel));ctx.draftValues=()=> 'edited';
  elements.did_start=field();elements.did_baselineEnd=field();elements.did_end=field();
  elements.did_start.value='2026-11-21';elements.launchDate.value='2026-11-24';
  const rolling=ctx.applyExperimentSetup(row,form,updatedAt);
  assert.equal(rolling.didWindows[0].endMode,'segment');
  assert.equal(ctx.currentDidWindow(rolling).end,'2026-11-29');
  elements.did_end.value='2026-11-29';
  const metadata=ctx.applyExperimentSetup(row,form,updatedAt);
  assert.equal(ctx.runNumber(metadata),1);assert.equal(metadata.guardrail,'old guardrail');assert.equal(ctx.currentDidWindow(metadata).intervention,'2026-11-24');
  assert.throws(()=>ctx.applyExperimentSetup(metadata,form,updatedAt),/配置已更新/);
  arms[1].sid='C';elements.armReason.value='rollout';
  elements.launchDate.defaultValue=metadata.launchDate;
  for(const key of ['did_start','did_end'])elements[key].value='';
  panel.dataset.baseline=ctx.experimentSetupBaseline(metadata);
  const next=ctx.applyExperimentSetup(metadata,form,updatedAt);
  assert.equal(ctx.currentDidWindow(next),undefined);assert.equal(ctx.currentDidWindow(next.segmentHistory[0]).end,'2026-11-29');
  assert.equal(next.sid,'C');assert.equal(next.experimentId,'old');assert.equal(next.mergeTrackingPlacements,undefined);
  assert.equal(next.segmentHistory[0].experimentId,'old');assert.equal(next.segmentHistory[0].guardrail,'old guardrail');
  assert.equal(next.segmentHistory[0].experimentArms[1].sid,'B');assert.deepEqual(next.segmentHistory[0].placements,['feed']);
  assert.deepEqual(ctx.trackPlacements(next),['feed']);
  assert.deepEqual(ctx.trackPlacements(next.segmentHistory[0]),['old-feed','search']);
  assert.equal(next.source,'historic note');assert.deepEqual(ctx.trackPlacements(metadata),['old-feed','search']);
  const reassigned=ctx.withDemandPlacements(metadata,['search']);
  assert.deepEqual(ctx.trackPlacements(reassigned),['search']);assert.equal(reassigned.mergeTrackingPlacements,undefined);
  assert.equal(row.segmentHistory,undefined);assert.equal(row.sid,'B');
});

test('experiment and demand editors share placement enums, preserve untouched legacy scope and support clearing',()=>{
  const ctx=app(),row={id:1,logs:[],sid:'B',placements:['需求入口'],trackingPlacements:['旧入口'],segmentHistory:[{placements:['封存入口']}]};
  ctx.workspaceState={access:{placementPresets:['首页','搜索']}};
  const html=ctx.placementPicker('segmentPlacements',ctx.trackPlacements(row),row,'未指定');
  assert.match(html,/name="segmentPlacements" value="旧入口" checked/);
  assert.match(html,/历史值/);assert.match(html,/value="搜索"/);assert.doesNotMatch(html,/data-placement-new/);
  const box=(name,value,defaultChecked,checked)=>({type:'checkbox',name,value,defaultChecked,checked});
  const save=(...elements)=>ctx.applyExperimentSetup(row,{elements,querySelector:()=>null},updatedAt);
  const outer=box('placements','首页',false,true);
  assert.equal(save(box('segmentPlacements','旧入口',true,true)),row);
  assert.deepEqual(Array.from(save(outer).placements),['首页']);
  const result=save(outer,box('segmentPlacements','首页',true,false),box('segmentPlacements','搜索',false,true));
  assert.deepEqual(Array.from(result.placements),['搜索']);
  assert.equal(result.trackingPlacements,undefined);assert.equal(result.segmentHistory,row.segmentHistory);
  assert.deepEqual(Array.from(save(box('segmentPlacements','旧入口',true,false)).placements),[]);
});

test('SID next-day follow and manual overrides survive date edits, clearing and segment rollover',()=>{
  const c=app();
  for(const [day,next] of [['2026-12-02','2026-12-03'],['2026-12-31','2027-01-01'],['2024-02-28','2024-02-29'],['2026-02-28','2026-03-01']])
    assert.equal(c.sidNextDay(day),next);
  const el={armStart:{value:'2026-12-02'},expStart:{value:''},expStartMode:{value:'follow'}};
  c.updateStartControls(el,{target:el.armStart},true);assert.equal(el.expStart.value,'2026-12-03');
  el.expStart.value='2026-12-04';c.updateStartControls(el,{target:el.expStart},false);
  assert.equal(el.expStartMode.value,'manual');
  el.armStart.value='2026-12-05';c.updateStartControls(el,{target:el.armStart},true);assert.equal(el.expStart.value,'2026-12-04');
  el.expStartMode.value='follow';c.updateStartControls(el,{target:el.expStartMode},false);assert.equal(el.expStart.value,'2026-12-06');
  el.armStart.value='';c.updateStartControls(el,{target:el.armStart},true);assert.equal(el.expStart.value,'2026-12-06');
  const legacy={logs:[],sid:'B',sidStart:'2026-11-20',expStart:'2026-11-22'};
  assert.equal(c.experimentStartMode(legacy),'manual');
  const switched=c.switchSegment(legacy,{sid:'C',original:'B',reason:'放量',start:'2026-11-25'},updatedAt,'2026-11-30');
  assert.equal(switched.expStart,'2026-11-26');assert.equal(switched.expStartMode,'follow');
  assert.equal(switched.segmentHistory[0].expStart,'2026-11-22');
  assert.equal(switched.segmentHistory[0].start,'2026-11-20');assert.ok(!Object.hasOwn(legacy,'expStartMode'));
  assert.equal(c.experimentStartMode({...legacy,expStart:'2026-11-21',expStartMode:'manual'}),'manual');
  assert.match(c.startDateAdvice('2026-12-02','2026-12-04'),/2026-12-03 不会取数/);
  assert.match(c.startDateAdvice('2026-12-02','2026-12-01','2026-12-04'),/推后到 2026-12-05/);
  assert.equal(c.startDateAdvice('','2026-12-04'),'');
  assert.equal(c.startDateAdvice('2026-12-02','2026-12-03'),'');
});


test('December switch separates the first A/B day from the event and checks DID conflicts together',()=>{
  const ctx=app(),sidStart='2026-12-08',first='2026-12-09',end='2026-12-10';
  const arms=[{role:'control',sid:'C'},{role:'treatment',sid:'T'}];
  const dates=['2026-12-01','2026-12-07',sidStart,first,end];
  const group={controlSid:'C',sid:'T',placement:'feed',name:'策略',days:dates.map(date=>({date,updatedAt:'2026-12-11T01:00:00+08:00',values:[100,100,20,20,50,65,2,3]}))};
  const row={sidStart,expStart:first,experimentArms:arms,metricGroups:[group],dailyMeasurements:[]};
  ctx.reportToday=()=> '2026-12-11';
  assert.deepEqual(Array.from(ctx.groupDays(row,group),d=>d.date),[first,end]);
  assert.deepEqual(Array.from(ctx.groupDays({...row,launchDate:first},group),d=>d.date),[end]);
  const w={...ctx.didSeries(row),start:dates[0],intervention:sidStart,end:'2026-12-07'};
  const error=ctx.didDateError(row,w);
  assert.match(error,/最早可选 2026-12-09/);assert.match(error,/核实当时的两组 SID/);
  assert.match(ctx.didDateError(row,{...w,end:sidStart}),/最早可选/);
  const saved={...w,baselineScope:'same-sids',end:'',endMode:'segment'};
  const current=ctx.currentDidWindow({...row,didWindows:[saved]});
  assert.equal(current.end,end);assert.equal(ctx.didDateError(row,saved),'');
  const estimate=ctx.didEstimate(row,current,end);
  assert.deepEqual(Array.from(estimate.pre.dates),dates.slice(0,2));
  assert.deepEqual(Array.from(estimate.post.dates),[first,end]);
  assert.match(ctx.didDateError({...row,segmentHistory:[{}]},saved),/历史分段/);
  assert.equal(ctx.didEstimate({...row,segmentHistory:[{}]},current,end).pre.count,0);
  ctx.reportToday=()=> '2026-12-12';
  assert.equal(ctx.resolveDidWindow(row,saved).end,'2026-12-11');
  assert.equal(ctx.resolveDidWindow({...row,closed:'2026-12-10'},saved).end,first);
  assert.equal(ctx.resolveDidWindow(row,current).end,end); // a captured report keeps its exact dates
});

test('segment and report editors share the effective day while an old DID boundary can be retained or released',()=>{
  const ctx=app(),row={sidStart:'2026-12-08',launchDate:'2026-12-10'};
  const fields={did_start:{value:'2026-12-09'},did_end:{value:'2026-12-12'}};
  const input=()=>ctx.didInputConfig(row,{elements:fields});
  assert.doesNotMatch(ctx.didDateFields(),/did_intervention|didHistoricalCut/);
  assert.equal(input().intervention,'2026-12-10');assert.equal(input().interventionMode,'segment');
  const prior={intervention:'2026-12-11'};
  assert.match(ctx.didDateFields(prior),/沿用历史 DID 分界日 2026-12-11/);
  fields.didHistoricalCut={checked:true,value:prior.intervention};
  assert.equal(input().intervention,'2026-12-11');assert.equal(input().interventionMode,undefined);
  fields.didHistoricalCut.checked=false;row.launchDate='';
  assert.equal(input().intervention,'2026-12-08');assert.equal(input().interventionMode,'segment');
});

test('DID uses only the inclusive idle period and skips days between idle traffic and the intervention',()=>{
  const c=app(),w={start:'2026-12-01',baselineEnd:'2026-12-05',intervention:'2026-12-08',end:'2026-12-10'};
  const dates=Array.from({length:10},(_,i)=>'2026-12-'+String(i+1).padStart(2,'0'));
  const source={calendar:{first:w.start,last:w.end,excluded:new Set([w.intervention])},samples:new Map(dates.map((date,i)=>
    [date,{date,control:100,treatment:i<5?100:i<8?900:120}]))};
  const result=c.estimateDidSamples(w,w.end,source);
  assert.deepEqual(Array.from(result.pre.dates),dates.slice(0,5));
  assert.deepEqual(Array.from(result.post.dates),dates.slice(8));
  assert.deepEqual([result.pre.expected,result.post.expected,result.effect],[5,2,20]);
  assert.equal(c.estimateDidSamples({...w,baselineEnd:undefined},w.end,source).pre.count,7);
  assert.match(c.didDateError({}, {...w,baselineEnd:'2026-11-30'}),/空转结束日不能早于空转开始日/);
  assert.match(c.didDateError({}, {...w,baselineEnd:w.intervention}),/空转结束日须早于/);
});

test('inherited A/B start follows the preceding effective window, not previous data or DID',()=>{
  const c=app(),first='2026-12-09',day='2026-12-14',now='2026-12-23T10:00:00+08:00';
  const old={logs:[],sid:'B',sidStart:'2026-12-06',launchDate:'2026-12-08',expStart:'2026-12-07',sidDaily:[{date:first,sid:'B'}]};
  const args={sid:'C',original:'B',reason:'策略未变，调整对照组',start:day,expStartMode:'inherit'};
  const change=(row,settings)=>c.switchSegment(row,{...args,...settings},now,'2026-12-23');
  assert.throws(()=>change({logs:[]}),/上一段/);
  assert.throws(()=>change(old,{reason:''}),/原因/);
  assert.throws(()=>change(old,{start:first}),/上一段/);
  const row=change(old);
  assert.deepEqual([row.sidStart,row.expStart,row.carryThrough,row.expStartMode],[day,first,'2026-12-13','inherit']);
  assert.equal(row.segmentHistory[0].closed,day);
  assert.equal(row.segmentHistory[0].switchReason,args.reason);
  assert.equal(row.sidDaily.length,0);
  assert.equal(row.segmentHistory[0].sidDaily.length,1);
  assert.match(c.segmentStartNotice(c.activeSegment(row)),/2026-12-09 至 2026-12-13.*新 SID.*2026-12-14/);
  assert.match(c.segmentStartNotice(row,'did'),/DID.*2026-12-15/);
  assert.match(row.logs.at(-1).text,/调整对照组/);
  c.reportToday=()=> '2026-12-23';
  const chain=change(row,{sid:'D',start:'2026-12-18'});
  const stage=c.activeSegment(chain),cal=c.experimentCalendar(stage);
  assert.equal(cal.first,first);
  for(const d of [day,'2026-12-18'])assert.equal(c.exclusionReason(cal,{date:d,updatedAt:now}),'SID 切换日');
  assert.equal(c.didCalendar(stage,{start:first,intervention:'2026-12-20'}).first,'2026-12-19');
  const days=[first,day,'2026-12-15','2026-12-18','2026-12-19'].map(date=>({date,updatedAt:now}));
  assert.deepEqual(c.groupDays(stage,{days}).map(d=>d.date),[first,'2026-12-15','2026-12-19']);
  const fresh=change(chain,{sid:'E',start:'2026-12-21',expStartMode:'follow'});
  assert.equal(fresh.expStart,'2026-12-22');
  assert.equal(fresh.priorSwitchDays,undefined);
  assert.equal(fresh.carryThrough,undefined);
  assert.equal(fresh.segmentHistory.at(-1).expStart,first);
});

test('daily highlights use demand or company primary metric and exact aggregate boundaries with or without a traffic plan',()=>{
  const ctx=app(),[a,b,c]=dates;
  vm.runInContext(readFileSync(new URL('../dist/china-calendar.js',import.meta.url),'utf8'),ctx);
  ctx.companyProfile={primary_metric:'cost',metricLabel:'消耗',threshold:10};
  const days=[b,c].map(date=>({date,updatedAt,values:[1000,1000,200,200,520,520,11,10]}));
  const g={placement:'推荐',name:'实验',controlSid:'A',sid:'B',days};
  const row={id:7,title:'成本',state:'实验中',sidStart:a,analysisMetric:'cpa',placements:['推荐'],metricGroups:[g],logs:[]};
  const show=()=>ctx.dailyDemandRows([row],c)[0];
  assert.match(show().signal,/CPA.*达到关注阈值/);
  assert.match(ctx.dailyEvidenceLine(show()),/CPA \+10%/);
  assert.doesNotMatch(ctx.dailyEvidenceLine(show()),/等流量消耗|流量 —/);
  assert.doesNotMatch([...show().stages[0].placements.values()][0][0].summary,/按等流量折算/);
  assert.match(ctx.dailyMarkdown([show()]),/实验数据.*CPA \+10%/);
  row.guardrail='有效 CPA 上涨 12% 先暂停';
  assert.match(ctx.dailyEvidenceLine(show()),/普通 CPA \+10%.*有效 CPA 需另行核对/);
  assert.match(ctx.reportExperiments([row],{start:b,through:c,weekly:true}).observations.join(' '),/普通 CPA.*有效 CPA 需另行核对/);
  delete row.guardrail;
  delete row.analysisMetric;
  ctx.companyProfile={primary_metric:'cpa',metricLabel:'CPA',threshold:10};
  for(const d of days)d.values=[1000,1000,200,200,520,572,6,6];
  assert.match(show().signal,/CPA.*达到关注阈值/);
  days[0].values[5]=571.9999999999999;
  assert.equal(show().signal,'');
  for(const d of days)d.values[7]=0;
  assert.match(ctx.dailyEvidenceLine(show()),/CPA.*缺少.*分母/);
  assert.equal(show().signal,'');
  const plain=ctx.dailyDemandRows([{id:9,title:'非实验项目',state:'开发中',logs:[]}],c)[0];
  assert.equal(ctx.dailyEvidenceLine(plain),'暂无实验记录');
  assert.equal(plain.signal,'');
  row.experimentArms=[{role:'control',name:'基线',sid:'A'},{role:'control',name:'新增',sid:'C'},
    {role:'treatment',name:'实验',sid:'B'}];
  assert.match(ctx.dailyEvidenceLine(show()),/对照 C.*待出数/);
});
