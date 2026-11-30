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
  const included=records.filter(row=>{
    const {state}=reportDemandStatus(row,period.through);
    return matchesExperimentScope(row,scopeFilter,state)&&(state==='实验中'||hasLinkedExperiment(row));
  });
  const business=businessRange(source.records,period.through,period.days);
  const priorEnd=revDay(period.through,period.weekly?-7:-1);
  const prior=businessRange(source.records,priorEnd,period.days);

  const sections=[];
  const scope='经营数据来源：'+revenueSourceLabel(source)+'；日报覆盖 '+business.days+' / '+period.days+' 天。';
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
  }else if(source.records.length||source.demo)businessLines.push('本期暂无经营日报。');
  sections.push({heading:'经营表现',lines:businessLines});
  const title='媒体商业化'+period.title+' · '+period.start+(period.weekly?' 至 '+period.end:'');
  const note=(scopeFilter==='全部'?'':'实验数据范围：'+scopeFilter+'（截至 '+period.through+'）。')+'统计时区：北京时间。实验统计仅含完整自然日，上线、干预和 SID 切换当天仅留档。'+(period.through<period.end?'｜本周进行中，数据截至 '+period.through:'');
  if(!period.weekly)return {title,note,sections,demandRows:dailyDemandRows(records,period.through,new Set(included))};
  const demands=reportDemandActivity(records,period);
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
    if(reportReader.demand&&!items.some(r=>String(r.id)===reportReader.demand)){
      const row=rows.find(r=>String(r.id)===reportReader.demand);
      if(row&&!row.archived)return '<p>「'+esc(row.title)+'」当天暂无可展示的进展。填写后即可纳入日报。</p><button class="outline" data-progress-edit="'+esc(row.id)+'">填写当日进展</button> <button class="outline" data-all-progress>查看全部需求进展</button>';
      reportReader.demand='';
    }
    const selector=items.length?'<label class="reader-demand">定位需求 <select id="reader-demand"><option value="">全部需求（'+items.length+'）</option>'+items.map(r=>'<option value="'+esc(r.id)+'" '+(String(r.id)===reportReader.demand?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>').join('')+'</select></label>':'';
    return selector+dailyTable(reportReader.demand?items.filter(r=>String(r.id)===reportReader.demand):items);
  }
  if(chapter.matrix)return chapter.matrix.html;
  return '<ul class="reader-lines">'+chapter.lines.map(l=>'<li>'+esc(l)+'</li>').join('')+'</ul>';
}
function renderWorkReports(){
  if(viewingReportHistory){renderReportHistory();return;}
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
  $('#work-reports').innerHTML=reportLibraryNav()+'<section class="pool report-settings"><div class="report-controls"><div class="seg">'+
    [['day','日报'],['week','周报']].map(([k,label])=>'<button data-report-mode="'+k+'" aria-pressed="'+(workReportView.mode===k)+'" class="'+(workReportView.mode===k?'active':'')+'">'+label+'</button>').join('')+
    '</div><label class="rev-date">'+(p.weekly?'选择周内日期':'报告日期')+' <input type="date" id="report-date" max="'+reportToday()+'" value="'+workReportView.date+'"></label>'+
    '<button type="button" class="outline" data-report-yesterday>最近完整日</button><span class="report-scope-label">实验数据范围</span>'+experimentScopeButtons('data-report-scope',workReportView.scope)+
    '<button class="outline" id="report-generate">刷新预览</button></div></section>'+
    '<div class="report-reader"><aside class="reader-nav"><h3>报告目录</h3><nav aria-label="报告目录">'+nav+'</nav></aside><section class="pool report-output">'+
    '<div class="report-heading"><div><h2>'+esc(draft.title)+'</h2><p>'+esc(draft.note)+'</p></div><div class="exp-actions"><button type="button" class="outline" id="report-archive">存入历史</button><button class="primary" id="report-copy">复制整份报告</button><button class="outline" id="report-download">'+icon('download')+'下载 Markdown</button></div></div>'+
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
  if(e.target.closest('[data-all-progress]')){reportReader.demand='';renderWorkReports();return;}
  const entry=e.target.closest('[data-reader-index]');
  if(entry){selectReportChapter(Number(entry.dataset.readerIndex),'[data-reader-index="'+entry.dataset.readerIndex+'"]');return;}
  if(e.target.closest('[data-report-yesterday]')){
    workReportView.mode='day';workReportView.date=revDay(reportToday(),-1);renderWorkReports();document.querySelector('[data-report-yesterday]').focus({preventScroll:true});return;
  }
  const b=e.target.closest('[data-report-scope],[data-report-mode],#report-generate,#report-archive,#report-copy,#report-download');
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
  const mode=workReportView.mode,scope=workReportView.scope;
  let action='';
  if(b.id==='report-copy'){
    if(!await copyReportText(markdown))return;
    action='已复制';
  }else if(b.id==='report-download'){
    downloadReportText(markdown,'媒体商业化'+period.title+'-'+period.start);action='已下载';
  }
  b.disabled=true;
  try{
    const added=await archiveReport(period,mode,scope,markdown);
    toast(action?'报告'+action+'，已存入历史':added?'报告已存入历史':'相同版本已在历史中');
  }catch(error){toast((action?'报告'+action+'，归档失败：':'归档失败：')+error.message);}
  finally{b.disabled=false;}
});
const historyReader={mode:'day',id:''};
let viewingReportHistory=false;
function archivedReports(mode){
  return [...databaseRecords('reportHistory')].filter(r=>r.mode===mode).sort((a,b)=>b.start.localeCompare(a.start)||b.savedAt.localeCompare(a.savedAt));
}
function reportLibraryNav(){
  return '<div class="library-nav" role="group" aria-label="工作报告视图">'+
    [['live','报告预览'],['history','报告历史']].map(([key,label])=>'<button type="button" data-report-library="'+key+'" aria-pressed="'+(viewingReportHistory===(key==='history'))+'">'+label+'</button>').join('')+'</div>';
}
async function archiveReport(period,mode,scope,markdown){
  const all=databaseRecords('reportHistory');
  if(all.some(r=>r.mode===mode&&r.start===period.start&&r.end===period.end&&r.scope===scope&&r.markdown===markdown))return false;
  const record={id:crypto.randomUUID(),mode,start:period.start,end:period.end,scope,markdown,savedAt:new Date().toISOString()};
  await writeCollections({reportHistory:[...all,record]});return true;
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
function renderReportHistory(){
  const list=archivedReports(historyReader.mode),active=list.find(r=>r.id===historyReader.id);
  const timestamp=iso=>new Date(iso).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const period=r=>r.start+(r.mode==='week'?' 至 '+r.end:'');
  const modes='<div class="seg">'+[['day','日报'],['week','周报']].map(([key,label])=>'<button data-history-mode="'+key+'" aria-pressed="'+(historyReader.mode===key)+'" class="'+(historyReader.mode===key?'active':'')+'">'+label+'</button>').join('')+'</div>';
  const content=active?'<article class="pool snapshot-article"><div class="library-toolbar"><button class="outline" data-history-back>返回历史列表</button><div><button class="primary" data-archive-copy>复制整份报告</button> <button class="outline" data-archive-download>下载 Markdown</button></div></div><p class="saved-meta">归档于 '+esc(timestamp(active.savedAt))+' · '+esc(active.scope)+'</p>'+snapshotBody(active.markdown)+'</article>':
    '<section class="pool history-list"><header><h2>已归档'+(historyReader.mode==='day'?'日报':'周报')+'</h2>'+modes+'</header>'+
    (list.length?list.map(r=>'<button class="history-entry" data-history-open="'+esc(r.id)+'"><span><strong>'+esc(period(r))+'</strong><small>'+esc(r.scope)+' · '+esc(timestamp(r.savedAt))+' 归档</small></span><span>查看报告 ›</span></button>').join(''):
    '<p>还没有归档的'+(historyReader.mode==='day'?'日报':'周报')+'。在报告预览中选择日期，点击「存入历史」即可保留当时的版本。</p>')+'</section>';
  $('#work-reports').innerHTML=reportLibraryNav()+content;
}
function downloadReportText(markdown,filename){
  const url=URL.createObjectURL(new Blob([markdown+'\n'],{type:'text/markdown;charset=utf-8'}));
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
  const b=e.target.closest('[data-report-library],[data-history-mode],[data-history-open],[data-history-back],[data-archive-copy],[data-archive-download]');
  if(!b)return;
  const d=b.dataset;
  if(d.reportLibrary){viewingReportHistory=d.reportLibrary==='history';historyReader.mode=workReportView.mode;historyReader.id='';renderWorkReports();return;}
  if(d.historyMode){historyReader.mode=d.historyMode;historyReader.id='';}
  else if(d.historyOpen)historyReader.id=d.historyOpen;
  else if(b.hasAttribute('data-history-back'))historyReader.id='';
  else{
    const r=archivedReports(historyReader.mode).find(record=>record.id===historyReader.id);if(!r)return;
    if(b.hasAttribute('data-archive-copy')){if(await copyReportText(r.markdown))toast('历史报告已复制');}
    else downloadReportText(r.markdown,(r.mode==='week'?'周报':'日报')+'-'+r.start);
    return;
  }
  renderReportHistory();
});
