'use strict';

let selectedExperiment = null;
let experimentAnalysisMethod='ordinary';
let reportMethodScope='';
function experimentDefaultMethod(stage){
  return typeof summaryDidWindow==='function'&&summaryDidWindow(stage)?'did':'ordinary';
}
function openReportMethod(key,stage){
  // A different segment should not inherit the previous experiment's method.
  if(key!==reportMethodScope){
    experimentAnalysisMethod=experimentDefaultMethod(stage);
    reportMethodScope=key;
  }
}
const experimentMethods={ordinary:'普通实验分析',did:'DID 分析'};

const reportPlacementSelections=new Map();
function reportPlacementScope(company,id,stage){
  const configured=trackPlacements(stage);
  const options=[...new Set((configured.length?configured:[...observedPlacements(stage),...(stage.dailyMeasurements||[]).map(day=>day.placement)]).filter(Boolean))];
  const key=JSON.stringify([company,id,stage.number]);
  const saved=reportPlacementSelections.get(key);
  const selected=options.filter(name=>saved?.includes(name));
  return {key,options,selected:selected.length?selected:options};
}
function reportAnalysisStage(stage,scope,method){
  return typeof analysisTemplates==='undefined'?workspacePlacementStage(stage,scope):analysisTemplates.stageView(stage,scope,method);
}
function reportFilterBar(scope,stage,method,actions=''){
  return typeof analysisTemplates==='undefined'?reportPlacementFilter(scope)+actions:analysisTemplates.toolbar(scope,stage,method,actions);
}
function reportPlacementFilter(scope){
  if(!scope.options.length)return '';
  const label=scope.selected.length===scope.options.length?'全部版位':scope.selected.length===1?scope.selected[0]:'已选 '+scope.selected.length+' 个版位';
  return '<details class="report-place-filter" data-report-place-key="'+esc(scope.key)+'"><summary>流量版位　<b>'+esc(label)+'</b></summary>'+
    '<fieldset><legend>选择流量版位</legend><label><input type="checkbox" data-report-places-all '+(scope.selected.length===scope.options.length?'checked':'')+'>全部版位</label>'+scope.options.map(name=>'<label><input type="checkbox" data-report-place value="'+esc(name)+'" '+(scope.selected.includes(name)?'checked':'')+'>'+esc(name)+'</label>').join('')+
    '<div><button type="button" class="primary" data-report-places-apply>应用</button></div></fieldset></details>';
}
document.addEventListener('change',e=>{
  const menu=e.target.closest?.('.report-place-filter');
  if(!menu)return;
  const boxes=[...menu.querySelectorAll('[data-report-place]')],all=menu.querySelector('[data-report-places-all]');
  if(e.target===all)for(const box of boxes)box.checked=all.checked;
  all.checked=boxes.every(b=>b.checked);
  all.indeterminate=!all.checked&&boxes.some(b=>b.checked);
  menu.querySelector('[data-report-places-apply]').disabled=!boxes.some(b=>b.checked);
});
document.addEventListener('click',e=>{
  const menu=e.target.closest('.report-place-filter');
  for(const opened of document.querySelectorAll('.report-place-filter[open]'))if(opened!==menu)opened.open=false;
  if(!menu)return;
  const boxes=[...menu.querySelectorAll('[data-report-place]')];
  if(!e.target.closest('[data-report-places-apply]'))return;
  const selected=boxes.filter(b=>b.checked).map(b=>b.value);
  if(!selected.length)return;
  if(typeof analysisTemplates!=='undefined')analysisTemplates.adjustPlaces({key:menu.dataset.reportPlaceKey},selected.length===boxes.length?[]:selected);
  if(selected.length===boxes.length)reportPlacementSelections.delete(menu.dataset.reportPlaceKey);
  else reportPlacementSelections.set(menu.dataset.reportPlaceKey,selected);
  menu.open=false;
  menu.dispatchEvent(new CustomEvent('report-placements-changed',{bubbles:true}));
});
document.addEventListener('toggle',e=>{
  const menu=e.target;
  if(!menu.matches?.('.report-place-filter'))return;
  const all=menu.querySelector('[data-report-places-all]');
  all.indeterminate=!all.defaultChecked;
  if(menu.open)return;
  for(const box of menu.querySelectorAll('input'))box.checked=box.defaultChecked;
  menu.querySelector('[data-report-places-apply]').disabled=false;
},true);
document.addEventListener('keydown',e=>{
  const menu=e.target.closest?.('.report-place-filter[open]');
  if(menu&&e.key==='Escape'){menu.open=false;menu.querySelector('summary').focus();}
});
function workspacePlacementStage(stage,scope){
  if(scope.selected.length===scope.options.length)return stage;
  const selected=new Set(scope.selected),inScope=row=>selected.has(row.placement);
  const windowInScope=w=>!w.placements?.length||w.placements.some(p=>selected.has(p));
  const windowSubset=w=>({...w,placements:(w.placements?.length?w.placements:scope.selected).filter(p=>selected.has(p))});
  const filtered={...stage,reportOriginal:stage,placements:scope.selected,trackingPlacements:scope.selected,
    metricGroups:(stage.metricGroups||[]).filter(inScope),sidDaily:(stage.sidDaily||[]).filter(inScope),
    dailyMeasurements:(stage.dailyMeasurements||[]).filter(inScope),dailyRevisions:(stage.dailyRevisions||[]).filter(inScope),
    partitionDelays:(stage.partitionDelays||[]).filter(d=>!d.placement||inScope(d)),
    didWindows:(stage.didWindows||[]).filter(windowInScope).map(windowSubset),
    manualObservations:(stage.manualObservations||[]).filter(windowInScope).map(windowSubset),
    manualWindow:stage.manualWindow&&windowInScope(stage.manualWindow)?windowSubset(stage.manualWindow):null,
    control:'',treatment:''};
  // Rebind only a filtered-out default, never a saved reference or a different
  // SID pair. Ambiguous matches stay unselected until the user chooses one.
  for(const w of filtered.didWindows){
    if(!w.observationSource||w.observationSource==='daily')continue;
    const prior=didSources(stage,w).find(o=>o.key===w.observationSource)?.group;
    if(!prior||selected.has(prior.placement))continue;
    const matches=didSources(filtered,w).filter(({group:g})=>w.placements.includes(g.placement)&&
      g.controlSid===prior.controlSid&&g.sid===prior.sid&&!!g.custom===!!prior.custom);
    if(matches.length===1)w.observationSource=matches[0].key;
  }
  return filtered;
}

function experimentMethodControls(method=experimentAnalysisMethod,member=false,actions=''){
  const attr=member?'data-member-method':'data-analysis-method';
  return '<header class="experiment-report-heading"><h3>实验报告</h3><div class="seg" role="group" aria-label="分析方法">'+Object.entries(experimentMethods).map(([key,label])=>
    '<button type="button" '+attr+'="'+key+'" aria-pressed="'+(key===method)+'" class="'+(key===method?'active':'')+'">'+label+'</button>').join('')+'</div>'+actions+'</header>';
}
function workspaceDownload(row,stage,groups){
  const did=experimentAnalysisMethod==='did';
  const available=did?stage.didWindows?.some(w=>validDidWindow(resolveDidWindow(stage,w))&&didSeriesMatches(w,didSeries(stage))):
    groups.length||stage.dailyMeasurements?.length||stage.didWindows?.length||manualRecords(stage).length;
  return available?'<div class="exp-actions"><button class="outline" data-group-export data-report-method="'+experimentAnalysisMethod+'" data-report-row="'+row.id+'" data-report-stage="'+stage.number+'">'+(did?'下载 DID 报告':'下载实验报告')+'</button></div>':'';
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-analysis-method]');
  if(!button||button.dataset.analysisMethod===experimentAnalysisMethod)return;
  const row=rows.find(r=>r.id===selectedExperiment);
  if(!row)return;
  const tools=button.closest('.exp-detail')?.querySelector('[data-analysis-scope]');
  if(tools)analysisTemplates.forget(JSON.parse(tools.dataset.analysisScope));
  experimentAnalysisMethod=button.dataset.analysisMethod;
  if(typeof reportDates!=='undefined')reportDates.remember(row);
  $('#exp-content').innerHTML=experimentDetail(row);
  $('#exp-content [aria-pressed="true"][data-analysis-method]').focus({preventScroll:true});
});
const defaultExperimentScope='实验中';
let experimentScope=defaultExperimentScope;
const experimentScopes=['全部','实验中','已结束'];
function matchesExperimentScope(row,scope,state=row.state){
  return scope==='全部'||state===scope;
}
function scopeForExperimentTarget(row,scope=defaultExperimentScope,state=row?.state){
  if(!row||scope==='全部'||(scope===state&&hasLinkedExperiment(row)))return scope;
  return experimentScopes.includes(state)&&hasLinkedExperiment(row)?state:'全部';
}
function experimentScopeButtons(attr,scope,counts){
  return '<div class="seg" role="group" aria-label="实验状态">'+experimentScopes.map(v=>
    '<button type="button" '+attr+'="'+v+'" aria-pressed="'+(v===scope)+'" class="'+(v===scope?'active':'')+'">'+v+
    (counts?' <span class="exp-filter-count">'+counts[v]+'</span>':'')+'</button>').join('')+'</div>';
}
function currentDaily(row) {
  return (row.dailyMeasurements || []).filter(s=>s.experimentId===row.experimentId &&
    experimentMetricLabel(s.metric)===experimentMetricLabel(row.primaryMetric) && s.unit===(row.unit||'')).sort((a,b)=>b.date.localeCompare(a.date));
}
function dailyPlacementOptions(row){
  return [...new Set([...(row.placements||[]),...(row.trackingPlacements||[])])];
}
function dailyPlacement(sample,options=[]){
  const place=typeof sample.placement==='string'?sample.placement.trim():'';
  return place||(options.length===1?options[0]:'');
}
// A daily series has one observation per date. Volumes can be added across
// placements. Rates require raw numerators and denominators from a group report.
function dailyRollups(row,samples,selected=trackPlacements(row)){
  const options=dailyPlacementOptions(row),series=new Map(),result=[];
  for(const sample of samples){
    const key=JSON.stringify([sample.experimentId,experimentMetricLabel(sample.metric),sample.unit]);
    if(!series.has(key))series.set(key,{places:new Set(),dates:new Map()});
    const part=series.get(key),place=dailyPlacement(sample,options);
    if(place)part.places.add(place);
    if(!part.dates.has(sample.date))part.dates.set(sample.date,new Map());
    const byPlace=part.dates.get(sample.date);
    // An explicitly attributed correction takes precedence over a legacy row.
    if(!byPlace.has(place)||sample.placement)byPlace.set(place,sample);
  }
  for(const {places,dates} of series.values()){
    const required=selected.length?selected:[...new Set([...options,...places])];
    for(const byPlace of dates.values()){
      const unplaced=byPlace.get('');
      if(unplaced&&!selected.length&&!options.length){result.push(unplaced);continue;}
      const parts=required.map(place=>byPlace.get(place));
      const first=parts.find(Boolean)||unplaced||byPlace.values().next().value;
      const missing=required.filter(place=>!byPlace.has(place));
      let reason='';
      if(missing.length){
        reason=unplaced&&options.length>1?'历史日报未标注版位':'缺少版位日报：'+missing.join('、');
      }else if(parts.length>1){
        if(parts.some(savedBeforeDayEnd))reason='部分版位尚未确认完整日';
        else if(!['消耗','曝光','点击','深转化'].includes(first.metric))reason='跨版位比率需要分子和分母';
      }
      if(reason){result.push({...first,rollupReason:reason});continue;}
      if(parts.length<2){result.push({...first,placement:required[0]||''});continue;}
      result.push({...first,rollupPlacements:required,
        control:parts.reduce((sum,s)=>sum+s.control,0),treatment:parts.reduce((sum,s)=>sum+s.treatment,0),
        source:[...new Set(parts.map(s=>s.source))].join('、')});
    }
  }
  return result.sort((a,b)=>b.date.localeCompare(a.date));
}
function spendSeriesRow(row){
  return {...row,primaryMetric:'消耗',unit:row.primaryMetric==='消耗'?(row.unit||'元'):'元'};
}
function partitionSidMembers(value){
  return String(value||'').split(/[,，、]/).map(id=>id.trim()).filter(Boolean);
}
function matchingPartitionDelays(stage,sids){
  const delays=stage.partitionDelays||[];
  if(!delays.length)return [];
  const members=new Set((sids||[stage.sid,...knownArms(stage).map(arm=>arm.sid)]).flatMap(partitionSidMembers));
  return delays.flatMap(part=>{
    const matched=partitionSidMembers(part.sid).filter(id=>!members.size||members.has(id));
    return matched.length?[{date:part.dt,sids:matched}]:[];
  });
}
function delayedPartitionDates(stage,sids){
  return new Set(matchingPartitionDelays(stage,sids).map(part=>part.date));
}
function experimentCalendar(row,identity=didSeries(row),today=reportToday(),sids) {
  const launch=row.launchDate||'';
  const excluded=new Map();
  for(const date of row.reportDateFilter?.excluded||[])excluded.set(date,'报告已排除');
  if(launch)excluded.set(launch,'上线日');
  const switchIn=row.sidStart||row.start, switchOut=row.closed;
  if(row.expStartMode==='inherit')for(const date of row.priorSwitchDays||[])excluded.set(date,'SID 切换日');
  if(switchIn)excluded.set(switchIn,'SID 切换日');
  if(switchOut)excluded.set(switchOut,'SID 切换日');
  return {launch,excluded,dailyOptions:dailyPlacementOptions(row),placements:row.trackingPlacements??row.placements??[],observationStart:row.expStart,end:row.expEnd,delayed:delayedPartitionDates(row,sids),first:row.expStartMode==='inherit'?row.expStart:switchIn?revDay(switchIn,1):'',last:[revDay(switchOut && switchOut<today?switchOut:today,-1),row.reportDateFilter?.through].filter(Boolean).sort()[0],today};
}
function savedBeforeDayEnd(sample) {
  const time=Object.hasOwn(sample,'confirmedAt')?sample.confirmedAt:sample.updatedAt;
  return !(Date.parse(time)>=Date.parse(sample.date+'T00:00:00+08:00')+86400000);
}
function exclusionReason(cal,sample) {
  if(cal.excluded.has(sample.date))return cal.excluded.get(sample.date);
  if(sample.date>=cal.today)return '自然日尚未结束';
  if(sample.date<cal.first || sample.date>cal.last)return '段外日期';
  if(cal.delayed.has(sample.date))return '分区延迟';
  if(savedBeforeDayEnd(sample))return '待补录完整日报';
  return '';
}
function observationDateReason(cal,date){
  if(cal.launch&&date<=cal.launch)return '上线前';
  if(cal.observationStart&&date<cal.observationStart)return '观察期开始前';
  if(cal.end&&date>cal.end)return '观察期结束后';
  return '';
}
function ordinaryExclusionReason(cal,sample){
  if(sample.rollupReason)return sample.rollupReason;
  const place=cal.placement??(sample.metric?dailyPlacement(sample,cal.dailyOptions||[]):sample.placement);
  if(cal.placements?.length&&!sample.rollupPlacements&&!cal.placements.includes(place))return !place&&sample.metric?'历史日报未标注版位':'所选版位之外';
  return exclusionReason(cal,sample)||observationDateReason(cal,sample.date);
}
function completeDaily(row){
  const cal=experimentCalendar(row);
  return dailyRollups(row,currentDaily(row)).filter(s=>!ordinaryExclusionReason(cal,s));
}
function completeSpendDays(stage){
  return completeDaily(spendSeriesRow(stage));
}
function hasLinkedExperiment(r){
  return experimentKeys.some(k=>r[k]!=null && r[k]!=='') || r.state==='实验中' || !!(r.trackedExperiment || r.experimentArms?.length || r.segmentHistory?.length || r.dailyMeasurements?.length || r.metricGroups?.length || r.sid);
}
function trackedExperiments() {
  return rows.filter(r=>!r.archived && hasLinkedExperiment(r))
    .sort((a,b)=>Number(b.state==='实验中')-Number(a.state==='实验中') || b.updated.localeCompare(a.updated));
}
function snapshotKey(s,options) { return JSON.stringify([s.experimentId,experimentMetricLabel(s.metric),s.unit,s.date,dailyPlacement(s,options)]); }
function applyDailyBatch(records, payload, now=new Date().toISOString()) {
  if (payload?.schemaVersion!==1 || payload.timezone!==dailyTimezone || !Array.isArray(payload.records) || !payload.records.length)
    throw new Error('请使用版本 1 的日报 JSON，统计时区为 Asia/Shanghai，records 至少包含一条记录。');
  const lookup = new Map(records.map(r=>[r.id,r]));
  const changed = new Map(), batchKeys = new Set(), imported = [];
  let count = 0;
  for (const [i,entry] of payload.records.entries()) {
    const fail = message => {throw new Error('第 '+(i+1)+' 条：'+message)};
    if (!entry || typeof entry!=='object') fail('日报格式有误。');
    const row=lookup.get(entry.demandId);
    if (!row || row.archived) fail('关联需求不存在或已归档。');
    for (const k of ['experimentId','metric','date','source']) {
      if (typeof entry[k]!=='string' || !entry[k].trim()) fail('缺少 '+k+'。');
    }
    if (entry.unit!=null && typeof entry.unit!=='string') fail('unit 应为文本。');
    const {date,control,treatment}=entry;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date+'T00:00:00Z')) ||
      new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date) fail('日期无效。');
    if(date>reportToday())fail('统计日不能晚于北京时间今天。');
    if(!Number.isFinite(control)||!Number.isFinite(treatment)) fail('对照组和实验组必须是有限数值。');
    checkSegmentEntry(row,entry,fail);
    const options=dailyPlacementOptions(row);
    if(entry.placement!=null&&(typeof entry.placement!=='string'||entry.placement.trim().length>120))fail('版位名称应为 120 字以内的文本。');
    const placement=dailyPlacement(entry,options);
    if(!placement&&options.length>1)fail('有多个流量版位，请填写 placement：'+options.join('、'));
    const sample={...(placement?{placement}:{}),experimentId:entry.experimentId.trim(),metric:entry.metric.trim(),unit:(entry.unit||'').trim(),
      date,control,treatment,source:entry.source.trim()};
    const series=row.dailyMeasurements||[];
    const auxiliarySpend=sample.metric==='消耗'&&row.primaryMetric&&row.primaryMetric!=='消耗'&&sample.unit==='元';
    if ((row.experimentId && row.experimentId!==sample.experimentId) || (!auxiliarySpend&&
      ((row.primaryMetric && experimentMetricLabel(row.primaryMetric)!==experimentMetricLabel(sample.metric))||((row.unit||series.length)&&(row.unit||'')!==sample.unit))))fail('实验编号、日报指标或单位与需求不一致。');
    const key=snapshotKey(sample,options), batchKey=JSON.stringify([row.id,key]);
    if (batchKeys.has(batchKey)) fail('同一批次含重复观测，每个统计日、指标和版位只能有一条。');
    batchKeys.add(batchKey);
    imported.push({id:row.id,sample});
    const prior=series.filter(s=>snapshotKey(s,options)===key);
    const old=prior.find(s=>s.placement)||prior[0];
    const finalizing=old && savedBeforeDayEnd(old) && !savedBeforeDayEnd({...sample,updatedAt:now});
    if (prior.length===1 && !finalizing && Object.keys(sample).every(k=>sample[k]===old[k])) continue;
    const updated={...row,experimentId:sample.experimentId,primaryMetric:row.primaryMetric||sample.metric,unit:auxiliarySpend?row.unit:sample.unit,
      dailyMeasurements:[...series.filter(s=>snapshotKey(s,options)!==key),{...sample,updatedAt:now}],updated:now};
    // Bind dates configured before the first measurement to the imported experiment series.
    if(row.didWindows?.length&&(!row.experimentId||!row.primaryMetric)){
      const pending=storedDidWindow(row);
      if(pending)updated.didWindows=row.didWindows.map(w=>w===pending?{...w,...didSeries(updated)}:w);
    }
    if(old)updated.dailyRevisions=[...(row.dailyRevisions||[]),...prior.map(previous=>({...previous,supersededAt:now}))];
    lookup.set(row.id,updated);
    changed.set(row.id,(changed.get(row.id)||0)+1);
    count++;
  }
  const next=records.map(row=>{
    if (!changed.has(row.id)) return row;
    return {...lookup.get(row.id),logs:[...row.logs,{at:now,text:'更新 '+changed.get(row.id)+' 条实验日报'}]};
  });
  const summaries=new Map(),excluded=new Map();
  for(const {id,sample} of imported){
    const row=lookup.get(id);
    if(!summaries.has(id)){
      const calendar=experimentCalendar(row),key=s=>JSON.stringify([s.experimentId,experimentMetricLabel(s.metric),s.unit,s.date]);
      const reasons=new Map(dailyRollups(row,row.dailyMeasurements).map(s=>[key(s),ordinaryExclusionReason(calendar,s)]));
      summaries.set(id,{calendar,reasons,key});
    }
    const {calendar,reasons,key}=summaries.get(id);
    const placementReason=calendar.placements.length&&!calendar.placements.includes(dailyPlacement(sample,calendar.dailyOptions))?'所选版位之外':'';
    const reason=placementReason||reasons.get(key(sample));
    if(reason)excluded.set(reason,(excluded.get(reason)||0)+1);
  }
  const retained=[...excluded.values()].reduce((n,v)=>n+v,0);
  return {next,count,eligible:imported.length-retained,excluded,unchanged:imported.length-count};
}
function dailyImportMessage(result){
  const reasons=[...result.excluded].map(([reason,n])=>reason+' '+n+' 条');
  return ['已保存 '+result.count+' 条',result.unchanged?'重复 '+result.unchanged+' 条':'','可统计 '+result.eligible+' 条',...reasons].filter(Boolean).join(' · ');
}

async function commitDaily(payload) {
  const result=applyDailyBatch(rows,payload),{next,count}=result;
  if(count && !await save(next)) throw new Error('实验数据未写入数据库。');
  if (!count) rows=next;
  return result;
}

function trendChart(series,metric) {
  if (series.length<2) return '<p class="exp-empty">记录至少两个统计日后可查看趋势。</p>';
  const end=Date.parse(series[0].date), period=86400000;
  const samples=[...series].reverse();
  const vals=samples.flatMap(s=>[s.control,s.treatment]), min=Math.min(...vals), max=Math.max(...vals);
  const start=Date.parse(samples[0].date);
  const x=d=>55+(Date.parse(d)-start)/(end-start)*480;
  const y=v=>max===min?61:108-((v-min)/(max-min))*88;
  const fmt=v=>experimentMetricLabel(metric)==='CTR'?groupNumber(v,'',false,metric):Number(v.toPrecision(5)).toLocaleString('zh-CN',{maximumSignificantDigits:5});
  const tracks=['control','treatment'].map((key,i)=>{
    const color=i?'#bd6943':'#69816a';
    let path='';
    samples.forEach((s,index)=>{
      const gap=index===0 || Date.parse(s.date)-Date.parse(samples[index-1].date)>period;
      path+=(gap?'M':'L')+x(s.date)+' '+y(s[key])+' ';
    });
    return '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2.2"/>'+samples.map(s=>'<circle cx="'+x(s.date)+'" cy="'+y(s[key])+'" r="3.5" fill="'+color+'"><title>'+s.date+' '+(i?'实验组':'对照组')+' '+(experimentMetricLabel(metric)==='CTR'?fmt(s[key]):s[key])+'</title></circle>').join('');
  }).join('');
  const bands=chartInspectionBands(samples.map(s=>({
    x:x(s.date),text:[s.date,'对照组　'+fmt(s.control)+' '+s.unit,'实验组　'+fmt(s.treatment)+' '+s.unit,'相对变化　'+relativeChange(s)].join('\n')
  })),55,535,18,112);
  return '<svg class="trend-chart" viewBox="0 0 560 142" role="group" aria-label="对照组与实验组逐日趋势，详细数值见下方日报">'+
    '<path d="M55 20H535M55 64H535M55 108H535" stroke="#e1e5de" fill="none"/>'+
    '<text x="48" text-anchor="end" y="'+(y(max)+4)+'">'+fmt(max)+'</text>'+(min===max?'':'<text x="48" text-anchor="end" y="111">'+fmt(min)+'</text>')+
    tracks+bands+'<text x="55" y="133">'+samples[0].date+'</text><text x="535" text-anchor="end" y="133">'+samples.at(-1).date+'</text></svg>';
}

function datum(value) { return value==='' || value==null?'—':esc(value); }
function groupMetricTrend(stage,group,key,days=groupDays(stage,group)){
  const [label,,unit]=groupMetrics.find(([,k])=>k===key);
  const daily=days.map(day=>({
    date:day.date,unit:unit||(key==='cost'||key==='cpa'?'元':'次'),
    control:groupTotals([day],0,group.custom)[key],treatment:groupTotals([day],1,group.custom)[key]
  })).reverse();
  return workspaceTrendAndDays(daily,label,unit);
}
function workspaceTrendAndDays(daily,label,unit){
  const plotted=daily.filter(s=>s.control!=null&&s.treatment!=null);
  return trendChart(plotted,label)+(daily.length?'<details class="trend-days"><summary>每日观测 · '+esc(experimentMetricLabel(label))+'</summary>'+
    experimentChangeTable(['统计日','对照组','实验组','原值变化'],daily.map(s=>[s.date,groupNumber(s.control,unit||s.unit,false,label),groupNumber(s.treatment,unit||s.unit,false,label),relativeLift(s.control,s.treatment)]),label)+'</details>':'');
}
function experimentTrendPanel(active,stage,pair=''){
  const linked=sidSpendReadings(stage);
  const groups=linked?.groups||scopedMetricGroups(stage);
  const shared=workspaceTrendDates(stage,groups);
  const aggregateLabel=linked&&!linked.uniquePair?'整段汇总 · ':'';
  const pairKey=g=>JSON.stringify([true,g.controlSid,g.sid]);
  const ranked=groups.map((g,i)=>({i,date:shared.get(g).at(-1)?.date||''})).sort((a,b)=>b.date.localeCompare(a.date));
  const chosen=pair?ranked.filter(({i})=>pairKey(groups[i])===pair):[];
  const spendGroup=chosen.length===1?chosen[0]:ranked[0];
  const spendDays=completeSpendDays(stage);
  const hasDailySpend=spendDays.length>0;
  const fallback=demandProfile(stage),focus=stage.reportTrend||fallback.primary_metric;
  const label=groupMetrics.find(([,key])=>key===focus)?.[0]||fallback.metricLabel;
  let preferred='pending';
  if(spendGroup?.date)preferred=spendGroup.i+'/'+focus;
  if(focus==='cost' && hasDailySpend && (!spendGroup?.date || chosen.length!==1 && !aggregateLabel && spendDays[0].date>spendGroup.date))preferred='spend';
  if(preferred==='pending' && experimentMetricLabel(stage.primaryMetric)===label && completeDaily(stage).length)preferred='daily';
  const choices=groups.map((g,i)=>'<optgroup label="'+esc(g.name)+'" data-trend-pair="'+esc(pairKey(g))+'">'+groupMetrics.map(([label,key])=>{
    const value=i+'/'+key;
    return '<option value="'+value+'" '+(value===preferred?'selected':'')+'>'+esc(label)+'</option>';
  }).join('')+'</optgroup>').join('');
  const pending=preferred==='pending'?'<option value="pending" selected>趋势 · '+esc(label)+'</option>':'';
  const daily=(hasDailySpend?'<option value="spend" '+(preferred==='spend'?'selected':'')+'>'+aggregateLabel+(fallback.primary_metric==='cost'?'主指标 · ':'')+'消耗</option>':'')+
    (stage.primaryMetric&&stage.primaryMetric!=='消耗'?'<option value="daily" '+(preferred==='daily'?'selected':'')+'>'+(experimentMetricLabel(stage.primaryMetric)===fallback.metricLabel?'主指标 · ':'辅助指标 · ')+esc(experimentMetricLabel(stage.primaryMetric))+'</option>':'');
  const selector='<label>趋势指标 <select data-core-trend data-id-ref="'+active.id+'" data-run-ref="'+stage.number+'">'+pending+daily+choices+'</select></label>';
  const chart=preferred==='pending'?'<p class="exp-empty">等待完整日'+esc(label)+'数据。</p>':preferred==='spend'?workspaceTrendAndDays(spendDays,'消耗','元'):preferred==='daily'?workspaceTrendAndDays(completeDaily(stage),stage.primaryMetric,stage.unit):groupMetricTrend(stage,groups[spendGroup.i],focus,shared.get(groups[spendGroup.i]));
  return reportTrendSection(preferred.includes('/')?'各组共同完整日':'工作区日报',selector,'<span>● 对照组　<span class="test-color">● 实验组</span></span>',chart);
}
document.addEventListener('change',e=>{
  const select=e.target;
  if(!select.hasAttribute?.('data-core-trend'))return;
  const row=rows.find(r=>r.id===Number(select.dataset.idRef));
  const stage=row&&allSegments(row).find(s=>s.number===Number(select.dataset.runRef));if(!stage)return;
  updateWorkspaceTrend(select,reportAnalysisStage(overviewStage(row,stage),reportPlacementScope(companyId,row.id,stage),'ordinary'));
  const workspace=select.closest('[data-workspace-report]');
  const pair=select.selectedOptions?.[0]?.parentElement?.dataset.trendPair;
  if(workspace&&pair&&workspace.dataset.focusPair!==pair&&workspace.querySelector('.experiment-focus')){
    workspace.dataset.focusPair=pair;
    markReportPair(workspace);
    rememberWorkspacePair(workspace);
  }
});
function workspaceTrendDates(stage,groups){
  const result=new Map();
  for(const {entries,shared} of workspaceComparisonScopes(stage,groups)){
    for(const {group,days} of entries)result.set(group,days.filter(d=>shared.has(d.date)));
  }
  return result;
}
function updateWorkspaceTrend(select,stage){
  const [index,key]=select.value.split('/');
  const panel=select.closest('.core-trend');
  const groups=key?(sidSpendReadings(stage)?.groups||scopedMetricGroups(stage)):[];
  panel.querySelector('h3').textContent='逐日趋势 · '+(key?'各组共同完整日':'工作区日报');
  panel.querySelector('.core-trend-plot').innerHTML=select.value==='pending'?'<p class="exp-empty">等待完整日'+esc(groupMetrics.find(([,k])=>k===stage.reportTrend)?.[0]||demandProfile(stage).metricLabel)+'数据。</p>':select.value==='spend'?workspaceTrendAndDays(completeSpendDays(stage),'消耗','元'):select.value==='daily'?workspaceTrendAndDays(completeDaily(stage),stage.primaryMetric,stage.unit):groupMetricTrend(stage,groups[index],key,workspaceTrendDates(stage,groups).get(groups[index]));
}

function workspaceOrdinaryReport(active,stage,row,linked,reportGroups,readOnly=false,hasOverview=false,focusPair=''){
  const focusLabel=demandProfile(row).metricLabel;
  const focusReadings=currentExperimentReadouts(row).filter(r=>r.metric===focusLabel);
  const evidence=experimentEvidence(stage);
  const shownEvidence=focusReadings.flatMap(r=>evidenceForReading(evidence,r));
  const takeaway='<div class="experiment-takeaway" data-run="'+stage.number+'">'+(focusReadings.length?focusReadings.map(r=>{
    const delta='change' in r?groupNumber(r.change,'%',true,r.metric):relativeChange(r);
    const quality=['CTR','CVR','CPA'].filter(label=>label!==focusLabel)
      .map(label=>'<span>'+label+' <b>'+esc(deskAux(r,label))+'</b></span>').join('');
    const range=r.start&&r.date&&r.start!==r.date?r.start+' 至 '+r.date:r.date;
    const period=[r.placement,range,r.kind].filter(Boolean).join(' · ');
    return reportTakeawayCard([r.group,focusLabel,r.comparison||'相对变化'].filter(Boolean).join(' · '),delta,period,quality,
      [r.basis,'对照 '+groupNumber(Number(r.control),r.unit,false,r.metric),'实验 '+groupNumber(Number(r.treatment),r.unit,false,r.metric)].filter(Boolean).join(' · '),evidenceMarkup(evidenceForReading(evidence,r)));
  }).join(''):'<p>'+esc(focusLabel)+' · 待完整日数据</p>')+evidence.filter(e=>!shownEvidence.includes(e)).map(e=>'<div>'+evidenceMarkup([e])+'</div>').join('')+'</div>';
  const groups=readOnly?(reportGroups.length?'<section class="group-review"><h3>实验分组报告</h3>'+reportGroups.map(g=>
    '<details><summary>'+esc(g.name)+'</summary>'+groupTable(stage,g)+'</details>').join('')+'</section>':''):groupReportPanel(active,stage,reportGroups);
  const disclosure=reportGroups.length?'各策略单独统计 · 主指标与判断依据':hasOverview?'日报主指标与判断依据':'';
  return ordinaryReportLayout({summary:disclosure?'':takeaway,core:experimentCorePanel(stage,linked),context:(disclosure?'<details><summary>'+disclosure+'</summary>'+takeaway+'</details>':'')+decisionTimeline(stage)+automaticPlacementTotals(stage)+
    (linked?.pending?'<p class="exp-note">'+esc(linked.pending)+'</p>':''),trend:experimentTrendPanel(active,stage,focusPair),groups});
}

function segmentConclusion(stage){
  const text=typeof stage.conclusion==='string'?stage.conclusion.trim():'';
  if(!text)return '';
  const compact=text.replace(/\s+/g,' '),letters=Array.from(compact);
  const body=letters.length>90||text.split('\n').length>3?
    '<details><summary>'+esc(letters.slice(0,64).join(''))+(letters.length>64?'…':'')+' <span>查看全文</span></summary><p>'+esc(text)+'</p></details>':'<p>'+esc(text)+'</p>';
  return '<div class="segment-conclusion"><strong>第 '+esc(stage.number)+' 段回收结论</strong>'+body+'</div>';
}
function experimentDetail(active) {
  const original=(viewingSegment?.id===active.id && active.segmentHistory?.find(s=>s.number===viewingSegment.number))||activeSegment(active);
  const scope=reportPlacementScope(companyId,active.id,original),target=overviewStage(active,original);
  openReportMethod(scope.key,target);
  if(typeof reportDates!=='undefined')reportDates.reconcile(scope,target);
  if(typeof analysisTemplates!=='undefined')experimentAnalysisMethod=analysisTemplates.restore(scope,target,experimentAnalysisMethod);
  const stage=reportAnalysisStage(target,scope,experimentAnalysisMethod);
  const choice=typeof reportChoiceFor==='function'?reportChoiceFor(companyId,active.id,original.number,'workspace'):{};
  const row=stage.closed||stage!==original?{...active,...stage,sidStart:stage.start,expStartMode:stage.expStartMode,priorSwitchDays:stage.priorSwitchDays,carryThrough:stage.carryThrough}:active;
  const spendRow=spendSeriesRow(row),recorded=currentDaily(spendRow),calendar=experimentCalendar(spendRow);
  const linked=sidSpendReadings(stage);
  const reportGroups=linked?.groups||scopedMetricGroups(stage);
  const pairKey=g=>JSON.stringify([g.placement||'',g.controlSid,g.sid,!!g.custom]);
  const pairs=new Set(reportGroups.map(pairKey));
  const historicalGroups=(stage.metricGroups||[]).filter(g=>!pairs.has(pairKey(g)));
  const grouped=[...reportGroups,...historicalGroups].flatMap(g=>{
    const pairedCalendar=experimentCalendar(stage,undefined,undefined,[g.controlSid,g.sid]);
    pairedCalendar.placement=g.placement;
    const historicalReason=pairs.has(pairKey(g))?'':'当前分组之外';
    return g.days.map(d=>({...d,placement:g.placement,reason:ordinaryExclusionReason(pairedCalendar,d)||historicalReason,pair:[g.controlSid||'—',g.sid||'—'].join(' / '),
      control:d.values[4],treatment:d.values[5],source:'分组观测 · '+g.name}));
  }).sort((a,b)=>b.date.localeCompare(a.date));
  const rolled=new Map(dailyRollups(spendRow,recorded).map(s=>[s.date,s]));
  const actual=recorded.map(s=>{
    const total=rolled.get(s.date);
    return {...s,placement:dailyPlacement(s,calendar.dailyOptions),reason:ordinaryExclusionReason(calendar,s)||total?.rollupReason||''};
  });
  const raw=[...actual,...grouped].sort((a,b)=>b.date.localeCompare(a.date));
  const reasonFor=s=>s.reason??ordinaryExclusionReason(calendar,s);
  const included=raw.filter(s=>!reasonFor(s)),excluded=raw.filter(s=>reasonFor(s));
  const observationTable=list=>'<div class="tablewrap exp-history"><table><thead><tr><th>统计日</th><th>流量版位</th><th>对照组</th><th>实验组</th><th>原值变化</th><th>来源</th><th>统计状态</th></tr></thead><tbody>'+list.map(s=>
    '<tr><td>'+esc(s.date)+(s.pair?'<small class="observation-sids">SID '+esc(s.pair)+'</small>' : '')+'</td><td>'+esc(s.placement||'未标注')+'</td><td>'+esc(s.control)+'</td><td>'+esc(s.treatment)+'</td>'+experimentChangeCell(reasonFor(s)||s.control==null||s.treatment==null||s.control===''||s.treatment===''?null:relativeLift(Number(s.control),Number(s.treatment)),'%',reasonFor(s)?'—':relativeChange(s)||'—')+'<td>'+esc(s.source)+'</td><td>'+esc(reasonFor(s)||'完整日')+'</td></tr>').join('')+'</tbody></table></div>';
  const old=row.dailyMeasurements?.filter(s=>!recorded.includes(s)) || [];
  const overview=workspaceSegmentOverview(overviewStage(active,stage));

  const external=typeof demoMode!=='undefined'&&!demoMode&&active.visibility!=='private'?
    externalReportControls(active.id,stage.number,companyId,null,overviewStage(active,original),!stage.closed&&!active.archived):typeof demoMode!=='undefined'&&demoMode?demoExternalReportControls(active,original,companyId):'';
  return '<section class="pool exp-detail" aria-labelledby="experiment-title"><div class="exp-heading"><div><p class="code">AD-'+row.id+' · '+esc(row.experimentId||'待填实验编号')+'</p><div class="record-title-line"><h2 id="experiment-title" tabindex="-1">'+esc(row.title)+'</h2>'+pill(active.state,states,stateColors)+'</div></div><div class="exp-actions">'+(typeof projectEdition!=='undefined'&&projectEdition?'<button type="button" class="outline v-more-toggle" aria-expanded="false">更多操作</button>':'')+(projectReportReturn?.id===row.id||typeof projectEdition!=='undefined'&&projectEdition?'<a class="outline" data-project-back href="'+esc(projectReportReturn?.id===row.id&&projectReportReturn.company===companyId?projectReportReturn.hash:ProjectSpace.path(active,'experiments'))+'">返回项目</a>':'')+(experimentPoolReturn===row.id?'<button class="outline" data-nav="需求空间">返回需求筛选结果</button>':'')+(!stage.closed?assistantReminderButton(row):'')+'<button class="outline" data-id="'+row.id+'">关联需求</button><button class="outline" data-linked-report="'+row.id+'" '+(stage.closed?'data-report-day="'+revDay(stage.closed,-1)+'"':'')+'>查看关联日报</button></div></div>'+
    segmentConclusion(original)+'<section class="experiment-segment-context" aria-label="当前实验分段">'+segmentControls(active,original)+
    experimentSetupDisclosure(original,stage.closed||active.archived?'':'<button class="outline" data-experiment-settings="'+row.id+'">编辑实验配置</button>')+'</section>'+
    (typeof referenceReviewBanner==='function'?referenceReviewBanner(active,original):'')+experimentMethodControls(experimentAnalysisMethod,false,typeof referenceToolbar==='function'?referenceToolbar(active,original):'')+reportFilterBar(scope,target,experimentAnalysisMethod,typeof reportData==='undefined'?'':reportData.actions(active,original,scope,experimentAnalysisMethod))+segmentStartNotice(original,experimentAnalysisMethod)+external+'<div data-workspace-report data-focus-pair="'+esc(choice.pair||'')+'">'+
    overviewPanel(overview,original.number,experimentAnalysisMethod,scope.selected.length<scope.options.length?scope.selected:null,stage.reportOrder,choice.pair)+workspaceDownload(active,stage,reportGroups)+
    '<section id="experiment-analysis" aria-label="'+experimentMethods[experimentAnalysisMethod]+'">'+
    (experimentAnalysisMethod==='did'?didPanel({...stage,id:active.id,sidStart:stage.start||stage.sidStart},!!stage.closed||active.archived,choice.pair,choice.observation):workspaceOrdinaryReport(active,stage,row,linked,reportGroups,false,!!overview.overview.pairs.length,choice.pair))+'</section>'+
    (stage.closed?'':'<div class="exp-actions"><button class="outline" data-daily-add="'+row.id+'">录入本实验数据</button></div>')+
    '<details class="observation-ledger"><summary>消耗录入与修订记录</summary>'+
    '<p class="exp-note">北京时间。上线日和 SID 切换日仅留档。当天录入的快照须在自然日结束后补录完整日报后才纳入统计。</p>'+
    (included.length?observationTable(included):'<p class="exp-empty">暂无完整日观测。</p>')+
    (excluded.length?'<details><summary>仅留档的观测（'+excluded.length+'）</summary>'+observationTable(excluded)+'</details>':'')+
    (old.length?'<details><summary>其他实验编号或指标的历史观测（'+old.length+'）</summary>'+old.map(s=>'<p>'+esc([s.date,s.placement||'未标注版位',s.experimentId,experimentMetricLabel(s.metric),s.unit,'对照 '+s.control,'实验 '+s.treatment].join(' · '))+'</p>').join('')+'</details>':'')+
    (row.dailyRevisions?.length?'<details><summary>日报修订前的原始值（'+row.dailyRevisions.length+'）</summary>'+row.dailyRevisions.map(s=>'<p>'+esc([s.date,s.placement||'未标注版位',s.metric,'对照 '+s.control,'实验 '+s.treatment,s.unit,s.source,'修订于 '+s.supersededAt].join(' · '))+'</p>').join('')+'</details>':'')+
    '</details>'+(original.guardrail?'<div class="exp-context"><span>护栏　'+datum(original.guardrail)+'</span></div>':'')+'</div></section>';
}

document.addEventListener('report-placements-changed',event=>{
  const panel=event.target.closest('#exp-content');
  const row=panel&&rows.find(r=>r.id===selectedExperiment);
  if(!row)return;
  const method=event.detail?.analysisMethod;
  if(method)experimentAnalysisMethod=method;
  if(typeof reportDates!=='undefined')reportDates.remember(row);
  panel.innerHTML=experimentDetail(row);
  panel.querySelector(event.detail?.dates?'.rd-open':method?'[data-analysis-open]':'.report-place-filter summary')?.focus({preventScroll:true});
});

function experimentEntry(row,selected,reportedYesterday=false){
  const code='AD-'+row.id+(row.experimentId?' · '+row.experimentId:'')+(row.sid?' · SID '+row.sid:'');
  const measure=poolExperimentSummary(row);
  return '<button type="button" class="exp-entry exp-summary-host" data-workspace-yesterday="'+reportedYesterday+'" data-exp-select="'+row.id+'" aria-controls="exp-content"'+
    (selected?' aria-current="true"':'')+'><span class="record-title-line"><b>'+esc(row.title)+'</b>'+pill(row.state,states,stateColors)+'</span>'+(typeof experimentDirectionLabel==='function'?experimentDirectionLabel(row,measure.readings,undefined,true):'')+'<small class="dir-code">'+esc(code)+'</small>'+
    '<small data-dir-match hidden></small><small class="'+(measure.hasWorkspace?'workspace-result':'workspace-empty')+'">工作区 · '+esc(measure.label)+'</small></button>';
}
document.addEventListener('click',event=>{
  const toggle=event.target.closest?.('.v-more-toggle');
  if(!toggle)return;
  const expanded=toggle.closest('.exp-detail').classList.toggle('v-expanded');
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.textContent=expanded?'收起操作':'更多操作';
});
let experimentPoolReturn=null,projectReportReturn=null;
function rememberProjectReport(){
  const detail=document.querySelector('#exp-content .exp-detail');
  const action=detail?.querySelector('[data-intent="analysis"]');
  if(!action)return;
  const row=rows.find(r=>r.id===Number(action.dataset.row));
  const stage=row&&allSegments(row).find(s=>s.number===Number(action.dataset.segment));
  if(stage)ProjectWriter.capture(row,stage,detail);
}
function focusExperimentEvidence(target,panel=document.querySelector('.experiment-takeaway')){
  if(!panel||target.run&&String(target.run)!==panel.dataset.run)return false;
  const evidence=[...panel.querySelectorAll('[data-evidence-target]')].find(node=>
    ['controlSid','sid','placement'].every(key=>(node.dataset[key]||'')===(target[key]||'')));
  if(!evidence)return false;
  for(let section=evidence;section;section=section.parentElement?.closest('details'))section.open=true;
  if(target.alertReason){
    const reason=document.createElement('p');
    reason.className='evidence-alert';reason.textContent='提醒依据 · '+target.alertReason;
    evidence.querySelector('summary').insertAdjacentElement('afterend',reason);
  }
  evidence.querySelector('summary').focus({preventScroll:true});
  evidence.scrollIntoView({block:'center'});
  return true;
}
function setExperimentRoute(id,run,summary){
  const params=new URLSearchParams();
  if(summary){
    params.set('source',summary.summarySource);
    params.set('method',summary.summaryMethod);
    if(summary.placement)params.set('placement',summary.placement);
  }
  const hash='#experiments/'+id+'/'+run+(params.size?'?'+params:'');
  // The pair may contain workspace SIDs. Keep it in this history entry, never the share URL.
  const state=summary?.summaryPair?{reportPair:summary.summaryPair,company:companyId}:null;
  if(window.location.hash!==hash)history.pushState(state,'',window.location.pathname+window.location.search+hash);
  else history.replaceState(state,'',hash);
}
function restoreExperimentRoute(keepPreferences=false){
  const [path,query]=window.location.hash.split('?');
  const match=/^#experiments\/(\d+)\/(\d+)$/.exec(path);
  if(!match)return;
  const row=trackedExperiments().find(r=>r.id===Number(match[1]));
  if(!row)return;
  selectedExperiment=row.id;experimentScope=scopeForExperimentTarget(row,experimentScope);
  const stage=allSegments(row).find(s=>s.number===Number(match[2]));
  viewingSegment=stage?{id:row.id,number:stage.number}:null;
  const params=new URLSearchParams(query);
  if(stage&&['workspace','external'].includes(params.get('source'))){
    const refId=params.get('ref');
    const saved=refId&&demandReferences(row).find(r=>r.id===refId);
    const snapshot=saved&&[saved,...(saved.previous||[])].find(r=>r.segment===stage.number&&r.at===params.get('at'));
    const source=params.get('source'),method=params.get('method');
    const quote=snapshot?.source===source&&snapshot.method===method?snapshot:null;
    const pair=quote?.basis==='overview'?validatedReportPair(quote.observation):
      !refId&&history.state?.company===companyId?history.state.reportPair:'';
    lastReportSource={scope:JSON.stringify([companyId,String(row.id),String(stage.number)]),source,pair,
      frozen:!!quote,observation:quote?.method==='did'&&quote.basis!=='overview'?quote.observation:'',checks:quote?.basis==='overview'?undefined:quote?.checks};
    if(Object.hasOwn(experimentMethods,method)){
      reportMethodScope=reportPlacementScope(companyId,row.id,stage).key;
      experimentAnalysisMethod=method;
    }
    if(keepPreferences)return;
    const scope=reportPlacementScope(companyId,row.id,stage);
    if(typeof analysisTemplates!=='undefined')analysisTemplates.bypass(scope,quote);
    const selected=(quote?.places||params.getAll('placement')).filter(p=>scope.options.includes(p));
    if(selected.length)reportPlacementSelections.set(scope.key,selected);
    else reportPlacementSelections.delete(scope.key);
  }
  if(stage&&!params.has('ref')&&!keepPreferences&&row.visibility!=='private'&&typeof reportDates!=='undefined'){
    const scope=reportPlacementScope(companyId,row.id,stage);
    const saved=reportDates.restore(scope,overviewStage(row,stage));
    if(saved){
      reportMethodScope=scope.key;
      experimentAnalysisMethod=saved.method;
      const target=JSON.stringify([companyId,String(row.id),String(stage.number)]);
      if(saved.source&&typeof lastReportSource!=='undefined'&&(lastReportSource?.scope!==target||lastReportSource.source!==saved.source))
        lastReportSource={scope:target,source:saved.source,pair:history.state?.company===companyId?history.state.reportPair:''};
    }
  }
}
function directorySummary(entry,clicked){
  const workspace=entry?.querySelector('.direction-fallback [data-summary-method]');
  const external=entry?.querySelector('[data-external-direction] [data-summary-method]');
  if(clicked?.closest('.workspace-result,.workspace-empty,.direction-fallback'))return workspace?.dataset;
  if(!external&&clicked?.closest('[data-external-ready]'))return {summarySource:'external',summaryMethod:'ordinary'};
  return (external||workspace)?.dataset;
}
function chooseExperiment(id,summary,explicit=false,matchedSegment){
  const historical=Number(matchedSegment);

  const row=rows.find(r=>r.id===id);
  if(!row)return;
  const prior=historical&&row.segmentHistory?.find(s=>s.number===historical);
  if(prior)summary=null;
  if(id===selectedExperiment&&!summary&&(viewingSegment?.number||runNumber(row))===(prior?.number||runNumber(row)))return;
  recordUsage('experiment.view',id);
  selectedExperiment=id;viewingSegment=prior?{id,number:prior.number}:null;
  setExperimentRoute(id,prior?.number||runNumber(row),summary);
  if(summary)restoreExperimentRoute(!explicit);
  document.querySelectorAll('.exp-entry').forEach(button=>{
    if(Number(button.dataset.expSelect)===id)button.setAttribute('aria-current','true');
    else button.removeAttribute('aria-current');
  });
  $('#exp-picker').value=String(id);
  $('#exp-content').innerHTML=experimentDetail(row);
  const title=$('#experiment-title');
  title.focus({preventScroll:true});
  if(title.getBoundingClientRect().bottom<0)title.scrollIntoView({block:'start'});
}
function directorySearch(directory,list){
  const search=directory.querySelector('[data-directory-query]');
  if(!search)return;
  const result=directory.querySelector('[data-directory-results]'),picker=directory.querySelector('#exp-picker');
  if(!picker?.options||!result)return;
  const entries=[...directory.querySelectorAll('[data-exp-select]')];
  // Match the same fields, including archived SID segments, as demand search.
  const options=[...picker.options],titles=options.map(o=>o.textContent);
  const empty=new Option('选择匹配的实验','');
  empty.disabled=true;
  let hits=[];
  function filter(){
    const term=search.value.trim().toLocaleLowerCase();
    hits=[];
    const choices=[];
    entries.forEach((entry,i)=>{
      const row=list[i],match=term?demandMatch(row,term):{};
      entry.hidden=!match;
      if(!match)return;
      const old=match.segment&&match.segment!==runNumber(row);
      const hint=entry.querySelector('[data-dir-match]');
      hint.textContent=match.label||'';hint.hidden=!match.label;
      if(old)entry.dataset.matchSegment=String(match.segment);
      else delete entry.dataset.matchSegment;
      options[i].textContent=titles[i]+(match.label?' · '+match.label:'');
      hits.push(entry);choices.push(options[i]);
    });
    const current=hits.find(e=>e.hasAttribute('aria-current')&&!e.dataset.matchSegment);
    empty.textContent=hits.length?'选择匹配的实验':'无匹配实验';
    picker.replaceChildren(...(current?choices:[empty,...choices]));
    picker.value=current?.dataset.expSelect||'';
    picker.disabled=!hits.length;
    result.hidden=!term;
    result.textContent=hits.length?'匹配 '+hits.length+' 项，回车打开首项':'没有匹配项，请换关键词或切换状态。';
    directory.querySelector('.exp-directory-list').scrollTop=0;
  }
  search.addEventListener('input',filter);
  search.addEventListener('keydown',event=>{
    if(event.isComposing)return;
    if(event.key==='Escape'&&search.value){
      event.preventDefault();event.stopPropagation();search.value='';filter();
    }else if(event.key==='Enter'&&hits.length){
      event.preventDefault();hits[0].click();
    }
  });
  if(search.value)filter();
}
function renderExperiments(){
  const all=trackedExperiments(),yesterday=revDay(reportToday(),-1);
  const visible=all.filter(r=>matchesExperimentScope(r,experimentScope));
  const selected=visible.find(r=>r.id===selectedExperiment)||visible[0];
  if(selected?.id!==selectedExperiment)viewingSegment=null;
  selectedExperiment=selected?.id??null;
  const previousSearch=$('[data-directory-query]');
  const search=previousSearch?.dataset.company===String(companyId)?previousSearch.value:'';
  const scroll=$('.exp-directory-list')?.scrollTop||0;
  const counts=Object.fromEntries(experimentScopes.map(scope=>[scope,all.filter(r=>matchesExperimentScope(r,scope)).length]));
  const filters=experimentScopeButtons('data-exp-scope',experimentScope,counts);
  const reported=new Set(visible.filter(row=>{
    if(completeDaily(row).some(day=>day.date===yesterday))return true;
    return scopedMetricGroups(row).some(group=>groupDays(row,group,{start:yesterday,through:yesterday}).length);
  }).map(r=>r.id));
  const entries=visible.map(row=>experimentEntry(row,row.id===selectedExperiment,reported.has(row.id))).join('');
  const unavailable=typeof unavailableReferenceNotice==='function'&&unavailableReferenceNotice(selected);
  const options=visible.map(row=>'<option value="'+row.id+'"'+(row.id===selectedExperiment?' selected':'')+'>'+esc(row.title)+' · '+esc(row.state)+' · AD-'+row.id+'</option>').join('');
  const v2=typeof projectEdition!=='undefined'&&projectEdition;
  $('#experiments').innerHTML=(v2&&selected?'<button type="button" class="outline v-directory-toggle" aria-expanded="false" aria-controls="v-directory">'+icon('layers')+' 实验目录 · '+visible.length+'</button>':'')+
    '<div class="exp-split'+(v2?' v-report':'')+'"><aside id="v-directory" class="pool exp-directory" aria-labelledby="exp-directory-title"><div class="exp-directory-head"><h2 id="exp-directory-title">实验目录</h2>'+filters+
    '<p class="exp-data-coverage" role="status" title="工作区或外部取数昨日至少有一组完整日数据，同一需求只计一次">昨日已出数 <b data-directory-coverage="'+yesterday+'">'+reported.size+' / '+visible.length+'</b> 项</p>'+(visible.length?
      '<input type="search" data-directory-query data-company="'+esc(companyId)+'" value="'+esc(search)+'" placeholder="搜索需求、SID 或版位" aria-label="搜索实验目录，支持历史 SID" aria-controls="experiment-options">'+
      '<p data-directory-results class="exp-scope-hint" role="status" hidden></p>':'')+
    (visible.length?'<p class="exp-scope-hint">当前段 · 全部版位 · 点击涨幅核对</p>':'')+'</div>'+
    (visible.length?'<nav class="exp-directory-list" id="experiment-options" aria-label="选择实验">'+entries+'</nav><select id="exp-picker" aria-label="选择实验" aria-controls="exp-content">'+options+'</select>':'')+
    '<div class="exp-directory-tools"><button class="primary" id="new-daily">'+icon('plus')+'选择实验录入</button><button class="outline" id="daily-integration">批量导入实验数据</button>'+(['material','ordering'].every(k=>rows.some(r=>r.sampleKey==='core-v1-'+k))?'':'<button class="outline" data-add-example-experiments>添加示例实验</button>')+'</div></aside>'+
    '<div id="exp-content">'+(unavailable||(selected?experimentDetail(selected):'<section class="pool exp-empty">当前范围暂无实验。可从「录入日报」关联已有需求。</section>'))+'</div></div>';
  const directory=$('#experiments .exp-directory');
  if(v2&&selected){
    const toggle=$('.v-directory-toggle');
    toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  }
  if(visible.length&&directory?.querySelector)directorySearch(directory,visible);
  if(typeof updateExperimentCoverage==='function')updateExperimentCoverage();
  if(scroll&&visible.length)$('.exp-directory-list').scrollTop=scroll;
}

function dailyForm(id,date=revDay(reportToday(),-1),draft={},scope=defaultExperimentScope,locked=false){
  const eligible=rows.filter(r=>!r.archived);
  if(!eligible.length){toast('请先创建一条需求');return;}
  const available=eligible.filter(r=>matchesExperimentScope(r,scope)&&(scope==='全部'||hasLinkedExperiment(r))).sort(byPoolRank);
  const scopeField='<label class="field">实验状态<select name="entryScope">'+experimentScopes.map(v=>'<option '+(v===scope?'selected':'')+'>'+v+'</option>').join('')+'</select></label>';
  if(locked&&!available.some(r=>r.id===id)){toast('当前需求已不可录入，请重新选择。');return;}
  if(!available.length){
    openDialog(dhead('录入实验日报')+'<form id="daily-form"><div class="dbody">'+scopeField+'<p>当前状态没有可选实验。</p></div></form>');return;
  }
  const row=available.find(r=>r.id===id)||available[0];
  const legacy=row.primaryMetric&&row.primaryMetric!=='消耗';
  const identity=legacy&&draft.metric===row.primaryMetric?row:spendSeriesRow(row);
  const options=dailyPlacementOptions(row),placement=draft.placement||(options.length===1?options[0]:'');
  const existing=currentDaily(identity).find(s=>s.date===date&&dailyPlacement(s,options)===placement);
  const placementField=options.length?'<label class="field">流量版位<select name="placement" required>'+
    (options.length>1?'<option value="">请选择版位</option>':'')+options.map(p=>'<option value="'+esc(p)+'" '+(p===placement?'selected':'')+'>'+esc(p)+'</option>').join('')+'</select></label>':
    '<label class="field">流量版位<input name="placement" maxlength="120" placeholder="整段汇总可留空" value="'+esc(placement)+'"></label>';
  const input=(label,name,value,type='text',fixed=false,required=true)=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+'" '+(type==='number'?'step="any"':type==='date'?'max="'+reportToday()+'"':'maxlength="500"')+' '+(fixed?'readonly':'')+' '+(required?'required':'')+' value="'+esc(value)+'"></label>';
  const target=locked?'<p><b>AD-'+row.id+' · '+esc(row.title)+'</b></p><input type="hidden" name="demandId" value="'+row.id+'">':
    scopeField+'<label class="field">关联需求<select name="demandId">'+available.map(r=>'<option value="'+r.id+'" '+(r.id===row.id?'selected':'')+'>AD-'+r.id+' · '+esc(r.title)+'</option>').join('')+'</select></label>';
  openDialog(dhead(locked?'录入本实验数据':'选择实验录入')+'<form id="daily-form" '+(locked?'data-fixed-demand':'')+'><div class="dbody">'+target+
    (row.sid||locked?'<p>'+esc(segmentLabel(activeSegment(row)))+'</p>':'')+(row.sid?'<input type="hidden" name="sid" value="'+esc(row.sid)+'">':'')+'<input type="hidden" name="segment" value="'+runNumber(row)+'">'+
    '<div class="formgrid">'+input('统计日（北京时间）','date',date,'date')+placementField+input('实验编号','experimentId',row.experimentId||draft.experimentId,'text',!!row.experimentId)+
    (legacy?'<label class="field">日报指标<select name="metric"><option value="消耗">主指标 · 消耗</option><option value="'+esc(row.primaryMetric)+'" '+(identity===row?'selected':'')+'>辅助指标 · '+esc(row.primaryMetric)+'</option></select></label>':input('主指标','metric','消耗','text',true))+
    input('单位','unit',identity.unit,'text',true,false)+
    input('对照组','control',existing?.control,'number')+input('实验组','treatment',existing?.treatment,'number')+'</div>'+
    input('数据来源','source',existing?.source||'手工录入')+'<p class="muted">'+(existing?'此日期已有日报，保存后将更新该条观测。':'同日早于北京时间 24:00 录入的数据为快照，可在次日更新为完整日报。')+'</p><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button class="outline" type="button" data-close>取消</button><button class="primary" type="submit">保存日报</button></div></form>');
}

function examplePayload() {
  const row=rows.find(r=>r.id===selectedExperiment)||rows.find(r=>!r.archived);
  return {schemaVersion:1,timezone:dailyTimezone,records:[{demandId:row?.id??1001,...(row?.sid?{sid:row.sid,segment:runNumber(row)}:{}),experimentId:row?.experimentId||'EXP-001',
    date:revDay(reportToday(),-1),placement:dailyPlacementOptions(row||{})[0]||'',metric:'消耗',unit:spendSeriesRow(row||{}).unit,control:10,treatment:10.5,source:'外部实验平台'}]};
}
function integrationDialog() {
  openDialog(dhead('批量导入实验数据')+'<div class="dbody"><p>选择 JSON 日报文件，可一次导入多个实验、版位和日期。统计日按北京时间计算。</p>'+
    '<form id="daily-import"><label class="field">日报文件<input type="file" accept=".json,application/json" required name="file"></label><button type="button" class="outline" id="download-daily">下载 JSON 模板</button>'+
    '<details class="settings-notes"><summary>文件格式与匹配规则</summary><pre class="exp-json">'+esc(JSON.stringify(examplePayload(),null,2))+'</pre><p>按需求编号、实验编号、指标、单位、统计日和版位匹配。多版位须分别指定；切换流量组后须包含当前 sid 和 segment。重复值会跳过，修订值或来源会更新原记录。</p></details>'+
    '<p class="exp-error" role="alert"></p><div class="exp-actions"><button type="submit" class="primary">导入日报</button></div></form></div>');
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-exp-select],[data-exp-scope],[data-experiment-link],[data-daily-add],#new-daily,#daily-integration,#download-daily');
  if (!b) return;
  const external=!!e.target.closest('[data-external-ready]:not([data-external-ready=""])');
  if(external&&b.dataset.experimentLink){
    const row=rows.find(r=>r.id===Number(b.dataset.experimentLink));
    if(row){
      if(typeof analysisTemplates!=='undefined')analysisTemplates.bypass(reportPlacementScope(companyId,row.id,activeSegment(row)));
      reportPlacementSelections.delete(JSON.stringify([companyId,row.id,runNumber(row)]));
      lastReportSource={scope:JSON.stringify([companyId,String(row.id),String(runNumber(row))]),source:'external'};
      reportMethodScope=reportPlacementScope(companyId,row.id,activeSegment(row)).key;
      experimentAnalysisMethod='ordinary';
    }
  }
  if(b.dataset.expSelect)chooseExperiment(Number(b.dataset.expSelect),directorySummary(b,e.target),
    !!e.target.closest('.direction-slot,.workspace-result,.workspace-empty,[data-external-ready]'),b.dataset.matchSegment);
  if (b.dataset.expScope){
    experimentScope=b.dataset.expScope;renderExperiments();
    const currentRow=rows.find(r=>r.id===selectedExperiment);if(currentRow)setExperimentRoute(currentRow.id,viewingSegment?.number||runNumber(currentRow));
    else if(window.location.hash!=='#experiments')history.pushState(null,'','#experiments');
    document.querySelector('[data-exp-scope="'+experimentScope+'"]').focus({preventScroll:true});
    const current=document.querySelector('.exp-entry[aria-current]');
    if(current && current.offsetParent)current.parentElement.scrollTop=Math.max(0,current.offsetTop);
  }
  if (b.dataset.experimentLink) {
    projectReportReturn=view.nav==='项目空间'?{company:companyId,id:Number(b.dataset.experimentLink),hash:window.location.hash}:null;
    experimentPoolReturn=view.nav==='需求空间'?Number(b.dataset.experimentLink):null;
    dialog.close();selectedExperiment=Number(b.dataset.experimentLink);view.nav='实验数据';const target=rows.find(r=>r.id===selectedExperiment);
    experimentScope=scopeForExperimentTarget(target,experimentScope);
    viewingSegment=b.dataset.run?{id:selectedExperiment,number:Number(b.dataset.run)}:null;
    const compact=b.dataset.sid?null:b.querySelector('.pool-experiment-result')||b.closest('.request-detail,.v-data')?.querySelector('.pool-experiment-result');
    const result=b.dataset.summaryMethod?b:compact?.querySelector('[data-compact-ready] [data-summary-method]')||compact?.querySelector('.compact-fallback [data-summary-method]');
    const summary=b.dataset.sid?{summarySource:'workspace',summaryMethod:'ordinary',placement:b.dataset.placement}:result?.dataset;
    if(target){
      const run=viewingSegment?.number||runNumber(target);
      const visit=projectReportReturn&&!b.dataset.summaryMethod&&!b.dataset.sid&&ProjectWriter.recall(target,run);
      if(visit){
        const scope=reportPlacementScope(companyId,target.id,allSegments(target).find(s=>s.number===run));
        reportPlacementSelections.set(scope.key,visit.places);
        setExperimentRoute(target.id,run,{summarySource:visit.source,summaryMethod:visit.method,summaryPair:visit.pair});
        restoreExperimentRoute(true);
        lastReportSource.observation=visit.observation;
      }else{
        setExperimentRoute(target.id,run,summary);
        if(summary)restoreExperimentRoute();
      }
    }
    render();
    if(target)recordUsage('experiment.view',target.id);
    if(!b.dataset.sid||!focusExperimentEvidence(b.dataset)){
      $('#experiment-title')?.focus();
      if(b.dataset.sid)toast('该阶段未找到对应的 SID 分组和版位');
    }
  }
  if (b.id==='new-daily'||b.dataset.dailyAdd) dailyForm(Number(b.dataset.dailyAdd)||selectedExperiment,undefined,{},b.id==='new-daily'?experimentScope:scopeForExperimentTarget(rows.find(r=>r.id===Number(b.dataset.dailyAdd))),!!b.dataset.dailyAdd);
  if (b.id==='daily-integration') integrationDialog();
  if (b.id==='download-daily') {
    const url=URL.createObjectURL(new Blob([JSON.stringify(examplePayload(),null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='实验日报模板.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
});
document.addEventListener('change',e=>{
  if(e.target.id==='exp-picker'){
    const id=Number(e.target.value);
    const entry=document.querySelector('[data-exp-select="'+id+'"]');
    if(entry)chooseExperiment(id,directorySummary(entry),false,entry.dataset.matchSegment);
    return;
  }
  if(e.target.form?.id!=='daily-form')return;
  if(e.target.name==='entryScope'){
    const fields=e.target.form.elements;
    dailyForm(Number(fields.demandId?.value),fields.date?.value||undefined,{},e.target.value);return;
  }
  if(!['demandId','date','metric','placement'].includes(e.target.name))return;
  const fields=e.target.form.elements;
  if(fields.date.value)dailyForm(Number(fields.demandId.value),fields.date.value,
    e.target.name!=='demandId'?Object.fromEntries(new FormData(e.target.form)):{},fields.entryScope?.value||scopeForExperimentTarget(rows.find(r=>r.id===Number(fields.demandId.value))),e.target.form.hasAttribute('data-fixed-demand'));
});
document.addEventListener('submit',async e=>{
  const form=e.target;
  if (!['daily-import','daily-form'].includes(form.id))return;
  e.preventDefault();
  const button=form.querySelector('[type=submit]');button.disabled=true;
  try {
    const fd=new FormData(form);
    let payload;
    if(form.id==='daily-import') {
      const file=fd.get('file');
      if(!file?.size)throw new Error('请选择非空 JSON 文件。');
      try {payload=JSON.parse(await file.text());}catch{throw new Error('文件内容不是有效的 JSON。');}
    } else {
      const record=Object.fromEntries(fd.entries());delete record.entryScope;
      record.demandId=Number(record.demandId);record.segment=Number(record.segment);
      for(const k of ['control','treatment']) {
        if(!String(record[k]??'').trim())throw new Error('请填写两组数值。');
        record[k]=Number(record[k]);
      }
      payload={schemaVersion:1,timezone:dailyTimezone,records:[record]};
    }
    const result=await commitDaily(payload);
    viewingSegment=null;selectedExperiment=payload.records[0].demandId;experimentScope=scopeForExperimentTarget(rows.find(r=>r.id===selectedExperiment),fd.get('entryScope')||experimentScope);dialog.close();render();
    const message=dailyImportMessage(result);
    if(form.id==='daily-import'&&result.excluded.size){
      openDialog(dhead('日报导入结果')+'<div class="dbody"><p>'+esc(message)+'</p></div><div class="actions"><button class="primary" data-close>完成</button></div>');
    }else toast(message);
  } catch(err) {
    form.querySelector('.exp-error').textContent=err.message;button.disabled=false;
  }
});
// Standalone synthetic experiments use the same daily and group schemas as imported observations.
function exampleExperiments(existing,today=reportToday(),now=new Date().toISOString()){
  const cases=[
    {key:'material',title:'详情页商品图优先',placement:'详情页推荐卡',change:'优先展示商品图'},
    {key:'ordering',title:'信息流广告排序调整',placement:'信息流',change:'调整素材排序权重'}
  ];
  const launch=revDay(today,-8);
  let id=existing.reduce((max,row)=>Math.max(max,row.id),1000);
  return cases.flatMap((spec,index)=>{
    if(existing.some(r=>r.sampleKey==='core-v1-'+spec.key))return [];
    const sid='DEMO-'+spec.key.toUpperCase(),experimentId=sid+'-EXP';
    const days=Array.from({length:7},(_,i)=>{
      const date=revDay(launch,i+1),imp=90000+index*18000+i*1321,click=1320+index*140+i*19;
      const cost=3260+index*310+i*49,deep=288+i*5+index*32;
      return {date,updatedAt:now,values:[imp,imp+580+i*21,click,click+39+i*(index?1:4),
        cost,cost+90-i*5,deep,deep+(index?34:11)+i*2]};
    });
    const dailyMeasurements=days.map(d=>({experimentId,placement:spec.placement,metric:'消耗',unit:'元',date:d.date,updatedAt:now,source:'构造示例',
      control:groupTotals([d],0,false).cost,treatment:groupTotals([d],1,false).cost}));
    return [{id:++id,sampleKey:'core-v1-'+spec.key,title:'示例 · '+spec.title,owner:'',state:'实验中',cat:'流量策略',priority:'P2 中',
      created:launch+'T08:00:00+08:00',updated:now,archived:false,desc:'构造数据，用于演示广告实验指标。',metric:'消耗',
      sid,experimentId,primaryMetric:'消耗',unit:'元',launchDate:launch,expStart:launch,source:'构造示例',dailyMeasurements,
      metricGroups:[{name:'示例 · '+spec.change,share:50,sid,controlSid:sid+'-CTRL',controlStrategy:'沿用线上'+(index?'素材排序权重':'素材展示策略'),placement:spec.placement,change:spec.change,
        custom:false,screenshot:'',note:'数据为模拟值。',days}],logs:[{at:launch+'T08:00:00+08:00',text:'创建示例实验需求'}]}];
  });
}
async function addExampleExperiments(button){
  button.disabled=true;
  try{
    const existing=databaseRecords('demands'),added=exampleExperiments(existing);
    if(!added.length){toast('示例实验已存在');return;}
    await writeCollections({demands:[...existing,...added]});updateRowsFromDatabase();
    selectedExperiment=added[0].id;experimentScope='实验中';viewingSegment=null;render();toast('已添加 '+added.length+' 个示例实验');
  }catch(error){toast(error.message);}finally{button.disabled=false;}
}

document.addEventListener('click',e=>{
  const button=e.target.closest('[data-add-example-experiments]');
  if(button)addExampleExperiments(button);
});
