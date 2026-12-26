'use strict';

const didDates=[['start','空转开始日'],['baselineEnd','空转结束日'],['end','本次分析截至']];
function baselineOverride(field){
  return field?.dataset?.auto==='1'?'':field?.value||'';
}
function didDateFields(w,report=false){
  const value=k=>k==='end'&&w?.endMode==='segment'?'':w?.[k]||'';
  const historical=w?.interventionMode!=='segment'&&w?.intervention;
  return '<div class="did-date-config"><div class="formgrid">'+didDates.slice(0,2).map(([k,label])=>'<label class="field">'+label+
    '<input type="date" name="did_'+k+'" value="'+esc(value(k))+'"'+(k==='baselineEnd'?' data-auto="'+(w?.baselineEnd?'0':'1')+'"':'')+'></label>').join('')+'</div>'+
    (report?'<details class="config-params" '+(value('end')?'open':'')+'><summary>固定复盘区间</summary><label class="field">本次分析截至<input type="date" name="did_end" value="'+esc(value('end'))+'"><small>留空随分段持续追踪</small></label></details>':
      '<input type="date" name="did_end" hidden value="'+esc(value('end'))+'">')+
    (historical?'<label data-historical-cut><input type="checkbox" name="didHistoricalCut" value="'+esc(historical)+'" checked>沿用历史 DID 分界日 '+esc(historical)+'（取消勾选即可跟随分段）</label>':'')+
    '<label data-baseline-confirm hidden><input type="checkbox" name="didSameSids" '+(w?.baselineScope==='same-sids'?'checked':'')+'>已确认基线期使用相同的对照组和实验组 SID，分流口径可比</label>'+
    '<p class="exp-note" data-did-preview role="status"></p><p class="did-date-issues" data-did-issues aria-live="polite"></p></div>';
}
function didInputConfig(row,form){
  const e=form.elements,start=e.did_start.value,cut=e.didHistoricalCut?.checked?e.didHistoricalCut.value:'',end=e.did_end.value;
  const baselineEnd=baselineOverride(e.did_baselineEnd);
  return {start,...(baselineEnd?{baselineEnd}:{}),intervention:cut||row.launchDate||row.sidStart||row.start||'',end,
    ...(!cut?{interventionMode:'segment'}:{}),...(!end?{endMode:'segment'}:{}),
    ...(start&&(row.sidStart||row.start)&&start<(row.sidStart||row.start)&&firstDidSegment(row)&&e.didSameSids?.checked?{baselineScope:'same-sids'}:{})};
}
function didDateIssues(row,w){
  const issues=[],sid=row.sidStart||row.start;
  if(!w.start)issues.push('请选择空转开始日。');
  if(w.baselineEnd&&w.baselineEnd<w.start)issues.push('空转结束日不能早于空转开始日。');
  if(w.baselineEnd&&w.intervention&&w.baselineEnd>=w.intervention)issues.push('空转结束日须早于策略生效日 '+w.intervention+'。');
  if(!w.intervention)issues.push('请先在「实验配置」登记本段的策略生效日或 SID 切换日。');
  if(w.start&&w.intervention&&w.start>=w.intervention)issues.push('基线开始日须早于策略生效日 '+w.intervention+'。');
  if(sid&&w.intervention&&w.intervention<sid)issues.push('策略生效日不能早于本段 SID 切换日 '+sid+'。');
  if(w.intervention){
    const earliest=revDay(w.intervention,1);
    if(w.end&&w.end<earliest)issues.push('本次分析截至日最早可选 '+earliest+'，策略生效当天不统计。');
    if(row.expEnd&&row.expEnd<earliest)issues.push('分段最后统计日 '+row.expEnd+' 早于实验期首日 '+earliest+'。');
    else if(row.expEnd&&w.end>row.expEnd)issues.push('本次分析截至日超过分段最后统计日 '+row.expEnd+'。');
  }
  if(w.start&&sid&&w.start<sid&&!canReadEarlierBaseline(row,w))issues.push(firstDidSegment(row)?
    '基线早于 SID 登记日 '+sid+'。请核实当时的两组 SID 和分流口径，再勾选确认；分组不同请使用可比的分段。':
    '基线跨越了 SID 切换日 '+sid+'。请选择本段内的基线，旧分组数据可在历史分段查看。');
  if(sid&&w.intervention&&w.start>=sid&&didBaselineEnd(w)<revDay(sid,1))issues.push('SID 切换日不统计，本段在策略生效前没有完整基线日。');
  return issues;
}
function didDateError(row,w){return didDateIssues(row,w).join(' ');}
function updateDidPreview(form,row,event){
  const block=form.querySelector('.did-date-config');
  if(!block)return;
  const until=form.elements.did_baselineEnd;
  const cut=didInputConfig(row,form).intervention,automatic=cut?revDay(cut,-1):'';
  if(event?.target===until)until.dataset.auto=!until.value||until.value===automatic?'1':'0';
  if(until.dataset.auto==='1')until.value=automatic;
  const w=didInputConfig(row,form),sid=row.sidStart||row.start;
  const historical=form.elements.didHistoricalCut;
  if(historical)historical.closest('label').hidden=historical.disabled||(historical.checked&&historical.value===(row.launchDate||sid));
  const confirm=block.querySelector('[data-baseline-confirm]');
  confirm.hidden=!(w.start&&sid&&w.start<sid&&firstDidSegment(row));
  const started=Boolean(w.start||w.baselineEnd||w.end);
  const base=w.start&&w.intervention?w.start+' 至 '+didBaselineEnd(w):'待选择';
  const after=w.intervention?revDay(w.intervention,1):'待确定';
  const groups=knownArms(row).map(a=>(a.name||(a.role==='control'?'对照组':'实验组'))+'（'+(a.sid||'SID 待登记')+'）');
  block.querySelector('[data-did-preview]').textContent=started?'空转期 '+base+(w.baselineEnd&&revDay(w.baselineEnd,1)<w.intervention?'（中间空档不计入）':'')+' ｜ 生效日 '+(w.intervention||'待确定')+' 当天排除 ｜ 实验期 '+after+' 起'+(w.end||row.expEnd?'，截至 '+(w.end||row.expEnd):'，随最新完整日更新')+(groups.length?'。比较分组：'+groups.join(' / '):''):'填写空转开始日即可配置 DID，结束日默认取策略生效前一天。分析沿用分段的策略生效日。';
  block.querySelector('[data-did-issues]').textContent=started?didDateError(row,w):'';
}
function replaceDidWindow(row,prior,config,now){
  const windows=(row.didWindows||[]).filter(w=>w!==prior);
  if(config)windows.push(config);
  const text=config?'设置 DID 分析窗口：'+config.start+' 至 '+didBaselineEnd(config)+'（空转），分析至 '+(config.end||'分段截止')+'，干预日 '+config.intervention:'清除本段 DID 分析窗口';
  return {...row,didWindows:windows,updated:now,logs:[...(row.logs||[]),{at:now,text}]};
}
function readDidConfig(row,form,prior){
  const config={...prior,...didSeries(row)};
  for(const key of ['baselineScope','baselineEnd','endMode','interventionMode'])delete config[key];
  return {...config,...didInputConfig(row,form)};
}
function applyDidDates(row,form,now,datesChanged=false){
  const fields=didDates.map(([key])=>form.elements['did_'+key]),confirm=form.elements.didSameSids;
  if(!fields.every(Boolean))return row;
  const prior=storedDidWindow(row);
  const historical=form.elements.didHistoricalCut;
  const edited=fields.some(f=>(f===form.elements.did_baselineEnd?baselineOverride(f):f.value)!==f.defaultValue)||confirm&&confirm.checked!==confirm.defaultChecked||historical&&historical.checked!==historical.defaultChecked;
  if(!edited&&!(datesChanged&&prior))return row;
  if(!form.elements.did_start.value&&!baselineOverride(form.elements.did_baselineEnd)&&(!form.elements.did_end.value||form.elements.did_end.hidden))return prior?replaceDidWindow(row,prior,null,now):row;
  const config=readDidConfig(row,form,prior),error=didDateError(row,config);
  if(error)throw Error(error);
  return edited||prior?.intervention!==config.intervention?replaceDidWindow(row,prior,config,now):row;
}
function didFormat(value,unit='',signed=false,metric) {
  if(value===null)return '—';
  const suffix=signed&&['%','％'].includes(unit)?'个百分点':unit;
  if(experimentMetricLabel(metric)==='CTR')return groupNumber(value,suffix==='个百分点'?' 个百分点':suffix,signed,metric);
  return (signed&&value>0?'+':'')+Number(value.toPrecision(7)).toLocaleString('zh-CN',{maximumSignificantDigits:7})+(suffix?' '+suffix:'');
}
function didMissing(estimate) {
  const missing=[];
  if(!estimate.pre.count)missing.push('干预前');
  if(!estimate.post.count)missing.push('干预后');
  return '缺少'+missing.join('和')+'两组同日观测。';
}
function didPostPeriod(w) {
  return w.intervention===w.end?'窗口内无干预后完整日':revDay(w.intervention,1)+' 至 '+w.end;
}
function didReportLine(row,w,through,estimate) {
  w=resolveDidWindow(row,w,through);
  const d=estimate||didEstimate(row,w,through);
  const periods='干预前 '+w.start+' 至 '+didBaselineEnd(w)+'，干预后 '+didPostPeriod(w)+'；统计截至 '+d.through+'。';
  const coverage=' 前后期有效天数分别为 '+d.pre.count+'/'+d.pre.expected+'、'+d.post.count+'/'+d.post.expected+'。';
  const means=p=>'对照 '+didFormat(p.control,w.unit,false,w.metric)+'、实验 '+didFormat(p.treatment,w.unit,false,w.metric);
  const outcome=d.effect==null?didMissing(d):'DID 估计值 '+didFormat(d.effect,w.unit,true,w.metric)+'。干预前均值：'+means(d.pre)+'；干预后均值：'+means(d.post)+'。';
  return 'AD-'+row.id+' '+w.experimentId+'｜'+experimentMetricLabel(w.metric)+'：'+outcome+' '+periods+coverage+' 数据来源：'+d.label+'。'+didIncludedDates(d);
}
function didIncludedDates(d){
  const dates=phase=>phase.dates?.join('、')||'无';
  return '干预前纳入 '+dates(d.pre)+'；干预后纳入 '+dates(d.post)+'。';
}
function didComparison(w,label,key,read){
  const metrics=didMetricList(w);
  const values=metrics.map(metric=>{
    const source=read(metric);
    const result=estimateDidSamples(w,source.calendar.last,source);
    return {metric,result,samples:metric.label===experimentMetricLabel(w.metric)?source.samples:null};
  });
  return {label,key,values,focus:values.find(v=>v.samples)};
}
// Both DID sources and the segment overview use the same public-facing columns.
function didStrategyTable(pairs,metrics){
  const columns=pairs.map(({label,values,pairKey})=>{
    const a={},b={},effects={};
    for(const [,key] of metrics){
      const v=values[key];
      a[key]=v?.reference;
      b[key]=v?.actual??(v?v.reference+v.effect:null);
      effects[key]=v?.effect;
    }
    return {name:label,control:'推算值',a,b,effects,pairKey};
  });
  return strategyMetricTable(columns,false,false,metrics,'did');
}
const didTableNote='推算值为按对照组同期变化推算的实验组生效后日均值。净变化为实验值减推算值。相对净变化为净变化除以推算值，推算值小于或等于 0 时显示 —。';
function didMatrix(comparisons,w,order){
  const highlights=comparisons.map(pair=>{
    const {metric,result}=pair.focus;
    return pair.label+' '+(result.effect===null?'缺少完整日数据':didFormat(result.effect,metric.unit,true,metric.label));
  });
  return reportCoreSection('各策略 DID 净变化','<p class="strategy-description">'+esc(experimentMetricLabel(w.metric)+'净变化：'+highlights.join('，'))+'</p>'+
    '<p class="exp-note">基线期 '+esc(w.start)+' 至 '+esc(didBaselineEnd(w))+' · 生效后 '+esc(didPostPeriod(w))+'。逐日配对后比较两组的前后变化，缺少可比数据时显示 —。</p>'+
    '<p class="exp-note">'+didTableNote+'</p>'+didStrategyTable(comparisons.map(pair=>{
      const values={};
      for(const {metric,result} of pair.values){
        if(Number.isFinite(result.effect))values[metric.key]={reference:result.pre.treatment+result.post.control-result.pre.control,actual:result.post.treatment,effect:result.effect};
      }
      return {label:pair.label,values,pairKey:pair.key};
    }),orderedMetrics(comparisons[0].values.map(({metric:m})=>[m.label,m.key,['%','％'].includes(m.unit)?'%':m.unit?' '+m.unit:'']),order)));
}
function didComparisonDetail(w,pair){
  const {metric,result,samples}=pair.focus;
  const dates=[...result.pre.dates,...result.post.dates].reverse();
  const daily=dates.map(date=>({...samples.get(date),unit:metric.unit}));
  return didResult(w,result)+reportTrendSection(metric.label+' · '+pair.label,'','',
    workspaceTrendAndDays(daily,metric.label,metric.unit));
}
function workspaceDidComparisons(row,w){
  const options=didSources(row,w).filter(o=>!w.placements?.length||w.placements.includes(o.group.placement));
  const chosen=w.observationSource;
  const multiplePlaces=new Set(options.map(o=>o.group.placement)).size>1;
  const available=options.map(o=>({key:o.key,label:o.group.name+' 相对 '+(knownArms(row).find(a=>a.role==='control'&&a.sid===o.group.controlSid)?.name||o.group.controlSid)+(multiplePlaces&&o.group.placement?' · '+o.group.placement:'')}));
  if(chosen==='daily'||!available.length||!chosen&&!uniqueDidGroup(row,options)&&row.dailyMeasurements?.length){
    available.unshift({key:'daily',label:'整段实验日报'});
  }
  const cache=new Map();
  return available.map(o=>didComparison(w,o.label,o.key,metric=>
    didObservations(row,{...w,observationSource:o.key,metric:metric.label,unit:metric.unit},cache)));
}
function didPanel(row,readOnly=false,pair="",observation="",allPairs=false){
  const w=didAnalysisWindow(row,currentDidWindow(row)),head=didPanelHeader(row,readOnly,w);
  if(!w||!validDidWindow(w))return head+didWindowHint(row,readOnly);
  const chosen=w.observationSource,comparisons=workspaceDidComparisons(row,w);
  const sources=didSources(row,w);
  const overviewKey=p=>{
    const group=sources.find(s=>s.key===p.key)?.group;
    return group?JSON.stringify([true,group.controlSid,group.sid]):JSON.stringify([false,'control','treatment']);
  };
  const place=p=>sources.find(s=>s.key===p.key)?.group.placement||'';
  const matches=pair?sources.filter(o=>JSON.stringify([true,o.group.controlSid,o.group.sid])===pair&&comparisons.some(p=>p.key===o.key)):[];
  // A saved observation distinguishes the same SID pair on different placements.
  const requested=pair==='[false,"control","treatment"]'?'daily':
    matches.length===1?matches[0].key:matches.find(o=>o.key===observation)?.key;
  const all=allPairs&&trackPlacements(row).length>1;
  const selected=all?-1:pair?comparisons.findIndex(o=>o.key===requested):
    observation?comparisons.findIndex(o=>o.key===observation&&(o.key==='daily'||sources.some(s=>s.key===o.key))):
    chosen?comparisons.findIndex(o=>o.key===chosen):0;
  // A combined quote can identify the arm pair without choosing any one placement's detail.
  const combined=all||selected<0&&matches.length>1&&new Set(matches.map(o=>o.group.placement)).size===matches.length;
  const initial=combined?' data-overview-pair="'+esc(pair)+'"':'';
  const group=matches[0]?.group;
  const subject=group&&!all?group.name+' 对比 '+(knownArms(row).find(a=>a.role==='control'&&a.sid===group.controlSid)?.name||group.controlSid):'全部分组';
  const prompt=combined?esc(subject)+' · 选择版位查看明细':'请确认版位和分组';
  const picker=comparisons.length?'<label class="report-group-choice" '+(comparisons.length===1&&selected>=0?'hidden':'')+'>比较分组 <select data-did-detail>'+(selected<0?'<option selected disabled>'+prompt+'</option>':'')+comparisons.map((p,i)=>'<option value="'+i+'" '+(i===selected?'selected':'')+'>'+esc(p.label)+'</option>').join('')+'</select></label>':'';
  return '<section class="did-comparisons"><did-focus hidden'+initial+'></did-focus>'+picker+head+didMatrix(comparisons,w,row.reportOrder)+comparisons.map((p,i)=>'<div data-did-result="'+i+'" data-pair="'+esc(overviewKey(p))+'" data-placement="'+esc(place(p))+'" data-observation="'+esc(p.key)+'" '+(selected===i?'':'hidden')+'>'+didComparisonDetail(w,p)+'</div>').join('')+'</section>';
}
function syncDidFocus(section,overviewPair='unmatched'){
  const current=section.querySelector('[data-did-result]:not([hidden])');
  focusStrategyMatrix(section.querySelector('.strategy-matrix table'),current?.dataset.observation);
  const workspace=section.closest('[data-workspace-report]');
  if(workspace){
    const picker=workspace.querySelector('.report-group-choice');
    if(picker&&picker.parentElement!==workspace)workspace.prepend(picker);
    workspace.dataset.focusPair=current?.dataset.pair??overviewPair;
    markReportPair(workspace);
  }
}
if(typeof customElements!=='undefined')customElements.define('did-focus',class extends HTMLElement{
  connectedCallback(){queueMicrotask(()=>{if(this.isConnected)syncDidFocus(this.closest('.did-comparisons'),this.dataset.overviewPair);});}
});
document.addEventListener('change',event=>{
  if(!event.target.matches?.('[data-did-detail]'))return;
  const workspace=event.target.closest('[data-workspace-report]');
  const section=event.target.closest('.did-comparisons')||workspace?.querySelector('.did-comparisons');
  if(!section)return;
  for(const panel of section.querySelectorAll('[data-did-result]'))panel.hidden=panel.dataset.didResult!==event.target.value;
  syncDidFocus(section);
  if(workspace&&typeof rememberWorkspacePair==='function')rememberWorkspacePair(workspace);
});
function didPanelHeader(row,readOnly,w,external=false){
  const metric=experimentMetricLabel(w?.metric||didSeries(row).metric);
  const canConfigure=!readOnly;
  return '<div class="exp-caption"><h3>双重差分（DID）'+(metric?' · '+esc(metric):'')+'</h3>'+(canConfigure?'<button class="outline" '+(external?'data-did-external ':'')+'data-did-setup="'+row.id+'">'+(w?'调整窗口':'设置分析窗口')+'</button>':'')+'</div>';
}
function didWindowHint(row,readOnly){
  return '<p class="exp-note">'+(readOnly?'本段尚未配置 DID 分析窗口。':'设置分析日期后，即可比较实验组与对照组在策略生效前后的变化。')+'</p>';
}
function didResult(w,d){
  const line=(label,field)=>{
    const delta=d.effect===null?null:d.post[field]-d.pre[field];
    return '<tr><td>'+label+'</td><td>'+esc(didFormat(d.pre[field],w.unit,false,w.metric))+'</td><td>'+esc(didFormat(d.post[field],w.unit,false,w.metric))+'</td><td class="exp-delta-'+(delta>0?'up':delta<0?'down':'flat')+'">'+esc(didFormat(delta,w.unit,true,w.metric))+'</td></tr>';
  };
  return '<p class="exp-context">基线期 '+w.start+' 至 '+didBaselineEnd(w)+' · 干预后 '+didPostPeriod(w)+'</p>'+
    '<div class="analysis-table strategy-matrix"><table><thead><tr><th>分组</th><th>干预前均值</th><th>干预后均值</th><th>变化量</th></tr></thead><tbody>'+line('实验组','treatment')+line('对照组','control')+'</tbody></table></div>'+
    '<p class="did-result"><b>'+esc(d.effect===null?didMissing(d):'DID 估计值　'+didFormat(d.effect,w.unit,true,w.metric))+'</b></p>'+
    '<details><summary>数据来源与纳入日期</summary><p>'+esc(d.label)+' · '+esc(didIncludedDates(d))+'</p></details>'+
    '<p class="exp-note">截至 '+d.through+'，干预前覆盖 '+d.pre.count+'/'+d.pre.expected+' 天，干预后覆盖 '+d.post.count+'/'+d.post.expected+' 天。按有配对观测的日期等权计算。因果解读依赖干预前两组趋势平行。</p>';
}
function didSetup(row,external=false) {
  if(!row||row.archived)return;
  const s=didSeries(row),w=(row.didWindows||[]).find(c=>didSeriesMatches(c,s));
  const options=didSources(row,s),unique=uniqueDidGroup(row,options);
  const choice=w?.observationSource||(unique?options[0].key:'daily');
  const source='<label class="field">观测来源<select name="observationSource">'+[...options,{key:'daily',label:'整段实验日报'}].map(o=>
    '<option value="'+esc(o.key)+'" '+(choice===o.key?'selected':'')+'>'+esc(o.label)+'</option>').join('')+'</select></label>';
  openDialog(dhead('设置 DID 分析窗口')+'<form id="did-form" data-external="'+(external?1:0)+'" data-row="'+row.id+'" data-run="'+runNumber(row)+'"><div class="dbody"><p>'+esc([s.experimentId,experimentMetricLabel(s.metric)].filter(Boolean).join(' · '))+'</p>'+
    '<p class="exp-note">公式为（实验组干预后均值 − 干预前均值）−（对照组干预后均值 − 干预前均值）。干预当天仅保留原始记录，干预后从次日计算。</p>'+
    (external?'<p class="exp-note">工作区与外部取数共用本段生效日和分析窗口。外部报告仅使用本段已登记版位的配对数据。</p>':source+placementPicker('didPlacements',w?w.placements||[]:trackPlacements(row),row))+didDateFields(w,true)+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存窗口</button></div></form>');
  const form=dialog.querySelector('#did-form');
  form.oninput=event=>updateDidPreview(form,row,event);form.oninput();
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-did-setup]');
  if(b)didSetup(rows.find(r=>r.id===Number(b.dataset.didSetup)),b.hasAttribute('data-did-external'));
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='did-form')return;
  event.preventDefault();
  const id=Number(form.dataset.row);
  const before=rows.find(r=>r.id===id);
  const records=rows;
  const row=records.find(r=>r.id===id);
  if(!before||!row||row.archived||(form.dataset.run && Number(form.dataset.run)!==runNumber(row))||!didSeriesMatches(didSeries(row),didSeries(before))){
    form.querySelector('.exp-error').textContent='实验信息已更新，请重新打开设置。';return;
  }
  const fd=new FormData(form);
  const config={...readDidConfig(row,form,storedDidWindow(row)),placements:fd.getAll('didPlacements'),observationSource:fd.get('observationSource')};
  if(form.dataset.external==='1'){
    const prior=row.didWindows?.find(w=>didSeriesMatches(w,config));
    config.placements=prior?.placements||trackPlacements(row);
    config.observationSource=prior?prior.observationSource:(didSources(row,config)[0]?.key||'daily');
  }
  if(config.placements.length>1&&config.observationSource==='daily'){form.querySelector('.exp-error').textContent='合并多个版位请先选择有 SID 的分组来源。';return;}
  const error=didDateError(row,config);
  if(error){form.querySelector('.exp-error').textContent=error;return;}
  const next=replaceDidWindow(row,storedDidWindow(row),config,new Date().toISOString());
  if(await save(records.map(r=>r.id===row.id?next:r))){dialog.close();render();toast('DID 分析窗口已保存');}
});
