'use strict';

const progressFields=[['progress','状态进展'],['plan','方案'],['design','实验方案'],['decision','结论与下一步']];

function dailyStage(row,stage,date){
  const label=segmentLabel(stage), period={start:stage.expStartMode==='inherit'?stage.expStart:stage.start||'0001-01-01',through:date};
  const placements=new Map(), observations=new Map();
  const linked=sidSpendReadings(stage,date);
  for(const group of linked?.groups||stage.metricGroups||[]){
    if(trackPlacements(stage).length&&!trackPlacements(stage).includes(group.placement))continue;
    const days=groupDays(stage,group,period);
    if(!days.length && ((stage.launchDate||stage.expStart||'')>date || !(group.days||[]).some(d=>d.date<=date) && date!==reportToday()))continue;
    const place=group.placement||'未标注版位';
    if(!placements.has(place))placements.set(place,[]);
    const data=periodMetrics(group,days),focus=workMetric(stage,group,days,data);
    const summary=focus?'全部完整日 · '+(data.scale==null?'':'规模指标')+focus.scaleBasis+'，比率按期间合计计算 · '+
      groupMetrics.map(([metric,key])=>metric+' '+groupNumber(data.metrics[key].change,'%',true,key)).join('，'):'';
    const visible=reportGroupAt(group,date);
    const reached=focus&&periodChangeAtLeast(group,days,data,focus.key,'either',Number(companyProfile.threshold));
    // Keep the original cost-specific value for existing daily readers,
    // including when the chosen headline uses a different primary metric.
    placements.get(place).push({group:visible,days,summary,costChange:data.metrics.cost.change,
      mainText:focus?.headline,alert:reached?focus.reading.metric:'',range:days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整观测日':'等待完整自然日数据'});
  }
  for(const sample of dailyRollups(stage,stage.dailyMeasurements||[])){
    if(linked&&sample.metric==='消耗')continue;
    const cal=experimentCalendar(stage,sample);
    if(sample.date>date || ordinaryExclusionReason(cal,sample))continue;
    const key=JSON.stringify([sample.experimentId,sample.metric,sample.unit]);
    if(!observations.has(key)||observations.get(key).date<sample.date)observations.set(key,sample);
  }
  const profile=demandProfile(stage),main=groupMetrics.find(([,k])=>k===profile.primary_metric)?.[0];
  const lines=[...observations.values()].map(s=>(linked&&!linked.uniquePair?'整段汇总 · ':'')+'最近完整日 '+s.date+' · '+s.experimentId+' · '+(experimentMetricLabel(s.metric)===main?'主指标 · ':'辅助指标 · ')+s.metric+'：对照 '+s.control+(s.unit||'')+'，实验 '+s.treatment+(s.unit||'')+'，相对变化 '+relativeChange(s));
  lines.unshift(...sidSpendLines(linked));
  if(stage.expStartMode==='inherit')lines.unshift(carryExplanation(stage));
  for(const w of stage.didWindows||[])if(w.start<=date)lines.push(didReportLine({...stage,id:row.id},w,date));
  if(stage.collected && stage.collected<=date)lines.push('数据回收 '+stage.collected+' · '+(stage.conclusion||'待补充结论'));
  if(!lines.length&&!placements.size&&!(stage.experimentId||stage.sid||stage.metricGroups?.length||row.state==='实验中'))return null;
  return {stage,label,placements,lines,period,pending:linked?.pending||''};
}

function reportDemandStatus(row,date){
  let state=row.state, archived=row.archived;
  const later=(row.logs||[]).filter(l=>activityDayFormat.format(new Date(l.at))>date).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  for(const log of later){
    const change=log.text.match(/状态由「([^」]+)」调整为「[^」]+」/);
    if(change)state=change[1];
    if(log.text==='归档需求')archived=false;
    if(log.text==='恢复到需求池')archived=true;
  }
  return {state,archived};
}

function dailyDemandRows(records,date,experimentRows){
  const items=[];
  for(const row of records){
    const dayOf=value=>activityDayFormat.format(new Date(value));
    const notes=(row.dailyProgress||[]).find(n=>n.date===date)||{};
    const logs=(row.logs||[]).filter(l=>dayOf(l.at)===date && !l.text.startsWith('填写需求日报 '));
    const {state,archived}=reportDemandStatus(row,date);
    const withExperiments=!experimentRows||experimentRows.has(row);
    if(!withExperiments&&!notes.date&&!logs.length&&!(row.created&&dayOf(row.created)===date))continue;
    const stages=withExperiments?allSegments(row).filter(s=>(!s.start||s.start<=date)&&(!s.closed||s.closed>date)):[];
    const hasData=stages.some(s=>s.collected===date||(s.dailyMeasurements||[]).some(d=>d.date===date)||(s.metricGroups||[]).some(g=>g.days.some(d=>d.date===date)));
    if(!notes.date&&!logs.length&&!hasData&&(archived||['已结束','暂停'].includes(state)||(row.created&&dayOf(row.created)>date)))continue;
    const readings=stages.map(s=>dailyStage(row,s,date)).filter(Boolean);
    const dataDay=date===reportToday()?revDay(date,-1):date;
    const latest=readings.flatMap(s=>[...s.placements.values()].flat()).filter(g=>g.days.at(-1)?.date===dataDay);
    const metric=latest.find(g=>g.alert)?.alert;
    const signal=[latest.some(g=>g.days.length===1)&&'首个完整日已出数',
      metric&&'累计'+(/[A-Z]/.test(metric)?' '+metric+' ':metric)+'变化达到关注阈值'].filter(Boolean).join(' · ');
    const focus=!!(signal)||!!(notes.date||logs.length||[row.created&&dayOf(row.created),row.planEnd,row.expEnd].includes(date)||stages.some(s=>[s.start,s.collected,s.launchDate].includes(date)));
    const strategy=notes.plan||notes.design||stages.flatMap(s=>(s.metricGroups||[]).map(g=>g.change)).filter(Boolean).join(' / ');
    items.push({id:row.id,title:row.title,state,archived:row.archived,notes,focus,signal,strategy,logs:logs.map(l=>l.text),
      stages:readings});
  }
  return items;
}

function dailyProgressContent(item){
  const notes=progressFields.filter(([k])=>item.notes[k]).map(([k,label])=>'<p><b>'+label+'　</b>'+esc(item.notes[k])+'</p>').join('');
  const logs=item.logs.map(l=>'<li>'+esc(l)+'</li>').join('');
  const stages=item.stages.map(({stage,label,placements,lines,period})=>{
    const link=item.archived?esc(label):'<button class="daily-link" data-experiment-link="'+item.id+'" data-run="'+stage.number+'">'+esc(label)+' ↗</button>';
    const groups=[...placements].map(([place,entries])=>'<h5>'+esc(place)+'</h5>'+entries.map(({group:g,days,summary,range})=>
      '<div class="daily-group"><strong>'+esc(g.name)+'（'+groupNumber(g.share,'%')+'）</strong>'+(g.hypothesis?'<p>验证点　'+esc(g.hypothesis)+'</p>':'')+
      '<p>'+esc(g.change||'')+'</p><p>'+esc(days.length?summary:'暂无可比较指标')+'</p>'+(g.note?'<p><b>分组结论　</b>'+esc(g.note)+'</p>':'')+'<details><summary>数据明细 · '+esc(range)+'</summary>'+groupTable(stage,g,period)+'</details></div>').join('')).join('');
    return '<section class="daily-stage">'+link+groups+lines.map(l=>'<p>'+esc(l)+'</p>').join('')+(!groups&&!lines.length?'<p class="muted">等待完整自然日数据</p>':'')+'</section>';
  }).join('');
  const overview='<dl class="brief-facts"><dt>状态</dt><dd>'+esc(item.state)+'</dd><dt>方案</dt><dd>'+esc(item.strategy||'尚未记录方案')+'</dd><dt>实验数据</dt><dd>'+esc(dailyEvidenceLine(item))+'</dd></dl>';
  return overview+notes+(logs?'<ul>'+logs+'</ul>':'')+stages+(!notes&&!logs&&!stages?'<p class="muted">当天暂无进展记录</p>':'')+
      (!item.archived?'<button class="outline" data-progress-edit="'+item.id+'">编辑当日进展</button>':'');
}

function dailyTable(items){
  if(!items.length)return '<p class="exp-note">所选日期没有需求进展或实验记录。</p>';
  return '<div class="daily-table-wrap"><table class="daily-table"><thead><tr><th>需求</th><th>需求状态</th><th>进展</th></tr></thead><tbody>'+items.map(item=>{
    return '<tr id="daily-demand-'+item.id+'" tabindex="-1"><th scope="row"><small>AD-'+item.id+'</small><button class="daily-link" data-id="'+item.id+'">'+esc(item.title)+'</button></th><td>'+esc(item.state)+'</td><td>'+
      dailyProgressContent(item)+'</td></tr>';
  }).join('')+'</tbody></table></div>';
}

function dailyEvidenceLine(item){
  const groups=item.stages.flatMap(stage=>[...stage.placements].flatMap(([place,entries])=>entries.map(({group,days,mainText})=>
    [place,group.name,Number.isFinite(group.share)?'计划流量 '+groupNumber(group.share,'%'):'计划流量待确认',days.length+' 个完整日',mainText||'等待可比数据'].join(' · '))));
  return (groups.length?[...groups,...item.stages.map(s=>s.pending).filter(Boolean)].join('；'):item.stages.flatMap(s=>s.lines)[0])||
    (item.stages.length?'等待完整日数据':'暂无实验记录');
}
function dailyMarkdown(items){
  if(!items.length)return '所选日期没有需求进展或实验记录。';
  return items.map(item=>{
    const lines=['### AD-'+item.id+' '+item.title+' · '+item.state,'方案　'+(item.strategy||'尚未记录方案'),'实验数据　'+dailyEvidenceLine(item)];
    for(const [k,label] of progressFields)if(item.notes[k])lines.push(label+'：'+item.notes[k]);
    lines.push(...item.logs.map(l=>'- '+l));
    for(const {stage,label,placements,lines:observations} of item.stages){
      lines.push('#### '+label);
      for(const [place,entries] of placements){
        lines.push('##### '+place);
        for(const {group,days,summary,range} of entries){
          lines.push('**'+group.name+'**'+(group.hypothesis?' · 验证点：'+group.hypothesis:''),range,summary,groupMarkdown(stage,group,days));
        }
      }
      lines.push(...observations);
      if(!placements.size&&!observations.length)lines.push('等待完整自然日数据');
    }
    if(lines.length===1)lines.push('当天暂无进展记录');
    return lines.join('\n\n');
  }).join('\n\n');
}

function writeDailyProgress(row,date,values,now){
  const entries=(row.dailyProgress||[]).filter(n=>n.date!==date);
  if(progressFields.some(([k])=>values[k]))entries.push({date,...values});
  const next={...row,dailyProgress:entries,updated:now,logs:[...(row.logs||[]),{at:now,text:'填写需求日报 '+date}]};
  return typeof resumeReportEdit==='function'?resumeReportEdit(next):next;
}

document.addEventListener('click',e=>{
  const b=e.target.closest('[data-progress-edit],[data-linked-report]');
  if(!b)return;
  const row=rows.find(r=>r.id===Number(b.dataset.progressEdit||b.dataset.linkedReport));
  if(!row)return;
  if(b.dataset.linkedReport){
    const recent=[...(row.dailyProgress||[]).map(n=>n.date),...(row.logs||[]).filter(l=>!l.text.startsWith('填写需求日报 ')).map(l=>activityDayFormat.format(new Date(l.at)))].sort().at(-1);
    workReportView.date=b.dataset.reportDay||((row.archived||['已结束','暂停'].includes(row.state))&&recent)||reportToday();
    workReportView.weekCutoff='';workReportView.weekThroughYesterday=false;
    viewingReportHistory=false;workReportView.mode='day';view.nav='工作报告';
    if(window.location.hash!=='#reports')history.pushState(null,'',window.location.pathname+window.location.search+'#reports');
    if(hasLinkedExperiment(row))workReportView.scope=scopeForExperimentTarget(row,workReportView.scope,reportDemandStatus(row,workReportView.date).state);
    const p=currentWorkPeriod();
    generateWorkDraft(p);
    reportReader.period=p.key;reportReader.section='demands';reportReader.demand=String(row.id);
    dialog.close();render();document.getElementById('daily-demand-'+row.id)?.focus();return;
  }
  openProgressEditor(row,currentWorkPeriod().through);
});
const dailyScratch=new Map();
function dailyDraftKey(id,date){
  return 'flowdesk-daily-draft/'+JSON.stringify([companyId,demoMode,workspaceState.access?.preferenceOwner||'current',Number(id),date]);
}
function savedProgress(row,date){
  const note=row.dailyProgress?.find(n=>n.date===date);
  return Object.fromEntries(progressFields.map(([k])=>[k,note?.[k]||'']));
}
function readDailyDraft(key){
  if(dailyScratch.has(key))return dailyScratch.get(key);
  if(!workspaceState.access?.preferenceOwner)return null;
  try{return JSON.parse(sessionStorage.getItem(key));}catch{return null;}
}
function clearDailyDraft(key){
  dailyScratch.delete(key);
  try{sessionStorage.removeItem(key);}catch{}
}
function dailyFormValues(form){
  return Object.fromEntries(progressFields.map(([k])=>[k,form.elements[k].value]));
}
function openProgressEditor(row,date){
  if(!row||row.archived||row.visibility==='private')return;
  const key=dailyDraftKey(row.id,date),current=savedProgress(row,date),base=JSON.stringify(current);
  let draft=readDailyDraft(key);
  if(draft&&progressFields.every(([k])=>draft.fields?.[k]?.trim()===current[k])){
    clearDailyDraft(key);draft=null;
  }
  const note=draft?.fields||current;
  const conflict=draft&&draft.base!==base;
  openDialog(dhead(date+' · 需求日报',row.title)+'<form id="daily-progress-form" data-row="'+row.id+'" data-date="'+date+'" data-current="'+esc(base)+'" data-key="'+esc(key)+'" data-base="'+esc(draft?.base||base)+'"><div class="dbody">'+
    (conflict?'<details open><summary>已保存的内容有变化，请先核对</summary>'+progressFields.map(([k,label])=>'<p>'+label+'　'+esc(current[k]||'未填写')+'</p>').join('')+'</details>':'')+
    progressFields.map(([k,label])=>'<label class="field">'+label+'<textarea rows="2" maxlength="2000" name="'+k+'">'+esc(note[k]||'')+'</textarea></label>').join('')+
    '<p role="status">'+(draft?'已恢复未保存的草稿':'')+'</p><button type="button" class="outline" data-daily-review hidden>保留草稿并核对最新记录</button></div><div class="actions"><button type="button" class="outline" data-daily-reset '+(draft?'':'hidden')+'>撤销未保存修改</button><button type="button" class="outline" data-close>关闭</button><button type="submit" class="primary">'+(conflict?'核对后覆盖保存':'保存进展')+'</button></div></form>');
}
document.addEventListener('input',e=>{
  const f=e.target.form;
  if(f?.id!=='daily-progress-form')return;
  const {key,base}=f.dataset,fields=dailyFormValues(f);
  const status=f.querySelector('[role=status]'),reset=f.querySelector('[data-daily-reset]');
  reset.hidden=JSON.stringify(fields)===f.dataset.current;
  if(reset.hidden){clearDailyDraft(key);status.textContent='';return;}
  const entry={base,fields};
  dailyScratch.set(key,entry);
  if(!workspaceState.access?.preferenceOwner){status.textContent='草稿仅保留在当前页面，刷新前请保存';return;}
  try{
    sessionStorage.setItem(key,JSON.stringify(entry));
    status.textContent='草稿保留在本标签页，保存进展后写入日报';
  }catch{status.textContent='草稿仅保留在当前页面，刷新前请保存';}
});
document.addEventListener('click',async e=>{
  const check=e.target.closest('[data-daily-review]');
  if(check){
    const f=check.form;
    if(f.dataset.saving||check.disabled)return;
    check.disabled=true;
    try{
      if(!await refreshReportingWorkspace()||!f.isConnected||!dialog.open||f.dataset.saving)return;
      const row=rows.find(r=>r.id===Number(f.dataset.row));
      if(!row||row.archived||row.visibility==='private'||dailyDraftKey(row.id,f.dataset.date)!==f.dataset.key)throw Error('此需求当前不可编辑，草稿已保留');
      workReportView.drafts.clear();
      renderWorkReports();
      openProgressEditor(row,f.dataset.date);
    }catch(error){f.querySelector('[role=status]').textContent=error.message;}
    finally{check.disabled=false;}
    return;
  }
  const f=e.target.closest('[data-daily-reset]')?.form;
  if(!f||f.dataset.saving)return;
  clearDailyDraft(f.dataset.key);
  openProgressEditor(rows.find(r=>r.id===Number(f.dataset.row)),f.dataset.date);
});
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='daily-progress-form')return;e.preventDefault();
  if(f.dataset.saving)return;
  const {date,key,base}=f.dataset,status=f.querySelector('[role=status]');
  const row=rows.find(r=>r.id===Number(f.dataset.row));
  if(!row||row.archived||row.visibility==='private'||key!==dailyDraftKey(row.id,date)){status.textContent='此需求当前不可编辑，草稿已保留';return;}
  const fields=dailyFormValues(f),values=Object.fromEntries(progressFields.map(([k])=>[k,fields[k].trim()]));
  const current=JSON.stringify(savedProgress(row,date));
  if(JSON.stringify(values)===current){clearDailyDraft(key);dialog.close();return;}
  if(base!==current){
    if(f.dataset.current!==current){openProgressEditor(row,date);return;}
    if(!confirm('确认用草稿覆盖该日期已保存的进展？'))return;
  }
  const next=writeDailyProgress(row,date,values,new Date().toISOString());
  const submitted=JSON.stringify(readDailyDraft(key));
  f.dataset.saving='1';status.textContent='正在保存进展…';
  for(const element of f.elements)element.disabled=true;
  try{
    if(!await save(rows.map(r=>r.id===row.id?next:r))){
      status.textContent='进展未保存或结果未确认，草稿已保留，可重试。';
      f.querySelector('[data-daily-review]').hidden=false;
      return;
    }
    if(JSON.stringify(readDailyDraft(key))===submitted)clearDailyDraft(key);
    if(f.isConnected&&dialog.open)dialog.close();
    if(view.nav==='工作报告'&&!viewingReportHistory){
      render();
      const target=document.getElementById('daily-demand-'+row.id);
      if(!dialog.open&&target){
        const card=target.closest('details');
        if(card)card.open=true;
        target.focus();
      }
    }
    toast('当日进展已保存');
  }finally{delete f.dataset.saving;for(const element of f.elements)element.disabled=false;}
});
