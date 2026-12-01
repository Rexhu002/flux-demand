'use strict';

const workReportView={mode:'day',date:'',scope:defaultExperimentScope,comparisons:{day:{kind:'weekAgo'},week:{kind:'previous'}},drafts:new Map()};
const activityDayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});

function workPeriod(mode,date,today=reportToday()){
  const weekly=mode==='week';
  const weekday=(new Date(date+'T00:00:00Z').getUTCDay()+6)%7;
  const start=weekly?revDay(date,-weekday):date;
  const end=weekly?revDay(start,6):date;
  const through=end>today?today:end;
  const days=Math.round((Date.parse(through)-Date.parse(start))/86400000)+1;
  return {weekly,start,end,through,days,title:weekly?'周报':'日报',key:mode+'/'+start+'/'+through};
}

function reportComparison(period,kind,customEnd){
  const validCustom=kind==='custom'&&typeof customEnd==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(customEnd)
    &&Number.isFinite(Date.parse(customEnd))&&revDay(customEnd,0)===customEnd&&customEnd<period.start;
  if(validCustom)return {kind,start:revDay(customEnd,1-period.days),end:customEnd};
  const defaults=period.weekly?'previous':'weekAgo';
  const shifts=period.weekly?{previous:7,fourWeeks:28}:{previous:1,weekAgo:7};
  const selected=Object.hasOwn(shifts,kind)?kind:defaults;
  return {kind:selected,start:revDay(period.start,-shifts[selected]),end:revDay(period.through,-shifts[selected])};
}

function reportComparisonLabel(period,kind){
  if(kind==='custom')return '自定义';
  if(period.weekly)return kind==='fourWeeks'?'四周前同期':'上周同期';
  return kind==='previous'?'前一日':'上周同日';
}

function reportDateRange(start,end){
  return start===end?start:start+' 至 '+end;
}

function reportDemandActivity(records,period){
  const lines=[];
  let changes=0;
  for(const row of records){
    const logs=(row.logs||[]).filter(l=>{
      const at=new Date(l.at);
      if(!Number.isFinite(+at))return false;
      const date=activityDayFormat.format(at);
      return date>=period.start&&date<=period.through;
    }).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    if(!logs.length)continue;
    changes+=logs.length;
    lines.push({id:row.id,title:row.title,state:reportDemandStatus(row,period.through).state,logs:logs.map(l=>l.text),last:Date.parse(logs.at(-1).at),text:'AD-'+row.id+' '+row.title+'｜'+logs.map(l=>(period.weekly?activityDayFormat.format(new Date(l.at)).slice(5)+' ':'')+l.text).join('；')});
  }
  lines.sort((a,b)=>b.last-a.last);
  return {count:lines.length,changes,lines:lines.map(x=>x.text),entries:lines};
}

function reportExperiments(records,period){
  const observations=[],recoveries=[],differences=[],matrices=[];
  const today=reportToday();
  const inside=date=>date>=period.start&&date<=period.through;
  for(const active of records){
    for(const stage of allSegments(active)){
      if(stage.start && stage.start>period.through)continue;
      if(stage.closed && stage.closed<period.start)continue;
      const r={...stage,id:active.id,title:active.title};
      const prefix=(stage.sid || active.segmentHistory?.length)?segmentLabel(stage)+'｜':'';
      const cutoff=stage.closed && stage.closed<period.through?stage.closed:period.through;
      const linked=sidSpendReadings(r,cutoff);
      const pendingDay=[cutoff,experimentCalendar(r).last,r.expEnd||'9999'].sort()[0];
      observations.push(...sidSpendLines(linked&&{...linked,pending:inside(pendingDay)?linked.pending:'',readings:linked.readings.filter(item=>inside(item.date)&&!item.metrics)}).map(line=>prefix+'AD-'+r.id+' '+line));
      const groups=new Map(), calendars=new Map();
      for(const sample of r.dailyMeasurements||[]){
        if(!inside(sample.date)||(linked&&sample.metric==='消耗'))continue;
        const groupKey=JSON.stringify([sample.experimentId,sample.metric,sample.unit]);
        if(!calendars.has(groupKey))calendars.set(groupKey,experimentCalendar(r,sample,today));
        if(ordinaryExclusionReason(calendars.get(groupKey),sample))continue;
        let group=groups.get(groupKey);
        if(!group){group={days:new Set(),last:sample};groups.set(groupKey,group)}
        group.days.add(sample.date);
        if(sample.date>group.last.date)group.last=sample;
      }
      for(const {days,last} of groups.values()){
        const unit=last.unit?' '+last.unit:'';
        observations.push(prefix+'AD-'+r.id+' '+last.experimentId+'｜'+(linked&&!linked.uniquePair?'整段汇总 · ':'')+(last.metric==='消耗'?'主指标 · ':'辅助指标 · ')+last.metric+'，'+last.date+' 对照组 '+last.control+unit+'，实验组 '+last.treatment+unit+'，相对变化 '+relativeChange(last)+'。'+(period.weekly?' 本期观测 '+days.size+' 天。':'')+' 来源：'+last.source+'。');
      }
      for(const g of linked?.groups||r.metricGroups||[]){
        const days=groupDays(r,g,period);
        if(!days.length)continue;
        const heading=active.title+' · '+segmentLabel(stage)+' · '+g.name;
        const reading=periodReading(r,g,companyProfile.primary_metric,days);
        const {actual,traffic}=periodMetrics(g,days);
        const weights=(actual?'实际入组量':'计划分流')+' '+traffic.map(v=>groupNumber(v,actual?'':'%')).join(' / ');
        observations.push(heading+'（'+(g.controlSid||'—')+' / '+(g.sid||'—')+'）｜主指标 '+reading.metric+' · '+reading.comparison+' '+groupNumber(reading.change,'%',true)+'（'+reading.basis+'）。'+reading.start+' 至 '+reading.date+'，'+reading.kind+'。对照 / 实验：'+groupNumber(reading.control,reading.unit)+' / '+groupNumber(reading.treatment,reading.unit)+'（'+(['cost','imp','click','deep'].includes(companyProfile.primary_metric)?'实际日均':'期间比率')+'），'+weights+'。');
        matrices.push({heading,demandId:active.id,summary:g.name+' · '+reading.comparison+' '+reading.metric+' '+groupNumber(reading.change,'%',true),readerKey:JSON.stringify([active.id,stage.start,stage.sid,g.controlSid,g.sid,g.name]),shortHeading:active.title+' · '+g.name+'（'+(g.sid||'—')+'）',html:groupTable(r,g,period),markdown:groupMarkdown(r,g,days)});
      }
      for(const config of r.didWindows||[]){
        if(config.start<=cutoff && (config.end>=period.start || (inside(r.collected) && didSeriesMatches(config,didSeries(r)))))
          differences.push(prefix+didReportLine(r,config,cutoff));
      }
      if(r.collected&&inside(r.collected)){
        recoveries.push(prefix+'AD-'+r.id+' '+r.title+'｜'+r.collected+' 回收。'+(r.conclusion||'尚未记录结论。'));
      }
    }
  }
  return {observations,recoveries,differences,matrices};
}

function reportBusinessLines(source,period,comparison){
  const current=businessRange(source.records,period.through,period.days);
  const prior=businessRange(source.records,comparison.end,period.days);
  const coverage=assessRevenueCoverage(current,prior,'');
  const lines=['经营数据来源 · '+revenueSourceLabel(source)];
  if(!current.days&&!prior.days){
    lines.push('本期和对比期均暂无经营日报。');
    return lines;
  }
  for(const [key,metric] of Object.entries(businessMetrics)){
    const level=range=>range.days&&range.total[key]!=null?displayBusiness(key,range.total[key])+' '+metric.unit:'—';
    let result=metric.label+' · '+(coverage.current.full===period.days?'本期':'本期已到数据')+' '+level(current)+
      '，'+(coverage.prior.full===period.days?'对比期':'对比期已到数据')+' '+level(prior);
    if(coverage.complete){
      if(current.total[key]==null||prior.total[key]==null)result+='，展示为零，无法计算 eCPM 变动';
      else if(prior.total[key]===0)result+='，对比值为零，无法计算变动率';
      else result+='，'+compareBusiness(key,current.total[key],prior.total[key],true,'较对比期');
    }
    lines.push(result+'。');
  }
  if(!coverage.complete){
    lines.push('两期的经营数据覆盖不齐，待补数后计算变动。');
    for(const [label,range,part] of [['本期',current,coverage.current],['对比期',prior,coverage.prior]]){
      if(!part.missing.length)continue;
      const detail=range.days?part.missing.map(m=>m.date+' 缺 '+m.scenes.join('、')).join('；'):
        reportDateRange(range.start,range.end)+' 暂无记录';
      lines.push(label+'完整覆盖 '+part.full+' / '+part.expected+' 天。'+detail+'。');
    }
  }
  return lines;
}

function createWorkReport(period,source,records,scopeFilter=defaultExperimentScope) {
  records=records.filter(row=>row.visibility!=='private');
  const included=records.filter(row=>{
    const {state}=reportDemandStatus(row,period.through);
    return matchesExperimentScope(row,scopeFilter,state)&&(state==='实验中'||hasLinkedExperiment(row));
  });
  const comparison=reportComparison(period,period.comparison?.kind,period.comparison?.end);
  const sections=[{heading:'经营表现',lines:reportBusinessLines(source,period,comparison)}];
  const title='媒体商业化'+period.title+' · '+period.start+(period.weekly?' 至 '+period.end:'');
  const note='周期对比 · 本期 '+reportDateRange(period.start,period.through)+'，对比期（'+reportComparisonLabel(period,comparison.kind)+'）'+
    reportDateRange(comparison.start,comparison.end)+'。'+(scopeFilter==='全部'?'':'实验数据范围：'+scopeFilter+'（截至 '+period.through+'）。')+'统计时区：北京时间。实验统计仅含完整自然日，上线和 SID 切换当天仅留档；DID 另排除干预当天。'+(period.through<period.end?'｜本周进行中，数据截至 '+period.through:'');
  const demands=reportDemandActivity(records,period);
  const priorDemands=reportDemandActivity(records,{start:comparison.start,through:comparison.end,weekly:period.weekly});
  const changeCounts=activity=>'有更新记录的需求 '+activity.count+' 条，变更记录 '+activity.changes+' 条。';
  const activityComparison={heading:'需求进展对比',lines:demands.count||priorDemands.count?[
    '本期 '+reportDateRange(period.start,period.through)+' · '+changeCounts(demands),
    '对比期 '+reportDateRange(comparison.start,comparison.end)+' · '+changeCounts(priorDemands)
  ]:['两期均无工作台需求变更记录。']};
  if(!period.weekly)return {title,note,sections:[...sections,activityComparison],demandRows:dailyDemandRows(records,period.through,new Set(included))};
  const experiments=reportExperiments(included,period);
  sections.push({heading:'需求进展',weeklyItems:demands.entries.map(item=>({...item,summary:experiments.matrices.filter(m=>m.demandId===item.id).map(m=>m.summary).join(' / ')})),lines:demands.count?['本期 '+demands.count+' 条需求有变更，共 '+demands.changes+' 条记录。',...demands.lines]:['本期暂无需求变更记录。']});
  const expLines=[...experiments.observations,...experiments.recoveries];
  if(experiments.matrices.length)expLines.push('本期含 '+experiments.matrices.length+' 份分组指标对照表，见报告下方。');
  sections.push({heading:'实验观测与回收',lines:expLines.length?expLines:['本期暂无完整自然日实验观测或回收记录。']});
  if(experiments.differences.length)sections.push({heading:'实验双重差分（DID）',lines:[...experiments.differences,'计算口径：按配对观测日等权计算两组前后变化之差。因果解读依赖平行趋势假设。']});
  return {title,note,sections:[...sections,activityComparison],matrices:experiments.matrices};
}

function workMarkdown(report){
  return ['# '+report.title,report.note,...(report.demandRows?['## 需求进展',dailyMarkdown(report.demandRows)]:[]),...report.sections.map(s=>'## '+s.heading+'\n\n'+s.lines.map(l=>'- '+l.replace(/\n/g,'\n  ')).join('\n')),...(report.matrices||[]).map(m=>'## '+m.heading+'\n\n'+m.markdown)].join('\n\n');
}

function currentWorkPeriod(){
  if(!workReportView.date)workReportView.date=reportToday();
  const until=workReportView.mode==='week'&&workReportView.weekThroughYesterday?revDay(reportToday(),-1):reportToday();
  const p=workPeriod(workReportView.mode,workReportView.date,until);
  const preference=workReportView.comparisons[workReportView.mode];
  const comparison=reportComparison(p,preference.kind,preference.end);
  return {...p,scope:workReportView.scope,comparison,key:[p.key,workReportView.scope,comparison.kind,comparison.start,comparison.end].join('/')};
}
function generateWorkDraft(p){
  const draft=createWorkReport(p,revenueSource(),rows,workReportView.scope);
  draft.revision=workspaceState.revision;
  draft.profile=companyProfile;
  workReportView.drafts.set(p.key,draft);
  return draft;
}
const reportReader={period:'',section:'',demand:''};
let reportSettingsOpen=false;
function reportChapters(draft){
  const chapters=[];
  if(draft.demandRows)chapters.push({key:'demands',label:'需求进展',count:draft.demandRows.length,items:draft.demandRows});
  for(const section of draft.sections)chapters.push({key:'section-'+section.heading,label:section.heading,lines:section.lines,weeklyItems:section.weeklyItems});
  for(const matrix of draft.matrices||[])chapters.push({key:'group-'+matrix.readerKey,label:matrix.shortHeading||matrix.heading,matrix});
  return chapters;
}
function chapterBody(chapter){
  if(chapter.items||chapter.weeklyItems?.length){
    const items=chapter.items||chapter.weeklyItems;
    if(reportReader.demand&&!items.some(r=>String(r.id)===reportReader.demand)){
      const row=rows.find(r=>String(r.id)===reportReader.demand);
      if(chapter.items&&row&&!row.archived)return '<p>「'+esc(row.title)+'」当天暂无可展示的进展。填写后即可纳入日报。</p><button class="outline" data-progress-edit="'+esc(row.id)+'">填写当日进展</button> <button class="outline" data-all-progress>查看全部需求进展</button>';
      reportReader.demand='';
    }
    const selector=items.length?'<label class="reader-demand">定位需求 <select id="reader-demand"><option value="">全部需求（'+items.length+'）</option>'+items.map(r=>'<option value="'+esc(r.id)+'" '+(String(r.id)===reportReader.demand?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>').join('')+'</select></label>':'';
    const visible=reportReader.demand?items.filter(r=>String(r.id)===reportReader.demand):items;
    if(!visible.length)return selector+dailyTable([]);
    return selector+visible.map((item,index)=>{
      if(chapter.weeklyItems)return '<details class="reader-item" '+(!index?'open':'')+'><summary><strong>'+esc(item.title)+'</strong><span>'+esc(item.state)+'</span><small>'+esc(item.summary||item.logs.at(-1))+'</small></summary><ul>'+item.logs.map(log=>'<li>'+esc(log)+'</li>').join('')+'</ul></details>';
      const costs=item.stages.flatMap(stage=>[...stage.placements.values()].flat())
        .filter(group=>group.days.length&&group.costChange!=null)
        .map(group=>group.group.name+' '+groupNumber(group.costChange,'%',true));
      const headline=costs.length?'等流量消耗 · '+costs.join(' / '):item.notes.decision||item.notes.progress||item.logs.at(-1)||'暂无消耗结论';
      return '<details class="reader-item" '+(!index?'open':'')+'><summary><strong>'+esc(item.title)+'</strong><span>'+esc(item.state)+'</span><small>'+esc(headline)+'</small></summary><div class="reader-item-body" id="daily-demand-'+item.id+'" tabindex="-1"><button class="daily-link" data-id="'+item.id+'">查看需求 AD-'+item.id+'</button>'+dailyProgressContent(item)+'</div></details>';
    }).join('');
  }
  if(chapter.matrix)return chapter.matrix.html;
  return '<ul class="reader-lines">'+chapter.lines.map(l=>'<li>'+esc(l)+'</li>').join('')+'</ul>';
}
function comparisonControls(p){
  const kinds=p.weekly?['previous','fourWeeks','custom']:['weekAgo','previous','custom'];
  const awaitingDate=workReportView.comparisons[workReportView.mode].awaitingDate;
  const selection=awaitingDate?'custom':p.comparison.kind;
  const options=kinds.map(kind=>'<option value="'+kind+'" '+(kind===selection?'selected':'')+'>'+reportComparisonLabel(p,kind)+'</option>').join('');
  return '<label class="rev-date report-compare">对比周期 <select id="report-comparison">'+options+'</select></label>'+
    (selection==='custom'?'<label class="rev-date">'+(p.weekly?'对比截止日':'对比日期')+' <input type="date" id="report-comparison-date" max="'+revDay(p.start,-1)+'" value="'+(awaitingDate?'':p.comparison.end)+'"></label>':'')+
    (awaitingDate?'<small>选好日期后更新报告</small>':'');
}
function showReportSaveState(p,draft){
  if(view.nav!=='工作报告'||viewingReportHistory||reportReader.period!==p.key||workReportView.drafts.get(p.key)!==draft)return;
  const status=document.getElementById('report-save-status'),retry=document.getElementById('report-archive');
  if(!status||!retry)return;
  status.textContent=draft.saveState==='error'?'历史保存失败 · '+draft.saveError:draft.saveState==='saved'?(browserReportStorage()?'已存入此浏览器的报告历史':'已自动存入报告历史'):'正在保存历史版本…';
  retry.hidden=draft.saveState!=='error';
  const version=document.getElementById('report-current-version');
  if(version){version.hidden=!draft.snapshotId;version.dataset.snapshotId=draft.snapshotId||'';}
}
function saveGeneratedReport(p,draft,retry=false){
  if(draft.savePromise&&!(retry&&draft.saveState==='error')){
    showReportSaveState(p,draft);
    return draft.savePromise;
  }
  draft.saveState='pending';
  draft.markdown=workMarkdown(draft);
  showReportSaveState(p,draft);
  draft.savePromise=createReportSnapshot(p,p.weekly?'week':'day',p.scope,draft.markdown,[...new Set([...(draft.demandRows||[]).map(r=>r.id),...(draft.matrices||[]).map(m=>JSON.parse(m.readerKey)[0])])]).then(async record=>{
    await persistReportSnapshot(record);draft.snapshotId=record.id;
    draft.saveState='saved';
    if(view.nav==='工作报告'&&viewingReportHistory&&!historyReader.id)renderReportHistory();
    return true;
  }).catch(error=>{
    draft.saveState='error';draft.saveError=error.message||'请重试';
    return false;
  }).finally(()=>showReportSaveState(p,draft));
  return draft.savePromise;
}
function renderWorkReports(){
  if(viewingReportHistory){renderReportHistory();return;}
  const p=currentWorkPeriod();
  let draft=workReportView.drafts.get(p.key);
  if(!draft||draft.revision!==workspaceState.revision||draft.profile!==companyProfile)draft=generateWorkDraft(p);
  if(reportReader.period!==p.key){reportReader.period=p.key;reportReader.section='';reportReader.demand='';}
  const chapters=reportChapters(draft);
  const chapter=chapters.find(c=>c.key===reportReader.section)||chapters[0];
  reportReader.section=chapter.key;
  const option=(c,i)=>'<option value="'+i+'" '+(c===chapter?'selected':'')+'>'+esc(c.label)+'</option>';
  const entry=(c,i)=>'<button type="button" data-reader-index="'+i+'" '+(c===chapter?'aria-current="true"':'')+' title="'+esc(c.matrix?.heading||c.label)+'">'+esc(c.label)+(c.count!=null?'<small>'+c.count+'</small>':'')+'</button>';
  const nav=chapters.map((c,i)=>(c.matrix&&!chapters[i-1]?.matrix?'<h4>实验分组明细</h4>':'')+entry(c,i)).join('');
  $('#work-reports').innerHTML=reportLibraryNav()+'<section class="pool report-settings"><div class="report-period-bar"><div class="seg">'+
    [['day','日报'],['week','周报']].map(([k,label])=>'<button data-report-mode="'+k+'" aria-pressed="'+(workReportView.mode===k)+'" class="'+(workReportView.mode===k?'active':'')+'">'+label+'</button>').join('')+
    '</div><span>'+esc(reportDateRange(p.start,p.through)+' · 对比 '+reportDateRange(p.comparison.start,p.comparison.end)+' · '+workReportView.scope)+'</span><button type="button" class="outline" data-report-settings aria-expanded="'+reportSettingsOpen+'" aria-controls="report-period-controls">调整</button></div><div class="report-controls" id="report-period-controls" '+(reportSettingsOpen?'':'hidden')+'><label class="rev-date">'+(p.weekly?'选择周内日期':'报告日期')+' <input type="date" id="report-date" max="'+reportToday()+'" value="'+workReportView.date+'"></label>'+
    '<button type="button" class="outline" data-report-yesterday>'+(p.weekly?'截至昨日':'最近完整日')+'</button>'+(p.weekly?'<button type="button" class="outline" data-report-full-week>上一个完整周</button>':'')+''+comparisonControls(p)+'<span class="report-scope-label">实验数据范围</span>'+experimentScopeButtons('data-report-scope',workReportView.scope)+
    '<button class="outline" id="report-generate">刷新预览</button></div></section>'+
    '<div class="report-reader"><aside class="reader-nav"><h3>报告目录</h3><nav aria-label="报告目录">'+nav+'</nav></aside><section class="pool report-output">'+
    '<div class="report-heading"><div><h2>'+esc(draft.title)+'</h2><details class="reader-note"><summary>统计口径</summary><p>'+esc(draft.note)+'</p></details></div><div class="exp-actions"><button type="button" class="outline" id="report-current-version" hidden>查看此版本</button><button type="button" class="outline" id="report-archive" hidden>重新保存历史</button><button class="primary" id="report-copy">复制整份报告</button><button class="outline" id="report-download">'+icon('download')+'下载 Markdown</button></div></div>'+
    '<p class="report-save-note" id="report-save-status" role="status"></p>'+
    '<label class="report-jump">当前章节 <select id="report-jump">'+chapters.map(option).join('')+'</select></label>'+
    '<section class="report-part" id="reader-section"><h3 tabindex="-1">'+esc(chapter.label)+'</h3>'+chapterBody(chapter)+'</section></section></div>';
  saveGeneratedReport(p,draft);
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-report-settings]');
  if(!button)return;
  reportSettingsOpen=!reportSettingsOpen;
  button.setAttribute('aria-expanded',String(reportSettingsOpen));
  document.getElementById('report-period-controls').hidden=!reportSettingsOpen;
});
function selectReportChapter(index,focus){
  const p=currentWorkPeriod(),chapter=reportChapters(workReportView.drafts.get(p.key))[index];
  if(!chapter)return;
  reportReader.section=chapter.key;renderWorkReports();
  if(focus)document.querySelector(focus)?.focus({preventScroll:true});
}
document.addEventListener('change',e=>{
  if(e.target.id==='report-jump'){selectReportChapter(Number(e.target.value),'#report-jump');return;}
  if(e.target.id==='reader-demand'){reportReader.demand=e.target.value;renderWorkReports();document.getElementById('reader-demand')?.focus({preventScroll:true});return;}
  if(e.target.id==='report-comparison'){
    const p=currentWorkPeriod(),preference=workReportView.comparisons[workReportView.mode],kind=e.target.value;
    preference.awaitingDate=kind==='custom'&&(!preference.end||preference.end>=p.start);
    if(!preference.awaitingDate)preference.kind=kind;
    renderWorkReports();document.getElementById(kind==='custom'?'report-comparison-date':'report-comparison')?.focus();return;
  }
  if(e.target.id==='report-comparison-date'){
    const p=currentWorkPeriod(),candidate=reportComparison(p,'custom',e.target.value);
    if(candidate.kind!=='custom'||!e.target.validity.valid){
      e.target.value=workReportView.comparisons[workReportView.mode].awaitingDate?'':p.comparison.end;
      toast('对比截止日须早于本期开始日 '+p.start);return;
    }
    workReportView.comparisons[workReportView.mode]={kind:'custom',end:candidate.end};
    renderWorkReports();document.getElementById('report-comparison-date')?.focus();return;
  }
  if(e.target.id!=='report-date')return;
  workReportView.weekThroughYesterday=false;
  if(!e.target.value || !e.target.validity.valid){e.target.value=workReportView.date;return;}
  workReportView.date=e.target.value;renderWorkReports();
});
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-all-progress]')){reportReader.demand='';renderWorkReports();return;}
  const entry=e.target.closest('[data-reader-index]');
  if(entry){selectReportChapter(Number(entry.dataset.readerIndex),'[data-reader-index="'+entry.dataset.readerIndex+'"]');return;}
  if(e.target.closest('[data-report-full-week]')){
    workReportView.weekThroughYesterday=false;
    workReportView.date=revDay(workPeriod('week',reportToday()).start,-1);renderWorkReports();document.querySelector('[data-report-full-week]').focus();return;
  }
  if(e.target.closest('[data-report-yesterday]')){
    workReportView.weekThroughYesterday=workReportView.mode==='week';workReportView.date=revDay(reportToday(),-1);renderWorkReports();document.querySelector('[data-report-yesterday]').focus({preventScroll:true});return;
  }
  const b=e.target.closest('[data-report-scope],[data-report-mode],#report-generate,#report-archive,#report-copy,#report-download');
  if(!b)return;
  if(b.dataset.reportScope){
    workReportView.scope=b.dataset.reportScope;
    renderWorkReports();document.querySelector('[data-report-scope="'+workReportView.scope+'"]').focus({preventScroll:true});return;
  }
  if(b.dataset.reportMode){if(workReportView.mode!==b.dataset.reportMode)workReportView.weekThroughYesterday=false;workReportView.mode=b.dataset.reportMode;renderWorkReports();return;}
  const period=currentWorkPeriod();
  if(b.id==='report-generate'){
    generateWorkDraft(period);renderWorkReports();return;
  }
  const draft=workReportView.drafts.get(period.key);
  if(!draft)return;
  const markdown=draft.markdown||workMarkdown(draft);
  let action='';
  if(b.id==='report-copy'){
    if(!await copyReportText(markdown))return;
    action='已复制';
  }else if(b.id==='report-download'){
    downloadReportText(markdown,'媒体商业化'+period.title+'-'+period.start+'-对比-'+period.comparison.end);action='已下载';
  }
  b.disabled=true;
  try{
    const saved=await saveGeneratedReport(period,draft,true);
    toast([action,saved?'已存入历史':'历史保存失败，请重试'].filter(Boolean).join(' · '));
  }
  finally{b.disabled=false;}
});
const historyReader={mode:'day',id:'',markedOnly:false};
let viewingReportHistory=false;
function archivedReports(mode){
  return databaseRecords('reportHistory').filter(r=>r.mode===mode).sort((a,b)=>
    b.start.localeCompare(a.start)||b.end.localeCompare(a.end)||Date.parse(b.savedAt)-Date.parse(a.savedAt)||b.id.localeCompare(a.id));
}
function reportLibraryNav(){
  return '<div class="library-nav" role="group" aria-label="工作报告视图">'+
    [['live','报告预览'],['history','报告历史']].map(([key,label])=>'<button type="button" data-report-library="'+key+'" aria-pressed="'+(viewingReportHistory===(key==='history'))+'">'+label+'</button>').join('')+'</div>';
}
async function createReportSnapshot(period,mode,scope,markdown,demandIds=[]){
  const {start,end,through}=period;
  const {kind,start:priorStart,end:priorEnd}=period.comparison||reportComparison(period);
  const comparison={kind,start:priorStart,end:priorEnd};
  const content=JSON.stringify([mode,start,end,through,scope,kind,priorStart,priorEnd,markdown]);
  const hash=await crypto.subtle.digest('SHA-256',await new Blob([content]).arrayBuffer());
  const id='r-'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  return {id,mode,start,end,through,scope,comparison,markdown,demandIds,savedAt:new Date().toISOString()};
}
async function archiveReport(...args){return persistReportSnapshot(await createReportSnapshot(...args));
}
function snapshotBody(markdown){
  const out=[],lines=markdown.split('\n');
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(!line.trim())continue;
    const head=/^(#{1,5}) (.*)$/.exec(line);
    if(head){const level=Math.min(6,head[1].length+1);out.push('<h'+level+'>'+esc(head[2])+'</h'+level+'>');continue;}
    if(line.startsWith('|')&&/^\|[ :|-]+\|$/.test(lines[i+1]||'')){
      const cells=(s,tag)=>'<tr>'+s.slice(1,-1).split('|').map(v=>'<'+tag+'>'+esc(v.trim())+'</'+tag+'>').join('')+'</tr>';
      let table='<table><thead>'+cells(line,'th')+'</thead><tbody>';i++;
      while((lines[i+1]||'').startsWith('|'))table+=cells(lines[++i],'td');
      out.push('<div class="snapshot-table">'+table+'</tbody></table></div>');continue;
    }
    out.push('<p>'+esc(line).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')+'</p>');
  }
  return out.join('');
}
const historyModeLabels={day:'日报',week:'周报',standup:'日会'};
function snapshotComparisonText(record){
  if(record.mode==='standup')return record.sinceAt?'上次日会后 · '+assistantTime(record.sinceAt)+' 起':'首次日会 · 当日进展与待办';
  const c=record.comparison;
  if(!c?.start||!c.end)return '旧版未记录对比周期';
  return '对比（'+reportComparisonLabel({weekly:record.mode==='week'},c.kind)+'） '+reportDateRange(c.start,c.end);
}
function reportHistoryGroups(list){
  const groups=new Map();
  for(const record of list){
    const key=record.start+'/'+record.end;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(record);
  }
  return [...groups.values()];
}
function renderReportHistory(){
  const groups=reportHistoryGroups(archivedReports(historyReader.mode));
  const activeGroup=groups.find(group=>group.some(r=>r.id===historyReader.id));
  const active=activeGroup?.find(r=>r.id===historyReader.id);
  const timestamp=iso=>new Date(iso).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const period=r=>reportDateRange(r.start,r.end);
  const through=r=>r.through&&r.through!==r.end?' · 数据截至 '+r.through:'';
  const version=(r,group)=>'版本 '+(group.length-group.indexOf(r))+' / '+group.length;
  const visible=group=>historyReader.markedOnly?group.filter(r=>r.usedForBriefing):group;
  const entry=(r,group)=>'<button type="button" class="history-entry" data-history-open="'+esc(r.id)+'"><span><strong>'+esc(period(r))+'</strong><small>'+
    esc(snapshotComparisonText(r)+through(r))+'</small><small>'+esc([r.usedForBriefing?'用于汇报':'',version(r,group),r.scope,timestamp(r.savedAt)+' 归档'].filter(Boolean).join(' · '))+'</small></span><span>查看报告 ›</span></button>';
  const modes='<div class="seg">'+Object.entries(historyModeLabels).map(([key,label])=>'<button data-history-mode="'+key+'" aria-pressed="'+(historyReader.mode===key)+'" class="'+(historyReader.mode===key?'active':'')+'">'+label+'</button>').join('')+'</div>';
  const content=active?'<article class="pool snapshot-article"><div class="library-toolbar"><button class="outline" data-history-back>返回历史列表</button><div><button type="button" class="outline" data-history-mark aria-pressed="'+(active.usedForBriefing===true)+'">'+(active.usedForBriefing?'取消汇报标记':'标记为用于汇报')+'</button> <button class="primary" data-archive-copy>复制整份报告</button> <button class="outline" data-archive-download>下载 Markdown</button></div></div>'+
    '<p class="saved-meta">'+esc([historyModeLabels[active.mode]+' '+period(active)+through(active),snapshotComparisonText(active)].join(' · '))+'</p>'+
    '<p class="saved-meta">'+esc([version(active,activeGroup),active.scope,timestamp(active.savedAt)+' 归档',active.usedForBriefing?'用于汇报':''].filter(Boolean).join(' · '))+'</p>'+snapshotBody(active.markdown)+'</article>':
    '<section class="pool history-list"><header><h2>已归档'+historyModeLabels[historyReader.mode]+'</h2>'+modes+'<button class="outline" type="button" data-history-filter aria-pressed="'+historyReader.markedOnly+'">'+(historyReader.markedOnly?'显示全部版本':'仅看用于汇报')+'</button></header>'+
    (groups.some(group=>visible(group).length)?groups.map(group=>{
      const list=visible(group);if(!list.length)return '';
      return entry(list[0],group)+(list.length>1?'<details class="settings-notes"><summary>查看 '+esc(period(list[0]))+' 的其他 '+(list.length-1)+' 个版本</summary>'+list.slice(1).map(r=>entry(r,group)).join('')+'</details>':'');
    }).join(''):(historyReader.markedOnly?'<p>此类型尚无用于汇报的版本。</p>':'<p>尚无已归档的'+historyModeLabels[historyReader.mode]+'。保存后的报告可在这里按周期和版本查看。</p>'))+'</section>';
  $('#work-reports').innerHTML=reportLibraryNav()+content;
}
function downloadReportText(markdown,filename){
  const url=URL.createObjectURL(new Blob([markdown],{type:'text/markdown;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=filename+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function copyReportText(markdown){
  try{await navigator.clipboard.writeText(markdown);return true;}
  catch{
    openDialog(dhead('复制报告')+'<div class="dbody"><p>使用系统复制命令复制下方内容。</p><textarea id="report-copy-text" readonly aria-label="报告正文">'+esc(markdown)+'</textarea></div>');
    const input=$('#report-copy-text');input.focus();input.select();return false;
  }
}
document.addEventListener('click',async e=>{
  const version=e.target.closest('#report-current-version');
  if(version?.dataset.snapshotId){
    viewingReportHistory=true;historyReader.mode=workReportView.mode;historyReader.id=version.dataset.snapshotId;
    renderReportHistory();document.querySelector('[data-history-back]')?.focus();return;
  }
  const b=e.target.closest('[data-report-library],[data-history-mode],[data-history-open],[data-history-back],[data-history-filter],[data-history-mark],[data-archive-copy],[data-archive-download]');
  if(!b)return;
  const d=b.dataset;
  if(d.reportLibrary){viewingReportHistory=d.reportLibrary==='history';historyReader.mode=workReportView.mode;historyReader.id='';renderWorkReports();return;}
  if(d.historyMode){historyReader.mode=d.historyMode;historyReader.id='';}
  else if(b.hasAttribute('data-history-filter')){historyReader.markedOnly=!historyReader.markedOnly;historyReader.id='';}
  else if(d.historyOpen)historyReader.id=d.historyOpen;
  else if(b.hasAttribute('data-history-back'))historyReader.id='';
  else{
    const r=archivedReports(historyReader.mode).find(record=>record.id===historyReader.id);if(!r)return;
    if(b.hasAttribute('data-history-mark')){
      b.disabled=true;
      try{await setReportMark(r,!r.usedForBriefing);if(viewingReportHistory&&view.nav==='工作报告')renderReportHistory();}
      catch(err){b.disabled=false;toast(err.message);}
      return;
    }
    if(b.hasAttribute('data-archive-copy')){if(await copyReportText(r.markdown))toast('历史报告已复制');}
    else {
      const group=archivedReports(historyReader.mode).filter(s=>s.start===r.start&&s.end===r.end);
      downloadReportText(r.markdown,historyModeLabels[r.mode]+'-'+r.start+'-v'+(group.length-group.findIndex(s=>s.id===r.id)));
    }
    return;
  }
  renderReportHistory();
});
