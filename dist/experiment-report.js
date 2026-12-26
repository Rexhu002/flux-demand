'use strict';

function externalDidContext(id,stage,editable=false){
  const series=didSeries(stage),w=resolveDidWindow(stage,stage.didWindows?.find(v=>validDidWindow(resolveDidWindow(stage,v))&&didSeriesMatches(v,series)));
  const analysis=didAnalysisWindow(stage,series);
  const calendar=w?didCalendar(stage,w):experimentCalendar(stage);
  const selected=w&&didSources(stage,w).find(o=>o.key===w.observationSource);
  return {id,experimentId:series.experimentId,primaryMetric:analysis.metric,unit:analysis.unit,editable,window:w?{start:w.start,...(w.baselineEnd?{baselineEnd:w.baselineEnd}:{}),intervention:w.intervention,end:w.end,placements:w.placements||[]}:null,
    preferred:selected?.group.name,preferredControl:selected&&knownArms(stage).find(a=>a.role==='control'&&a.sid===selected.group.controlSid)?.name,first:calendar.first,last:[calendar.last,stage.expEnd].filter(Boolean).sort()[0],excluded:[...calendar.excluded.keys()]};
}
function externalReportControls(id,segment,company=companyId,preview=null,stage=null,editable=false,method=typeof experimentAnalysisMethod==='undefined'?'ordinary':experimentAnalysisMethod){
  const scope=stage&&reportPlacementScope(company,id,stage),places=scope?.selected||[];
  const subset=scope&&places.length<scope.options.length?places:null;
  const template=scope&&typeof analysisTemplates!=='undefined'&&analysisTemplates.resolve(scope,stage,method);
  if(template?.analysisMetric)stage={...stage,analysisMetric:template.analysisMetric};
  const manual=scope&&typeof reportDates!=='undefined'&&reportDates.get(scope,method);
  if(manual)stage=reportDates.project(stage,manual,method);
  const did=stage&&method==='did'?'data-did="'+esc(JSON.stringify(externalDidContext(id,stage,editable)))+'" ':'';
  const range=manual||template?.period,order=template?.order;
  const attrs=(template?' data-order="'+order.join(',')+'"'+(template.trend?' data-trend="'+analysisTemplates.externalKey(template.trend)+'"':''):'')+(range?' data-since="'+esc(range.start)+'" data-through="'+esc(range.through)+'"':'')+
    (manual?.range==='overview'&&method==='did'?' data-frozen-did':manual?.range==='filter'?' data-excluded="'+esc((manual.excluded||[]).join(','))+'" data-reason="'+esc(manual.reason||'')+'"':'');
  const reports=(places.length?places:['']).map(place=>{
    const snapshot=preview?.byPlacement?.[place]||preview;
    return '<section class="placement-report">'+(places.length>1?'<h3 class="placement-report-title">'+esc(place)+'</h3>':'')+
      '<external-experiment data-experiment-row="'+esc(id)+'" data-company="'+esc(company)+'" data-segment="'+esc(segment)+'" data-placement="'+esc(place)+'" '+did+attrs+
      (snapshot?' data-preview="'+esc(JSON.stringify(snapshot))+'"':'')+'></external-experiment></section>';
  }).join('');
  const overview=preview&&stage?overviewPanel(overviewFromSnapshot(range&&!manual?{...stage,expStart:range.start,expEnd:range.through}:stage,preview,subset),segment,method,subset,order):
    '<segment-overview data-experiment-row="'+esc(id)+'" data-segment="'+esc(segment)+'" data-company="'+esc(company)+'" data-method="'+esc(method)+'" data-analysis-metric="'+esc(stage?.analysisMetric||'')+'"'+attrs+(subset?' data-places="'+esc(JSON.stringify(subset))+'"':'')+'></segment-overview>';
  return '<div class="external-report-source" hidden><span>数据来源</span><div class="seg" role="group" aria-label="报告数据来源"><button type="button" data-report-source="external">外部取数</button><button type="button" data-report-source="workspace">工作区数据</button></div></div>'+
    '<div class="placement-report-stack" hidden>'+overview+reports+'</div>';
}
let lastReportSource;
function reportChoiceFor(company,id,segment,source,placement){
  const scope=JSON.stringify([company,String(id),String(segment)]);
  if(lastReportSource?.scope!==scope||lastReportSource.source!==source)return {};
  const choice=source==='external'&&Array.isArray(lastReportSource.checks)?
    lastReportSource.checks.find(check=>check.place===placement):lastReportSource;
  return {pair:choice?.pair==='unmatched'?'unmatched':validatedReportPair(choice?.pair),observation:choice?.observation,reference:choice?.reference,allPairs:choice?.allPairs};
}
function validatedReportPair(pair){
  if(!pair)return '';
  try{
    const key=JSON.parse(pair);
    return Array.isArray(key)&&key.length===3&&typeof key[0]==='boolean'&&key.slice(1).every(id=>typeof id==='string')?pair:'';
  }catch{return '';}
}
// Pair IDs belong to their source. Cross-source matches require one exact
// placement and both SID sets; a label, index or aggregated pair is ambiguous.
function didIdentity(placement,encoded,arms){
  if(!encoded)return '';
  let pair;
  try{pair=JSON.parse(encoded);}catch{return '';}
  if(!Array.isArray(pair)||pair.length!==3||pair[0]!==true)return '';
  const sets=['control','treatment'].map((role,i)=>{
    const key=pair[i+1];
    const values=arms?arms.find(a=>a.id===key&&a.role===role)?.sids:partitionSidMembers(key);
    return Array.isArray(values)&&values.length?[...new Set(values)].sort():null;
  });
  return sets.every(Boolean)?JSON.stringify([placement,...sets]):'';
}
function rememberReportChoice(report,source,pair){
  // Keep the exact placement detail for a redraw, without adding it to a shared URL or an aggregate quote.
  const observation=source==='workspace'&&report.did?report.stack?.nextElementSibling?.querySelector('[data-did-result]:not([hidden])')?.dataset.observation:'';
  lastReportSource={scope:report.scope,source,pair,observation};
  if(typeof reportDates!=='undefined'&&typeof rows!=='undefined'&&report.closest?.('#exp-content'))
    reportDates.remember(rows.find(r=>String(r.id)===report.dataset.experimentRow),source);
  const state={...history.state,company:report.company,reportPair:pair};
  const [path,query]=(window.location?.hash||'').split('?');
  if(path&&path==='#experiments/'+report.dataset.experimentRow+'/'+report.dataset.segment){
    const params=new URLSearchParams(query);
    // Keep the source and the source-specific pair together on reload. A
    // saved citation link still opens the original snapshot.
    if(!params.has('ref')){
      params.set('source',source);params.set('method',report.did?'did':'ordinary');
      history.replaceState(state,'',path+'?'+params);
      return;
    }
  }
  history.replaceState(state,'');
}
function rememberWorkspacePair(workspace){
  const report=workspace.previousElementSibling?.querySelector('external-experiment');
  if(report?.scope&&workspace.dataset.focusPair)rememberReportChoice(report,'workspace',workspace.dataset.focusPair);
}
function setOrdinaryPair(target,pair){
  target.dataset.focusPair=pair;
  const reports=target.querySelectorAll('external-experiment');
  if(validatedReportPair(pair)){
    const [split,control]=JSON.parse(pair);
    if(split)for(const report of reports){
      if(report.did&&report.data&&reports.length>1&&report.didPair!==pair){
        report.didPair=pair;
        report.draw(report.lastNotice);
      }else if(report.data&&report.reference!==control&&report.querySelector('[data-external-control="reference"]')){
        report.reference=control;
        report.draw(report.lastNotice);
      }
    }
    const trend=target.querySelector('[data-core-trend]');
    if(trend){
      const groups=[...trend.querySelectorAll('[data-trend-pair]')].filter(group=>group.dataset.trendPair===pair);
      const metric=trend.value.split('/')[1]||'cost';
      const option=groups.length===1&&[...groups[0].children].find(item=>item.value.endsWith('/'+metric));
      if(option&&trend.value!==option.value){
        trend.value=option.value;
        trend.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }
  }
  markReportPair(target);
  return pair;
}
// Both overviews share the same placement filter. Only transfer a unique
// comparison of the same two SID sets, never the ordinal position or name.
function transferOrdinaryChoice(stack,source){
  const workspace=stack.nextElementSibling;
  const [origin,target]=source==='workspace'?[stack,workspace]:[workspace,stack];
  const arms=stack.querySelector('external-experiment')?.data?.arms||stack.querySelector('segment-overview')?.result?.arms||[];
  const items=container=>JSON.parse(container.querySelector('.experiment-focus')?.dataset.readings||'{}').items||[];
  const control=origin.dataset.focusControl;
  const candidates=items(origin).filter(item=>!control||item.scope===control);
  const selected=origin.dataset.focusPair;
  if(selected==='unmatched')return target.dataset.focusPair||'';
  if(!selected&&origin.querySelector('[data-report-focus]'))return setOrdinaryPair(target,'');
  const current=selected?candidates.find(item=>item.pair===selected):candidates.find(item=>item.value!=null)||candidates[0];
  if(!current&&!selected)return target.dataset.focusPair||'';
  const identity=(container,item)=>didIdentity('',item?.pair,container===stack?arms:null);
  const key=identity(origin,current);
  const matches=key&&candidates.filter(item=>identity(origin,item)===key).length===1?
    items(target).filter(item=>identity(target,item)===key):[];
  return setOrdinaryPair(target,matches.length===1?matches[0].pair:'unmatched');
}
function transferDidChoice(stack,source){
  const workspace=stack.nextElementSibling,select=workspace.querySelector('[data-did-detail]');
  const panels=[...workspace.querySelectorAll('[data-did-result]')];
  const reports=[...stack.querySelectorAll('external-experiment')];
  if(!select||!panels.length||!reports[0]?.did)return '';
  const identity=panel=>didIdentity(panel.dataset.placement,panel.dataset.pair);
  if(source==='workspace'){
    const report=reports.find(r=>r.placement===stack.dataset.lastPlacement)||reports[0];
    const key=didIdentity(report.placement||report.data?.placement,report.didPair,report.data?.arms||[]);
    const matches=key?panels.filter(p=>identity(p)===key):[];
    const target=matches.length===1?matches[0]:null;
    if(!target){
      let empty=select.querySelector('option:disabled');
      if(!empty){empty=new Option('请重新选择版位和分组','');empty.disabled=true;select.prepend(empty);}
      select.closest('label').hidden=false;
      select.selectedIndex=empty.index;
    }else select.value=target.dataset.didResult;
    for(const p of panels)p.hidden=p!==target;
    syncDidFocus(workspace.querySelector('.did-comparisons'));
    return target?.dataset.pair||'';
  }
  const panel=panels.find(p=>!p.hidden);
  if(!panel)return '';
  const report=reports.find(r=>r.placement===panel.dataset.placement)||(reports.length===1?reports[0]:null);
  if(!report?.data||!report.did?.window)return '';
  const key=identity(panel);
  const pairs=externalDidComparisons(report.data,report.did).pairs;
  const matches=key?pairs.filter(p=>didIdentity(report.placement||report.data.placement,p.key,report.data.arms||[])===key):[];
  report.didPair=matches.length===1?matches[0].key:'unmatched';
  stack.dataset.lastPlacement=report.placement;
  report.draw(report.lastNotice);
  return matches.length===1?matches[0].key:'';
}
function externalSeries(days,arms,totals){
  const split=days.some(day=>day.groups)||totals?.some(t=>t.split),merged=days.some(day=>day.control)||totals?.some(t=>!t.split);
  const series=[];
  if(split){
    const count={control:0,treatment:0};
    for(const arm of arms){
      const n=count[arm.role]++,hue=arm.role==='control'?122:24;
      series.push({key:arm.id,label:arm.name,role:arm.role,split:true,color:'hsl('+(hue+n*13%32)+' '+(arm.role==='control'?20:52)+'% '+(39+n*9%21)+'%)'});
    }
  }
  if(merged||(!split&&arms.length<=2)){
    const suffix=split?'（合并）':'';
    series.push({key:'control',role:'control',label:'对照组'+suffix,color:'#69816a'},{key:'treatment',role:'treatment',label:'实验组'+suffix,color:'#bd6943'});
  }
  return series;
}
function externalValue(day,series,metric){
  const values=series.split?day.groups?.[series.key]:day[series.key];
  if(!values)return undefined;
  if(metric==='ctr')return values.impressions?100*(values.clicks/values.impressions):undefined;
  if(metric==='cvr')return values.clicks?100*(values.deep/values.clicks):undefined;
  if(metric==='cpa')return values.deep?values.spend/values.deep:undefined;
  return values[metric];
}
function externalDidComparisons(data,ctx){
  const w=ctx.window;
  const days=data.days||[],series=externalSeries(days,data.arms||[]),pairs=[];
  for(const control of series.filter(a=>a.role==='control')){
    for(const treatment of series.filter(a=>a.role==='treatment'&&!!a.split===!!control.split)){
      pairs.push({control,treatment,key:JSON.stringify([!!control.split,control.key,treatment.key]),label:treatment.label+' 相对 '+control.label});
    }
  }
  const calendar={first:ctx.first,last:ctx.last,excluded:new Set([...ctx.excluded,w.intervention])};
  const window={...w,metric:ctx.primaryMetric,unit:ctx.unit};
  const comparisons=(pairs.length?pairs:[{label:'实验组相对对照组'}]).map(p=>didComparison(window,p.label,p.key,metric=>{
    const samples=new Map(),key=({cost:'spend',imp:'impressions',click:'clicks'})[metric.key]||metric.key;
    for(const day of days){
      if(day.status==='ready'&&p.control)samples.set(day.date,{date:day.date,control:externalValue(day,p.control,key),treatment:externalValue(day,p.treatment,key)});
    }
    const label=[data.source,data.placement,p.label,({source_group_sum:'组总量',source_group_mean:'组均值'})[data.aggregation]].filter(Boolean).join(' · ');
    return {calendar,samples,label};
  }));
  return {pairs,comparisons,window};
}
function externalDidMetricSupported(metric,units){
  const key={消耗:'spend',曝光:'impressions',点击:'clicks',深转化:'deep',CTR:'ctr',CVR:'cvr',CPA:'cpa'}[experimentMetricLabel(metric)];
  const unit={spend:['元'],impressions:['','次'],clicks:['','次'],deep:['','次','个'],ctr:['%','％'],cvr:['%','％'],cpa:['元','元/次']}[key];
  return unit?.includes(units);
}
if(typeof customElements!=='undefined'){
  document.addEventListener('change',event=>{
    const select=event.target;
    const picker=select.hasAttribute?.('data-report-focus');
    if(!picker&&!select.hasAttribute?.('data-overview-reselect'))return;
    if(!validatedReportPair(select.value)&&!(picker&&select.value===''))return;
    const container=select.closest('.placement-report-stack,[data-workspace-report]');
    const workspace=container.hasAttribute('data-workspace-report');
    const report=(workspace?container.previousElementSibling:container)?.querySelector('external-experiment');
    const pair=setOrdinaryPair(container,select.value);
    if(report)rememberReportChoice(report,workspace?'workspace':'external',pair);
    if(picker)return;
    const focus=container.querySelector('.experiment-focus');
    focus.tabIndex=-1;focus.focus({preventScroll:true});
  });
let lastReportView;
const externalMetrics={spend:'消耗（元）',impressions:'曝光',clicks:'点击',deep:'深转化',ctr:'CTR（%）',cvr:'CVR（%）',cpa:'CPA（元）'};
const externalNumber=(value,metric)=>metric==='ctr'?groupNumber(value,'',false,metric):Number.isFinite(value)?value.toLocaleString('zh-CN',{maximumFractionDigits:4}):'—';
function externalTable(days,metric,series){
  return '<table><thead><tr><th>日期（北京时间）</th>'+series.map(item=>'<th scope="col">'+esc(item.label)+'</th>').join('')+'<th>产出状态</th></tr></thead><tbody>'+
    days.slice().reverse().map(day=>'<tr><td>'+esc(day.date)+'</td>'+series.map(item=>'<td>'+externalNumber(externalValue(day,item,metric),metric)+'</td>').join('')+'<td>'+({ready:'已产出',pending:'待产出',no_data:'已产出但无数据'})[day.status]+'</td></tr>').join('')+'</tbody></table>';
}
function externalComparisons(days,series,reference,totals){
  const pairs=[];
  // A response may switch between arm-level and role-level rows on different dates.
  for(const split of [true,false]){
    const pool=series.filter(item=>!!item.split===split);
    const control=pool.find(item=>item.role==='control'&&item.key===reference)||pool.find(item=>item.role==='control');
    if(!control)continue;
    if(totals){
      const subset=totals.filter(t=>!!t.split===split);
      const summed=arm=>{
        const t=subset.find(t=>t.id===arm.key);
        if(!t||!t.n)return null;
        const ratio=(a,b)=>b?a/b:null;
        return {first:t.first,last:t.last,count:t.n,metrics:{imp:t.impressions/t.n,click:t.clicks/t.n,cost:t.spend/t.n,deep:t.deep/t.n,
          ctr:ratio(100*t.clicks,t.impressions),cvr:ratio(100*t.deep,t.clicks),cpa:ratio(t.spend,t.deep)}};
      };
      const base=summed(control);
      for(const treatment of pool.filter(item=>item.role==='treatment')){
        const target=summed(treatment);
        if(base&&target)pairs.push({control,treatment,first:base.first,last:base.last,count:base.count,a:base.metrics,b:target.metrics});
      }
      continue;
    }
    const ready=days.filter(day=>day.status==='ready'&&!!day.groups===split);
    if(!ready.length)continue;
    for(const treatment of pool.filter(item=>item.role==='treatment')){
      const observations=ready.map(day=>{
        const groups=split?day.groups:day;
        return {values:['impressions','clicks','spend','deep'].flatMap(key=>[groups[control.key][key],groups[treatment.key][key]])};
      });
      pairs.push({control,treatment,first:ready[0].date,last:ready.at(-1).date,count:ready.length,
        a:groupTotals(observations,0,false),b:groupTotals(observations,1,false)});
    }
  }
  return pairs;
}
function externalOrdinaryReport(days,series,reference,scope,basis,trend,totals,order){
  const pairs=externalComparisons(days,series,reference,totals);
  const tables=[],matrices=[];
  for(const {a,b,control,treatment,count,first,last} of pairs){
    const name=treatment.label+' 相对 '+control.label;
    const range=first+' 至 '+last+' · '+count+' 个完整日';
    tables.push({scope:JSON.stringify([!!control.split,control.key]),control:control.label,name:treatment.label,
      baseline:control.key,range,a,b,scale:null,basis:basis+' 外部源未提供分流分母，仅展示原值变化。'});
    matrices.push('<details><summary>'+esc(name)+'</summary>'+reportComparisonMatrix(a,b,['指标',control.label,treatment.label,'原值绝对差','原值相对差'],[],'')+'</details>');
  }
  const empty='<p class="exp-empty">暂无已产出的成对数据。</p>';
  return ordinaryReportLayout({summary:'',
    core:reportCoreSection(scope,strategyComparisonTables(tables,undefined,order)||empty),trend,
    groups:matrices.length?'<section class="group-review"><h3>实验分组报告</h3>'+matrices.join('')+'</section>':''});
}
function externalTrend(days,metric,series){
  if(!days.some(d=>d.status==='ready'))return '';
  let max=0,hasValue=false;
  for(const day of days)for(const item of series){
    const value=externalValue(day,item,metric);
    if(Number.isFinite(value)){max=Math.max(max,value);hasValue=true;}
  }
  if(!hasValue)return '<p class="exp-note">当前日期范围内没有可计算的'+externalMetrics[metric]+'。</p>';
  max=max||1;
  const plot=series.map(item=>{
    let previous=null;
    return days.map((d,i)=>{
      const value=externalValue(d,item,metric);
      if(!Number.isFinite(value)){previous=null;return '';}
      const x=58+i*550/Math.max(1,days.length-1),y=84-74*(value/max);
      const line=previous?'<line x1="'+previous.x+'" y1="'+previous.y+'" x2="'+x+'" y2="'+y+'" stroke="'+item.color+'" stroke-width="2"/>':'';
      previous={x,y};
      return line+'<circle cx="'+x+'" cy="'+y+'" r="2.7" fill="'+item.color+'"><title>'+esc(d.date+' · '+item.label+' '+externalNumber(value,metric))+'</title></circle>';
    }).join('');
  }).join('');
  const legend=series.map(item=>'<span><i style="color:'+item.color+'">●</i> '+esc(item.label)+'</span>').join('');
  const bands=chartInspectionBands(days.map((day,i)=>({x:58+i*550/Math.max(1,days.length-1),
    text:[day.date+' · '+externalMetrics[metric],...series.map(item=>item.label+'　'+externalNumber(externalValue(day,item,metric),metric))].join('\n')
  })),58,608,10,84);
  return '<div class="external-key">'+legend+'</div><svg class="trend-chart" viewBox="0 0 620 110" role="group" aria-label="'+externalMetrics[metric]+'分天趋势">'+
    '<path d="M58 10H608M58 47H608M58 84H608" stroke="#e1e5de" fill="none"/>'+
    '<g font-size="10" fill="currentColor" text-anchor="end"><text x="52" y="14">'+externalNumber(max,metric)+'</text><text x="52" y="86">'+externalNumber(0,metric)+'</text></g>'+plot+bands+
    '<g font-size="10" fill="currentColor"><text x="58" y="105">'+days[0].date+'</text><text x="608" y="105" text-anchor="end">'+days.at(-1).date+'</text></g></svg>';
}

function externalDidReport(data,ctx,choice,quoteOnly=false,order){
  const w=ctx.window,head=quoteOnly?"":didPanelHeader(ctx,!ctx.editable,w,true);
  if(!w)return {html:head+didWindowHint(ctx,!ctx.editable)};
  let note='';
  if(!externalDidMetricSupported(ctx.primaryMetric,ctx.unit))note='外部源未提供与本段指标及单位匹配的观测。';
  else if(w.placements.length&&!w.placements.includes(data.placement))note='窗口版位与外部数据源版位不一致。';
  else if(!data.didWindow||['start','intervention','end','baselineEnd'].some(k=>data.didWindow[k]!==w[k]))note='正在等待与本段分析窗口匹配的外部数据。';
  if(note)return {html:head+'<p role="status">'+esc(note)+'</p>'};
  const {pairs,comparisons,window}=externalDidComparisons(data,ctx);
  const pair=pairs.find(p=>p.key===choice)||pairs.find(p=>p.treatment.label===ctx.preferred&&(!ctx.preferredControl||p.control.label===ctx.preferredControl))||pairs[0];
  const selector=pairs.length>1?'<label>比较分组 <select data-external-control="did-pair">'+pairs.map(p=>'<option value="'+esc(p.key)+'" '+(p===pair?'selected':'')+'>'+esc(p.label)+'</option>').join('')+'</select></label>':'';
  if(choice&&pair?.key!==choice){
    return {html:head+'<p role="alert">所选分组当前不可用，请重新选择比较分组后再引用。</p>'+
      (pairs.length?'<label>比较分组 <select data-external-control="did-pair"><option selected disabled>请选择分组</option>'+pairs.map(p=>'<option value="'+esc(p.key)+'">'+esc(p.label)+'</option>').join('')+'</select></label>':'')};
  }
  const selected=comparisons.find(p=>p.key===pair?.key)||comparisons[0];
  const html=quoteOnly?"":head+didMatrix(comparisons,window,order)+selector+didComparisonDetail(window,selected);
  return {html,pairKey:pair?.key,pairLabel:pair?.label,estimate:selected.focus.result};
}

function externalCitationLines(el,method,period=null,analysisMetric=el.analysisMetric){
    const lines=[];
      const d=el.data;
      if(!d?.enabled||!d.configVersion&&!d.days?.length)throw Error('当前版位的外部结果尚未就绪');
      lines.push([el.placement||d.placement,d.source,d.aggregation==='source_group_mean'?'组均值':d.aggregation==='source_group_sum'?'组总量':'',d.dataThrough&&'产出至 '+d.dataThrough].filter(Boolean).join(' · '));
      if(d.arms?.length)lines.push(d.arms.map(a=>a.name+(a.sids?.length?'（SID '+a.sids.join('、')+'）':'（未记录 SID）')).join(' / '));
      if(method==='did'){
        const w=el.did?.window;
        if(!w)throw Error('请先配置 DID 时间窗口');
        const report=externalDidReport(d,el.did,el.didPair,true);
        if(el.didPair&&report.pairKey!==el.didPair)throw Error('原 DID 比较组已不可用。');
        const result=report.estimate;
        if(!result)throw Error('DID 数据尚未就绪');
        const metric=el.did.primaryMetric,fmt=(v,signed=false)=>didFormat(v,el.did.unit,signed,metric);
        const estimate=result.pre.count&&result.post.count?result.pre.treatment+result.post.control-result.pre.control:null;
        const lift=estimate>0?groupNumber(100*result.effect/estimate,'%',true):'';
        const conclusion=Number.isFinite(result.effect)?'净变化 '+fmt(result.effect,true)+(lift?'（'+lift+'）':'')+' · 实际日均 '+fmt(result.post.treatment)+' · 推算日均 '+fmt(estimate):didMissing(result);
        lines.push([d.placement||el.placement,report.pairLabel,'DID '+metric+conclusion,'前后有效天数 '+result.pre.count+' / '+result.post.count].filter(Boolean).join(' · '));
        lines.push('分析窗口 '+w.start+' 至 '+w.end+' · 干预日 '+w.intervention);
      }else{
        const days=(d.days||[]).filter(day=>!period||day.date>=period.start&&day.date<=period.through&&!period.excluded?.includes(day.date));
        const totals=period?null:d.periodGroups,pairs=externalComparisons(days,externalSeries(days,d.arms||[],totals),el.reference,totals);
        const [label,key]=groupMetrics.find(([,k])=>k===analysisMetric)||groupMetrics[0];
        const field=({cost:'spend',click:'clicks',imp:'impressions'})[key]||key;
        const unit=({cost:' 元',cpa:' 元',ctr:'%',cvr:'%'})[key]||' 次';
        const volume=['cost','click','imp','deep'].includes(key);
        for(const p of pairs){
          const a=p.a[key],b=p.b[key];
          lines.push(p.treatment.label+' 相对 '+p.control.label+' · '+p.first+' 至 '+p.last+'（'+p.count+' 个完整日） · '+
            (volume?'日均':'')+label+' '+groupNumber(a,unit,false,key)+' / '+groupNumber(b,unit,false,key)+
            (volume?' · 原值变化 ':' · 相对变化 ')+groupNumber(relativeLift(a,b),'%',true,key));
        }
        const last=days.at(-1);
        if(last)lines.push(last.date+' · '+({pending:'待产出',no_data:'已产出但无成对数据',ready:'已产出'})[last.status]+(last.status==='ready'?' · '+externalSeries(days,d.arms||[]).filter(s=>!!s.split===!!last.groups).map(s=>s.label+' '+label+' '+groupNumber(externalValue(last,s,field),unit,false,key)).join(' / '):''));
        if(!pairs.length&&!last)lines.push('尚无已产出数据');
      }
    return lines;
  }

class ExternalExperiment extends HTMLElement{
  static citationLines(model,method,period){return externalCitationLines(model,method,period);}
  connectedCallback(){
    this.did=this.dataset.did?JSON.parse(this.dataset.did):null;this.company=this.dataset.company;this.metric='spend';this.pages=[];
    this.scope=JSON.stringify([this.company,this.dataset.experimentRow,this.dataset.segment]);
    this.placement=this.dataset.placement;
    this.viewKey=JSON.stringify([this.scope,this.placement]);
    if(lastReportView?.key===this.viewKey){this.metric=lastReportView.metric;this.reference=lastReportView.reference;this.didPair=lastReportView.didPair;}
    if(this.dataset.trend)this.metric=this.dataset.trend;
    const {pair,reference}=reportChoiceFor(this.company,this.dataset.experimentRow,this.dataset.segment,'external',this.placement);
    if(!this.did&&reference)this.reference=reference;
    if(this.did&&pair)this.didPair=pair;
    if(!this.did&&validatedReportPair(pair)){
      const [,control]=JSON.parse(pair);
      this.reference=control;
    }
    this.stack=this.closest('.placement-report-stack');
    if(pair&&(!this.did||lastReportSource?.pair===pair&&!lastReportSource.checks)){
      this.stack.dataset.focusPair=pair;
      markReportPair(this.stack);
    }
    this.selector=this.stack.previousElementSibling;
    this.selector.onclick=e=>{
      const source=e.target.closest('[data-report-source]')?.dataset.reportSource;
      if(source&&source!==(this.stack.hidden?'workspace':'external')){
        const pair=this.did?transferDidChoice(this.stack,source):transferOrdinaryChoice(this.stack,source);
        rememberReportChoice(this,source,pair);
        this.syncSource();
        if(source==='external')for(const report of this.stack.querySelectorAll('external-experiment'))report.watcher?.invalidate();
      }
    };
    if(this.dataset.preview){
      this.data=JSON.parse(this.dataset.preview);this.syncSource();this.draw();return;
    }
    if(typeof externalRequest!=='function'){this.unavailable=true;this.syncSource();return;}
    this.syncSource();
    this.innerHTML='<p role="status" class="exp-note">正在读取本段报告来源…</p>';
    this.watcher=watchExperimentReads(this,{company:this.company,demandId:this.dataset.experimentRow,segment:this.dataset.segment,
      anchor:this.stack.parentElement,read:cause=>this.refresh(false,cause)});
  }
  disconnectedCallback(){this.watcher?.close();clearTimeout(this.timer);this.sequence=(this.sequence||0)+1;}
  syncSource(){
    const reports=[...this.stack.querySelectorAll('external-experiment')];
    const available=reports.some(report=>report.data?.enabled);
    const loading=reports.some(report=>!report.data&&!report.unavailable);
    const defaultSource=this.data?.state==='unsupported'?'workspace':'external';
    const source=lastReportSource?.scope===this.scope?lastReportSource.source:defaultSource;
    this.selector.hidden=!available;
    const missing=source==='external'&&!available&&!loading&&lastReportSource?.scope===this.scope&&lastReportSource.frozen;
    if(missing){
      this.stack.dataset.sourceUnavailable='true';
      if(!this.stack.querySelector('[data-missing-citation-source]'))
        this.stack.insertAdjacentHTML('afterbegin','<p role="alert" data-missing-citation-source>原外部来源不可用，请核对上方留存的引用。</p>');
    }else if(this.stack.dataset?.sourceUnavailable){
      delete this.stack.dataset.sourceUnavailable;
      this.stack.querySelector('[data-missing-citation-source]')?.remove();
    }
    this.stack.hidden=source!=='external'||(!available&&!loading&&!missing);
    this.stack.nextElementSibling.hidden=!this.stack.hidden;
    for(const button of this.selector.querySelectorAll('button')){
      const selected=button.dataset.reportSource===source;
      button.setAttribute('aria-pressed',String(selected));button.classList.toggle('active',selected);
    }
  }
  get params(){return {id:this.dataset.experimentRow,segment:this.dataset.segment,...(this.placement?{placement:this.placement}:{}),...(this.pages.at(-1)?{before:this.pages.at(-1)}:this.dataset.through?{before:revDay(this.dataset.through,1)}:{})};}
  notify(reason,version){
    emitExperimentRefresh({company:this.company,demandId:this.dataset.experimentRow,segment:this.dataset.segment,
      placement:this.placement,configVersion:version||null,reason},this);
  }
  poll(delay){
    this.timer=setTimeout(()=>this.watcher.invalidate('poll'),delay);
  }
  async refresh(manual=false,cause='navigate'){
    if(!manual&&lastReportSource?.scope===this.scope&&lastReportSource?.source==='workspace'&&this.data?.enabled)return;
    if(manual&&this.activeManual)return;
    if(manual)this.activeManual=true;
    while(this.activeRead){
      // Serialize a poll/invalidation behind a manual read; a page change must use its new cursor.
      await this.activeRead;
      if(!this.watcher?.visible()){if(manual)this.activeManual=false;return;}
    }
    const read=this.readPage(manual,cause);
    this.activeRead=read;
    try{await read;}finally{if(this.activeRead===read)this.activeRead=null;if(manual)this.activeManual=false;}
  }
  async readPage(manual,cause){
    clearTimeout(this.timer);
    const seq=this.sequence=(this.sequence||0)+1;
    try{
      let notice='';
      if(manual){
        try{
          const version=this.data.configVersion;
          await externalRequest(this.company,this.did?{...this.params,view:'did'}:this.params,{configVersion:version});
          this.notify('manual',version);
        }
        catch(e){notice=e.message;}
      }
      if(!this.isConnected||seq!==this.sequence||!this.watcher.visible())return;
      const params=this.did?{...this.params,view:'did'}:this.params;
      const data=await externalRequest(this.company,params);
      if(this.placement&&data.placement&&data.placement!==this.placement){
        if(!this.isConnected||seq!==this.sequence)return;
        this.data={enabled:data.enabled,state:'unsupported'};this.syncSource();this.draw('版位配置已变更，请重新打开本段报告。');return;
      }
      if((this.did&&data.didWindow||this.dataset.since)&&data.older){
        let cursor=data.older;
        const pages=[data.days];
        while(cursor&&(!this.dataset.since||cursor>this.dataset.since)){
          if(!this.isConnected||seq!==this.sequence||!this.watcher.visible())return;
          const page=await externalRequest(this.company,{...params,before:cursor});
          if(!this.isConnected||seq!==this.sequence)return;
          if(!page.enabled||page.configVersion!==data.configVersion||page.placement!==data.placement||page.lastSuccess!==data.lastSuccess||
            JSON.stringify(page.didWindow)!==JSON.stringify(data.didWindow)||page.older&&page.older>=cursor){
            this.data=null;
            throw Error('实验数据已更新');
          }
          pages.push(page.days);cursor=page.older;
        }
        data.days=pages.reverse().flat();data.older=null;
      }
      if(!this.isConnected||seq!==this.sequence)return;
      if(!notice&&!this.lastNotice&&!manual&&JSON.stringify(data)===JSON.stringify(this.data)){
        if(data.enabled&&data.state!=='unsupported')this.poll(data.state==='loading'?3000:60000);
        return;
      }
      const previous=this.data;
      this.lastNotice=notice;this.data=data;this.syncSource();
      if(previous&&cause!=='event'&&(manual||cause!=='navigate')&&(previous.enabled||data.enabled)){
        const keys=['enabled','configVersion','lastSuccess','dataThrough','days','periodGroups','arms','didWindow','state','error','paused','aggregation'];
        if(keys.some(key=>JSON.stringify(previous[key])!==JSON.stringify(data[key])))this.notify('auto',data.configVersion);
      }
      if(!data.enabled){this.replaceChildren();return;}
      this.draw(notice);
      if(data.state!=='unsupported')this.poll(data.state==='loading'?3000:60000);
    }catch(e){
      if(!this.isConnected||seq!==this.sequence)return;
      if([401,403,404].includes(e.status)){
        this.unavailable=true;this.data=null;this.syncSource();this.replaceChildren();return;
      }
      this.lastNotice='外部数据读取失败，稍后重试。';
      this.data={...this.data,enabled:true,state:'failed'};
      this.syncSource();this.draw(this.lastNotice);
      this.poll(30000);
    }
  }
  citationLines(method,period=null,analysisMetric){return externalCitationLines(this,method,period,analysisMetric);}
  draw(notice=''){
    const order=this.dataset?.order?.split(','),since=this.dataset?.since,through=this.dataset?.through;
    const excluded=new Set((this.dataset?.excluded||'').split(',').filter(Boolean));
    const dateNote=this.dataset?.excluded!==undefined?reportDates.note({start:since,through,excluded:[...excluded],range:'filter',reason:this.dataset.reason}):'';
    const d=since?{...this.data,periodGroups:undefined,older:null,days:(this.data.days||[]).filter(day=>day.date>=since&&day.date<=through&&!excluded.has(day.date))}:this.data;
    const days=d.days||[],metric=this.metric;
    const state={unsupported:'请至少选择一个版位，配置观察日期、至少一个对照组和一个实验组，各组 SID 须有效且互不重复。',pending:'待产出',loading:'取数中',failed:d.lastSuccess?'刷新失败':'查询失败',ready:d.placements?.length>1&&days.at(-1)?.status==='pending'?'最近日期待产出':''}[d.state];
    const errors={ACCESS_DENIED:'数据源拒绝授权',RATE_LIMITED:'数据源限流',TIMEOUT:'数据源超时',INVALID_QUERY:'数据源不接受当前查询',INVALID_RESPONSE:'数据格式未通过校验',SOURCE_UNAVAILABLE:'数据源暂不可用'};
    const stamp=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
    const meta=[d.source,d.placement,d.aggregation&&({source_group_mean:'组均值',source_group_sum:'组总量'})[d.aggregation],
      d.lastSuccess&&'最近成功 '+stamp(d.lastSuccess),(d.configVersion||d.dataThrough)&&'源端产出至 '+(d.dataThrough||'未知')].filter(Boolean);
    const taskLink=this.dataset?.experimentRow&&d.state!=='unsupported'&&typeof canViewSchedules==='function'&&canViewSchedules()?
      '<a class="outline" href="'+esc(dataLink('schedules',{demandId:this.dataset.experimentRow,segment:this.dataset.segment,placement:d.placement||this.placement||''}))+'">查看取数任务</a><a class="outline" href="#data/datasets?id=external-experiment-v1">数据集详情</a>':'';
    if(this.did){
      const output=externalDidReport(d,this.did,this.didPair,false,order);
      this.didCoverage=output.estimate;
      if(this.stack?.querySelectorAll('external-experiment').length===1){
        this.stack.dataset.focusPair=output.pairKey||this.didPair||'';
        markReportPair(this.stack);
      }
      const status=[notice,state,errors[d.error],d.paused&&'自动重试已暂停'].filter(Boolean).join(' · ');
      const metadata='<p class="exp-note">'+esc(meta.join(' · '))+'</p>';
      const focused=this.contains(document.activeElement)?document.activeElement.dataset.externalControl:null;
      this.innerHTML='<div class="report-meta-bar">'+metadata+'<div class="exp-actions">'+taskLink+(d.canRefresh?'<button type="button" class="outline" data-external-control="refresh">刷新数据</button>':'')+
        ((d.canDownload??d.canRefresh)&&output.estimate?'<button type="button" class="outline" data-external-download>下载 DID 报告</button>':'')+'</div></div>'+
        '<p role="status">'+esc(status)+'</p>'+output.html;
      const select=this.querySelector('[data-external-control="did-pair"]');
      if(select)select.onchange=()=>{
        this.didPair=select.value;
        this.stack.dataset.lastPlacement=this.placement;
        lastReportView={key:this.viewKey,didPair:this.didPair,metric:this.metric,reference:this.reference};
        if(this.stack.querySelectorAll('external-experiment').length===1){
          rememberReportChoice(this,'external',this.didPair);
        }
        this.draw(this.lastNotice);
      };
      if(this.stack?.querySelectorAll('external-experiment').length===1){
        const overview=this.stack.querySelector('.segment-overview');
        if(overview&&this.closest('.v-report')){
          const d=output.estimate;
          let coverage=overview.querySelector('[data-v-coverage]');
          if(d&&Number.isInteger(d.post.expected)){
            if(!coverage){
              coverage=document.createElement('p');coverage.dataset.vCoverage='';
              overview.querySelector('header')?.after(coverage);
            }
            coverage.textContent=output.pairLabel+' · 干预前 '+d.pre.count+'/'+d.pre.expected+' 天 · 干预后 '+d.post.count+'/'+d.post.expected+' 天';
            coverage.classList.toggle('v-missing',d.pre.count<d.pre.expected||d.post.count<d.post.expected);
          }else coverage?.remove();
          const core=this.querySelector('.experiment-core');
          if(core&&overview.querySelector('.strategy-matrix')){
            const details=document.createElement('details');
            details.className='v-more-metrics';
            details.innerHTML='<summary>核对本版位各组 DID 明细</summary>';
            core.replaceWith(details);details.append(core);
          }
        }
        const prior=this.stack.querySelector('.report-group-choice');
        if(select){
          const label=select.closest('label');
          label.classList.add('report-group-choice');
          const refocus=prior?.contains(document.activeElement);
          if(prior)prior.replaceWith(label);else this.stack.prepend(label);
          if(refocus)select.focus({preventScroll:true});
        }else prior?.remove();
      }
      if(output.pairKey){
        this.didPair=output.pairKey;
        focusStrategyMatrix(this.querySelector('.strategy-matrix table'),output.pairKey);
      }
      const refresh=this.querySelector('[data-external-control="refresh"]'),download=this.querySelector('[data-external-download]');
      if(refresh)refresh.onclick=()=>{refresh.disabled=true;this.refresh(true);};
      if(download)download.onclick=()=>downloadExperimentDocument('AD-'+this.dataset.experimentRow+' 第 '+this.dataset.segment+' 段 · '+(this.placement?this.placement+' · ':'')+'外部 DID 报告',dateNote+metadata+output.html);
      if(focused)this.querySelector('[data-external-control="'+focused+'"]')?.focus({preventScroll:true});
      return;
    }
    const arms=d.arms||[],series=externalSeries(days,arms,d.periodGroups);
    const merged=arms.length>2&&(days.some(day=>day.control)||d.periodGroups?.some(t=>!t.split));
    const coverage=merged?['control','treatment'].map(role=>(role==='control'?'对照组':'实验组')+'包含'+arms.filter(a=>a.role===role).map(a=>a.name).join('、')).join('；'):'';
    const latest=days.findLast(day=>day.status==='ready');
    const summary=latest?'<section class="external-summary"><h4>最近已产出日 · '+esc(latest.date)+' · '+externalMetrics[metric]+'</h4><dl>'+
      series.filter(item=>latest.groups?item.split:!item.split).map(item=>'<div><dt>'+esc(item.label)+'</dt><dd>'+externalNumber(externalValue(latest,item,metric),metric)+'</dd></div>').join('')+'</dl></section>':'';
    const formula={ctr:'CTR = 点击 / 曝光',cvr:'CVR = 深转化 / 点击',cpa:'CPA = 消耗 / 深转化'}[metric];
    const metricNote=formula?'<p class="exp-note">'+formula+'，分母为零时显示 —。</p>':'';
    const table=days.length?externalTable(days,metric,series):'';
    const range=days.length?days[0].date+' 至 '+days.at(-1).date:'';
    const coverageNote=merged?'<p class="exp-note">合并组：'+esc(coverage)+'</p>':'';
    const scope=since?analysisTemplates.periodLabel({start:since,through}):d.older||this.pages.length?'本页完整日':'本段全部完整日';
    const basis=({source_group_mean:'源端组均值',source_group_sum:'源端组总量'})[d.aggregation]||'源端原值';
    const method=basis+' · 规模指标取逐日均值；比率按已产出日的分子、分母分别加总后计算。';
    const selector='<label>趋势指标 <select data-external-control="metric">'+Object.entries(externalMetrics).map(([v,label])=>'<option value="'+v+'" '+(v===metric?'selected':'')+'>'+label+'</option>').join('')+'</select></label>';
    const splitControls=series.filter(item=>item.split&&item.role==='control');
    const selectedRef=splitControls.find(item=>item.key===this.reference)||splitControls[0];
    const single=this.stack?.querySelectorAll('external-experiment').length===1;
    const control=single&&splitControls.length>1?selectedRef.key:'';
    if(this.stack&&control!==(this.stack.dataset.focusControl||'')){
      this.stack.dataset.focusControl=control;
      const pair=validatedReportPair(this.stack.dataset.focusPair);
      if(pair&&control&&JSON.parse(pair)[1]!==control)this.stack.dataset.focusPair='';
      markReportPair(this.stack);
    }
    const reference=splitControls.length>1?'<label>对照基准 <select data-external-control="reference">'+splitControls.map(item=>'<option value="'+esc(item.key)+'" '+(item===selectedRef?'selected':'')+'>'+esc(item.label)+'</option>').join('')+'</select></label>':'';
    const plot=externalTrend(days,metric,series)||'<p class="exp-empty">等待完整日趋势数据。</p>';
    const trend=reportTrendSection(scope,selector,'',metricNote+summary+plot);
    const report=days.length?externalOrdinaryReport(days,series,selectedRef?.key,d.periodGroups?'本段全部完整日':scope,method,trend,d.periodGroups,order):'';
    const daily=days.length?'<div class="exp-caption"><h3>每日观测 · '+externalMetrics[metric]+'</h3><small>'+esc(range)+'</small></div><div class="tablewrap external-days">'+table+'</div>':'';
    const focus=this.contains(document.activeElement)?document.activeElement.dataset.externalControl:null;
    const scroll=this.querySelector('.external-days');
    const scrollLeft=scroll?.scrollLeft||0,scrollTop=scroll?.scrollTop||0;
    this.innerHTML='<div class="report-meta-bar">'+(meta.length?'<p class="exp-note">'+esc(meta.join(' · '))+'</p>':'')+'<div class="exp-actions">'+taskLink+
      (d.canRefresh?'<button type="button" class="outline" data-refresh data-external-control="refresh">刷新数据</button>':'')+
      ((d.canDownload??d.canRefresh)&&(latest||d.periodGroups?.length)?'<button type="button" class="outline" data-external-download data-external-control="download">下载本页报告</button>':'')+'</div></div>'+
      '<p role="status">'+esc([notice,state,errors[d.error],d.paused&&'自动重试已暂停',d.error&&d.lastAttempt&&stamp(d.lastAttempt)].filter(Boolean).join(' · '))+'</p>'+
      coverageNote+reference+report+daily+
      (d.older?'<button type="button" class="outline" data-older data-external-control="older">更早日期</button>':'')+(this.pages.length?'<button type="button" class="outline" data-newer data-external-control="newer">较近日期</button>':'');
    const nextScroll=this.querySelector('.external-days');
    if(nextScroll){nextScroll.scrollLeft=scrollLeft;nextScroll.scrollTop=scrollTop;}
    if(focus)this.querySelector('[data-external-control="'+focus+'"]')?.focus({preventScroll:true});
    const select=this.querySelector('[data-external-control="metric"]'),ref=this.querySelector('[data-external-control="reference"]'),button=this.querySelector('[data-refresh]');
    const changeView=()=>{
      this.metric=select.value;this.reference=ref?.value;
      lastReportView={key:this.viewKey,metric:this.metric,reference:this.reference};
      this.draw(this.lastNotice);
    };
    if(select)select.onchange=changeView;
    if(ref)ref.onchange=changeView;
    if(button)button.onclick=()=>{button.disabled=true;this.refresh(true);};
    const download=this.querySelector('[data-external-download]');
    if(download)download.onclick=()=>{
      const title='AD-'+this.dataset.experimentRow+' 第 '+this.dataset.segment+' 段 · '+(this.placement?this.placement+' · ':'')+'外部实验报告';
      downloadExperimentDocument(title,dateNote+(this.closest('.exp-detail')?.querySelector('[data-overlap]')?.outerHTML||'')+'<p>'+esc(meta.join(' · '))+'</p><p>'+esc(range)+' · '+externalMetrics[metric]+'</p>'+coverageNote+report+daily);
    };
    const older=this.querySelector('[data-older]'),newer=this.querySelector('[data-newer]');
    if(older)older.onclick=()=>{this.pages.push(d.older);this.refresh();};
    if(newer)newer.onclick=()=>{this.pages.pop();this.refresh();};
  }
}
customElements.define('external-experiment',ExternalExperiment);
}
