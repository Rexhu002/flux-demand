'use strict';

const workspaceOverviewCache=new WeakMap();
function workspaceSegmentOverview(row,detail=null){
  const cached=workspaceOverviewCache.get(row),today=observationToday(row);
  const companyMetric=row.analysisMetric||(typeof companyProfile!=='undefined'&&companyProfile?.primary_metric);
  if(!detail&&cached?.today===today&&cached.companyMetric===companyMetric)return cached.run;
  const stage=row.experimentReadout||row;
  const run=FlowExperimentCore.workspace(stage,detail);
  const original=typeof reportDates!=='undefined'&&reportDates.original?.(stage);
  if(original&&stage.reportDateFilter?.range==='filter'&&
    (original.sidDaily?.some(d=>d.assignmentUnit)||original.metricGroups?.some(g=>g.days?.some(d=>d.assignmentUnit)))){
    const full=workspaceSegmentOverview(original);
    const selected=trackPlacements(stage);
    for(const list of ['pairs','didPairs'])for(const p of run.overview[list]){
      const match=full.overview[list].find(q=>q.split===p.split&&q.control===p.control&&q.treatment===p.treatment&&!!q.custom===!!p.custom);
      const prior=match?.flow?.review?.places?.filter(place=>!selected.length||selected.includes(place));
      if(prior){
        const current=p.flow?.review?.places||[];
        if(prior.some(place=>!current.includes(place)))p.flow=placementWarning([...new Set([...prior,...current])],list==='didPairs',true);
      }else if(p.flow)p.flow=reportDates.retainWarning(p.flow,match?.flow);
    }
  }
  workspaceOverviewCache.set(row,{today,companyMetric,run});return run;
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
    const pair=container.dataset.focusPair??(container.querySelector('.report-group-choice option:disabled:checked')?'unmatched':'');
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
  const reviewEnabled=typeof reportReview!=='undefined'&&(!did||pairs.some(p=>p.flow?.review?.state==='suspect'));
  const comparisons=pairs.map(p=>{
    const a={},b={};
    if(!did)for(const [,key] of metrics){
      a[key]=overviewValue(p.a,key);b[key]=overviewValue(p.b,key);
    }
    const control=overviewArm(run,p.control),name=overviewArm(run,p.treatment);
    const days=did?p.metricDays?.[primary]||(!p.values?.[primary]?{pre:0,post:0}:p):p;
    const range=(days.first&&days.last?days.first+' 至 '+days.last+' · ':'')+
      (did?overviewMetrics[primary]+' 有效日 · 干预前 '+days.pre+' 天 / 后 '+days.post+' 天':p.n+' 个完整日');
    const label=name+' 对比 '+control;
    const flow=reviewEnabled?reportReview.assess(run,p):null;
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
  const review=reviewEnabled?reportReview.panel(run,comparisons,did):'';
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
