'use strict';

function identityBadge(viewer){
  if(!viewer?.name)return '';
  const name=viewer.name,role=viewer.roles?.join('、')||'当前公司暂无角色';
  const label=esc(name+' · '+role);
  return '<span class="avatar me identity-avatar" aria-hidden="true" title="'+label+'">'+esc(Array.from(name)[0].toUpperCase())+'</span>'+
    '<span class="identity-copy" title="'+label+'"><b>'+esc(name)+'</b><small>'+esc(role)+'</small></span>';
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
function memberProjectList(rows){
  if(!rows.length)return '<p class="member-empty">当前没有分配给你的项目。被选为需求负责人或参与研发后，可在这里查看进度。</p>';
  const body=rows.map(r=>{
    const schedule=memberDateLine('产品设计',r.productDesignStart,r.productDesignEnd)+memberDateLine('技术 / 设计',r.technicalDesignStart,r.technicalDesignEnd)+
      memberDateLine('待排期',r.scheduleQueueDate)+memberDateLine('研发',r.planStart,r.planEnd)+memberDateLine('暂停',r.pauseDate)+memberDateLine('需求结束',r.demandEnd);
    const link=memberHasExperiment(r)?'<a href="#experiments/'+esc(r.id)+'">查看实验进度</a>':'—';
    return '<tr><th scope="row">'+memberProjectTitle(r)+'</th><td>'+esc(r.state)+'</td><td>'+(schedule||'待排期')+'</td><td>'+link+'</td></tr>';
  }).join('');
  return '<div class="member-scroll"><table><thead><tr><th>需求</th><th>状态</th><th>排期</th><th>关联实验</th></tr></thead><tbody>'+body+'</tbody></table></div>';
}
function memberExperimentList(rows,scope){
  const experiments=rows.filter(memberHasExperiment);
  const single=/^\d+$/.test(scope),state=scope==='ended'?'已结束':'实验中';
  const shown=experiments.filter(r=>single?String(r.id)===scope:scope==='all'||r.state===state);
  const filters=[['','实验中'],['ended','已结束'],['all','全部']].map(([key,label])=>
    '<a href="#experiments'+(key?'/'+key:'')+'"'+(scope===key?' aria-current="page"':'')+'>'+label+'</a>').join('');
  const body=shown.map(r=>'<tr><th scope="row">'+memberProjectTitle(r)+'</th><td>'+esc(r.state)+(r.segment?'<div>第 '+esc(r.segment)+' 段实验</div>':'')+'</td><td>'+
    (memberDateLine('上线',r.launchDate)+memberDateLine('流量组生效',r.sidStart)+memberDateLine('观察期',r.expStart,r.expEnd)||'待补充')+'</td><td>'+
    (memberDateLine('最近出数日',r.latestDay)+memberDateLine('数据回收',r.collected)||'暂无完整日数据')+'</td></tr>').join('');
  return '<nav class="member-filters" aria-label="实验状态">'+filters+'</nav>'+(body?
    '<div class="member-scroll"><table><thead><tr><th>关联需求</th><th>实验阶段</th><th>实验时间</th><th>出数与回收</th></tr></thead><tbody>'+body+'</tbody></table></div>':
    '<p class="member-empty">'+(single?'当前没有可查看的关联实验。':'当前范围内没有符合条件的实验。')+'</p>');
}
function memberSections(demands,hash){
  const match=/^#experiments(?:\/(ended|all|\d+))?$/.exec(hash);
  const nav=(href,label,active)=>'<a href="'+href+'"'+(active?' aria-current="page"':'')+'>'+label+'</a>';
  return '<div class="member-sections"><nav class="member-navigation" aria-label="工作台目录">'+nav('#demands','需求空间',!match)+nav('#experiments','实验数据',!!match)+'</nav>'+
    '<section class="pool member-panel"><header><h2>'+(match?'实验数据':'需求空间')+'</h2><p>'+(match?'我参与的需求 · 实验进度':'我参与的项目')+'</p></header>'+
    (match?memberExperimentList(demands,match[1]||''):memberProjectList(demands))+'</section></div>';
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

function renderMemberWorkspace(state,notice=''){
  const host=document.getElementById('member-workspace'),{access,records}=state;
  const company=access.companies.find(item=>item.id===access.companyId);
  const switcher=access.companies.length>1?'<label class="member-switch">公司空间 <select aria-label="切换公司空间">'+
    access.companies.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===access.companyId?'selected':'')+'>'+esc(item.name)+'</option>').join('')+'</select></label>':'';
  const demands=records.demands||[],revenue=memberRevenueTable(records.revenue||[],access.revenueScopes);
  const demandSection=access.assignedProgress?memberSections(demands,typeof window==='undefined'?'':window.location.hash):demands.length||access.canEditDelivery?'<section class="pool member-panel"><h2>我的需求</h2>'+
    memberDemandTable(demands,access.canEditDelivery,access.activity?.audit)+'</section>':'';
  host.innerHTML='<header class="member-head"><div><p>流策 · 成员工作台</p><h1>'+esc(company?.name||'公司空间')+'</h1></div>'+
    '<div class="member-actions">'+switcher+'<button class="outline" type="button" data-member-refresh>刷新数据</button></div></header>'+
    '<p id="member-status" role="status" aria-live="polite">'+esc(notice)+'</p>'+demandSection+revenue+
    (access.activity?.usage?'<p class="member-empty">工作台记录需求变更和功能使用次数。</p>':'')+
    (!demandSection&&!revenue?'<section class="pool member-panel"><p class="member-empty">当前空间暂无可查看的记录。</p></section>':'')+
    (access.viewer?'<div class="member-identity" aria-label="当前账号">'+identityBadge(access.viewer)+'</div>':'');
  document.getElementById('app').hidden=true;
  document.getElementById('db-loading').hidden=true;
  host.hidden=false;
  if(revenue&&access.activity?.usage&&host.dataset.revenueCompany!==access.companyId){
    host.dataset.revenueCompany=access.companyId;
    void recordUsage('revenue.view');
  }
  const status=host.querySelector('#member-status'),refresh=host.querySelector('[data-member-refresh]');
  const setBusy=busy=>{
    host.setAttribute('aria-busy',String(busy));
    for(const control of host.querySelectorAll('button,select,input'))control.disabled=busy;
  };
  const reload=async message=>{
    if(access.demoPreview){window.location.reload();return;}
    const current=await workspaceRequest();
    if(!current.access?.restricted){window.location.reload();return;}
    workspaceState=current;
    renderMemberWorkspace(current,message);
  };
  refresh.onclick=async()=>{
    setBusy(true);
    try{await reload('数据已刷新');}
    catch(error){
      if(access.assignedProgress&&[401,403].includes(error.status)){
        workspaceState={...state,access:{...access,viewer:null},records:{demands:[]}};
        renderMemberWorkspace(workspaceState,'访问权限已变更，请重新登录或联系管理员。');return;
      }
      status.textContent='刷新失败，'+error.message;setBusy(false);
    }
  };
  const picker=host.querySelector('select');
  if(picker)picker.onchange=()=>goCompany(picker.value);
  for(const form of host.querySelectorAll('form')){
    form.onsubmit=async event=>{
      event.preventDefault();
      const id=Number(form.closest('[data-member-demand]').dataset.memberDemand);
      const planStart=form.elements.planStart.value,planEnd=form.elements.planEnd.value;
      if(planStart&&planEnd&&planEnd<planStart){status.textContent='研发结束日期应在开始日期当天或之后。';form.elements.planEnd.focus();return;}
      setBusy(true);
      let committed=false;
      try{
        await workspaceRequest('POST',{revision:state.revision,...(state.access.demandVersions?.[id]?{demandVersion:state.access.demandVersions[id]}:{}),deliveryUpdate:{id,planStart,planEnd}});
        committed=true;
        await reload('AD-'+id+' 的排期已保存');
      }catch(error){
        status.textContent=(committed?'排期已保存，请刷新查看最新记录。':'排期未保存。')+error.message;
        setBusy(false);
        if(committed)form.querySelector('button').disabled=true;
      }
    };
  }
}
