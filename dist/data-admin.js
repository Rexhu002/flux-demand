'use strict';

const dataSections={sources:'数据源',datasets:'数据集',schedules:'取数调度'};
const mappingDrafts=new Map();
const tableMappings={business_table:'经营日表',experiment_table:'实验日表',partition_field:'日期分区字段',sid_field:'流量组字段'};

function dataAdminRoute(hash=''){
  const aliases={'#data':'sources','#schedules':'schedules','#company/data':'sources','#company/datasets':'datasets'};
  if(Object.hasOwn(aliases,hash))return {section:aliases[hash],params:new URLSearchParams()};
  const [path,query]=hash.split('?');
  const section=path.startsWith('#data/')&&path.slice(6);
  return section&&Object.hasOwn(dataSections,section)?{section,params:new URLSearchParams(query)}:null;
}
function dataLink(section,params={}){
  const query=new URLSearchParams(params).toString();
  return '#data/'+section+(query?'?'+query:'');
}
function showDataAdmin(host){
  const route=dataAdminRoute(window.location.hash)||dataAdminRoute('#data');
  const key=dataLink(route.section,route.params);
  if(host.dataset.route===key&&host.firstElementChild)return;
  host.dataset.route=key;
  const nav='<nav class="data-admin-tabs" aria-label="数据管理分区">'+Object.entries(dataSections).map(([id,label])=>
    '<a href="'+dataLink(id)+'" '+(route.section===id?'aria-current="page"':'')+'>'+label+'</a>').join('')+'</nav>';
  if(route.section==='schedules'){
    const task=route.params.get('demandId'),segment=route.params.get('segment');
    const scoped=/^[1-9]\d*$/.test(task)&&/^[1-9]\d*$/.test(segment);
    const archivedActive=route.params.get('archivedActive')==='1';
    const late=route.params.get('coverage')==='late',unpaired=route.params.get('coverage')==='unpaired';
    host.innerHTML=nav+'<p class="data-scope">'+(archivedActive?'已归档仍在取数或待处理 · <a href="#data/schedules">全部取数任务</a>':'<a href="#data/schedules?archivedActive=1">查看仍在取数或待处理的归档任务</a>')+'</p>'+(unpaired?'<p class="data-scope">显示有已产出但无成对数据的实验段，可查看最近 10 个缺数日期及版位。 <a href="#data/schedules">查看全部任务</a></p>':'')+(late?'<p class="data-scope">仅显示应产出日期尚未齐全的实验分段　<a href="#data/schedules">查看全部任务</a></p>':'')+(scoped?'<p class="data-scope">AD-'+esc(task)+' · 第 '+esc(segment)+' 段 '+esc(route.params.get('placement')||'')+'　<a href="#data/schedules">查看全部任务</a></p>':'')+
      '<schedule-task-list class="pool" data-company="'+esc(companyId)+'" '+(demoMode?'data-demo ':'')+(archivedActive?'data-archived-active ':'')+(late?'data-late ':'')+(unpaired?'data-unpaired ':'')+
      (scoped?'data-demand="'+task+'" data-segment="'+segment+'" data-placement="'+esc(route.params.get('placement')||'')+'"':'')+'></schedule-task-list>';
    return;
  }
  if(route.section==='datasets'){
    host.innerHTML=nav+'<section id="hive-manager" class="pool data-admin-card" aria-label="数据集"></section>';
    refreshHiveManager();return;
  }
  const record=companies.find(c=>c.id===companyId);
  const draft=mappingDrafts.get(companyId);
  host.innerHTML=nav+'<section class="pool data-admin-card" aria-label="接入状态"><h2>业务数据接入状态</h2><div data-health-summary role="status">正在读取…</div></section><div class="data-source-grid"><section class="pool data-admin-card"><h2>Hive 查询源</h2><p data-hive-connection></p><a href="#data/datasets">查看数据集 →</a></section>'+
    '<section class="pool data-admin-card">'+(demoMode?'<h2>外部实验数据源</h2><p>模拟 Hive · 已启用</p>':'<external-source-picker></external-source-picker>')+'<a href="#data/schedules">查看取数任务 →</a></section></div>'+
    '<form id="source-mapping-form" class="pool data-admin-card" data-version="'+(draft?.version??record.version)+'"><h2>公司表与字段映射</h2><div class="data-map-fields">'+
    Object.entries(tableMappings).map(([key,label])=>'<label>'+label+'<input required maxlength="200" name="'+key+'" value="'+esc(draft?.values[key]??companyProfile[key])+'"></label>').join('')+
    '</div><details class="revenue-plan"><summary>经营应到清单 · '+(revenueScheduleText()?'已配置':'按已到明细')+'</summary>'+
    '<label>每行一个分区，依次填写场景、广告类型、业务线 ID、生效日、截止日。以 | 分隔，日期含首尾。</label>'+
    '<textarea rows="4" aria-label="经营应到清单" maxlength="12000" name="revenue_schedule" placeholder="推荐卡 | 图片 | 业务线A | 2026-01-01 | &#10;激励视频">'+esc(draft?.values.revenue_schedule??revenueScheduleText())+'</textarea>'+
    '<p>无细分的日表只填场景。日期留空表示不限。两期均缺少应到明细时，暂停展示涨跌幅。</p></details><div class="data-map-actions"><button class="primary" type="submit" '+(draft?'':'disabled')+'>保存映射</button><span role="status"></span></div></form>';
  ensureHiveCatalog();showHiveConnection();showDataHealth(host.querySelector('[data-health-summary]'));
}
function showHiveConnection(){
  const el=document.querySelector('[data-hive-connection]');
  if(el)el.textContent=demoMode?'模拟 Hive 查询代理':hiveCatalog?.error||(!hiveCatalog||hiveCatalog.loading?'正在读取查询源…':hiveCatalog.configured?'部署环境已配置查询代理':'部署环境尚未配置查询代理');
}
function mappedProfile(values,profile){
  const markdown=profile.markdown.replace(/\r\n/g,'\n');
  const delimiter=markdown.indexOf('\n---\n');
  const header=markdown.slice(0,delimiter).split('\n').map(line=>{
    const key=line.split(':',1)[0];
    if(!Object.hasOwn(tableMappings,key))return line;
    const value=String(values.get(key)||'').trim();
    if(!value||value.length>200||/[\r\n]/.test(value))throw Error('请填写有效的表名和字段名');
    return key+': '+value;
  });
  if(values.has('revenue_schedule')){
    const text=values.get('revenue_schedule').trim();
    revenueSchedule(text);
    const old=header.findIndex(l=>l.startsWith('revenue_schedule:'));
    if(old>=0)header.splice(old,1);
    if(text)header.push('revenue_schedule: '+JSON.stringify(text));
  }
  return parseCompanyProfile(header.join('\n')+markdown.slice(delimiter));
}
document.addEventListener('input',e=>{
  if(e.target.form?.id==='source-mapping-form'){
    const form=e.target.form;
    const values=Object.fromEntries(new FormData(form));
    const dirty=values.revenue_schedule.trim()!==revenueScheduleText()||Object.keys(tableMappings).some(k=>values[k].trim()!==companyProfile[k]);
    if(dirty)mappingDrafts.set(companyId,{version:Number(form.dataset.version),values});
    else mappingDrafts.delete(companyId);
    form.querySelector('button').disabled=!dirty;
  }
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='source-mapping-form')return;
  e.preventDefault();
  if(form.dataset.busy)return;
  form.dataset.busy='1';const values=new FormData(form),notice=form.querySelector('[role=status]');
  const controls=form.querySelectorAll('input,textarea,button');for(const el of controls)el.disabled=true;
  try{
    const profile=mappedProfile(values,companyProfile);
    const record=await persistCompanyProfile(companyId,Number(form.dataset.version),profile);
    companies=companies.map(c=>c.id===companyId?record:c);companyProfile=profile;
    mappingDrafts.delete(companyId);form.dataset.version=record.version;notice.textContent='已保存映射';
    if(!form.isConnected&&view.nav==='数据管理'){
      const host=document.getElementById('data-admin-space');delete host.dataset.route;showDataAdmin(host);
    }
    const settings=document.querySelector('#company-settings');
    if(settings&&settings.dataset.dirty!=='true')settings.remove();
  }catch(error){notice.textContent=error.message;}
  finally{delete form.dataset.busy;for(const el of controls)el.disabled=false;form.querySelector('button').disabled=form.elements.revenue_schedule.value.trim()===revenueScheduleText()&&!Object.keys(tableMappings).some(k=>form.elements[k].value.trim()!==companyProfile[k]);}
});
function renderDatasetDirectory(host){
  const selected=dataAdminRoute(window.location.hash)?.params.get('id');
  const saved=databaseRecords('boardViews');
  const definitions=Object.entries(boardDatasets);
  const catalog=definitions.map(([id,spec])=>{
    const views=saved.filter(v=>(v.query?.dataset||'revenue')===id);
    const fields=spec.dims.map(k=>boardDims[k]||k).join('、');
    const metrics=spec.measures.map(k=>boardMeasures[k]?.[0]||k).join('、');
    return '<details class="data-dataset" '+(selected===id?'open':'')+'><summary><strong>'+esc(spec.name)+'</strong><small>'+esc(spec.hive?.table||'内置数据集')+' · '+spec.dims.length+' 个维度 · '+spec.measures.length+' 个指标</small></summary>'+
      '<dl><dt>维度</dt><dd>'+esc(fields)+'</dd><dt>指标</dt><dd>'+esc(metrics)+'</dd><dt>已保存的看板</dt><dd>'+
      (views.length?views.map(v=>'<button type="button" class="scene-link" data-catalog-view="'+esc(v.id)+'">'+esc(v.name)+'</button>').join(' '):'暂无引用')+'</dd></dl>'+
      '<div class="exp-actions"><button type="button" class="outline" data-catalog-open="'+esc(id)+'">在看板中查看</button>'+
      (spec.hive?'<button type="button" class="outline" data-edit-hive="'+esc(id)+'">编辑 Hive 配置</button>':'')+'</div></details>';
  }).join('');
  const externalId='external-experiment-v1';
  const external='<details class="data-dataset" '+(selected===externalId?'open':'')+'><summary><strong>外部实验分天结果</strong><small>实验数据源 v1 · 按实验分段和版位读取</small></summary>'+
    '<dl><dt>维度</dt><dd>需求、实验分段、流量版位、实验臂、日期</dd><dt>基础指标</dt><dd>消耗、曝光、点击、深转化</dd><dt>使用位置</dt><dd>实验报告的普通分析和 DID 分析</dd></dl>'+
    '<a href="#data/schedules">查看取数任务</a></details>';
  host.innerHTML='<div class="hive-manager-head"><h2>数据集目录</h2><button type="button" class="outline" data-add-hive>添加 Hive 表</button></div>'+
    (hiveCatalog?.error?'<p role="alert">'+esc(hiveCatalog.error)+'</p>':hiveCatalog?.loading?'<p role="status">正在读取 Hive 数据集…</p>':'')+
    (selected&&selected!==externalId&&!Object.hasOwn(boardDatasets,selected)&&!hiveCatalog?.loading?'<p role="status">当前空间找不到指定的数据集。</p>':'')+catalog+external;
  if(selected)host.querySelector('details[open]')?.scrollIntoView({block:'nearest'});
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-catalog-view],[data-catalog-open]');if(!button||!canViewSchedules())return;
  history.pushState(null,'','#dataset');view.nav='数据看板';render();
  if(button.hasAttribute('data-catalog-view'))activateSavedBoard(button.dataset.catalogView);
  else selectBoardDataset(button.dataset.catalogOpen);
});

async function showDataHealth(target){
  if(!target)return;
  const company=companyId;
  try{
    const day=demoMode?hiveFixture?.asOf:null;
    const demoUses=[
      {area:'实验数据',name:'模拟外部实验适配器',state:day?'已有模拟分区':'等待模拟数据',through:day,link:'#data/schedules'},
      {area:'经营监控',name:'模拟 Hive 经营日表',state:day?'已有模拟分区':'等待模拟数据',through:day,link:'#revenue'},
      {area:'数据看板',name:'模拟 Hive 查询代理',state:'按需查询',link:'#data/datasets'}
    ];
    if(demoMode&&day&&typeof scheduleDemoRuns==='function'){
      const all=scheduleDemoRuns({page:1}),late=scheduleDemoRuns({page:1,coverage:'late'}).total;
      demoUses[0].coverage={expected:all.total,complete:all.total-late,late};
      const dayCoverage={expected:0,confirmed:0,paired:0};
      for(const r of all.runs)for(const key of Object.keys(dayCoverage))dayCoverage[key]+=r.dayCoverage?.[key]||0;
      demoUses[0].dayCoverage=dayCoverage;
      if(late)demoUses[0].link='#data/schedules?coverage=late';
    }
    const {uses}=demoMode?{uses:demoUses}:await externalRequest(company,{view:'health'});
    if(!target.isConnected||company!==companyId)return;
    target.innerHTML='<div class="tablewrap"><table><thead><tr><th>用途 / 数据源</th><th>接入状态</th><th>最近成功（北京时间）</th><th>最近有数据的日期</th><th>查看</th></tr></thead><tbody>'+
      uses.map(u=>'<tr><th scope="row">'+esc(u.area)+' · '+esc(u.name)+'</th><td>'+esc(u.state)+(u.coverage?' · 应产出 '+Number(u.coverage.expected)+' 段，已齐 '+Number(u.coverage.complete)+' 段，未齐 '+Number(u.coverage.late)+' 段':'')+(u.dayCoverage?'<div>按分段累计：应产出 '+u.dayCoverage.expected+' 天，已确认产出 '+u.dayCoverage.confirmed+' 天，可作组间比较 '+u.dayCoverage.paired+' 天</div><a href="#data/schedules?coverage=unpaired">查看无成对数据的日期和版位</a>':'')+(u.issue?' · '+esc(u.issue):'')+'</td><td>'+esc(u.success?new Date(u.success).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'暂无记录')+'</td><td>'+esc(u.through||'—')+'</td><td><a href="'+esc(u.link)+'">'+({'#data/schedules?coverage=late':'查看未齐分段','#data/schedules':'取数任务','#revenue':'经营详情','#data/sources':'下方字段映射'}[u.link]||'数据集')+'</a></td></tr>').join('')+'</tbody></table></div>';
  }catch(e){if(target.isConnected&&company===companyId)target.textContent='接入状态读取失败，请重新打开数据源页面。';}
}
