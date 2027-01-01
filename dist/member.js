'use strict';

// A replaced workspace is also the cancellation token for reads started by its old UI.
function clearMemberAccess(state,status){
  if(!state?.access?.restricted||state!==workspaceState||![401,403].includes(status))return false;
  const {companyId}=state.access;
  workspaceState={access:{restricted:true,companyId,companies:[]},records:{demands:[]}};
  if(typeof pendingWorkspaceMutation!=='undefined'&&pendingWorkspaceMutation?.companyId===companyId)pendingWorkspaceMutation=null;
  const panel=document.getElementById('detail');
  if(panel?.open)panel.close();
  panel?.replaceChildren();
  renderMemberWorkspace(workspaceState,'访问权限已变更，请重新登录或联系管理员。');
  return true;
}

function identityBadge(viewer){
  if(!viewer?.name)return '';
  const name=viewer.name,role=viewer.roles?.join('、')||'当前公司暂无角色';
  const label=esc(name+' · '+role);
  const route=viewer.guest?(window.location.pathname||'/')+(window.location.search||'')+(window.location.hash||''):'';
  const roleText=viewer.guest?'<a href="/signin-with-chatgpt?return_to='+encodeURIComponent(route)+'" target="_top">登录</a> · '+esc(role):esc(role);
  return '<span class="avatar me identity-avatar" aria-hidden="true" title="'+label+'">'+esc(Array.from(name)[0].toUpperCase())+'</span>'+
    '<span class="identity-copy" title="'+label+'"><b>'+esc(name)+'</b><small>'+roleText+'</small></span>';
}

function memberDemandTable(demands,editable,canReadAudit){
  if(!demands.length)return '<p class="member-empty">当前空间没有可查看的需求。</p>';
  const rows=demands.map(row=>{
    const link=safeHttpUrl(row.prdUrl);
    const schedule=row.planStart||row.planEnd?pairDates(row.planStart,row.planEnd):'待排期';
    const edit=editable&&row.canEditDelivery?'<details class="member-editor" name="delivery"><summary>调整排期</summary>'+
      '<form><label>研发开始<input name="planStart" type="date" value="'+esc(row.planStart)+'"></label>'+
      '<label>研发结束<input name="planEnd" type="date" value="'+esc(row.planEnd)+'"></label>'+
      '<button class="primary" type="submit">保存排期</button></form></details>':'';
    return '<tr data-member-demand="'+esc(row.id)+'"><th scope="row"><small>AD-'+esc(row.id)+'</small><strong>'+esc(row.title)+'</strong>'+
      (link?'<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">查看 PRD</a>':'')+(canReadAudit?'<button type="button" class="outline" data-member-audit="'+esc(row.id)+'">操作记录</button>':'')+'</th>'+
      '<td>'+esc(row.state)+'</td><td>'+esc((row.placements||[]).join('、')||'未指定')+'</td><td>'+esc(schedule)+edit+'</td></tr>';
  });
  return '<div class="member-scroll"><table><thead><tr><th>需求</th><th>状态</th><th>流量版位</th><th>研发排期</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
}

function memberHasExperiment(r){
  return !!(r.segment||r.launchDate||r.sidStart||r.expStart||r.expEnd||r.latestDay||r.collected||r.state==='实验中');
}
function memberDateLine(label,start,end){
  if(!start&&!end)return '';
  return '<div><small>'+label+'</small> '+esc(end?pairDates(start,end):start)+'</div>';
}
function memberProjectTitle(row){
  return '<small>AD-'+esc(row.id)+'</small><strong>'+esc(row.title)+'</strong>';
}
function memberSchedule(r){
  return memberDateLine('产品设计',r.productDesignStart,r.productDesignEnd)+memberDateLine('技术 / 设计',r.technicalDesignStart,r.technicalDesignEnd)+
    memberDateLine('待排期',r.scheduleQueueDate)+memberDateLine('研发',r.planStart,r.planEnd)+memberDateLine('实验观察',r.expStart,r.expEnd)+memberDateLine('暂停',r.pauseDate)+memberDateLine('需求结束',r.demandEnd);
}
function memberStatus(row){return pill(row.state,states,stateColors);}
function memberExternalSummary(row,company,expanded=false){
  return row.segment&&typeof externalAvailabilityLabel==='function'?experimentDirectionLabel(row,[],company)+externalAvailabilityLabel(row,expanded,company):'';
}
function memberPoolExperiment(row,company){
  if(!row.segment||typeof poolExperimentResult!=='function')return '';
  if(!row.experimentReadout&&row.latestDay){
    return '<div class="pool-experiment-result"><span class="pool-experiment-pending">工作区最近出数 '+esc(row.latestDay)+'</span></div>';
  }
  const readings=row.experimentReadout?currentExperimentReadouts(row.experimentReadout):[];
  return poolExperimentResult(row,readings,company);
}
function memberProjectList(rows,company){
  if(!rows.length)return '<p class="member-empty">当前没有分配给你的项目。被选为需求负责人或参与研发后，可在这里查看进度。</p>';
  const body=rows.map(r=>{
    const schedule=memberSchedule(r);
    const link=memberHasExperiment(r)?'<a href="#experiments/'+esc(r.id)+'">查看实验进度</a>':'—';
    return '<tr><th scope="row"><a class="member-project-link" href="#demands/'+esc(r.id)+'">'+memberProjectTitle(r)+'</a></th><td>'+memberStatus(r)+'</td><td>'+(schedule||'待排期')+'</td><td>'+memberPoolExperiment(r,company)+link+'</td></tr>';
  }).join('');
  return '<div class="member-scroll"><table><thead><tr><th>需求</th><th>状态</th><th>排期</th><th>关联实验</th></tr></thead><tbody>'+body+'</tbody></table></div>';
}
function memberProjectBoard(rows,company){
  if(!rows.length)return memberProjectList(rows,company);
  return '<div class="board member-board">'+states.filter(state=>rows.some(r=>r.state===state)).map(state=>{
    const group=rows.filter(r=>r.state===state);
    return '<section class="member-lane"><h3>'+memberStatus(group[0])+' <small>'+group.length+'</small></h3>'+group.map(r=>
      '<a class="boardcard" href="#demands/'+esc(r.id)+'">'+memberProjectTitle(r)+memberPoolExperiment(r,company)+'<span>'+esc(r.planStart||r.planEnd?pairDates(r.planStart,r.planEnd):'待排期')+'</span></a>').join('')+'</section>';
  }).join('')+'</div>';
}
function memberDemandPage(rows,route,company){
  if(/^\d+$/.test(route)){
    const row=rows.find(r=>String(r.id)===route);
    return '<section class="pool member-panel"><a class="member-back" href="#demands">返回需求池</a>'+
      (row?'<header><small>AD-'+esc(row.id)+'</small><div class="record-title-line"><h2>'+esc(row.title)+'</h2>'+memberStatus(row)+'</div></header>'+memberExternalSummary(row,company,true)+'<h3>排期</h3>'+
        (memberSchedule(row)||'待排期')+'<div data-member-timeline="'+esc(row.id)+'" aria-live="polite">正在读取需求时间线…</div>'+(memberHasExperiment(row)?'<p><a class="outline" href="#experiments/'+esc(row.id)+'">查看实验进度</a></p>':''):
        '<p>当前没有可查看的需求。</p>')+'</section>';
  }
  const reviewMode=route==='reviews';
  const reviews=rows.flatMap(row=>(row.reviews||[]).filter(r=>r.state!=='done').map(r=>({row,r}))).sort((a,b)=>a.r.review.localeCompare(b.r.review));
  const reviewList=()=>reviews.length?'<ul>'+reviews.map(({row,r})=>'<li><a href="#experiments/'+esc(row.id)+'/'+esc(r.segment)+'">'+esc(row.title+' · 第 '+r.segment+' 段')+'</a> · '+esc(r.action)+' · '+esc(r.review)+' 复查 · '+esc(r.state==='waiting'?'等待回复':'待处理')+'</li>').join('')+'</ul>':'<p class="member-empty">当前没有分给你的待复查事项。</p>';
  const board=route==='board',gantt=/^gantt(?:\/(\d{4}-(?:0[1-9]|1[0-2])))?$/.exec(route);
  return '<section class="pool member-panel"><div class="member-pool-head"><div><h2>需求池</h2><p>我参与的项目 · '+rows.length+' 条需求</p></div>'+
    '<nav class="member-segment" aria-label="需求视图">'+memberRouteLink('#demands','列表',!board&&!gantt&&!reviewMode)+memberRouteLink('#demands/reviews','我的待复查（'+reviews.length+'）',reviewMode)+memberRouteLink('#demands/board','看板',board)+memberRouteLink('#demands/gantt','甘特图',!!gantt)+'</nav></div>'+
    (reviewMode?reviewList():gantt?ganttView(rows,{readOnly:true,monthKey:gantt[1]||reportToday().slice(0,7)}):board?memberProjectBoard(rows,company):memberProjectList(rows,company))+'</section>';
}
function memberRouteLink(href,label,active,cls=''){
  return '<a href="'+href+'" class="'+cls+(active?' active':'')+'"'+(active?' aria-current="page"':'')+'>'+label+'</a>';
}
function memberExperimentList(rows,route,company){
  const experiments=rows.filter(memberHasExperiment);
  const parts=route.split('/'),id=parts.find(p=>/^\d+$/.test(p)),target=id?experiments.find(r=>String(r.id)===id):null;
  const scope=['ended','all'].includes(parts[0])?parts[0]:target&&target.state!=='实验中'?(target.state==='已结束'?'ended':'all'):'';
  const shown=experiments.filter(r=>scope==='all'||r.state===(scope==='ended'?'已结束':'实验中'));
  const selected=id?shown.find(r=>String(r.id)===id):shown[0];
  const filters=[['','实验中'],['ended','已结束'],['all','全部']].map(([key,label])=>
    memberRouteLink('#experiments'+(key?'/'+key:''),label,scope===key)).join('');
  const entries=shown.map(r=>memberRouteLink('#experiments/'+(scope?scope+'/':'')+esc(r.id),
    '<span class="record-title-line"><b>'+esc(r.title)+'</b>'+memberStatus(r)+'</span><small>AD-'+esc(r.id)+'</small>'+memberExternalSummary(r,company),r===selected,'exp-entry')).join('');
  const info=selected?'<section class="pool member-panel member-exp-detail"><header><small>AD-'+esc(selected.id)+'</small><div class="record-title-line"><h2>'+esc(selected.title)+'</h2>'+
    memberStatus(selected)+'</div></header><section data-member-metrics="'+esc(selected.id)+'" data-member-segment="'+esc(id?(parts[parts.indexOf(id)+1]||''):'')+'" aria-live="polite">'+(!id||!parts[parts.indexOf(id)+1]||Number(parts[parts.indexOf(id)+1])===selected.segment?
      (selected.segment?'第 '+esc(selected.segment)+' 段实验':'')+memberDateLine('工作区最近出数日',selected.latestDay):'')+'正在读取实验数据…</section><a class="member-back" href="#demands/'+esc(selected.id)+'">查看关联需求</a></section>':
    '<section class="pool exp-empty">'+(id?'当前没有可查看的关联实验。':'当前范围内没有符合条件的实验。')+'</section>';
  return '<div class="exp-split"><aside class="pool exp-directory"><div class="exp-directory-head"><h2>实验目录</h2><nav class="member-segment" aria-label="实验状态">'+filters+
    '</nav></div><nav class="exp-directory-list" aria-label="选择实验">'+entries+'</nav></aside>'+info+'</div>';
}
function memberStageReport(stage,row){
  const groups=scopedMetricGroups(stage);
  const daily=groups.flatMap(g=>groupDays(stage,g).map(d=>[d.date,g.name,g.placement||'—',groupNumber(d.values[4],'元'),groupNumber(d.values[5],'元')]));
  const samples=completeDaily(stage);
  const linked=sidSpendReadings(stage);
  return workspaceOrdinaryReport(row,stage,stage,linked,linked?.groups||groups,true)+
    (daily.length?'<details><summary>每日消耗明细</summary>'+monitorTable(['统计日','实验组','版位','对照组消耗','实验组消耗'],daily.sort((a,b)=>b[0].localeCompare(a[0])))+'</details>':'')+
    (samples.length?'<details><summary>指标日报 · '+esc(experimentMetricLabel(stage.primaryMetric)||'')+'</summary>'+monitorTable(['统计日','对照组','实验组'],samples.map(s=>[s.date,groupNumber(s.control,s.unit,false,stage.primaryMetric),groupNumber(s.treatment,s.unit,false,stage.primaryMetric)]))+'</details>':'')+
    manualRecords(stage).map(w=>'<details><summary>自定义对照 · '+esc(w.name)+'</summary>'+manualResults(stage,w)+'</details>').join('');
}
async function loadMemberMetrics(panel,state){
  const id=Number(panel.dataset.memberMetrics),row=state.records.demands.find(r=>r.id===id);
  if(!row)return;
  try{
    let report=row.experimentReadout;
    if(!state.access.demoPreview){
      const query=new URLSearchParams({company:state.access.companyId,view:'member-experiment',id:String(id)});
      const res=await fetch('/api/workspace?'+query,{cache:'no-store'});
      if(state!==workspaceState||!panel.isConnected||clearMemberAccess(state,res.status))return;
      if(!res.ok)throw Error([401,403,404].includes(res.status)?'当前没有可查看的实验。':'实验数据读取失败。');
      report=(await res.json()).experiment;
    }
    if(state!==workspaceState||!panel.isConnected)return;
    if(!report||report.id!==id)throw Error('实验数据暂不可用。');
    const stages=allSegments(report);
    const requested=panel.dataset.memberSegment;
    const chosen=requested?stages.findIndex(s=>String(s.number)===requested):stages.length-1;
    if(chosen<0){
      panel.innerHTML='<p>当前没有可查看的实验段。</p><a href="#experiments/'+id+'">查看当前实验段</a>';
      return;
    }
    panel.innerHTML='<label class="member-stage-label">流量组 / 实验段 <select aria-label="实验段">'+stages.map((s,i)=>
      '<option value="'+i+'"'+(i===chosen?' selected':'')+'>'+esc(segmentLabel(s))+'</option>').join('')+'</select></label><div class="member-readout"></div>';
    const select=panel.querySelector('select'),detail=panel.querySelector('.member-readout');
    let method=experimentDefaultMethod(stages[Number(select.value)]);
    const draw=()=>{
      const original=stages[Number(select.value)],scope=reportPlacementScope(state.access.companyId,id,original);
      if(typeof reportDates!=='undefined')reportDates.reconcile(scope,overviewStage(row,original));
      if(typeof analysisTemplates!=='undefined')method=analysisTemplates.restore(scope,overviewStage(row,original),method);
      const stage=reportAnalysisStage(overviewStage(row,original),scope,method);
      const groupDates=(sidSpendReadings(stage)?.groups||scopedMetricGroups(stage)).flatMap(g=>groupDays(stage,g).map(d=>d.date));
      const latest=[...groupDates,...completeSpendDays(stage).map(d=>d.date),...completeDaily(stage).map(d=>d.date)].sort().at(-1);
      const facts='<div class="member-facts"><section><h3>实验进度</h3><b>第 '+esc(stage.number)+' 段实验</b>'+
        memberDateLine('上线',stage.launchDate)+memberDateLine('流量组生效',stage.start)+memberDateLine('观察期',original.expStart,original.expEnd)+
        '</section><section><h3>出数与回收</h3>'+(memberDateLine('工作区最近出数日',latest)+memberDateLine('数据回收',stage.collected)||'暂无工作区完整日数据')+'</section></div>';
      detail.innerHTML=facts+experimentSetupDisclosure(original)+experimentMethodControls(method,true)+reportFilterBar(scope,overviewStage(row,original),method)+segmentStartNotice(original,method)+(state.access.demoPreview?demoExternalReportControls(row,original,state.access.companyId,false,method):experimentPlatformButton(id,stage.number,state.access.companyId)+externalReportControls(id,stage.number,state.access.companyId,null,overviewStage(row,original),false,method))+
        '<div data-workspace-report>'+overviewPanel(workspaceSegmentOverview(overviewStage(row,stage)),original.number,method,scope.selected.length<scope.options.length?scope.selected:null,stage.reportOrder)+(method==='did'?didPanel(stage,true):memberStageReport(stage,row))+'</div>';
    };
    detail.addEventListener('report-placements-changed',e=>{method=e.detail?.analysisMethod||method;draw();detail.querySelector(e.detail?.dates?'.rd-open':e.detail?.analysisMethod?'[data-analysis-open]':'.report-place-filter summary')?.focus({preventScroll:true});});
    detail.addEventListener('click',event=>{
      const button=event.target.closest('[data-member-method]');
      if(button&&button.dataset.memberMethod!==method){if(typeof analysisTemplates!=='undefined')analysisTemplates.forget(reportPlacementScope(state.access.companyId,id,stages[Number(select.value)]));method=button.dataset.memberMethod;draw();detail.querySelector('[data-member-method="'+method+'"]').focus();}
    });
    detail.addEventListener('change',event=>{
      if(event.target.matches('[data-core-trend]')){
        const stage=stages[Number(select.value)];
        event.stopPropagation();updateWorkspaceTrend(event.target,reportAnalysisStage(overviewStage(row,stage),reportPlacementScope(state.access.companyId,id,stage),method));
      }
    });
    select.onchange=()=>{const stage=stages[Number(select.value)];method=experimentDefaultMethod(stage);setExperimentRoute(id,stage.number);draw();};draw();
  }catch(error){
    if(state!==workspaceState||!panel.isConnected)return;
    panel.innerHTML='<p role="status">'+esc(error.message||'实验数据读取失败。')+'</p><button class="outline" type="button">重新读取</button>';
    panel.querySelector('button').onclick=()=>loadMemberMetrics(panel,state);
  }
}
async function loadMemberTimeline(panel,state){
  const id=Number(panel.dataset.memberTimeline);
  try{
    let items,reviews=[];
    if(state.access.demoPreview){
      const row=state.records.demands.find(row=>row.id===id);items=row?.timeline;reviews=row?.reviews||[];
    }else{
      const query=new URLSearchParams({company:state.access.companyId,view:'member-timeline',id:String(id)});
      const response=await fetch('/api/workspace?'+query,{cache:'no-store'});
      if(state!==workspaceState||!panel.isConnected||clearMemberAccess(state,response.status))return;
      if(!response.ok)throw Error('时间线读取失败，请检查项目访问权限。');
      const detail=await response.json();
      if(detail.id===id){items=detail.timeline;reviews=detail.reviews||[];}
    }
    if(!Array.isArray(items))throw Error('时间线暂不可用。');
    const reviewList=reviews.length?'<h3>分给我的复查</h3><ul>'+reviews.map(r=>'<li><strong>'+esc(r.action)+'</strong> · 第 '+esc(r.segment)+' 段 · '+esc(r.review)+' · '+esc(referenceStatusNames[r.state])+(r.result?' · '+esc(r.result):'')+'</li>').join('')+'</ul>':'';
    if(state===workspaceState&&panel.isConnected)panel.innerHTML=reviewList+DemandTimeline.render(items,state.records.demands.find(row=>row.id===id)?.state);
  }catch(error){
    if(state!==workspaceState||!panel.isConnected)return;
    panel.innerHTML='<p>'+esc(error.message)+'</p><button type="button" class="outline">重新读取</button>';
    panel.querySelector('button').onclick=()=>loadMemberTimeline(panel,state);
  }
}
function memberRailCompact(){
  try{return localStorage.getItem('flowdesk-member-compact')==='1';}catch{return false;}
}
function memberSections(demands,access,company,switcher,notice){
  const hash=window.location.hash,experiment=hash.split('/')[0]==='#experiments',page=experiment?'实验数据':'需求空间';
  const route=hash.split('/').slice(1).join('/'),compact=memberRailCompact();
  const item=(href,label,key,selected)=>'<a class="navitem'+(selected?' active':'')+'" href="'+href+'" aria-label="'+label+'" title="'+label+'"'+
    (selected?' aria-current="page"':'')+'>'+icon(key)+'<span>'+label+'</span></a>';
  return '<div class="member-shell" data-compact="'+compact+'"><aside class="member-rail"><div class="brand"><span class="brandmark"><i></i><i></i><i></i></span>'+
    '<strong>流策</strong><span class="brandeng">Flowdesk</span><button class="rail-control member-collapse" type="button" data-member-collapse aria-controls="member-directory" title="'+(compact?'展开目录':'收起目录')+'" aria-expanded="'+!compact+'" aria-label="'+(compact?'展开目录':'收起目录')+'">'+icon('left')+'</button></div>'+
    '<nav class="nav-group" id="member-directory" aria-label="工作台目录"><h2>工作空间</h2>'+item('#demands','需求空间','grid',!experiment)+item('#experiments','实验数据','chart',experiment)+'</nav>'+
    (access.viewer?'<div class="sidefoot" aria-label="当前账号">'+identityBadge(access.viewer)+'</div>':'')+'</aside><div class="member-canvas">'+
    '<div class="top"><span class="crumb">'+icon('panel')+' 工作空间 <span class="slash">/</span> <strong>'+page+'</strong></span><flow-skin-trigger></flow-skin-trigger>'+
    (access.demoPreview?'<span class="member-preview-label">预览 · '+esc(access.previewName||'未分配成员')+'（普通成员）</span>':'')+
    (switcher||'<span>'+esc(company?.name||'公司空间')+'</span>')+'</div><div class="member-page"><header class="intro"><h1>'+page+'</h1>'+
    '<button class="outline" type="button" data-member-refresh>刷新数据</button></header><p id="member-status" role="status">'+esc(notice)+'</p>'+
    (experiment?memberExperimentList(demands,route,access.companyId):memberDemandPage(demands,route,access.companyId))+'</div></div></div>';
}

function memberRevenueTable(records,scopes=[]){
  if(!records.length&&!scopes.length)return '';
  const amounts=new Map();
  for(const row of records)amounts.set(row.date,(amounts.get(row.date)||0)+row.revenue);
  const dates=[...amounts.keys()].sort().reverse();
  const fmt=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'});
  return '<section class="pool member-panel"><h2>授权范围内的广告收入</h2><p>'+esc(scopes.length?'授权范围 · '+scopes.join('、'):'授权范围内汇总')+' · '+esc(dates.length?'数据截至 '+dates[0]:'暂无经营日报')+'</p><div class="member-scroll"><table>'+
    '<thead><tr><th>统计日</th><th>收入合计</th></tr></thead><tbody>'+dates.map(date=>'<tr><th scope="row">'+esc(date)+
    '</th><td>'+fmt.format(amounts.get(date))+'</td></tr>').join('')+'</tbody></table></div></section>';
}

let memberReadTicket=0;
function renderMemberWorkspace(state,notice=''){
  if(workspaceState!==state)return;
  const host=document.getElementById('member-workspace'),{access,records}=state;
  const company=access.companies.find(item=>item.id===access.companyId);
  const switcher=access.companies.length>1?'<label class="member-switch">公司空间 <select aria-label="切换公司空间">'+
    access.companies.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===access.companyId?'selected':'')+'>'+esc(item.name)+'</option>').join('')+'</select></label>':'';
  const demands=records.demands||[],revenue=memberRevenueTable(records.revenue||[],access.revenueScopes);
  host.setAttribute('aria-busy','false');
  const demandSection=!access.assignedProgress&&(demands.length||access.canEditDelivery)?'<section class="pool member-panel"><h2>我的需求</h2>'+
    memberDemandTable(demands,access.canEditDelivery,access.activity?.audit)+'</section>':'';
  host.innerHTML=access.assignedProgress?memberSections(demands,access,company,switcher,notice):'<header class="member-head"><div><p>流策 · 成员工作台</p><h1>'+esc(company?.name||'公司空间')+'</h1></div>'+
    '<div class="member-actions">'+(access.canEditDelivery?'<button class="outline" type="button" data-inbox="">待确认</button>':'')+'<flow-skin-trigger></flow-skin-trigger>'+switcher+'<button class="outline" type="button" data-member-refresh>刷新数据</button></div></header>'+
    '<p id="member-status" role="status" aria-live="polite">'+esc(notice)+'</p>'+demandSection+revenue+
    (access.activity?.usage?'<p class="member-empty">工作台记录需求变更和功能使用次数。</p>':'')+
    (!demandSection&&!revenue?'<section class="pool member-panel"><p class="member-empty">当前空间暂无可查看的记录。</p></section>':'')+
    (access.viewer?'<div class="member-identity" aria-label="当前账号">'+identityBadge(access.viewer)+'</div>':'');
  document.getElementById('app').hidden=true;
  document.getElementById('db-loading').hidden=true;
  host.hidden=false;
  globalThis.ProjectInbox?.start();
  if(access.assignedProgress&&host.querySelector('.gscroll')?.querySelector?.('.gantt')){
    mountGantt(host,month=>{
      history.replaceState(null,'','#demands/gantt/'+month);
      renderMemberWorkspace(state);
      return host.querySelector('.gscroll');
    });
  }
  if(revenue&&access.activity?.usage&&host.dataset.revenueCompany!==access.companyId){
    host.dataset.revenueCompany=access.companyId;
    void recordUsage('revenue.view');
  }
  const status=host.querySelector('#member-status'),refresh=host.querySelector('[data-member-refresh]');
  const timeline=host.querySelector('[data-member-timeline]');
  if(access.assignedProgress&&timeline?.dataset?.memberTimeline)void loadMemberTimeline(timeline,state);
  const panel=host.querySelector('[data-member-metrics]');
  if(access.assignedProgress&&panel?.dataset?.memberMetrics)void loadMemberMetrics(panel,state);
  const collapse=host.querySelector('[data-member-collapse]');
  if(collapse)collapse.onclick=()=>{
    const shell=host.querySelector('.member-shell'),compact=shell.dataset.compact!=='true';
    shell.dataset.compact=String(compact);collapse.setAttribute('aria-expanded',String(!compact));
    collapse.setAttribute('aria-label',compact?'展开目录':'收起目录');collapse.title=compact?'展开目录':'收起目录';
    try{localStorage.setItem('flowdesk-member-compact',compact?'1':'0');}catch{}
  };
  const setBusy=busy=>{
    host.setAttribute('aria-busy',String(busy));
    for(const control of host.querySelectorAll('button,select,input'))control.disabled=busy;
  };
  const reload=async message=>{
    if(access.demoPreview){window.location.reload();return;}
    const ticket=++memberReadTicket;
    let current;
    try{current=await workspaceRequest();}
    catch(error){
      if(state!==workspaceState||ticket!==memberReadTicket||clearMemberAccess(state,error.status))return;
      throw error;
    }
    if(state!==workspaceState||ticket!==memberReadTicket)return;
    if(!current.access?.restricted){window.location.reload();return;}
    workspaceState=current;
    renderMemberWorkspace(current,message);
  };
  refresh.onclick=async()=>{
    if(state!==workspaceState)return;
    setBusy(true);
    try{await reload('数据已刷新');}
    catch(error){
      if(state!==workspaceState)return;
      status.textContent='刷新失败，'+error.message;setBusy(false);
    }
  };
  const picker=host.querySelector('.member-switch select');
  if(picker)picker.onchange=()=>goCompany(picker.value);
  for(const form of host.querySelectorAll('form')){
    form.onsubmit=async event=>{
      event.preventDefault();
      if(state!==workspaceState)return;
      const id=Number(form.closest('[data-member-demand]').dataset.memberDemand);
      const planStart=form.elements.planStart.value,planEnd=form.elements.planEnd.value;
      if(planStart&&planEnd&&planEnd<planStart){status.textContent='研发结束日期应在开始日期当天或之后。';form.elements.planEnd.focus();return;}
      setBusy(true);
      let committed=false;
      try{
        const before=state.records.demands.find(row=>row.id===id);
        await workspaceRequest('POST',{revision:state.revision,...(state.access.demandVersions?.[id]?{
          demandVersion:state.access.demandVersions[id],previousDates:[before.planStart||'',before.planEnd||'']
        }:{}),deliveryUpdate:{id,planStart,planEnd}});
        if(state!==workspaceState)return;
        committed=true;
        await reload('AD-'+id+' 的排期已保存');
      }catch(error){
        if(state!==workspaceState||clearMemberAccess(state,error.status))return;
        status.textContent=(committed?'排期已保存，请刷新查看最新记录。':'排期未保存。')+error.message;
        setBusy(false);
        if(committed)form.querySelector('button').disabled=true;
      }
    };
  }
}
