'use strict';

const savedCollections=['reportHistory','boardViews','assistantItems','feedback'];
const collectionNames=['demands','revenue','tools',...savedCollections];
const legacyKeys={demands:'flowdesk-demand-v1',revenue:'flowdesk-business-report-v1',tools:'flowdesk-tool-links-v1'};
let workspaceState=null, databaseBusy=false;
function canUseWorkAssistant(){return workspaceState?.access?.workAssistant===true;}
function recordKey(collection,row){
  return collection==='revenue'?reportKey(row):String(row.id);
}
// Keep the last unacknowledged mutation key across an explicit retry.
let pendingWorkspaceMutation=null;
async function workspaceRequest(method='GET',body,projection='',reportId=''){
  const payload=body?JSON.stringify(body):undefined;
  // Only measure large changes. Never silently split one atomic bulk edit.
  if(body?.changes?.length>1&&payload.length>8*1024*1024/3&&new Blob([payload]).size>8*1024*1024){
    throw Object.assign(Error('本次修改连同历史明细超过 8 MiB，尚未提交。请减少选择的条数，分批保存。'),{status:413});
  }
  const headers=body?{'Content-Type':'application/json'}:{};
  let mutation;
  if(body?.changes||body?.deliveryUpdate){
    const owner=workspaceState?.access?.preferenceOwner;
    if(pendingWorkspaceMutation?.companyId!==companyId||pendingWorkspaceMutation.owner!==owner||pendingWorkspaceMutation.payload!==payload){
      pendingWorkspaceMutation={companyId,owner,payload,id:activityUuid()};
    }
    mutation=pendingWorkspaceMutation;
    headers['Idempotency-Key']=mutation.id;
  }
  const query=[companyId==='default'?'':'company='+encodeURIComponent(companyId),projection?'view='+encodeURIComponent(projection)+(['home','work','reporting'].includes(projection)?'&series=1':''):'',reportId?'id='+encodeURIComponent(reportId):''].filter(Boolean).join('&');
  const response=await fetch('/api/workspace'+(query?'?'+query:''),{method,cache:'no-store',credentials:'same-origin',
    headers,body:payload});
  const data=await response.json().catch(()=>({error:'未能连接工作台数据库，请检查登录状态或服务器地址。'}));
  if(response.status===403&&pendingWorkspaceMutation===mutation)pendingWorkspaceMutation=null;
  if(!response.ok||data.error)throw Object.assign(Error(data.error||'数据库连接失败'),{status:response.status,code:data.code});
  if(data.seriesFormat===1)FlowHomeSeries.expandWorkspace(data.records.demands);
  if(mutation&&pendingWorkspaceMutation===mutation)pendingWorkspaceMutation=null;
  return data;
}
// Retry only the same edit. Replacing the generated timestamp must reproduce
// the entire unacknowledged row, including all unrelated fields and revisions.
function resumeReportEdit(row,week){
  const pending=pendingWorkspaceMutation;
  if(!pending||pending.companyId!==companyId||pending.owner!==workspaceState?.access?.preferenceOwner)return row;
  const {changes,revision,origin}=JSON.parse(pending.payload);
  if(origin||revision!==workspaceState.revision||changes?.length!==1||changes[0].c!=='demands')return row;
  const saved=changes[0].v;
  if(saved?.id!==row.id)return row;
  let candidate;
  if(week){
    const at=saved.weeklyNotes?.[week]?.updatedAt;
    if(!at)return row;
    candidate={...row,weeklyNotes:{...row.weeklyNotes,[week]:{...row.weeklyNotes[week],updatedAt:at}}};
  }else{
    const log=row.logs.at(-1);
    if(!log?.text.startsWith('填写需求日报 ')||log.at!==row.updated)return row;
    candidate={...row,updated:saved.updated,logs:[...row.logs.slice(0,-1),{...log,at:saved.updated}]};
  }
  return JSON.stringify(candidate)===JSON.stringify(saved)?saved:row;
}
function databaseRecords(collection){return workspaceState.records[collection]||[];}
function browserReportStorage(){
  return demoMode||(typeof browserCompanyProfiles!=='undefined'&&browserCompanyProfiles&&companyId!=='default');
}
function reportStoragePrefix(){
  return 'flowdesk-report-snapshot/'+(demoMode?'demo':'company')+'/'+encodeURIComponent(companyId)+'/';
}
function sameStoredReport(a,b){
  return ['id','mode','start','end','through','scope','markdown','sinceAt','observedThroughAt'].every(key=>a[key]===b[key])&&
    JSON.stringify(a.weekDecisions)===JSON.stringify(b.weekDecisions)&&
    ['kind','start','end'].every(key=>a.comparison?.[key]===b.comparison?.[key]);
}
function rememberReport(record){
  const history=databaseRecords('reportHistory');
  const at=history.findIndex(entry=>entry.id===record.id);
  if(at===-1)workspaceState.records.reportHistory=[...history,record];
  else if(!history[at].markdown&&record.markdown)history[at]=record;
}
let pendingReportIndex=null;
function loadReportIndex(){
  const state=workspaceState;
  if(state.projection!=='work')return Promise.resolve();
  if(pendingReportIndex?.state===state)return pendingReportIndex.promise;
  const before=new Set(databaseRecords('reportHistory').map(row=>row.id));
  const promise=workspaceRequest('GET',undefined,'report-index').then(result=>{
    if(state!==workspaceState)return loadReportIndex();
    if(result.access?.restricted){window.location.reload();throw Error('账号权限已更新');}
    const records=new Map(result.reports.map(row=>[row.id,row]));
    // Preserve a local append that completed while the list request was in flight.
    for(const row of databaseRecords('reportHistory'))if(!before.has(row.id))records.set(row.id,row);
    state.records.reportHistory=[...records.values()];state.projection='reporting';
    if(browserReportStorage())restoreBrowserReportSnapshots();
  }).finally(()=>{if(pendingReportIndex?.state===state)pendingReportIndex=null;});
  pendingReportIndex={state,promise};return promise;
}
async function refreshReportingWorkspace(){
  if(demoMode)return true;
  const original=workspaceState,revision=original.revision;
  const fresh=await workspaceRequest('GET',undefined,'reporting');
  if(fresh.access?.restricted){window.location.reload();return false;}
  if(original!==workspaceState||revision!==workspaceState.revision||databaseBusy)throw Error('工作区刚有修改，请重试');
  workspaceState=fresh;
  if(browserReportStorage())restoreBrowserReportSnapshots();
  updateRowsFromDatabase();
  return true;
}
async function readArchivedReport(id){
  const local=databaseRecords('reportHistory').find(row=>row.id===id);
  if(browserReportStorage()&&local?.markdown)return local;
  const result=await workspaceRequest('GET',undefined,'report',id);
  if(!result.record)throw Error('未找到可见的报告版本');
  const history=databaseRecords('reportHistory'),at=history.findIndex(row=>row.id===id);
  if(at===-1)history.push(result.record);else history[at]=result.record;
  return result.record;
}
function updateReportMark(id,used){
  workspaceState.records.reportHistory=databaseRecords('reportHistory').map(r=>{
    if(r.id!==id)return r;
    const updated={...r};if(used)updated.usedForBriefing=true;else delete updated.usedForBriefing;
    return updated;
  });
}
async function setReportMark(record,used){
  if(browserReportStorage()){
    const key=reportStoragePrefix()+record.id;
    const save=()=>{
      const next=JSON.parse(localStorage.getItem(key)||'null')||{...record};
      if(used)next.usedForBriefing=true;else delete next.usedForBriefing;
      localStorage.setItem(key,JSON.stringify(next));
    };
    if(globalThis.navigator?.locks)await globalThis.navigator.locks.request(key,save);else save();
  }else await workspaceRequest('POST',{markReport:{id:record.id,used}});
  updateReportMark(record.id,used);
}
function restoreBrowserReportSnapshots(){
  const prefix=reportStoragePrefix();
  const history=new Map(databaseRecords('reportHistory').map(r=>[r.id,r]));
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key?.startsWith(prefix))continue;
    const record=JSON.parse(localStorage.getItem(key));
    if(record&&key===prefix+record.id)history.set(record.id,record);
  }
  workspaceState.records.reportHistory=[...history.values()];
}
async function persistReportSnapshot(record){
  if(browserReportStorage()){
    const key=reportStoragePrefix()+record.id;
    const prior=databaseRecords('reportHistory').find(row=>row.id===record.id);
    if(prior&&!prior.markdown)await readArchivedReport(record.id);
    const append=()=>{
      const existing=JSON.parse(localStorage.getItem(key)||'null')||databaseRecords('reportHistory').find(r=>r.id===record.id);
      if(existing&&!sameStoredReport(existing,record))throw Error('历史版本编号冲突，原始版本已保留');
      // One key per immutable version keeps concurrent writes in separate tabs independent.
      if(!existing)localStorage.setItem(key,JSON.stringify(record));
      rememberReport(existing||record);
      return !existing;
    };
    return globalThis.navigator?.locks?globalThis.navigator.locks.request(key,append):append();
  }
  const saved=await workspaceRequest('POST',{appendReport:record});
  rememberReport(saved.record);
  return saved.added;
}
globalThis.addEventListener?.('storage',event=>{
  if(!workspaceState||!browserReportStorage()||!event.key?.startsWith(reportStoragePrefix())||!event.newValue)return;
  const record=JSON.parse(event.newValue);
  if(event.key===reportStoragePrefix()+record.id){
    rememberReport(record);updateReportMark(record.id,record.usedForBriefing===true);
    if(typeof viewingReportHistory!=='undefined'&&viewingReportHistory&&view.nav==='工作报告')renderReportHistory();
  }
});
async function restoreBackupChanges(revision,changes){
  // Large SID arrays travel with their demand. The server stores their
  // pages separately, so only the HTTP envelope limits that transfer.
  const chunks=[];
  let chunk=[],bytes=2,total=0,oversizedEnvelope=false;
  for(const change of changes){
    const size=new Blob([JSON.stringify(change)]).size+1;
    if(size-1>900000)oversizedEnvelope=true;
    if(chunk.length&&bytes+size>950000){chunks.push(chunk);chunk=[];bytes=2;}
    chunk.push(change);bytes+=size;total+=size;
  }
  chunks.push(chunk);
  if(!oversizedEnvelope&&total+128<8*1024*1024)return workspaceRequest('POST',{revision,changes,origin:'backup'});
  const digest=async value=>{
    if(!crypto.subtle)throw Error('导入备份需要安全连接，请使用 HTTPS 或本机端口转发。');
    const sha=await crypto.subtle.digest('SHA-256',await new Blob([value]).arrayBuffer());
    return [...new Uint8Array(sha)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
  };
  const hashes=[];
  for(const [index,part] of chunks.entries()){
    const content=JSON.stringify(part);
    const envelope=JSON.stringify({restore:{id:'0'.repeat(64),action:'part',index,changes:[]}}).length-2;
    if(new Blob([content]).size+envelope>8*1024*1024)throw Error('单条备份记录连同上传信息超过 8 MiB，请检查该记录后重新导入。');
    hashes.push(await digest(content));
  }
  // Each authorized operator uploads their own copy. A paused job cannot
  // expose another operator's parts or block them from starting independently.
  const {preferenceOwner,assignmentRevision}=workspaceState.access||{};
  const id=await digest(JSON.stringify([companyId,revision,hashes,...(preferenceOwner?[preferenceOwner,assignmentRevision]:[])]));
  const send=operation=>workspaceRequest('POST',{restore:{id,...operation}});
  const started=await send({action:'begin',revision,parts:chunks.length});
  if(started.complete)return started;
  const progress=document.querySelector('[data-restore-progress]');
  const expiry=started.expiresAt?'，有效期至 '+new Date(started.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})+'（北京时间）':'';
  const stage='当前账号'+(started.received?'已暂存 '+started.received+' / '+chunks.length+' 包':'')+expiry;
  for(const [index,part] of chunks.entries()){
    if(progress)progress.textContent=stage+' · 正在核对并上传 '+(index+1)+' / '+chunks.length;
    try{await send({action:'part',index,changes:part});}
    catch(error){
      if(error.status)throw error;
      throw Error('上传中断，当前账号已确认 '+Math.max(started.received||0,index)+' / '+chunks.length+' 包'+expiry+'。本次尚未提交。请重新选择同一文件核对并继续。'+error.message);
    }
  }
  if(progress)progress.textContent='正在校验并恢复备份…';
  try{return await send({action:'commit'});}
  catch(error){
    if(error.status)throw error;
    throw Error('尚未收到导入结果。请刷新核对后重选同一文件，已导入的相同记录会保留。'+error.message);
  }
}
async function writeCollections(updates,{restore=false,feedbackReview}={}){
  if(!canUseWorkAssistant()&&Object.hasOwn(updates,'assistantItems'))throw Error('仅超级管理员可操作工作助理');
  if(updates.reportHistory){
    const next=new Map(updates.reportHistory.map(r=>[r.id,r]));
    if(databaseRecords('reportHistory').some(r=>!next.has(r.id)||!sameStoredReport(next.get(r.id),r)))
      throw Error('历史报告只允许追加版本');
  }
  if(demoMode){
    const entries=savedCollections.filter(c=>Object.hasOwn(updates,c));
    if(entries.length){
      const key='flowdesk-demo-library-'+companyId;
      const library=JSON.parse(localStorage.getItem(key)||'{}');
      for(const c of entries){
        if(c==='reportHistory'){
          // Older backups and browser libraries still contain a history array.
          const legacy=new Map((library[c]||[]).map(r=>[r.id,r]));
          for(const record of updates[c]){
            const separate=JSON.parse(localStorage.getItem(reportStoragePrefix()+record.id)||'null');
            const existing=separate||legacy.get(record.id);
            if(existing&&!sameStoredReport(existing,record))throw Error('历史版本编号冲突，原始版本已保留');
            if(!existing)legacy.set(record.id,record);
          }
          library[c]=[...legacy.values()];continue;
        }
        if(JSON.stringify(library[c]||[])!==JSON.stringify(databaseRecords(c)))throw Error('演示记录已在其他页面更新，请刷新后重试。');
        library[c]=updates[c];
      }
      localStorage.setItem(key,JSON.stringify(library));
    }
    Object.assign(workspaceState.records,updates);workspaceState.revision++;return;
  }
  if(workspaceState.projection==='home')throw Error('请先打开所需明细再保存');
  if(databaseBusy)throw new Error('正在保存上一项修改，请稍后重试。');
  const changes=[],experimentChanges=[];let peopleChanged=false;
  for(const [c,records] of Object.entries(updates)){
    const old=new Map(databaseRecords(c).map(r=>[recordKey(c,r),r]));
    for(const v of records){
      const k=recordKey(c,v);
      const previous=old.get(k);
      if(previous!==v&&JSON.stringify(previous)!==JSON.stringify(v)){
        changes.push({c,k,v});
        if(c==='demands'&&typeof experimentInputsChanged==='function'&&experimentInputsChanged(previous,v))experimentChanges.push(k);
        if(c==='demands'&&(!previous||['owner','owners','engineers'].some(field=>JSON.stringify(previous[field])!==JSON.stringify(v[field]))))peopleChanged=true;
      }
      old.delete(k);
    }
    for(const k of old.keys()){
      changes.push({c,k,v:null});
      if(c==='demands')experimentChanges.push(k);
    }
  }
  if(!changes.length)return;
  databaseBusy=true;
  try{
    const versionMap=workspaceState.access?.demandVersions;
    const change=changes.length===1&&changes[0].c==='demands'?changes[0]:null;
    const before=change&&databaseRecords('demands').find(r=>String(r.id)===change.k);
    const version=!restore&&change?.v&&before&&versionMap?.[change.k]&&before.rank===change.v.rank&&!!before.archived===!!change.v.archived?versionMap[change.k]:null;
    const assignmentRevision=peopleChanged?workspaceState.access?.assignmentRevision:undefined;
    const submit=demandVersion=>workspaceRequest('POST',{revision:workspaceState.revision,changes,assignmentRevision,feedbackReview,...(demandVersion?{demandVersion}:{})});
    let result;
    try{
      result=restore&&!browserReportStorage()?await restoreBackupChanges(workspaceState.revision,changes):await submit(version);
    }catch(error){
      if(!version||error.status!==409||!error.message.startsWith('该需求已被更新')||
         JSON.stringify(before.reportReferences)!==JSON.stringify(change.v.reportReferences))throw error;
      const current=await workspaceRequest('GET',undefined,'work');
      const latest=current.records?.demands.find(r=>String(r.id)===change.k);
      const withoutReferences=({reportReferences,...record})=>JSON.stringify(record);
      if(current.access?.restricted||!latest||withoutReferences(before)!==withoutReferences(latest))throw error;
      const currentVersion=current.access?.demandVersions?.[change.k];
      if(!currentVersion)throw error;
      const merged={...change.v};
      if(latest.reportReferences)merged.reportReferences=latest.reportReferences;else delete merged.reportReferences;
      change.v=merged;
      result=await submit(currentVersion);
      updates={...updates,demands:updates.demands.map(r=>String(r.id)===change.k?merged:r)};
    }
    const refreshAfterSave=version&&result.revision!==workspaceState.revision+1;
    // Keep the collection-wide precondition if intervening edits are absent from this snapshot.
    if(!version||result.revision===workspaceState.revision+1)workspaceState.revision=result.revision;
    if(versionMap)for(const edit of changes.filter(edit=>edit.c==='demands')){
      if(edit.v&&!restore)versionMap[edit.k]=result.demandVersion||'r'+result.revision;
      else delete versionMap[edit.k];
    }
    const privacy=workspaceState.access?.demandPrivacy;
    if(privacy?.enabled&&updates.demands){
      const before=new Set(databaseRecords('demands').map(r=>r.id));
      const added=updates.demands.filter(r=>!before.has(r.id)).map(r=>r.id);
      privacy.editableIds=[...new Set([...privacy.editableIds,...added])];
      for(const id of added)privacy.nextId=Math.max(privacy.nextId,id+1);
    }
    if(updates.reportHistory){
      const merged=new Map(databaseRecords('reportHistory').map(r=>[r.id,r]));
      for(const record of updates.reportHistory)if(!merged.has(record.id))merged.set(record.id,record);
      updates={...updates,reportHistory:[...merged.values()]};
    }
    Object.assign(workspaceState.records,updates);
    if(typeof emitExperimentRefresh==='function')for(const demandId of experimentChanges)
      emitExperimentRefresh({company:companyId,demandId,reason:'config'});
    if(refreshAfterSave){
      // The edit has already committed; a failed refresh must never resubmit it.
      try{
        const fresh=await workspaceRequest('GET',undefined,view.nav==='工作报告'?'reporting':'work');
        if(fresh.access?.restricted){window.location.reload();return true;}
        workspaceState=fresh;
        if(browserReportStorage())restoreBrowserReportSnapshots();
        updateRowsFromDatabase();
        return true;
      }catch{
        // A successful retry may have merged other people's follow-ups. Keep
        // that committed row paired with its new version even while offline.
        updateRowsFromDatabase();
        toast('修改已保存，其他需求的更新将在刷新后显示。');
        return true;
      }
    }
  }finally{databaseBusy=false;}
}
function legacyRecords(){
  const records={};
  for(const c of Object.keys(legacyKeys)){
    const value=localStorage.getItem(legacyKeys[c]);
    records[c]=value?(c==='demands'?readDemands(value):JSON.parse(value)):[];
    if(!Array.isArray(records[c]))throw new Error('旧数据格式异常，请保留原浏览器数据。');
  }
  return records;
}
function hasLegacyData(){
  if(companyId!=='default')return false;
  try{return Object.keys(legacyKeys).some(c=>localStorage.getItem(legacyKeys[c])!==null);}catch{return false;}
}
function updateRowsFromDatabase(){
  const records=databaseRecords('demands');
  if(workspaceState.projection!=='home'){
    rows=rankPool(readDemands(JSON.stringify(records)));return;
  }
  rows=rankPool(readDemands(records.map(r=>({...r}))));
  for(const row of rows){
    const packed=row.homeSidSeries;
    if(!packed)continue;
    delete row.homeSidSeries;
    Object.defineProperty(row,'sidDaily',{enumerable:true,configurable:true,get(){
      const value=FlowHomeSeries.unpack(packed);
      Object.defineProperty(this,'sidDaily',{enumerable:true,configurable:true,writable:true,value});
      return value;
    }});
  }
}
let fullWorkspaceLoad=null;
async function loadFullWorkspace(){
  if(workspaceState?.projection!=='home')return;
  if(!fullWorkspaceLoad){
    fullWorkspaceLoad=workspaceRequest('GET',undefined,'work').then(state=>{
      workspaceState=state;
      if(state.access?.restricted){renderMemberWorkspace(state);return;}
      if(browserReportStorage())restoreBrowserReportSnapshots();
      updateRowsFromDatabase();
    }).finally(()=>{fullWorkspaceLoad=null});
  }
  return fullWorkspaceLoad;
}
// Home sorting, searching, selecting and inspecting use its read-only projection.
// Load the authoritative workspace before an action opens an editor, report or other page.
let pendingHomeAction=0;
document.addEventListener('click',async event=>{
  if(workspaceState?.projection!=='home')return;
  const action=event.target.closest('#db-export,[data-project-progress],[data-nav],[data-find-row],[data-find-page],[data-id],[data-home-schedule],[data-rollout],[data-edit-demand],[data-switch-sid],[data-experiment-settings],[data-experiment-link],[data-glance-create],[data-daily-add],[data-history-day],[data-migrate],[data-assistant-remind],[data-edit-reference]');
  if(!action||action.dataset.nav==='首页')return;
  event.preventDefault();event.stopImmediatePropagation();
  const sequence=++pendingHomeAction,route=window.location.hash;
  try{
    await loadFullWorkspace();
    if(sequence===pendingHomeAction&&route===window.location.hash&&!workspaceState.access?.restricted&&action.isConnected)action.click();
  }catch(error){toast('加载工作台明细失败，点击可重试。'+error.message);}
},true);
async function startWorkspace(){
  try{
    await loadCompanyProfile();
    await readCompanyDirectory();
    workspaceState=demoMode?await loadHiveDemo():await workspaceRequest('GET',undefined,view.nav==='首页'?'home':view.nav==='工作报告'?'reporting':'work');
    if(workspaceState.access?.restricted){renderMemberWorkspace(workspaceState);return;}
    if(demoMode){
      let workAssistant=false,viewer=null,preferenceOwner='';
      try{
        const response=await fetch('/api/account?company='+encodeURIComponent(companyId),{cache:'no-store'});
        if(response.ok){const account=await response.json();workAssistant=account.workAssistant===true;viewer=account.viewer;preferenceOwner=JSON.stringify([account.issuer,account.subject]);}
        else if(response.status===401)preferenceOwner='guest';
      }catch{}
      workspaceState.access={...workspaceState.access,workAssistant,preferenceOwner,viewer:viewer||{name:'演示访客',roles:['模拟演练']}};
      const saved=JSON.parse(localStorage.getItem('flowdesk-demo-library-'+companyId)||'{}');
      if(canUseWorkAssistant()&&!Array.isArray(saved.assistantItems)){
        const sample=workspaceState.records.demands.find(row=>row.state==='实验中'&&row.metricGroups?.length);
        if(sample){
          const at=new Date().toISOString();
          saved.assistantItems=[{id:rolloutKey(sample),kind:'rollout',demandId:sample.id,segment:runNumber(sample),
            date:revDay(reportToday(),1),target:40,guard:{metric:'cpa',direction:'up',threshold:10,days:2},history:[],createdAt:at,updatedAt:at,configuredAt:at}];
          localStorage.setItem('flowdesk-demo-library-'+companyId,JSON.stringify(saved));
        }
      }
      for(const c of savedCollections)workspaceState.records[c]=(c!=='assistantItems'||canUseWorkAssistant())&&Array.isArray(saved[c])?saved[c]:[];
      const notice=document.querySelector('#demo-notice');
      notice.hidden=false;
      notice.innerHTML='<details class="demo-context"><summary>模拟 Hive + Agent</summary><div><span>分区 '+esc(hiveFixture.asOf)+' · 报告历史、Hive 数据集定义、看板配置'+(canUseWorkAssistant()?'、助理提醒':'')+'和会议反馈保存在此浏览器，业务数据刷新后重置</span> <button class="outline" data-hive-partition>查看模拟分区</button> <a href="/">退出演练</a></div></details>';
      document.querySelector('main footer').textContent='模拟数据 · 刷新可恢复初始分区';
    }
    if(browserReportStorage())restoreBrowserReportSnapshots();
    updateRowsFromDatabase();
    restoreDemandPreferences(workspaceState.access?.preferenceOwner);
    globalThis.ProjectInbox?.start();
    if(view.nav==='实验数据')restoreExperimentRoute();
    render();
    document.querySelector('#app').hidden=false;
    document.querySelector('#db-loading').hidden=true;
    document.querySelector('#db-legacy').hidden=demoMode||!hasLegacyData();
  }catch(e){
    document.querySelector('#db-message').textContent=e.message;
    document.querySelector('#my-account-id').hidden=e.status!==403;
    document.querySelector('#db-retry').hidden=false;
  }
}
async function exportDatabase(){
  const state=browserReportStorage()?workspaceState:await workspaceRequest();
  if(state.access?.restricted)throw Error('账号权限已更新，请刷新后重试');
  const backup={schemaVersion:1,records:state.records,hiveDatasets:await exportHiveDefinitions()};
  const url=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='流策工作台-'+reportToday()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function mergeBackup(records,restoreCatalog){
  if(databaseBusy)throw Error('正在保存上一项修改，请稍后重试。');
  const original=workspaceState,revision=original.revision,company=companyId;
  const changed=()=>databaseBusy||workspaceState!==original||original.revision!==revision||company!==companyId;
  let verifyOnly;
  if(Array.isArray(records?.reportHistory)&&['work','reporting'].includes(workspaceState.projection)){
    const current=await workspaceRequest();
    if(changed()||current.access?.restricted||current.access?.preferenceOwner!==original.access?.preferenceOwner)
      throw Error('工作区已更新，请刷新后重新导入');
    // A previous commit may have succeeded without its response arriving.
    // A newer revision permits only a read-only check of the entire backup.
    if(current.revision!==revision){
      if(restoreCatalog)throw Error('工作区已更新，请刷新后重新导入');
      verifyOnly=current;
    }else{
      workspaceState.records.reportHistory=current.records.reportHistory;
      workspaceState.projection='reporting';
    }
  }
  const merged={};
  for(const c of collectionNames){
    if(savedCollections.includes(c)&&records?.[c]===undefined)continue;
    if(c==='assistantItems'&&!canUseWorkAssistant()&&Array.isArray(records?.[c])&&!records[c].length)continue;
    if(!Array.isArray(records?.[c]))throw new Error('备份缺少数据集 '+c);
    const seen=new Map(((verifyOnly||original).records[c]||[]).map(r=>[recordKey(c,r),r]));
    const incoming=c==='demands'?readDemands(JSON.stringify(records[c])):records[c];
    for(const row of incoming){
      const key=recordKey(c,row),current=seen.get(key);
      if(verifyOnly&&!current)throw Error('工作区已更新，请刷新后重新导入');
      if(c==='reportHistory'&&current&&sameStoredReport(current,row))continue;
      if(current && JSON.stringify(current)!==JSON.stringify(row))throw new Error('记录编号或经营明细冲突（'+c+' / '+key+'）。整批未导入，数据库已有记录已保留。');
      seen.set(key,row);
    }
    merged[c]=[...seen.values()];
  }
  if(verifyOnly){
    workspaceState=verifyOnly;
    updateRowsFromDatabase();render();toast('已核对，备份记录均已存在');return;
  }
  if(restoreCatalog){
    await restoreCatalog();
    // Diffing a stale merged list against a newer workspace would delete concurrent additions.
    if(changed())throw Error('Hive 数据集已恢复，工作区刚有修改，业务数据尚未导入。请刷新后重新导入。');
  }
  await writeCollections(merged,{restore:true});
  updateRowsFromDatabase();render();toast('导入完成');
}
function databaseControls(){
  return '<section class="pool db-tools"><h2>业务数据导入与导出</h2><p>JSON 仅包含当前公司内你可见的需求、会议反馈、实验分段与历史、经营日报、自定义工具、报告历史、Hive 数据集定义、看板配置'+(canUseWorkAssistant()?'和助理提醒':'')+'。导入时检查重复记录。私密需求导入新库后归导入账号。</p><details class="settings-notes"><summary>整库备份与恢复</summary><p>项目手记、固定的文档旧版、跨期关系、分析回执、个人复核和结项订正记录需要整库备份。成员授权、公司配置和操作记录也须随库保存。自托管部署可用 SQLite 在线备份。托管部署需通过平台备份 D1。恢复时先在独立数据库核对成员、私密归属和审计记录。</p></details><div>'+
    '<span role="status" data-restore-progress></span><button class="outline" id="db-export">导出当前可见业务数据</button><label class="outline">导入业务数据<input id="db-file" type="file" accept=".json,application/json"></label>'+
    (hasLegacyData()?'<button class="outline" data-migrate>导入此浏览器旧数据</button>':'')+
    '<a href="https://github.com/Rexhu002/flux-demand/releases/latest/download/flowdesk.tar.gz" class="outline">下载公司稳定版</a><a href="/download/flowdesk.tar.gz" download class="outline">下载当前实例版本</a></div></section>';
}
document.addEventListener('click',async e=>{
  if(e.target.id==='db-retry'){await startWorkspace();return;}
  if(e.target.id==='db-export'){try{await exportDatabase();}catch(error){toast(error.message);}return;}
  if(e.target.closest('[data-migrate]')){
    try{await mergeBackup(legacyRecords());document.querySelector('#db-legacy').hidden=true;}
    catch(error){alert(error.message);}
  }
});
document.addEventListener('change',async e=>{
  if(e.target.id!=='db-file'||!e.target.files[0])return;
  try{
    const data=JSON.parse(await e.target.files[0].text());
    if(data.schemaVersion!==1)throw new Error('不支持该备份版本。');
    if(data.hiveDatasets!==undefined&&!Array.isArray(data.hiveDatasets))throw Error('Hive 备份格式无效');
    if(data.hiveDatasets?.length){openHiveImport(data.hiveDatasets,data.records);return;}
    await mergeBackup(data.records);
  }catch(error){const status=document.querySelector('[data-restore-progress]');if(status)status.textContent=error.message;alert(error.message);}finally{e.target.value='';}
});
