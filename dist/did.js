'use strict';

function didSeriesMatches(a,b) {
  return a.experimentId===b.experimentId && experimentMetricLabel(a.metric)===experimentMetricLabel(b.metric) && (a.unit||'')===(b.unit||'');
}
function didSeries(row) {
  return {experimentId:row.experimentId||'',metric:row.primaryMetric||'消耗',unit:row.unit||(row.primaryMetric?'':'元')};
}
function currentDidWindow(row){
  const series=didSeries(row);
  return row.didWindows?.find(w=>didSeriesMatches(w,series));
}
const didDates=[['start','基线开始日'],['intervention','策略生效日'],['end','观察结束日']];
function didDateFields(w,required=false){
  return '<div class="formgrid">'+didDates.map(([key,label])=>'<label class="field">'+label+
    '<input type="date" name="did_'+key+'" '+(required?'required ':'')+'value="'+esc(w?.[key]||'')+'"></label>').join('')+'</div>'+
    '<p class="exp-note">基线截至策略生效前一天，生效次日起统计实验表现。</p>';
}
function didDateError(row,config){
  if(!validDidWindow(config))return '请填全三个日期，基线开始日须早于策略生效日，观察结束日须在生效日当天或之后。';
  if(row.sidStart&&config.start<row.sidStart)return '基线开始日须在当前分段生效日当天或之后。';
  return '';
}
function replaceDidWindow(row,prior,config,now){
  const windows=(row.didWindows||[]).filter(w=>w!==prior);
  if(config)windows.push(config);
  const text=config?'设置 DID 分析窗口：'+config.start+' 至 '+config.end+'，干预日 '+config.intervention:'清除本段 DID 分析窗口';
  return {...row,didWindows:windows,updated:now,logs:[...(row.logs||[]),{at:now,text}]};
}
function applyDidDates(row,form,now){
  const fields=didDates.map(([key])=>form.elements['did_'+key]);
  if(!fields.some(field=>field&&field.value!==field.defaultValue))return row;
  const prior=currentDidWindow(row);
  if(fields.every(field=>!field.value))return prior?replaceDidWindow(row,prior,null,now):row;
  const config={...didSeries(row),...prior,...Object.fromEntries(didDates.map(([key],i)=>[key,fields[i].value]))};
  const error=didDateError(row,config);
  if(error)throw Error(error);
  return replaceDidWindow(row,prior,config,now);
}
function validDidWindow(w) {
  return [w.start,w.intervention,w.end].every(date=>typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date) &&
    w.start<w.intervention && w.intervention<=w.end;
}
function didSources(row,w){
  const metric=groupMetrics.find(([label])=>label===experimentMetricLabel(w.metric));
  const units={cost:['元'],imp:['','次'],click:['','次'],deep:['','次','个'],ctr:['%','％'],cvr:['%','％'],cpa:['元','元/次']};
  const list=[];
  const arms=knownArms(row);
  if(metric&&units[metric[1]].includes(w.unit||'')){
    (row.metricGroups||[]).forEach((g,index)=>{
      if(!g.sid||!g.controlSid||!arms.some(a=>a.role==='control'&&a.sid===g.controlSid)||!arms.some(a=>a.role==='treatment'&&a.sid===g.sid))return;
      list.push({key:JSON.stringify([index,g.controlSid,g.sid]),group:g,metric:metric[1],
        label:[g.name,g.placement].filter(Boolean).join(' · ')+'（'+g.controlSid+' / '+g.sid+'）'});
    });
  }
  return list;
}
function uniqueDidGroup(row,options){
  const arms=knownArms(row);
  return options.length===1&&arms.filter(a=>a.role==='control').length===1&&arms.filter(a=>a.role==='treatment').length===1;
}
function didObservations(row,w){
  const options=didSources(row,w);
  const single=uniqueDidGroup(row,options);
  const selected=w.observationSource?options.find(o=>o.key===w.observationSource):single?options[0]:null;
  const aggregate=!selected&&(!w.observationSource||w.observationSource==='daily');
  const group=selected?.group, calendar=experimentCalendar(row,undefined,undefined,group?[group.controlSid,group.sid]:undefined);
  calendar.excluded.set(w.intervention,'干预日');
  const samples=new Map();
  if(aggregate||selected&&single){
    const places=w.placements?.length?w.placements:group?.placement?[group.placement]:[];
    for(const d of dailyRollups(row,(row.dailyMeasurements||[]).filter(s=>didSeriesMatches(s,w)),places)){
      if(!d.rollupReason&&!exclusionReason(calendar,d))samples.set(d.date,d);
    }
  }
  const places=w.placements||[];
  let groupDaysForWindow=group?.days||[];
  if(group&&places.length){
    const sources=manualSidSources(row,{controlSids:partitionSidMembers(group.controlSid),treatmentSids:partitionSidMembers(group.sid)})
      .filter(source=>places.includes(source.group.placement)&&!!source.group.custom===!!group.custom);
    groupDaysForWindow=places.length===1?(sources[0]?.days||[]):(mergePlacementSources(sources,places)[0]?.days||[]);
  }
  for(const d of groupDaysForWindow){
    if(exclusionReason(calendar,d))continue;
    const control=groupTotals([d],0,group.custom)[selected.metric],treatment=groupTotals([d],1,group.custom)[selected.metric];
    samples.set(d.date,{date:d.date,control,treatment});
  }
  let label=aggregate?'整段实验日报':'原分组已不可用';
  if(selected)label=selected.label+(single?' · 缺日时使用同一对分组的实验日报':'');
  if(selected&&row.experimentArms?.length>2&&places.length<=1){
    const peers=scopedMetricGroups(row).filter(g=>(g.placement||'')===(group.placement||'')&&!!g.custom===!!group.custom);
    const scopes=workspaceComparisonScopes(row,peers,(stage,g)=>{
      const cal=experimentCalendar(stage,undefined,undefined,[g.controlSid,g.sid]);
      return g.days.filter(day=>!exclusionReason(cal,day));
    });
    const common=scopes[0]?.shared;
    for(const date of samples.keys())if(!common?.has(date))samples.delete(date);
    label+=' · 各组共同完整日';
  }
  if(row.expEnd&&calendar.last>row.expEnd)calendar.last=row.expEnd;
  if(places.length)label+=' · '+(places.length>1?'合并流量版位 ':'流量版位 ')+places.join('、');
  return {samples,calendar,label};
}
function didEstimate(row,w,through) {
  return estimateDidSamples(w,through,didObservations(row,w));
}
function estimateDidSamples(w,through,{samples,calendar,label}){
  const pre={count:0,control:0,treatment:0,dates:[]},post={count:0,control:0,treatment:0,dates:[]};
  through=through<calendar.last?through:calendar.last;
  for(const s of [...samples.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    if(calendar.excluded.has(s.date)||s.date<calendar.first||s.date<w.start || s.date>w.end || s.date>through || !Number.isFinite(s.control)||!Number.isFinite(s.treatment))continue;
    const phase=s.date<w.intervention?pre:post;
    phase.dates.push(s.date);
    phase.count++;phase.control+=s.control;phase.treatment+=s.treatment;
  }
  for(const [phase,start,end] of [[pre,w.start,revDay(w.intervention,-1)],[post,w.intervention,w.end]]) {
    const cutoff=end>through?through:end;
    const first=start<calendar.first?calendar.first:start;
    const skipped=[...calendar.excluded.keys()].filter(date=>date>=first && date<=cutoff).length;
    phase.expected=Math.max(0,1+(Date.parse(cutoff)-Date.parse(first))/86400000-skipped);
    for(const group of ['control','treatment'])phase[group]=phase.count?phase[group]/phase.count:null;
  }
  const effect=pre.count&&post.count?(post.treatment-pre.treatment)-(post.control-pre.control):null;
  return {pre,post,effect,label,through:through<w.end?through:w.end};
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
function didReportLine(row,w,through) {
  const d=didEstimate(row,w,through);
  const periods='干预前 '+w.start+' 至 '+revDay(w.intervention,-1)+'，干预后 '+didPostPeriod(w)+'；统计截至 '+d.through+'。';
  const coverage=' 前后期有效天数分别为 '+d.pre.count+'/'+d.pre.expected+'、'+d.post.count+'/'+d.post.expected+'。';
  const means=p=>'对照 '+didFormat(p.control,w.unit,false,w.metric)+'、实验 '+didFormat(p.treatment,w.unit,false,w.metric);
  const outcome=d.effect==null?didMissing(d):'DID 估计值 '+didFormat(d.effect,w.unit,true,w.metric)+'。干预前均值：'+means(d.pre)+'；干预后均值：'+means(d.post)+'。';
  return 'AD-'+row.id+' '+w.experimentId+'｜'+experimentMetricLabel(w.metric)+'：'+outcome+' '+periods+coverage+' 数据来源：'+d.label+'。'+didIncludedDates(d);
}
function didIncludedDates(d){
  const dates=phase=>phase.dates?.join('、')||'无';
  return '干预前纳入 '+dates(d.pre)+'；干预后纳入 '+dates(d.post)+'。';
}
function didPanel(row,readOnly=false) {
  const identity=didSeries(row),w=(row.didWindows||[]).find(c=>didSeriesMatches(c,identity));
  const head=didPanelHeader(row,readOnly,w);
  if(!w||!validDidWindow(w))return head+didWindowHint(row,readOnly);
  return head+didResult(w,didEstimate(row,w,row.closed||reportToday()));
}
function didPanelHeader(row,readOnly,w,external=false){
  const metric=experimentMetricLabel(didSeries(row).metric);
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
  return '<p class="exp-context">基线期 '+w.start+' 至 '+revDay(w.intervention,-1)+' · 干预后 '+didPostPeriod(w)+'</p>'+
    '<div class="analysis-table"><table><thead><tr><th>分组</th><th>干预前均值</th><th>干预后均值</th><th>变化量</th></tr></thead><tbody>'+line('实验组','treatment')+line('对照组','control')+'</tbody></table></div>'+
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
    (external?'<p class="exp-note">这三个日期同时用于工作区与外部取数。外部报告仅使用本段已登记版位的配对数据。</p>':source+placementPicker('didPlacements',w?w.placements||[]:trackPlacements(row),row))+didDateFields(w,true)+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存窗口</button></div></form>');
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
  const config={...didSeries(row),placements:fd.getAll('didPlacements'),observationSource:fd.get('observationSource'),...Object.fromEntries(didDates.map(([key])=>[key,fd.get('did_'+key)]))};
  if(form.dataset.external==='1'){
    const prior=row.didWindows?.find(w=>didSeriesMatches(w,config));
    config.placements=prior?.placements||trackPlacements(row);
    config.observationSource=prior?prior.observationSource:(didSources(row,config)[0]?.key||'daily');
  }
  if(config.placements.length>1&&config.observationSource==='daily'){form.querySelector('.exp-error').textContent='合并多个版位请先选择有 SID 的分组来源。';return;}
  const error=didDateError(row,config);
  if(error){form.querySelector('.exp-error').textContent=error;return;}
  const next=replaceDidWindow(row,currentDidWindow(row),config,new Date().toISOString());
  if(await save(records.map(r=>r.id===row.id?next:r))){dialog.close();render();toast('DID 分析窗口已保存');}
});
