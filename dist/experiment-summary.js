'use strict';

// Overview numbers are display-only. Keep external results separate from editable workspace observations.
function externalDayOverview(run,expanded=false){
  if(run.overview){
    const o=run.overview,title='外部 · 全部版位 · 本段累计消耗';
    const lines=o.pairs.map(p=>overviewArm(run,p.treatment)+' '+groupNumber(p.b.spend,' 元')+' / '+overviewArm(run,p.control)+' '+groupNumber(p.a.spend,' 元')+' · '+p.first+' 至 '+p.last+'（'+p.n+' 天）');
    return '<small class="external-summary-values" title="'+esc([title,...lines].join(' · '))+'"><b>'+title+'</b><span>'+esc((expanded?lines:lines.slice(0,1)).join('；')||'等待共同完整日')+'</span></small>';
  }
  const parts=run.placements.map(place=>{
    const day=place.latest;
    if(!day)return {label:place.placement+' · '+(place.failed?'取数失败':place.status==='no_data'?'已产出，无成对数据':'待产出'),date:''};
    const series=day.groups?run.arms.map(a=>({role:a.role,name:a.name,values:day.groups[a.id]})):
      [{role:'control',name:'对照组',values:day.control},{role:'treatment',name:'实验组',values:day.treatment}];
    const baseline=series.find(a=>a.role==='control')?.values?.spend;
    const names=series.filter(a=>a.values).map(a=>{
      const cost=a.values.spend,delta=a.role==='treatment'?relativeLift(baseline,cost):null;
      const merged=!day.groups&&run.arms.filter(arm=>arm.role===a.role).length>1?'（合并）':'';
      return a.name+merged+' '+groupNumber(cost,' 元')+(delta!=null?'（'+groupNumber(delta,'%',true)+'）':'');
    });
    const suffix=place.failed?' · 刷新失败':place.status==='pending'?' · 后续待产出':place.status==='no_data'?' · 后续无成对数据':'';
    return {label:place.placement+' · '+day.date+' · '+names.join(' / ')+suffix,date:day.date};
  }).sort((a,b)=>b.date.localeCompare(a.date));
  if(!parts.length)return '';
  const basis=run.aggregation==='source_group_mean'?'组均值':run.aggregation==='source_group_sum'?'组总量':'';
  const heading=parts.some(p=>p.date)?'外部取数 · 最近完整日消耗'+(basis?' · '+basis:''):'外部取数';
  const visible=expanded?parts:parts.slice(0,1);
  return '<small class="external-summary-values" title="'+esc([heading,...parts.map(p=>p.label)].join('\n'))+'"><b>'+esc(heading)+'</b>'+
    visible.map(p=>'<span>'+esc(p.label)+'</span>').join('')+(parts.length>visible.length?'<span>另有 '+(parts.length-visible.length)+' 个版位</span>':'')+'</small>';
}
const poolMetricNames={cost:'消耗',click:'点击',deep:'深转化',imp:'曝光',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
const poolCountLabels={click:'点击数',deep:'转化数'};
function experimentMetricSpec(row){
  const key=Object.hasOwn(poolMetricNames,row?.analysisMetric)?row.analysisMetric:(typeof companyProfile!=='undefined'&&companyProfile?.primary_metric)||'cost';
  return {key,label:poolMetricNames[key]||'消耗',lower:key==='cpa'};
}
function summaryPercent(lift){
  const precision=lift!==0&&Math.abs(lift)<0.01?{maximumSignificantDigits:2}:{maximumFractionDigits:2};
  return lift.toLocaleString('zh-CN',{...precision,signDisplay:'exceptZero'})+'%';
}
function measuredDirection(control,treatment){
  if(!Number.isFinite(control)||!Number.isFinite(treatment))return null;
  const delta=treatment-control;
  const lift=relativeLift(control,treatment);
  if(control!==0&&!Number.isFinite(lift))return null;
  return {sign:Math.sign(delta),lift:control===0?null:lift};
}
function selectDirection(comparisons,metric){
  // An adapter can return merged data for one placement and per-arm data for another.
  const split=comparisons.filter(c=>!c.merged);
  const candidates=split.length?split:comparisons;
  const rank=c=>c.sign===0?0:(metric.lower?-c.sign:c.sign)>0?2:1;
  const size=c=>c.lift==null?-1:Math.abs(c.lift);
  let best;
  for(const item of candidates){
    if(!best||rank(item)>rank(best)||(rank(item)===rank(best)&&size(item)>size(best)))best=item;
  }
  const state=best?['flat','negative','positive'][rank(best)]:'pending';
  const positive=candidates.filter(c=>rank(c)===2).length,negative=candidates.filter(c=>rank(c)===1).length;
  const splitLabel=positive&&negative?positive+' 组正向 · '+negative+' 组负向':'';
  return {best,state,count:candidates.length,splitLabel};
}
function directionBadge(comparisons,source,metric,run){
  const {best,state,count,splitLabel}=selectDirection(comparisons,metric);
  const name={positive:'正向',negative:'负向',flat:'持平',pending:'待判断'}[state];
  let text=name;
  if(best){
    if(best.lift==null)text+=run?.did?' · 无相对值':' · 对照为 0';
    else{
      text+=' '+summaryPercent(best.lift);
    }
    if(best.merged)text+=' · 合并结果';
  }
  const info=[source,metric.label+(metric.lower?'下降':'上升')+'为正向',best?.label,
    best?(run?.did?(best.lift==null?'推算值非正，无法计算相对涨跌幅':'DID 净变化除以按对照趋势推算的实验组指标'):
      best.lift==null?'对照值为 0，无法计算相对涨跌幅':'相对对照组的涨跌幅'):'暂无可比数据',
    count>1?'有正向结果时显示改善幅度最大的一组，否则显示表现最差的一组':''].filter(Boolean).join(' · ');
  const route=run?' data-summary-source="'+(run.aggregation==='workspace'?'workspace':'external')+'" data-summary-method="'+(run.did?'did':'ordinary')+'" data-summary-pair="'+esc(best?.pairKey||'')+'"':'';
  return '<span class="experiment-direction direction-'+state+'"'+route+' title="'+esc(info)+'" aria-label="'+esc(metric.label+'方向：'+text+'。'+info)+'">'+esc(text)+'</span>'+(splitLabel?'<small class="direction-mix">'+splitLabel+'</small>':'');
}
function externalDirectionValue(v,key){
  if(!v)return null;
  if(key==='ctr')return v.impressions>0?v.clicks/v.impressions:null;
  if(key==='cvr')return v.clicks>0?v.deep/v.clicks:null;
  if(key==='cpa')return v.deep>0?v.spend/v.deep:null;
  return v[{cost:'spend',imp:'impressions',click:'clicks',deep:'deep'}[key]];
}
function externalOrdinaryCandidates(run){
  if(run.overview){
    const key=experimentMetricSpec(run).key;
    return run.overview.pairs.flatMap(p=>{
      const measured=measuredDirection(overviewValue(p.a,key),overviewValue(p.b,key));
      if(!measured)return [];
      const group=overviewArm(run,p.treatment)+' 对比 '+overviewArm(run,p.control)+(run.aggregation==='workspace'&&p.split?'（'+p.control+' / '+p.treatment+'）':'');
      return [{...measured,pairKey:JSON.stringify([!!p.split,p.control,p.treatment]),group,placement:'全部版位',start:p.first,date:p.last,label:group+' · 全部版位 · '+p.first+' 至 '+p.last,
        merged:!p.split&&run.arms.length>2,baseline:p.a,values:p.b,changes:Object.fromEntries(Object.keys(poolMetricNames).map(k=>[k,relativeLift(overviewValue(p.a,k),overviewValue(p.b,k))]))}];
    });
  }
  const metric=experimentMetricSpec(run),arms=run.arms.filter(a=>a.role==='treatment');
  const control=run.arms.find(a=>a.role==='control'),comparisons=[];
  for(const place of run.placements){
    const day=place.latest;if(!day)continue;
    const baseline=externalDirectionValue(day.groups?day.groups[control?.id]:day.control,metric.key);
    if(!Number.isFinite(baseline))continue;
    const pairs=day.groups?arms.map(a=>({name:a.name,values:day.groups[a.id]})):
      [{name:arms.length===1?arms[0].name:'实验组合并',values:day.treatment,merged:arms.length>1}];
    for(const pair of pairs){
      const result=measuredDirection(baseline,externalDirectionValue(pair.values,metric.key));
      if(!result)continue;
      const reference=day.groups?control?.name:run.arms.filter(a=>a.role==='control').length===1?control?.name:'对照组合并';
      const label=[pair.name,'对比'+(reference||'对照组'),place.placement,day.date].filter(Boolean).join(' · ');
      comparisons.push({...result,merged:pair.merged,label,group:pair.name+' 对比 '+reference,placement:place.placement,date:day.date,baseline:day.groups?day.groups[control?.id]:day.control,values:pair.values});
    }
  }
  return comparisons;
}
function summaryGroupName(candidates,best){
  if(!best?.group)return '';
  const ties=candidates.filter(c=>c.merged===best.merged&&c.sign===best.sign&&c.lift===best.lift);
  return ties.length>1?ties.length+' 组同幅':best.group.split(' 对比 ')[0];
}
function overviewBasis(run,did=false){
  if(did||!run.overview||!['cost','click','imp','deep'].includes(experimentMetricSpec(run).key))return '';
  return run.aggregation==='source_group_mean'?'组均值累计':'总量对比';
}
function externalDirectionBadge(run){
  const metric=experimentMetricSpec(run),comparisons=run.overview&&run.did?externalDidCandidates(run):externalOrdinaryCandidates(run);
  if(!run.overview)return comparisons.length?directionBadge(comparisons,'外部取数 · 各版位最近完整日',metric):'';
  const basis=(run.aggregation==='workspace'?'工作区':'外部')+' · '+(run.did?'DID':'普通实验');
  const {best}=selectDirection(comparisons,metric);
  const caption=[basis,overviewBasis(run,!!run.did),summaryGroupName(comparisons,best)].filter(Boolean).join(' · ');
  return directionBadge(comparisons,basis+' · 全部版位 · 当前分段',metric,run)+'<span class="dir-source">'+esc(caption)+'</span>';
}
function workspaceOrdinaryCandidates(row,readings){
  const metric=experimentMetricSpec(row);
  const canonical=s=>String(s||'').split(/[,，、]/).map(v=>v.trim()).filter(Boolean).sort().join(',');
  const arms=new Set((row.experimentArms||[]).filter(a=>a.role==='treatment').map(a=>canonical(a.sid)).filter(Boolean));
  if(!arms.size)for(const g of row.metricGroups||[])if(g.sid)arms.add(canonical(g.sid));
  const comparisons=[];
  for(const r of readings){
    if(r.metric!==metric.label)continue;
    let result;
    if(Number.isFinite(r.change))result={sign:Math.sign(r.change),lift:r.change};
    else{
      if(r.comparison==='等流量变化'&&!(r.control===0&&r.basis&&r.basis!=='缺少有效分流量'))continue;
      if([r.control,r.treatment].some(v=>v==null||v===''))continue;
      result=measuredDirection(Number(r.control),Number(r.treatment));
    }
    if(!result)continue;
    const merged=!(r.controlSid&&r.sid)&&arms.size!==1;
    const label=[r.group||r.sid,r.placement,r.start&&r.start!==r.date?r.start+' 至 '+r.date:r.date,r.comparison].filter(Boolean).join(' · ');
    comparisons.push({...result,merged,label,metrics:r.metrics||[]});
  }
  return comparisons;
}
function workspaceDirectionBadge(row,readings){
  return directionBadge(workspaceOrdinaryCandidates(row,readings),'工作区当前段 · 完整日对照结果',experimentMetricSpec(row));
}
function didSummaryValues(comparison){
  const values={};
  for(const {metric,result} of comparison.values){
    if(Number.isFinite(result.effect))values[metric.key]={effect:result.effect,reference:result.pre.treatment+result.post.control-result.pre.control};
  }
  return values;
}
function didCandidate(values,label,merged=false,row){
  const key=experimentMetricSpec(row).key,main=values[key];
  if(!main)return null;
  // Compare observed performance with the treatment level predicted from the control trend.
  const changes=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,v.reference>0?100*v.effect/v.reference:null]));
  return {sign:Math.sign(main.effect),lift:changes[key],label,merged,changes,net:values};
}
function compactExperimentResult(candidates,method,source,reason='',row){
  const metric=experimentMetricSpec(row),{best,state,splitLabel}=selectDirection(candidates,metric);
  const did=method==='did',methodName=did?'DID 实验':'普通实验';
  const direction={positive:'正向',negative:'负向',flat:'持平',pending:'待判断'}[state];
  const format=(key,lift)=>{
    if(Number.isFinite(lift))return summaryPercent(lift);
    if(did&&best?.net?.[key]){
      const unit={cost:'元',cpa:'元',ctr:' 个百分点',cvr:' 个百分点'}[key]||'次';
      return groupNumber(best.net[key].effect,unit,true);
    }
    return '对照为 0';
  };
  const headline=[methodName,direction,best?(poolCountLabels[metric.key]||metric.label)+' '+format(metric.key,best.lift):''].filter(Boolean).join(' · ');
  const title=[source,best?.label,best?.merged?'合并结果':'',best?(did?'相对净变化 = DID 净变化 / 按对照趋势推算的实验组指标。推算值非正时显示净变化原值。':'相对对照组的主指标涨跌幅'):'',reason].filter(Boolean).join(' · ');
  let others='';
  if(best){
    for(const [key,label] of Object.entries(poolMetricNames)){
      if(key===metric.key)continue;
      const change=best.changes?.[key],available=Number.isFinite(change)||did&&best.net?.[key];
      if(!available&&!poolCountLabels[key])continue;
      const value=available?format(key,change):'—';
      others+='<span'+(poolCountLabels[key]?'':' class="secondary-reading"')+(key==='deep'?' title="转化数按深转化统计"':'')+'>'+(poolCountLabels[key]||label)+' '+esc(value)+'</span>';
    }
  }
  const scope=best?.group?[source.startsWith('外部')?'外部':'工作区',row&&overviewBasis(row,did),summaryGroupName(candidates,best)].filter(Boolean).join(' · '):'';
  return '<span class="compact-experiment-result" data-summary-pair="'+esc(best?.pairKey||'')+'" data-summary-method="'+method+'" data-summary-source="'+(source.startsWith('外部')?'external':'workspace')+'" title="'+esc(title)+'">'+
    (scope?'<small class="compact-scope">'+esc(scope)+'</small>':'')+
    '<span class="experiment-direction direction-'+state+'">'+esc(headline)+'</span>'+
    (splitLabel?'<small class="direction-mix">'+splitLabel+'</small>':'')+
    (others?'<small class="compact-changes">'+others+'</small>':!best?'<small>'+esc(reason||(did?'等待干预前后完整数据':'等待完整日数据'))+'</small>':'')+'</span>';
}
// Project cards must attribute each secondary metric to the same comparison.
function projectCoverage(run,stage,method,candidates){
  const did=method==='did',metric=experimentMetricSpec(run);
  const bounds=reportDates.limits(stage,method);
  const eligible=bounds&&reportDates.inspect(bounds,bounds.start,bounds.through,[]);
  const pairs=did?run.overview.didPairs:run.overview.pairs;
  return candidates.map(item=>{
    const pair=pairs.find(p=>JSON.stringify([!!p.split,p.control,p.treatment])===item.pairKey);
    const days=pair?.metricDays?.[metric.key]||pair;
    const count=(n,total)=>n+(total>=n&&n>0?'/'+total:'')+' 天';
    const coverage=did?'干预前 '+count(days.pre,eligible?.pre)+' · 干预后 '+count(days.post,eligible?.post):'有效 '+count(days.n,run.eligible??eligible?.post);
    return coverage;
  });
}
function projectMetricChange(item,key){
  const change=item.changes?.[key],net=item.net?.[key];
  const value=Number.isFinite(change)?change:net?.effect;
  const formatted=Number.isFinite(change)?summaryPercent(change):Number.isFinite(value)?
    groupNumber(value,({cost:' 元',cpa:' 元',ctr:' 个百分点',cvr:' 个百分点'})[key]||' 次',true):'—';
  const cost=/^(cpa|acp)$/i.test(String(key||''));
  const direction=value>0?(cost?'down':'up'):value<0?(cost?'up':'down'):'flat';
  return {formatted,direction,cost,rawValue:value,absolute:!!net&&!Number.isFinite(change)};
}
function projectComparisons(run,stage,method,candidates){
  const did=method==='did',coverage=projectCoverage(run,stage,method,candidates);
  const metric=experimentMetricSpec(run);
  const source=run.aggregation==='workspace'?'工作区数据':'外部取数';
  const metricCell=(item,key)=>{
    const {formatted,direction,cost,rawValue}=projectMetricChange(item,key);
    const hint=cost&&Number.isFinite(rawValue)&&rawValue!==0?(rawValue<0?' ↓':' ↑'):'';
    return '<span>'+esc(poolCountLabels[key]||poolMetricNames[key])+' <b class="exp-delta-'+direction+(cost?' exp-cost-metric':'')+'"'+(cost&&rawValue?' title="'+(rawValue<0?'成本下降（正向）':'成本上升（风险）')+'"':'')+'>'+esc(formatted+hint)+'</b></span>';
  };
  const entries=candidates.map((item,i)=>{
    const keys=[...new Set([metric.key,'cost','click','deep','ctr','cvr','cpa'])];
    return '<span class="v-comparison"><span class="v-compare-label"><strong>'+esc(item.group)+'</strong><small>'+esc(coverage[i])+'</small></span>'+
      '<span class="v-values">'+keys.map(k=>metricCell(item,k)).join('')+'</span></span>';
  });
  return '<span class="v-comparisons" data-summary-source="'+(run.aggregation==='workspace'?'workspace':'external')+'" data-summary-method="'+method+'">'+
    '<small>'+source+' · '+(did?'DID 相对净变化':'普通实验 · 原值涨幅')+' · 当前分段完整日</small>'+entries.join('')+'</span>';
}
function compactWorkspaceResult(row,readings,project=false){
  const w=summaryDidWindow(row);
  if(typeof workspaceSegmentOverview==='function'){
    return compactExternalResult(workspaceSegmentOverview(row),w?'did':'ordinary',project?overviewStage(row,activeSegment(row)):null);
  }
  if(w){
    const pairs=workspaceDidComparisons(row,w);
    const candidates=pairs.map(p=>didCandidate(didSummaryValues(p),p.label,p.key==='daily',row)).filter(Boolean);
    return compactExperimentResult(candidates,'did','工作区 · '+w.start+' 至 '+w.end,'',row);
  }
  const candidates=workspaceOrdinaryCandidates(row,readings);
  for(const c of candidates)c.changes=Object.fromEntries(Object.entries(poolMetricNames).map(([k,label])=>[k,c.metrics.find(m=>m.label===label)?.lift]));
  return compactExperimentResult(candidates,'ordinary','工作区 · 当前段完整日',!candidates.length?readings.find(r=>r.basis==='缺少有效分流量')?.basis:'',row);
}
function externalDidCandidates(run){
  const pairs=run.did?.metric&&!externalDidMetricSupported(run.did.metric,run.did.unit)?[]:(run.overview?.didPairs||run.did?.comparisons||[]);
  return pairs.map(pair=>{
    const name=(key,role)=>pair.split?run.arms.find(a=>a.id===key)?.name:role;
    const group=name(pair.treatment,'实验组')+' 对比 '+name(pair.control,'对照组');
    const label=[pair.placement,group].join(' · ');
    const c=didCandidate(pair.values,label,!pair.split&&run.arms.filter(a=>a.role==='treatment').length>1,run);
    const days=pair.metricDays?.[experimentMetricSpec(run).key]||pair;
    return c&&{...c,pairKey:JSON.stringify([!!pair.split,pair.control,pair.treatment]),placement:pair.placement,group,start:days.first,date:days.last};
  }).filter(Boolean);
}
// Paired days can be complete even when a ratio has no denominator.
function overviewHasPairs(run,did){
  return Boolean((did?run?.overview?.didPairs:run?.overview?.pairs)?.length);
}
function compactExternalResult(run,method,projectStage=null){
  if(run.overview){
    const did=method==='did',candidates=did?externalDidCandidates(run):externalOrdinaryCandidates(run);
    if(projectStage&&candidates.length)return projectComparisons(run,projectStage,method,candidates);
    const reason=did&&run.overview.didEmpty?didOverviewEmptyText(run.overview.didEmpty):
      !candidates.length&&overviewHasPairs(run,did)?experimentMetricSpec(run).label+' 暂无可比数据':'';
    return compactExperimentResult(candidates,method,(run.aggregation==='workspace'?'工作区':'外部取数')+' · 全部版位 · 当前分段',reason,run);
  }
  if(run.did||method==='did'){
    if(!run.did)return '';
    const candidates=externalDidCandidates(run);
    return candidates.length||method==='ordinary'?compactExperimentResult(candidates,'did','外部取数 · '+run.did.start+' 至 '+run.did.end,'',run):'';
  }
  const candidates=externalOrdinaryCandidates(run);
  for(const c of candidates)c.changes=Object.fromEntries(Object.keys(poolMetricNames).map(k=>[k,measuredDirection(externalDirectionValue(c.baseline,k),externalDirectionValue(c.values,k))?.lift]));
  return candidates.length?compactExperimentResult(candidates,'ordinary','外部取数 · 各版位最近完整日','',run):'';
}
function poolExperimentResult(row,readings=[],company,project=false){
  const stage=row.experimentReadout||row,method=summaryDidWindow(stage)?'did':'ordinary';
  const external=externalAvailabilityLabel(row,false,company,method,project);
  return '<span class="pool-experiment-result">'+external+'<span class="compact-fallback">'+compactWorkspaceResult(stage,readings,project)+'</span></span>';
}
// One read and one comparable result per directory item. Never show the
// ordinary workspace total under a DID badge from an external source.
function directoryEvidence(run){
  const did=!!run.did,metric=experimentMetricSpec(run);
  const list=did?externalDidCandidates(run):externalOrdinaryCandidates(run);
  const selected=selectDirection(list,metric).best;
  const pair=(did?run.overview?.didPairs:run.overview?.pairs)?.find(p=>JSON.stringify([!!p.split,p.control,p.treatment])===selected?.pairKey);
  if(!pair)return '<small class="dir-period">'+esc(metric.label+' · '+(overviewHasPairs(run,did)?'暂无可比数据':did?'等待两期数据':'等待完整日数据'))+'</small>';
  const days=did?pair.metricDays?.[metric.key]||pair:pair;
  const span=did?'干预前 '+days.pre+' 天 / 后 '+days.post+' 天':days.n+' 个完整日';
  const detail=did?selected.group+' · DID 相对净变化':(run.aggregation==='workspace'?'工作区':'外部')+' · 本段累计消耗 · '+
    overviewArm(run,pair.treatment)+' '+groupNumber(pair.b.spend,' 元')+' / '+overviewArm(run,pair.control)+' '+groupNumber(pair.a.spend,' 元');
  const latest=days.last?' · 截至 '+days.last.slice(5).replace('-','/'):'';
  return '<small class="dir-period" title="'+esc(detail+' · '+days.first+' 至 '+days.last)+'">'+esc(metric.label+' · '+span+latest)+'</small>';
}
function directoryExternalReady(run){
  return run.overview?.pairs.map(p=>p.last).sort().at(-1)||'';
}
function experimentDirectionLabel(row,readings=[],company,directory=false){
  const stage=row.experimentReadout||row;
  const workspace=typeof workspaceSegmentOverview==='function'?workspaceSegmentOverview(stage):null;
  const fallback=workspace?externalDirectionBadge(workspace)+(directory?directoryEvidence(workspace):''):workspaceDirectionBadge(row,readings);
  const external=externalAvailabilityLabel(row,false,company,directory?'directory':true);
  return '<span class="direction-slot">'+external+'<span class="direction-fallback">'+fallback+'</span></span>';
}
function demoExperimentSummary(row,mode){
  const stage=activeSegment(row.experimentReadout||row);
  const data=demoExternalSnapshot(row,stage,true,!!summaryDidWindow(stage));
  if(!data)return null;
  const places=Object.values(data.byPlacement||{single:data}).map(p=>({placement:p.placement,latest:p.days.findLast(d=>d.status==='ready'),status:p.days.at(-1)?.status||'pending'}));
  const run=overviewFromSnapshot(overviewStage(row,stage),data);
  run.placements=places;
  return run;
}
function externalAvailabilityLabel(row,expanded=false,company=typeof companyId==='undefined'?'':companyId,mode=false,project=false){
  if(!company||row.visibility==='private')return '';
  const segment=row.segment||runNumber(row);
  if(typeof demoMode!=='undefined'&&demoMode){
    const run=demoExperimentSummary(row,mode);
    if(!run)return '';
    if(mode==='ordinary'||mode==='did'){
      const summary=compactExternalResult(run,mode,project?overviewStage(row,activeSegment(row)):null);
      return summary?'<span data-compact-ready>'+summary+'</span>':'';
    }
    if(mode===true||mode==='directory'){
      const badge=externalDirectionBadge(run);
      if(mode==='directory')return badge?'<span data-external-direction data-external-ready="'+esc(directoryExternalReady(run))+'">'+badge+directoryEvidence(run)+'</span>':'';
      return badge?'<span data-external-direction>'+badge+'</span>':'';
    }
    const last=run.overview.pairs.map(p=>p.last).sort().at(-1)||'';
    return '<span class="experiment-rollup" data-external-ready="'+esc(last)+'">'+externalDayOverview(run,expanded)+'</span>';
  }
  if(typeof externalRequest!=='function')return '';
  const w=mode==='did'&&summaryDidWindow(row.experimentReadout||row);
  const expected=w?' data-window="'+esc([w.start,w.intervention,w.end,w.baselineEnd].filter(Boolean).join('/'))+'"':'';
  return '<experiment-availability hidden data-company="'+esc(company)+'" data-demand="'+esc(row.id)+'" data-analysis-metric="'+esc(row.analysisMetric||'')+'" data-segment="'+esc(segment)+'"'+expected+(expanded?' data-expanded':'')+(mode==='directory'?' data-direction-only data-directory-item':mode===true?' data-direction-only':mode?' data-compact="'+mode+'"':'')+'></experiment-availability>';
}

function updateExperimentCoverage(){
  const header=document.querySelector('[data-directory-coverage]');
  if(header?.closest?.('.exp-directory')?.querySelectorAll){
    const entries=[...header.closest('.exp-directory').querySelectorAll('[data-workspace-yesterday]')];
    const yesterday=header.dataset.directoryCoverage;
    const count=entries.filter(e=>e.dataset.workspaceYesterday==='true'||e.querySelector('[data-external-ready]')?.dataset.externalReady===yesterday).length;
    header.textContent=count+' / '+entries.length;
  }

}

if(typeof customElements!=='undefined'){
  const mounted=new Set(),queued=new Set(),busyCompanies=new Set();
  let batchTimer=null,poll=null;
  function queue(node){
    if(!node.watcher?.visible()||node.homeReceive&&view.nav!=='首页')return;
    node.generation=(node.generation||0)+1;
    queued.add(node);
    if(batchTimer===null)batchTimer=setTimeout(flush,40);
  }
  async function load(company,ids,entries){
    let runs=[],failure=false,unavailable=false;
    try{runs=(await externalRequest(company,{view:'summaries',ids:ids.join(','),overview:'1'})).runs||[];}
    catch(error){failure=![401,403,404].includes(error.status);unavailable=true;}
    const data=new Map(runs.map(run=>[String(run.demand),run]));
    for(const id of ids)for(const [node,generation] of entries.get(id)){
      if(!node.isConnected||node.generation!==generation)continue;
      const run=data.get(id);
      const active=run&&String(run.segment)===node.dataset.segment?{...run,analysisMetric:node.dataset.analysisMetric}:null;
      // Retain a successful result only for this mounted, unchanged scope on transient failures.
      // An empty authorized response, a revoked grant or a configuration event clears it.
      if(!failure){
        node.lastSummary=active;
        node.readAt=active?new Date(Date.now()+8*3600000).toISOString().slice(5,16).replace('T',' '):'';
      }
      const current=failure?node.lastSummary:active;
      const warning=!failure?'':current?'刷新失败 · 上次读取 '+node.readAt+' 北京时间':'外部读取失败 · 暂看工作区';
      if(node.homeReceive){node.homeReceive(current,failure,warning);continue;}
      const notice=warning?'<small class="summary-read-warning">'+esc(warning)+'</small>':'';
      if(node.dataset.compact){
        const w=current?.did,match=!node.dataset.window||w&&node.dataset.window===[w.start,w.intervention,w.end,w.baselineEnd].filter(Boolean).join('/');
        const project=node.closest?.('#project-space .v-data')&&rows.find(r=>String(r.id)===id);
        const summary=current&&match?compactExternalResult(current,node.dataset.compact,project?overviewStage(project,activeSegment(project)):null):'';
        node.innerHTML=notice+summary;node.hidden=!summary&&!notice;
        node.toggleAttribute('data-compact-ready',!!summary);
        if(project){
          node.projectSettled=true;
          node.projectUnavailable=unavailable||!!run&&(!active||!match);
          node.dispatchEvent(new CustomEvent('project-summary-read',{bubbles:true}));
        }
        continue;
      }
      if(node.hasAttribute('data-direction-only')){
        const badge=current?externalDirectionBadge(current):'';
        const directory=node.hasAttribute('data-directory-item');
        if(directory&&badge)node.dataset.externalReady=directoryExternalReady(current);
        else delete node.dataset.externalReady;
        node.innerHTML=notice+badge+(directory&&badge?directoryEvidence(current):'');node.hidden=!badge&&!notice;
        node.toggleAttribute('data-external-direction',!!badge);
        continue;
      }
      node.innerHTML=notice+(current?externalDayOverview(current,node.hasAttribute('data-expanded')):'');
      const latest=current?.overview?current.overview.pairs.map(p=>p.last).sort().at(-1):current?.placements.map(p=>p.latest?.date||'').sort().at(-1);
      if(latest)node.dataset.externalReady=latest;else delete node.dataset.externalReady;
      node.hidden=!current&&!failure;
    }
    updateExperimentCoverage();
  }
  function flush(){
    batchTimer=null;
    const companies=new Map();
    for(const node of [...queued]){
      if(busyCompanies.has(node.dataset.company))continue;
      queued.delete(node);
      if(!node.watcher?.visible())continue;
      const {company,demand}=node.dataset;
      if(!companies.has(company))companies.set(company,new Map());
      const entries=companies.get(company);
      if(!entries.has(demand))entries.set(demand,[]);
      entries.get(demand).push([node,node.generation]);
    }

    for(const [company,entries] of companies){
      const ids=[...entries.keys()];
      busyCompanies.add(company);
      void (async()=>{
        try{
          for(let i=0;i<ids.length;i+=50){
            const batch=ids.slice(i,i+50).filter(id=>entries.get(id).some(([node])=>node.watcher?.visible()));
            if(batch.length)await load(company,batch,entries);
          }
        }finally{
          busyCompanies.delete(company);
          if(queued.size&&batchTimer===null)batchTimer=setTimeout(flush,40);
        }
      })();
    }
  }
  function refreshMounted(){if(!document.hidden)for(const node of mounted)queue(node);}
  customElements.define('experiment-availability',class extends HTMLElement{
    connectedCallback(){
      mounted.add(this);
      // The top reminder and the lower result card on the project overview
      // consume this one read. Expanding either can scroll the other off screen.
      const project=this.closest?.('#project-space .v-data')&&this.closest('#project-space');
      this.watcher=watchExperimentReads(this,{company:this.dataset.company,demandId:this.dataset.demand,
        anchor:this.homePanel||project||this.parentElement||this,accept:detail=>{
          if(detail.reason==='config'||detail.configVersion&&detail.configVersion!==this.lastSummary?.configVersion){
            this.generation=(this.generation||0)+1;
            this.lastSummary=null;
            if(this.projectSettled){
              this.projectSettled=false;
              this.dispatchEvent(new CustomEvent('project-summary-read',{bubbles:true}));
            }
            if(this.homeReceive)this.homeReceive(null,false,'');
            else{
              this.innerHTML='';this.hidden=true;
              delete this.dataset.externalReady;
              this.removeAttribute?.('data-compact-ready');this.removeAttribute?.('data-external-direction');
            }
          }
          return true;
        },read:()=>queue(this)});
      if(!poll)poll=setInterval(refreshMounted,60000);
    }
    disconnectedCallback(){
      this.watcher?.close();this.generation++;this.lastSummary=null;mounted.delete(this);queued.delete(this);
      if(!mounted.size){clearInterval(poll);poll=null;clearTimeout(batchTimer);batchTimer=null;}
    }
  });
}
