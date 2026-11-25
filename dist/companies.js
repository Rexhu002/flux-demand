'use strict';

const browserCompanyProfiles=demoMode;
const companyId=new URLSearchParams(window.location?.search||'').get('company')||'default';
const companyStoreKey='flowdesk-company-profiles-'+(demoMode?'rehearsal':'local');
let companyTemplate,companies=[];
function localCompanies(){
  return JSON.parse(localStorage.getItem(companyStoreKey)||'[]');
}
async function companyRequest(options){
  const response=await fetch('/api/companies',{cache:'no-store',...options});
  const value=await response.json();
  if(!response.ok)throw Error(value.error||'公司设置暂时不可用');
  return value;
}
async function readCompanyDirectory(){
  companyTemplate=companyProfile;
  companies=browserCompanyProfiles?localCompanies():(await companyRequest()).companies;
  if(!companies.some(c=>c.id==='default'))companies.unshift({id:'default',name:companyTemplate.company,markdown:companyTemplate.markdown,version:0});
  const selected=companies.find(c=>c.id===companyId);
  if(!selected)throw Error('未找到该公司空间，请从工作台首页选择公司。');
  companyProfile=parseCompanyProfile(selected.markdown);
}
function goCompany(id){
  const url=new URL(window.location.href);
  if(id==='default')url.searchParams.delete('company');else url.searchParams.set('company',id);
  url.hash='company';window.location.assign(url.href);
}
function companyNavigation(){
  const label=$('#company-picker');
  label.innerHTML=companies.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===companyId?'selected':'')+'>'+esc(c.name)+'</option>').join('')+'<option value="create">＋ 新建公司空间</option>';
}
function showCompanyProfile(){
  view.nav='公司与 Agent';
  history.replaceState(null,'',window.location.pathname+window.location.search+'#company');
  render();
}
function renderCompanyPage(){
  const p=companyProfile,record=companies.find(c=>c.id===companyId);
  const body=p.markdown.split(/^---\s*$/m).slice(2).join('---').trim();
  const status=p.agent_path?'公司 Agent 已配置':demoMode?'模拟 Agent 已连接':experimentFollowupAgent?'公司 Agent 已连接':'内置规则可用';
  $('#company-space').innerHTML='<section class="company-grid"><article class="pool company-panel"><header><div><small>当前公司</small><h2>'+esc(p.company)+'</h2></div><button class="outline" data-company-edit>编辑配置</button></header>'+
    '<dl class="company-facts"><div><dt>实验主指标</dt><dd>'+esc(p.metricLabel)+'</dd></div><div><dt>异动跟进阈值</dt><dd>'+p.threshold+'%</dd></div><div><dt>统计时区</dt><dd>北京时间</dd></div></dl>'+
    '<h3>给 Agent 的业务说明</h3><div class="company-prose">'+body.split(/\n\s*\n/).map(t=>t.split('\n').map(l=>/^#/.test(l)?'<b>'+esc(l.replace(/^#+\s*/,''))+'</b>':esc(l)).join('<br>')).map(t=>'<p>'+t+'</p>').join('')+'</div>'+
    '<details><summary>查看数据表与字段</summary><dl class="company-mapping">'+[['经营日表',p.business_table],['实验日表',p.experiment_table],['日期分区',p.partition_field],['流量组字段',p.sid_field]].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl></details>'+
    '<footer><button class="outline" data-company-export>导出公司说明</button><span>'+ (record.version?'配置版本 '+record.version:'初始配置')+'</span></footer></article>'+
    '<aside class="pool company-panel company-run"><h2>调用 Agent</h2><p>'+status+'</p><h3>昨天哪些实验需求需要跟进？</h3><p>按 '+esc(p.company)+' 的'+esc(p.metricLabel)+'口径，核对昨日各实验组的 SID、分区和指标变化。</p>'+
    '<button class="primary" data-followup>运行昨日实验跟进</button><button class="outline" data-company-prompt>复制给个人 AI</button><p class="muted">复制内容包含当前公司的规则和昨日实验数据。</p>'+
    (browserCompanyProfiles?'':'<details><summary>公司 Agent 接入</summary><p>Agent 可读取当前版本的 Markdown。在「编辑配置」填写同源 POST 接口即可接收 question、date、workspace、evidence；返回带 summary 字段的 JSON。</p><a href="/api/companies?md='+encodeURIComponent(companyId)+'" target="_blank" rel="noopener">打开 Agent 读取地址</a></details>')+'</aside></section>';
}

function companyEditor(create=false){
  const p=create?companyTemplate:companyProfile;
  const body=p.markdown.replace(/^---\n[\s\S]*?\n---\n/,'').trim();
  const field=(name,label,value,attrs='')=>'<label class="field">'+label+'<input name="'+name+'" value="'+esc(value)+'" required '+attrs+'></label>';
  openDialog(dhead(create?'新建公司空间':'编辑公司配置')+'<form id="company-form" data-create="'+create+'"><div class="dbody">'+
    field('company','公司名称',create?'':p.company,'maxlength="100"')+
    '<div class="formgrid"><label class="field">实验主指标<select name="primary_metric">'+groupMetrics.map(([label,key])=>'<option value="'+key+'" '+(key===p.primary_metric?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>'+
    field('followup_change_pct','异动跟进阈值（%）',p.threshold,'type="number" min="0.001" step="any"')+'</div>'+
    '<label class="field">给 Agent 的业务说明<textarea name="instructions" rows="8" maxlength="48000" required>'+esc(body)+'</textarea></label>'+
    '<label class="field">公司 Agent 接口（选填）<input name="agent_path" value="'+esc(create?'':p.agent_path||'')+'" placeholder="/agents/experiment-followup"><small>填写本部署反向代理的 POST 路径。留空时使用'+(demoMode?'模拟 Agent':'已注册适配器或内置规则')+'。</small></label>'+
    '<details class="company-fields"><summary>数据表与字段</summary><div class="formgrid">'+[['business_table','经营日表'],['experiment_table','实验日表'],['partition_field','日期分区'],['sid_field','流量组字段']].map(([key,label])=>field(key,label,p[key],'maxlength="200"')).join('')+'</div></details>'+
    '<p class="muted">'+(browserCompanyProfiles?'公司配置保存在当前浏览器。': '本部署的成员共享公司空间与已保存配置。')+(create?(demoMode?'演练空间使用同一批模拟实验。':'新空间的业务记录从空库开始。'):'')+'</p><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">'+(create?'创建并进入':'保存配置')+'</button></div></form>');
}
function companyMarkdown(form,p){
  const fields={...p};
  for(const k of ['company','primary_metric','followup_change_pct','business_table','experiment_table','partition_field','sid_field'])fields[k]=String(form.get(k)||'').trim();
  const body=String(form.get('instructions')||'').trim();
  if(!body)throw Error('请填写业务说明');
  const lines=p.markdown.slice(4,p.markdown.indexOf('\n---\n')).split('\n').map(l=>{const key=l.split(':',1)[0];return key+': '+fields[key]});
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
  const response=await fetch(path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(context),signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('接口返回 HTTP '+response.status);
  return response.json();
}
function followupContext(){
  const date=revDay(reportToday(),-1);
  return {question:'昨天哪些实验需求需要我跟进？',date,companyId,configVersion:companies.find(c=>c.id===companyId)?.version||0,workspace:companyProfile,evidence:yesterdayEvidence(rows,date,companyProfile)};
}
function downloadCompany(){
  const url=URL.createObjectURL(new Blob([companyProfile.markdown],{type:'text/markdown'}));
  const a=document.createElement('a');a.href=url;a.download=companyProfile.company+'-workspace.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
document.addEventListener('change',e=>{
  if(e.target.id!=='company-picker')return;
  if(e.target.value==='create'){e.target.value=companyId;companyEditor(true);}else goCompany(e.target.value);
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-company-edit],[data-company-export],[data-company-prompt]');if(!b)return;
  if(b.hasAttribute('data-company-edit'))return companyEditor();
  if(b.hasAttribute('data-company-export'))return downloadCompany();
  const {question,date,workspace,evidence}=followupContext();
  const prompt=[workspace.markdown,'## 分析任务',question,'统计日 '+date,'## 当日实验数据',JSON.stringify(evidence,null,2)].join('\n\n');
  try{await navigator.clipboard.writeText(prompt);toast('已复制公司说明、问题和当日数据');}
  catch{openDialog(dhead('复制给个人 AI')+'<div class="dbody"><label class="field">选择并复制以下内容<textarea rows="14" readonly>'+esc(prompt)+'</textarea></label></div>');dialog.querySelector('textarea').select();}
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='company-form')return;
  e.preventDefault();
  const save=form.querySelector('[type=submit]');if(save.disabled)return;save.disabled=true;
  try{
    const create=form.dataset.create==='true',id=create?crypto.randomUUID():companyId;
    const profile=companyMarkdown(new FormData(form),create?companyTemplate:companyProfile);
    const version=create?0:companies.find(c=>c.id===id).version;
    let record={id,name:profile.company,markdown:profile.markdown,version:version+1};
    if(browserCompanyProfiles){
      const list=localCompanies(),old=list.find(c=>c.id===id);
      if((old?.version||0)!==version)throw Error('配置已更新，请刷新后再编辑');
      localStorage.setItem(companyStoreKey,JSON.stringify([...list.filter(c=>c.id!==id),record]));
    }else record=await companyRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,version,markdown:profile.markdown})});
    if(create){goCompany(id);return;}
    companies=companies.map(c=>c.id===id?record:c);
    companyProfile=profile;dialog.close();render();toast('已保存，本公司的下次分析将使用新配置');
  }catch(error){form.querySelector('.exp-error').textContent=error.message;}
  finally{save.disabled=false;}
});
