'use strict';

const savedCollections=['reportHistory','boardViews','assistantItems'];
const collectionNames=['demands','revenue','tools',...savedCollections];
const legacyKeys={demands:'flowdesk-demand-v1',revenue:'flowdesk-business-report-v1',tools:'flowdesk-tool-links-v1'};
let workspaceState=null, databaseBusy=false;
function recordKey(collection,row){
  return collection==='revenue'?JSON.stringify([row.date,row.scene]):String(row.id);
}
async function workspaceRequest(method='GET',body){
  const response=await fetch('/api/workspace'+(companyId==='default'?'':'?company='+encodeURIComponent(companyId)),{method,cache:'no-store',credentials:'same-origin',
    headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const data=await response.json().catch(()=>({error:'未能连接工作台数据库，请检查登录状态或服务器地址。'}));
  if(!response.ok||data.error)throw new Error(data.error||'数据库连接失败');
  return data;
}
function databaseRecords(collection){return workspaceState.records[collection]||[];}
async function writeCollections(updates){
  if(demoMode){
    const entries=savedCollections.filter(c=>Object.hasOwn(updates,c));
    if(entries.length){
      const key='flowdesk-demo-library-'+companyId;
      const library=JSON.parse(localStorage.getItem(key)||'{}');
      for(const c of entries){
        if(JSON.stringify(library[c]||[])!==JSON.stringify(databaseRecords(c)))throw Error('演示记录已在其他页面更新，请刷新后重试。');
        library[c]=updates[c];
      }
      localStorage.setItem(key,JSON.stringify(library));
    }
    Object.assign(workspaceState.records,updates);workspaceState.revision++;return;
  }
  if(databaseBusy)throw new Error('正在保存上一项修改，请稍后重试。');
  const changes=[];
  for(const [c,records] of Object.entries(updates)){
    const old=new Map(databaseRecords(c).map(r=>[recordKey(c,r),r]));
    for(const v of records){
      const k=recordKey(c,v);
      if(JSON.stringify(old.get(k))!==JSON.stringify(v))changes.push({c,k,v});
      old.delete(k);
    }
    for(const k of old.keys())changes.push({c,k,v:null});
  }
  if(!changes.length)return;
  databaseBusy=true;
  try{
    const result=await workspaceRequest('POST',{revision:workspaceState.revision,changes});
    workspaceState.revision=result.revision;
    Object.assign(workspaceState.records,updates);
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
function updateRowsFromDatabase(){rows=rankPool(readDemands(JSON.stringify(databaseRecords('demands'))));}
async function startWorkspace(){
  try{
    await loadCompanyProfile();
    await readCompanyDirectory();
    workspaceState=demoMode?await loadHiveDemo():await workspaceRequest();
    if(demoMode){
      const saved=JSON.parse(localStorage.getItem('flowdesk-demo-library-'+companyId)||'{}');
      for(const c of savedCollections)workspaceState.records[c]=Array.isArray(saved[c])?saved[c]:[];
      const notice=document.querySelector('#demo-notice');
      notice.hidden=false;
      notice.innerHTML='<details class="demo-context"><summary>模拟 Hive + Agent</summary><div><span>分区 '+esc(hiveFixture.asOf)+' · 报告历史、看板配置和助理提醒保存在此浏览器，业务数据刷新后重置</span> <button class="outline" data-hive-partition>查看模拟分区</button> <a href="/">退出演练</a></div></details>';
      document.querySelector('main footer').textContent='模拟数据 · 刷新可恢复初始分区';
    }
    updateRowsFromDatabase();
    render();
    document.querySelector('#app').hidden=false;
    document.querySelector('#db-loading').hidden=true;
    document.querySelector('#db-legacy').hidden=demoMode||!hasLegacyData();
  }catch(e){
    document.querySelector('#db-message').textContent=e.message;
    document.querySelector('#db-retry').hidden=false;
  }
}
function exportDatabase(){
  const backup={schemaVersion:1,records:workspaceState.records};
  const url=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='流策工作台-'+reportToday()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function mergeBackup(records){
  const merged={};
  for(const c of collectionNames){
    if(savedCollections.includes(c)&&records?.[c]===undefined)continue;
    if(!Array.isArray(records?.[c]))throw new Error('备份缺少数据集 '+c);
    const seen=new Map(databaseRecords(c).map(r=>[recordKey(c,r),r]));
    const incoming=c==='demands'?readDemands(JSON.stringify(records[c])):records[c];
    for(const row of incoming){
      const key=recordKey(c,row),current=seen.get(key);
      if(current && JSON.stringify(current)!==JSON.stringify(row))throw new Error('编号或日期场景冲突（'+c+' / '+key+'）。整批未导入，数据库已有记录已保留。');
      seen.set(key,row);
    }
    merged[c]=[...seen.values()];
  }
  await writeCollections(merged);
  updateRowsFromDatabase();render();toast('导入完成');
}
function databaseControls(){
  return '<section class="pool db-tools"><h2>数据库与迁移</h2><p>备份包含需求、实验分段与历史、经营日报、自定义工具、报告历史、看板配置和助理提醒。导入时会检查重复记录。</p><div>'+
    '<button class="outline" id="db-export">导出数据库备份</button><label class="outline">导入备份<input id="db-file" type="file" accept=".json,application/json"></label>'+
    (hasLegacyData()?'<button class="outline" data-migrate>导入此浏览器旧数据</button>':'')+
    '<a href="/download/flowdesk.tar.gz" download class="outline">下载公司部署包</a></div></section>';
}
document.addEventListener('click',async e=>{
  if(e.target.id==='db-retry'){await startWorkspace();return;}
  if(e.target.id==='db-export'){exportDatabase();return;}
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
    await mergeBackup(data.records);
  }catch(error){alert(error.message);}finally{e.target.value='';}
});
