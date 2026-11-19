'use strict';

function didSeriesMatches(a,b) {
  return a.experimentId===b.experimentId && a.metric===b.metric && (a.unit||'')===(b.unit||'');
}
function didSeries(row) {
  return {experimentId:row.experimentId||'',metric:row.primaryMetric||'',unit:row.unit||''};
}
function validDidWindow(w) {
  return [w.start,w.intervention,w.end].every(date=>typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date) &&
    w.start<w.intervention && w.intervention<=w.end;
}
function didEstimate(row,w,through) {
  const pre={count:0,control:0,treatment:0},post={count:0,control:0,treatment:0};
  const calendar=experimentCalendar(row,w);
  if(!calendar.excluded.has(w.intervention))calendar.excluded.set(w.intervention,'干预日');
  through=through<calendar.last?through:calendar.last;
  for(const s of row.dailyMeasurements||[]) {
    if(exclusionReason(calendar,s) || !didSeriesMatches(w,s) || s.date<w.start || s.date>w.end || s.date>through ||
      !Number.isFinite(s.control)||!Number.isFinite(s.treatment))continue;
    const phase=s.date<w.intervention?pre:post;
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
  return {pre,post,effect,through:through<w.end?through:w.end};
}
function didFormat(value,unit='',signed=false) {
  if(value===null)return '—';
  const suffix=signed&&['%','％'].includes(unit)?'个百分点':unit;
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
  const means=p=>'对照 '+didFormat(p.control,w.unit)+'、实验 '+didFormat(p.treatment,w.unit);
  const outcome=d.effect==null?didMissing(d):'DID 估计值 '+didFormat(d.effect,w.unit,true)+'。干预前均值：'+means(d.pre)+'；干预后均值：'+means(d.post)+'。';
  return 'AD-'+row.id+' '+w.experimentId+'｜'+w.metric+'：'+outcome+' '+periods+coverage;
}
function didPanel(row,readOnly=false) {
  const identity=didSeries(row),w=(row.didWindows||[]).find(c=>didSeriesMatches(c,identity));
  const canConfigure=!readOnly&&identity.experimentId&&identity.metric;
  const head='<div class="exp-caption"><h3>双重差分（DID）</h3>'+(canConfigure?'<button class="outline" data-did-setup="'+row.id+'">'+(w?'调整窗口':'设置分析窗口')+'</button>':'')+'</div>';
  if(!w)return head+'<p class="exp-note">'+(readOnly?'该历史段未配置 DID 分析。':canConfigure?'设置基线期、干预日期和结束日期，即可比较两组前后变化。':'填写实验编号和主指标后可设置 DID 分析。')+'</p>';
  const d=didEstimate(row,w,row.closed||reportToday());
  const line=(label,field)=>{
    const delta=d.effect===null?null:d.post[field]-d.pre[field];
    return '<tr><td>'+label+'</td><td>'+esc(didFormat(d.pre[field],w.unit))+'</td><td>'+esc(didFormat(d.post[field],w.unit))+'</td><td>'+esc(didFormat(delta,w.unit,true))+'</td></tr>';
  };
  return head+'<p class="exp-context">基线期 '+w.start+' 至 '+revDay(w.intervention,-1)+' · 干预后 '+didPostPeriod(w)+'</p>'+
    '<div class="analysis-table"><table><thead><tr><th>分组</th><th>干预前均值</th><th>干预后均值</th><th>变化量</th></tr></thead><tbody>'+line('实验组','treatment')+line('对照组','control')+'</tbody></table></div>'+
    '<p class="did-result"><b>'+esc(d.effect===null?didMissing(d):'DID 估计值　'+didFormat(d.effect,w.unit,true))+'</b></p>'+
    '<p class="exp-note">截至 '+d.through+'，干预前覆盖 '+d.pre.count+'/'+d.pre.expected+' 天，干预后覆盖 '+d.post.count+'/'+d.post.expected+' 天。按有配对观测的日期等权计算。因果解读依赖干预前两组趋势平行。</p>';
}
function didSetup(row) {
  if(!row?.experimentId||!row.primaryMetric)return;
  const s=didSeries(row),w=(row.didWindows||[]).find(c=>didSeriesMatches(c,s));
  const field=(label,name,value)=>'<label class="field">'+label+'<input type="date" name="'+name+'" required value="'+esc(value||'')+'"></label>';
  openDialog(dhead('设置 DID 分析窗口')+'<form id="did-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'"><div class="dbody"><p>'+esc(s.experimentId)+' · '+esc(s.metric)+'</p>'+
    '<p class="exp-note">公式为（实验组干预后均值 − 干预前均值）−（对照组干预后均值 − 干预前均值）。干预当天仅保留原始记录，干预后从次日计算。</p>'+
    field('基线期开始','start',w?.start)+field('干预日期','intervention',w?.intervention)+field('干预期结束','end',w?.end)+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存窗口</button></div></form>');
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-did-setup]');
  if(b)didSetup(rows.find(r=>r.id===Number(b.dataset.didSetup)));
});
document.addEventListener('submit',event=>{
  const form=event.target;
  if(form.id!=='did-form')return;
  event.preventDefault();
  const id=Number(form.dataset.row);
  const before=rows.find(r=>r.id===id);
  const source=localStorage.getItem(key);
  const records=source?readDemands(source):rows;
  const row=records.find(r=>r.id===id);
  if(!before||!row||row.archived||(form.dataset.run && Number(form.dataset.run)!==runNumber(row))||!didSeriesMatches(didSeries(row),didSeries(before))){
    form.querySelector('.exp-error').textContent='实验信息已更新，请重新打开设置。';return;
  }
  const fd=new FormData(form);
  const config={...didSeries(row),start:fd.get('start'),intervention:fd.get('intervention'),end:fd.get('end')};
  if(row.sidStart && config.start<row.sidStart){form.querySelector('.exp-error').textContent='基线期须从本段生效日或之后开始。';return;}
  if(!validDidWindow(config)){
    form.querySelector('.exp-error').textContent='基线开始日期须早于干预日期，结束日期须在干预日当天或之后。';return;
  }
  const now=new Date().toISOString();
  const next={...row,didWindows:[...(row.didWindows||[]).filter(w=>!didSeriesMatches(w,config)),config],updated:now,
    logs:[...row.logs,{at:now,text:'设置 DID 分析窗口：'+config.start+' 至 '+config.end+'，干预日 '+config.intervention}]};
  if(save(records.map(r=>r.id===row.id?next:r))){dialog.close();render();toast('DID 分析窗口已保存');}
});
