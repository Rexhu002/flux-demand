'use strict';
function updatePane(snapshot,notice='',busy=false){
  const base=snapshot?.baseline,last=snapshot?.last,r=last?.report;
  const status=r?(r.behindBy?'有 '+r.behindBy+' 个新提交':'已与上游对齐'):base?'尚未检查':snapshot?'基准待确认':'正在读取版本';
  const code=sha=>sha?'<code title="'+esc(sha)+'">'+esc(sha.slice(0,8))+'</code>':'—';
  const stamp=last?new Date(last.at).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
  const action=(id,label,disabled=false)=>'<button type="button" class="'+(id==='check'?'primary':'outline')+'" data-update="'+id+'" '+(busy||disabled?'disabled':'')+'>'+label+'</button>';
  return '<div class="update-pane"><div class="update-heading"><div><h3>部署版本</h3><p>与 Rexhu002/flux-demand 的 stable 稳定分支比较</p></div><strong class="update-status">'+esc(status)+'</strong></div>'+
    '<dl class="update-versions"><div><dt>上游基准</dt><dd>'+code(base)+'</dd></div>'+(snapshot?.companyBuild?'<div><dt>公司构建</dt><dd>'+esc(snapshot.companyBuild)+'</dd></div>':'')+'<div><dt>上次比较的上游版本</dt><dd>'+code(r?.upstream)+'</dd></div><div><dt>'+(last?.source==='agent'?'报告导入时间':'上次检查时间')+'</dt><dd>'+esc(stamp)+'</dd></div></dl>'+
    (snapshot&&!base?'<p>请让公司 Agent 核对最近验收的源码包，在部署目录恢复 BASELINE 并重启服务。</p>':'')+
    '<div class="update-actions">'+action('check',busy?'处理中…':'检查更新',!base)+action('prompt','复制 Agent 指令',!snapshot)+action('import','导入检查结果',!base)+
    '<input type="file" accept=".json,application/json" data-update-file hidden></div><p class="settings-help">通过当前浏览器连接 GitHub。内网可导入公司 Agent 生成的 JSON 报告。</p>'+
    '<p class="update-notice" role="status">'+esc(notice)+'</p>'+
    (r?'<div class="update-detail"><p>目标提交兼容性 CI · '+(r.ci?'<a target="_blank" rel="noopener noreferrer" href="https://github.com/Rexhu002/flux-demand/actions/runs/'+Number(r.ci.runId)+'">'+esc(r.ci.state==='success'?'通过':r.ci.state)+'</a>':'未取得结果')+'</p>'+(r.behindBy?'<h4>提交摘要</h4><ul>'+r.commits.slice(-5).reverse().map(c=>'<li>'+esc(c)+'</li>').join('')+'</ul>'+
    '<a href="https://github.com/Rexhu002/flux-demand/compare/'+r.baseline+'...'+r.upstream+'" target="_blank" rel="noopener noreferrer">查看上游完整差异 ↗</a>':'')+
    '<details><summary>变更文件 · '+r.changedFiles.length+(r.filesComplete?'':'（部分）')+'</summary>'+updatePaths(r.changedFiles)+'</details>'+
    '<details><summary>与公司补丁重合 · '+(r.patchOverlap===null?'未比对':r.patchOverlap.length+(r.filesComplete?'':'（部分）'))+'</summary>'+
    (r.patchOverlap===null?'<p>让 Agent 带上 integration.patch 运行检查，然后导入结果。</p>':updatePaths(r.patchOverlap))+'</details></div>':'')+
    (snapshot?.policy?'<h4>当前公司策略 v'+esc(snapshot.policy.apiVersion)+'</h4><p>文件 SHA-256 <code>'+esc(snapshot.policy.sha256)+'</code></p><p>加载于 '+esc(snapshot.policy.loadedAt)+' · '+esc(snapshot.policy.hooks.join('、')||'仅配置名单')+'</p>':'')+
    (snapshot?.feeds?'<h4>公司数据同步</h4>'+['revenue','experiments'].map(feed=>{
      const row=snapshot.feeds.find(item=>item.feed===feed);
      return '<p>'+ (feed==='revenue'?'经营收入':'实验 SID 明细')+' · '+(row?'最近成功分区 '+esc(row.last_partition||'暂无')+' · '+(row.last_error?'最近失败 · '+esc(row.last_error):'最近成功')+' · '+esc(new Date(row.last_attempt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}))+' · 累计失败 '+esc(row.failed_batches)+' 批':'尚未收到数据')+'</p>';
    }).join(''):'')+
    '</div>';
}
function updatePaths(paths){
  return paths.length?'<ul>'+paths.map(path=>'<li><code>'+esc(path)+'</code></li>').join('')+'</ul>':'<p>无</p>';
}
async function deploymentRequest(options){
  const res=await fetch('/api/deployment?company='+encodeURIComponent(companyId),{cache:'no-store',...options});
  let data;try{data=await res.json();}catch{throw Error('当前服务未返回版本信息，请核对部署包并重试。');}
  if(!res.ok)throw Error(data.error||'检查结果暂时无法读取');
  return data;
}
async function publicUpdateJson(path){
  const res=await fetch('https://api.github.com/repos/Rexhu002/flux-demand/'+path,{
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(12000)
  });
  if(!res.ok)throw Error('GitHub 返回 '+res.status);
  return res.json();
}
async function browserUpdateReport(base){
  const {sha}=await publicUpdateJson('commits/stable');
  if(typeof sha!=='string'||!/^[a-f0-9]{40}$/.test(sha))throw Error('上游版本无效');
  let ci=null;
  try{
    const runs=await publicUpdateJson('actions/workflows/compatibility.yml/runs?branch=main&head_sha='+sha+'&per_page=20');
    const run=runs.workflow_runs?.find(r=>r.head_sha===sha&&['workflow_dispatch','push'].includes(r.event));
    if(Number.isSafeInteger(run?.id))ci={runId:run.id,state:run.conclusion||run.status};
  }catch{/* Offline checks can still compare the pinned stable commit. */}
  if(sha===base)return {ci,baseline:base,upstream:sha,behindBy:0,commits:[],commitsComplete:true,changedFiles:[],filesComplete:true,patchOverlap:null};
  const result=FlowUpdateCompare(await publicUpdateJson('compare/'+base+'...'+sha),base);
  return {ci,baseline:base,upstream:sha,behindBy:result.count,commits:result.commits,commitsComplete:result.count===result.commits.length,
    changedFiles:[...new Set(result.files)].sort(),filesComplete:result.filesComplete,patchOverlap:null};
}
function deploymentPrompt(base){
  return '请按流策源码 scripts/公司更新检查.md 做一次只读更新检查。'+(base?'当前服务基准是 '+base+'。':'请先从最近验收的部署包确认基准并恢复 BASELINE。')+
    '核对上游 Rexhu002/flux-demand 的 stable；虚拟机不能出网时使用 WebFetch 或内网镜像。如果存在 integration.patch，请一起比对。'+
    '请把 scripts/check-upstream.mjs 的标准输出原样保存为 flowdesk-update.json，供我在「设置 → 版本更新」导入，并用中文总结新功能和需要复测的地方。';
}
function showDeployment(pane,snapshot,notice=''){
  pane.snapshot=snapshot;
  pane.innerHTML=updatePane(snapshot,notice);
  const tab=pane.closest('form')?.querySelector('[data-settings-section="updates"]');
  const count=snapshot.last?.report.behindBy||0;
  if(tab)tab.textContent=count?'版本更新 · '+count:'版本更新';
}
async function loadDeployment(pane){
  if(!pane||pane.dataset.loading==='true')return;
  pane.dataset.loading='true';
  pane.innerHTML=updatePane(null);
  try{showDeployment(pane,await deploymentRequest());}
  catch(error){pane.innerHTML='<p role="alert">'+esc(error.message)+'</p><button type="button" class="outline" data-update="retry">重新读取</button>';}
  finally{pane.dataset.loading='false';}
}
async function saveDeploymentCheck(pane,source,makeReport){
  if(pane.dataset.loading==='true')return;
  pane.dataset.loading='true';
  pane.innerHTML=updatePane(pane.snapshot,source==='browser'?'正在查询 GitHub…':'正在核对报告…',true);
  try{
    const report=await makeReport();
    const saved=await deploymentRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source,report})});
    showDeployment(pane,saved,source==='agent'?'报告已导入':'检查完成');
  }catch(error){
    pane.innerHTML=updatePane(pane.snapshot,error.message+(source==='browser'?'。可以复制 Agent 指令，在内网检查后导入结果。':''));
  }finally{pane.dataset.loading='false';}
}
document.addEventListener('click',async event=>{
  const btn=event.target.closest('[data-update]');
  if(!btn)return;
  const pane=btn.closest('#settings-updates'),base=pane?.snapshot?.baseline;
  if(!pane)return;
  switch(btn.dataset.update){
    case 'retry':return loadDeployment(pane);
    case 'import':return pane.querySelector('[data-update-file]').click();
    case 'check':return saveDeploymentCheck(pane,'browser',()=>browserUpdateReport(base));
    case 'prompt':{
      const prompt=deploymentPrompt(base);
      try{await navigator.clipboard.writeText(prompt);pane.querySelector('.update-notice').textContent='已复制，可粘贴到公司 Agent。';}
      catch{openDialog(dhead('复制 Agent 指令')+'<div class="dbody"><textarea rows="8" readonly style="width:100%">'+esc(prompt)+'</textarea></div>');dialog.querySelector('textarea').select();}
    }
  }
});
document.addEventListener('change',event=>{
  const input=event.target;
  if(!input.matches?.('[data-update-file]')||!input.files[0])return;
  const file=input.files[0];
  saveDeploymentCheck(input.closest('#settings-updates'),'agent',async()=>{
    if(file.size>2*1024*1024)throw Error('请选择小于 2 MiB 的 JSON 报告');
    try{return JSON.parse(await file.text());}catch{throw Error('文件无法读取，请导入检查脚本输出的 JSON 报告');}
  });
});
