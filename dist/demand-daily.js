'use strict';

const progressFields=[['progress','状态进展'],['plan','方案'],['design','实验方案'],['decision','结论与下一步']];

function dailyStage(row,stage,date){
  const label=segmentLabel(stage), period={start:stage.start||'0001-01-01',through:date};
  const placements=new Map(), observations=new Map();
  const linked=sidSpendReadings(stage,date);
  for(const group of linked?.groups||stage.metricGroups||[]){
    if(trackPlacements(stage).length&&!trackPlacements(stage).includes(group.placement))continue;
    const days=groupDays(stage,group,period);
    if(!days.length && ((stage.launchDate||stage.expStart||'')>date || !(group.days||[]).some(d=>d.date<=date) && date!==reportToday()))continue;
    const place=group.placement||'未标注版位';
    if(!placements.has(place))placements.set(place,[]);
    const {metrics}=periodMetrics(group,days);
    const summary='全部完整日 · 规模按等流量折算 · '+groupMetrics.map(([metric,key])=>metric+' '+groupNumber(metrics[key].change,'%',true)).join('，');
    const visible={...group,days:group.days.filter(d=>d.date<=date),note:date===reportToday()?group.note:''};
    placements.get(place).push({group:visible,days,summary,costChange:metrics.cost.change,range:days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整观测日':'等待完整自然日数据'});
  }
  for(const sample of stage.dailyMeasurements||[]){
    if(linked&&sample.metric==='消耗')continue;
    const cal=experimentCalendar(stage,sample);
    if(sample.date>date || ordinaryExclusionReason(cal,sample))continue;
    const key=JSON.stringify([sample.experimentId,sample.metric,sample.unit]);
    if(!observations.has(key)||observations.get(key).date<sample.date)observations.set(key,sample);
  }
  const lines=[...observations.values()].map(s=>(linked&&!linked.uniquePair?'整段汇总 · ':'')+'最近完整日 '+s.date+' · '+s.experimentId+' · '+(s.metric==='消耗'?'主指标 · ':'辅助指标 · ')+s.metric+'：对照 '+s.control+(s.unit||'')+'，实验 '+s.treatment+(s.unit||'')+'，相对变化 '+relativeChange(s));
  lines.unshift(...sidSpendLines(linked));
  for(const w of stage.didWindows||[])if(w.start<=date)lines.push(didReportLine({...stage,id:row.id},w,date));
  if(stage.collected && stage.collected<=date)lines.push('数据回收 '+stage.collected+' · '+(stage.conclusion||'待补充结论'));
  if(!lines.length&&!placements.size&&!(stage.experimentId||stage.sid||stage.metricGroups?.length||row.state==='实验中'))return null;
  return {stage,label,placements,lines,period};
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
    const signal=latest.some(g=>g.days.length===1)?'首个完整日已出数':
      latest.some(g=>g.costChange!=null&&Math.abs(g.costChange)>=Number(companyProfile.threshold))?'累计消耗变化达到关注阈值':'';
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
  const groups=item.stages.flatMap(stage=>[...stage.placements].flatMap(([place,entries])=>entries.map(({group,days,costChange})=>
    [place,group.name,'流量 '+groupNumber(group.share,'%'),days.length+' 个完整日',days.length&&costChange!=null?'等流量消耗 '+groupNumber(costChange,'%',true):'等待可比数据'].join(' · '))));
  return groups.join('；')||item.stages.flatMap(s=>s.lines)[0]||(item.stages.length?'等待完整日数据':'暂无实验记录');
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
  return {...row,dailyProgress:entries,updated:now,logs:[...row.logs,{at:now,text:'填写需求日报 '+date}]};
}

document.addEventListener('click',e=>{
  const b=e.target.closest('[data-progress-edit],[data-linked-report]');
  if(!b)return;
  const row=rows.find(r=>r.id===Number(b.dataset.progressEdit||b.dataset.linkedReport));
  if(!row)return;
  if(b.dataset.linkedReport){
    const recent=[...(row.dailyProgress||[]).map(n=>n.date),...(row.logs||[]).filter(l=>!l.text.startsWith('填写需求日报 ')).map(l=>activityDayFormat.format(new Date(l.at)))].sort().at(-1);
    workReportView.date=b.dataset.reportDay||((row.archived||['已结束','暂停'].includes(row.state))&&recent)||reportToday();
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
function openProgressEditor(row,date){
  if(!row||row.archived)return;
  const note=(row.dailyProgress||[]).find(n=>n.date===date)||{};
  openDialog(dhead(date+' · 需求日报',row.title)+'<form id="daily-progress-form" data-row="'+row.id+'" data-date="'+date+'"><div class="dbody">'+
    progressFields.map(([k,label])=>'<label class="field">'+label+'<textarea rows="2" maxlength="2000" name="'+k+'">'+esc(note[k]||'')+'</textarea></label>').join('')+
    '</div><div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存进展</button></div></form>');
}
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='daily-progress-form')return;e.preventDefault();
  const row=rows.find(r=>r.id===Number(f.dataset.row));if(!row||row.archived)return;
  const data=new FormData(f),values=Object.fromEntries(progressFields.map(([k])=>[k,String(data.get(k)||'').trim()]));
  const next=writeDailyProgress(row,f.dataset.date,values,new Date().toISOString());
  const button=f.querySelector('[type="submit"]');button.disabled=true;
  try{
    if(!await save(rows.map(r=>r.id===row.id?next:r)))return;
    dialog.close();render();document.getElementById('daily-demand-'+row.id)?.focus();toast('当日进展已保存');
  }finally{button.disabled=false;}
});
