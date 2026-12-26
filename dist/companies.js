'use strict';

const browserCompanyProfiles=demoMode;
let companyId=new URLSearchParams(window.location?.search||'').get('company')||'default';
const companyStoreKey='flowdesk-company-profiles-'+(demoMode?'rehearsal':'local');
let companyTemplate,companies=[];
function localCompanies(){
  return JSON.parse(localStorage.getItem(companyStoreKey)||'[]');
}
async function companyRequest(options){
  const response=await fetch('/api/companies',{cache:'no-store',...options});
  const value=await response.json();
  if(!response.ok)throw Object.assign(Error(value.error||'公司设置暂时不可用'),{status:response.status});
  return value;
}
async function readCompanyDirectory(){
  companyTemplate=companyProfile;
  const directory=browserCompanyProfiles?{companies:localCompanies()}:await companyRequest();
  companies=directory.companies;
  if(directory.restricted){
    if(!companies.length)throw Error('当前账号尚未获授公司空间，请联系管理员。');
    if(!companies.some(c=>c.id===companyId)){
      companyId=companies[0].id;
      const url=new URL(window.location.href);
      url.searchParams.set('company',companyId);
      history.replaceState(null,'',url.pathname+url.search);
    }
  }else if(!companies.some(c=>c.id==='default'))companies.unshift({id:'default',name:companyTemplate.company,markdown:companyTemplate.markdown,version:0});
  const selected=companies.find(c=>c.id===companyId);
  if(!selected)throw Error('未找到该公司空间，请从工作台首页选择公司。');
  companyProfile=parseCompanyProfile(selected.markdown);
}
function goCompany(id){
  const url=new URL(window.location.href);
  if(id==='default')url.searchParams.delete('company');else url.searchParams.set('company',id);
  url.hash=view.nav==='数据管理'?dataLink(dataAdminRoute(window.location.hash)?.section||'sources'):'company';window.location.assign(url.href);
}
function companyNavigation(){
  const label=$('#company-picker');
  label.innerHTML=companies.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===companyId?'selected':'')+'>'+esc(c.name)+'</option>').join('')+(workspaceState?.access?.canCreateCompany===false?'':'<option value="create">＋ 新建公司空间</option>');
}
function showCompanyProfile(){
  view.nav='设置';
  history.replaceState(null,'',window.location.pathname+window.location.search+'#company');
  render();
}
const settingsSections=[['rules','分析规则'],['appearance','界面皮肤'],['preferences','工作偏好'],['agent','Agent 接入'],['access','成员与权限'],['usage','使用情况'],['updates','版本更新']];
function companySectionForHash(hash){
  if(hash==='#company')return 'rules';
  return settingsSections.find(([key])=>hash==='#company/'+key)?.[0]||null;
}
let settingsSection=companySectionForHash(window.location?.hash)||'rules';

function savedSettings(profile){
  return {rollout_guard_pct:'10',rollout_guard_days:'2',rollout_update_time:'09:00',...profile,agent_path:profile.agent_path||'',instructions:profile.markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').trim()};
}
function settingsRow(label,name,control,hint=''){
  return '<div class="settings-row"><div><label for="setting-'+name+'">'+label+'</label>'+(hint?'<p>'+hint+'</p>':'')+'</div><div class="settings-control">'+control+'</div></div>';
}
function settingsScope(key){
  if(key==='appearance'||key==='preferences')return '个人偏好 · 仅在当前浏览器生效';
  return (browserCompanyProfiles?'保存在当前浏览器':'公司设置 · 团队共享')+' · 北京时间';
}
function renderCompanyPage(force=false){
  const host=$('#company-space');
  const requested=companySectionForHash(window.location?.hash)||settingsSection;
  const canSeeUsage=activityAllowed('summary')||demoMode;
  const canCheckUpdates=workspaceState?.access?.managementRole===FlowTeam.superRole&&!demoMode;
  const target=requested==='updates'&&!canCheckUpdates?'rules':requested==='usage'&&!canSeeUsage?'rules':requested;
  const existing=host.querySelector?.('#company-settings');
  if(!force && existing?.dataset?.company===companyId && existing.dataset.updates===String(canCheckUpdates)){
    existing.querySelector('flow-preferences')?.syncAccount?.();
    if(target!==settingsSection)selectSettingsSection(existing,target);
    return;
  }
  settingsSection=target;
  const p=savedSettings(companyProfile),record=companies.find(c=>c.id===companyId);
  const input=(name,attrs='')=>'<input id="setting-'+name+'" name="'+name+'" value="'+esc(p[name])+'" '+attrs+'>';
  const options=groupMetrics.map(([label,key])=>'<option value="'+key+'" '+(key===p.primary_metric?'selected':'')+'>'+esc(label)+'</option>').join('');
  const available=settingsSections.filter(([key])=>(key!=='usage'||canSeeUsage)&&(key!=='updates'||canCheckUpdates));
  const settingsGroup=(label,personal)=>{
    const buttons=available.filter(([key])=>(key==='appearance'||key==='preferences')===personal).map(([key,name])=>
      '<button type="button" data-settings-section="'+key+'" aria-controls="settings-'+key+'" aria-pressed="'+(settingsSection===key)+'">'+name+'</button>').join('');
    return '<div class="settings-group" role="group" aria-label="'+label+'"><span aria-hidden="true">'+label+'</span><div>'+buttons+'</div></div>';
  };
  const tabs=settingsGroup('公司设置',false)+settingsGroup('个人偏好',true);
  const panel=(key,html)=>'<section id="settings-'+key+'" class="settings-pane" aria-label="'+settingsSections.find(s=>s[0]===key)[1]+'" '+(settingsSection===key?'':'hidden')+'>'+html+'</section>';
  const ruleFields=settingsRow('公司名称','company',input('company','required maxlength="100"'))+
    settingsRow('实验主指标','primary_metric','<select id="setting-primary_metric" name="primary_metric">'+options+'</select>','用于首页需求表现和实验分析。')+
    settingsRow('默认 CPA 上涨护栏（%）','rollout_guard_pct',input('rollout_guard_pct','type="number" required min="0.01" max="10000" step="0.01"'),'供新放量计划使用，可在工作助理的放量计划中调整。')+
    settingsRow('护栏连续完整日','rollout_guard_days',input('rollout_guard_days','type="number" required min="1" max="14"'))+
    settingsRow('每日复核开始时间','rollout_update_time',input('rollout_update_time','type="time" required'),'北京时间。首页或工作助理打开期间自动检查，延迟出数后重新核查。')+
    settingsRow('异动跟进阈值','followup_change_pct','<div class="settings-number">'+input('followup_change_pct','type="number" min="0.001" step="any" required')+'<span>%</span></div>','主指标向不利方向变化达到此比例时，列入跟进。')+
    '<details class="settings-notes"><summary>给 Agent 的业务说明</summary><textarea aria-label="给 Agent 的业务说明" name="instructions" rows="9" maxlength="48000" required>'+esc(p.instructions)+'</textarea></details>';
  const activeAgent=p.agent_path?'公司 Agent · '+p.agent_path:demoMode?'模拟 Agent':experimentFollowupAgent?'已注册的公司 Agent':'内置分析规则';
  const agentFields=(canCheckUpdates?'<p class="agent-effective"><strong>项目助理</strong> 接收排期、需求状态和实验调整建议，登录后确认。 <button type="button" class="outline" data-inbox-settings>管理接入</button></p>':'')+'<p class="agent-effective"><strong>实验跟进</strong> '+esc(activeAgent)+' · '+(record.version?'版本 '+record.version:'初始配置')+'</p>'+settingsRow('公司 Agent 接口','agent_path',input('agent_path','placeholder="/agents/experiment-followup" class="settings-code"'),'填写本站代理的 POST 路径。留空时使用'+(demoMode?'模拟 Agent':experimentFollowupAgent?'已注册的适配器':'内置分析规则')+'。')+
    '<div class="settings-links"><button type="button" class="outline" data-company-prompt>复制给个人 AI</button><button type="button" class="outline" data-company-export>导出公司说明</button>'+
    (browserCompanyProfiles?'':'<a target="_blank" rel="noopener" href="/api/companies?md='+encodeURIComponent(companyId)+'">读取已保存的 Markdown</a>')+'</div><p class="settings-help">复制前可预览公司说明、实验数据和 SID，并选择统计日期范围。</p>'+(canUseWorkAssistant()?'<div class="settings-assistant"><div><strong>工作助理模型</strong><p class="settings-help">管理员连接公司 One API 后，可在工作助理选择模型，生成待办摘要。</p></div><button type="button" class="outline" data-nav="工作助理">打开工作助理</button></div>':'');
  host.innerHTML='<form class="pool settings-sheet" id="company-settings" data-updates="'+canCheckUpdates+'" data-company="'+esc(companyId)+'" data-version="'+record.version+'"><header class="settings-heading"><span class="settings-mark">'+icon('sliders')+'</span><div><h2>'+esc(p.company)+'</h2><p data-settings-scope>'+settingsScope(settingsSection)+'</p></div></header>'+
    '<div class="settings-nav" role="group" aria-label="设置分区">'+tabs+'</div>'+panel('rules',ruleFields+(typeof canViewSchedules==='function'&&canViewSchedules()?'<nav class="setup-shortcuts" aria-label="数据接入"><strong>数据管理</strong><a href="#data/sources">数据源与字段</a><a href="#data/datasets">管理数据集</a><a href="#data/schedules">取数调度</a></nav>':''))+panel('appearance','<h3>界面皮肤</h3><p>选择后立即切换。实验涨跌始终用红色和绿色表示。</p><flow-skin-picker></flow-skin-picker>')+panel('preferences','<flow-preferences></flow-preferences>')+panel('agent',agentFields+(canUseWorkAssistant()?'<section data-im-settings></section>':''))+panel('access',teamPanel()+'<details><summary>查看权限设计示例</summary>'+renderAccessPreview()+'</details>')+(canSeeUsage?panel('usage',activityUsagePane()):'')+(canCheckUpdates?panel('updates',''):'')+
    '<footer class="settings-actions" '+(['appearance','preferences','access','usage','updates'].includes(settingsSection)?'hidden':'')+'><div><span data-settings-state role="status">'+(record.version?'已保存 · 版本 '+record.version:'使用初始配置')+'</span><p class="exp-error" role="alert"></p><small id="agent-test-scope"></small></div><div><button type="button" class="outline" data-settings-discard hidden>撤销修改</button><button type="submit" class="primary" data-settings-save disabled>保存设置</button><button type="submit" class="outline" data-settings-run aria-describedby="agent-test-scope">测试实验分析</button></div></footer></form>';
  const endpoint=host.querySelector('#setting-agent_path'),scopeHint=host.querySelector('#agent-test-scope');
  function describeTest(){
    const path=endpoint.value.trim();
    const destination=path||(experimentFollowupAgent?(demoMode?'模拟 Agent':'已注册的公司 Agent'):'');
    scopeHint.textContent=destination?'试跑将向 '+destination+' 发送业务说明及昨日可共享的需求、分组 SID 和指标，用于实验跟进。':'试跑仅用站内规则核对昨日实验。';
  }
  if(endpoint&&scopeHint){describeTest();endpoint.addEventListener('input',describeTest);}
  if(canCheckUpdates)loadDeployment(host.querySelector('#settings-updates'));
  if(settingsSection==='agent')loadAssistantIm(host.querySelector('[data-im-settings]'));
  if(settingsSection==='access')loadTeamPage();
  if(settingsSection==='usage')loadUsage(host.querySelector('#settings-usage'));
}
function selectSettingsSection(form,key){
  settingsSection=key;
  const scope=form.querySelector('[data-settings-scope]');
  if(scope)scope.textContent=settingsScope(key);
  form.querySelector('.settings-actions').hidden=['appearance','preferences','access','usage','updates'].includes(key);
  for(const panel of form.querySelectorAll('.settings-pane'))panel.hidden=panel.id!=='settings-'+key;
  for(const btn of form.querySelectorAll('[data-settings-section]'))btn.setAttribute('aria-pressed',String(btn.dataset.settingsSection===key));
  if(key==='updates')loadDeployment(form.querySelector('#settings-updates'));
  if(key==='agent')loadAssistantIm(form.querySelector('[data-im-settings]'));
  if(key==='access')loadTeamPage();
  if(key==='usage')loadUsage(form.querySelector('#settings-usage'));
}
function settingsDirty(form){
  const original=savedSettings(companyProfile);
  return [...new FormData(form)].some(([key,value])=>String(original[key]??'')!==value);
}
function updateSettingsState(form){
  const dirty=settingsDirty(form);
  form.dataset.dirty=String(dirty);
  form.querySelector('[data-settings-state]').textContent=dirty?'有未保存的修改':Number(form.dataset.version)?'已保存 · 版本 '+form.dataset.version:'使用初始配置';
  form.querySelector('[data-settings-save]').disabled=!dirty;
  form.querySelector('[data-settings-discard]').hidden=!dirty;
  form.querySelector('[data-settings-run]').textContent=dirty?'保存并试跑':'测试实验分析';
  for(const b of form.querySelectorAll('[data-company-export],[data-company-prompt]')){
    b.disabled=dirty;b.title=dirty?'保存设置后可使用':'';
  }
}
function companyEditor(){
  openDialog(dhead('新建公司空间')+'<form id="company-create"><div class="dbody"><label class="field">公司名称<input name="company" required maxlength="100" autofocus></label><p class="muted">'+(demoMode?'新空间使用模拟实验数据。':'新空间的业务记录从空库开始。')+'创建后可编辑分析规则和 Agent 接口。</p><p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">创建并进入</button></div></form>');
}
async function persistCompanyProfile(id,version,profile){
  let record={id,name:profile.company,markdown:profile.markdown,version:version+1};
  if(browserCompanyProfiles){
    const list=localCompanies(),old=list.find(c=>c.id===id);
    if((old?.version||0)!==version)throw Error('配置已更新，请刷新后再编辑');
    localStorage.setItem(companyStoreKey,JSON.stringify([...list.filter(c=>c.id!==id),record]));
  }else record=await companyRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,version,markdown:profile.markdown})});
  return record;
}
function companyMarkdown(form,p){
  const fields={...p};
  for(const k of ['company','primary_metric','followup_change_pct','business_table','experiment_table','partition_field','sid_field'])if(form.has(k))fields[k]=String(form.get(k)||'').trim();
  const body=String(form.get('instructions')||'').trim();
  if(!body)throw Error('请填写业务说明');
  const lines=p.markdown.slice(4,p.markdown.indexOf('\n---\n')).split('\n').map(l=>{const key=l.split(':',1)[0];return key+': '+fields[key]});
  for(const k of ['rollout_guard_pct','rollout_guard_days','rollout_update_time']){
    if(!form.get(k))continue;
    const line=k+': '+String(form.get(k)).trim(),pos=lines.findIndex(s=>s.startsWith(k+':'));
    if(pos<0)lines.push(line);else lines[pos]=line;
  }
  const path=String(form.get('agent_path')||'').trim();
  const index=lines.findIndex(line=>line.startsWith('agent_path:'));
  if(index!==-1)lines.splice(index,1);
  if(path){validateAgentPath(path);lines.push('agent_path: '+path);}
  const markdown='---\n'+lines.join('\n')+'\n---\n\n'+body+'\n';
  return parseCompanyProfile(markdown);
}
function validateAgentPath(path){
  if(!/^\/[a-zA-Z0-9._~/-]+$/.test(path)||path.startsWith('//')||path.split('/').some(p=>p==='..'||p==='.'))throw Error('请填写本站的接口路径，例如 /agents/experiment-followup');
}
async function callCompanyAgent(context){
  const path=context.workspace.agent_path;
  if(!path)return experimentFollowupAgent(structuredClone(context));
  validateAgentPath(path);
  const response=await fetch(path,{method:'POST',redirect:'error',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(context),signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('接口返回 HTTP '+response.status);
  return response.json();
}
function followupContext(includeComplete=false){
  const date=revDay(reportToday(),-1);
  const sharedRows=rows.filter(r=>r.visibility!=='private');
  return {question:'昨天哪些实验需求需要我跟进？',date,companyId,configVersion:companies.find(c=>c.id===companyId)?.version||0,workspace:companyProfile,evidence:yesterdayEvidence(sharedRows,date,companyProfile),
    completeDayResults:includeComplete?sharedRows.filter(r=>!r.archived&&r.state==='实验中').map(r=>({demandId:r.id,title:r.title,segment:runNumber(r),observations:currentExperimentReadouts(r).filter(o=>o.date&&o.date<=date)})):[]};
}
function downloadCompany(){
  const url=URL.createObjectURL(new Blob([companyProfile.markdown],{type:'text/markdown'}));
  const a=document.createElement('a');a.href=url;a.download=companyProfile.company+'-workspace.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('change',e=>{
  if(e.target.id!=='company-picker')return;
  if(e.target.value==='create'){e.target.value=companyId;companyEditor();}else goCompany(e.target.value);
});
function personalAiPreview(context,period){
  const full=period==='segment';
  const records=full?context.completeDayResults:context.evidence;
  const dates=full?records.flatMap(r=>r.observations.flatMap(o=>[o.start||o.date,o.date]).filter(Boolean)).sort():[context.date];
  const range=dates.length?dates[0]+(dates.at(-1)!==dates[0]?' 至 '+dates.at(-1):''):'暂无完整日数据';
  const count=new Set(records.map(r=>full?r.demandId:r.id)).size;
  const question=full?'基于当前实验段的完整自然日汇总，哪些需求需要跟进？':context.question;
  const prompt=[context.workspace.markdown,'## 分析任务',question,'统计日期 '+range,full?'## 当前段全部完整日':'## 当日实验数据',JSON.stringify(records,null,2)].join('\n\n');
  return {prompt,summary:range+' · '+count+' 个需求 · 公司说明、分组 SID 与指标'};
}
function refreshPersonalAi(form){
  const period=form.elements.period.value;
  const result=personalAiPreview(followupContext(period==='segment'),period);
  form.querySelector('[data-prompt-summary]').textContent=result.summary;
  form.elements.prompt.value=result.prompt;
}
document.addEventListener('change',e=>{
  if(e.target.form?.id==='personal-ai-preview'&&e.target.name==='period')refreshPersonalAi(e.target.form);
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-company-export],[data-company-prompt]');if(!b)return;
  if(b.hasAttribute('data-company-export'))return downloadCompany();
  openDialog(dhead('复制给个人 AI')+'<form id="personal-ai-preview"><div class="dbody"><label class="field">实验数据范围<select name="period"><option value="day">仅昨日</option><option value="segment">当前段全部完整日</option></select></label><p data-prompt-summary aria-live="polite"></p><label class="field">将复制的完整内容<textarea name="prompt" rows="11" readonly></textarea></label></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">复制预览内容</button></div></form>');
  refreshPersonalAi(dialog.querySelector('#personal-ai-preview'));
});
document.addEventListener('submit',async e=>{
  if(e.target.id!=='personal-ai-preview')return;
  e.preventDefault();
  const field=e.target.elements.prompt;
  try{await navigator.clipboard.writeText(field.value);dialog.close();toast('已复制预览内容');}
  catch{field.focus();field.select();toast('请使用系统复制命令复制所选内容');}
});
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-settings-section],[data-settings-discard]');
  if(!button)return;
  const form=button.form;
  if(button.hasAttribute('data-settings-discard')){renderCompanyPage(true);return;}
  const section=button.dataset.settingsSection;
  selectSettingsSection(form,section);
  const hash=section==='rules'?'#company':'#company/'+section;
  if(window.location.hash!==hash)history.pushState(null,'',window.location.pathname+window.location.search+hash);
});
document.addEventListener('input',e=>{
  if(e.target.form?.id==='company-settings'&&e.target.name)updateSettingsState(e.target.form);
});
document.addEventListener('invalid',e=>{
  const form=e.target.form,pane=e.target.closest?.('.settings-pane');
  if(form?.id!=='company-settings'||!pane)return;
  selectSettingsSection(form,pane.id.slice('settings-'.length));
  const disclosure=e.target.closest('details');if(disclosure)disclosure.open=true;
},true);
window.addEventListener('beforeunload',e=>{
  if(document.querySelector('#company-settings[data-dirty="true"]')){e.preventDefault();e.returnValue='';}
});
document.addEventListener('submit',async e=>{
  const form=e.target,create=form.id==='company-create';
  if(!create&&form.id!=='company-settings')return;
  e.preventDefault();
  const run=e.submitter?.hasAttribute('data-settings-run');
  if(form.dataset.busy==='true')return;
  if(!create && !settingsDirty(form)){if(run)await showExperimentFollowup();return;}
  const values=new FormData(form);
  const scope=create?companyTemplate:companyProfile;
  if(create){
    for(const [key,val] of Object.entries(savedSettings(scope)))if(key!=='company')values.set(key,key==='agent_path'?'':val);
  }
  form.dataset.busy='true';
  const controls=[...form.querySelectorAll('input,select,textarea,button')];
  for(const control of controls)control.disabled=true;
  try{
    const id=create?(crypto.randomUUID?.()||activityUuid()):companyId,profile=companyMarkdown(values,scope);
    const version=create?0:Number(form.dataset.version);
    const record=await persistCompanyProfile(id,version,profile);
    if(create){goCompany(id);return;}
    companies=companies.map(c=>c.id===id?record:c);
    companyProfile=profile;form.dataset.dirty='false';companyNavigation();renderCompanyPage(true);
    toast('已保存公司设置');
    if(run)await showExperimentFollowup();
  }catch(error){form.querySelector('.exp-error').textContent=error.message;}
  finally{
    form.dataset.busy='false';
    for(const control of controls)control.disabled=false;
    if(!create&&form.isConnected)updateSettingsState(form);
  }
});
