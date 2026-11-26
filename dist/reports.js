'use strict';

const workReportView={mode:'day',date:'',scope:defaultExperimentScope,drafts:new Map()};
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
    lines.push({last:Date.parse(logs.at(-1).at),text:'AD-'+row.id+' '+row.title+'｜'+logs.map(l=>(period.weekly?activityDayFormat.format(new Date(l.at)).slice(5)+' ':'')+l.text).join('；')});
  }
  lines.sort((a,b)=>b.last-a.last);
  return {count:lines.length,changes,lines:lines.map(x=>x.text)};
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
        if(exclusionReason(calendars.get(groupKey),sample))continue;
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
        matrices.push({heading,readerKey:JSON.stringify([active.id,stage.start,stage.sid,g.controlSid,g.sid,g.name]),shortHeading:active.title+' · '+g.name+'（'+(g.sid||'—')+'）',html:groupTable(r,g,period),markdown:groupMarkdown(r,g,days)});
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

function createWorkReport(period,source,records,scopeFilter=defaultExperimentScope) {
  const included=scopeFilter==='全部'?records:records.filter(row=>{
    const {state}=reportDemandStatus(row,period.through);
    return matchesExperimentScope(row,scopeFilter,state)&&(state==='实验中'||hasLinkedExperiment(row));
  });
  const business=businessRange(source.records,period.through,period.days);
  const priorEnd=revDay(period.through,period.weekly?-7:-1);
  const prior=businessRange(source.records,priorEnd,period.days);

  const sections=[];
  const scope='经营数据来源：'+(typeof demoMode!=='undefined'&&demoMode?'模拟 Hive 分区':source.demo?'示例数据':'已导入经营日报')+'；日报覆盖 '+business.days+' / '+period.days+' 天。';
  const businessLines=[scope];
  if(business.days){
    const t=business.total;
    businessLines.push('广告收入 '+displayBusiness('revenue',t.revenue)+' 元，来自 '+displayBusiness('impressions',t.impressions)+' 次展示。');
    businessLines.push('展示 eCPM '+(t.ecpm==null?'—':displayBusiness('ecpm',t.ecpm)+' 元')+'。');
    if(business.days===period.days&&prior.days===period.days){
      businessLines.push('收入对比 '+prior.start+' 至 '+prior.end+'：'+compareBusiness('revenue',t.revenue,prior.total.revenue,true)+'。');
    }else{
      businessLines.push('对比期 '+prior.start+' 至 '+prior.end+' 覆盖 '+prior.days+' / '+period.days+' 天；周期数据不齐，暂无收入环比。');
    }
  }else businessLines.push('本期暂无经营日报。');
  sections.push({heading:'经营表现',lines:businessLines});
  const title='媒体商业化'+period.title+' · '+period.start+(period.weekly?' 至 '+period.end:'');
  const note=(scopeFilter==='全部'?'':'实验状态：'+scopeFilter+'（截至 '+period.through+'）。')+'统计时区：北京时间。实验统计仅含完整自然日，上线、干预和 SID 切换当天仅留档。'+(period.through<period.end?'｜本周进行中，数据截至 '+period.through:'');
  if(!period.weekly)return {title,note,sections,demandRows:dailyDemandRows(included,period.through)};
  const demands=reportDemandActivity(included,period);
  const experiments=reportExperiments(included,period);
  sections.push({heading:'需求进展',lines:demands.count?['本期 '+demands.count+' 条需求有变更，共 '+demands.changes+' 条记录。',...demands.lines]:['本期暂无需求变更记录。']});
  const expLines=[...experiments.observations,...experiments.recoveries];
  if(experiments.matrices.length)expLines.push('本期含 '+experiments.matrices.length+' 份分组指标对照表，见报告下方。');
  sections.push({heading:'实验观测与回收',lines:expLines.length?expLines:['本期暂无完整自然日实验观测或回收记录。']});
  if(experiments.differences.length)sections.push({heading:'实验双重差分（DID）',lines:[...experiments.differences,'计算口径：按配对观测日等权计算两组前后变化之差。因果解读依赖平行趋势假设。']});
  return {title,note,sections,matrices:experiments.matrices};
}

function workMarkdown(report){
  return ['# '+report.title,report.note,...(report.demandRows?['## 需求进展',dailyMarkdown(report.demandRows)]:[]),...report.sections.map(s=>'## '+s.heading+'\n\n'+s.lines.map(l=>'- '+l.replace(/\n/g,'\n  ')).join('\n')),...(report.matrices||[]).map(m=>'## '+m.heading+'\n\n'+m.markdown)].join('\n\n');
}

function currentWorkPeriod(){
  if(!workReportView.date)workReportView.date=reportToday();
  const p=workPeriod(workReportView.mode,workReportView.date);
  return {...p,key:p.key+'/'+workReportView.scope};
}
function generateWorkDraft(p){
  const draft=createWorkReport(p,revenueSource(),rows,workReportView.scope);
  draft.revision=workspaceState.revision;
  workReportView.drafts.set(p.key,draft);
  return draft;
}
const reportReader={period:'',section:'',demand:''};
function reportChapters(draft){
  const chapters=[];
  if(draft.demandRows)chapters.push({key:'demands',label:'需求进展',count:draft.demandRows.length,items:draft.demandRows});
  for(const section of draft.sections)chapters.push({key:'section-'+section.heading,label:section.heading,lines:section.lines});
  for(const matrix of draft.matrices||[])chapters.push({key:'group-'+matrix.readerKey,label:matrix.shortHeading||matrix.heading,matrix});
  return chapters;
}
function chapterBody(chapter){
  if(chapter.items){
    const items=chapter.items;
    if(!items.some(r=>String(r.id)===reportReader.demand))reportReader.demand='';
    const selector=items.length?'<label class="reader-demand">定位需求 <select id="reader-demand"><option value="">全部需求（'+items.length+'）</option>'+items.map(r=>'<option value="'+esc(r.id)+'" '+(String(r.id)===reportReader.demand?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>').join('')+'</select></label>':'';
    return selector+dailyTable(reportReader.demand?items.filter(r=>String(r.id)===reportReader.demand):items);
  }
  if(chapter.matrix)return chapter.matrix.html;
  return '<ul class="reader-lines">'+chapter.lines.map(l=>'<li>'+esc(l)+'</li>').join('')+'</ul>';
}
function renderWorkReports(){
  const p=currentWorkPeriod();
  let draft=workReportView.drafts.get(p.key);
  if(!draft||draft.revision!==workspaceState.revision)draft=generateWorkDraft(p);
  if(reportReader.period!==p.key){reportReader.period=p.key;reportReader.section='';reportReader.demand='';}
  const chapters=reportChapters(draft);
  const chapter=chapters.find(c=>c.key===reportReader.section)||chapters[0];
  reportReader.section=chapter.key;
  const option=(c,i)=>'<option value="'+i+'" '+(c===chapter?'selected':'')+'>'+esc(c.label)+'</option>';
  const entry=(c,i)=>'<button type="button" data-reader-index="'+i+'" '+(c===chapter?'aria-current="true"':'')+' title="'+esc(c.matrix?.heading||c.label)+'">'+esc(c.label)+(c.count!=null?'<small>'+c.count+'</small>':'')+'</button>';
  const nav=chapters.map((c,i)=>(c.matrix&&!chapters[i-1]?.matrix?'<h4>实验分组明细</h4>':'')+entry(c,i)).join('');
  $('#work-reports').innerHTML='<section class="pool report-settings"><div class="report-controls"><div class="seg">'+
    [['day','日报'],['week','周报']].map(([k,label])=>'<button data-report-mode="'+k+'" aria-pressed="'+(workReportView.mode===k)+'" class="'+(workReportView.mode===k?'active':'')+'">'+label+'</button>').join('')+
    '</div><label class="rev-date">'+(p.weekly?'选择周内日期':'报告日期')+' <input type="date" id="report-date" max="'+reportToday()+'" value="'+workReportView.date+'"></label>'+
    '<button type="button" class="outline" data-report-yesterday>最近完整日</button><span class="report-scope-label">实验状态</span>'+experimentScopeButtons('data-report-scope',workReportView.scope)+
    '<button class="outline" id="report-generate">刷新预览</button></div></section>'+
    '<div class="report-reader"><aside class="reader-nav"><h3>报告目录</h3><nav aria-label="报告目录">'+nav+'</nav></aside><section class="pool report-output">'+
    '<div class="report-heading"><div><h2>'+esc(draft.title)+'</h2><p>'+esc(draft.note)+'</p></div><div class="exp-actions"><button class="primary" id="report-copy">复制整份报告</button><button class="outline" id="report-download">'+icon('download')+'下载 Markdown</button></div></div>'+
    '<label class="report-jump">当前章节 <select id="report-jump">'+chapters.map(option).join('')+'</select></label>'+
    '<section class="report-part" id="reader-section"><h3 tabindex="-1">'+esc(chapter.label)+'</h3>'+chapterBody(chapter)+'</section></section></div>';
}
function selectReportChapter(index,focus){
  const p=currentWorkPeriod(),chapter=reportChapters(workReportView.drafts.get(p.key))[index];
  if(!chapter)return;
  reportReader.section=chapter.key;renderWorkReports();
  if(focus)document.querySelector(focus)?.focus({preventScroll:true});
}
document.addEventListener('change',e=>{
  if(e.target.id==='report-jump'){selectReportChapter(Number(e.target.value),'#report-jump');return;}
  if(e.target.id==='reader-demand'){reportReader.demand=e.target.value;renderWorkReports();document.getElementById('reader-demand')?.focus({preventScroll:true});return;}
  if(e.target.id!=='report-date')return;
  if(!e.target.value || !e.target.validity.valid){e.target.value=workReportView.date;return;}
  workReportView.date=e.target.value;renderWorkReports();
});
document.addEventListener('click',async e=>{
  const entry=e.target.closest('[data-reader-index]');
  if(entry){selectReportChapter(Number(entry.dataset.readerIndex),'[data-reader-index="'+entry.dataset.readerIndex+'"]');return;}
  if(e.target.closest('[data-report-yesterday]')){
    workReportView.mode='day';workReportView.date=revDay(reportToday(),-1);renderWorkReports();document.querySelector('[data-report-yesterday]').focus({preventScroll:true});return;
  }
  const b=e.target.closest('[data-report-scope],[data-report-mode],#report-generate,#report-copy,#report-download');
  if(!b)return;
  if(b.dataset.reportScope){
    workReportView.scope=b.dataset.reportScope;
    renderWorkReports();document.querySelector('[data-report-scope="'+workReportView.scope+'"]').focus({preventScroll:true});return;
  }
  if(b.dataset.reportMode){workReportView.mode=b.dataset.reportMode;renderWorkReports();return;}
  const period=currentWorkPeriod();
  if(b.id==='report-generate'){
    generateWorkDraft(period);renderWorkReports();return;
  }
  const draft=workReportView.drafts.get(period.key);
  if(!draft)return;
  const markdown=workMarkdown(draft);
  if(b.id==='report-copy'){
    try{await navigator.clipboard.writeText(markdown);toast('报告已复制');}
    catch{
      openDialog(dhead('复制报告')+'<div class="dbody"><p>使用系统复制命令复制下方内容。</p><textarea id="report-copy-text" readonly aria-label="报告正文">'+esc(markdown)+'</textarea></div>');
      const input=$('#report-copy-text');input.focus();input.select();
    }
  }else if(b.id==='report-download'){
    const url=URL.createObjectURL(new Blob([markdown+'\n'],{type:'text/markdown;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='媒体商业化'+period.title+'-'+period.start+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
});
