'use strict';

// Only the assistant projection sees these groups. No changes to editable workspace records.
function monitorProjection(row,run){
  if(!run||row.visibility==='private'||Number(run.segment)!==runNumber(row))return row;
  const canonical=ids=>JSON.stringify([...ids].sort());
  const configured=knownArms(row);
  const match=arm=>configured.find(a=>a.role===arm.role&&canonical(partitionSidMembers(a.sid))===canonical(arm.sids));
  const ready=run.arms.length===configured.length&&run.arms.every(match);
  const controls=run.arms.filter(a=>a.role==='control'),tests=run.arms.filter(a=>a.role==='treatment');
  const groups=[],places=trackPlacements(row);
  for(const placement of places.length?places:run.placements){
    if(!ready||!run.placements.includes(placement))continue;
    for(const control of controls)for(const test of tests){
      const arm=match(test);
      const group={name:arm.name,placement,controlSid:match(control).sid,sid:arm.sid,days:[],
        externalBasis:run.aggregation==='source_group_mean'?'外部组均值':'外部组总量',mean:run.aggregation==='source_group_mean'};
      for(const day of run.days){
        const block=day.placements?day.placements[placement]:day;
        if(block?.status!=='ready'||block.refreshError)continue;
        if(!block.groups&&run.arms.length>2){group.mergedDay=day.date;continue;}
        const a=block.groups?block.groups[control.id]:block.control,b=block.groups?block.groups[test.id]:block.treatment;
        if(!a||!b)continue;
        const values=['impressions','clicks','spend','deep'].flatMap(key=>[a[key],b[key]]);
        if(values.every(Number.isFinite))group.days.push({date:day.date,values,confirmedAt:revDay(day.date,1)+'T00:00:00+08:00'});
      }
      groups.push(group);
    }
  }
  return {...row,metricGroups:groups,sidDaily:[],dailyMeasurements:[],partitionDelays:[],
    monitorOriginal:row,source:'外部取数',monitorVersion:run.configVersion||'demo'};
}
function demoMonitorRun(row){
  const data=demoExternalSnapshot(row,activeSegment(row),true,false);
  if(!data)return null;
  const blocks=Object.values(data.byPlacement||{one:data}),calendar=new Map();
  for(const block of blocks)for(const day of block.days.slice(-30)){
    if(!calendar.has(day.date))calendar.set(day.date,{date:day.date,placements:Object.create(null)});
    calendar.get(day.date).placements[block.placement]=day;
  }
  return {segment:runNumber(row),aggregation:data.aggregation,arms:data.arms,
    placements:blocks.map(b=>b.placement),days:[...calendar.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}
const monitorState={key:'',data:new Map(),loaded:0,serial:0,pending:null,failed:false,success:new Map(),errors:[]};
function monitorScope(){
  return JSON.stringify([companyId,workspaceState.access?.preferenceOwner,demoMode,workspaceState.revision,reportToday()]);
}
function monitoredDemand(row){
  if(!row||row.visibility==='private'||row.archived||row.state!=='实验中'||!canUseWorkAssistant())return row;
  const s=monitorState;
  if(s.key!==monitorScope())return row;
  const run=s.data.get(String(row.id));
  if(!run)return row;
  return monitorProjection(row,run);
}
function monitorVisible(){
  return !document.hidden&&workspaceState&&canUseWorkAssistant()&&['首页','工作助理'].includes(view.nav);
}
function monitorFailureNotice(){
  const s=monitorState;
  if(!s.failed||!monitorVisible()||s.key!==monitorScope())return '';
  const names=s.errors.map(id=>{
    const row=rows.find(r=>String(r.id)===id),time=s.success.get(id);
    return '<li>'+esc(row?.title||id)+' · '+(time?'上次成功 '+assistantTime(new Date(time).toISOString()):'暂无成功记录')+'</li>';
  });
  return '<details class="monitor-retry"><summary>有 '+names.length+' 条实验未更新 · 查看详情</summary>'+
    '<ul>'+names.join('')+'</ul><button type="button" class="outline" data-evidence-retry>仅重试失败项</button></details>';
}
document.addEventListener('click',async e=>{
  const b=e.target.closest?.('[data-evidence-retry]');
  if(!b||b.disabled||!monitorVisible())return;
  b.disabled=true;
  try{await loadMonitorEvidence(true,true);}finally{b.disabled=false;}
});
function loadMonitorEvidence(force=false,retry=false){
  if(!monitorVisible()||!demoMode&&typeof externalRequest!=='function')return;
  const s=monitorState,key=monitorScope();
  if(s.key===key&&s.pending)return s.pending;
  if(!force&&s.key===key&&Date.now()-s.loaded<60000)return;
  const serial=++s.serial,company=companyId;
  if(s.key!==key){
    Object.assign(s,{key,data:new Map(),failed:false,loaded:0,success:new Map(),errors:[]});
    assistantView.cache=null;
  }
  const records=rows.filter(r=>!r.archived&&r.state==='实验中'&&r.visibility!=='private'&&r.experimentArms?.length>=2&&
    (!retry||s.errors.includes(String(r.id))));
  const current=()=>serial===s.serial&&monitorVisible()&&key===monitorScope();
  const data=new Map(s.data),success=new Map(s.success),errors=[];
  s.pending=Promise.resolve().then(async()=>{
    for(let i=0;i<records.length;i+=10){
      if(!current())return;
      const batch=records.slice(i,i+10),ids=batch.map(r=>String(r.id));
      try{
        const response=demoMode?{enabled:true,runs:batch.flatMap(r=>{
          const run=demoMonitorRun(r);return run?[{...run,demand:r.id}]:[];
        })}:await externalRequest(company,{view:'summaries',ids:ids.join(','),evidence:'1'});
        if(!response.enabled){data.clear();success.clear();errors.length=0;break;}
        const received=new Map(response.runs.map(run=>[String(run.demand),run]));
        for(const id of ids){
          if(received.has(id))data.set(id,received.get(id));else data.delete(id);
          success.set(id,Date.now());
        }
      }catch{errors.push(...ids);}
    }
    if(!current())return;
    const changed=s.invalidated||JSON.stringify(s.errors)!==JSON.stringify(errors)||data.size!==s.data.size||
      [...data].some(([id,r])=>JSON.stringify(s.data.get(id))!==JSON.stringify(r));
    Object.assign(s,{loaded:Date.now(),data,success,errors,failed:!!errors.length,invalidated:false});
    if(changed){assistantView.cache=null;assistantRefresh();}
  }).finally(()=>{if(serial===s.serial)s.pending=null;});
  return s.pending;
}
function monitorUnavailable(row){
  return (demoMode||typeof externalRequest==='function')&&row.visibility!=='private'&&row.experimentArms?.length>=2&&
    (monitorState.key!==monitorScope()||!monitorState.loaded||monitorState.errors.includes(String(row.id)));
}
let monitorTimer;
document.addEventListener('experiment-data-refresh',event=>{
  if(event.detail?.company!==companyId)return;
  const s=monitorState;
  s.serial++;s.pending=null;s.loaded=0;
  if(event.detail.reason==='config'){s.data.clear();s.success.clear();s.errors=[];s.failed=false;s.invalidated=true;assistantView.cache=null;}
  clearTimeout(monitorTimer);
  monitorTimer=setTimeout(()=>loadMonitorEvidence(true),150);
});
document.addEventListener('visibilitychange',()=>{if(monitorVisible())loadMonitorEvidence(true);});
window.addEventListener('load',()=>setInterval(()=>loadMonitorEvidence(),60000));
