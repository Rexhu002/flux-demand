'use strict';

const poolLabels = {title:'需求名称', cat:'策略方向', priority:'优先级', rank:'绝对优先级', state:'状态', owner:'负责人'};

function byPoolRank(a,b) {
  const savedRank = row => Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : Infinity;
  return savedRank(a)-savedRank(b) || prs.indexOf(a.priority)-prs.indexOf(b.priority)
    || b.updated.localeCompare(a.updated) || b.id-a.id;
}

// With no requested move, preserve valid relative order and append unranked records.
function rankPool(records, moveId, position) {
  const active = records.filter(r=>!r.archived).sort(byPoolRank);
  if (position !== undefined) {
    const index = active.findIndex(r=>r.id===moveId);
    if (index >= 0) active.splice(position-1,0,active.splice(index,1)[0]);
  }
  const positions = new Map(active.map((r,i)=>[r.id,i+1]));
  return records.map(r=>{
    const rank = positions.get(r.id) ?? null;
    return r.rank===rank ? r : {...r,rank};
  });
}

function validRank(value, max) {
  return /^[1-9]\d*$/.test(String(value)) && Number(value)<=max;
}

function rankField(r) {
  if (r?.archived) return '';
  const max = rows.filter(row=>!row.archived).length + (r?0:1);
  return '<label class="field">绝对优先级<input name="rank" type="number" min="1" max="'+max+'" step="1" required value="'+(r?.rank??max)+'"></label>';
}

function cellButton(r, field, html) {
  return '<span class="editable"><button type="button" class="cell-value '+field+'-value" data-field="'+field+
    '" title="编辑'+poolLabels[field]+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+html+'</button></span>';
}

function selectCell(r, field, options, html) {
  return '<label class="cell-select '+field+'-select">'+html+'<select data-quick-select="'+field+'" title="'+esc(r[field])+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+
    options.map(v=>'<option '+(v===r[field]?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}

function currentExperimentReadouts(row){
  const key=demandProfile(row).primary_metric,linked=sidSpendReadings(row);
  const groups=linked?.groups||row.metricGroups||[];
  const results=groups.map(g=>periodReading(row,g,key)).filter(Boolean);
  const main=dailyPeriodReading(completeDaily(row)),spend=dailyPeriodReading(completeSpendDays(row));
  if(spend&&(!results.length||linked&&!linked.uniquePair))results.push({...spend,group:linked?(linked.uniquePair?'实验日报 · '+knownArms(row).map(a=>(a.role==='control'?'对照 SID ':'实验 SID ')+a.sid).join(' / '):'整段汇总'):'实验日报'});
  if(!results.length&&key!=='cost')results.push(...groups.map(g=>periodReading(row,g,'cost')).filter(Boolean));
  if(main&&main.metric!=='消耗'&&!results.some(r=>r.metric===main.metric))results.push(main);
  if(!linked&&!results.length&&row.collected&&row.collected<=reportToday()&&relativeChange(row))
    results.push({date:row.collected,kind:'回收记录',metric:row.primaryMetric||'回收指标',unit:row.unit,control:row.control,treatment:row.treatment});
  return results;

}
function poolExperimentSummary(row){
  const run=typeof workspaceSegmentOverview==='function'?workspaceSegmentOverview(row):null,w=run&&summaryDidWindow(row);
  const readings=run?homeExternalReadings(run,w):currentExperimentReadouts(row),reading=readings[0];
  if(reading){
    const group=row.metricGroups?.find(g=>reading.metrics&&g.sid===reading.sid&&g.controlSid===reading.controlSid&&g.placement===reading.placement);
    const basis=group?observationEvidence(row,group):reading.days?observationEvidence(row,null,reportToday(),reading.metric):null;
    const delta='change' in reading?groupNumber(reading.change,'%',true):relativeChange(reading);
    const detail=[basis?evidenceSummary(basis):reading.kind,basis?.gaps.length?evidenceGapText(basis.gaps.at(-1)):'',reading.start,reading.date,reading.basis,...readings.slice(1).map(r=>[r.group,r.metric,groupNumber(r.treatment,r.unit)].filter(Boolean).join(' · ')),...(reading.metrics||[]).map(m=>m.label+' '+groupNumber(m.lift,'%',true,m.label)),sidSpendReadings(row)?.pending].filter(Boolean).join(' · ');
    return {readings,hasWorkspace:true,label:[reading.group,reading.metric,reading.comparison,delta].filter(Boolean).join(' · '),detail};
  }
  const metric=demandProfile(row).metricLabel,unavailable=run&&overviewHasPairs(run,w);
  if(!unavailable&&row.collected&&row.collected<=reportToday())return {label:metric+'待补录 · 已回收',detail:row.collected+(row.conclusion?' · '+row.conclusion:'')};
  if(hasLinkedExperiment(row))return {label:metric+(unavailable?' · 暂无可比数据':' · 等待完整日数据'),detail:row.sid?'当前 SID '+row.sid:(row.experimentId||'查看关联实验')};
  return {label:'暂无实验数据',detail:row.archived?'已归档':'录入实验数据'};
}

function homeReportAttrs(r){
  if(!r)return '';
  return ' data-summary-pair="'+esc(r.pairKey||'')+'" data-summary-source="'+(r?.source||'workspace')+'" data-summary-method="'+(r?.method||'ordinary')+'"';
}
function homeReadingKey(r){
  return JSON.stringify([r.source,r.method,r.pairKey,r.metric,r.group,r.placement,r.start,r.date,r.control,r.treatment]);
}
function homeCitationButton(row,r){
  if(!r?.pairKey||!r.source||r.placement!=='全部版位'||typeof canRecordExperiment!=='function'||
    !canRecordExperiment(row)||homeFeeds.get(row)?.readWarning)return '';
  // External DID citations use placement-level observations. A sum of multiple
  // placements cannot be silently replaced by the first placement's estimate.
  if(r.source==='external'&&r.method==='did'&&trackPlacements(row).length>1)return '';
  return '<button type="button" class="glance-open" data-home-cite="'+row.id+'" data-segment="'+runNumber(row)+
    '" data-home-reading="'+esc(homeReadingKey(r))+'" aria-label="'+esc('引用到报告 · '+r.group)+'">引用到报告</button>';
}
function homeBaseline(r){return r?.method==='did'?'按对照趋势推算':'对照组';}
function homeMetricLabel(label){return ({'点击':'点击数','深转化':'转化数'})[label]||label;}
function experimentGlanceReading(r,evidence=[],row){
  const formatValue=v=>Number(v).toLocaleString('zh-CN',{maximumSignificantDigits:9})+(r.unit?' '+r.unit:'');
  const delta=deskChange(r);
  return '<section class="glance-observation"><small class="glance-caption">'+esc([r.metric===demandProfile(row).metricLabel?'主指标':'辅助指标',r.group,r.placement,r.kind,r.start&&r.start!==r.date?r.start+' 至 '+r.date:r.date].filter(Boolean).join(' · '))+'</small>'+
    '<div class="glance-reading"><span>'+esc(r.metric)+' · '+esc(r.comparison||'相对变化')+'</span>'+homeDeltaValue('strong',delta)+'</div>'+
    '<dl class="glance-pair"><div><dt>'+homeBaseline(r)+'</dt><dd>'+esc(formatValue(r.control))+'</dd></div><div><dt>实验组</dt><dd>'+esc(formatValue(r.treatment))+'</dd></div></dl>'+
    (Number(r.control)===0&&r.method!=='did'?'<small>对照值为 0，无法计算相对变化</small>':'')+
    (r.basis?'<small>'+esc(r.basis)+(r.metrics&&!r.source?' · 两组展示实际值，规模取日均':'')+'</small>':'')+
    evidenceMarkup(evidence,true)+(r.metrics?'<div class="glance-lifts">'+r.metrics.map(m=>'<span'+(m.label==='深转化'?' title="转化数按深转化统计"':'')+'>'+esc(homeMetricLabel(m.label))+' '+homeDeltaValue('b',homeAuxChange(m))+'</span>').join('')+'</div>':'')+
    homeCitationButton(row,r)+'</section>';
}
function adjustGroupButton(row){
  return row.archived?'':'<button type="button" class="glance-open" data-switch-sid="'+row.id+'">实验配置</button>';
}
function homeDirectionMix(row,readings){
  if(readings.length<2||readings.some(r=>r.source!==readings[0].source||(r.method||r.comparison)!==(readings[0].method||readings[0].comparison)))return '';
  return selectDirection(readings.flatMap(r=>{
    const delta=r.effect??r.change??(r.control===0?r.treatment:null);
    return Number.isFinite(delta)?[{sign:Math.sign(delta),lift:r.change}]:[];
  }),experimentMetricSpec(row)).splitLabel;
}
function experimentGlanceCard(row,readings){
  const projected=readings.some(r=>r.source);
  const waiting=readings.some(r=>r.metric===demandProfile(row).metricLabel)?'':'<p class="glance-wait workspace-empty">主指标 · '+esc(demandProfile(row).metricLabel)+'　'+(homeReadoutCache.get(row)?.unavailable?'暂无可比数据':'等待完整日数据')+'</p>';
  const linked=projected?null:sidSpendReadings(row),pending=linked?.pending;
  const target=[experimentCalendar(row).last,row.expEnd||'9999'].sort()[0];
  const paired=linked?.groups||[],ready=paired.flatMap(g=>{
    const days=groupDays(row,g,{start:target,through:target});
    return days.length?[{sid:g.sid,zero:days[0].values[5]===0}]:[];
  });
  const zero=ready.filter(g=>g.zero).map(g=>g.sid);
  const unpaired=linked?knownArms(row).filter(a=>a.role==='treatment'&&!paired.some(g=>g.sid===a.sid)).length:0;
  const coverage=paired.length||unpaired?target+' · '+ready.length+'/'+(paired.length+unpaired)+' 组配对数据齐备'+(zero.length?' · '+zero.join('、')+' 当日零消耗':''):'';
  const decision=row.experimentDecisions?.at(-1);
  const decisionLabel=decision?'<small class="glance-decision">最近决策 · '+esc(decision.outcome)+' · '+esc(activityDayFormat.format(new Date(decision.at)))+'</small>':'';
  const evidence=projected?[]:experimentEvidence(row),primary=readings.filter(r=>r.metric===demandProfile(row).metricLabel);
  const shown=primary.flatMap(r=>evidenceForReading(evidence,r));
  const remaining=evidence.filter(e=>!shown.includes(e));
  const mix=homeDirectionMix(row,primary);
  const notice=!readings.length&&homeFeeds.get(row)?.readWarning;
  const body=(notice?'<small class="summary-read-warning">'+esc(notice)+'</small>':'')+(mix?'<small class="direction-mix">'+mix+'</small>':'')+decisionLabel+(coverage?'<p class="glance-coverage">'+esc(coverage)+'</p>':'')+waiting+readings.map(r=>experimentGlanceReading(r,primary.includes(r)?evidenceForReading(evidence,r):[],row)).join('')+evidenceMarkup(remaining,true,true)+(pending?'<p class="glance-wait">'+esc(pending)+'</p>':'');
  const groups=row.experimentArms?row.experimentArms.map(a=>a.name+' · '+a.sid).join(' / '):row.sid?'SID '+row.sid:'';
  return '<article class="glance-card" data-glance-demand="'+row.id+'" data-workspace-ready="'+Boolean(readings.length)+'"><header class="glance-context"><span class="record-title-line"><button class="glance-demand" data-id="'+row.id+'">'+esc(row.title)+'</button>'+pill(row.state,states,stateColors)+'</span><button type="button" class="mobile-exp-link" aria-label="查看'+esc(row.title)+'实验明细" data-experiment-link="'+row.id+'"'+homeReportAttrs(readings[0])+'>'+icon('right')+'</button>'+
    (groups?'<small>'+esc(groups)+'</small>':'')+'</header>'+body+
    '<footer>'+adjustGroupButton(row)+'<button class="glance-open" data-experiment-link="'+row.id+'"'+homeReportAttrs(readings[0])+'>查看实验明细</button>'+
    (!readings.length?'<button class="glance-open" data-daily-add="'+row.id+'">录入实验数据</button>':'')+'</footer></article>';
}

let glanceScope=defaultExperimentScope,glanceView=globalThis.matchMedia?.('(max-width: 700px)').matches?'cards':'table';
let deskSelection='',deskTab='evidence',deskQuery='',deskSort='',deskPlacement='';
function deskChange(r){
  if(r?.method==='did'&&r.change==null&&Number.isFinite(r.effect))return groupNumber(r.effect,r.unit==='%'?' 个百分点':r.unit,true,r.metric);
  return !r?'—':'change' in r?groupNumber(r.change,'%',true,r.metric):relativeChange(r)||'—';
}
// Use the displayed precision so a change rounded to zero stays neutral.
function homeDeltaClass(text){
  const value=Number.parseFloat(text.replaceAll(',',''));
  return 'exp-delta-'+(value>0?'up':value<0?'down':'flat');
}
function homeDeltaValue(tag,text){
  return '<'+tag+' class="home-experiment-change '+homeDeltaClass(text)+'">'+esc(text)+'</'+tag+'>';
}
function homeAuxChange(m){
  if(m?.lift==null&&Number.isFinite(m?.effect))return groupNumber(m.effect,m.unit==='%'?' 个百分点':m.unit,true,m.label);
  return groupNumber(m?.lift,'%',true,m?.label);
}
function deskAux(r,label){
  return r?.metric===label?deskChange(r):homeAuxChange(r?.metrics?.find(m=>experimentMetricLabel(m.label)===label));
}
function deskValues(v,unit,metric){
  return v==null||v===''?'—':groupNumber(Number(v),unit,false,metric);
}
function deskEvidence(row,r,pendingSid){
  const entries=r?.source?[]:experimentEvidence(row);
  if(!r)return '<p class="desk-empty">此分组暂无可比的完整日数据。</p>'+evidenceMarkup(entries.filter(e=>!pendingSid||e.group?.sid===pendingSid));
  const group=entries.length&&evidenceForReading(entries,r)[0]?.group;
  const metrics=[...(r.metrics||[])];
  const qualify=[r.start&&r.start!==r.date?r.start+' 至 '+r.date:r.date,r.kind,r.basis].filter(Boolean).join(' · ');
  return '<div class="desk-evidence-hero">'+homeCitationButton(row,r)+'<span>'+esc(r.metric+' · '+(r.comparison||'相对变化'))+'</span>'+homeDeltaValue('strong',deskChange(r))+'<small>'+esc(r.group||'实验日报')+'</small></div>'+
    '<dl class="desk-pair"><div><dt>'+homeBaseline(r)+'</dt><dd>'+esc(deskValues(r.control,r.unit,r.metric))+'</dd></div><div><dt>实验组</dt><dd>'+esc(deskValues(r.treatment,r.unit,r.metric))+'</dd></div></dl>'+
    evidenceMarkup(evidenceForReading(entries,r))+'<p class="desk-basis">'+esc(qualify)+'</p>'+
    (metrics.length?'<dl class="desk-lifts">'+metrics.map(m=>'<div><dt>'+esc(homeMetricLabel(m.label))+'</dt>'+homeDeltaValue('dd',homeAuxChange(m))+'</div>').join('')+'</dl>':'')+
    (group?'<section class="desk-trend"><h3>逐日'+esc(r.metric)+'趋势</h3><p>对照组 <i></i> 实验组 <b></b></p>'+groupMetricTrend(row,group,demandProfile(row).primary_metric)+'</section>':'');
}
function renderDeskInspector(item){
  const panel=$('#home-inspector');
  panel.hidden=!item;
  if(!item){panel.innerHTML='';return;}
  const {row,reading}=item;
  const recent=row.experimentDecisions?.at(-1);
  const tabs=[['evidence','实验证据'],['decision','回收决策']].map(([k,label])=>'<button type="button" data-desk-tab="'+k+'" aria-pressed="'+(deskTab===k)+'">'+label+'</button>').join('');
  const decision='<section class="desk-decision">'+(recent?decisionTimeline(row):'<p>本段实验尚未记录决策。</p>')+
    (row.collected?'<p>实际回收日期 · '+esc(row.collected)+'</p>':'')+
    '<button type="button" class="outline" data-recovery-action data-experiment-settings="'+row.id+'">'+(recent?'更新回收记录':'记录回收决策')+'</button></section>';
  const scope=[reading?.placement,reading?.sid?'SID '+reading.controlSid+' / '+reading.sid:''].filter(Boolean).join(' · ');
  const enterProject=typeof projectEdition!=='undefined'&&projectEdition?'<button type="button" class="outline" data-id="'+row.id+'">进入项目空间</button>':'';
  panel.innerHTML='<header><div class="inspect-heading"><span class="code">AD-'+row.id+' · '+esc(row.experimentId||'未填实验编号')+'</span><button type="button" class="glance-open" data-experiment-link="'+row.id+'"'+homeReportAttrs(reading)+'>查看实验明细</button></div><div class="record-title-line"><h2>'+esc(row.title)+'</h2>'+pill(row.state,states,stateColors)+'</div>'+(scope?'<p>'+esc(scope)+'</p>':'')+'</header>'+
    '<div class="desk-tabs" role="group" aria-label="实验详情">'+tabs+'</div>'+
    (deskTab==='evidence'?deskEvidence(row,reading,item.pendingSid):decision)+
    '<footer>'+enterProject+adjustGroupButton(row)+assistantReminderButton(row,reading)+'</footer>';
}
function glanceComparison(demands,counts){
  const entries=[];
  const placements=[...new Set(demands.flatMap(d=>d.readings.map(r=>r.placement).filter(v=>v&&v!=='全部版位')))].sort();
  if(!placements.includes(deskPlacement))deskPlacement='';
  const q=deskQuery.trim().toLowerCase();
  for(const {row,readings} of demands){
    const arms=knownArms(row);
    const primary=readings.filter(r=>r.metric===demandProfile(row).metricLabel);
    const mix=homeDirectionMix(row,primary);
    const candidates=primary.map((reading,index)=>({reading,group:reading.group||reading.metric,mix:index===0?mix:''}));
    for(const arm of arms.filter(a=>a.role==='treatment'&&!primary.some(r=>r.source))){
      if(!primary.some(r=>r.sid===arm.sid||(!r.sid&&arms.filter(a=>a.role==='treatment').length===1)))candidates.push({reading:null,pendingSid:arm.sid,group:arm.name+' · '+arm.sid});
    }
    if(!candidates.length)candidates.push({reading:null,group:homeReadoutCache.get(row)?.unavailable?'暂无可比数据':'待出数'});
    candidates.forEach(({reading,group,pendingSid,mix})=>{
      if(deskPlacement&&reading?.placement!==deskPlacement)return;
      if([row.title,'AD-'+row.id,row.experimentId,group,reading?.placement,...arms.filter(a=>a.role==='control'||reading?.source&&group.includes(a.name)).map(a=>a.sid)].join(' ').toLowerCase().includes(q)){
        entries.push({key:encodeURIComponent(JSON.stringify([row.id,runNumber(row),reading?.controlSid,reading?.sid,reading?.placement||'',group,reading?.pairKey])),row,reading,group,pendingSid,mix});
      }
    });
  }
  if(counts){
    counts.total=new Set(entries.map(e=>e.row.id)).size;
    counts.ready=new Set(entries.filter(e=>e.reading).map(e=>e.row.id)).size;
    counts.unavailable=new Set(entries.filter(e=>homeReadoutCache.get(e.row)?.unavailable).map(e=>e.row.id)).size;
  }
  if(deskSort==='name')entries.sort((a,b)=>a.row.title.localeCompare(b.row.title,'zh-CN'));
  if(deskSort==='loss'||deskSort==='gain'){
    const lift=entry=>Number.parseFloat(deskChange(entry.reading).replaceAll(',',''));
    const dir=deskSort==='loss'?1:-1;
    entries.sort((a,b)=>{
      const x=lift(a),y=lift(b);
      return !Number.isFinite(x)?Number.isFinite(y)?1:0:!Number.isFinite(y)?-1:dir*(x-y);
    });
  }
  const selected=entries.find(e=>e.key===deskSelection)||entries[0];
  deskSelection=selected?.key||'';
  renderDeskInspector(selected);
  const labels=new Set(entries.map(e=>demandProfile(e.row).metricLabel));
  const metric=labels.size===1?[...labels][0]:'主指标';
  const comparisons=new Set(entries.filter(e=>e.reading).map(e=>e.reading.comparison||'相对变化'));
  const uniform=comparisons.size===1;
  const normalized=uniform&&comparisons.has('等流量变化');
  const hasDid=entries.some(e=>e.reading?.method==='did');
  const head=['实验名称 / 分组',(hasDid?'比较基准':'对照组')+metric,'实验组'+metric,(normalized?'等流量':'')+metric+'变化','点击数变化','转化数变化','CTR 变化','CVR 变化','CPA 变化'];
  const body=entries.map(({key,row,reading:r,group,mix})=>{
    const active=key===deskSelection,delta=r?deskChange(r):homeReadoutCache.get(row)?.unavailable?'暂无可比数据':'待出数';
    return '<tr class="'+(active?'selected':'')+'" data-glance-demand="'+row.id+'" data-workspace-ready="'+Boolean(r)+'" data-desk-row="'+key+'"><th scope="row"><button type="button" aria-controls="home-inspector" aria-pressed="'+active+'" data-desk-select="'+key+'">'+esc(row.title)+'</button><small>'+esc([labels.size>1?demandProfile(row).metricLabel:'',group,mix,r?.placement,r?.kind&&r.source?r.kind:homeFeeds.get(row)?.readWarning||''].filter(Boolean).join(' · '))+'</small><span class="desk-mobile-delta">'+esc(r?.comparison==='等流量变化'?'等流量'+metric:metric)+' '+homeDeltaValue('span',delta)+'</span></th>'+
      [deskValues(r?.control,r?.unit,r?.metric),deskValues(r?.treatment,r?.unit,r?.metric),delta,...['点击','深转化','CTR','CVR','CPA'].map(label=>deskAux(r,label))].map((v,i)=>'<td class="'+(i===2?'desk-delta '+homeDeltaClass(v):i>2?homeDeltaClass(v):'')+'">'+(i===2&&r?'<button type="button" class="delta-evidence" aria-controls="home-inspector" aria-label="'+esc(row.title+' · '+group+' · '+(r.comparison||'相对变化')+' '+v+'，查看计算依据')+'">'+esc(v)+'</button>'+(!uniform?'<small>'+esc(r.comparison||'相对变化')+'</small>':''):esc(v))+'</td>').join('')+'</tr>';
  }).join('');
  const choice=(v,label,active)=>'<option value="'+esc(v)+'" '+(v===active?'selected':'')+'>'+esc(label)+'</option>';
  return '<div class="desk-controls"><label class="desk-search">'+icon('search')+'<input type="search" id="desk-search" placeholder="搜索实验名称或 SID" aria-label="搜索实验名称或 SID" value="'+esc(deskQuery)+'"></label>'+
    (placements.length?'<select id="desk-placement" aria-label="按版位筛选">'+choice('','全部版位',deskPlacement)+placements.map(v=>choice(v,v,deskPlacement)).join('')+'</select>':'')+
    '<select id="desk-sort" aria-label="排序">'+[['','默认排序'],['loss','降幅优先'],['gain','增幅优先'],['name','实验名称']].map(([v,label])=>choice(v,label,deskSort)).join('')+'</select></div><div class="tablewrap desk-table" role="region" aria-label="实验组对照" tabindex="0"><table><caption class="desk-change-caption">'+(hasDid?'DID 以对照趋势推算的实验组指标为基准。':'')+(comparisons.has('等流量变化')?'组值为原始值，等流量变化按分流量折算。':'变化为较对照组的相对变化（%）。')+'点击变化值查看依据。</caption><thead><tr>'+head.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>'+(!entries.length?'<p class="desk-empty">没有匹配的实验或分组。</p>':'');
}
document.addEventListener('click',event=>{
  const showBasis=event.target.closest('.delta-evidence');
  const tab=event.target.closest('[data-desk-tab]');
  const row=event.target.closest('[data-desk-row]');
  if(!tab&&!row)return;
  const table=document.querySelector('.desk-table'),scroll=[table?.scrollLeft||0,table?.scrollTop||0];
  if(tab)deskTab=tab.dataset.deskTab;
  if(row){deskSelection=row.dataset.deskRow;deskTab='evidence';}
  renderDemandGlance();
  const next=document.querySelector('.desk-table');if(next)next.scrollTo(...scroll);
  if(tab)document.querySelector('[data-desk-tab="'+deskTab+'"]').focus({preventScroll:true});
  else{
    const basis=showBasis&&document.querySelector('#home-inspector [data-evidence-target]');
    if(basis){basis.open=true;basis.querySelector('summary').focus({preventScroll:true});}
    else document.querySelector('[data-desk-select="'+deskSelection+'"]').focus({preventScroll:true});
    if(window.matchMedia('(max-width:900px)').matches)$('#home-inspector').scrollIntoView({block:'start'});
  }
});
document.addEventListener('change',event=>{
  const id=event.target.id;
  if(id==='desk-placement')deskPlacement=event.target.value;
  else if(id==='desk-sort')deskSort=event.target.value;
  else return;
  renderDemandGlance();document.getElementById(id)?.focus({preventScroll:true});
});
document.addEventListener('input',event=>{
  if(event.target.id!=='desk-search'||event.isComposing)return;
  deskQuery=event.target.value;
  renderDemandGlance();
  $('#desk-search').focus({preventScroll:true});
});
document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-glance-view]');if(!trigger)return;
  glanceView=trigger.dataset.glanceView;renderDemandGlance();document.querySelector('[data-glance-view="'+glanceView+'"]').focus({preventScroll:true});
});
const homeReadoutCache=new WeakMap();
// Keep one subscription per visible demand so interacting with the table does not refetch data.
const homeFeeds=new Map();
let homePaintPending=false;
function syncHomeFeeds(panel,eligible){
  if(!panel.parentElement||typeof customElements==='undefined'||demoMode)return;
  const wanted=new Set(eligible.filter(r=>r.visibility!=='private'));
  for(const [row,node] of homeFeeds){
    if(!wanted.has(row)||node.dataset.company!==companyId){node.remove();homeFeeds.delete(row);}
  }
  for(const row of wanted){
    if(homeFeeds.has(row))continue;
    const node=document.createElement('experiment-availability');
    Object.assign(node.dataset,{company:companyId,demand:String(row.id),segment:String(runNumber(row)),analysisMetric:row.analysisMetric||'',compact:'1'});
    node.hidden=true;
    node.homePanel=panel;
    node.homeReceive=(run,failed,warning='')=>{
      if(!homeFeeds.has(row)||node.dataset.company!==companyId)return;
      const previousFailure=node.failed;node.failed=failed;
      node.readWarning=warning;
      if(previousFailure===failed&&JSON.stringify(node.run)===JSON.stringify(run))return;
      node.run=run;
      if(homePaintPending||view.nav!=='首页')return;
      homePaintPending=true;
      (globalThis.requestAnimationFrame||queueMicrotask)(()=>{
        homePaintPending=false;
        if(view.nav!=='首页')return;
        const focused=document.activeElement,field=panel.contains(focused)&&focused.id;
        const cursor=field==='desk-search'?[focused.selectionStart,focused.selectionEnd]:null;
        const table=panel.querySelector('.desk-table'),scroll=[table?.scrollLeft||0,table?.scrollTop||0];
        renderDemandGlance();
        if(field){const next=document.getElementById(field);next?.focus({preventScroll:true});if(cursor)next?.setSelectionRange(...cursor);}
        if(table)panel.querySelector('.desk-table')?.scrollTo(...scroll);
      });
    };
    homeFeeds.set(row,node);panel.before(node);
  }
}
function homeDidReading(candidate,group,placement,w,source,row){
  if(!candidate)return null;
  const values=candidate.net;
  const metric=experimentMetricSpec(row),main=values[metric.key];
  return {method:'did',source,pairKey:candidate.pairKey,metric:metric.label,unit:homeMetricUnit(metric.key),group,placement,start:w.start,date:w.end,
    kind:(source==='external'?'外部取数':'工作区')+' · DID 实验',comparison:Number.isFinite(candidate.lift)?'DID 相对净变化':'DID 净变化',basis:'基准为按对照组趋势推算的实验组指标',
    control:main.reference,treatment:main.reference+main.effect,change:candidate.lift,effect:main.effect,
    metrics:Object.entries(poolMetricNames).filter(([k])=>k!==metric.key).map(([k,label])=>({label,lift:candidate.changes[k],effect:values[k]?.effect,unit:homeMetricUnit(k)}))};
}
function homeMetricUnit(key){return ({cost:'元',cpa:'元',ctr:'%',cvr:'%'})[key]||'次';}
function homeExternalReadings(run,w){
  const source=run?.aggregation==='workspace'?'workspace':'external';
  if(!run)return [];
  if(w){
    if(!run.did||['start','intervention','end','baselineEnd'].some(k=>w[k]!==run.did[k]))return [];
    return externalDidCandidates(run).map(c=>homeDidReading(c,c.group,c.placement,c.start?{start:c.start,end:c.date}:w,source,run));
  }
  const metric=experimentMetricSpec(run),factor=['ctr','cvr'].includes(metric.key)?100:1;
  return externalOrdinaryCandidates(run).map(c=>({source,method:'ordinary',pairKey:c.pairKey,metric:metric.label,unit:homeMetricUnit(metric.key),
    group:c.group,placement:c.placement,start:c.start,date:c.date,kind:[(source==='workspace'?'工作区':'外部取数')+' · 普通实验',overviewBasis(run)].filter(Boolean).join(' · '),comparison:'相对变化',
    basis:run.overview?'全部版位 · 本段完整日累计':run.aggregation==='source_group_mean'?'组均值 · 最近完整日':'组总量 · 最近完整日',
    control:run.overview?overviewValue(c.baseline,metric.key):externalDirectionValue(c.baseline,metric.key)*factor,treatment:run.overview?overviewValue(c.values,metric.key):externalDirectionValue(c.values,metric.key)*factor,change:c.lift,
    metrics:Object.entries(poolMetricNames).filter(([k])=>k!==metric.key).map(([k,label])=>({label,lift:c.changes?c.changes[k]:measuredDirection(externalDirectionValue(c.baseline,k),externalDirectionValue(c.values,k))?.lift}))}));
}
function homeReadouts(row,today){
  const feed=homeFeeds.get(row),warning=feed?.readWarning;
  const key=today+'/'+demandProfile(row).primary_metric+'/'+(warning||''),run=feed?.run;
  const cached=homeReadoutCache.get(row);
  if(cached?.key===key&&cached.run===run)return cached.readings;
  const w=summaryDidWindow(row);
  const external=demoMode&&row.visibility!=='private'?demoExperimentSummary(row,w?'did':'ordinary'):run;
  const overview=external||(typeof workspaceSegmentOverview==='function'&&workspaceSegmentOverview(row));
  let readings=homeExternalReadings(overview,w);
  if(!readings.length&&!overview?.overview){
    if(w){
      const sources=didSources(row,w);
      readings=workspaceDidComparisons(row,w).map(p=>homeDidReading(didCandidate(didSummaryValues(p),p.label,false,row),p.label,
        sources.find(s=>s.key===p.key)?.group.placement,w,'workspace',row)).filter(Boolean);
    }else readings=currentExperimentReadouts(row);
  }
  if(warning)readings=readings.map(r=>({...r,kind:[warning,r.kind].filter(Boolean).join(' · ')}));
  const unavailable=!readings.length&&overview&&overviewHasPairs(overview,w);
  homeReadoutCache.set(row,{key,run,readings,unavailable});
  return readings;
}
function renderDemandGlance(){
  const panel=$('#demand-glance');
  const active=rows.filter(r=>!r.archived);
  const today=reportToday();
  const eligible=active.filter(r=>hasLinkedExperiment(r)&&matchesExperimentScope(r,glanceScope));
  syncHomeFeeds(panel,eligible);
  const demands=eligible.map(row=>({row,readings:homeReadouts(row,today)}));
  demands.sort((a,b)=>(b.readings[0]?.date||'').localeCompare(a.readings[0]?.date||'')||byPoolRank(a.row,b.row));
  const counts={total:demands.length,ready:demands.filter(item=>item.readings.length).length,
    unavailable:demands.filter(item=>homeReadoutCache.get(item.row)?.unavailable).length};
  const comparison=glanceView==='table'&&demands.length?glanceComparison(demands,counts):'';
  const modes='<div class="compare-modes" aria-label="展示方式" role="group">'+[['cards','卡片'],['table','对照表']].map(([key,label])=>'<button type="button" data-glance-view="'+key+'" aria-pressed="'+(glanceView===key)+'">'+label+'</button>').join('')+'</div>';
  const changes=typeof glanceChanges==='function'?glanceChanges(active,demands,panel.querySelector?.('.home-changes')?.open):'';
  const coverage=counts.ready+' 项需求有数据 · '+(counts.total-counts.ready-counts.unavailable)+' 项待出数'+(counts.unavailable?' · '+counts.unavailable+' 项暂无可比数据':'');
  const heading=changes+'<header class="glance-head"><h2>'+(glanceScope==='全部'?'全部实验表现':glanceScope+'需求表现')+'</h2>'+modes+experimentScopeButtons('data-glance-scope',glanceScope)+'<span data-glance-coverage>'+coverage+'</span></header>';
  if(glanceView!=='table'||!demands.length)renderDeskInspector(null);
  if(demands.length){
    panel.innerHTML=heading+(glanceView==='table'?comparison:'<div class="glance-grid">'+demands.map(({row,readings})=>experimentGlanceCard(row,readings)).join('')+'</div>');
    if(typeof updateExperimentCoverage==='function')updateExperimentCoverage();
    return;
  }
  if(glanceScope!=='全部'){
    panel.innerHTML=heading+'<div class="glance-empty"><p>没有符合「'+glanceScope+'」状态的关联需求。</p></div>';return;
  }
  const action=active.length?'<button class="outline" data-daily-add="'+active[0].id+'">录入实验数据</button>':'<button class="outline" data-glance-create>新建需求</button>';
  const message=active.length?'还没有需求关联实验数据。':'创建第一条需求后，即可关联实验并查看指标对比。';
  panel.innerHTML=heading+'<div class="glance-empty"><p>'+message+'</p>'+action+'</div>';
}

document.addEventListener('click',e=>{
  const b=e.target.closest('[data-glance-scope]');if(!b)return;
  glanceScope=b.dataset.glanceScope;renderDemandGlance();
  document.querySelector('[data-glance-scope="'+glanceScope+'"]').focus({preventScroll:true});
});

function poolExperimentCell(row){
  const linked=hasLinkedExperiment(row),action=row.archived?'data-id':linked?'data-experiment-link':'data-daily-add';
  const result=linked?poolExperimentResult(row):'暂无实验数据';
  return '<button type="button" class="pool-exp-summary" '+action+'="'+row.id+'">'+result+'</button>';
}
function poolBoardExperiment(row){
  if(!hasLinkedExperiment(row))return '';
  return '<span class="board-exp-data" aria-label="实验数据">'+poolExperimentResult(row)+'</span>';
}
globalThis.matchMedia?.('(min-width:701px)').addEventListener('change',()=>{
  if(view.nav==='需求空间'&&view.layout==='list')draw();
});
let mobileFullTable=false;
try{mobileFullTable=localStorage.getItem('flowdesk-pool-all-columns')==='1';}catch{}
document.addEventListener('click',event=>{
  if(!event.target.closest('[data-pool-density]'))return;
  mobileFullTable=!mobileFullTable;
  try{if(!demandPreferenceKey)localStorage.setItem('flowdesk-pool-all-columns',mobileFullTable?'1':'0');}catch{}
  draw();
  document.querySelector('[data-pool-density]')?.focus({preventScroll:true});
});
function poolPlacementCell(row){
  const text=esc(demandPlacementLabel(row));
  if(row.archived||workspaceState?.access?.publicReadOnly)return text;
  const id='demand-placements-'+row.id;
  return '<button type="button" class="cell-value pool-placement-trigger" id="'+id+'" popovertarget="'+id+'-menu" aria-label="编辑流量版位：'+esc(row.title)+'" title="'+text+'"><span>'+text+'</span>'+icon('down')+'</button>'+
    '<div popover="auto" class="pick-options pool-placement-menu" id="'+id+'-menu" data-pick="'+id+'" data-placement-row="'+row.id+'" role="group" aria-label="选择流量版位"></div>';
}
document.addEventListener('beforetoggle',event=>{
  const menu=event.target;
  if(event.newState!=='open'||!menu.matches?.('.pool-placement-menu'))return;
  const row=rows.find(r=>r.id===Number(menu.dataset.placementRow));
  if(!row)return;
  const selected=row.placements||[];
  menu.dataset.original=JSON.stringify(selected);
  menu.innerHTML='<div class="pick-head"><strong>流量版位</strong></div>'+demandPlacementChoices(selected)+
    '<div class="placement-actions"><button type="button" class="outline" popovertarget="'+menu.id+'" popovertargetaction="hide">取消</button><button type="button" class="primary" data-save-placements>保存</button></div>';
},true);
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-save-placements]');
  if(!button||button.disabled)return;
  const menu=button.closest('.pool-placement-menu');
  const row=rows.find(r=>r.id===Number(menu.dataset.placementRow));
  if(!row||row.archived||workspaceState?.access?.publicReadOnly)return;
  const before=row.placements||[];
  if(JSON.stringify(before)!==menu.dataset.original){
    menu.hidePopover();render();toast('流量版位已更新，请重新选择');return;
  }
  const selected=placementValues(menu);
  if(JSON.stringify(before)===JSON.stringify(selected)){menu.hidePopover();return;}
  const now=new Date().toISOString(),log={at:now,text:'流量版位由「'+(before.join('、')||'未指定')+'」调整为「'+(selected.join('、')||'未指定')+'」'};
  button.disabled=true;
  if(!await save(rows.map(r=>r.id===row.id?{...withDemandPlacements(r,selected),updated:now,logs:[...(r.logs||[]),log]}:r))){button.disabled=false;return;}
  if(menu.isConnected)menu.hidePopover();
  render();document.getElementById(menu.dataset.pick)?.focus({preventScroll:true});toast('流量版位已保存');
});
// Selection lives in this rendered page only. Sorting, paging or filtering replaces it.
function poolBatchAllowed(){
  const access=workspaceState?.access;
  return view.nav==='需求空间'&&view.layout==='list'&&!!access&&!access.restricted&&!access.assignedProgress&&!access.publicReadOnly
    &&(demoMode||FlowTeam.isSystem(access.managementRole))&&workspaceState.projection!=='home';
}
function poolBatchCheck(row){
  const label=row?'选择需求 '+row.title:'选择本页全部需求';
  return '<button type="button" role="checkbox" aria-checked="false" class="pool-batch-check" '+(row?'data-pool-select="'+row.id+'"':'data-pool-all')+
    ' title="'+esc(label)+'" aria-label="'+esc(label)+'"><span>'+icon('check')+'</span></button>';
}
function poolBatchBar(){
  return '<div class="pool-batch-bar" data-batch-company="'+esc(companyId)+'" hidden><strong role="status" title="翻页或重新筛选后清空选择"></strong>'+
    '<button type="button" data-pool-all>全选本页</button><button type="button" data-pool-clear>取消选择</button>'+
    '<button type="button" class="primary" data-pool-batch-edit>批量编辑</button></div>';
}
function poolBatchPlan(records,ids,owners,engineers,priority){
  if(priority&&!prs.includes(priority))throw Error('请选择有效的优先级。');
  for(const [role,people] of [['owners',owners],['engineers',engineers]]){
    if(!people.length)continue;
    const allowed=new Map(assignmentOptions([],role));
    if(personnelReadOnly()||people.some(id=>!allowed.has(id)))throw Error('成员名单或分配权限已变化，请重新选择。');
  }
  const byId=new Map(records.map(row=>[row.id,row]));
  return ids.map(id=>{
    const row=byId.get(id);
    if(!row||row.archived)throw Error('所选需求已变化，请刷新后重新选择。');
    const patch={},notes=[];
    const previous=storedDemandOwners(row),added=owners.filter(id=>!previous.includes(id));
    if(added.length){
      patch.owners=[...new Set([...previous,...added])];patch.owner=patch.owners.join('、');
      notes.push('追加负责人 '+added.map(assignmentDisplay).join('、'));
    }
    const extra=engineers.filter(id=>!row.engineers?.includes(id));
    if(extra.length){
      patch.engineers=[...(row.engineers||[]),...extra];
      notes.push('追加研发 '+extra.map(assignmentDisplay).join('、'));
    }
    if(priority&&priority!==row.priority){
      patch.priority=priority;
      notes.push('优先级 '+row.priority+' → '+priority);
    }
    return {row,patch,notes};
  });
}
function poolBatchRecords(records,plan,now){
  const changes=new Map(plan.filter(item=>item.notes.length).map(item=>[item.row.id,item]));
  return records.map(row=>{
    const item=changes.get(row.id);
    if(!item)return row;
    const log={at:now,text:'批量编辑 · '+item.notes.join('，')};
    return {...row,...item.patch,updated:now,logs:[...(row.logs||[]),log]};
  });
}
function openPoolBatch(ids,bar){
  const state=workspaceState,revision=state.revision,company=companyId,identity=state.access.preferenceOwner;
  const records=databaseRecords('demands'),selected=new Set(ids);
  const scope=(verifyPage=true)=>{
    if(!poolBatchAllowed()||state!==workspaceState||company!==companyId||identity!==state.access.preferenceOwner||
       revision!==state.revision||records!==databaseRecords('demands')||!bar.isConnected||!ids.length||selected.size!==ids.length)return false;
    if(!verifyPage)return true;
    const page=filtered().slice((view.page-1)*per,view.page*per);
    return ids.every(id=>page.some(row=>!row.archived&&row.id===id));
  };
  if(!scope()){toast('需求列表已变化，请重新选择');return;}
  const targets=records.filter(row=>selected.has(row.id));
  const memberFields=personnelReadOnly()?'<p>当前账号只能批量调整优先级。</p>':
    !assignmentPeople().length?'<p>暂无可分配成员。<a href="#company/access" target="_blank" rel="noopener">前往设置登记成员 ↗</a>，登记后请重新载入本页。</p>':
    '<p>只追加所选成员，已有成员会保留，重复人员自动跳过。</p>'+personPicker('owner',[])+personPicker('engineers',[]);
  openDialog(dhead('批量编辑 · 本页已选 '+ids.length+' 条')+'<form id="pool-batch-form"><div class="dbody">'+memberFields+
    '<label class="field">优先级<select name="priority"><option value="">保留各自优先级</option>'+prs.map(p=>'<option>'+esc(p)+'</option>').join('')+'</select></label>'+
    '<h3>变更预览</h3><ol data-batch-preview></ol><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button class="outline" type="button" data-close>取消</button><button type="submit" class="primary" disabled>确认修改</button></div></form>');
  const form=dialog.querySelector('#pool-batch-form'),error=form.querySelector('[role=alert]'),submit=form.querySelector('[type=submit]');
  const preview=(verifyPage=false)=>{
    try{
      if(!scope(verifyPage))throw Error('公司、权限或需求列表已变化，请取消后重新选择。');
      const fd=new FormData(form);
      const plan=poolBatchPlan(targets,ids,selectedPeople(fd,'owner'),selectedPeople(fd,'engineers'),fd.get('priority'));
      const count=plan.filter(item=>item.notes.length).length;
      form.querySelector('[data-batch-preview]').innerHTML=plan.map(({row,notes})=>
        '<li><strong>'+esc(row.title)+(row.visibility==='private'?' · 仅自己可见':'')+'</strong><span>'+esc(notes.join('，')||'保持不变')+'</span></li>').join('');
      submit.textContent=count?'确认修改 '+count+' 条':'确认修改';
      submit.disabled=!count;error.textContent='';
      return count?plan:null;
    }catch(e){submit.disabled=true;error.textContent=e.message;return null;}
  };
  form.onchange=()=>preview();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(form.inert||!form.isConnected||!dialog.open)return;
    const plan=preview(true);
    if(!plan)return;
    form.inert=true;form.setAttribute('data-editor-saving','');form.setAttribute('aria-busy','true');
    submit.textContent='保存中…';
    try{
      // Patch the original database records; the display list also contains derived ranks.
      const demands=poolBatchRecords(records,plan,new Date().toISOString());
      const refreshed=await writeCollections({demands});
      if(company!==companyId||identity!==workspaceState.access?.preferenceOwner)return;
      if(!refreshed)updateRowsFromDatabase();
      dialog.close();render();toast('已修改 '+plan.filter(item=>item.notes.length).length+' 条需求');
    }catch(e){
      form.inert=false;form.removeAttribute('data-editor-saving');form.removeAttribute('aria-busy');
      preview();error.textContent=e.message||'保存失败，请重试。';
    }
  };
  preview();
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-pool-select],[data-pool-all],[data-pool-clear],[data-pool-batch-edit]');
  if(!button||!poolBatchAllowed())return;
  const root=button.closest('#results'),bar=root?.querySelector('.pool-batch-bar');
  if(!bar||bar.dataset.batchCompany!==companyId)return;
  const checks=[...root.querySelectorAll('[data-pool-select]')];
  const selected=item=>item.getAttribute('aria-checked')==='true';
  const set=(item,on)=>{
    item.setAttribute('aria-checked',String(on));
    item.closest('tr').classList.toggle('pool-batch-selected',on);
  };
  if(button.hasAttribute('data-pool-batch-edit')){
    openPoolBatch(checks.filter(selected).map(item=>Number(item.dataset.poolSelect)),bar);return;
  }
  if(button.hasAttribute('data-pool-select'))set(button,!selected(button));
  else{
    const on=button.hasAttribute('data-pool-all')&&!checks.every(selected);
    for(const check of checks)set(check,on);
  }
  const count=checks.filter(selected).length;
  bar.hidden=!count;
  bar.querySelector('strong').textContent='本页已选 '+count+' / '+checks.length+' 条';
  bar.querySelector('[data-pool-all]').hidden=count===checks.length;
  const all=root.querySelector('thead [data-pool-all]');
  all.setAttribute('aria-checked',count===checks.length?'true':count?'mixed':'false');
  if(button.closest('.pool-batch-bar')&&(bar.hidden||button.hidden))(bar.hidden?checks[0]:bar.querySelector('[data-pool-batch-edit]')).focus({preventScroll:true});
});

function poolTable(data) {
  const batch=data.length&&poolBatchAllowed();
  const compact=!mobileFullTable&&globalThis.matchMedia?.('(min-width:701px)').matches;
  const fields=compact?poolColumns.filter(c=>!['priority','placements','updated'].includes(c.field)):poolColumns;
  const updated = view.nav==='已归档'||view.order==='updated';
  const head=fields.map(column=>{
    const {field,label}=column;
    const sorted=field==='rank'||field==='updated', active=field===(updated?'updated':'rank');
    const order=active?(updated?'descending':'ascending'):'none';
    const caption=sorted?'<button class="sort-field" data-sort="'+field+'">'+label+(active?(updated?' ↓':' ↑'):'')+'</button>':label;
    return '<th scope="col" data-pool-heading="'+field+'"'+(sorted?' aria-sort="'+order+'"':'')+'>'+(field==='title'&&batch?poolBatchCheck(): '')+caption+poolResizeHandle(column)+'</th>';
  }).join('');
  const body = data.map(r=>{
    const colors = catColors[cats.indexOf(r.cat)];
    const title='<button type="button" class="cell-value title-value" title="'+esc(r.title)+'" data-id="'+r.id+'">'+esc(r.title)+'</button>';
    const rename=workspaceState?.access?.publicReadOnly?'':'<button type="button" data-field="title" class="rename-demand" title="编辑需求名称" aria-label="编辑需求名称：'+esc(r.title)+'">'+icon('pencil')+'</button>';
    const category = selectCell(r,'cat',cats,esc(r.cat));
    const name = '<div class="requestname">'+(batch?poolBatchCheck(r):'<button class="tile" data-id="'+r.id+'" aria-label="打开需求详情" style="'+tint(colors)+'">'+icon(colors[2])+'</button>')+'<div><span class="editable pool-title-line">'+title+rename+'</span>'+
      '<div class="meta"><button data-id="'+r.id+'" class="code req-code">AD-'+r.id+'</button>'+(r.visibility==='private'?'<small class="privacy-mark">仅自己可见</small>':'')+'<i></i>'+category+'</div></div></div>';
    const priority = selectCell(r,'priority',prs,pill(r.priority,prs,prColors,true));
    const rank = r.archived ? '—' : cellButton(r,'rank','<span class="rank-number">#'+r.rank+'</span>');
    const status = selectCell(r,'state',states,pill(r.state,states,stateColors));
    const owner = demandPersonCell(r,'owner');
    const actions='<div class="pool-row-actions">'+adjustGroupButton(r)+'<button type="button" class="glance-open" data-edit-demand="'+r.id+'">编辑</button></div>';
    const prd=safeHttpUrl(r.prdUrl);
    const documentLink=prd?'<a class="pool-prd-link" href="'+esc(prd)+'" target="_blank" rel="noopener noreferrer" aria-label="打开需求文档：'+esc(r.title)+'">打开文档 ↗</a>':'—';
    const cells={title:name,actions,priority,rank,state:status,owner,engineers:demandPersonCell(r,'engineers'),prdUrl:documentLink,placements:poolPlacementCell(r),updated:displayDate(r.updated),experiment:poolExperimentCell(r)};
    const classes={updated:'date',experiment:'pool-exp-cell'};
    return '<tr data-id="'+r.id+'">'+fields.map(({field})=>
      '<td data-pool-field="'+field+'"'+(classes[field]?' class="'+classes[field]+'"':'')+'>'+cells[field]+'</td>').join('')+'</tr>';
  }).join('') || '<tr><td colspan="'+fields.length+'" class="empty">没有符合条件的需求</td></tr>';
  const columns='<colgroup>'+fields.map(c=>'<col class="'+c.field+'-col">').join('')+'</colgroup>';
  const widths=Array.from(poolWidths,([field,width])=>'--width-'+field+':'+width+'px').join(';');
  const density='<button type="button" class="outline mobile-density" data-pool-density aria-pressed="'+mobileFullTable+'" title="'+(mobileFullTable?'返回摘要':'显示全部字段，可单独调整每列宽度')+'">'+(mobileFullTable?'返回摘要':'查看全部字段')+'</button>';
  return density+'<div class="tablewrap '+(mobileFullTable?'pool-full':'pool-compact')+'"><table class="demand-table" style="'+widths+'">'+columns+'<thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>'+(batch?poolBatchBar():'');
}

async function quickSave(id,field,raw,previous) {
  const editor=field==='title'&&activeCell?.field===field&&activeCell.id===id?activeCell:null;
  if(editor?.saving)return;
  const value = String(raw).trim();
  const current=rows;
  const row = current.find(r=>r.id===id);
  if (!row || String(row[field])!==String(previous)) {
    rows=current; render(); toast('该字段已更新，请核对后再编辑'); return;
  }
  const max=current.filter(r=>!r.archived).length;
  if ((field==='rank' && (row.archived||!validRank(value,max))) || !value) {
    toast(field==='rank'?'请输入 1 至 '+max+' 的整数名次':'请填写'+poolLabels[field]); return;
  }
  const choices={priority:prs,state:states,cat:cats}[field];
  if (choices && !choices.includes(value)) return;
  if (String(row[field])===value) { closeCell();render(); return; }
  const now=new Date().toISOString();
  const log=poolLabels[field]+'由「'+row[field]+'」调整为「'+value+'」';
  const updated=current.map(r=>r.id!==id?r:{...r,[field]:field==='rank'?r.rank:value,updated:now,logs:[...r.logs,{at:now,text:log}]});
  const next=field==='rank'?rankPool(updated,id,Number(value)):updated;
  if(editor)editor.saving=true;
  let saved;
  try{saved=await save(next);}
  finally{if(editor)editor.saving=false;}
  if (!saved) {
    if (choices) {
      const select=document.querySelector('tr[data-id="'+id+'"] [data-quick-select="'+field+'"]');
      const latest=rows.find(r=>r.id===id);
      if (select?.value===value && latest) select.value=latest[field];
    }
    return;
  }
  if (field==='rank' && view.order!=='updated') {
    const index=filtered().findIndex(r=>r.id===id);
    if (index>=0) view.page=Math.floor(index/per)+1;
  }
  // A response acknowledges only the text that was submitted. The editor may
  // already contain a second draft, even if filtering has detached the cell.
  let pendingTitle=false,selection;
  if(editor&&rows.find(r=>r.id===id)?.title===value){
    const current=activeCell?.key===editor.key&&activeCell.field==='title'?activeCell:null;
    const input=current?.host.querySelector('input');
    const latest=input?.value??titleDrafts.get(editor.key)?.value;
    if(current)current.previous=value;
    if(latest!=null&&latest!==raw&&latest!==value){
      pendingTitle=true;
      titleDrafts.set(editor.key,{id,previous:value,value:latest});
      if(input&&document.activeElement===input)selection=[input.selectionStart,input.selectionEnd];
    }else{
      if(input)input.value=value;
      titleDrafts.delete(editor.key);
    }
  }
  if (field==='state') refreshDemandState(id);
  else render();
  if(selection&&activeCell?.key===editor.key&&activeCell.field==='title'){
    const input=activeCell.host.querySelector('input');
    input?.focus({preventScroll:true});input?.setSelectionRange(...selection);
  }
  toast(pendingTitle?'已保存提交的名称，后续修改尚未保存':poolLabels[field]+'已保存');
}

let personEditor=null;
document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-person-field]');
  if(!trigger)return;
  const row=rows.find(r=>r.id===Number(trigger.dataset.personRow));
  if(!row||row.archived)return;
  const field=trigger.dataset.personField;
  const people=field==='owner'?storedDemandOwners(row):row.engineers||[];
  personEditor={id:row.id,field,initial:JSON.stringify(people)};
  const content=field==='owner'?liveOwnerPicker(people):personPicker(field,people);
  openDialog(dhead(field==='engineers'?'编辑研发':'编辑负责人',row.title)+'<form id="person-editor"><div class="dbody">'+content+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存</button></div></form>');
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id!=='person-editor')return;
  event.preventDefault();
  const {id,field,initial}=personEditor;
  const row=rows.find(r=>r.id===id);
  const error=form.querySelector('[role=alert]');
  if(!row||row.archived||JSON.stringify(field==='owner'?storedDemandOwners(row):row.engineers||[])!==initial){error.textContent='人员已更新，请重新打开。';return;}
  const people=selectedPeople(new FormData(form),field);
  if(initial!==JSON.stringify(people)){
    const value=field==='owner'?people.join('、'):people;
    const label=field==='engineers'?'研发':'负责人',now=new Date().toISOString();
    const display=v=>Array.isArray(v)?v.join('、')||'未分配':v||'未分配';
    const log={at:now,text:label+'由「'+display(row[field])+'」调整为「'+display(value)+'」'};
    const next={...row,[field]:value,...(field==='owner'?{owners:people}:{}),updated:now,logs:[...row.logs,log]};
    if(!await save(rows.map(r=>r.id===id?next:r)))return;
  }
  const left=document.querySelector('.gscroll')?.scrollLeft;
  dialog.close();render();
  const scroll=document.querySelector('.gscroll');
  if(scroll&&left!=null)scroll.scrollLeft=left;
  toast('已保存');
});

let activeCell = null;
const titleDrafts=new Map();
function titleDraftKey(id){
  return JSON.stringify([companyId,workspaceState.access?.preferenceOwner,id]);
}
function closeCell(keep=false) {
  if(activeCell?.field==='title'){
    const {id,previous,key,host}=activeCell;
    const value=host.querySelector('input')?.value;
    if(keep&&value!=null&&value!==previous)titleDrafts.set(key,{id,previous,value});
    else titleDrafts.delete(key);
  }
  if (activeCell?.host.isConnected) activeCell.host.innerHTML=activeCell.html;
  activeCell=null;
}

function restoreTitleScratch(root){
  for(const [key,draft] of titleDrafts){
    if(key!==titleDraftKey(draft.id))continue;
    const row=rows.find(r=>r.id===draft.id);
    if(!row||row.title!==draft.previous){titleDrafts.delete(key);continue;}
    const button=root.querySelector('tr[data-id="'+draft.id+'"] [data-field="title"]');
    if(button){openCell(button,draft);break;}
  }
}
function openCell(button,draft=null) {
  if(activeCell?.field==='title'&&activeCell.host.querySelector('input')?.value!==activeCell.previous&&
      !confirm('需求名称尚未保存，放弃修改并编辑其他字段？'))return;
  closeCell();
  const field=button.dataset.field, id=Number(button.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id), host=button.closest('.editable');
  if (!row || !host) return;
  activeCell={id,field,key:titleDraftKey(id),previous:row[field],host,html:host.innerHTML};
  const max=rows.filter(r=>!r.archived).length;
  const attrs=field==='rank'?'type="number" min="1" max="'+max+'" step="1"':'type="text" maxlength="'+(field==='title'?100:30)+'"';
  host.innerHTML='<form class="cell-form"><input required '+attrs+' aria-label="'+poolLabels[field]+'" value="'+esc(row[field])+'"><button type="submit" title="保存" aria-label="保存">✓</button><button type="button" data-cancel-cell title="取消" aria-label="取消">×</button></form>';
  const input=host.querySelector('input');
  if(field==='title')draft??=titleDrafts.get(activeCell.key);
  if(draft&&draft.previous===row.title){input.value=draft.value;input.title='尚未保存，按 Enter 保存或 Esc 取消';}
  else{input.focus();input.select();}
}

document.addEventListener('submit',event=>{
  if (!event.target.matches('.cell-form') || !activeCell) return;
  event.preventDefault();
  const {id,field,previous}=activeCell;
  const input=event.target.querySelector('input');
  if (!input.value.trim()) {input.setCustomValidity('请填写'+poolLabels[field]);input.reportValidity();return;}
  quickSave(id,field,input.value,previous);
});
document.addEventListener('input',event=>{
  if(event.target.closest('.cell-form')) event.target.setCustomValidity('');
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && event.target.closest('.cell-form')) {
    const host=activeCell?.host;
    closeCell();host?.querySelector('[data-field]')?.focus();
  }
});
document.addEventListener('change',event=>{
  const field=event.target.dataset.quickSelect;
  if (!field) return;
  const id=Number(event.target.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id);
  if(row) quickSave(id,field,event.target.value,row[field]);
});
