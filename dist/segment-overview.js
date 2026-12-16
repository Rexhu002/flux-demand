'use strict';

const overviewMetrics={cost:'消耗',click:'点击数',deep:'转化数',imp:'曝光',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
function overviewStage(row,stage){
  if(stage.closed||(!row.archived&&row.state!=='已结束'))return stage;
  return {...stage,state:row.state,archived:row.archived,externalEnd:row.externalEnd,demandEnd:row.demandEnd,updated:row.updated};
}
function overviewValue(v,key){
  if(key==='ctr')return v.impressions>0?100*v.clicks/v.impressions:null;
  if(key==='cvr')return (v.cvrDen??v.clicks)>0?100*(v.cvrNum??v.deep)/(v.cvrDen??v.clicks):null;
  if(key==='cpa')return v.deep>0?v.spend/v.deep:null;
  return v[{cost:'spend',click:'clicks',deep:'deep',imp:'impressions'}[key]]??null;
}
function addOverviewValues(total,values){
  for(const [key,n] of Object.entries(values))if(Number.isFinite(n))total[key]=(total[key]||0)+n;
}
function browserSegmentOverview(stage,arms,places,records,w,aggregation){
  const cal=experimentCalendar(stage),first=[cal.first,stage.expStart,cal.launch&&revDay(cal.launch,1)].filter(Boolean).sort().at(-1)||'';
  const cutoff=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
  const last=[cal.last,stage.expEnd,cutoff].filter(Boolean).sort()[0];
  const overview={places:places.length,first,last,pairs:[],didPairs:[]},strategies=new Map();
  const didFirst=w?didCalendar(stage,w).first:cal.first;
  const from=stage.expStartMode==='inherit'&&first<didFirst?first:didFirst;
  const allowed=w&&(!w.placements?.length||places.every(p=>w.placements.includes(p)));
  const coverage=new Set(),omitted=new Set();
  for(const r of records){
    if(r.date<from||r.date>last||cal.excluded.has(r.date)||!places.includes(r.place))continue;
    const key=JSON.stringify([r.control,r.treatment,r.split,!!r.custom]);
    if(!strategies.has(key))strategies.set(key,new Map());
    const days=strategies.get(key);
    if(!days.has(r.date))days.set(r.date,new Map());
    const blocks=days.get(r.date);
    blocks.set(r.place,blocks.has(r.place)?null:r);
  }
  for(const [key,days] of strategies){
    const [control,treatment,split]=JSON.parse(key),ab=[],pre=[],post=[];
    for(const [date,blocks] of [...days].sort(([a],[b])=>a.localeCompare(b))){
      const phase=allowed&&date>=didFirst&&date>=w.start&&date<=w.end?(date<=didBaselineEnd(w)?'pre':date>w.intervention?'post':''):'';
      if(!places.every(p=>blocks.get(p))){
        if(phase)coverage.add('partial-'+phase);
        continue;
      }
      const included=phase&&places.every(p=>blocks.get(p).didShared!==false);
      if(phase&&!included)omitted.add(date);
      if(included)coverage.add(phase);
      const a={},b={};
      for(const pair of blocks.values()){addOverviewValues(a,pair.a);addOverviewValues(b,pair.b);}
      const day={date,a,b};
      if(aggregation==='workspace'&&places.length===1)day.allocation=blocks.get(places[0]).allocation;
      if(date>=first&&places.every(p=>blocks.get(p).shared!==false))ab.push(day);
      if(included&&phase==='pre')pre.push(day);
      if(included&&phase==='post')post.push(day);
    }
    if(ab.length){
      const a={},b={};
      for(const day of ab){addOverviewValues(a,day.a);addOverviewValues(b,day.b);}
      const pair={control,treatment,split,first:ab[0].date,last:ab.at(-1).date,n:ab.length,a,b};
      if(typeof reportReview!=='undefined'&&ab.every(d=>d.allocation))pair.flow=reportReview.workspace(ab.map(d=>d.allocation));
      overview.pairs.push(pair);
    }
    if(pre.length&&post.length){
      const values={},metricDays={};
      for(const k of Object.keys(overviewMetrics)){
        const valid=list=>list.map(d=>({date:d.date,a:overviewValue(d.a,k),b:overviewValue(d.b,k)}))
          .filter(d=>Number.isFinite(d.a)&&Number.isFinite(d.b));
        const before=valid(pre),after=valid(post);
        if(before.length!==pre.length||after.length!==post.length)
          metricDays[k]={pre:before.length,post:after.length,first:before[0]?.date,last:after.at(-1)?.date};
        const mean=list=>list.length?['a','b'].map(side=>list.reduce((n,v)=>n+v[side],0)/list.length):[];
        const [a,b]=mean(before),[c,d]=mean(after);
        if([a,b,c,d].every(Number.isFinite))values[k]={reference:b+c-a,effect:(d-b)-(c-a)};
      }
      overview.didPairs.push({control,treatment,split,placement:'全部版位',first:pre[0].date,last:post.at(-1).date,pre:pre.length,post:post.length,values,
        ...(Object.keys(metricDays).length?{metricDays}:{})});
    }
  }
  if(omitted.size)overview.omittedDays=[...omitted].sort();
  if(!overview.didPairs.length){
    const pre=coverage.has('pre'),post=coverage.has('post');
    const reason=!w?'NO_WINDOW':!allowed?'PLACEMENT_SCOPE':didFirst>didBaselineEnd(w)?'BASELINE_OUTSIDE_WINDOW':
      pre&&post?'UNMATCHED_GROUPS':pre?'NO_POST':post?'NO_BASELINE':'NO_PAIRED_DAYS';
    overview.didEmpty={reason,partialPlacements:(!pre&&coverage.has('partial-pre'))||(!post&&coverage.has('partial-post'))};
  }
  const eligible=first&&last&&first<=last?1+(Date.parse(last)-Date.parse(first))/86400000-
    [...cal.excluded.keys()].filter(d=>d>=first&&d<=last).length:undefined;
  return {analysisMetric:stage.analysisMetric,segment:stage.number||runNumber(stage),arms,did:w,aggregation,overview,eligible,
    ...(stage.expStartMode==='inherit'?{planSwitch:stage.sidStart||stage.start}:{})};
}
function overviewFromSnapshot(stage,snapshot,subset=null){
  const blocks=Object.values(snapshot.byPlacement||{only:snapshot}).filter(p=>!subset||subset.includes(p.placement)),arms=snapshot.arms,records=[];
  for(const block of blocks)for(const day of block.days){
    if(day.status!=='ready')continue;
    const controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
    if(day.groups){
      for(const c of controls)for(const t of treatments)records.push({date:day.date,place:block.placement,control:c.id,treatment:t.id,split:true,a:day.groups[c.id],b:day.groups[t.id]});
    }else{
      const split=arms.length===2;
      records.push({date:day.date,place:block.placement,control:split?controls[0].id:'control',treatment:split?treatments[0].id:'treatment',split,a:day.control,b:day.treatment});
    }
  }
  return browserSegmentOverview(stage,arms,blocks.map(b=>b.placement),records,summaryDidWindow(stage),snapshot.aggregation);
}
const workspaceOverviewCache=new WeakMap();
// Daily observations can fill missing dates only for an unambiguous SID pair.
// The aggregate daily series has its own identity and is never assigned to an arm.
function includeDidDaily(stage,overview,w,detail=null){
  const sources=didSources(stage,w),single=uniqueDidGroup(stage,sources);
  const choices=single?[sources[0]]:[];
  if(w.observationSource==='daily'||!single&&!w.observationSource)choices.unshift({key:'daily'});
  for(const {key,group} of choices){
    const control=group?.controlSid||'control',treatment=group?.sid||'treatment',split=!!group;
    const existing=overview.didPairs.find(p=>p.control===control&&p.treatment===treatment&&p.split===split);
    const pair=existing||{control,treatment,split,placement:'全部版位',values:{}};
    for(const metric of didMetricList(w)){
      const spec={...w,metric:metric.label,unit:metric.unit,observationSource:key};
      const primary=metric.label===experimentMetricLabel(w.metric);
      if(metric.key==='custom'||(existing||!primary)&&!stage.dailyMeasurements.some(s=>didSeriesMatches(s,spec)))continue;
      const observations=didObservations(stage,spec);
      const {pre,post,effect}=estimateDidSamples(spec,overview.last,observations);
      if(detail)for(const date of [...pre.dates,...post.dates]){
        const sample=observations.samples.get(date);
        // A paired group observation overrides a same-day daily measurement.
        // Only true daily supplements belong here; group rows are already present.
        if(!Object.hasOwn(sample,'metric'))continue;
        detail.push({date,control,treatment,place:trackPlacements(stage).join('、'),dailyMetric:metric.key,a:sample.control,b:sample.treatment});
      }
      const days={pre:pre.count,post:post.count,first:pre.dates[0],last:post.dates.at(-1)};
      (pair.metricDays??={})[metric.key]=days;
      if(!Number.isFinite(effect)){
        delete pair.values[metric.key];
        if(primary&&overview.didEmpty?.reason==='NO_PAIRED_DAYS'&&(days.pre||days.post))
          overview.didEmpty.reason=days.pre?'NO_POST':'NO_BASELINE';
        continue;
      }
      if(!existing&&(primary||!pair.first))Object.assign(pair,days);
      pair.values[metric.key]={reference:pre.treatment+post.control-pre.control,effect};
    }
    if(!existing&&pair.first){
      if(split)overview.didPairs.push(pair);else overview.didPairs.unshift(pair);
      delete overview.didEmpty;
    }
  }
}
function workspaceSegmentOverview(row,detail=null){
  const cached=workspaceOverviewCache.get(row),today=reportToday();
  const companyMetric=typeof companyProfile!=='undefined'&&companyProfile?.primary_metric;
  if(!detail&&cached?.today===today&&cached.companyMetric===companyMetric)return cached.run;
  const stage=row.experimentReadout||row,groups=scopedMetricGroups(stage),configured=knownArms(stage);
  const arms=configured.map(a=>({id:a.sid,role:a.role,name:a.name})),records=[];
  const places=trackPlacements(stage);
  const scope=places.length?places:[...new Set(groups.map(g=>g.placement||''))];
  const cal=experimentCalendar(stage),w=summaryDidWindow(stage);
  const first=w&&stage.expStartMode!=='inherit'?didCalendar(stage,w).first:cal.first;
  const shared=new Map(),didShared=new Map();
  if(stage.experimentArms?.length>2){
    for(const scope of workspaceComparisonScopes(stage,groups))for(const {group} of scope.entries)shared.set(group,scope.shared);
    if(w)for(const scope of didSharedDays(stage,w,groups))for(const {group} of scope.entries)didShared.set(group,scope.shared);
  }
  for(const g of groups){
    const control=g.controlSid||'control',treatment=g.sid||g.name||'treatment';
    if(!arms.some(a=>a.id===control))arms.push({id:control,role:'control',name:'对照组'});
    if(!arms.some(a=>a.id===treatment))arms.push({id:treatment,role:'treatment',name:g.name||'实验组'});
    const calendar={...cal,first,delayed:delayedPartitionDates(stage,[g.controlSid,g.sid])};
    for(const d of g.days||[]){
      if(exclusionReason(calendar,d))continue;
      const side=i=>({impressions:d.values[i],clicks:d.values[2+i],spend:d.values[4+i],deep:d.values[6+i],
        ...(g.custom?{cvrNum:d.values[8+i],cvrDen:d.values[10+i]}:{})});
      records.push({date:d.date,allocation:{day:d,group:g},shared:shared.get(g)?.has(d.date),didShared:didShared.get(g)?.has(d.date),place:g.placement||'',control,treatment,custom:g.custom,split:true,a:side(0),b:side(1)});
    }
  }
  if(detail)for(const {allocation,...r} of records)detail.push(r);
  const run=browserSegmentOverview(stage,arms,scope,records,w,'workspace');
  const original=typeof reportDates!=='undefined'&&reportDates.original?.(stage);
  if(original&&run.overview.pairs.some(p=>p.flow?.review?.unit)){
    const full=workspaceSegmentOverview(original);
    for(const p of run.overview.pairs){
      if(!p.flow||p.flow.review?.state==='suspect')continue;
      const match=full.overview.pairs.find(q=>q.control===p.control&&q.treatment===p.treatment);
      if(match?.flow?.review?.state!=='suspect')continue;
      const why='本段全部日期触发复核，调整观察范围后仍需查明原因';
      p.flow={...p.flow,scale:null,basis:'疑似分流异常，暂停折算',
        review:{...p.flow.review,state:'suspect',why,block:true}};
    }
  }
  if(w&&stage.dailyMeasurements?.length&&(!w.placements?.length||scope.every(p=>w.placements.includes(p))))
    includeDidDaily(stage,run.overview,didAnalysisWindow(stage,w),detail);
  if(!groups.length){
    const days=completeSpendDays(stage).filter(d=>d.date<=run.overview.last&&Number.isFinite(d.control)&&Number.isFinite(d.treatment)).sort((a,b)=>a.date.localeCompare(b.date));
    if(days.length){
      if(detail)for(const d of days)detail.push({date:d.date,control:'control',treatment:'treatment',place:scope.join('、'),a:{spend:d.control},b:{spend:d.treatment},ordinaryOnly:true});
      run.overview.pairs.push({control:'control',treatment:'treatment',split:false,first:days[0].date,last:days.at(-1).date,n:days.length,
        a:{spend:days.reduce((n,d)=>n+d.control,0)},b:{spend:days.reduce((n,d)=>n+d.treatment,0)}});
    }
  }
  workspaceOverviewCache.set(row,{today,companyMetric,run});return run;
}
function overviewArm(run,key){return run.arms.find(a=>a.id===key)?.name||(key==='control'?'对照组合并':'实验组合并');}
function didOverviewEmptyText(empty){
  if(!empty)return '等待基线期和干预期的完整日数据。';
  const text={NO_WINDOW:'本段尚未配置有效的 DID 分析窗口。',PLACEMENT_SCOPE:'所选版位超出了 DID 窗口，请选择窗口内的版位。',
    BASELINE_OUTSIDE_WINDOW:'基线期早于本段允许取数的起点，没有可纳入的基线日。',
    NO_BASELINE:'基线期没有两组共同出数的完整日。',NO_POST:'干预期没有两组共同出数的完整日。',
    NO_PAIRED_DAYS:'基线期和干预期均无两组共同出数的完整日。',UNMATCHED_GROUPS:'两期均有数据，但没有同一对实验组和对照组可供比较。'};
  return (text[empty.reason]||'等待完整日数据。')+(empty.partialPlacements?'部分版位已有数据，所选版位尚无共同出数的可比完整日。可筛选单个版位查看。':'');
}
// Use the rows already prepared for the overview. Never substitute a daily
// observation, a different metric, or another strategy for a selected pair.
function overviewReadings(comparisons,did,metric){
  const [label,key,unit]=metric;
  const differentRanges=comparisons.some(p=>p.range!==comparisons[0].range);
  const items=comparisons.map(p=>{
    const a=p.a[key],b=p.b[key],net=p.values?.[key];
    const zero=!did&&a===0&&Number.isFinite(b);
    const lift=did&&net?.reference>0?100*net.effect/net.reference:null;
    const value=did?net?.effect:Number.isFinite(a)&&Number.isFinite(b)?relativeLift(a,b):null;
    const adjusted=p.flow&&p.flow.scale!==1?reportReview.change(p.flow,key,a,b):null;
    const equivalent=adjusted===null?'':reportReview.name(p.flow)+' '+groupNumber(adjusted,'%',true);
    return {pair:p.pairKey,name:p.name,control:p.control,scope:p.scope,lift,equivalent,range:differentRanges?p.range:undefined,zero,value:Number.isFinite(value)?value:null};
  });
  return {label,did,unit:did?(unit==='%'?' 个百分点':unit||' 次'):'%',items};
}
function overviewObservation({label,did,unit,items},pair,control){
  const available=control?items.filter(r=>r.scope===control):items;
  const focus=pair?available.find(r=>r.pair===pair):available.find(r=>r.value!=null)||available[0];
  if(!did&&pair&&!focus){
    const counts=new Map();
    for(const r of items)counts.set(r.pair,(counts.get(r.pair)||0)+1);
    const unique=items.filter(r=>counts.get(r.pair)===1);
    const options=unique.map(r=>'<option value="'+esc(r.pair)+'">'+esc(r.name+' 对比 '+r.control)+'</option>').join('');
    return '<p class="observation-missing">当前来源无法唯一匹配原比较组。'+(options?
      '<label>请重新选择分组 <select data-overview-reselect><option disabled selected value="">选择实验组与对照组</option>'+options+'</select></label>':'请核对下表。')+'</p>';
  }
  if(focus&&available.some(r=>r!==focus&&r.pair===focus.pair))
    return '<p class="observation-missing">当前分组有多条对比结果，请查看下表。</p>';
  if(!focus||focus.value==null){
    const subject=focus?focus.name+' · '+label:'所选分组 · '+label;
    const message=focus?.zero?focus.control+'的对照值为 0，无法计算相对变化。':'暂无可比数据，请查看分组明细。';
    return '<p class="observation-missing">'+esc(subject+'　'+message)+'</p>';
  }
  const value=focus.value,direction=value>0?'up':value<0?'down':'flat';
  const rounded=Number(value.toFixed(2));
  const number=value!==0&&rounded===0?(value>0?'↑':'↓')+' <0.01':
    rounded.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
  const compare=r=>{
    const base=did?'推算值':r.control;
    const relation=r.value===0?'与'+base+'持平':(r.value>0?'高于':'低于')+base;
    return r.name+' '+relation;
  };
  const other=available.find(r=>r!==focus&&r.scope===focus.scope&&r.range===focus.range&&r.value!=null);
  const text=[compare(focus),other&&compare(other)].filter(Boolean).join('，')+'。';
  const extra=items.length-(other?2:1);
  return '<div class="observation-metric"><span>'+esc(focus.name+' · '+label+(did?'净变化':'相对变化'))+'</span>'+
    '<strong class="exp-delta-'+direction+'">'+esc(number+unit)+'</strong>'+
    (focus.equivalent?'<small>'+esc(focus.equivalent)+'</small>':'')+
    (did?'<small class="exp-delta-'+direction+'">'+(Number.isFinite(focus.lift)?'相对净变化 '+esc(groupNumber(focus.lift,'%',true)):'推算值非正，无法计算相对净变化')+'</small>':'')+'</div>'+
    '<div class="observation-copy"><span>本段观察'+(did?' · 对照组 '+esc(focus.control):' · 原值')+'</span><p>'+esc(text)+'</p>'+
    (focus.range?'<small>'+esc(focus.range)+'</small>':'')+(extra?'<small>另有 '+extra+' 组对比见下表</small>':'')+'</div>';
}
function markReportPair(container){
  if(!container)return;
  for(const table of container.querySelectorAll('.segment-overview .strategy-matrix table')){
    focusStrategyMatrix(table,container.dataset.focusPair);
  }
  const focus=container.querySelector('.experiment-focus');
  if(focus){
    const pair=container.dataset.focusPair|| (container.querySelector('.report-group-choice option:disabled:checked')?'unmatched':'');
    focus.innerHTML=overviewObservation(JSON.parse(focus.dataset.readings),pair,container.dataset.focusControl);
    const selection=container.querySelector('[data-report-focus]');
    if(selection)selection.value=pair||'';
    if(typeof reportReview!=='undefined')reportReview.highlight(container,pair);
  }
}
function overviewPanel(run,segment,method,subset=null,order,focusPair=''){
  const o=run?.overview,did=method==='did',pairs=(did?o?.didPairs:o?.pairs)||[];
  const source=run?.aggregation==='workspace'?'工作区数据':run?.aggregation==='source_group_mean'?'外部取数 · 组均值':'外部取数';
  const basis=pairs.length?'<span class="overview-basis">'+(did?'生效后日均':'累计与日均')+'</span>':'';
  const head='<header><h4>实验数据概览</h4>'+basis+'<span>第 '+esc(segment)+' 段 · '+esc(subset?subset.join('、'):'全部版位')+(o?.places&&!subset?'（'+o.places+'）':'')+
    ' · '+(did?'DID 分析':'普通实验')+' · '+source+'</span></header>';
  const omitted=did&&o?.omittedDays?.length?' 各组仅比较共同完整日。部分组未出数，排除 '+o.omittedDays.slice(0,4).join('、')+(o.omittedDays.length>4?' 等 '+o.omittedDays.length+' 天':'')+'。':'';
  if(!pairs.length)return '<section class="segment-overview">'+head+'<p class="exp-note">'+esc(omitted)+(did?didOverviewEmptyText(o?.didEmpty):'等待本段所选版位共同出数的完整日。')+'</p></section>';
  const metrics=orderedMetrics(groupMetrics,order).map(([label,key,unit])=>[label,key,unit||({cost:' 元',cpa:' 元'})[key]||'']);
  const primary=run.analysisMetric||(typeof companyProfile!=='undefined'&&companyProfile?.primary_metric)||'cost';
  const comparisons=pairs.map(p=>{
    const a={},b={};
    if(!did)for(const [,key] of metrics){
      a[key]=overviewValue(p.a,key);b[key]=overviewValue(p.b,key);
    }
    const control=overviewArm(run,p.control),name=overviewArm(run,p.treatment);
    const days=p.metricDays?.[primary]||(did&&!p.values?.[primary]?{pre:0,post:0}:p);
    const range=(days.first&&days.last?days.first+' 至 '+days.last+' · ':'')+
      (did?overviewMetrics[primary]+' 有效日 · 干预前 '+days.pre+' 天 / 后 '+days.post+' 天':p.n+' 个完整日');
    const label=name+' 对比 '+control;
    const flow=!did&&typeof reportReview!=='undefined'?reportReview.assess(run,p):null;
    return {name,control,label,scope:p.control,range,a,b,flow,totalDays:did?undefined:p.n,values:p.values,pairKey:JSON.stringify([!!p.split,p.control,p.treatment])};
  });
  const ranges=[...new Set(comparisons.map(p=>p.range))];
  const period=ranges.length===1?'<p class="exp-note">'+esc(ranges[0])+'</p>':
    '<details class="overview-explain"><summary>各组纳入日期不同，查看统计范围</summary>'+comparisons.map(p=>'<p>'+esc(p.label+' · '+p.range)+'</p>').join('')+'</details>';
  const metric=metrics.find(([,key])=>key===primary);
  const readings=metric&&overviewReadings(comparisons,did,metric);
  const focus=readings?'<div class="experiment-focus" data-readings="'+esc(JSON.stringify(readings))+'">'+overviewObservation(readings,focusPair)+'</div>':'';
  const note=did?'按日合计所选版位后计算干预前后的净变化。'+didTableNote:
    (run.aggregation==='source_group_mean'?'规模指标累计源端各组均值。':'规模指标按本段累计。')+'日均为累计值除以该对比组在所选版位共同出数的完整天数。CTR、CVR、CPA 按累计分子和分母计算。';
  const shared=!did&&comparisons.every(p=>p.scope===comparisons[0].scope&&p.totalDays===comparisons[0].totalDays&&p.range===comparisons[0].range&&
    metrics.every(([,k])=>p.a[k]===comparisons[0].a[k]));
  const content=did?didStrategyTable(comparisons,metrics.map(([label,key,unit])=>[label,key,unit||' 次'])):
    strategyMetricTable(comparisons,shared,false,metrics);
  const distinct=new Set(comparisons.map(p=>p.pairKey)).size===comparisons.length;
  const hasOverviewChoice=!did||o.places>1&&run.aggregation!=='workspace';
  const selector=hasOverviewChoice&&distinct&&comparisons.length>1?'<label class="report-pair-select">重点比较 <select data-report-focus>'+
    '<option value="">全部分组</option>'+comparisons.map(p=>'<option value="'+esc(p.pairKey)+'" '+(p.pairKey===focusPair?'selected':'')+'>'+esc(p.label)+'</option>').join('')+
    '</select><small>逐日核对、导出和引用跟随选择</small></label>':'';
  const review=!did&&typeof reportReview!=='undefined'?reportReview.panel(run,comparisons):'';
  return '<section class="segment-overview">'+head+period+selector+focus+review+(omitted?'<p class="exp-note">'+esc(omitted)+'</p>':'')+content+'<details class="overview-explain"><summary>计算口径</summary><p>'+note+'</p></details>'+'</section>';
}
if(typeof customElements!=='undefined')customElements.define('segment-overview',class extends HTMLElement{
  connectedCallback(){
    const subset=this.dataset.places?JSON.parse(this.dataset.places):null;
    // On a phone the export action can be visible while the overview is below
    // the fold. An explicit read shares the watcher request and its result.
    this.readResult=async()=>{
        try{
          // A reopened DID snapshot has a fixed end even when the user never
          // excluded a date. Do not treat that snapshot as an exploratory filter.
          const {company,experimentRow:id,segment,method,since,through,excluded,frozenDid}=this.dataset;
          const run=await externalRequest(company,{id,segment,view:'overview',
            ...(since?{since,through}:{}),
            ...(excluded!==undefined||frozenDid!==undefined?{reportMethod:method}:{}),
            ...(excluded?{exclude:excluded}:{}),...(subset?{places:JSON.stringify(subset)}:{})});
          if(this.isConnected){
            this.result=run;
            this.innerHTML=overviewPanel({...run,analysisMetric:this.dataset.analysisMetric||run.analysisMetric},this.dataset.segment,this.dataset.method,subset,this.dataset.order?.split(','));
            markReportPair(this.closest('.placement-report-stack'));
          }
        }catch{if(this.isConnected){this.result=null;this.textContent='本段数据概览暂时无法读取';}}
    };
    this.watcher=watchExperimentReads(this,{company:this.dataset.company,demandId:this.dataset.experimentRow,segment:this.dataset.segment,anchor:this.parentElement,read:this.readResult});
  }
  disconnectedCallback(){this.watcher?.close();}
});
