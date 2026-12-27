'use strict';

// A report quotes a dated observation. Updating the observation creates a new report version.
function demandReferences(row){
  if(!row||row.visibility==='private')return [];
  if(typeof demoMode!=='undefined'&&demoMode){
    const raw=localStorage.getItem('flowdesk-demo-references/'+companyId+'/'+row.id);
    if(raw)return JSON.parse(raw);
  }
  return row.reportReferences||[];
}
function referenceLink(row,ref){
  const p=new URLSearchParams({source:ref.source,method:ref.method,ref:ref.id,at:ref.at});
  for(const place of ref.places)p.append('placement',place);
  return '#experiments/'+row.id+'/'+ref.segment+'?'+p;
}
// Persist portable fragments. Resolve them against the active deployment only at export.
function reportShareLink(fragment){
  const url=new URL(window.location.href);
  url.search='';url.username='';url.password='';
  if(typeof companyId!=='undefined'&&companyId!=='default')url.searchParams.set('company',companyId);
  if(typeof demoMode!=='undefined'&&demoMode)url.searchParams.set('demo','hive');
  if(fragment.startsWith('#projects/'))url.searchParams.set('edition','v2');
  url.hash=fragment;
  return url.href;
}
function reportMemoryCitation(line){return ProjectDocs.reportMemoryCitation(line);}
function reportShareMarkdown(markdown){
  return markdown.replace(/^(\[核对实验引用\]\()(#experiments\/\d+\/\d+\?[^\s()]+)(\))$/gm,
    (_line,left,fragment,right)=>left+reportShareLink(fragment)+right)
    .replace(/^\[核对(?:决定|下一步).*$/gm,line=>{
      const ref=reportMemoryCitation(line);
      return ref?'['+ref.label+']('+reportShareLink(ref.href)+')':line;
    });
}
function referenceExploration(period){
  return typeof reportDates!=='undefined'?reportDates.exploration(period):'';
}
function referencePeriodText(period){
  return period.start+' 至 '+period.through+(period.excluded?.length?' · 排除 '+period.excluded.join('、'):'')+
    (referenceExploration(period)?' · '+referenceExploration(period):'');
}
// Destination and follow-up edits cannot silently replace the original measurement.
function referenceSampleKey(ref){
  const p=ref.period;
  return JSON.stringify([ref.segment,ref.method,ref.source,ref.analysisMetric,ref.basis,ref.observation,
    ref.places,p&&[p.start,p.through,p.range,p.excluded||[],p.reason||''],ref.lines]);
}
function referenceScopeLabel(ref){
  const kind=ref.method==='did'?'DID 分析':ref.basis==='overview'?'普通实验 · 概览':'普通实验';
  return ['第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',kind,ref.places.join('、')].filter(Boolean).join(' · ');
}
function referenceBrief(ref,links,meeting=false){
  const date=ref.period?'<div class="brief-window">'+esc(ref.period.start+' 至 '+ref.period.through)+
    (ref.period.excluded?.length?'<span>已排除 '+esc(ref.period.excluded.join('、'))+'</span>':'')+
    (referenceExploration(ref.period)?'<span>'+esc(referenceExploration(ref.period))+'</span>':'')+'</div>':'';
  const state=referenceState(ref);
  const task=ref.action?'<div class="brief-follow"><strong>'+esc(referenceStatusNames[state]||'待处理')+'</strong> '+esc(ref.action)+
    '<small>'+esc([assignmentDisplay(ref.owner)||'未分配',ref.review&&ref.review+' 复查',ref.result&&'进展 '+ref.result].filter(Boolean).join(' · '))+'</small></div>':'';
  const flag=meeting&&ref.action?(state==='done'?'本次已完成':'仍需讨论'):'';
  return '<section class="brief-reference"><div class="brief-source">'+(flag?'<b>'+flag+'</b>':'')+
    esc(referenceScopeLabel(ref))+'<small>'+esc(ref.date)+' 引用</small></div>'+date+
    '<div class="brief-reading">'+referencePreview(ref.lines.map(s=>s.replaceAll('（SID ）','（当时未记录 SID）')))+
    '</div>'+task+'<div class="brief-links">'+links+'</div></section>';
}
function referenceText(ref){
  const did=externalDidPreview(ref.lines);
  const compact=ref.source==='external'&&ref.method==='did'&&did.length;
  const watermarks=ref.lines.filter(line=>line.includes('产出至 '));
  const lines=compact?[...did,...(watermarks.length>1?watermarks:watermarks.map(line=>'数据截至 '+line.split('产出至 ').at(-1)))]:ref.lines;
  return [ref.date+' 引用','第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',compact?'':ref.method==='did'?'DID':'普通分析',
    compact?'':ref.places.join('、'),ref.period&&('引用周期 '+referencePeriodText(ref.period)),...lines.map(line=>line.replaceAll('（SID ）','（当时未记录 SID）')),ref.action&&['跟进 '+ref.action,'负责人 '+(assignmentDisplay(ref.owner)||'未分配'),'复查 '+ref.review,referenceStatusNames[referenceState(ref)],ref.result&&('最近进展 '+activityDayFormat.format(new Date(ref.at))+' '+ref.result)].filter(Boolean).join(' · ')].filter(Boolean).join(' ｜ ');
}
function referenceState(ref){
  return ref.state|| (ref.result?'done':'open');
}
const referenceStatusNames={open:'待处理',waiting:'等待回复',done:'已完成'};
function referenceAt(ref,through,cutoff=Infinity){
  const versions=[...(ref.previous||[]),ref];
  return versions.findLast(v=>Date.parse(v.at)<=cutoff&&activityDayFormat.format(new Date(v.at))<=through&&(!v.period||v.period.through<=through));
}
function referenceWeek(ref,period){
  const updated=activityDayFormat.format(new Date(ref.at));
  return ref.week&&(ref.date>=period.start&&ref.date<=period.through||ref.action&&updated>=period.start&&updated<=period.through);
}
function standupReferences(row,context){
  const until=Date.parse(context.cutoff||context.date+'T23:59:59+08:00');
  return demandReferences(row).map(ref=>referenceAt(ref,context.date,until)).filter(ref=>{
    if(!ref)return false;
    const saved=Date.parse(ref.at);
    if(!ref.meeting||saved>until)return false;
    const changed=context.since?saved>Date.parse(context.since):activityDayFormat.format(new Date(saved))>=(context.pendingStart||context.date);
    return changed||Boolean(ref.action&&referenceState(ref)!=='done'&&ref.review<=context.date);
  });
}
function workspaceReferenceLines(stage,period,analysisMetric){
  if(analysisMetric)stage={...stage,analysisMetric};
  const lines=[];
  for(const group of standupCurrentGroups(stage)){
    if(period){
      const days=groupDays(stage,group,period),reading=periodReading(stage,group,analysisMetric||'cost',days);
      lines.push([group.name,'SID '+group.controlSid+' / '+group.sid,period.start+' 至 '+period.through,reading?reading.kind+' · '+(analysisMetric?reading.metric+' · ':'')+reading.comparison+' '+groupNumber(reading.change,'%',true):'等待完整日'].join(' · '));
    }else{
      const result=standupGroup(stage,group,reportToday());
      lines.push([result.summary,result.pair,result.range].filter(Boolean).join(' · '));
    }
  }
  if(!period){const evidence=standupEvidence(stage,reportToday());if(evidence)lines.push(evidence);}
  return lines.length?lines:['暂无完整日分组数据'];
}
// A risk belongs only to its verified workspace pair and the post period.
// Do not attach aggregate assignment counts or apply a traffic correction to DID.
function didQuoteWarning(run,pair){
  const review=pair?.flow?.review;
  return run?.aggregation==='workspace'&&review?.postOnly&&review.state==='suspect'&&typeof reportReview!=='undefined'?
    reportReview.detail(pair.flow):'';
}
function workspaceDidQuote(stage,id,w,observation){
  const row={...stage,id},window=observation?{...w,observationSource:observation}:w;
  const today=reportToday(),d=didEstimate(row,window,today);
  const arms=knownArms(stage),lines=[];
  if(arms.length)lines.push(arms.map(a=>a.name+(a.sid?'（SID '+a.sid+'）':'（未记录 SID）')).join(' / '));
  let warning='',riskPlaces=[];
  if(window.observationSource!=='daily'&&typeof workspaceSegmentOverview==='function'&&typeof reportReview!=='undefined'){
    const sources=didSources(stage,window);
    const selected=window.observationSource?sources.find(s=>s.key===window.observationSource):
      uniqueDidGroup(stage,sources)?sources[0]:null;
    if(selected){
      const g=selected.group,run=workspaceSegmentOverview(stage);
      const pair=run.overview.didPairs.find(p=>p.split&&p.control===g.controlSid&&p.treatment===g.sid&&!!p.custom===!!g.custom);
      warning=didQuoteWarning(run,pair);
      if(warning)riskPlaces=[...pair.flow.review.places].sort();
    }
  }
  lines.push([didReportLine(row,window,today,d),warning].filter(Boolean).join(' · '));
  // Only the observation facts participate in freshness, never translated labels.
  const facts=JSON.stringify([arms.map(a=>[a.role,a.sid]).sort(),window.metric,window.unit,window.start,
    didBaselineEnd(window),window.intervention,window.end,window.baselineScope,window.observationSource,
    d.pre.dates,d.pre.control,d.pre.treatment,d.post.dates,d.post.control,d.post.treatment,...(warning?[riskPlaces]:[])]);
  return {lines,facts,estimate:d};
}
function workspaceDidChanged(ref,stage,id){
  const w=currentDidWindow(stage);
  if(!w||!validDidWindow(w))return true;
  const window=ref.windowSpec?{...w,metric:ref.windowSpec.metric,unit:ref.windowSpec.unit}:w;
  const quote=workspaceDidQuote(stage,id,window,ref.observation);
  if(ref.didFacts)return ref.didFacts!==quote.facts;
  // Legacy snapshots may consist of just the result or a SID header and result.
  return ref.lines.at(-1)!==quote.lines.at(-1)||(ref.lines.length>1&&ref.lines[0]!==quote.lines[0]);
}
// Snapshot the same comparison the overview renders. Historical references without
// a basis retain their original per-group calculation when checked again.
function overviewQuotePairs(run,observation){
  const pairs=(run?.overview?.pairs||[]).filter(p=>!observation||JSON.stringify([!!p.split,p.control,p.treatment])===observation);
  if(observation&&pairs.length!==1)throw Error('原比较组已变更，请重新核对。');
  return pairs;
}
// Label each value at the point of calculation. Keep the persisted quote
// byte-compatible: its text also serves as the historical recheck key.
const comparisonLabels=new WeakMap();
function overviewQuoteLines(run,metric,observation='',includeReview=false){
  const key=metric||'cost',label=overviewMetrics[key],unit=['cost','cpa'].includes(key)?' 元':['ctr','cvr'].includes(key)?'%':'';
  const pairs=overviewQuotePairs(run,observation),labels=[];
  const lines=pairs.map(p=>{
    const a=overviewValue(p.a,key),b=overviewValue(p.b,key);
    const ratio=relativeLift(a,b);
    const base=overviewArm(run,p.control),variant=overviewArm(run,p.treatment);
    const before=groupNumber(a,unit,false,key),after=groupNumber(b,unit,false,key);
    const change='原值变化 '+(ratio==null?'暂无可比数据':groupNumber(ratio,'%',true,key));
    const review=includeReview&&typeof reportReview!=='undefined'?[reportReview.quote(run,p,key)]:[];
    const mean=run.aggregation==='source_group_mean';
    labels.push({count:p.n,start:p.first,through:p.last,headline:(mean?'组均值累计 · ':'')+label+' · '+change,
      values:base+' '+before+' → '+variant+' '+after+' · '+p.n+' 个完整日',review:review[0]});
    return [variant+' 对比 '+base,p.first+' 至 '+p.last+'（'+p.n+' 个完整日）',
      (mean?'组均值累计':'概览')+' · '+label+' '+before+' / '+after,change,...review].join(' · ');
  });
  if(lines.length&&run.aggregation==='workspace')lines.push(run.arms.filter(a=>!observation||!pairs[0].split||
    a.id===pairs[0].control||a.id===pairs[0].treatment).map(a=>a.name+'（SID '+a.id+'）').join(' / '));
  comparisonLabels.set(lines,labels);
  return lines;
}
// A multi-placement DID quote must use the same paired days and daily sums
// as the overview. Per-placement DID estimates cannot be averaged together.
function didOverviewLines(run,ref){
  const w=ref.windowSpec,key=ref.analysisMetric;
  const pairs=run?.overview?.didPairs?.filter(p=>!ref.observation||JSON.stringify([!!p.split,p.control,p.treatment])===ref.observation)||[];
  if(ref.observation&&pairs.length!==1)throw Error('本次比较组缺少共同有效日，请核对分组与时间。');
  if(!pairs.length)throw Error(didOverviewEmptyText(run?.overview?.didEmpty));
  const preEnd=didBaselineEnd(w);
  const basis='DID 概览 · 所选版位按日合计 · 空转期截至 '+preEnd+' · 生效日 '+w.intervention;
  const unit={cost:' 元',cpa:' 元',ctr:'%',cvr:'%'}[key]||' 次';
  const labels=[];
  const lines=pairs.map(p=>{
    const n=p.metricDays?.[key]||p,m=p.values?.[key];
    const name=overviewArm(run,p.treatment)+' 对比 '+overviewArm(run,p.control)+' · '+overviewMetrics[key];
    const dates='干预前 '+n.pre+' 天 / 后 '+n.post+' 天';
    const risk=didQuoteWarning(run,p);
    if(!m){
      labels.push({headline:name,values:'缺少有效的前后配对数据',pre:n.pre,post:n.post,review:risk});
      return [name,dates,'缺少有效的前后配对数据',risk].filter(Boolean).join(' · ');
    }
    const fmt=n=>groupNumber(n,unit,false,key);
    const diff=groupNumber(m.effect,unit==='%'?' 个百分点':unit,true,key);
    const base='推算日均 '+fmt(m.reference),actual='实验日均 '+fmt(m.actual??m.reference+m.effect);
    const lift=m.reference>0?'相对净变化 '+groupNumber(100*m.effect/m.reference,'%',true):'推算值非正，不计算涨幅';
    labels.push({headline:name+' · '+lift,values:[base,actual,'净变化 '+diff].join(' · '),pre:n.pre,post:n.post,review:risk});
    return [name,dates,base,actual,'净变化 '+diff,lift,risk].filter(Boolean).join(' · ');
  });
  const result=[basis,...lines];
  comparisonLabels.set(result,labels);
  return result;
}
function checkDidOverviewWindow(stage,ref){
  const w=currentDidWindow(stage),saved=ref.windowSpec;
  if(!w||!saved||w.intervention!==saved.intervention||didBaselineEnd(w)!==didBaselineEnd(saved)||
    w.start!==saved.start||w.end<ref.period.through||w.baselineScope!==saved.baselineScope)
    throw Error('原 DID 窗口已变更，无法按原口径比较。');
}
function overviewQuoteStage(stage,period){
  if(!period)return stage;
  if(period.range==='filter')return reportDates.project(stage,period,'ordinary');
  return {...stage,expStart:[stage.expStart,period.start].filter(Boolean).sort().at(-1),
    expEnd:[stage.expEnd,period.through].filter(Boolean).sort()[0]};
}
function workspaceRecheck(row,stage,ref){
  if(ref.basis==='overview'&&ref.method==='did'){
    checkDidOverviewWindow(stage,ref);
    const selected=reportDates.project(overviewStage(row,stage),ref.period,'did');
    return didOverviewLines(workspaceSegmentOverview(selected),ref);
  }
  if(ref.basis!=='overview')return workspaceReferenceLines(ref.period?.range==='filter'?overviewQuoteStage(stage,ref.period):stage,ref.period,ref.analysisMetric);
  const run=workspaceSegmentOverview(overviewQuoteStage(overviewStage(row,stage),ref.period));
  return overviewQuoteLines(run,ref.analysisMetric,ref.observation,ref.flowReview===1);
}
async function externalOverviewRecheck(company,row,stage,ref){
  const {start,through}=ref.period,did=ref.method==='did';
  if(did)checkDidOverviewWindow(stage,ref);
  const target=overviewStage(row,stage);
  const run=demoMode?overviewFromSnapshot(did?reportDates.project(target,ref.period,'did'):overviewQuoteStage(target,ref.period),
    demoExternalSnapshot(row,stage,true,did),ref.places.length?ref.places:null):
    await externalRequest(company,{view:'overview',id:row.id,segment:ref.segment,since:start,through,...(did?{reportMethod:'did'}:{}),
      ...(ref.period.excluded?.length?{exclude:ref.period.excluded.join(',')}:{}),
      ...(ref.places.length?{places:JSON.stringify(ref.places)}:{})});
  if(!run?.overview||ref.overviewVersion&&run.configVersion!==ref.overviewVersion)throw Error('数据源或分段配置已变更，无法按原口径比较。');
  return did?didOverviewLines(run,ref):overviewQuoteLines(run,ref.analysisMetric,ref.observation,ref.flowReview===1);
}
// The home comparison is always the full current segment. Do not inherit an
// earlier report's date template, placement filter, source or selected group.
async function homeReadingReference(row,reading,visible){
  const stage=overviewStage(row,activeSegment(row)),{source,method,pairKey}=reading;
  const places=reportPlacementScope(companyId,row.id,stage).options,analysisMetric=demandProfile(stage).primary_metric;
  const ref={analysisMetric,segment:stage.number,places,source,method,checks:[]};
  const external=source==='external',version=external&&homeFeeds.get(row)?.run?.configVersion;
  const changed=()=>{throw Error('当前分组或数据已更新，请重新查看实验明细后引用。');};
  if(!validatedReportPair(pairKey)||reading.placement!=='全部版位'||experimentMetricSpec(stage).label!==reading.metric)changed();
  if(method==='ordinary'){
    const run=!external?workspaceSegmentOverview(stage):demoMode?demoExperimentSummary(row,method):
      await externalRequest(companyId,{view:'overview',id:row.id,segment:stage.number});
    if(!run?.overview||version&&version!==run.configVersion)changed();
    const matches=homeExternalReadings({...run,analysisMetric},null).filter(r=>r.pairKey===pairKey);
    if(matches.length!==1||homeReadingKey(matches[0])!==homeReadingKey(reading))changed();
    const period={range:'overview',start:reading.start,through:reading.date};
    return {...ref,basis:'overview',period,observation:pairKey,flowReview:1,lines:overviewQuoteLines(run,analysisMetric,pairKey,true),
      ...(external?{overviewVersion:run.configVersion||''}:{groupKeys:referenceGroupKeys(stage)})};
  }
  const checkEstimate=d=>{
    const same=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
    if(!d||d.pre.dates[0]!==reading.start||d.post.dates.at(-1)!==reading.date||
       !same(d.post.treatment,reading.treatment)||!same(d.effect,reading.effect))changed();
  };
  if(!external){
    const w=didAnalysisWindow(stage,currentDidWindow(stage));
    if(!w||!validDidWindow(w))changed();
    const matches=didSources(stage,w).filter(({group:g})=>(!w.placements?.length||w.placements.includes(g.placement))&&
      JSON.stringify([true,g.controlSid,g.sid])===pairKey);
    const observation=pairKey==='[false,"control","treatment"]'?'daily':matches.length===1?matches[0].key:'';
    if(!observation)changed();
    const quote=workspaceDidQuote(stage,row.id,w,observation);
    checkEstimate(quote.estimate);
    return {...ref,period:null,observation,windowSpec:w,didFacts:quote.facts,groupKeys:referenceGroupKeys(stage),lines:quote.lines};
  }
  if(places.length>1)changed();
  const place=places[0]||'',did=externalDidContext(row.id,stage,!row.archived);
  const data=await referenceSourceData(companyId,row,stage,ref,place,'',visible);
  if(!did.window||!data?.enabled||place&&data.placement!==place||version&&version!==data.configVersion)changed();
  const matches=externalDidComparisons(data,did).comparisons.filter(p=>p.key===pairKey);
  if(matches.length!==1)changed();
  checkEstimate(matches[0].focus.result);
  const lines=customElements.get('external-experiment').citationLines({data,placement:place,did,didPair:pairKey},method);
  return {...ref,lines,period:null,observation:'',checks:[{place,before:'',reference:'',pair:pairKey,did,
    version:data.configVersion||'',value:referenceFreshness(data,null,method)}]};
}
// Build the same dated sample whether the report is mounted or not.
function overviewReferenceSample(stage,scope,scoped,run,{method,external,analysisMetric,metricOrder,period,focusedPair=''}){
  const checks=[];
  if(method==='did'){
    const w=currentDidWindow(scoped),b=reportDates.limits(scoped,'did');
    if(!w||!b)throw Error('请先核对 DID 时间窗口。');
    const windowSpec={start:w.start,intervention:w.intervention,baselineEnd:didBaselineEnd(w),end:w.end,
      ...(w.baselineScope?{baselineScope:w.baselineScope}:{})};
    const frozen=period||{range:'overview',start:b.start,through:b.through};
    const ref={analysisMetric,segment:stage.number,places:scope.selected,source:external?'external':'workspace',method,
      basis:'overview',period:frozen,observation:focusedPair,windowSpec,checks};
    const lines=didOverviewLines(run,ref);
    return {...ref,lines,...(metricOrder?{metricOrder}:{}),
      ...(external?{overviewVersion:run.configVersion||''}:{groupKeys:referenceGroupKeys(scoped)})};
  }
  if(focusedPair||run?.overview?.pairs.length){
    const pairs=overviewQuotePairs(run,focusedPair);
    if(pairs.length===1)focusedPair=JSON.stringify([!!pairs[0].split,pairs[0].control,pairs[0].treatment]);
    const frozen=period||{range:'overview',start:pairs.map(p=>p.first).sort()[0],through:pairs.map(p=>p.last).sort().at(-1)};
    return {analysisMetric,segment:stage.number,places:scope.selected,source:external?'external':'workspace',method,
      basis:'overview',period:frozen,flowReview:1,lines:overviewQuoteLines(run,analysisMetric,focusedPair,true),checks,...(focusedPair?{observation:focusedPair}:{}),
      ...(metricOrder?{metricOrder}:{}),
      ...(external?{overviewVersion:run.configVersion||''}:{groupKeys:referenceGroupKeys(scoped)})};
  }
}

function referenceSummary(row,stage,container,period=null,byGroup=false,focusedPair=''){
  const scope=reportPlacementScope(companyId,row.id,stage);
  const external=container.querySelector('.placement-report-stack:not([hidden])');
  if(external?.dataset?.sourceUnavailable)throw Error('原外部来源不可用，暂时无法引用。');
  const method=experimentAnalysisMethod;
  const requestedWeek=!!period;
  if(!period&&typeof reportDates!=='undefined')period=reportDates.get(scope,method)||null;
  const template=typeof analysisTemplates!=='undefined'&&analysisTemplates.resolve(scope,overviewStage(row,stage),method);
  const templatePeriod=!period&&method==='ordinary'&&template?.period;
  if(templatePeriod){
    if(templatePeriod.start>templatePeriod.through)throw Error('所选时间范围内尚无完整日');
    period={...templatePeriod,range:'template'};
  }
  // Persist the metric for a like-for-like recheck even after the demand or company default changes.
  const analysisMetric=template?.analysisMetric||demandProfile(stage).primary_metric;
  const metricOrder=template?.order||globalThis.FlowPreferences?.metricOrder();
  let observation='',windowSpec,groupKeys,didFacts;
  const lines=[],checks=[];
  const combinedDid=method==='did'&&scope.selected.length>1;
  if(!byGroup&&!requestedWeek&&(method==='ordinary'||combinedDid)&&typeof workspaceSegmentOverview==='function'){
    const view=overviewStage(row,stage);
    const scoped=workspacePlacementStage(view,scope);
    const host=external?.querySelector('segment-overview');
    const focus=(external||container.querySelector('[data-workspace-report]'))?.dataset?.focusPair;
    if(focus==='unmatched')throw Error('请先确认要引用的版位和分组');
    if(focus&&!focusedPair)focusedPair=validatedReportPair(focus);
    // Paging changes the detailed table, never the aggregate being quoted.
    const projected=target=>combinedDid?reportDates.project(target,period,'did'):overviewQuoteStage(target,period);
    const run=!external?workspaceSegmentOverview(projected(scoped)):
      demoMode?overviewFromSnapshot(projected(view),demoExternalSnapshot(row,stage,true,combinedDid),scope.selected.length?scope.selected:null):host?.result;
    if(external&&host&&!run)throw Error('概览尚未加载完成，请稍后再引用。');
    if(external&&run?.configVersion&&Array.from(external.querySelectorAll('external-experiment')).some(el=>
      el.data?.configVersion&&el.data.configVersion!==run.configVersion))throw Error('实验分组正在更新，请在概览更新后引用。');
    const sample=overviewReferenceSample(stage,scope,scoped,run,{method,external,analysisMetric,metricOrder,period,focusedPair});
    if(sample)return sample;
  }
  if(external){
    for(const el of external.querySelectorAll('external-experiment')){
      if(period&&el.pages?.length)throw Error('请返回最近日期后再按本周统计');
      lines.push(...el.citationLines(method,period,analysisMetric));checks.push({place:el.placement||'',before:el.pages?.at(-1)||'',reference:el.querySelector('[data-external-control="reference"]')?.value||el.reference||'',pair:el.querySelector('[data-external-control="did-pair"]')?.value||el.didPair||'',did:el.did||null,version:el.data?.configVersion||'',value:referenceFreshness(el.data,period,method)});
    }
  }else{
    let scoped=workspacePlacementStage(overviewStage(row,stage),scope);
    if(period?.range==='filter')scoped=reportDates.project(scoped,period,method);
    groupKeys=referenceGroupKeys(scoped);
    if(method==='did'){
      const w=didAnalysisWindow({analysisMetric},currentDidWindow(scoped));
      if(!w||!validDidWindow(w))throw Error('请先配置 DID 时间窗口');
      const select=container.querySelector('[data-did-result]:not([hidden])');
      windowSpec={...w};if(!select&&container.querySelector('[data-did-detail]'))throw Error('请先确认要引用的版位和分组');
      const key=select?.dataset.observation;observation=key||w.observationSource||'';
      if(observation&&observation!=='daily'&&!didSources(scoped,w).some(o=>o.key===observation&&
        (!w.placements?.length||w.placements.includes(o.group.placement))))throw Error('请先确认要引用的版位和分组');
      const quote=workspaceDidQuote(scoped,row.id,w,observation);
      didFacts=quote.facts;lines.push(...quote.lines);
    }else{
      lines.push(...workspaceReferenceLines(scoped,period,analysisMetric));
    }
  }
  return {...(analysisMetric?{analysisMetric}:{}),segment:stage.number,places:scope.selected,source:external?'external':'workspace',method,lines,checks,period,observation,...(groupKeys?{groupKeys}:{}),...(windowSpec?{windowSpec,didFacts}:{})};
}
function referenceGroupKeys(stage){
  return standupCurrentGroups(stage).map(g=>JSON.stringify([g.placement||'',g.controlSid,g.sid])).sort();
}
function referenceContext(ref){return JSON.stringify([ref.segment,ref.source,ref.method,[...ref.places].sort()]);}
function stableReferenceJson(value){
  return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
function duplicateReference(refs,next){
  // Ignore record identity and edit history only. Dates, targets, results,
  // source checks and the entire selection must all match the saved version.
  const signature=({id,at,previous,notes,...snapshot})=>stableReferenceJson(snapshot);
  const key=signature(next);
  return refs.find(ref=>ref.date===next.date&&ref.segment===next.segment&&signature(ref)===key);
}
function canRecordExperiment(row){
  const access=workspaceState?.access;
  return row.visibility!=='private'&&!access?.restricted&&(!access?.publicReadOnly||(typeof demoMode!=='undefined'&&demoMode));
}
function referenceReviewBanner(row,stage){
  if(!canRecordExperiment(row))return '';
  const [path,query]=window.location.hash.split('?'),params=new URLSearchParams(query);
  if(path!=='#experiments/'+row.id+'/'+stage.number||!params.has('ref'))return '';
  const ref=demandReferences(row).find(r=>r.segment===stage.number&&r.id===params.get('ref')&&r.at===params.get('at'));
  const link=ref&&(ref.meeting||ref.week)?'<button type="button" class="scene-link" data-row="'+row.id+'" data-intent="follow" data-edit-reference="'+esc(ref.id)+'">'+(ref.action?'更新这条引用的跟进':'给这条引用补跟进')+'</button>':'';
  return '<reference-comparison data-row="'+row.id+'" data-segment="'+stage.number+'" data-ref="'+esc(params.get('ref'))+'" data-at="'+esc(params.get('at')||'')+'"></reference-comparison>'+link;
}
function unavailableReferenceNotice(row){
  if(!window.location?.hash?.includes('ref='))return '';
  const [path,query]=(window.location?.hash||'').split('?'),params=new URLSearchParams(query);
  if(!params.has('ref'))return '';
  const segment=Number(path.split('/')[2]);
  const stage=row&&path==='#experiments/'+row.id+'/'+segment&&allSegments(row).find(s=>s.number===segment);
  const saved=stage&&demandReferences(row).find(r=>r.id===params.get('ref'));
  const ref=saved&&[saved,...(saved.previous||[])].find(r=>r.segment===segment&&r.at===params.get('at')&&
    r.source===params.get('source')&&r.method===params.get('method'));
  if(!ref)return '<section class="pool" role="alert">原需求、分段或引用版本已不可用。请从实验目录重新选择。</section>';
  const places=reportPlacementScope(companyId,row.id,stage).options;
  if(ref.places.every(p=>places.includes(p)))return '';
  return '<section class="pool" role="alert">原版位已变更，无法还原完整对比。以下为引用时的记录。'+
    referencePreview(ref.lines)+'<button type="button" class="outline" data-experiment-link="'+row.id+'">查看当前实验</button></section>';
}
function weeklyReferenceLink(row,ref){
  return '<button type="button" class="scene-link" data-reference-week="'+esc(ref.id)+'" data-row="'+row.id+'" data-at="'+esc(ref.at)+'">查看周报草稿</button>';
}
function focusDraftReference(host,row,ref){
  const node=Array.from(host.querySelectorAll('reference-freshness')).find(el=>
    el.dataset.id===String(row.id)&&el.dataset.ref===ref.id&&el.dataset.at===ref.at);
  if(!node)return false;
  node.previousElementSibling?.focus({preventScroll:true});
  node.closest('.brief-reference,dd,.reader-item')?.scrollIntoView({block:'nearest'});
  return true;
}
async function reviewSavedReference(company,id,ref,weekly){
  if(company!==companyId)return;
  const page=view.nav;
  try{
    if(!demoMode&&!await refreshReportingWorkspace())return;
    if(company!==companyId||view.nav!==page)return;
    const row=rows.find(r=>r.id===id),saved=demandReferences(row).find(r=>r.id===ref.id&&r.at===ref.at);
    if(!saved||!(weekly?saved.week:saved.meeting))throw Error('引用已更新，请重新打开本段记录核对。');
    if(weekly)showWeeklyReference(row,saved);
    else showStandup({row,ref:saved});
  }catch(error){toast(error.message);}
}
function referenceToolbar(row,stage){
  if(!canRecordExperiment(row))return '';
  const saved=demandReferences(row).filter(r=>r.segment===stage.number),attrs=' data-row="'+row.id+'" data-segment="'+stage.number+'"';
  const today=reportToday();
  const quotes=saved.filter(r=>r.date===today&&(r.week||r.meeting)).sort((a,b)=>b.at.localeCompare(a.at));
  const latest=quotes[0],daily=quotes.find(r=>r.meeting),weekly=quotes.find(r=>r.week);
  const jump=latest?'<div class="reference-destinations" role="group" aria-label="今日引用">'+
    '<span>今日已引用'+(quotes.length>1?' '+quotes.length+' 条':'')+'</span>'+
    (daily?'<button type="button" class="scene-link" data-standup-open data-reference-meeting="'+esc(daily.id)+'" data-row="'+row.id+'" data-at="'+esc(daily.at)+'">查看日会草稿</button>':'')+
    (weekly?weeklyReferenceLink(row,weekly):'')+
    (quotes.length===1?'<button type="button" class="scene-link" data-intent="follow" data-edit-reference="'+esc(latest.id)+'"'+attrs+'>'+(latest.action?'更新跟进':'给引用补跟进')+'</button>':'')+'</div>':'';
  return '<div class="reference-tools" role="group" aria-label="实验记录">'+
    (typeof projectEdition!=='undefined'&&projectEdition&&!row.archived&&projectProgress.canCopy(row)?
      '<button type="button" class="primary" data-cite-experiment="'+row.id+'" data-intent="analysis"'+attrs+'>'+icon('pencil')+' 用当前结果写分析</button>':'')+
    '<button type="button" class="outline" data-cite-experiment="'+row.id+'" data-intent="cite"'+attrs+'>'+icon('docs')+'引用到报告</button>'+
    '<button type="button" class="outline" data-cite-experiment="'+row.id+'" data-intent="follow"'+attrs+'>'+icon('flag')+'独立跟进</button>'+
    (saved.length?'<button type="button" class="scene-link" data-reference-history'+attrs+'>本段记录（'+saved.length+'）</button>':'')+'</div>'+jump;
}
function referenceHistory(row,segment){
  if(!canRecordExperiment(row))return;
  const refs=demandReferences(row).filter(r=>r.segment===segment).sort((a,b)=>b.at.localeCompare(a.at));
  const list=refs.map(r=>{
    const destinations=[r.meeting?'日会草稿':'',r.week?'周报草稿':''].filter(Boolean).join('、');
    const meta=[r.date,r.source==='external'?'外部取数':'工作区数据',r.method==='did'?'DID':'普通分析',destinations,r.action?referenceStatusNames[referenceState(r)]:''].filter(Boolean);
    const task=r.action?[assignmentDisplay(r.owner),r.review&&r.review+' 复查'].filter(Boolean).join(' · '):'';
    const attrs=' data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'" data-segment="'+segment+'"';
    return '<li><strong>'+esc(r.action||'实验结果引用')+'</strong><small>'+esc(meta.join(' · '))+'</small>'+
      (r.lines.length?'<span>'+esc(referenceHeadline(r))+'</span>':'')+(task?'<small>'+esc(task)+'</small>':'')+
      '<div><button type="button" class="scene-link" data-intent="cite"'+attrs+'>'+(destinations?'查看引用':'引用到报告')+'</button>'+
      '<button type="button" class="scene-link" data-intent="follow"'+attrs+'>'+(r.action?'更新跟进':'给引用补跟进')+'</button></div></li>';
  }).join('');
  openDialog(dhead(row.title,'第 '+segment+' 段记录')+'<div class="dbody"><ul class="ref-history">'+list+'</ul></div>');
}
function projectReferenceOwners(row){
  const ids=new Set([...storedDemandOwners(row),...(row.engineers||[])]);
  return assignmentPeople().filter(p=>ids.has(p.id));
}
function referenceOwnerSelect(row,selected){
  const people=projectReferenceOwners(row);
  return '<select name="owner"><option value="">选择项目参与人</option>'+people.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===selected?'selected':'')+'>'+esc(p.label)+'</option>').join('')+
    (selected&&!people.some(p=>p.id===selected)?'<option selected value="'+esc(selected)+'">'+esc(assignmentDisplay(selected))+'（历史分配）</option>':'')+'</select>';
}
function externalDidPreview(lines){
  return lines.filter(line=>line.includes(' · DID ')&&line.includes(' · 前后有效天数 '));
}
function referenceHeadline(ref){
  const first=externalDidPreview(ref.lines)[0];
  if(first)return first.split(' · 前后有效天数')[0];
  const did=ref.lines.find(line=>line.includes('DID 估计值 '));
  if(did)return workspaceDidHighlights(did).slice(0,2).join(' · ');
  const line=ref.lines.find(l=>!l.includes('（SID ')&&!l.includes('产出至 '))||ref.lines[0];
  return [ref.method==='did'?'DID':'普通实验',line].filter(Boolean).join(' · ');
}
function workspaceDidHighlights(did){
  const parts=did.split('。').map(s=>s.trim());
  return [parts.find(p=>p.startsWith('数据来源：'))?.slice(5),parts[0],
    parts.find(p=>p.includes('干预后均值')),parts.find(p=>p.includes('有效天数'))].filter(Boolean);
}
function referencePreview(lines){
  if(!lines.length)return '<p>本次没有可附的实验数据。</p>';
  const items=values=>values.map(line=>'<p>'+esc(line)+'</p>').join('');
  const results=externalDidPreview(lines);
  if(results.length){
    const details=lines.filter(line=>!results.includes(line)&&!line.includes('产出至 '));
    return '<div class="reference-outcome">'+items(results)+'</div>'+items(lines.filter(line=>line.includes('产出至 ')))+
      '<details><summary>分组 SID 与分析窗口</summary>'+items(details)+'</details>';
  }
  const did=lines.find(line=>line.includes('DID 估计值 '));
  if(did){
    const summary=workspaceDidHighlights(did);
    return '<div class="reference-outcome">'+items(summary)+'</div><details><summary>分组 SID 与分析窗口</summary>'+
      items([...lines.filter(line=>line!==did),...did.split('。').filter(p=>p.trim()&&!summary.includes(p.trim()))])+'</details>';
  }
  const result=lines.findIndex((line,i)=>i>0&&/日均消耗|原值变化|等流量变化|相对变化|DID|[+−-]\d[\d.]*%/.test(line));
  const selected=new Set([0,result>0?result:1]);
  const rest=lines.filter((_,i)=>!selected.has(i));
  return items(lines.filter((_,i)=>selected.has(i)))+(rest.length?'<details><summary>其余 '+rest.length+' 条明细</summary>'+items(rest)+'</details>':'');
}
async function persistReferences(company,stored,row,updated){
  if(company!==companyId)throw Error('公司空间已切换');
  if(demoMode)localStorage.setItem('flowdesk-demo-references/'+company+'/'+row.id,JSON.stringify(updated));
  else{await writeCollections({demands:stored.map(r=>r.id===row.id?{...r,reportReferences:updated}:r)});updateRowsFromDatabase();}
}
function openReference(row,ref,sample=null,weekly=null,intent=ref?.action?'follow':'cite',fromHistory=false,byGroup=null,guard=null){
  if(!row||(!ref&&!sample)||!canRecordExperiment(row))return;
  const follow=intent==='follow',base=ref?JSON.stringify(ref):null,company=companyId,noteKey=activityUuid();
  const data=ref||sample,hasTargets=!!(ref?.meeting||ref?.week);
  const wasWeekly=!!ref?.period&&!['template','overview','filter'].includes(ref.period.range);
  const proposed=wasWeekly?weekly:sample;
  const changed=ref&&proposed&&referenceSampleKey(ref)!==referenceSampleKey(proposed);
  const context=['第 '+data.segment+' 段',data.source==='external'?'外部取数':'工作区数据',data.method==='did'?'DID 分析':'普通分析',...data.places].join(' · ');
  const title=follow?(ref?.action?'更新跟进':hasTargets?'给引用补跟进':'独立跟进'):(hasTargets?'编辑报告引用':'引用到报告');
  const guidance=!follow?'':hasTargets?'<p class="settings-help">此跟进会更新这条引用，保留已选的草稿和实验结果。</p>':
    '<p class="settings-help">独立跟进单独保存，不会更新已有的日会或周报引用。'+
    (demandReferences(row).some(r=>r.segment===data.segment&&(r.week||r.meeting))?
      '<button type="button" class="scene-link" data-reference-history data-row="'+row.id+'" data-segment="'+data.segment+'">选择已有引用补跟进</button>':'')+'</p>';
  const participants=follow?projectReferenceOwners(row):[];
  const unassigned=follow&&!participants.length&&!ref?.owner;
  const keepFeedback=unassigned&&typeof feedbackForm==='function'&&!workspaceState.access?.publicReadOnly;
  const owner=ref?.owner||(participants.length===1?participants[0].id:'');
  const tasks=follow?'<label class="field">跟进事项<textarea name="action" maxlength="500" '+(hasTargets&&ref?.action?'':'required')+' placeholder="下一步要核对什么？">'+esc(ref?.action||'')+'</textarea></label>'+
    '<div class="formgrid"><label class="field">负责人'+referenceOwnerSelect(row,owner)+'</label><label class="field">复查日期<input name="review" type="date" value="'+esc(ref?.review||revDay(reportToday(),1))+'"></label></div>'+
    (unassigned?'<p class="settings-help" role="status">当前需求没有可选跟进人。请先在需求中分配已登记的负责人或研发。没有权限时请联系管理员。'+
      (keepFeedback?'可先将事项和复查日期转入会议反馈，稍后分配跟进人。':'')+'</p>':'')+
    (ref?.action?'<div class="formgrid"><label class="field">状态<select name="taskState">'+Object.entries(referenceStatusNames).map(([k,v])=>'<option value="'+k+'" '+(referenceState(ref)===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label></div><label class="field">追加进展<textarea name="note" maxlength="500"></textarea></label>'+
      (ref.notes?.length||ref.result?'<details><summary>历史进展</summary>'+(ref.notes?.length?ref.notes.map(n=>'<p>'+esc(activityDayFormat.format(new Date(n.at))+' · '+n.text)+'</p>').join(''):'<p>'+esc(ref.result)+'</p>')+'</details>':''):''):'';
  const targets=follow?'':'<fieldset class="ref-targets"><legend>加入哪份草稿？</legend><label><input name="meeting" type="checkbox" '+(!hasTargets||ref.meeting?'checked':'')+'> 日会草稿</label><label><input name="week" type="checkbox" '+(ref?.week?'checked':'')+'> 周报草稿</label></fieldset>'+
    ((weekly||byGroup)?'<label class="field">引用口径<select name="period"><option value="stage">'+(sample?.basis==='overview'?'沿用概览 · 原值变化':'当前分组结果')+(sample?.period?' · '+esc(sample.period.start+' 至 '+sample.period.through):'')+'</option>'+(byGroup?'<option value="group">各组单独统计 · 规模按等流量折算</option>':'')+
      (weekly?'<option value="week" '+(wasWeekly?'selected':'')+'>本周完整日 · '+(sample.source==='workspace'?'各组等流量 · ':'分版位 · ')+esc(weekly.period.start+' 至 '+weekly.period.through)+'</option>':'')+'</select></label>':'')+
    (changed?'<label class="ref-refresh"><input type="checkbox" name="refresh"> 用当前数据更新这条引用</label>':'');
  const cancel=fromHistory?'<button type="button" class="outline" data-reference-history data-row="'+row.id+'" data-segment="'+data.segment+'">返回记录</button>':'<button type="button" class="outline" data-close>取消</button>';
  const preview='<section class="ref-preview"><h3>'+(follow?'关联的实验结果':'将引用的内容')+'</h3><div data-ref-lines>'+referencePreview(data.lines)+'</div></section>';
  openDialog(dhead(row.title,title)+'<form id="report-reference-form"><div class="dbody ref-editor"><p class="ref-context">'+esc(context)+'</p>'+guidance+tasks+targets+
    (follow?'<details class="ref-attachment"><summary>关联的实验结果</summary><div data-ref-lines>'+referencePreview(data.lines)+'</div></details>':preview)+
    '<p role="alert" class="exp-error"></p></div><div class="actions">'+cancel+
    (keepFeedback?'<button type="button" class="outline" data-ref-feedback>转为会议反馈</button>':'')+
    '<button type="submit" class="primary"'+(unassigned?' disabled':'')+'>'+
    (follow?(ref?.action?'保存跟进':'创建跟进'):(hasTargets?'保存引用':'加入草稿'))+'</button></div></form>');
  const form=document.getElementById('report-reference-form'),f=form.elements;
  if(keepFeedback)form.querySelector('[data-ref-feedback]').onclick=()=>{
    if(company!==companyId||!canRecordExperiment(row)||workspaceState.access?.publicReadOnly)return;
    feedbackForm(null,row.id,null,{text:f.action.value,dueDate:f.review.value});
  };
  function selectedSample(){
    if(follow)return ref||sample;
    if(byGroup&&f.period.value==='group')return byGroup;
    if(ref&&!f.refresh?.checked&&(!weekly||wasWeekly===(f.period.value==='week')))return ref;
    return (weekly&&f.period.value==='week'?weekly:sample)||data;
  }
  const previewChange=()=>{
    const selected=selectedSample();
    form.querySelector('[data-ref-lines]').innerHTML=(selected.basis==='overview'&&selected.method==='did'?'<p class="ref-basis">沿用所选版位的 DID 概览 · 仅纳入共同出数日</p>':
      selected.basis==='overview'?'<p class="ref-basis">沿用概览 · 主指标 '+esc(overviewMetrics[selected.analysisMetric]||'消耗')+' · 原值变化</p>':
      selected.method==='ordinary'&&selected.source==='workspace'?'<p class="ref-basis">各组独立统计，规模按等流量折算。天数和涨跌方向可能与概览不同。</p>':'')+(selected.period?'<p>引用周期 '+esc(referencePeriodText(selected.period))+'</p>':'')+referencePreview(selected.lines);
  };
  previewChange();
  if(f.period)f.period.onchange=previewChange;
  if(f.refresh)f.refresh.onchange=previewChange;
  (follow?f.action:f.meeting).focus();
  const finish=(message,saved)=>{
    workReportView.drafts.clear();
    if(Number(dialog.dataset.returnDemand)===row.id&&form.isConnected){
      finishDemandDialog(row.id);
      toast(message);
      return;
    }
    dialog.close();render();
    if(fromHistory)referenceHistory(rows.find(r=>r.id===row.id)||row,data.segment);
    else if(typeof view!=='undefined'&&view.nav==='实验数据')document.querySelector('[data-cite-experiment="'+row.id+'"][data-intent="'+intent+'"]')?.focus({preventScroll:true});
    const review=saved&&!fromHistory?{label:saved.meeting?'查看日会草稿':'查看周报草稿',
      run:()=>reviewSavedReference(company,row.id,saved,!saved.meeting)}:null;
    toast(message,review);
  };
  form.onsubmit=async event=>{
    event.preventDefault();const submit=form.querySelector('.primary');if(submit.disabled)return;submit.disabled=true;
    try{
      if(company!==companyId)throw Error('公司空间已切换');
      const stored=databaseRecords('demands'),current=stored.find(r=>r.id===row.id);
      if(!current||!canRecordExperiment(current))throw Error('需求已不可用');
      if(guard&&!guard(current))throw Error('实验数据或分段已更新，请重新核对后引用。');
      const refs=demandReferences(current),old=refs.find(r=>r.id===ref?.id);
      const action=follow?f.action.value.trim():ref?.action||'';
      const owner=action?(follow?f.owner.value:ref.owner):'',review=action?(follow?f.review.value:ref.review):'';
      const meeting=follow?!!ref?.meeting:f.meeting.checked,week=follow?!!ref?.week:f.week.checked;
      if(!follow&&!meeting&&!week)throw Error('请选择日会草稿或周报草稿');
      if(follow&&!action&&!(ref?.action&&hasTargets))throw Error('请填写跟进事项');
      if(action&&(!owner||!review))throw Error('请选择负责人和复查日期');
      if(owner&&owner!==ref?.owner&&!projectReferenceOwners(current).some(p=>p.id===owner))throw Error('请选择本需求已登记的负责人或研发');
      const note=f.note?.value.trim();
      if(follow&&ref?.action&&note&&action===ref.action&&owner===ref.owner&&review===ref.review){
        const edit={id:row.id,ref:ref.id,key:noteKey,owner,action,note,state:f.taskState.value,expectedState:referenceState(ref)};
        if(demoMode){
          const key='flowdesk-demo-references/'+company+'/'+row.id;
          const append=()=>localStorage.setItem(key,JSON.stringify(FlowFollowup.append({...current,reportReferences:demandReferences(current)},edit).reportReferences));
          if(globalThis.navigator?.locks)await navigator.locks.request(key,append);else append();
        }else{
          await workspaceRequest('POST',{appendFollowup:edit});
          if(company!==companyId)return;
          try{await refreshReportingWorkspace();}
          catch{workReportView.drafts.clear();dialog.close();toast('跟进已保存，刷新页面可查看最新记录。');return;}
        }
        finish('跟进已保存');return;
      }
      if((old?JSON.stringify(old):null)!==base)throw Error('记录已更新，请重新打开核对');
      const now=new Date().toISOString(),next={...selectedSample(),id:old?.id||activityUuid(),date:old?.date||reportToday(),at:now,
        action,owner,review,result:action?(f.note?.value.trim()||old?.result||''):'',state:action?(f.taskState?.value||(old?referenceState(old):'open')):'open',week,meeting};
      if(old){
        const {previous=[],notes,...snapshot}=old;
        next.previous=previous.slice();
        next.previous.push(snapshot);
        next.notes=notes?[...notes]:old.result?[{at:old.at,text:old.result}]:[];
        if(f.note?.value.trim())next.notes.push({at:now,text:f.note.value.trim()});
      }
      const duplicate=!old&&!follow&&duplicateReference(refs,next);
      if(duplicate){
        form.querySelector('[role=alert]').innerHTML='相同的实验结果已加入所选草稿。<button type="button" class="scene-link" data-edit-reference="'+esc(duplicate.id)+'" data-row="'+row.id+'" data-intent="cite">查看或更新已有引用</button>';
        return;
      }
      const updated=old?refs.map(r=>r.id===old.id?next:r):[...refs,next];
      await persistReferences(company,stored,row,updated);
      if(company!==companyId)return;
      finish(follow?'跟进已保存':'已加入'+[meeting?'日会草稿':'',week?'周报草稿':''].filter(Boolean).join('、'),!follow&&next);
    }catch(e){form.querySelector('[role=alert]').textContent=e.message;}finally{submit.disabled=false;}
  };
}
document.addEventListener('click',async e=>{
  const button=e.target.closest('[data-home-cite]');
  if(!button||button.disabled)return;
  const company=companyId,row=rows.find(r=>r.id===Number(button.dataset.homeCite));
  const visible=()=>button.isConnected&&view.nav==='首页'&&company===companyId&&!dialog.open;
  if(!row||!canRecordExperiment(row)||!visible())return;
  const readings=homeReadouts(row,reportToday()).filter(r=>homeReadingKey(r)===button.dataset.homeReading);
  if(readings.length!==1||runNumber(row)!==Number(button.dataset.segment)||homeFeeds.get(row)?.readWarning){
    toast('分组或来源已变化，请查看实验明细。');return;
  }
  const snapshot=stableReferenceJson(activeSegment(row)),metric=demandProfile(row).primary_metric;
  const guard=current=>!current.archived&&stableReferenceJson(activeSegment(current))===snapshot&&demandProfile(current).primary_metric===metric&&
    !homeFeeds.get(row)?.readWarning&&homeReadouts(row,reportToday()).some(r=>homeReadingKey(r)===button.dataset.homeReading);
  button.disabled=true;button.textContent='正在核对…';
  try{
    const sample=await homeReadingReference(row,readings[0],visible);
    if(visible())openReference(row,null,sample,null,'cite',false,null,guard);
  }catch(error){if(visible())toast(error.message);}
  finally{button.disabled=false;button.textContent='引用到报告';}
});
document.addEventListener('click',async e=>{
  const week=e.target.closest('[data-reference-week]');
  if(week){
    week.disabled=true;
    reviewSavedReference(companyId,Number(week.dataset.row),{id:week.dataset.referenceWeek,at:week.dataset.at},true)
      .finally(()=>{week.disabled=false;});
    return;
  }
  if(e.target.closest('[data-open-reference]')&&dialog.open)dialog.close();
  const button=e.target.closest('[data-cite-experiment],[data-edit-reference],[data-reference-history]');if(!button)return;
  const row=rows.find(r=>r.id===Number(button.dataset.citeExperiment||button.dataset.row));if(!row)return;
  if(!canRecordExperiment(row))return;
  if(button.hasAttribute('data-reference-history')){
    if(button.form?.elements.action?.value.trim()&&!confirm('切换到已有引用会清除尚未保存的跟进内容。继续切换？'))return;
    referenceHistory(row,Number(button.dataset.segment));return;
  }
  const ref=demandReferences(row).find(r=>r.id===button.dataset.editReference);
  if(button.dataset.editReference&&!ref){toast('记录已更新，请重新打开本段记录');return;}
  const intent=button.dataset.intent||(ref?.action?'follow':'cite');
  const fromHistory=!!button.closest('.ref-history');
  const detail=button.closest('.exp-detail')||(fromHistory?document.querySelector('#exp-content .exp-detail'):null);
  try{
    let sample=null,weekly=null,byGroup=null;
    if(detail){
      const stage=allSegments(row).find(s=>s.number===Number(button.dataset.segment||ref?.segment));
      if(stage){
        // On narrow screens the action is above the lazy overview. Explicit
        // citation reads the same authorized result as export, never a refresh.
        const host=detail.querySelector('.placement-report-stack:not([hidden]) segment-overview');
        if(!ref&&(intent==='cite'||intent==='analysis')&&host?.readResult&&!host.result?.overview&&
          (experimentAnalysisMethod==='ordinary'||reportPlacementScope(companyId,row.id,stage).selected.length>1)){
          const company=companyId;
          button.disabled=true;button.setAttribute('aria-busy','true');
          try{await host.readResult();}finally{button.disabled=false;button.removeAttribute('aria-busy');}
          if(company!==companyId||dialog.open||!button.isConnected||!host.isConnected||
            host.closest('[hidden]')||!canRecordExperiment(row))return;
        }
        sample=referenceSummary(row,stage,detail,null,false,ref?.basis==='overview'?ref.observation:'');
        if(intent==='analysis'){
          if(!projectProgress.canCopy(row)||rows.find(r=>r.id===row.id)!==row||!button.isConnected)return;
          const snapshot=ProjectWriter.capture(row,stage,detail,sample);
          if(!snapshot)throw Error('当前比较还没有可用结果，请核对分组或数据来源。');
          ProjectWriter.analyze(row,snapshot);
          return;
        }
        if(ref&&referenceContext(ref)!==referenceContext(sample))sample=null;
        if(!ref&&intent==='cite'&&sample?.basis==='overview'&&sample.method==='ordinary'&&sample.source==='workspace'&&standupCurrentGroups(stage).length)
          byGroup=referenceSummary(row,stage,detail,null,true);
        const period=workPeriod('week',ref?.date||reportToday(),revDay(reportToday(),-1));
        if(intent==='cite'&&sample&&sample.period?.range!=='filter'&&sample.method==='ordinary'&&period.days>0&&!Array.from(detail.querySelectorAll('external-experiment')).some(el=>el.pages?.length)){
          try{weekly=referenceSummary(row,stage,detail,{start:period.start,through:period.through});}catch{weekly=null;}
        }
      }
    }
    if(intent==='analysis')return;
    openReference(row,ref,sample,weekly,intent,fromHistory,byGroup);
  }catch(err){
    if(ref){openReference(row,ref,null,null,intent,fromHistory);return;}
    if(intent==='follow'&&detail){
      const stage=allSegments(row).find(s=>s.number===Number(button.dataset.segment));
      if(stage){
        const source=detail.querySelector('.placement-report-stack:not([hidden])')?'external':'workspace';
        openReference(row,null,{segment:stage.number,places:reportPlacementScope(companyId,row.id,stage).selected,source,method:experimentAnalysisMethod,lines:[],checks:[]},null,intent);
        return;
      }
    }
    toast(err.message);
  }
});
function referenceTasks(owner){
  return rows.filter(row=>!row.archived).flatMap(row=>demandReferences(row).filter(r=>r.action&&(!owner||owner===r.owner)).map(r=>({row,r})));
}
function referenceBucket(ref,today){return referenceState(ref)==='done'?'handled':ref.review<=today?'today':'waiting';}
function referenceInboxItem({row,r},today){
  return {key:'ref/'+row.id+'/'+r.id,kind:'reference',sourceLabel:'实验复查',refId:r.id,demandId:row.id,segment:r.segment,title:r.action,owner:r.owner,
    status:referenceState(r)==='done'?'done':'open',bucket:referenceBucket(r,today),when:'复查 '+r.review,reason:[referenceStatusNames[referenceState(r)],r.result].filter(Boolean).join(' · ')};
}
function workInboxItems(now=Date.now()){
  const normal=assistantCurrent(now);
  if(!canUseWorkAssistant())return normal;
  const today=new Date(Number(now)+8*3600000).toISOString().slice(0,10);
  return [...referenceTasks(assistantOwner()).sort((a,b)=>a.r.review.localeCompare(b.r.review)).map(t=>referenceInboxItem(t,today)),...normal];
}
function assistantReferenceList(tab,tasks){
  if(!tasks.length)return '';
  tasks.sort((a,b)=>a.r.review.localeCompare(b.r.review));
  return '<section class="pool"><h3>实验复查（'+tasks.length+'）</h3>'+tasks.map(({row,r})=>'<p><a href="'+esc(referenceLink(row,r))+'">'+esc(row.title+' · 第 '+r.segment+' 段')+'</a>　'+esc(referenceStatusNames[referenceState(r)]+' · '+r.action+' · '+assignmentDisplay(r.owner)+' · '+r.review+(r.result?' · '+r.result:''))+' <button class="outline" data-edit-reference="'+esc(r.id)+'" data-row="'+row.id+'">记结果</button></p>').join('')+'</section>';
}

function referenceFreshness(data,period=null,method='ordinary'){
  const days=(data?.days||[]).filter(d=>!period||d.date>=period.start&&d.date<=period.through&&!period.excluded?.includes(d.date))
    .map(({date,status,groups,control,treatment})=>({date,status,groups,control,treatment}))
    .sort((a,b)=>a.date.localeCompare(b.date));
  const latest=days.findLast(d=>d.status==='ready')?.date||'';
  const arms=(data?.arms||[]).map(({id,role,sids})=>({id,role,sids:[...(sids||[])].sort()})).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const content=[data?.enabled,data?.configVersion,data?.aggregation,arms,method==='did'?data?.didWindow:null,days,
    period?null:[...(data?.periodGroups||[])].sort((a,b)=>String(a.id).localeCompare(String(b.id))||a.split-b.split)];
  const stable=stableReferenceJson(content);
  let hash=2166136261;
  for(let i=0;i<stable.length;i++)hash=Math.imul(hash^stable.charCodeAt(i),16777619);
  return ['v2',latest,(hash>>>0).toString(16)].join('/');
}
async function referenceSourceData(company,row,stage,ref,place,before='',visible=()=>true){
  if(demoMode){
    const demo=demoExternalSnapshot(row,stage,true,ref.method==='did');
    return demo?.byPlacement?.[place]||demo;
  }
  if(!before&&ref.period)before=revDay(ref.period.through,1);
  const params={id:row.id,segment:ref.segment,placement:place,...(before?{before}:{}),...(ref.method==='did'?{view:'did'}:{})};
  const data=await externalRequest(company,params);
  if(ref.method==='did'||ref.period){
    let before=data.older;
    while(before&&(!ref.period||before>ref.period.start)){
      if(!visible())throw Error('已离开当前视图');
      const page=await externalRequest(company,{...params,before});
      if(page.configVersion!==data.configVersion||page.lastSuccess!==data.lastSuccess||page.older&&page.older>=before)throw Error('数据正在更新');
      data.days=[...page.days,...data.days];before=page.older;
    }
  }
  return data;
}
// The report, saved citations and project chat all verify the same frozen scope.
async function recheckReferenceLines(company,row,stage,ref,visible=()=>true){
  const scope=reportPlacementScope(company,row.id,stage);
  if(ref.places.some(p=>!scope.options.includes(p)))throw Error('原版位已变更，无法按原口径比较。');
  let lines;
  if(ref.basis==='overview'&&ref.source==='external'){
    lines=await externalOverviewRecheck(company,row,stage,ref);
  }else if(ref.source==='workspace'){
    let scoped=workspacePlacementStage(overviewStage(row,stage),{...scope,selected:ref.places});
    if(ref.method==='did'&&ref.basis!=='overview'&&ref.period?.range==='filter')scoped=reportDates.project(scoped,ref.period,'did');
    if(ref.groupKeys&&JSON.stringify(ref.groupKeys)!==JSON.stringify(referenceGroupKeys(scoped)))throw Error('此分段的 SID 分组已变更。');
    if(ref.method==='ordinary'||ref.basis==='overview')lines=workspaceRecheck(row,scoped,ref);
    else{
      if(!ref.windowSpec)throw Error('旧引用未记录完整 DID 窗口，可查看左侧留存结果。');
      const w={...ref.windowSpec,observationSource:ref.observation};
      if(w.observationSource&&w.observationSource!=='daily'&&!didSources(scoped,w).some(o=>o.key===w.observationSource))throw Error('原比较组已变更。');
      lines=workspaceDidQuote(scoped,row.id,w,ref.observation).lines;
    }
  }else{
    const pairs=await Promise.all((ref.checks||[]).map(async check=>{
      const data=await referenceSourceData(company,row,stage,ref,check.place,check.before,visible);
      if(!data?.enabled||check.place&&data.placement!==check.place||check.version&&check.version!==data.configVersion)throw Error('数据源或分段配置已变更，无法按原口径比较。');
      if(ref.method==='did'&&!check.did)throw Error('旧引用未记录完整 DID 窗口，可查看左侧留存结果。');
      return customElements.get('external-experiment').citationLines({data,analysisMetric:ref.analysisMetric,placement:check.place,reference:check.reference,did:check.did,didPair:check.pair},ref.method,ref.period);
    }));
    lines=pairs.flat();
  }
  return lines;
}
function referenceCheckLink(row,ref){
  return '<a class="scene-link" data-open-reference href="'+esc(referenceLink(row,ref))+'">核对引用 · 第 '+ref.segment+' 段</a> '+
    '<reference-freshness data-id="'+row.id+'" data-ref="'+esc(ref.id)+'" data-at="'+esc(ref.at)+'" role="status" style="display:inline-block;min-width:1px;min-height:1em"></reference-freshness>';
}
if(typeof customElements!=='undefined'){
  class ReferenceComparison extends HTMLElement{
    connectedCallback(){
      this.watcher=watchExperimentReads(this,{company:companyId,demandId:this.dataset.row,segment:this.dataset.segment,
        anchor:this.parentElement,read:()=>this.check()});
    }
    disconnectedCallback(){this.watcher?.close();}
    async check(){
      const company=companyId,row=rows.find(r=>r.id===Number(this.dataset.row));
      const saved=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const ref=saved&&[saved,...(saved.previous||[])].find(r=>r.at===this.dataset.at&&r.segment===Number(this.dataset.segment));
      if(!ref){this.textContent='这次引用的版本已不可用。';return;}
      const stage=allSegments(row).find(s=>s.number===ref.segment);
      const list=lines=>lines.map(line=>'<p>'+esc(line)+'</p>').join('');
      const period=ref.period?referencePeriodText(ref.period):ref.method==='did'?'DID 观测窗口':'分段累计';
      this.innerHTML='<section class="pool"><h3>按原引用范围核对 <span>'+esc(referenceScopeLabel(ref))+'</span></h3>'+
        '<p class="exp-note">'+esc(period)+'</p><div class="citation-comparison"><div><h4>引用时 · '+esc(activityDayFormat.format(new Date(ref.at)))+
        '</h4>'+list(ref.lines)+'</div><div><h4>按原范围重算</h4><div role="status">正在核对…</div></div></div></section>';
      const output=this.querySelector('[role=status]');
      try{
        const lines=await recheckReferenceLines(company,row,stage,ref,()=>this.watcher.visible());
        if(output.isConnected&&company===companyId)output.innerHTML=JSON.stringify(lines)===JSON.stringify(ref.lines)?'<p role="status">与引用时一致</p>':list(lines);
      }catch(err){if(output.isConnected&&company===companyId)output.textContent=err.message;}
    }
  }
  customElements.define('reference-comparison',ReferenceComparison);
  class ReferenceFreshness extends HTMLElement{
    connectedCallback(){
      const row=rows.find(r=>r.id===Number(this.dataset.id));
      const ref=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const version=ref&&[ref,...(ref.previous||[])].find(r=>r.at===this.dataset.at);
      this.watcher=watchExperimentReads(this,{company:companyId,demandId:this.dataset.id,segment:version?.segment,read:()=>this.check()});
    }
    disconnectedCallback(){this.watcher?.close();}
    async check(){
      const company=companyId,row=rows.find(r=>r.id===Number(this.dataset.id));
      const saved=demandReferences(row).find(r=>r.id===this.dataset.ref);
      const ref=saved&&[saved,...(saved.previous||[])].find(v=>v.at===this.dataset.at);
      const stage=row&&allSegments(row).find(s=>s.number===ref?.segment);
      if(!stage||!ref)return;
      try{
        let changed=false;
        if(ref.source==='external'&&ref.basis==='overview'){
          const lines=await externalOverviewRecheck(company,row,stage,ref);
          changed=JSON.stringify(lines)!==JSON.stringify(ref.lines);
        }else if(ref.source==='external'&&Array.isArray(ref.checks)){
          const changes=await Promise.all(ref.checks.map(async check=>{
            const data=await referenceSourceData(company,row,stage,ref,check.place,check.before,()=>this.watcher.visible());
            if(!data?.enabled)throw Error('数据源不可用');
            const value=referenceFreshness(data,ref.period,ref.method);
            if(!check.value.startsWith('v2/')){
              const [version,,watermark]=JSON.parse(check.value);
              return version!==(data.configVersion||'')||watermark!==(data.dataThrough||null)?'配置或产出日期已更新':'';
            }
            if(value===check.value)return '';
            const last=value.split('/')[1],old=check.value.split('/')[1];
            return [check.place,last>old?'已有 '+last+' 的完整数据':'引用的分组、指标或产出状态已变化'].filter(Boolean).join(' · ');
          }));
          if(this.isConnected&&company===companyId)this.textContent=changes.filter(Boolean).join('；');
          return;
        }else if(ref.source==='workspace'){
          const scope=reportPlacementScope(company,row.id,stage);
          let scoped=workspacePlacementStage(overviewStage(row,stage),{...scope,selected:ref.places});
          if(ref.method==='did'&&ref.basis!=='overview'&&ref.period?.range==='filter')scoped=reportDates.project(scoped,ref.period,'did');
          changed=ref.places.some(p=>!scope.options.includes(p))||
            (ref.groupKeys&&JSON.stringify(ref.groupKeys)!==JSON.stringify(referenceGroupKeys(scoped)))||
            (ref.method==='did'&&ref.basis!=='overview'?workspaceDidChanged(ref,scoped,row.id):
              JSON.stringify(workspaceRecheck(row,scoped,ref))!==JSON.stringify(ref.lines));
        }
        if(this.isConnected&&company===companyId)this.textContent=changed?'引用的实验观测已有变化，可重新核对':'';
      }catch{if(this.isConnected)this.textContent='暂时无法核对最新数据';}
    }
  }
  customElements.define('reference-freshness',ReferenceFreshness);
}
