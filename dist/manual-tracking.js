'use strict';

const trackingFields=['baseStart','baseEnd','abStart','abEnd'];
function trackingWindowError(w){
  const valid=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&revDay(date,0)===date;
  if(!trackingFields.every(k=>valid(w[k])))return '请填写两段完整的起止日期。';
  if(w.baseStart>w.baseEnd||w.abStart>w.abEnd)return '结束日期不能早于同一期的开始日期。';
  if(w.baseEnd>=w.abStart)return '基准期须在 A/B 期之前结束，两段日期不能重叠。';
  return '';
}

function manualPeriodDays(stage,source,start,end,baseline){
  const pair=source.group?[source.group.controlSid,source.group.sid]:undefined;
  const cal=experimentCalendar(stage,undefined,undefined,pair);
  // An explicitly selected manual window is independent of the ordinary observation plan.
  if(!stage.launchDate&&cal.launch&&cal.launch!==stage.start&&cal.launch!==stage.sidStart&&cal.launch!==stage.closed)cal.excluded.delete(cal.launch);
  if(baseline&&stage.number===1)cal.first='';
  return source.days.filter(d=>d.date>=start&&d.date<=end&&!exclusionReason(cal,d)&&
    (baseline||!stage.launchDate||d.date>stage.launchDate)).sort((a,b)=>a.date.localeCompare(b.date));
}

function manualSources(stage){
  const controls=knownArms(stage).filter(a=>a.role==='control'),treatments=knownArms(stage).filter(a=>a.role==='treatment');
  const sources=(stage.metricGroups||[]).filter(g=>g.controlSid&&g.sid&&controls.some(a=>a.sid===g.controlSid)&&treatments.some(a=>a.sid===g.sid))
    .map(group=>({name:[group.name,group.placement].filter(Boolean).join(' · ')+'（'+group.controlSid+' / '+group.sid+'）',group,days:group.days||[]}));
  const series=[spendSeriesRow(stage)];
  if(stage.primaryMetric&&stage.primaryMetric!=='消耗')series.push(stage);
  for(const identity of series){
    const days=currentDaily(identity).filter(d=>Number.isFinite(d.control)&&Number.isFinite(d.treatment));
    if(days.length)sources.push({name:'整段实验日报 · '+identity.primaryMetric,metric:identity.primaryMetric,unit:identity.unit||'',days});
  }
  return sources;
}

function manualMetrics(source,days){
  if(source.group){
    const result=periodMetrics(source.group,days);
    return groupMetrics.map(([label,key,unit])=>({label,unit:unit||(['cost','cpa'].includes(key)?'元':''),...result.metrics[key]}));
  }
  const mean=key=>days.length?days.reduce((n,d)=>n+d[key],0)/days.length:null;
  const control=mean('control'),treatment=mean('treatment');
  return [{label:source.metric,unit:source.unit,control,treatment,change:relativeLift(control,treatment)}];
}

function manualResults(stage){
  const w=stage.manualWindow,sources=manualSources(stage);
  const range='基准期 '+w.baseStart+' 至 '+w.baseEnd+'　·　A/B 期 '+w.abStart+' 至 '+w.abEnd;
  let html='<p class="exp-context">'+esc(range)+'</p>';
  if(!sources.length)return html+'<p class="exp-note">当前段暂无匹配的分组明细或指标日报。</p>';
  for(const [i,source] of sources.entries()){
    const base=manualPeriodDays(stage,source,w.baseStart,w.baseEnd,true),ab=manualPeriodDays(stage,source,w.abStart,w.abEnd,false);
    const a=manualMetrics(source,base),b=manualMetrics(source,ab);
    const values=m=>[groupNumber(m.control,m.unit),groupNumber(m.treatment,m.unit),groupNumber(m.change,'%',true)];
    const dates=days=>days.map(d=>d.date).join('、')||'暂无完整日';
    const coverage='基准期 '+base.length+' 天 · A/B 期 '+ab.length+' 天';
    html+='<details class="tracking-source" '+(i===0?'open':'')+'><summary>'+esc(source.name)+' · '+coverage+'</summary>'+
      monitorTable(['指标','基准期对照','基准期实验','基准期组间变化','A/B 期对照','A/B 期实验','A/B 期组间变化'],a.map((m,n)=>[m.label,...values(m),...values(b[n])]))+
      '<p class="exp-note">'+(source.group?'规模指标取日均，组间变化按等流量折算；CTR、CVR 和 CPA 按期内分子分母合计计算。':'两组分别取完整日报值的日均，组间变化使用原值。')+'</p>'+
      '<details><summary>纳入统计的日期</summary><p>基准期 '+esc(dates(base))+'</p><p>A/B 期 '+esc(dates(ab))+'</p></details></details>';
  }
  return html;
}

function manualTrackingPanel(row,stage){
  const readOnly=typeof workspaceState!=='undefined'&&workspaceState?.access?.publicReadOnly;
  const w=stage.manualWindow,editable=!row.archived&&!stage.closed&&!readOnly;
  const demoLink=readOnly&&!row.archived&&!stage.closed?'<a class="outline" href="?demo=hive#experiments">在模拟空间试用手动观测</a>':'';
  if(!w&&!editable&&!demoLink)return '';
  const field=(label,name)=>'<label class="field">'+label+'<input type="date" required name="'+name+'" value="'+esc(w?.[name]||'')+'"></label>';
  const editor=editable?'<details class="tracking-editor"><summary>'+(w?'调整日期':'设置基准期和 A/B 期')+'</summary>'+
    '<form data-tracking-row="'+row.id+'" data-run="'+stage.number+'"><div class="formgrid">'+field('基准期开始','baseStart')+field('基准期结束','baseEnd')+
    field('A/B 期开始','abStart')+field('A/B 期结束','abEnd')+'</div><p class="exp-note">按北京时间计算完整日，上线和换组当天仅留档。</p>'+
    '<p class="exp-error" role="alert"></p><div class="exp-actions"><button class="primary" type="submit">保存日期</button>'+
    (w?'<button class="outline" type="submit" name="clear" formnovalidate>清除手动日期</button>':'')+'</div></form></details>':demoLink;
  return '<section class="manual-tracking" data-manual-row="'+row.id+'" data-run="'+stage.number+'"><h3>手动观测</h3>'+editor+(w?manualResults(stage):'')+'</section>';
}

document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!form.matches?.('form[data-tracking-row]'))return;
  event.preventDefault();
  const row=rows.find(r=>r.id===Number(form.dataset.trackingRow)),error=form.querySelector('.exp-error');
  if(!row||row.archived||runNumber(row)!==Number(form.dataset.run)){error.textContent='实验分段已变化，请重新打开。';return;}
  const clear=event.submitter?.name==='clear';
  const manualWindow=clear?null:Object.fromEntries(trackingFields.map(k=>[k,form.elements[k].value]));
  const issue=manualWindow&&trackingWindowError(manualWindow);
  if(issue){error.textContent=issue;return;}
  if(manualWindow&&runNumber(row)>1&&row.sidStart&&manualWindow.baseStart<row.sidStart){error.textContent='基准期须从本段 SID 生效日或之后开始。';return;}
  const at=new Date().toISOString(),next={...row,manualWindow,updated:at,logs:[...row.logs,{at,text:clear?'清除手动观测日期':
    '设置手动观测日期：基准期 '+manualWindow.baseStart+' 至 '+manualWindow.baseEnd+'，A/B 期 '+manualWindow.abStart+' 至 '+manualWindow.abEnd}]};
  const buttons=[...form.querySelectorAll('button')];
  buttons.forEach(b=>b.disabled=true);
  try{
    if(!await save(rows.map(r=>r.id===row.id?next:r)))return;
    const stage=activeSegment(next);
    for(const panel of document.querySelectorAll('[data-manual-row="'+row.id+'"][data-run="'+stage.number+'"]')){
      panel.outerHTML=manualTrackingPanel(next,stage);
    }
    toast(clear?'已清除手动观测日期':'手动观测日期已保存');
  }finally{buttons.forEach(b=>b.disabled=false);}
});
