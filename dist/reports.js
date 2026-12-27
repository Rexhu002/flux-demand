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
    lines.push({id:row.id,title:row.title,state:reportDemandStatus(row,period.through).state,logs:logs.map(l=>period.weekly&&l.text.startsWith('放量检查 · ')?'历史决定 · '+activityDayFormat.format(new Date(l.at))+' · '+l.text:l.text),last:Date.parse(logs.at(-1).at),text:'AD-'+row.id+' '+row.title+'｜'+logs.map(l=>(period.weekly?activityDayFormat.format(new Date(l.at)).slice(5)+' ':'')+l.text).join('；')});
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
      const r={...stage,id:active.id,title:active.title},profile=demandProfile(stage);
      const prefix=(stage.sid || active.segmentHistory?.length)?segmentLabel(stage)+'｜':'';
      const cutoff=stage.closed && stage.closed<period.through?stage.closed:period.through;
      const linked=sidSpendReadings(r,cutoff);
      if(stage.expStartMode==='inherit')observations.push(prefix+'AD-'+r.id+' '+carryExplanation(stage));
      const pendingDay=[cutoff,experimentCalendar(r).last,r.expEnd||'9999'].sort()[0];
      observations.push(...sidSpendLines(linked&&{...linked,pending:inside(pendingDay)?linked.pending:'',readings:linked.readings.filter(item=>inside(item.date)&&!item.metrics)}).map(line=>prefix+'AD-'+r.id+' '+line));
      const groups=new Map(), calendars=new Map();
      for(const sample of dailyRollups(r,r.dailyMeasurements||[])){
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
        observations.push(prefix+'AD-'+r.id+' '+last.experimentId+'｜'+(linked&&!linked.uniquePair?'整段汇总 · ':'')+(last.metric===profile.metricLabel?'主指标 · ':'辅助指标 · ')+last.metric+'，'+last.date+' 对照组 '+last.control+unit+'，实验组 '+last.treatment+unit+'，相对变化 '+relativeChange(last)+'。'+(period.weekly?' 本期观测 '+days.size+' 天。':'')+' 来源：'+last.source+'。');
      }
      for(const g of linked?.groups||r.metricGroups||[]){
        const days=groupDays(r,g,period);
        if(!days.length)continue;
        const heading=active.title+' · '+segmentLabel(stage)+' · '+g.name;
        const periodData=periodMetrics(g,days),focus=workMetric(r,g,days,periodData);
        const {reading}=focus,{actual,traffic}=periodData;
        const split=actual||validAssignmentPlan(traffic)?(actual?'实际入组量':'计划分流')+' '+traffic.map(v=>groupNumber(v,actual?'':'%')).join(' / '):'计划流量待确认';
        const weights=periodData.review?.block&&reading.basis!==periodData.basis?split+'，'+periodData.basis:split;
        observations.push(heading+'（'+(g.controlSid||'—')+' / '+(g.sid||'—')+'）｜主指标 '+reading.metric+' · '+focus.comparison+'（'+reading.basis+'）。'+reading.start+' 至 '+reading.date+'，'+reading.kind+'。对照 / 实验：'+groupNumber(reading.control,reading.unit)+' / '+groupNumber(reading.treatment,reading.unit)+'（'+(['cost','imp','click','deep'].includes(profile.primary_metric)?'实际日均':'期间比率')+'），'+weights+'。');
        const visible=reportGroupAt(g,period.through);
        matrices.push({heading,demandId:active.id,summary:g.name+' · '+focus.headline,readerKey:JSON.stringify([active.id,stage.start,stage.sid,g.controlSid,g.sid,g.name]),shortHeading:active.title+' · '+g.name+'（'+(g.sid||'—')+'）',html:groupTable(r,visible,period),markdown:groupMarkdown(r,visible,days)});
      }
      for(const stored of r.didWindows||[]){
        const config=resolveDidWindow(r,stored,cutoff);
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
  const lines=['经营数据来源 · '+revenueSourceLabel(source)+' · '+coverage.basis];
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

function createWorkReport(period,source,records,scopeFilter=defaultExperimentScope,previous=new Map(),carry=new Set()) {
  records=records.filter(row=>row.visibility!=='private');
  const included=records.filter(row=>{
    const {state}=reportDemandStatus(row,period.through);
    return matchesExperimentScope(row,scopeFilter,state)&&(state==='实验中'||hasLinkedExperiment(row));
  });
  const comparison=reportComparison(period,period.comparison?.kind,period.comparison?.end);
  const sections=[{heading:'经营表现',lines:reportBusinessLines(source,period,comparison)}];
  const title='媒体商业化'+period.title+' · '+period.start+(period.weekly?' 至 '+period.end:'');
  const note='周期对比 · 本期 '+reportDateRange(period.start,period.through)+'，对比期（'+reportComparisonLabel(period,comparison.kind)+'）'+
    reportDateRange(comparison.start,comparison.end)+'。'+(scopeFilter==='全部'?'':'自动纳入的实验：'+scopeFilter+'（截至 '+period.through+'）。')+'统计时区：北京时间。实验统计仅含完整自然日，上线和 SID 切换当天仅留档；DID 另排除干预当天。'+(period.through<period.end?'｜本周进行中，数据及引用跟进截至 '+period.through:'');
  const demands=reportDemandActivity(records,period);
  const priorDemands=reportDemandActivity(records,{start:comparison.start,through:comparison.end,weekly:period.weekly});
  const changeCounts=activity=>'有更新记录的需求 '+activity.count+' 条，变更记录 '+activity.changes+' 条。';
  const activityComparison={heading:'需求进展对比',lines:demands.count||priorDemands.count?[
    '本期 '+reportDateRange(period.start,period.through)+' · '+changeCounts(demands),
    '对比期 '+reportDateRange(comparison.start,comparison.end)+' · '+changeCounts(priorDemands)
  ]:['两期均无工作台需求变更记录。']};
  if(!period.weekly){
    const items=dailyDemandRows(records,period.through,new Set(included));
    return {title,note,sections:[...sections,activityComparison],demandRows:items.sort((a,b)=>Number(b.focus)-Number(a.focus))};
  }
  const activity=new Map(demands.entries.map(item=>[item.id,item]));
  const tracking=new Set(included),weeklyItems=[],skipped=[],matrices=[];
  const reportOrder=globalThis.FlowPreferences?.reportOrder();
  for(const row of records){
    const progress=(row.dailyProgress||[]).filter(n=>n.date<=period.through).sort((a,b)=>b.date.localeCompare(a.date));
    const current=progress.filter(n=>n.date>=period.start);
    const prior=progress.find(n=>n.date<period.start&&n.decision);
    const evidence=tracking.has(row)?reportExperiments([row],period):null;
    const details=evidence?.matrices||[];
    const findings=evidence?[...evidence.observations,...evidence.recoveries,...evidence.differences]:[];
    const changes=activity.get(row.id);
    const note=weekNoteAt(readWeekNote(row,period.start),period.through,period.through<period.end&&period.through<reportToday());
    const refs=typeof demandReferences==='function'?demandReferences(row).map(ref=>referenceAt(ref,period.through)).filter(ref=>ref&&referenceWeek(ref,period)):[];
    if(!refs.length&&!note&&!carry.has(row.id)&&!changes&&!current.length&&!findings.length&&!details.length)continue;
    const state=reportDemandStatus(row,period.through).state;
    const logs=changes?.logs.filter(l=>!l.startsWith('填写需求日报 '))||[];
    const lines=['状态　'+state,'上次判断　'+(previous.get(row.id)||(prior?prior.date+' 进展 · '+prior.decision:'此前未记录判断'))];
    for(const n of current)if(n.progress||n.plan||n.design)lines.push(n.date+'　'+[n.progress,n.plan,n.design].filter(Boolean).join(' · '));
    const suggested=current.find(n=>n.decision)?.decision||'';
    const conclusion=weekConclusion(note,suggested);
    lines.splice(1,0,'本周判断与下一步　'+(conclusion||'待负责人补充'));
    lines.splice(2,0,...refs.map(ref=>'引用记录　'+referenceText(ref)));
    // A deliberate quote owns the briefing. Keep other calculations available for inspection only.
    // A project note points at independent analysis. A gap in the workspace
    // observations does not mean that the cited Skill failed to return data.
    if(!refs.length&&weekSources(note).length)for(const [i,line] of findings.entries())findings[i]='工作区观测 · '+line;
    lines.push(...logs,...(refs.length?[]:findings));
    const supplemental=refs.length&&(findings.length||details.length)?{findings,details}:null;
    const latest=refs.length?refs.reduce((a,b)=>a.at>b.at?a:b):null;
    const citation=latest?[latest.source==='external'?'外部取数':'工作区',referenceHeadline(latest)].join(' · '):'';
    const item={id:row.id,title:row.title,state,archived:row.archived,week:period.start,refs,note,suggested,lines,supplemental,details:refs.length?[]:details,progressLines:[...logs,...(refs.length?[]:findings)],summary:conclusion||citation||details[0]?.summary||logs.at(-1)||''};
    if(reportOrder)item.reportOrder=reportOrder;
    if(note?.hidden)skipped.push(item);
    else{weeklyItems.push(item);matrices.push(...item.details);}
  }
  weeklyItems.sort((a,b)=>Number(!!b.note?.pinned)-Number(!!a.note?.pinned));
  return {title,note,weeklyItems,skipped,sections:[...sections,activityComparison],matrices};
}
function weekNoteKey(id,week){
  return 'flowdesk-week-note/'+companyId+'/'+week+'/'+id+(demoMode?'/demo':'');
}
function readWeekNote(row,week){
  if(typeof browserReportStorage==='function'&&browserReportStorage()){
    const raw=localStorage.getItem(weekNoteKey(row.id,week));
    if(raw)return JSON.parse(raw);
  }
  return row.weeklyNotes?.[week]||null;
}
function weekNoteAt(note,through,requireDate=false){
  if(!note)return null;
  return [...(note.previous||[]),note].findLast(n=>n.updatedAt?activityDayFormat.format(new Date(n.updatedAt))<=through:!requireDate)||null;
}
function weekScratchKey(id,week){
  return weekNoteKey(id,week)+'/draft/'+encodeURIComponent(workspaceState.access?.preferenceOwner||'current');
}
// Scope unsaved notes exactly like the editor, including company, week and user.
const weekScratchMemory=new Map();
let exportingWeek=false;
function readWeekScratch(key){
  if(weekScratchMemory.has(key))return weekScratchMemory.get(key);
  if(!workspaceState.access?.preferenceOwner)return null;
  try{return JSON.parse(sessionStorage.getItem(key));}catch{return null;}
}
function clearWeekScratch(key){
  weekScratchMemory.delete(key);
  try{sessionStorage.removeItem(key);}catch{}
}
function writeWeekScratch(key,entry){
  weekScratchMemory.set(key,entry);
  if(!workspaceState.access?.preferenceOwner)return false;
  try{sessionStorage.setItem(key,JSON.stringify(entry));return true;}catch{return false;}
}
function finishWeekSave(key,submitted,stored){
  const latest=readWeekScratch(key);
  if(!latest)return;
  if(JSON.stringify(latest)===JSON.stringify(submitted))clearWeekScratch(key);
  else if(latest.base===submitted.base)writeWeekScratch(key,{...latest,base:JSON.stringify(stored)});
}
function pendingWeekNotes(draft,id){
  const items=[...(draft?.weeklyItems||[]),...(draft?.skipped||[])];
  return items.filter(item=>id==null||String(item.id)===String(id)).flatMap(item=>{
    const key=weekScratchKey(item.id,item.week),entry=readWeekScratch(key);
    return entry?[{item,key,entry}]:[];
  });
}
function showWeekChanges(){
  if(workReportView.mode!=='week'||viewingReportHistory)return;
  const draft=workReportView.drafts.get(currentWorkPeriod().key);
  const count=pendingWeekNotes(draft).length;
  const afterCutoff=currentWorkPeriod().through<reportToday();
  const notice=$('#week-changes');
  if(!notice)return;
  notice.hidden=!count;
  notice.textContent=count?'有 '+count+' 条未保存修改 · '+(afterCutoff?'截止日之后的修改不计入此版本':'整份复制或下载会先保存，单条复制仅复制草稿'):'';
  const copy=$('#report-copy'),download=$('#report-download');
  if(copy)copy.textContent=count&&!afterCutoff?'保存并复制图文':'复制图文';
  if(download)download.innerHTML=icon('download')+(count&&!afterCutoff?'保存并下载 Markdown':'下载 Markdown');
}
async function prepareWeekOutput(p,draft,id){
  if(!p.weekly||!draft)return draft;
  const pending=pendingWeekNotes(draft,id);
  if(!pending.length)return draft;
  if(exportingWeek||document.querySelector('form[data-week-note][data-saving="1"]')){
    toast('正在保存周报，请稍后再试');return null;
  }
  if(p.through<reportToday()){
    if(!confirm('修改时间晚于汇报截止日 '+p.through+'，本次输出只包含截止日当时的记录。继续使用该版本？草稿会保留。'))return null;
    return draft;
  }
  const company=companyId;
  const current=()=>company===companyId&&view.nav==='工作报告'&&!viewingReportHistory&&currentWorkPeriod().key===p.key;
  exportingWeek=true;
  try{
    for(const {item,key,entry} of pending){
      if(!current())return null;
      if(JSON.stringify(readWeekScratch(key))!==JSON.stringify(entry))throw Error('编辑内容已变化，请再次确认');
      const stored=await persistWeekNote(item.id,item.week,entry.base,entry.fields);
      workReportView.drafts.clear();
      finishWeekSave(key,entry,stored);
    }
    if(!current())return null;
    renderWorkReports();
    const next=workReportView.drafts.get(p.key);
    if(!next||pendingWeekNotes(next,id).length)throw Error('还有新的修改，请再次确认');
    return next;
  }catch(error){
    if(current()){renderWorkReports();toast('未输出周报 · '+error.message);}
    return null;
  }finally{exportingWeek=false;}
}
// Weekly editions store only a versioned path to the human record. The
// receipt and its payload are resolved separately after authorization.
function weekSources(note){
  return (Array.isArray(note?.analysisLinks)?note.analysisLinks:[]).filter(n=>n&&
    typeof n.id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(n.id)&&Number.isSafeInteger(n.version)&&
    n.version>0&&['decision','action'].includes(n.kind));
}
function weekSourceLabel(n,links){
  const same=links.filter(x=>x.kind===n.kind);
  const number=same.length>1?' '+(same.indexOf(n)+1):'';
  return (n.kind==='decision'?'决定':'下一步')+number+' · v'+n.version;
}
function weekSourceLinks(item,markdown=false){
  return weekSources(item.note).map((n,_,links)=>{
    const href='#projects/'+item.id+'/memory/'+n.id+'/v'+n.version;
    const name='核对'+weekSourceLabel(n,links);
    return markdown?'['+name+']('+href+')':'<a class="v-link" href="'+esc(href)+'">'+esc(name)+'</a>';
  });
}
// Only recheck decisions actually cited by this edition. The notice never
// enters the report model, its saved Markdown, clipboard or download.
let weekChecks;
function watchWeekCorrections(ids){
  const enabled=()=>workspaceState.access?.historyCorrections===true&&!demoMode&&!!workspaceState.access.managementRole;
  if(!enabled()||!ids?.length)return;
  const root=$('#work-reports'),projects=new Set(ids.map(String)),refs=new Map();
  const eligible=()=>new Set(rows.filter(row=>row.state==='已结束'&&!row.archived&&ProjectHistory.shared(row)).map(r=>String(r.id)));
  const closed=eligible();
  for(const a of root.querySelectorAll('.snapshot-article a[href^="#projects/"], .va-source a[href^="#projects/"]')){
    const ref=reportMemoryCitation('['+a.textContent+']('+a.getAttribute('href')+')');
    if(!ref?.label.startsWith('核对决定'))continue;
    const [,id,,thread,v]=ref.href.split('/'),version=Number(v.slice(1));
    if(!projects.has(id)||!closed.has(id)||!Number.isSafeInteger(version))continue;
    refs.set(ref.href,{link:{id,thread,version},label:ref.label.slice(2)});
  }
  if(!refs.size)return;
  const watched=new Set(Array.from(refs.values(),r=>r.link.id));
  const host=document.createElement('div'),key=ProjectSpace.userKey();
  host.dataset.weekCorrections='';host.setAttribute('role','status');
  root.querySelector('#reader-section h3, .snapshot-article .saved-meta + .saved-meta').after(host);
  weekChecks=new AbortController();
  const {signal}=weekChecks;
  const current=()=>!signal.aborted&&host.isConnected&&view.nav==='工作报告'&&!document.hidden&&enabled()&&key===ProjectSpace.userKey();
  const labels={pending:'结项依据已订正，待复核',reviewed:'订正后已维持原决定',withdrawn:'原决定已撤回',changed:'原决定已更新'};
  let request,timer,rendered='';
  const reset=()=>{host.replaceChildren();host.className='';rendered='';};
  const clear=()=>{clearTimeout(timer);request?.abort();reset();};
  const resume=()=>{clear();if(current())timer=setTimeout(read,85);};
  async function read(){
    if(!current()){clear();return;}
    // Check grants again while the edition stays open, even if the change
    // came from another account. Inactive reports never keep polling.
    request?.abort();clearTimeout(timer);timer=setTimeout(read,60000);
    const attempt=request=new AbortController();
    const allowed=eligible(),links=Array.from(refs.values(),r=>r.link).filter(r=>allowed.has(r.id)),states=new Map();
    try{
      for(let i=0;i<links.length;i+=24){
        const params=new URLSearchParams({company:companyId,view:'corrections',links:JSON.stringify(links.slice(i,i+24))});
        const res=await fetch('/api/project-memory?'+params,{cache:'no-store',credentials:'same-origin',signal:attempt.signal});
        if(attempt.signal.aborted)return;
        if(!current()||[401,403,404].includes(res.status)){clear();return;}
        if(!res.ok)throw Error();
        const body=await res.json();
        if(attempt.signal.aborted)return;
        if(!current()||body.enabled!==true){clear();return;}
        for(const r of body.items){
          const href='#projects/'+r.id+'/memory/'+r.thread+'/v'+r.version;
          if(refs.has(href)&&Object.hasOwn(labels,r.state))states.set(href,r.state);
        }
      }
    }catch{
      if(attempt.signal.aborted)return;
      reset();
      if(!current())return;
      host.className='va-source';
      host.innerHTML='暂时无法核对结项依据 <button type="button" class="v-link">重试</button>';
      host.querySelector('button').onclick=read;
      return;
    }
    const visible=eligible(),items=[];
    for(const [href,{link,label}] of refs){
      const state=states.get(href);
      if(!state||!visible.has(link.id))continue;
      const url=ProjectCorrections.route({...link,demandId:link.id});
      items.push('<a class="v-link" href="'+esc(url)+'">'+esc('AD-'+link.id+' · '+label+' · '+labels[state])+'</a>');
    }
    if(!items.length){reset();return;}
    host.className='va-source'+([...states.values()].some(s=>s!=='reviewed')?' review-warning':'');
    const heading='最新核对（不写入周报）';
    const html=items.length>3?'<details><summary>'+heading+' · '+items.length+' 条</summary><div class="va-source">'+items.join('')+'</div></details>':
      '<strong>'+heading+'</strong>'+items.join('');
    if(rendered!==html)host.innerHTML=rendered=html;
  }
  signal.addEventListener('abort',clear,{once:true});
  document.addEventListener('visibilitychange',resume,{signal});
  document.addEventListener('project-memory-changed',e=>{
    if(e.detail?.key===key&&watched.has(String(e.detail.id)))resume();
  },{signal});
  window.addEventListener('pagehide',clear,{signal});
  window.addEventListener('pageshow',e=>{if(e.persisted)read();},{signal});
  resume();
}
// A draft written before another person published a source has never
// opted out of that source. Preserve it when rebasing, unlike a known removal.
function weekSourceChoices(note,fields,base){
  const keep=weekSources(fields);
  let prior;
  try{prior=weekSources(JSON.parse(base));}catch{prior=[];}
  const has=(list,n)=>list.some(k=>k.id===n.id&&k.version===n.version);
  return weekSources(note).map((n,_,links)=>'<label><input type="checkbox" data-week-source="'+esc(JSON.stringify(n))+'" '+
    (has(keep,n)||!has(prior,n)?'checked':'')+'>'+esc(weekSourceLabel(n,links))+'</label>').join('');
}
function weekEditor(item){
  const key=weekScratchKey(item.id,item.week),note=readWeekNote(rows.find(r=>r.id===item.id)||{},item.week);
  const draft=readWeekScratch(key);
  const fields=draft?.fields||note||{},base=draft?.base??JSON.stringify(note);
  const conflict=draft&&base!==JSON.stringify(note)&&!sameWeekFields(fields,note);
  const sources=weekSourceChoices(note,fields,base);
  const latest=note?[note.judgment,note.nextStep&&'下一步：'+note.nextStep,note.pinned&&'置顶',note.hidden&&'本周略过'].filter(Boolean).join(' · '):'';
  return '<details class="week-editor" '+(draft?'open':'')+'><summary>编辑本周判断与下一步</summary>'+
    '<form data-week-note="'+item.id+'" data-week="'+esc(item.week)+'" data-base="'+esc(base)+'">'+
    (conflict?'<div data-week-conflict><p role="alert">已保存的周报有变化，请核对后调整下方草稿。最新记录为「'+esc(latest||'空')+'」。</p><button type="button" class="outline" data-week-rebase="'+esc(JSON.stringify(note))+'">已核对，继续编辑草稿</button></div>':'')+
    '<label>本周判断<textarea name="judgment" maxlength="2000" rows="2" placeholder="'+esc(item.suggested||'填写本周结论')+'">'+esc(fields.judgment||'')+'</textarea></label>'+
    '<label>下一步<textarea name="nextStep" maxlength="2000" rows="2" placeholder="写下动作、负责人或复核日期">'+esc(fields.nextStep||'')+'</textarea></label>'+
    (sources?'<div class="week-controls">保留手记链接 '+sources+'</div>':'')+
    '<div class="week-controls"><label><input type="checkbox" name="pinned" '+(fields.pinned?'checked':'')+'>置顶</label>'+
    '<label><input type="checkbox" name="hiddenItem" '+(fields.hidden?'checked':'')+'>本周略过</label>'+
    '<button type="submit" class="primary">保存周报修改</button><button type="button" data-week-reset class="outline" '+(draft?'':'hidden')+'>撤销未保存修改</button>'+
    '<button type="button" data-week-review class="outline" hidden>保留草稿并核对最新记录</button><span role="status">'+(draft?'有未保存的修改':'')+'</span></div></form></details>';
}
function weekFormValue(form){
  const e=form.elements;
  const links=Array.from(form.querySelectorAll?.('[data-week-source]:checked')||[],el=>JSON.parse(el.dataset.weekSource));
  return {judgment:e.judgment.value.trim(),nextStep:e.nextStep.value.trim(),pinned:e.pinned.checked,hidden:e.hiddenItem.checked,
    ...(links.length?{analysisLinks:links}:{})};
}
document.addEventListener('input',event=>{
  const form=event.target.form;
  if(!form?.dataset.weekNote)return;
  form.querySelector('[data-week-reset]').hidden=false;
  const status=form.querySelector('[role=status]');
  const key=weekScratchKey(form.dataset.weekNote,form.dataset.week);
  const entry={base:form.dataset.base,fields:weekFormValue(form)};
  const changed=!weekScratchMemory.has(key);
  const retained=writeWeekScratch(key,entry);
  if(changed)showWeekChanges();
  status.textContent=retained?'草稿保留在本标签页，保存后写入周报':'草稿仅保留在当前页面，刷新前请保存';
});
document.addEventListener('click',event=>{
  const rebase=event.target.closest('[data-week-rebase]');
  if(rebase){
    const form=rebase.form;
    if(exportingWeek||form.dataset.saving)return;
    const key=weekScratchKey(form.dataset.weekNote,form.dataset.week);
    form.dataset.base=rebase.dataset.weekRebase;
    writeWeekScratch(key,{base:form.dataset.base,fields:weekFormValue(form)});
    rebase.closest('[data-week-conflict]').remove();
    form.querySelector('[role=status]').textContent='已保留草稿，保存后才会更新周报';
    form.elements.judgment.focus();
    return;
  }
  const reset=event.target.closest('[data-week-reset]');
  if(!reset)return;
  const form=reset.form;
  if(exportingWeek)return;
  clearWeekScratch(weekScratchKey(form.dataset.weekNote,form.dataset.week));
  renderWorkReports();
});
function sameWeekFields(fields,note){
  return note&&['judgment','nextStep','pinned','hidden'].every(k=>fields[k]===note[k])&&
    JSON.stringify(weekSources(fields))===JSON.stringify(weekSources(note));
}
async function persistWeekNote(id,week,base,note){
  const demands=databaseRecords('demands'),row=demands.find(r=>r.id===id);
  if(!row||row.visibility==='private')throw Error('该需求已不可用');
  const existing=readWeekNote(row,week);
  // A reload after a lost reply can restore both the submitted draft and the
  // server's saved copy. Acknowledge it without appending a duplicate revision.
  if(sameWeekFields(note,existing)){
    const scratch=readWeekScratch(weekScratchKey(id,week));
    if(scratch?.base===base&&sameWeekFields(note,scratch.fields))return existing;
  }
  const previous=[...(existing?.previous||[])];
  if(existing){
    const {previous:ignored,...snapshot}=existing;
    previous.push(snapshot);
  }
  note={...note,updatedAt:new Date().toISOString(),previous};
  const check=()=>{
    if(JSON.stringify(readWeekNote(row,week))!==base)throw Error('周报内容已被更新，请保留你的文字并重新核对。');
  };
  if(typeof browserReportStorage==='function'&&browserReportStorage()){
    const key=weekNoteKey(id,week);
    const commit=()=>{check();localStorage.setItem(key,JSON.stringify(note));};
    if(globalThis.navigator?.locks)await navigator.locks.request(key,commit);else commit();
    return note;
  }
  check();
  const updated=resumeReportEdit({...row,weeklyNotes:{...row.weeklyNotes,[week]:note}},week);
  await writeCollections({demands:demands.map(r=>r.id===id?updated:r)});
  updateRowsFromDatabase();
  return updated.weeklyNotes[week];
}
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!form.dataset.weekNote)return;
  event.preventDefault();
  if(form.dataset.saving||exportingWeek)return;
  const id=Number(form.dataset.weekNote),week=form.dataset.week;
  const key=weekScratchKey(id,week);
  const status=form.querySelector('[role=status]');
  const fields=weekFormValue(form);
  form.dataset.saving='1';
  for(const control of form.elements)control.disabled=true;
  try{
    const entry={base:form.dataset.base,fields};
    const stored=await persistWeekNote(id,week,entry.base,fields);
    finishWeekSave(key,entry,stored);
    workReportView.drafts.clear();
    if(view.nav==='工作报告'){
      renderWorkReports();
      const editor=document.querySelector('form[data-week-note="'+id+'"]');
      const card=editor?.closest?.('.reader-item');if(card)card.open=true;
    }
    toast(readWeekScratch(key)?'已保存提交的版本，后续修改仍在草稿中':fields.hidden?'已移至「本周略过」，可在列表底部恢复':'周报修改已保存');
  }catch(error){
    status.textContent=error.message;
    form.querySelector('[data-week-review]').hidden=false;
    if(form.isConnected===false)toast(error.message);
  }
  finally{delete form.dataset.saving;for(const control of form.elements)control.disabled=false;}
});
function weekConclusion(note,suggested){
  const clean=text=>(text||'').replace(/\s+/g,' ').trim();
  const next=clean(note?.nextStep);
  const judgment=clean(note?.judgment||suggested);
  return [judgment,next&&'下一步：'+next].filter(Boolean).join(/[。！？；!?]$/.test(judgment)?' ':'；');
}
// Copying a card must not commit its hidden/pinned flags or discard its draft.
function weeklyCopyItem(item,fields){
  if(!fields)return item;
  const lines=[...item.lines];
  lines[1]='本周判断与下一步　'+(weekConclusion(fields,item.suggested)||'待负责人补充');
  return {...item,lines,note:fields};
}
// Structured preview only. Markdown and immutable saved versions use item.lines.
function weeklyPreview(item){
  const refs=item.refs||[];
  const fact=(key,value)=>'<div><dt>'+esc(key)+'</dt><dd>'+esc(value)+'</dd></div>';
  const fixed=(i,label)=>fact(label,item.lines[i].split('　').slice(1).join('　'));
  const evidence=item.progressLines||[];
  const end=item.lines.length-evidence.length;
  const facts=fixed(1,'本周判断与下一步')+fixed(2+refs.length,'上次判断')+
    item.lines.slice(3+refs.length,end).map(line=>{
      const [date,...parts]=line.split('　');
      return fact(date,parts.join('　'));
    }).join('');
  const trail=evidence.map(line=>'<li>'+esc(line.startsWith(item.title+' · ')?line.slice(item.title.length+3):line)+'</li>').join('');
  const sources=weekSourceLinks(item);
  // Title and status stay in the summary. Keep the item order captured at draft time.
  const parts={plan:'<dl class="weekly-facts">'+facts+'</dl>',
    evidence:(sources.length?'<div class="va-source">项目依据 '+sources.join('')+'</div>':'')+refs.map(ref=>referenceBrief(ref,referenceCheckLink(item,ref))).join(''),
    experiment:trail?'<ul class="weekly-trail">'+trail+'</ul>':''};
  return (item.reportOrder||['plan','evidence','experiment']).map(k=>parts[k]).join('');
}
function weeklyBriefText(item){
  const title='### AD-'+item.id+' '+item.title,refs=item.refs||[];
  const links=[...weekSourceLinks(item,true),...refs.map(ref=>'[核对实验引用]('+referenceLink(item,ref)+')')];
  const detail=item.details.flatMap(m=>['#### '+m.heading,m.markdown]);
  if(!item.reportOrder)return [title,...item.lines,...links,...detail].join('\n\n');
  // Keep canonical line indexes intact for editing. Move whole blocks only at output.
  const start=2+refs.length,end=item.lines.length-item.progressLines.length;
  const parts={project:[title],status:[item.lines[0]],plan:[item.lines[1],...item.lines.slice(start,end)],
    evidence:[...item.lines.slice(2,start),...links],experiment:[...item.progressLines,...detail]};
  return item.reportOrder.flatMap(k=>parts[k]).join('\n\n');
}
function workMarkdown(report){
  const parts=['# '+report.title,report.note];
  if(report.demandRows){
    const focus=report.demandRows.filter(r=>r.focus),others=report.demandRows.filter(r=>!r.focus);
    parts.push('## 需求进展','## 今日重点',focus.length?dailyMarkdown(focus):'当日暂无已记录的重点变化。');
    if(others.length)parts.push('## 其他需求与常规观测',dailyMarkdown(others));
  }
  if(report.weeklyItems){
    parts.push('## 本周需求');
    if(!report.weeklyItems.length)parts.push('本周暂无需求进展或实验观测。');
    for(const item of report.weeklyItems)parts.push(weeklyBriefText(item));
  }
  for(const section of report.sections)parts.push('## '+section.heading,...section.lines);
  return parts.join('\n\n');
}

function currentWorkPeriod(){
  if(!workReportView.date)workReportView.date=reportToday();
  const until=workReportView.mode==='week'&&workReportView.weekThroughYesterday?revDay(reportToday(),-1):reportToday();
  let p=workPeriod(workReportView.mode,workReportView.date,until);
  const cutoff=workReportView.weekCutoff;
  if(p.weekly&&cutoff>=p.start&&cutoff<=p.end&&cutoff<=reportToday())p=workPeriod('week',workReportView.date,cutoff);
  const preference=workReportView.comparisons[workReportView.mode];
  const comparison=reportComparison(p,preference.kind,preference.end);
  return {...p,scope:workReportView.scope,comparison,key:[p.key,workReportView.scope,comparison.kind,comparison.start,comparison.end].join('/')};
}
function generateWorkDraft(p){
  const previous=new Map(),carry=new Set();
  if(p.weekly){
    for(const record of archivedReports('week')){
      if(!record.usedForBriefing||record.end>=p.start)continue;
      if(Array.isArray(record.weekDecisions)){
        for(const note of record.weekDecisions){
          if(previous.has(note.id))continue;
          previous.set(note.id,record.start+' 周报 · '+[note.judgment,note.nextStep&&'下一步：'+note.nextStep].filter(Boolean).join('；'));
          if(note.nextStep&&record.start===revDay(p.start,-7))carry.add(note.id);
        }
        continue;
      }
      let id=null;
      for(const line of (record.markdown??record.briefingLines??'').split('\n')){
        if(line.startsWith('#'))id=Number(/^### AD-(\d+) /.exec(line)?.[1])||null;
        if(id&&line.startsWith('本周判断与下一步　')&&!previous.has(id)){
          const decision=line.slice('本周判断与下一步　'.length);
          if(decision&&decision!=='待负责人补充'){
            previous.set(id,record.start+' 周报 · '+decision);
            if(record.start===revDay(p.start,-7)&&decision.includes('下一步：'))carry.add(id);
          }
        }
      }
    }
  }
  const draft=createWorkReport(p,revenueSource(),rows,workReportView.scope,previous,carry);
  draft.revision=workspaceState.revision;
  draft.profile=companyProfile;
  workReportView.drafts.set(p.key,draft);
  return draft;
}
const reportReader={period:'',section:'',demand:''};
let pendingWeekLanding=null;
function weekLandingAccount(){
  const access=workspaceState?.access;
  return [typeof companyId==='undefined'?'':companyId,typeof demoMode==='undefined'?'':demoMode,
    access?.preferenceOwner||'',access?.viewer?.id||access?.viewer?.name||''].join('\0');
}
function clearWeekLanding(){
  if(!pendingWeekLanding)return;
  pendingWeekLanding.watch?.abort();
  pendingWeekLanding=null;
}
function watchWeekLanding(landing){
  if(pendingWeekLanding!==landing||landing.watch)return;
  landing.async=true;
  landing.initialFocus=document.activeElement||null;
  if(typeof AbortController!=='function')return;
  const watch=new AbortController(),{signal}=watch;
  landing.watch=watch;
  const cancel=()=>{if(pendingWeekLanding===landing)clearWeekLanding();};
  document.addEventListener?.('focusin',cancel,{capture:true,signal});
  document.addEventListener?.('pointerdown',cancel,{capture:true,signal});
  document.addEventListener?.('click',cancel,{capture:true,signal});
  document.addEventListener?.('visibilitychange',()=>{if(document.hidden)cancel();},{signal});
  window.addEventListener?.('hashchange',cancel,{signal});
  window.addEventListener?.('popstate',cancel,{signal});
}
function queueWeekLanding(row,p,ref=null){
  clearWeekLanding();
  const landing={row,demandId:String(row.id),week:p.start,period:p.key,ref,
    hash:window.location?.hash||'',account:weekLandingAccount(),async:false,initialFocus:null,watch:null};
  pendingWeekLanding=landing;
  return landing;
}
function takeWeekLanding(p,chapter){
  const landing=pendingWeekLanding;
  if(!landing)return null;
  clearWeekLanding();
  if(view.nav!=='工作报告'||viewingReportHistory||document.hidden||workspaceState?.access?.restricted)return null;
  if((window.location?.hash||'')!==landing.hash||weekLandingAccount()!==landing.account)return null;
  if(!p.weekly||p.key!==landing.period||p.start!==landing.week)return null;
  if(chapter.key!=='weekly'||reportReader.period!==landing.period||reportReader.section!=='weekly'||reportReader.demand!==landing.demandId)return null;
  if(document.querySelector?.('dialog[open]')||document.body?.classList?.contains?.('navopen'))return null;
  if(landing.async){
    const ae=document.activeElement;
    if(ae&&ae!==document.body&&ae!==document.documentElement&&ae!==landing.initialFocus)return null;
  }
  return landing;
}
function reportTargetVisible(el){
  if(typeof el?.getBoundingClientRect!=='function')return true;
  const r=el.getBoundingClientRect();
  if(!r.width||!r.height)return false;
  const vh=typeof window!=='undefined'&&Number.isFinite(window.innerHeight)?window.innerHeight:0;
  const vw=typeof window!=='undefined'&&Number.isFinite(window.innerWidth)?window.innerWidth:0;
  if(!vh||!vw)return false;
  const bottomLimit=Math.min(vh-1,Math.max(r.height+16,vh-96));
  if(r.top<16||r.bottom>bottomLimit||r.left<-1||r.right>vw+1)return false;
  if(typeof document.elementFromPoint!=='function')return true;
  const cx=Math.min(Math.max(r.left+r.width/2,1),vw-1);
  const cy=Math.min(Math.max(r.top+r.height/2,1),vh-1);
  const hit=document.elementFromPoint(cx,cy);
  return Boolean(hit&&(hit===el||el.contains?.(hit)));
}
function focusReportTarget(el){
  if(!el||el.isConnected===false||el.disabled||el.hidden||el.closest?.('[hidden],[inert]'))return false;
  if(typeof el.getClientRects==='function'&&!el.getClientRects().length)return false;
  el.focus({preventScroll:true});
  if(typeof el.scrollIntoView==='function'&&!reportTargetVisible(el)){
    const r=typeof el.getBoundingClientRect==='function'?el.getBoundingClientRect():null;
    const vh=typeof window!=='undefined'&&Number.isFinite(window.innerHeight)?window.innerHeight:0;
    const block=r&&vh&&r.height>vh-32?'start':'center';
    el.scrollIntoView({block,inline:'nearest'});
  }
  return document.activeElement===el;
}
function focusWeekLanding(landing,p){
  const host=document.getElementById('reader-section');
  if(!host||host.closest?.('[hidden],[inert]')||document.hidden||
    document.querySelector?.('dialog[open]')||document.body?.classList?.contains?.('navopen'))return false;
  if(landing.ref){
    if(typeof focusDraftReference==='function'&&focusDraftReference(host,landing.row,landing.ref))return true;
    const skipped=host.querySelector('.reader-other');
    if(skipped&&workReportView.drafts.get(p.key)?.skipped?.some(item=>String(item.id)===landing.demandId)){
      skipped.open=true;
      focusReportTarget(skipped.querySelector(':scope > summary')||skipped.querySelector('summary'));
      toast('该需求已设为本周略过。恢复后，引用才会出现在周报正文。');
      return true;
    }
    toast('该引用未纳入本期周报，请核对日期。');
    return false;
  }
  let form=null;
  for(const candidate of host.querySelectorAll?.('form[data-week-note][data-week]')||[]){
    if(candidate.dataset?.weekNote===landing.demandId&&candidate.dataset?.week===landing.week){form=candidate;break;}
  }
  const container=form?.closest?.('.reader-item,.reader-other');
  if(!container||!host.contains?.(container))return false;
  container.open=true;
  const editor=container.classList?.contains?.('reader-other')?form.closest('.week-editor'):null;
  const target=editor
    ?(editor.querySelector(':scope > summary')||editor.querySelector('summary'))
    :(container.querySelector(':scope > summary')||container.querySelector('summary'));
  return focusReportTarget(target);
}
function openWeekForDemand(row,date,options){
  clearWeekLanding();
  viewingReportHistory=false;
  Object.assign(workReportView,{mode:'week',date,weekCutoff:'',weekThroughYesterday:false});
  const p=currentWorkPeriod();
  workReportView.drafts.delete(p.key);
  Object.assign(reportReader,{period:p.key,section:'weekly',demand:String(row.id)});
  dialog.close();
  view.nav='工作报告';
  if(window.location.hash!=='#reports')history.pushState(null,'',window.location.pathname+window.location.search+'#reports');
  const landing=options?.manageFocus===false?null:queueWeekLanding(row,p);
  render();
  if(landing&&pendingWeekLanding===landing){
    if(workspaceState?.projection==='work'||workspaceState?.projection==='home')watchWeekLanding(landing);
    else clearWeekLanding();
  }
  return p;
}
function showWeeklyReference(row,ref){
  const p=openWeekForDemand(row,ref.date,{manageFocus:false});
  const host=document.getElementById('reader-section');
  if(!host){
    if(workspaceState?.projection==='work'||workspaceState?.projection==='home')watchWeekLanding(queueWeekLanding(row,p,ref));
    return;
  }
  if(focusDraftReference(host,row,ref))return;
  const skipped=host.querySelector('.reader-other');
  if(skipped&&workReportView.drafts.get(p.key)?.skipped?.some(item=>item.id===row.id)){
    skipped.open=true;
    skipped.querySelector('summary')?.focus();
    toast('该需求已设为本周略过。恢复后，引用才会出现在周报正文。');
  }else toast('该引用未纳入本期周报，请核对日期。');
}
let reportSettingsOpen=false;
function reportChapters(draft){
  const chapters=[];
  if(draft.demandRows)chapters.push({key:'demands',label:'需求进展',count:draft.demandRows.length,items:draft.demandRows});
  if(draft.weeklyItems)chapters.push({key:'weekly',label:'本周需求',count:draft.weeklyItems.length,weeklyItems:draft.weeklyItems,skipped:draft.skipped});
  for(const section of draft.sections)chapters.push({key:'section-'+section.heading,label:section.heading,lines:section.lines,weeklyItems:section.weeklyItems});
  for(const matrix of draft.weeklyItems?[]:draft.matrices||[])chapters.push({key:'group-'+matrix.readerKey,label:matrix.shortHeading||matrix.heading,matrix});
  return chapters;
}
function chapterBody(chapter){
  if(chapter.items||chapter.weeklyItems){
    const items=chapter.items||chapter.weeklyItems;
    if(reportReader.demand&&!items.some(r=>String(r.id)===reportReader.demand)){
      const row=rows.find(r=>String(r.id)===reportReader.demand);
      if(chapter.items&&row?.visibility==='private')return '<p>仅自己可见的需求不会纳入共享日报。</p><button class="outline" data-all-progress>查看全部需求进展</button>';
      if(chapter.items&&row&&!row.archived)return '<p>「'+esc(row.title)+'」当天暂无可展示的进展。填写后即可纳入日报。</p><button class="outline" data-progress-edit="'+esc(row.id)+'">填写当日进展</button> <button class="outline" data-all-progress>查看全部需求进展</button>';
      reportReader.demand='';
    }
    const selector=items.length?'<label class="reader-demand">定位需求 <select id="reader-demand"><option value="">全部需求（'+items.length+'）</option>'+items.map(r=>'<option value="'+esc(r.id)+'" '+(String(r.id)===reportReader.demand?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>').join('')+'</select></label>':'';
    const visible=reportReader.demand?items.filter(r=>String(r.id)===reportReader.demand):items;
    const listed=new Set(items.map(item=>item.id));
    const missing=chapter.items?rows.filter(r=>!listed.has(r.id)&&!r.archived&&r.visibility!=='private'&&(!r.created||activityDayFormat.format(new Date(r.created))<=currentWorkPeriod().through)):[];
    const add=missing.length?'<details class="report-supplement"><summary>补录其他需求</summary><label class="reader-demand">选择要补录的需求 <select id="brief-add-demand"><option value="">选择需求…</option>'+missing.map(r=>'<option value="'+r.id+'">'+esc(r.title)+'</option>').join('')+'</select></label></details>':'';
    const skipped=chapter.skipped?.length?'<details class="reader-other"><summary>本周略过（'+chapter.skipped.length+'）</summary>'+chapter.skipped.map(item=>'<section><h4>'+esc(item.title)+'</h4>'+weekEditor(item)+'</section>').join('')+'</details>':'';
    if(!visible.length)return skipped+add+selector+(chapter.weeklyItems?(skipped?'':'<p>本周暂无需求进展或实验观测。</p>'):dailyTable([]));
    const card=(item,index)=>{
      const copy='<button type="button" class="outline" data-copy-brief="'+item.id+'">'+(chapter.weeklyItems?'复制本条草稿':'复制本条图文')+'</button>';
      if(chapter.weeklyItems)return '<details class="reader-item" '+(!index?'open':'')+'><summary><strong>'+esc(item.title)+'</strong><span>'+esc(item.state)+'</span><small>'+esc(item.summary)+'</small></summary><div class="reader-item-body">'+weeklyPreview(item)+(item.supplemental?'<details class="report-alternative"><summary>查看其他口径 · 工作区分组观测</summary><p>仅供核对，按各组可用日统计。复制、下载和归档保留手动引用。</p>'+
        item.supplemental.findings.map(line=>'<p>'+esc(line)+'</p>').join('')+item.supplemental.details.map(m=>m.html).join('')+'</details>':'')+item.details.map(m=>'<details><summary>'+esc(m.heading)+' · 明细</summary>'+m.html+'</details>').join('')+weekEditor(item)+copy+'</div></details>';
      const metrics=item.stages.flatMap(stage=>[...stage.placements.values()].flat())
        .filter(group=>group.mainText).map(group=>group.group.name+' '+group.mainText);
      const headline=item.notes.decision||item.notes.progress||item.logs.at(-1)||[item.signal,...metrics].filter(Boolean).join(' · ')||
        (item.stages.length?'等待实验更新':'暂无进展记录');
      return '<details class="reader-item" '+(!index?'open':'')+'><summary><strong>'+esc(item.title)+'</strong><span>'+esc(item.state)+'</span><small>'+esc(headline)+'</small></summary><div class="reader-item-body" id="daily-demand-'+item.id+'" tabindex="-1">'+dailyProgressContent(item)+'<button class="daily-link" data-id="'+item.id+'">查看需求 AD-'+item.id+'</button>'+copy+'</div></details>';
    };
    if(chapter.weeklyItems||reportReader.demand)return selector+visible.map(card).join('')+skipped;
    const focus=visible.filter(item=>item.focus),routine=visible.filter(item=>!item.focus);
    return selector+'<h4>今日重点（'+focus.length+'）</h4>'+(focus.length?focus.map(card).join(''):'<p>当日暂无已记录的重点变化。</p>')+(routine.length?'<details class="reader-other"><summary>其他需求与常规观测（'+routine.length+'）</summary>'+routine.map(card).join('')+'</details>':'')+add;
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
  const mark=document.getElementById('report-mark-preview');
  if(mark){
    const used=databaseRecords('reportHistory').some(r=>r.id===draft.snapshotId&&r.usedForBriefing);
    mark.disabled=!draft.snapshotId;mark.textContent=used?'取消汇报标记':'标记为本次汇报版';
    mark.setAttribute('aria-pressed',String(used));
  }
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
  const decisions=p.weekly?(draft.weeklyItems||[]).map(item=>({id:item.id,judgment:item.note?.judgment||item.suggested||'',nextStep:item.note?.nextStep||''})).filter(note=>note.judgment||note.nextStep):undefined;
  const demandIds=[...new Set([...(draft.demandRows||draft.weeklyItems||[]).map(r=>r.id),...(draft.matrices||[]).map(m=>JSON.parse(m.readerKey)[0])])];
  draft.savePromise=createReportSnapshot(p,p.weekly?'week':'day',p.scope,draft.markdown,demandIds,decisions).then(async record=>{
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
function reportReferenceCount(items){
  const refs=items.reduce((n,item)=>n+item.refs.length,0);
  const notes=items.reduce((n,item)=>n+weekSources(item.note).length,0);
  return ' · 实验引用 '+refs+' 条'+(notes?' · 关联手记 '+notes+' 条':'');
}
function renderWorkReports(){
  weekChecks?.abort();
  if(workspaceState.projection==='work'){
    const host=$('#work-reports');
    host.innerHTML='<p role="status">正在读取报告目录…</p>';
    loadReportIndex().then(()=>{
      if(view.nav==='工作报告')renderWorkReports();
      else clearWeekLanding();
    }).catch(error=>{
      clearWeekLanding();
      if(view.nav==='工作报告')host.innerHTML='<p role="alert">'+esc(error.message)+'</p><button class="outline" data-retry-report-index>重试</button>';
    });
    return;
  }
  if(viewingReportHistory){clearWeekLanding();renderReportHistory();return;}
  const p=currentWorkPeriod();
  let draft=workReportView.drafts.get(p.key);
  if(!draft||draft.revision!==workspaceState.revision||draft.profile!==companyProfile)draft=generateWorkDraft(p);
  if(reportReader.period!==p.key){reportReader.period=p.key;reportReader.section='';reportReader.demand='';}
  const later=p.weekly&&p.through<p.end&&typeof demandReferences==='function'?rows.flatMap(row=>demandReferences(row).filter(ref=>{
    const day=activityDayFormat.format(new Date(ref.at));
    return ref.week&&day>p.through&&day<=p.end;
  }).map(ref=>'<li>'+esc(row.title+' · '+activityDayFormat.format(new Date(ref.at))+' · '+(ref.action||'实验数据引用')+(ref.result?' · '+ref.result:''))+'</li>')):[];
  if(p.weekly)for(const row of rows){
    if(row.visibility==='private')continue;
    const note=readWeekNote(row,p.start);
    if(note&&!note.updatedAt&&p.through<p.end&&p.through<reportToday())later.push('<li>'+esc(row.title+' · 旧版判断未记录填写日期 · '+note.judgment+' '+note.nextStep)+'</li>');
    if(note?.updatedAt&&activityDayFormat.format(new Date(note.updatedAt))>p.through)
      later.push('<li>'+esc(row.title+' · '+activityDayFormat.format(new Date(note.updatedAt))+' · '+[note.judgment,note.nextStep].filter(Boolean).join(' · '))+'</li>');
  }
  const chapters=reportChapters(draft);
  const chapter=chapters.find(c=>c.key===reportReader.section)||chapters[0];
  reportReader.section=chapter.key;
  const landing=takeWeekLanding(p,chapter);
  const option=(c,i)=>'<option value="'+i+'" '+(c===chapter?'selected':'')+'>'+esc(c.label)+'</option>';
  const entry=(c,i)=>'<button type="button" data-reader-index="'+i+'" '+(c===chapter?'aria-current="true"':'')+' title="'+esc(c.matrix?.heading||c.label)+'">'+esc(c.label)+(c.count!=null?'<small>'+c.count+'</small>':'')+'</button>';
  const nav=chapters.map((c,i)=>(c.matrix&&!chapters[i-1]?.matrix?'<h4>实验分组明细</h4>':'')+entry(c,i)).join('');
  $('#work-reports').innerHTML=reportLibraryNav()+'<section class="pool report-settings"><div class="report-period-bar"><div class="seg">'+
    [['day','日报'],['week','周报']].map(([k,label])=>'<button data-report-mode="'+k+'" aria-pressed="'+(workReportView.mode===k)+'" class="'+(workReportView.mode===k?'active':'')+'">'+label+'</button>').join('')+
    '</div><span>'+esc(reportDateRange(p.start,p.through)+' · 对比 '+reportDateRange(p.comparison.start,p.comparison.end)+' · 自动纳入实验：'+workReportView.scope+(p.weekly?reportReferenceCount(draft.weeklyItems||[]):''))+'</span><button type="button" class="outline" data-report-settings aria-expanded="'+reportSettingsOpen+'" aria-controls="report-period-controls">调整</button></div><div class="report-controls" id="report-period-controls" '+(reportSettingsOpen?'':'hidden')+'><label class="rev-date">'+(p.weekly?'选择周内日期':'报告日期')+' <input type="date" id="report-date" max="'+reportToday()+'" value="'+workReportView.date+'"></label>'+
    (p.weekly?'<label class="rev-date">汇报截止日 <input type="date" id="week-cutoff" min="'+p.start+'" max="'+[p.end,reportToday()].sort()[0]+'" value="'+p.through+'"></label>':'')+
    '<button type="button" class="outline" data-report-yesterday>'+(p.weekly?'截至昨日':'最近完整日')+'</button>'+(p.weekly?'<button type="button" class="outline" data-report-full-week>上一个完整周</button>':'')+''+comparisonControls(p)+'<span class="report-scope-label">自动纳入的实验</span>'+experimentScopeButtons('data-report-scope',workReportView.scope)+
    '<button class="outline" id="report-generate">刷新预览</button></div></section>'+
    '<div class="report-reader"><aside class="reader-nav"><h3>报告目录</h3><nav aria-label="报告目录">'+nav+'</nav></aside><section class="pool report-output">'+
    '<div class="report-heading"><div><h2>'+esc(draft.title)+'</h2>'+(p.weekly&&p.through<p.end?'<p class="report-cutoff">本次汇报截至 '+esc(p.through)+'</p>':'')+'<details class="reader-note"><summary>统计口径</summary><p>'+esc(draft.note)+'</p></details></div><div class="exp-actions"><button type="button" class="outline" id="report-current-version" hidden>查看此版本</button><button type="button" class="outline" id="report-archive" hidden>重新保存历史</button><button type="button" class="outline" id="report-mark-preview" disabled>标记为本次汇报版</button><button class="primary" id="report-copy">复制图文</button><button class="outline" id="report-download">'+icon('download')+'下载 Markdown</button></div></div>'+
    (later.length?'<details class="reader-note"><summary>截止日后补充（'+later.length+'）</summary><p>仅供本次核对。复制、下载和归档使用截止日当时的记录。</p><ul>'+later.join('')+'</ul></details>':'')+
    (p.weekly?'<p id="week-changes" role="status" hidden></p>':'')+
    '<p class="report-save-note" id="report-save-status" role="status"></p>'+
    '<label class="report-jump">当前章节 <select id="report-jump">'+chapters.map(option).join('')+'</select></label>'+
    '<section class="report-part" id="reader-section"><h3 tabindex="-1">'+esc(chapter.label)+'</h3>'+chapterBody(chapter)+'</section></section></div>';
  showWeekChanges();
  saveGeneratedReport(p,draft);
  if(p.weekly&&chapter.weeklyItems)watchWeekCorrections(chapter.weeklyItems.map(item=>item.id));
  if(landing)focusWeekLanding(landing,p);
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
  if(e.target.id==='brief-add-demand'&&e.target.value){
    const row=rows.find(r=>r.id===Number(e.target.value));
    e.target.value='';openProgressEditor(row,currentWorkPeriod().through);return;
  }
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
  if(e.target.id==='week-cutoff'){
    if(e.target.value&&e.target.validity.valid){workReportView.weekCutoff=e.target.value;renderWorkReports();}
    else e.target.value=currentWorkPeriod().through;
    return;
  }
  if(e.target.id!=='report-date')return;
  if(!e.target.value || !e.target.validity.valid){e.target.value=workReportView.date;return;}
  workReportView.weekCutoff='';
  workReportView.weekThroughYesterday=false;
  workReportView.date=e.target.value;renderWorkReports();
});
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-all-progress]')){reportReader.demand='';renderWorkReports();return;}
  const entry=e.target.closest('[data-reader-index]');
  if(entry){selectReportChapter(Number(entry.dataset.readerIndex),'[data-reader-index="'+entry.dataset.readerIndex+'"]');return;}
  if(e.target.closest('[data-report-full-week]')){
    workReportView.weekThroughYesterday=false;
    workReportView.weekCutoff='';workReportView.date=revDay(workPeriod('week',reportToday()).start,-1);renderWorkReports();document.querySelector('[data-report-full-week]').focus();return;
  }
  if(e.target.closest('[data-report-yesterday]')){
    workReportView.weekCutoff='';workReportView.weekThroughYesterday=workReportView.mode==='week';workReportView.date=revDay(reportToday(),-1);renderWorkReports();document.querySelector('[data-report-yesterday]').focus({preventScroll:true});return;
  }
  const one=e.target.closest('[data-copy-brief]');
  if(one){
    const p=currentWorkPeriod(),draft=workReportView.drafts.get(p.key);
    let item=(draft?.weeklyItems||draft?.demandRows||[]).find(r=>String(r.id)===one.dataset.copyBrief);
    if(!item){toast('未找到这条汇报，请重新打开报告');return;}
    const edited=p.weekly&&readWeekScratch(weekScratchKey(item.id,item.week));
    if(edited){
      if(p.through<reportToday()){
        if(!confirm('本次只复制截止日当时的记录，未保存的修改会保留。继续复制？'))return;
      }else item=weeklyCopyItem(item,edited.fields);
    }
    if(await copyReportRich(draft.title+'\n\n'+(p.weekly?weeklyBriefText(item):dailyMarkdown([item]))))toast(edited&&p.through>=reportToday()?'已复制本条草稿，未保存修改':'已复制这条需求的汇报');
    return;
  }
  const mark=e.target.closest('#report-mark-preview');
  if(mark){
    const period=currentWorkPeriod(),draft=workReportView.drafts.get(period.key);
    if(pendingWeekNotes(draft).length){toast('请先保存或撤销周报修改，再标记汇报版');return;}
    const record=databaseRecords('reportHistory').find(r=>r.id===draft?.snapshotId);
    if(!record)return;
    mark.disabled=true;
    try{await markBriefVersion(record,!record.usedForBriefing);}
    catch(error){toast(error.message);}
    finally{showReportSaveState(period,draft);}
    return;
  }
  const b=e.target.closest('[data-report-scope],[data-report-mode],[data-week-review],#report-generate,#report-archive,#report-copy,#report-download');
  if(!b)return;
  if(b.dataset.reportScope){
    workReportView.scope=b.dataset.reportScope;
    renderWorkReports();document.querySelector('[data-report-scope="'+workReportView.scope+'"]').focus({preventScroll:true});return;
  }
  if(b.dataset.reportMode){if(workReportView.mode!==b.dataset.reportMode)workReportView.weekThroughYesterday=false;workReportView.mode=b.dataset.reportMode;renderWorkReports();document.querySelector('[data-report-mode][aria-pressed=true]')?.focus({preventScroll:true});return;}
  const period=currentWorkPeriod();
  if(b.id==='report-generate'||b.hasAttribute('data-week-review')){
    const reviewId=b.form?.dataset.weekNote;
    b.disabled=true;
    try{
      if(!await refreshReportingWorkspace())return;
      workReportView.drafts.clear();
      if(view.nav==='工作报告'&&!viewingReportHistory){
        renderWorkReports();
        if(reviewId&&currentWorkPeriod().key===period.key){
          const editor=document.querySelector('form[data-week-note="'+reviewId+'"]');
          const card=editor?.closest('.reader-item,.reader-other');
          if(card)card.open=true;
          editor?.elements.judgment.focus();
        }
      }
    }catch(error){toast('刷新失败：'+error.message);}
    finally{b.disabled=false;}
    return;
  }
  let draft=workReportView.drafts.get(period.key);
  if(b.id==='report-copy'||b.id==='report-download')draft=await prepareWeekOutput(period,draft);
  if(!draft)return;
  const markdown=draft.markdown||workMarkdown(draft);
  let action='';
  if(b.id==='report-copy'){
    if(!await copyReportRich(markdown))return;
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
async function createReportSnapshot(period,mode,scope,markdown,demandIds=[],weekDecisions){
  const {start,end,through}=period;
  const {kind,start:priorStart,end:priorEnd}=period.comparison||reportComparison(period);
  const comparison={kind,start:priorStart,end:priorEnd};
  // The same printed line can represent a judgment alone or a structured
  // action for next week. Preserve both versions and keep daily IDs stable.
  const content=[mode,start,end,through,scope,kind,priorStart,priorEnd,markdown];
  if(!crypto.subtle)throw Error('保存报告历史需要安全连接，请使用 HTTPS 或本机端口转发。');
  const digest=async fields=>{
    const hash=await crypto.subtle.digest('SHA-256',await new Blob([JSON.stringify(fields)]).arrayBuffer());
    return 'r-'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
  };
  let id=await digest(content);
  // Reuse an existing pre-upgrade version only if its stored actions match.
  if(weekDecisions){
    const legacy=databaseRecords('reportHistory').find(r=>r.id===id);
    if(!legacy||JSON.stringify(legacy.weekDecisions)!==JSON.stringify(weekDecisions))id=await digest([...content,weekDecisions]);
  }
  return {id,mode,start,end,through,scope,comparison,markdown,demandIds,...(weekDecisions?{weekDecisions}:{}),savedAt:new Date().toISOString()};
}
async function archiveReport(...args){return persistReportSnapshot(await createReportSnapshot(...args));
}
function snapshotBody(markdown,sharing=false){
  const out=[],lines=markdown.split('\n');
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(!line.trim())continue;
    const citation=/^\[核对实验引用\]\((#experiments\/\d+\/\d+\?[^\s()]+)\)$/.exec(line);
    if(citation){out.push('<p><a href="'+esc(sharing?reportShareLink(citation[1]):citation[1])+'">核对实验引用</a></p>');continue;}
    const memory=reportMemoryCitation(line);
    if(memory){out.push('<p><a href="'+esc(sharing?reportShareLink(memory.href):memory.href)+'">'+esc(memory.label)+'</a></p>');continue;}
    const head=/^(#{1,5}) (.*)$/.exec(line);
    if(head){const level=Math.min(6,head[1].length+1);out.push('<h'+level+'>'+esc(head[2])+'</h'+level+'>');continue;}
    if(line.startsWith('|')&&/^\|[ :|-]+\|$/.test(lines[i+1]||'')){
      const split=s=>s.slice(1,-1).split('|').map(v=>v.trim());
      const header=split(line),column=header.indexOf('原值相对差'),body=[];
      i++;
      while((lines[i+1]||'').startsWith('|'))body.push(split(lines[++i]));
      const value=row=>column>=0&&/^[+-]?[\d,.]+%$/.test(row[column])?Number(row[column].replace(/[%,]/g,'')):0;
      const scale=body.reduce((max,row)=>Math.max(max,Math.abs(value(row))),1);
      const cells=(row,tag)=>'<tr>'+row.map((v,j)=>{
        const width=tag==='td'&&j===column?Math.round(40*Math.abs(value(row))/scale):0;
        const bar=width?'<span aria-hidden="true" style="display:inline-block;margin-left:5px;height:6px;width:'+width+'px;background:'+(value(row)<0?'#687c91':'#42786c')+'"></span>':'';
        return '<'+tag+' style="padding:4px 8px;border:1px solid #d6dedb">'+esc(v)+bar+'</'+tag+'>';
      }).join('')+'</tr>';
      const table='<table><thead>'+cells(header,'th')+'</thead><tbody>'+body.map(row=>cells(row,'td')).join('');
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
  clearWeekLanding();
  weekChecks?.abort();
  const groups=reportHistoryGroups(archivedReports(historyReader.mode));
  const activeGroup=groups.find(group=>group.some(r=>r.id===historyReader.id));
  const active=activeGroup?.find(r=>r.id===historyReader.id);
  if(active&&!active.markdown){
    const host=$('#work-reports'),id=active.id;
    host.innerHTML=reportLibraryNav()+'<p role="status">正在读取报告正文…</p>';
    readArchivedReport(id).then(()=>{
      if(view.nav==='工作报告'&&viewingReportHistory&&historyReader.id===id)renderReportHistory();
    }).catch(error=>{
      if(view.nav==='工作报告'&&viewingReportHistory&&historyReader.id===id){
        historyReader.id='';renderReportHistory();toast(error.message);
      }
    });
    return;
  }
  const timestamp=iso=>new Date(iso).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
  const period=r=>reportDateRange(r.start,r.end);
  const through=r=>r.through&&r.through!==r.end?' · 数据截至 '+r.through:'';
  const version=(r,group)=>'版本 '+(group.length-group.indexOf(r))+' / '+group.length;
  const visible=group=>historyReader.markedOnly?group.filter(r=>r.usedForBriefing):group;
  const entry=(r,group)=>'<button type="button" class="history-entry" data-history-open="'+esc(r.id)+'"><span><strong>'+esc(period(r))+'</strong><small>'+
    esc(snapshotComparisonText(r)+through(r))+'</small><small>'+esc([r.usedForBriefing?(r.mode==='standup'?'已汇报':'用于汇报'):r.mode==='standup'?'未标记':'',version(r,group),r.scope,timestamp(r.savedAt)+' 归档'].filter(Boolean).join(' · '))+'</small></span><span>查看报告 ›</span></button>';
  const modes='<div class="seg">'+Object.entries(historyModeLabels).map(([key,label])=>'<button data-history-mode="'+key+'" aria-pressed="'+(historyReader.mode===key)+'" class="'+(historyReader.mode===key?'active':'')+'">'+label+'</button>').join('')+'</div>';
  const content=active?'<article class="pool snapshot-article"><div class="library-toolbar"><button class="outline" data-history-back>返回历史列表</button><div><button type="button" class="outline" data-history-mark aria-pressed="'+(active.usedForBriefing===true)+'">'+(active.usedForBriefing?'取消汇报标记':active.mode==='standup'?'标记已汇报':'标记为用于汇报')+'</button> <button class="primary" data-archive-copy>复制整份报告</button> <button class="outline" data-archive-download>下载 Markdown</button></div></div>'+
    '<p class="saved-meta">'+esc([historyModeLabels[active.mode]+' '+period(active)+through(active),snapshotComparisonText(active)].join(' · '))+'</p>'+
    '<p class="saved-meta">'+esc([version(active,activeGroup),active.scope,timestamp(active.savedAt)+' 归档',active.usedForBriefing?'用于汇报':''].filter(Boolean).join(' · '))+'</p>'+snapshotBody(active.markdown)+'</article>':
    '<section class="pool history-list"><header><h2>已归档'+historyModeLabels[historyReader.mode]+'</h2>'+modes+'<button class="outline" type="button" data-history-filter aria-pressed="'+historyReader.markedOnly+'">'+(historyReader.markedOnly?'显示全部版本':'仅看用于汇报')+'</button></header>'+
    (groups.some(group=>visible(group).length)?groups.map(group=>{
      const list=visible(group).slice().sort((a,b)=>Number(!!b.usedForBriefing)-Number(!!a.usedForBriefing));if(!list.length)return '';
      return entry(list[0],group)+(list.length>1?'<details class="settings-notes"><summary>查看 '+esc(period(list[0]))+' 的其他 '+(list.length-1)+' 个版本</summary>'+list.slice(1).map(r=>entry(r,group)).join('')+'</details>':'');
    }).join(''):(historyReader.markedOnly?'<p>此类型尚无用于汇报的版本。</p>':'<p>尚无已归档的'+historyModeLabels[historyReader.mode]+'。保存后的报告可在这里按周期和版本查看。</p>'))+'</section>';
  $('#work-reports').innerHTML=reportLibraryNav()+content;
  if(active?.mode==='week')watchWeekCorrections(active.demandIds);
}
function downloadReportText(markdown,filename){
  const url=URL.createObjectURL(new Blob([reportShareMarkdown(markdown)],{type:'text/markdown;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=filename+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function markBriefVersion(record,used){
  await setReportMark(record,used);
  if(record.mode==='week'){
    for(const [key,draft] of workReportView.drafts){
      if(draft.weeklyItems&&key.startsWith('week/')&&key.split('/')[1]>record.end)workReportView.drafts.delete(key);
    }
  }
}
async function copyReportRich(markdown){
  const portable=reportShareMarkdown(markdown);
  if(navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){
    try{
      const html=snapshotBody(markdown,true);
      await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([html],{type:'text/html'}),'text/plain':new Blob([portable],{type:'text/plain'})})]);
      return true;
    }catch{}
  }
  return copyReportText(portable);
}
async function copyReportText(markdown,active=()=>true){
  try{await navigator.clipboard.writeText(markdown);return true;}
  catch{
    if(!active())return false;
    openDialog(dhead('复制报告')+'<div class="dbody"><p>使用系统复制命令复制下方内容。</p><textarea id="report-copy-text" readonly aria-label="报告正文">'+esc(markdown)+'</textarea></div>');
    const input=$('#report-copy-text');input.focus();input.select();return false;
  }
}
let reportOpenSequence=0;
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-retry-report-index]')){renderWorkReports();return;}
  const version=e.target.closest('#report-current-version');
  const b=e.target.closest('[data-report-library],[data-history-mode],[data-history-open],[data-history-back],[data-history-filter],[data-history-mark],[data-archive-copy],[data-archive-download]');
  if(!version&&!b)return;
  const sequence=++reportOpenSequence,openId=version?.dataset.snapshotId||b?.dataset.historyOpen;
  if(openId){
    try{
      const record=await readArchivedReport(openId);
      if(sequence!==reportOpenSequence||view.nav!=='工作报告'||!record)return;
      viewingReportHistory=true;historyReader.mode=record.mode;historyReader.id=record.id;
      renderReportHistory();document.querySelector('[data-history-back]')?.focus();
    }catch(error){if(sequence===reportOpenSequence)toast(error.message);}
    return;
  }
  if(!b)return;
  const d=b.dataset;
  if(d.reportLibrary){viewingReportHistory=d.reportLibrary==='history';historyReader.mode=workReportView.mode;historyReader.id='';renderWorkReports();document.querySelector('[data-report-library][aria-pressed=true]')?.focus({preventScroll:true});return;}
  const previousId=historyReader.id;
  if(d.historyMode){historyReader.mode=d.historyMode;historyReader.id='';}
  else if(b.hasAttribute('data-history-filter')){historyReader.markedOnly=!historyReader.markedOnly;historyReader.id='';}
  else if(b.hasAttribute('data-history-back'))historyReader.id='';
  else{
    const r=archivedReports(historyReader.mode).find(record=>record.id===historyReader.id);if(!r)return;
    if(b.hasAttribute('data-history-mark')){
      b.disabled=true;
      try{await markBriefVersion(r,!r.usedForBriefing);if(viewingReportHistory&&view.nav==='工作报告')renderReportHistory();}
      catch(err){b.disabled=false;toast(err.message);}
      return;
    }
    if(b.hasAttribute('data-archive-copy')){if(await copyReportRich(r.markdown))toast('历史报告已复制');}
    else {
      const group=archivedReports(historyReader.mode).filter(s=>s.start===r.start&&s.end===r.end);
      downloadReportText(r.markdown,historyModeLabels[r.mode]+'-'+r.start+'-v'+(group.length-group.findIndex(s=>s.id===r.id)));
    }
    return;
  }
  renderReportHistory();
  let target;
  if(b.hasAttribute('data-history-back'))target=[...document.querySelectorAll('[data-history-open]')].find(el=>el.dataset.historyOpen===previousId);
  else if(b.hasAttribute('data-history-filter'))target=document.querySelector('[data-history-filter]');
  if(target?.closest('details'))target.closest('details').open=true;
  (target||document.querySelector('[data-history-mode][aria-pressed=true]'))?.focus({preventScroll:true});
});
