'use strict';
const $=s=>document.querySelector(s);
const paths={
bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 9h18c0-1-3-2-3-9ZM10 20a2 2 0 0 0 4 0"/>',
pencil:'<path d="m4 16-1 5 5-1L20 8l-4-4Z M14 6l4 4"/>',
home:'<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',
panel:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
layers:'<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
grid:'<rect x="3" y="3" width="7" height="7" rx="1.7"/><rect x="14" y="3" width="7" height="7" rx="1.7"/><rect x="3" y="14" width="7" height="7" rx="1.7"/><rect x="14" y="14" width="7" height="7" rx="1.7"/>',
user:'<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-2a7 6 0 0 1 14 0v2"/>',
archive:'<rect x="3" y="3" width="18" height="5" rx="1.5"/><path d="M5 8v12h14V8m-10 5h6"/>',
calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4m-14 3h18"/>',
plus:'<path d="M12 5v14M5 12h14"/>',list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>',
board:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16"/>',
search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
down:'<path d="m6 9 6 6 6-6"/>',left:'<path d="m15 6-6 6 6 6"/>',right:'<path d="m9 6 6 6-6 6"/>',
clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',progress:'<path d="M12 3a9 9 0 1 1-9 9m1-5 2-2m2-1 1-.5"/><path d="m12 8 4 4-4 4"/>',
check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',docs:'<rect x="6" y="5" width="14" height="16" rx="2"/><path d="M4 16V3h12m-6 7h6m-6 4h6"/>',
sliders:'<path d="M4 7h4m5 0h7M4 17h9m5 0h2"/><circle cx="10.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
bid:'<path d="m5 14 5-5 4 3 6-7m-5 0h5v5M4 20h16"/>',target:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="m12 12 7-7"/>',
chart:'<path d="M4 4v16h17M8 15v-3m5 3V7m5 8v-5"/>',flag:'<path d="M5 21V4m0 1c5-4 9 4 15 0v9c-6 4-10-4-15 0"/>',more:'<circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/>',
close:'<path d="m6 6 12 12M18 6 6 18"/>',menu:'<path d="M3 6h18M3 12h18M3 18h18"/>'
};
function icon(n){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[n]||'')+'</svg>'}
document.querySelectorAll('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const cats=['流量策略','竞价变现','广告体验','数据度量'],states=['产品方案设计','技术/设计方案产出','待排期','开发中','实验中','已结束','暂停'],prs=['P0 紧急','P1 高','P2 中','P3 低'];
const initialStates=['产品方案设计','待排期','开发中','已结束'];
const priorStates=new Map([
  ['待评估','产品方案设计'],['已排期','待排期'],['进行中','开发中'],
  ['待回收','实验中'],['已回收','已结束'],['已完成','已结束']
]);
function readDemands(stored){
  return (Array.isArray(stored)?stored:JSON.parse(stored)).map(row=>{
    const state=priorStates.get(row.state), boardState=priorStates.get(row.boardState);
    if(!state && !boardState)return row;
    const next={...row};
    if(state)next.state=state;
    if(boardState)next.boardState=boardState;
    if(row.state==='已回收')next.trackedExperiment=true;
    return next;
  });
}
const catColors=[['#e5eee1','#5b8052','sliders','#9dbb8b'],['#fff0e1','#b47742','bid','#eaa672'],['#ede9f7','#8a72ad','target','#b4a0d4'],['#e6edf7','#6783a9','chart','#8aa9ce']];
const stateColors=[['#fff2d7','#8b6516'],['#edeafa','#725d92'],['#f9eddc','#896035'],['#e8effa','#4e6a92'],['#deeee8','#35735f'],['#e4f1e4','#447347'],['#ececec','#585858']],prColors=[['#fbe6df','#a14e34'],['#fff0df','#916025'],['#f1f2ea','#666f54'],['#f0f1f1','#636c6a']];
const names=['林可','陈昊','周宁','沈悦','许言'],av=[['#f4dfc8','#815d3d'],['#e2ecdb','#58764f'],['#e4e5f2','#67678e'],['#f3dfde','#94645e'],['#dcebef','#4b7481']];
const seeds=[
['信息流广告动态频控优化',0,1,2,0,'按用户活跃度调整信息流广告间隔，观察人均收入和次日留存。'],
['分市场竞价底价策略',1,0,0,1,'评估重点市场底价与售出率的关系，按每千次可售机会收入决策。'],
['新用户首刷广告保护',2,1,1,3,'延后新用户首条广告的展示位置，观察首日观看时长。'],
['广告请求漏斗归因看板',3,1,2,2,'拆解可售机会、竞价响应、胜出和最终展示，定位流失环节。'],
['高峰期流量分配优化',0,2,0,4,'识别晚高峰流量供需缺口，评估保量和竞价需求的分配顺序。'],
['品牌保量广告履约预警',1,1,2,1,'按剩余合约量与可用流量预测交付风险。'],
['重复素材曝光控制',2,2,3,0,'控制同一用户短时看到相同素材的次数。'],
['可售机会收入口径对齐',3,2,3,2,'按市场校对机会、收入与结算窗口。'],
['短视频广告加载时机实验',0,2,1,4],['低竞争流量底价回退',1,1,0,0],['激励广告退出体验优化',2,2,0,3],['广告展示失败原因分层',3,1,2,2],
['直播间广告触发间隔',0,2,0,0],['竞价超时窗口评估',1,2,2,1],['广告负反馈信号分级',2,1,1,3],['广告收入延迟校准',3,2,3,2],
['地域流量分层配置',0,3,1,4],['合约库存预估校准',1,2,3,1],['低活跃用户广告减载',2,2,0,0],['竞价参与率监控',3,2,3,2],
['跨场景频控统一',0,1,2,4],['长尾广告位售出率优化',1,2,0,1],['广告跳过按钮体验评估',2,3,3,3],['分市场收入日报校验',3,3,3,2]];
const key='flowdesk-demand-v1',day=86400000;
function dayAt(n){let d=new Date();d.setDate(d.getDate()+n);return d}
function seed(){return seeds.map(([title,c,p,s,o,desc],i)=>{let d=dayAt(-Math.floor(i/3));d.setHours(10,50-i,0,0);let created=new Date(d.getTime()-(s?3:0)*day).toISOString();let updated=d.toISOString();return {...exampleSchedule(i,s),id:1024-i,title,cat:cats[c],priority:prs[p],state:initialStates[s],owner:names[o],desc:desc||'',metric:'',created,updated,archived:false,logs:[{at:created,text:'创建需求'},{at:updated,text:'示例需求初始化 · '+initialStates[s]}]}})}
let rows=[];

// Only the analytics, data management and backup screens need the board editor.
let boardLoad;
function deferBoardPage(host){
  if(typeof renderDataBoard==='function')return false;
  const url=document.documentElement?.dataset?.boardModule;
  if(!url)return false;
  const page=view.nav;
  host.innerHTML='<p role="status" class="pool board-loading">正在加载数据模块…</p>';
  if(!boardLoad){
    const script=document.createElement('script');
    script.src=url;
    boardLoad=new Promise((resolve,reject)=>{
      script.onload=()=>typeof renderDataBoard==='function'?resolve():reject();
      script.onerror=()=>{script.remove();reject();};
    });
    document.head.append(script);
  }
  boardLoad.then(()=>{
    if(view.nav===page&&host.querySelector('.board-loading')){host.replaceChildren();render();}
  },()=>{
    boardLoad=null;
    if(view.nav!==page)return;
    host.innerHTML='<p role="alert" class="pool">数据模块加载失败。<button class="outline" type="button">重新加载</button></p>';
    host.querySelector('button').onclick=()=>render();
  });
  return true;
}
const projectEdition=new URLSearchParams(window.location?.search||'').get('edition')==='v2'||Boolean(globalThis.ProjectSpace?.route(window.location?.hash));
const workspaceRoutes={...(projectEdition?{'#projects':'项目空间'}:{}),'#home':'首页','#revenue':'经营监控','#dataset':'数据看板','#assistant':'工作助理','#demands':'需求空间','#experiments':'实验数据','#reports':'工作报告','#data':'数据管理','#tools':'常用工具箱','#company':'设置'};
function workspacePageForHash(hash){
  if(globalThis.ProjectSpace?.route(hash)||(!hash&&projectEdition))return '项目空间';
  if(dataAdminRoute(hash))return '数据管理';
  if(/^#experiments\/\d+\/\d+(?:\?.*)?$/.test(hash))return '实验数据';
  if(hash==='#demands/feedback')return '需求空间';
  return workspaceRoutes[hash]||(companySectionForHash(hash)?workspaceRoutes['#company']:'首页');
}
let demandStagesExpanded=false;
function defaultDemandView(){return {q:'',status:[],pr:[],owner:[],engineer:[],experiment:[],page:1,layout:'list',order:'rank'};}
const view={nav:workspacePageForHash(window.location?.hash),...defaultDemandView()},per=8;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function tint(colors){return 'background:'+colors[0]+';color:'+colors[1]}
function pill(v,arr,colors,isPr=false){return '<span class="'+(isPr?'priority':'status')+'" style="'+tint(colors[arr.indexOf(v)]||colors[0])+'">'+(isPr?icon('flag'):'<i></i>')+esc(v)+'</span>'}
function avatar(n){const i=names.indexOf(n);return '<span class="avatar" style="'+tint(av[i<0?0:i])+'">'+esc(n.slice(0,1))+'</span>'}
function scope(){return rows.filter(r=>view.nav==='已归档'?r.archived:!r.archived&&(view.nav==='我的需求'?demandOwners(r).includes(names[0]):cats.includes(view.nav)?r.cat===view.nav:true))}
function experimentSelected(row){
  return !view.experiment.length||hasLinkedExperiment(row)&&view.experiment.some(value=>value==='已关联实验'||matchesExperimentScope(row,value));
}
function overviewRows(){
  const query=view.q.trim().toLowerCase();
  return scope().filter(row=>(!query||demandMatch(row,query))&&experimentSelected(row)&&
    anySelected(view.pr,[row.priority])&&(!view.owner.length||anySelected(view.owner,demandOwners(row)))&&anySelected(view.engineer,row.engineers||[]));
}
function filtered(group=overviewRows()){
  return group.filter(row=>anySelected(view.status,[row.state])).sort(
    view.layout==='list' && view.order==='rank' && view.nav!=='已归档'?byPoolRank:(a,b)=>b.updated.localeCompare(a.updated)||b.id-a.id);
}
const navName=n=>projectEdition?({'首页':'全局概览','需求空间':'需求池与排期'}[n]||n):n;
function navbtn(n,mark){const label=navName(n);return '<button class="navitem '+(view.nav===n?'active':'')+'" '+(view.nav===n?'aria-current="page" ':'')+'title="'+label+'" aria-label="'+label+'" data-nav="'+n+'">'+mark+'<span>'+label+'</span>'+(n==='工作助理'?'<small data-assistant-count hidden></small>':'')+'</button>'}
function inputs(label,items,id,value){return '<span class="selectwrap"><select id="'+id+'" aria-label="'+label+'"><option value="">'+label+'</option>'+items.map(x=>'<option '+(x===value?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select>'+icon('down')+'</span>'}
const demandDate=new Intl.DateTimeFormat('zh-CN',{timeZone:dailyTimezone,month:'2-digit',day:'2-digit'});
function displayDate(v){return Number.isFinite(Date.parse(v))?demandDate.format(new Date(v)).replace('/','-'):'—'}
function demandCards(group){
  const counts=new Map(states.map(state=>[state,0]));
  const start=Date.parse(revDay(reportToday(),-6)+'T00:00:00+08:00'), now=Date.now();
  let recent=0;
  for(const row of group){
    counts.set(row.state,(counts.get(row.state)||0)+1);
    const updated=Date.parse(row.updated);
    if(updated>=start && updated<=now)recent++;
  }
  const total='<button type="button" class="demand-card demand-total" data-metric="" aria-controls="results" aria-pressed="'+(!view.status.length)+'">'+
    '<span class="demand-label">'+icon('layers')+'当前范围</span><strong>'+group.length+'</strong><small>全部 '+scope().length+' 条 · 近 7 天更新 '+recent+' 条</small></button>';
  const toggle='<button type="button" class="outline demand-stages-toggle" data-toggle-demand-stages aria-expanded="'+demandStagesExpanded+'">'+(demandStagesExpanded?'收起状态分布':'查看状态分布')+'</button>';
  return total+toggle+states.map((state,i)=>{
    const count=counts.get(state), share=group.length?count/group.length*100:0;
    const percent=Number(share.toFixed(1))+'%';
    return '<button type="button" class="demand-card stage-card '+(demandStagesExpanded?'stage-open':'')+'" style="--stage-bg:'+stateColors[i][0]+';--stage-color:'+stateColors[i][1]+'" data-metric="'+state+'" aria-controls="results" aria-pressed="'+view.status.includes(state)+'">'+
      pill(state,states,stateColors)+'<span class="demand-count"><strong>'+count+'</strong><small>占比 '+percent+'</small></span>'+
      '<span class="demand-track" aria-hidden="true"><i style="width:'+share+'%"></i></span></button>';
  }).join('');
}
function render(){
  const viewer=workspaceState?.access?.viewer;
  const identity=$('#sidebar-identity');
  identity.innerHTML=identityBadge(viewer);
  identity.title=viewer?[viewer.name,...viewer.roles].join(' · '):'';
  identity.setAttribute('aria-label','当前账号 '+identity.title);
  if(workspaceState?.projection==='home'&&view.nav!=='首页'){
    loadFullWorkspace().then(()=>{if(!workspaceState.access?.restricted)render()}).catch(error=>{
      view.nav='首页';history.replaceState(null,'','#home');render();toast(error.message);
    });
    return;
  }
  if(view.nav==='数据管理'&&!canViewSchedules()){view.nav='首页';history.replaceState(null,'','#home');}
  if(view.nav==='工作助理'&&!canUseWorkAssistant()){
    view.nav='首页';
    if(window.location.hash==='#assistant')window.history?.replaceState(null,'','#home');
  }
  activityNotice();
  const inProjects=view.nav==='项目空间';
  const v2=projectEdition||inProjects;
  const groups=[
    ['日常工作',[...(v2?[['项目空间','layers']]:[]),['首页','home'],['需求空间','grid'],['实验数据','chart'],['工作报告','docs'],['工作助理','bell']]],
    ['经营分析',[['经营监控','bid'],['数据看板','panel']]],
    ['管理与工具',[['常用工具箱','layers'],['数据管理','layers'],['设置','sliders']]]
  ];
  $('#mainnav').innerHTML=groups.map(([label,entries])=>'<div class="nav-group"><h2>'+label+'</h2>'+entries.filter(([name])=>(name!=='工作助理'||canUseWorkAssistant())&&(name!=='数据管理'||canViewSchedules())).map(([name,symbol])=>navbtn(name,icon(symbol))).join('')+'</div>').join('');
$('#pagetitle').textContent=$('#crumb').textContent=navName(view.nav);
const experimentsOpen=view.nav==='实验数据';
const revenueOpen=view.nav==='经营监控';
const boardOpen=view.nav==='数据看板';
$('#dataset-space').hidden=!boardOpen;
if(!boardOpen&&typeof destroyBoardChart==='function'){if(!openedBoardView)boardFromMockMonitor=false;destroyBoardChart();}
const reportsOpen=view.nav==='工作报告';
const assistantOpen=view.nav==='工作助理';
$('#assistant-space').hidden=!assistantOpen;
if(typeof loadMonitorEvidence==='function')loadMonitorEvidence();
syncAssistantCount();
const homeOpen=view.nav==='首页';
$('#home-space').hidden=!homeOpen;
$('#home-projects').hidden=!homeOpen;
const companyOpen=view.nav==='设置',dataAdminOpen=view.nav==='数据管理';
const adminSpace=$('#data-admin-space');
adminSpace.hidden=!dataAdminOpen;
if(!dataAdminOpen&&adminSpace.firstElementChild)adminSpace.replaceChildren();
companyNavigation();
$('#company-space').hidden=!companyOpen;
const toolboxOpen=view.nav==='常用工具箱';
$('#toolbox').hidden=!toolboxOpen;
$('#work-reports').hidden=!reportsOpen;
$('#revenue-monitor').hidden=!revenueOpen;
$('#experiments').hidden=!experimentsOpen;
$('#request-pool').hidden=boardOpen||experimentsOpen||revenueOpen||reportsOpen||toolboxOpen||companyOpen||dataAdminOpen||homeOpen||assistantOpen;
$('#metrics').hidden=boardOpen||experimentsOpen||revenueOpen||reportsOpen||toolboxOpen||companyOpen||dataAdminOpen||homeOpen||assistantOpen;
$('#create').hidden=boardOpen||experimentsOpen||revenueOpen||reportsOpen||toolboxOpen||companyOpen||dataAdminOpen||homeOpen||assistantOpen;
const projectRoot=$('#project-space');
if(projectRoot){
  projectRoot.hidden=!inProjects;
  if(!inProjects&&projectRoot.firstElementChild){globalThis.MemoryPanel?.unmount();globalThis.ProjectCorrections?.stop();projectRoot.replaceChildren();}
  const heading=document.querySelector('main .intro');
  if(heading)heading.hidden=inProjects;
}
const inDemands=view.nav==='需求空间',feedbackOpen=inDemands&&window.location?.hash==='#demands/feedback';
$('#demand-sections').hidden=!inDemands;
$('#feedback-space').hidden=!feedbackOpen;
if(inDemands)for(const a of $('#demand-sections').querySelectorAll('a')){
  if(a.hash===(feedbackOpen?'#demands/feedback':'#demands'))a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
}
if(inProjects){
  $('#request-pool').hidden=$('#metrics').hidden=$('#create').hidden=true;
  ProjectSpace.render();return;
}
if(feedbackOpen){
  $('#request-pool').hidden=$('#metrics').hidden=$('#create').hidden=true;
  $('#subtitle').textContent='记录会上的需求反馈，跟进负责人和处理结果。';
  renderFeedback();return;
}
if(assistantOpen){$('#subtitle').textContent='需求进度、实验异常和自设提醒在这里跟进。提醒仅在工作台内显示，时间按北京时间。';renderAssistant();return;}
if(homeOpen){renderHome();return;}
if(dataAdminOpen||boardOpen||toolboxOpen||revenueOpen){
  const target=dataAdminOpen?adminSpace:boardOpen?$('#dataset-space'):toolboxOpen?$('#toolbox'):$('#revenue-monitor');
  if(deferBoardPage(target))return;
}
if(dataAdminOpen){
  $('#subtitle').textContent='';
  showDataAdmin(adminSpace);
  return;
}
if(companyOpen){$('#subtitle').textContent='管理当前公司的分析规则、成员权限和 Agent。';renderCompanyPage();return;}
if(boardOpen){
  $('#subtitle').textContent='选择数据集，按维度、指标和日期查看明细。';
  renderDataBoard();return;
}
if(toolboxOpen){
  $('#subtitle').textContent='打开常用操作，管理团队工具的快捷链接。';
  renderToolbox();return;
}
if(reportsOpen){
  $('#subtitle').textContent='汇总经营表现、需求进展和实验结果，生成可分享的工作报告。';
  renderWorkReports();return;
}
if(revenueOpen){
  $('#subtitle').textContent='定位收入涨跌来源，核对流量与客户供给的变化。';
  renderRevenue();return;
}
if(experimentsOpen){
  $('#subtitle').textContent='按实验追踪主指标、对照组表现和每日观测。';
  renderExperiments();return;
}
$('#subtitle').textContent=view.nav==='需求空间'?'跟进策略需求、研发排期与实验数据回收。':view.nav==='我的需求'?'查看由林可负责的策略需求。':view.nav==='已归档'?'查看已归档需求和历史决策，可随时恢复至需求池。':'查看'+view.nav+'方向的需求与推进情况。';
const assignedIds=new Set(rows.flatMap(demandOwners));
const owners=assignmentOptions().filter(([id])=>assignedIds.has(id));
$('#filters').innerHTML=multiPicker('statusfilter','状态',states,view.status)+multiPicker('prfilter','优先级',prs,view.pr)+
  multiPicker('ownerfilter','负责人',owners,view.owner)+multiPicker('devfilter','参与研发',engineerOptions().map(id=>[id,assignmentDisplay(id)]),view.engineer)+
  multiPicker('expfilter','实验',['已关联实验','实验中','已结束'],view.experiment);
$('#search').value=view.q;draw()}
function boardColumnHeading(state,count){
  return pill(state,states,stateColors)+' <small>'+count+'</small>';
}
function emptyDemandBoard(total){
  const title=total?'没有符合筛选条件的需求':'看板上还没有需求';
  const canCreate=!workspaceState?.access?.publicReadOnly&&view.nav!=='已归档';
  const action=total?'<button type="button" class="outline" data-remove-filter="all">清空筛选</button>':
    canCreate?'<button type="button" class="primary" data-glance-create>'+icon('plus')+'新建需求</button>':'';
  const description=total?'清空筛选后可查看 '+total+' 条需求。':'需求会按当前状态显示在这里。';
  return '<div class="demand-board-empty"><h3>'+title+'</h3><p>'+description+'</p>'+action+'</div>';
}
function boardCards(data,state){
  return data.filter(r=>r.state===state).sort((a,b)=>{
    const aRank=a.boardState===state?a.boardRank:undefined;
    const bRank=b.boardState===state?b.boardRank:undefined;
    if(aRank!==undefined||bRank!==undefined) return (aRank??Infinity)-(bRank??Infinity);
    return b.updated.localeCompare(a.updated)||b.id-a.id;
  });
}
const demandFilterLabels={q:'搜索',status:'状态',pr:'优先级',owner:'负责人',engineer:'参与研发',experiment:'实验筛选'};
function showDemandFilters(){
  const chips=[];
  for(const [key,label] of Object.entries(demandFilterLabels)){
    const values=key==='q'?(view.q.trim()?[view.q]:[]):view[key];
    for(const value of values){
      const text=label+' · '+(['owner','engineer'].includes(key)?assignmentDisplay(value):value);
      const colors=key==='status'&&stateColors[states.indexOf(value)];
      const style=colors?' style="'+tint(colors)+'"':'';
      chips.push('<button type="button" data-remove-filter="'+key+'" data-filter-value="'+esc(value)+'"'+style+' aria-label="移除'+esc(text)+'">'+esc(text)+' '+icon('close')+'</button>');
    }
  }
  const bar=$('#active-filters');
  bar.hidden=!chips.length;
  bar.innerHTML=chips.join('')+(chips.length?'<button type="button" data-remove-filter="all">清空筛选</button>':'');
}
function resetPoolFilters(){
  Object.assign(view,{q:'',pr:[],status:[],owner:[],engineer:[],experiment:[]});
}
function refreshDemandState(id){
  if ($('#request-pool').hidden) { render(); return; }
  const group=overviewRows(), data=filtered(group);
  const record=rows.find(row=>row.id===id);
  const table=$('#results .tablewrap');
  const board=$('#results .board');
  const row=table?.querySelector('tr[data-id="'+id+'"]');
  if (row) {
    const shown=[...table.querySelectorAll('tbody tr')];
    const page=data.slice((view.page-1)*per,view.page*per);
    if (page.length===shown.length && page.every((r,i)=>r.id===Number(shown[i].dataset.id))) {
      const select=row.querySelector('[data-quick-select="state"]');
      select.previousElementSibling.outerHTML=pill(record.state,states,stateColors);
      select.value=record.state;
      select.title=record.state;
      select.setAttribute('aria-label','编辑状态：'+record.state);
      row.querySelector('.pool-exp-cell').innerHTML=poolExperimentCell(record);
      const date=row.querySelector('.date');
      if(date)date.textContent=displayDate(record.updated);
      $('#metrics').innerHTML=demandCards(group);
      return;
    }
  }
  const card=board?.querySelector('.boardcard[data-id="'+id+'"]');
  if (card) {
    if(!data.length){draw();($('#results button')||$('#statusfilter'))?.focus({preventScroll:true});return;}
    const visible=data.some(r=>r.id===id);
    const source=card.closest('.column');
    const target=board.querySelector('[data-column="'+record.state+'"]');
    const focused=document.activeElement===card;
    const left=board.scrollLeft, top=window.scrollY;
    if (visible) {
      card.querySelector('.board-exp-data')?.remove();
      card.insertAdjacentHTML('beforeend',poolBoardExperiment(record));
      const ordered=boardCards(data,record.state);
      const after=ordered[ordered.findIndex(r=>r.id===id)+1];
      target.insertBefore(card,after?target.querySelector('[data-id="'+after.id+'"]'):null);
    } else card.remove();
    for (const column of new Set([source,target])) {
      const count=column.querySelectorAll('.boardcard').length;
      column.classList.toggle('empty-column',!count);
      column.querySelector('h3').innerHTML=boardColumnHeading(column.dataset.column,count);
    }
    $('#metrics').innerHTML=demandCards(group);
    $('#poolcount').textContent=data.length;
    if (focused) (visible?card:source.querySelector('.boardcard')||$('#statusfilter')).focus({preventScroll:true});
    board.scrollLeft=left;
    window.scrollTo(window.scrollX,top);
    return;
  }
  // A filter, sort or page boundary can change which rows are visible.
  const scroll=table||$('#results .gscroll');
  const left=scroll?.scrollLeft||0, x=window.scrollX, y=window.scrollY;
  const editing=row && row.contains(document.activeElement);
  const rowIndex=row?.sectionRowIndex||0;
  draw();
  const nextScroll=$('#results .tablewrap, #results .gscroll');
  if (nextScroll) nextScroll.scrollLeft=left;
  if (editing) {
    const selects=[...document.querySelectorAll('#results [data-quick-select="state"]')];
    const next=selects.find(el=>Number(el.closest('tr').dataset.id)===id)||
      selects[Math.min(rowIndex,selects.length-1)]||$('#statusfilter');
    next.focus({preventScroll:true});
  }
  window.scrollTo(x,y);
}
function draw(){clearTimeout(demandSearchTimer);document.querySelector('.pooltitle [data-pool-density]')?.remove?.();closeCell(true);showDemandFilters();const group=overviewRows(),data=filtered(group);$('#metrics').innerHTML=demandCards(group);$('#poolcount').textContent=data.length;document.querySelectorAll('[data-layout]').forEach(b=>b.classList.toggle('active',view.layout===b.dataset.layout));
const pages=Math.max(1,Math.ceil(data.length/per));view.page=Math.min(view.page,pages);saveDemandPreferences();drawNamedViews();
if(view.layout==='board'&&!data.length){
  $('#results').innerHTML=emptyDemandBoard(scope().length);$('#pager').innerHTML='';return;
}
if(!data.length&&scope().length){
  $('#results').innerHTML='<div class="empty"><p>没有符合当前筛选条件的需求</p><button class="outline" data-remove-filter="all">查看全部 '+scope().length+' 条</button></div>';
  $('#pager').innerHTML='';return;
}
if(view.layout==='gantt'){const deferred=[];$('#results').innerHTML=ganttView(data,{deferred});mountGanttRows($('#results'),deferred);mountGantt($('#results'),month=>{ganttMonth=month;draw();return $('#results').querySelector('.gscroll');});$('#pager').innerHTML='';return}
if(view.layout==='board'){
  $('#results').innerHTML='<p class="drag-help">拖动卡片可切换状态或调整列内顺序。</p><div class="board">'+states.map(state=>{
    const cards=boardCards(data,state);
    return '<section class="column '+(cards.length?'':'empty-column')+'" data-column="'+state+'"><h3>'+boardColumnHeading(state,cards.length)+'</h3>'+
      cards.map(r=>'<button class="boardcard" data-id="'+r.id+'"><span class="code">AD-'+r.id+'</span><strong>'+esc(r.title)+'</strong><span class="board-meta">'+pill(r.priority,prs,prColors,true)+'<span>'+esc(demandOwnerText(r))+'</span></span>'+poolBoardExperiment(r)+'</button>').join('')+'</section>';
  }).join('')+'</div>';
  $('#pager').innerHTML='';return;
}
$('#results').innerHTML=poolTable(data.slice((view.page-1)*per,view.page*per));
restoreTitleScratch($('#results'));
const densityToggle=document.querySelector('#results [data-pool-density]');
if(globalThis.matchMedia?.('(min-width:701px)').matches&&densityToggle)document.querySelector('#request-pool .pooltitle').append(densityToggle);
if(!data.length){$('#pager').innerHTML='';return}
$('#pager').innerHTML='<div class="pager"><span>显示 '+((view.page-1)*per+1)+'–'+Math.min(view.page*per,data.length)+' 条，共 '+data.length+' 条</span><div class="pages"><button data-page="'+(view.page-1)+'" '+(view.page===1?'disabled':'')+' aria-label="上一页">'+icon('left')+'</button>'+Array.from({length:pages},(_,i)=>Math.abs(i+1-view.page)<3?'<button data-page="'+(i+1)+'" class="'+(view.page===i+1?'current':'')+'">'+(i+1)+'</button>':'').join('')+'<button data-page="'+(view.page+1)+'" '+(view.page===pages?'disabled':'')+' aria-label="下一页">'+icon('right')+'</button></div></div>'}
const dialog=$('#detail');let activeId=null,toastTimer;
function toast(msg,action){
  const notice=$('#toast');
  notice.textContent=msg;notice.classList.add('show');clearTimeout(toastTimer);
  if(action){
    const button=document.createElement('button');
    button.type='button';button.textContent=action.label;
    button.onclick=async()=>{button.disabled=true;try{await action.run();}finally{button.disabled=false;}};
    notice.append(button);
  }
  let dismiss;
  const hide=()=>{
    clearTimeout(toastTimer);
    notice.onfocusin=notice.onpointerenter=notice.onfocusout=notice.onpointerleave=null;
    notice.classList.remove('show');notice.querySelector?.('button')?.remove();dismiss?.remove();
  };
  if(action&&typeof projectEdition!=='undefined'&&projectEdition){
    dismiss=document.createElement('button');dismiss.type='button';
    dismiss.className='v-toast-close';dismiss.textContent='×';
    dismiss.setAttribute('aria-label','收起操作提示');dismiss.onclick=hide;
    notice.append(dismiss);
  }
  const pause=()=>clearTimeout(toastTimer),resume=()=>{
    pause();toastTimer=setTimeout(hide,action?10000:2500);
  };
  notice.onfocusin=notice.onpointerenter=action?pause:null;
  notice.onfocusout=notice.onpointerleave=action?()=>{
    if(!notice.contains(document.activeElement)&&!notice.matches(':hover'))resume();
  }:null;
  resume();
}
let dialogTriggerEl=null;
function openDialog(html){
  if(!dialog.open)dialogTriggerEl=typeof document.activeElement?.focus==='function'?document.activeElement:null;
  const fromDemand=dialog.open&&dialog.querySelector('.request-detail')&&/<form id="(?:reqform|experiment-settings|sid-form|feedback-form|report-reference-form)"/.test(html);
  if(fromDemand)dialog.dataset.returnDemand=String(activeId);else delete dialog.dataset.returnDemand;
  dialog.innerHTML=html;
  watchFormDraft(dialog.querySelector('form[data-watch-draft]'));
  if(!dialog.open)dialog.showModal();
  const ownerPicker=html.includes('data-live-owner=')&&dialog.querySelector('[data-live-owner]');
  if(ownerPicker?.dataset?.liveOwner)void loadOwnerPicker(ownerPicker);
}
function demandEditSignature(form){
  const setupFields=new Set([...experimentSetupKeys,...didDates.map(([key])=>'did_'+key),'armStart','armEnd','didSameSids','didHistoricalCut','expStartMode','armReason','activateDraft','trackingPlacements','mergeTrackingPlacements','segmentPlacements']);
  return JSON.stringify([...new FormData(form)].filter(([key])=>!setupFields.has(key)));
}
// Include unnamed SID and placement controls as well as named form fields.
function draftValues(form,skipName){
  return JSON.stringify([...form.querySelectorAll('input,select,textarea')].filter(field=>field.name!==skipName).map(field=>{
    if(field.type==='checkbox'||field.type==='radio')return [field.name,field.value,field.checked];
    return [field.name,field.value];
  }));
}
function watchFormDraft(form){
  if(form)form.dataset.draftBaseline=draftValues(form);
}
function hasFormDraft(container){
  const form=container.querySelector('form[data-draft-baseline]');
  return !!form&&form.dataset.draftBaseline!==draftValues(form);
}
function canLeaveFormDraft(container){
  return !hasFormDraft(container)||window.confirm('有未保存的修改。放弃修改并关闭？');
}
function hasDemandEdits(){
  const form=dialog.querySelector('#reqform');
  if(!form?.dataset.initial)return false;
  const fields=form.querySelector('#demand-arm-fields');
  const armsChanged=fields&&!fields.hidden&&fields.dataset.draftBaseline!==draftValues(fields);
  return !!armsChanged||form.dataset.initial!==demandEditSignature(form);
}
function discardDemandChanges(){
  const saving=dialog.querySelector('form[data-editor-saving]');
  if(saving){saving.notifySavingBlocked?.();return false;}
  return canLeaveFormDraft(dialog)&&(!hasDemandEdits()||window.confirm('需求有未保存的修改。放弃修改并离开？'));
}
window.addEventListener('beforeunload',event=>{
  if(!dialog.open||!(dialog.querySelector('form[data-editor-saving]')||hasFormDraft(dialog)||hasDemandEdits()))return;
  event.preventDefault();event.returnValue='';
});
// The lock starts after validation so error fields can still receive focus.
// An async confirmation may open another dialog without releasing this editor.
async function saveFromEditor(form,records){
  if(form.inert||!form.isConnected)return false;
  const button=form.querySelector('[type="submit"]'),text=button?.textContent;
  const focus=document.activeElement;
  form.inert=true;form.setAttribute('data-editor-saving','');form.setAttribute('aria-busy','true');
  if(button)button.textContent='保存中…';
  try{return await save(records);}
  finally{
    form.inert=false;form.removeAttribute('data-editor-saving');form.removeAttribute('aria-busy');
    if(button)button.textContent=text;
    if(form.isConnected&&form.contains(focus))focus.focus({preventScroll:true});
  }
}
function returnToDemand(){
  const id=Number(dialog.dataset.returnDemand);
  if(!id)return false;
  const feedback=dialog.querySelector('#feedback-form');
  const focus=dialog.querySelector('#report-reference-form')?'.pp-summary [data-edit-reference],.pp-summary summary':feedback?'[data-feedback-new]':dialog.querySelector('#sid-form,#reqform [data-edit-arms][aria-expanded="true"]')?'[data-demand-arm-shortcut]':'#edit';
  details(id);dialog.querySelector(focus)?.focus({preventScroll:true});
  return true;
}
function finishDemandDialog(id,alwaysReturn=false){
  const back=alwaysReturn||Number(dialog.dataset.returnDemand)===id;
  if(!back)dialog.close();
  render();if(back)details(id);
}
function leaveWorkbenchDialog(){
  if(discardDemandChanges()&&!returnToDemand())dialog.close();
}
dialog.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||event.isComposing)return;
  if(!dialog.dataset.returnDemand&&!dialog.querySelector('#reqform,#sid-form,[data-draft-baseline],[data-editor-saving]'))return;
  event.preventDefault();
  leaveWorkbenchDialog();
});
dialog.addEventListener('cancel',event=>{if(!discardDemandChanges()||returnToDemand())event.preventDefault();});
dialog.addEventListener('close',()=>{
  const target=dialogTriggerEl;dialogTriggerEl=null;
  if(target?.isConnected&&(!document.activeElement||document.activeElement===document.body||dialog.contains?.(document.activeElement))){
    (globalThis.requestAnimationFrame||queueMicrotask)(()=>{if(!dialog.open&&target.isConnected&&(!document.activeElement||document.activeElement===document.body))target.focus({preventScroll:true});});
  }
});
function dhead(title,recordTitle,state){
  const name=esc(recordTitle||title),heading='<h2 id="dialog-title" title="'+name+'">'+name+'</h2>';
  const line=state?'<div class="record-title-line">'+heading+pill(state,states,stateColors)+'</div>':heading;
  return '<div class="dhead"><div>'+(recordTitle?'<small>'+esc(title)+'</small>':'')+line+'</div><button class="iconbtn" data-close aria-label="关闭">'+icon('close')+'</button></div>';
}
function syncAssistantCount(){
  const badge=document.querySelector('[data-assistant-count]');
  if(!badge||!workspaceState||typeof assistantPendingCount!=='function')return;
  const count=assistantPendingCount();
  badge.hidden=!count;
  badge.textContent=count>99?'99+':String(count);
  badge.parentElement?.setAttribute('aria-label',count?'工作助理，'+count+' 项待处理':'工作助理');
}
function assistantReminderButton(row,group){
  if(row.archived||!canUseWorkAssistant())return '';
  return '<button type="button" class="outline" data-assistant-remind="'+esc(row.id)+'"'+
    (group?.sid?' data-sid="'+esc(group.sid)+'" data-control-sid="'+esc(group.controlSid||'')+'" data-placement="'+esc(group.placement||'')+'"':'')+'>提醒我</button>';
}
function details(id){
  if(view.nav==='项目空间'&&ProjectSpace.route(window.location.hash)?.[1]===String(id)){
    if(dialog.open)dialog.close();
    render();return;
  }
  const r=rows.find(row=>row.id===id);
  if(!r)return;
  activeId=id;
  const fact=(label,value)=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>';
  const url=safeHttpUrl(r.prdUrl);
  const documentAction=url?'<a class="outline prd-link" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">打开 PRD ↗</a>':
    '<button class="outline" type="button" data-add-prd>添加 PRD 链接</button>';
  const overview='<section class="request-overview"><div class="request-summary-line"><span class="code muted">AD-'+r.id+' · '+esc(r.cat)+(r.visibility==='private'?' · 仅自己可见':'')+(r.archived?' · 已归档':'')+'</span>'+
    pill(r.priority,prs,prColors,true)+(globalThis.ProjectInbox?.launch(r)||'')+documentAction+'</div>'+
    '<div class="request-intro"'+(r.demandSummary?'':' hidden')+'><h3>需求概述</h3><p>'+esc(r.demandSummary||'')+'</p></div>'+
    '<dl class="request-facts">'+fact('主指标',demandProfile(r).metricLabel+(r.analysisMetric?'':' · 跟随公司'))+(r.metric?fact('目标说明',r.metric):'')+fact('负责人',demandOwnerText(r))+fact('流量版位',demandPlacementLabel(r))+fact('绝对优先级',r.archived?'—':'#'+r.rank)+fact('更新时间',new Date(r.updated).toLocaleDateString('zh-CN'))+
    fact('参与研发',(r.engineers||[]).map(assignmentDisplay).join('、')||'待圈选')+fact('计划研发周期',pairDates(r.planStart,r.planEnd))+(r.demandEnd?fact('需求结束日期',r.demandEnd):'')+(r.externalEnd?fact('外部取数截止日',r.externalEnd):'')+'</dl></section>';
  const history=demandActivityTimeline(r);
  openDialog(dhead('需求详情',r.title,r.state)+'<div class="dbody request-detail">'+overview+projectProgress.detail(r)+DemandTimeline.render(DemandTimeline.events(r),r.state)+demandExperimentSummary(r)+(hasLinkedExperiment(r)?'<section class="request-config"><h3>实验数据</h3>'+poolExperimentResult(r,currentExperimentReadouts(r))+'</section>':'')+diagnosisDetail(r)+
    '<details class="request-history request-experiment"><summary>实验指标明细与观测记录</summary>'+workflowDetail(r,false)+'</details>'+feedbackLinked(r)+history+'</div>'+
    '<div class="actions"><button class="outline left" id="archive">'+icon('archive')+(r.archived?'恢复到需求池':'归档需求')+'</button>'+assistantReminderButton(r)+'<button class="'+(hasLinkedExperiment(r)&&!r.archived?'outline':'primary')+'" id="edit">编辑需求</button></div>');
}
function selectField(label,key,values,value){return '<label class="field">'+label+'<select name="'+key+'">'+values.map(v=>'<option '+(v===value?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'}
function visibilitySetting(row){
  const access=workspaceState?.access?.demandPrivacy,enabled=demoMode||access?.enabled&&(!row||access.editableIds.includes(row.id));
  const hint=demoMode?'模拟演练，刷新后还原':enabled?'仅当前登录账号可见，新生成的共享报告会跳过此需求。':
    access?.enabled?'仅创建账号可调整此需求的可见范围。':'使用独立账号登录后可设置。';
  return '<label class="privacy-setting"><input type="checkbox" name="privateDemand" '+(row?.visibility==='private'?'checked ':'')+
    (enabled?'':'disabled')+'><span>仅自己可见<small>'+esc(hint)+'</small></span></label>';
}
function form(r){
  if(!r&&personnelReadOnly()&&!workspaceState.access.selfAssignSubject){toast('创建需求需要分配负责人，请联系有人员分配权限的同事。');return;}
  activeId=r?.id??null;
  const overview='<section class="demand-edit-section"><label class="field">需求名称<input name="title" required maxlength="100" value="'+esc(r?.title)+'"></label>'+
    '<label class="field">需求概述<textarea name="demandSummary" rows="2" maxlength="4000" placeholder="简述这项需求要做什么">'+esc(r?.demandSummary)+'</textarea></label>'+
    '<div class="demand-edit-grid"><label class="field">主指标<select name="analysisMetric"><option value="">跟随公司 · '+esc(companyProfile.metricLabel)+'</option>'+groupMetrics.map(([label,key])=>'<option value="'+key+'" '+(r?.analysisMetric===key?'selected':'')+'>'+label+(key==='cpa'?'（下降为正向）':'')+'</option>').join('')+'</select></label>'+
    '<label class="field">目标说明<input name="metric" maxlength="500" placeholder="选填，例如目标提升 3%" value="'+esc(r?.metric)+'"></label>'+
    placementPicker('placements',r?.placements||[],r||{},'未指定')+((r?.archived||r?.state==='已结束')&&hasLinkedExperiment(r)?'<label class="field">外部取数截止日<input name="externalEnd" type="date" value="'+esc(r.externalEnd||r.demandEnd||r.collected||r.expEnd||'')+'"></label>':'')+'</div></section>';
  const plan='<section class="demand-edit-section"><h3>协作与排期</h3><div class="demand-edit-grid demand-plan-fields">'+
    selectField('状态','state',states,r?.state)+selectField('策略方向','cat',cats,r?.cat??view.nav)+
    selectField('优先级','priority',prs,r?.priority??prs[2])+rankField(r)+'</div>'+
    workflowForm(r,liveOwnerPicker(!r&&personnelReadOnly()?[workspaceState.access.selfAssignSubject]:storedDemandOwners(r)))+
    '<label class="field">PRD 链接<input name="prdUrl" type="url" maxlength="2048" placeholder="https://" value="'+esc(r?.prdUrl)+'"></label></section>';
  openDialog(dhead(r?'编辑需求':'新建需求',r?.title)+'<form id="reqform"><div class="dbody demand-edit-body">'+overview+plan+demandArmEditor(r)+
    (r?'<label class="field">决策备注<input name="note" maxlength="500" placeholder="本次调整的原因（选填）"></label>':'')+
    visibilitySetting(r)+'<p id="form-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button>'+
    '<button class="primary" type="submit">'+(r?'保存更改':'创建需求')+'</button></div></form>');
  const editor=dialog.querySelector('#reqform');
  if(!r){
    editor.dataset.creating='1';
    if(!editor.querySelector('[data-live-owner]'))showOwnerSetup(editor);
  }
  editor.dataset.initial=demandEditSignature(editor);
  editor.querySelector('[name="title"]').focus();
}
async function reviewDemandTransition(before,row){
  const members=r=>[...storedDemandOwners(r),...(r.engineers||[])];
  const closingState=row.archived&&!before.archived||row.state==='已结束'&&before.state!=='已结束';
  if(!row.archived&&row.state!=='已结束'&&(before.archived||before.state==='已结束'))delete row.externalEnd;
  if(!closingState&&['owner','owners','engineers'].every(k=>JSON.stringify(before[k])===JSON.stringify(row[k])))return;
  const previous=members(before),remaining=members(row);
  const left=previous.filter(id=>!remaining.includes(id));
  const closing=closingState&&hasLinkedExperiment(row)&&row.visibility!=='private';
  if(!left.length&&!closing)return;
  const refs=demandReferences(before),pending=refs.filter(r=>left.includes(r.owner)&&r.action&&referenceState(r)!=='done');
  if(!pending.length&&!closing)return;
  const people=assignmentPeople().filter(p=>remaining.includes(p.id)).sort((a,b)=>remaining.indexOf(a.id)-remaining.indexOf(b.id));
  if(pending.length&&!people.length)throw Error('请为项目选择一位可接手复查的在册参与人。');
  const options=people.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.label)+'</option>').join('');
  const panel=document.createElement('dialog');
  panel.className='demand-transition';
  panel.setAttribute('aria-labelledby','transition-title');
  panel.innerHTML='<form><div class="dhead"><h2 id="transition-title">'+esc(row.title)+'</h2><button type="button" aria-label="返回修改" class="iconbtn" data-transition-close>'+icon('close')+'</button></div><div class="dbody">'+
    (pending.length?'<h3>交接 '+pending.length+' 条待复查</h3>'+(pending.length>1?'<label class="field">统一交给<select data-all><option value="">逐条指定</option>'+options+'</select></label>':'')+
    pending.map(r=>'<label class="field">'+esc(r.action+' · 原负责人 '+assignmentDisplay(r.owner))+'<select data-to>'+options+'</select></label>').join(''):'')+
    (closing?'<label class="field">外部取数截止日（含当天）<input type="date" required name="cutoff" '+(row.expEnd?'max="'+esc(row.expEnd)+'" ':'')+'value="'+esc([row.externalEnd||row.demandEnd||row.collected||row.expEnd||reportToday(),row.expEnd||'9999'].sort()[0])+'"></label><p>截止日及之前的缺失数据会继续补查。'+(row.expEnd?'实验观察期另截至 '+esc(row.expEnd)+'。':'')+'</p>':'')+
    '</div><div class="actions"><button type="button" class="outline" data-back>返回修改</button><button class="primary">确认保存</button></div></form>';
  document.body.append(panel);
  return new Promise(resolve=>{
    const done=value=>{panel.close();panel.remove();resolve(value);};
    panel.oncancel=e=>{e.preventDefault();done(false);};
    panel.querySelector('[data-back]').onclick=panel.querySelector('[data-transition-close]').onclick=()=>done(false);
    const all=panel.querySelector('[data-all]');if(all)all.onchange=()=>{if(all.value)for(const s of panel.querySelectorAll('[data-to]'))s.value=all.value;};
    panel.querySelector('form').onsubmit=e=>{
      e.preventDefault();
      if(closing)row.externalEnd=e.target.elements.cutoff.value;
      const now=new Date().toISOString(),assign=new Map([...panel.querySelectorAll('[data-to]')].map((s,i)=>[pending[i].id,s.value]));
      if(!assign.size){done(true);return;}
      const updated=refs.map(r=>{
        if(!assign.has(r.id))return r;
        const {previous=[],notes,...old}=r;
        return {...r,at:now,owner:assign.get(r.id),previous:[...previous,old]};
      });
      row.reportReferences=updated;done({key:'flowdesk-demo-references/'+companyId+'/'+row.id,refs:updated});
    };panel.showModal();
  });
}
async function save(next,{reviewedWindow}={}){
  try{
    const originalRows=rows,originalCompany=companyId,drafts=[];
    const originals=new Map(originalRows.map(row=>[row.id,row]));
    for(const row of next){
      const before=originals.get(row.id);
      if(!before||before===row)continue;
      if(row!==reviewedWindow&&(before.expStart!==row.expStart||before.expEnd!==row.expEnd||(before.expStartMode==='inherit')!==(row.expStartMode==='inherit'))&&!await confirmObservationChange(before,row))return false;
      const result=await reviewDemandTransition(before,row);
      if(result===false)return false;
      if(result?.refs)drafts.push(result);
    }
    if(originalRows!==rows||originalCompany!==companyId)throw Error('工作区已更新，请核对最新需求后重试。');
    next=rankPool(next);
    const refreshed=await writeCollections({demands:next});
    if(demoMode)for(const {key,refs} of drafts)localStorage.setItem(key,JSON.stringify(refs));
    if(!refreshed)rows=next;return true;
  }
  catch(error){alert(error.message);return false;}
}
document.addEventListener('submit', async event => {
  if (event.target.id !== 'reqform') return;
  event.preventDefault();
  if(!await reviewExperimentSetup(event.target))return;
  const fd = new FormData(event.target), values = readWorkflow(fd);
  if(fd.has('externalEnd'))values.externalEnd=String(fd.get('externalEnd')||'');
  values.owners=selectedPeople(fd,'owner');
  values.owner=values.owners.join('、');
  for (const key of ['title','cat','priority','state','metric','analysisMetric','demandSummary','prdUrl']) {
    values[key] = String(fd.get(key) || '').trim();
  }
  const previous = rows.find(row=>row.id===activeId);
  if(values.prdUrl&&!safeHttpUrl(values.prdUrl)){
    const input=event.target.elements.prdUrl;
    input.setCustomValidity('请填写有效的 HTTP 或 HTTPS 文档链接。');
    input.reportValidity();
    input.addEventListener('input',()=>input.setCustomValidity(''),{once:true});
    return;
  }
  const error = !values.title?'请填写需求名称。':!previous&&!values.owner?'请选择至少一位负责人。' : validateWorkflow(values,previous?.sidStart);
  if (error) {
    $('#form-error').textContent = error;
    $('#form-error').scrollIntoView({block:'nearest'});
    return;
  }
  const now = new Date().toISOString();
  const labels = {...fieldLabels,externalEnd:'外部取数截止日', title:'名称',cat:'策略方向',priority:'优先级',state:'状态',owner:'负责人',metric:'目标说明',analysisMetric:'主指标',demandSummary:'需求概述',prdUrl:'PRD 链接',engineers:'参与研发'};
  const changes = [];
  for (const [name,value] of Object.entries(values)) {
    if (!previous) break;
    if(name==='owners'){
      if(previous.owner===values.owner && JSON.stringify(storedDemandOwners(previous))!==JSON.stringify(value)) changes.push('调整负责人名单');
      continue;
    }
    const before = name==='engineers' ? [...(previous[name]||[])].sort().join('、') : previous[name]??'';
    const after = name==='engineers' ? [...value].sort().join('、') : value;
    if (after === before) continue;
    if(name==='analysisMetric')changes.push('主指标调整为'+(value?demandProfile(values).metricLabel:'跟随公司'));
    else if (['metric','demandSummary','title','conclusion','source','guardrail','prdUrl'].includes(name)) changes.push('更新'+labels[name]);
    else changes.push(labels[name]+'由「'+(before||'未填写')+'」调整为「'+(after||'未填写')+'」');
  }
  const checkbox=event.target.elements.privateDemand;
  if(checkbox&&!checkbox.disabled){
    const visibility=checkbox.checked?'private':'workspace';
    if(visibility!==(previous?.visibility||'workspace')){
      values.visibility=visibility;changes.push(visibility==='private'?'设为仅自己可见':'恢复工作区可见范围');
    }
  }
  const maxRank=rows.filter(r=>!r.archived).length+(previous?0:1);
  const rankText=fd.get('rank')??String(previous?.rank??maxRank);
  const position=Number(rankText);
  if (!previous?.archived && !validRank(rankText,maxRank)) {
    $('#form-error').textContent='绝对优先级应为 1 至 '+maxRank+' 的整数。'; return;
  }
  if (previous && !previous.archived && previous.rank!==position) {
    changes.push('绝对优先级由「'+previous.rank+'」调整为「'+position+'」');
  }
  if (!previous) changes.push('创建需求');
  const note = String(fd.get('note')||'').trim();
  if (note) changes.push(note);
  let next = {...previous, ...values,
    id:previous?.id??Math.max(workspaceState?.access?.demandPrivacy?.nextId||1001,Math.max(1000,...rows.map(x=>x.id))+1), created:previous?.created??now, updated:now,
    archived:previous?.archived??false, logs:[...(previous?.logs??[]),...(changes.length?[{at:now,text:changes.join('；')}]:[])]
  };
  let experimentChanged=false;
  try{
    const original=previous||next;
    const grouped=applyExperimentSetup(original,event.target,now);
    if(grouped!==original){
      experimentChanged=true;
      const originalLogs=(original.logs||[]).length;
      next={...grouped,...values,id:next.id,created:next.created,archived:next.archived,updated:now,
        logs:[...next.logs,...grouped.logs.slice(originalLogs)]};
    }else if(!changes.length){details(previous.id);return;}
  }catch(issue){
    showArmIssue(event.target,issue,event.target.querySelector('#form-error'));return;
  }
  const records=[next,...rows.filter(x=>x.id!==next.id)];
  if (!await saveFromEditor(event.target,next.archived?records:rankPool(records,next.id,position))) return;
  if(view.nav==='项目空间'){
    const inherited=previous?null:await globalThis.ProjectLineage?.created(event.target,next.id);
    dialog.close();
    if(previous)render();
    else window.location.hash=ProjectSpace.path(next,inherited?'follow':'');
    toast(inherited||(previous?'项目已更新':'项目已创建'));
    return;
  }
  if (!previous) {
    view.nav='需求空间';
    view.page=1;
  }
  if (previous && !experimentChanged && previous.state!==next.state && changes.length===1) refreshDemandState(next.id);
  else render();
  details(next.id);
  if(!previous&&!filtered().some(row=>row.id===next.id)){
    dialog.querySelector('.request-detail')?.insertAdjacentHTML('afterbegin',
      '<p class="review-warning" role="status">需求已创建，当前列表筛选未包含它。返回列表后可清空筛选查看。</p>');
  }
  toast(previous?'需求已更新':'需求已创建');
});
function exportRows(){const data=filtered();const quote=v=>{let t=String(v??'');if(/^[\s]*[=+@-]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"'};const lines=[['编号','需求名称','策略方向','优先级','绝对优先级','状态','负责人','业务问题与预期收益','主指标','目标说明','参与研发',...Object.values(fieldLabels),'最近完整日相对变化','更新时间','已归档','决策与变更记录','PRD 链接','需求概述'],...data.map(r=>['AD-'+r.id,r.title,r.cat,r.priority,r.rank??'',r.state,demandOwnerText(r),r.desc,demandProfile(r).metricLabel,r.metric,(r.engineers||[]).join('、'),...Object.keys(fieldLabels).map(k=>r[k]??''),relativeChange(completeDaily(r)[0]||{}),r.updated,r.archived?'是':'否',r.logs.map(l=>l.at+' '+l.text).join('\n'),r.prdUrl||'',r.demandSummary||''])];const url=URL.createObjectURL(new Blob(['\uFEFF'+lines.map(l=>l.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='策略需求-'+reportToday()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已导出 '+data.length+' 条需求')}
document.addEventListener('click',async e=>{
  const remind=e.target.closest('[data-assistant-remind]');
  if(remind&&canUseWorkAssistant()){
    const row=rows.find(r=>r.id===Number(remind.dataset.assistantRemind));
    if(row)openAssistantReminder(row,remind.dataset.sid?{sid:remind.dataset.sid,controlSid:remind.dataset.controlSid,placement:remind.dataset.placement}:null);
    return;
  }
  if(e.target.closest('[data-add-prd]')){
    form(rows.find(r=>r.id===activeId));dialog.querySelector('[name="prdUrl"]').focus();return;
  }
  const chip=e.target.closest('[data-remove-filter]');
  if(chip){
    const field=chip.dataset.removeFilter;
    if(field==='all')resetPoolFilters();
    else if(field==='q')view.q='';
    else if(Object.hasOwn(demandFilterLabels,field))view[field]=view[field].filter(v=>v!==chip.dataset.filterValue);
    view.page=1;render();$('#search').focus();return;
  }
  if(e.target.closest('[data-cancel-cell]')){closeCell();return}
  if(e.target.closest('.cell-form,.cell-select'))return;
  const fieldButton=e.target.closest('[data-field]');
  if(fieldButton){openCell(fieldButton);return}
  const armsLink=e.target.closest('[data-demand-arm-shortcut],[data-edit-arms]');
  if(armsLink){
    const row=rows.find(r=>r.id===Number(armsLink.dataset.demandArmShortcut||activeId));
    if(row?.archived)return;
    if(armsLink.hasAttribute('data-demand-arm-shortcut')){if(row)segmentForm(row);return;}
    openDemandArms(dialog.querySelector('#reqform'),row);return;
  }
  const editButton=e.target.closest('[data-edit-demand]');
  if(editButton){
    const demand=rows.find(row=>row.id===Number(editButton.dataset.editDemand));
    if(demand)form(demand);
    return;
  }
  const sortButton=e.target.closest('[data-sort]');
  if(sortButton){view.order=sortButton.dataset.sort;view.page=1;draw();return}
  if(e.target.closest('a.pool-prd-link,.pool-placement-trigger,.pool-placement-menu'))return;
  const b=e.target.closest('button,[data-id],#scrim');if(!b)return;let d=b.dataset;if(b.id==='menu'||b.id==='scrim'){document.body.classList.toggle('navopen');return}if(d.shift){moveMonth(Number(d.shift));return}if(b.id==='gcurrent'){ganttMonth=reportToday().slice(0,7);draw();return}if('toggleDemandStages' in d){demandStagesExpanded=!demandStagesExpanded;$('#metrics').innerHTML=demandCards(overviewRows());$('#metrics [data-toggle-demand-stages]').focus({preventScroll:true});return}
  if(d.nav){
    globalThis.__flowOriginReturn=null;
    const entering=view.nav!==d.nav;
    if('homeRevenue' in d){
      const yesterday=revDay(reportToday(),-1);
      Object.assign(revenueView,{period:'homeTrend' in d?14:1,end:yesterday,baseline:'',adType:'',scene:'',metric:'revenue',panel:'trend',expanded:false});
    }
    const hash=Object.keys(workspaceRoutes).find(key=>workspaceRoutes[key]===d.nav);
    if(hash&&hash!==window.location.hash)history.pushState(null,'',window.location.pathname+window.location.search+hash);
    view.nav=d.nav;document.body.classList.remove('navopen');render();
    if(entering)window.scrollTo({top:0,behavior:'instant'});
    if(entering&&d.nav==='经营监控')recordUsage('revenue.view');
    if(entering&&d.nav==='实验数据'&&selectedExperiment)recordUsage('experiment.view',selectedExperiment);
  }else if('metric' in d){view.status=!d.metric?[]:view.status.includes(d.metric)?view.status.filter(s=>s!==d.metric):[...view.status,d.metric];view.page=1;render();document.querySelector('#metrics [data-metric="'+d.metric+'"]').focus({preventScroll:true})}else if(d.layout){view.layout=d.layout;draw()}else if(d.page){view.page=Number(d.page);draw()}else if(d.id){
    if(projectEdition&&!d.track&&!dialog.open&&b.closest('#request-pool,#home-projects,#home-space')){
      if(view.nav==='首页'||view.nav==='需求空间'){
        globalThis.__flowOriginReturn={
          nav:view.nav,
          hash:view.nav==='首页'?'#home':'#demands',
          scrollY:window.scrollY||0,
          rowId:Number(d.id),
          userKey:typeof ProjectSpace?.userKey==='function'?ProjectSpace.userKey():''
        };
      }
      window.location.hash=ProjectSpace.path({id:Number(d.id)});return;
    }
    details(Number(d.id));if(d.track)showGanttPeriod(Number(d.id),d.track)}else if('close' in d){leaveWorkbenchDialog()}else if(b.id==='create'||b.hasAttribute('data-glance-create')){form()}else if(b.id==='edit'){form(rows.find(r=>r.id===activeId))}else if(b.id==='archive'){let r=rows.find(x=>x.id===activeId),now=new Date().toISOString();let next={...r,archived:!r.archived,updated:now,logs:[...r.logs,{at:now,text:r.archived?'恢复到需求池':'归档需求'}]};if(await save(rows.map(x=>x.id===r.id?next:x))){dialog.close();render();toast(next.archived?'需求已归档':'需求已恢复')}}else if(b.id==='export'){exportRows()}});
let demandSearchTimer;
$('#search').addEventListener('input',e=>{
  clearTimeout(demandSearchTimer);
  view.q=e.target.value;view.page=1;
  if(!view.q||rows.length<80){draw();return;}
  saveDemandPreferences();
  demandSearchTimer=setTimeout(()=>{if(view.nav==='需求空间')draw();},120);
});document.addEventListener('change',e=>{if(e.target.id==='gmonth'){if(/^\d{4}-\d{2}$/.test(e.target.value))ganttMonth=e.target.value;draw();return}});$('#today').textContent=new Date().toLocaleDateString('zh-CN',{timeZone:dailyTimezone,year:'numeric',month:'long',day:'numeric'});startWorkspace();


window.addEventListener('hashchange',()=>{
  if(workspaceState?.access?.assignedProgress){renderMemberWorkspace(workspaceState);return;}
  if(!workspaceState||workspaceState.access?.restricted)return;
  const next=workspacePageForHash(window.location.hash);
  if(next==='实验数据')restoreExperimentRoute();
  if(next==='项目空间'){
    if(view.nav==='实验数据'&&projectEdition)rememberProjectReport();
    document.body.classList.remove('navopen');view.nav=next;render();
    window.scrollTo?.({top:0,behavior:'instant'});return;
  }
  const origin=globalThis.__flowOriginReturn;
  const restoreOrigin=origin&&origin.nav===next&&origin.userKey===(typeof ProjectSpace?.userKey==='function'?ProjectSpace.userKey():'');
  if(restoreOrigin)globalThis.__flowOriginReturn=null;
  if(next!==view.nav){view.nav=next;document.body.classList.remove('navopen');render();}
  else if(next==='设置'&&workspaceState)renderCompanyPage();
  else if(next==='需求空间'||next==='实验数据'||next==='数据管理')render();
  if(restoreOrigin){
    window.scrollTo?.({top:origin.scrollY,behavior:'instant'});
    (globalThis.requestAnimationFrame||queueMicrotask)(()=>{
      window.scrollTo?.({top:origin.scrollY,behavior:'instant'});
      const sel=next==='首页'?
        `#home-inspector [data-id="${origin.rowId}"],#demand-glance button[data-id="${origin.rowId}"],#demand-glance [data-glance-demand="${origin.rowId}"] [data-desk-select]`:
        `#request-pool button[data-id="${origin.rowId}"]`;
      const target=document.querySelector(sel);
      if(target&&target.getClientRects?.().length)target.focus({preventScroll:true});
    });
  }
});
