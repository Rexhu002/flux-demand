'use strict';

const demoMode=new URLSearchParams(window.location?.search||'').get('demo')==='hive';
let hiveFixture=null;
// Tab-local illustration of a late external read. Never edit sidDaily, the
// working copy, saved documents or archived segments to simulate a refill.
let demoRefill=false;
function demoCanRefill(row,stage){
  return demoMode&&hiveFixture?.supplement?.length&&row.id===1001&&!row.archived&&row.visibility!=='private'&&
    row.state==='实验中'&&stage.number===2&&!stage.closed&&row.sidStart===hiveFixture.switchDate&&
    trackPlacements(stage).includes('周边推荐卡')&&knownArms(stage).map(a=>a.sid).sort().join(',')==='A,B2,C';
}
function demoRefillButton(row,stage){
  if(!demoCanRefill(row,stage))return '';
  return '<div class="v-refill"><small>模拟外部数据 · '+esc(hiveFixture.asOf)+' 策略 C '+(demoRefill?'已补齐，刷新页面复原':'待产出')+
    '</small><button class="v-link" type="button" data-v2="refill">'+(demoRefill?'还原演练':'模拟补齐')+'</button></div>';
}
function toggleDemoRefill(row,stage){
  if(!demoCanRefill(row,stage))return false;
  demoRefill=!demoRefill;
  return true;
}
function demoExternalReportControls(row,stage,company,canDownload=true,method=experimentAnalysisMethod){
  const data=demoExternalSnapshot(row,stage,canDownload,method==='did');
  return data?externalReportControls(row.id,stage.number,company,data,overviewStage(row,stage),canDownload&&!row.archived&&!stage.closed,method):'';
}
function demoExternalSnapshot(row,stage,canDownload=true,did=false){
  if(!demoMode||!hiveFixture||row.visibility==='private')return '';
  const places=trackPlacements(stage);
  const candidates=places.length?places:observedPlacements(stage);
  if(!candidates.length)return '';
  const refill=demoRefill&&demoCanRefill(row,stage);
  const snapshots=candidates.map(placement=>demoPlacementSnapshot(stage,placement,canDownload,did,candidates.length>1,refill));
  if(snapshots.some(v=>!v))return '';
  if(snapshots.length===1)return snapshots[0];
  const byPlacement=Object.fromEntries(snapshots.map(v=>[v.placement,{...v,placements:candidates}]));
  return {...byPlacement[candidates[0]],byPlacement};
}
function demoPlacementSnapshot(stage,placement,canDownload,did,multi,refill=false){
  const configured=knownArms(stage);
  if(!placement||!['control','treatment'].every(role=>configured.some(a=>a.role===role)))return '';
  const arms=configured.map((a,i)=>({id:'arm-'+(i+1),name:a.name,role:a.role,sids:partitionSidMembers(a.sid),share:a.share}));
  const ids=arms.flatMap(a=>a.sids);
  if(arms.some(a=>!a.sids.length)||new Set(ids).size!==ids.length)return '';
  const facts=hiveFixture.experiment.filter(f=>f.placement===placement&&ids.includes(f.sid));
  if(!facts.length&&!multi)return '';
  const w=did&&resolveDidWindow(stage,stage.didWindows?.find(v=>validDidWindow(resolveDidWindow(stage,v))&&didSeriesMatches(v,didSeries(stage))&&(!v.placements?.length||v.placements.includes(placement))));
  const calendar=w?didCalendar(stage,w):experimentCalendar(stage),start=w?[w.start,calendar.first].filter(Boolean).sort().at(-1):[hiveFixture.experiment[0].dt,calendar.first,calendar.launch&&revDay(calendar.launch,1),stage.expStart].filter(Boolean).sort().at(-1);
  const end=[hiveFixture.asOf,calendar.last,stage.expEnd].filter(Boolean).sort()[0];
  const values=new Map(facts.map(f=>[JSON.stringify([f.dt,f.sid]),f]));
  const delayed=new Set(hiveFixture.delayed.filter(f=>ids.includes(f.sid)&&(!f.placement||f.placement===placement)).map(f=>f.dt));
  if(refill)for(const fact of hiveFixture.supplement){
    if(fact.placement!==placement||!ids.includes(fact.sid))continue;
    values.set(JSON.stringify([fact.dt,fact.sid]),fact);
    delayed.delete(fact.dt);
  }
  const days=[];
  for(let date=start;date<=end;date=revDay(date,1)){
    if(stage.expStartMode==='inherit'&&calendar.excluded.has(date)&&!w)continue;
    if(delayed.has(date)){days.push({date,status:'pending'});continue;}
    if(ids.some(id=>!values.has(JSON.stringify([date,id])))){days.push({date,status:'no_data'});continue;}
    const groups=Object.fromEntries(arms.map(a=>{
      const records=a.sids.map(id=>values.get(JSON.stringify([date,id])));
      const sum=key=>records.reduce((n,r)=>n+r[key],0);
      return [a.id,{spend:sum('spend_yuan'),impressions:sum('impressions'),clicks:sum('clicks'),deep:sum('deep')}];
    }));
    days.push({date,status:'ready',groups});
  }
  const firstPending=days.find(day=>day.status==='pending');
  return {enabled:true,source:'模拟外部数据源 · Hive 示例',placement,arms,days,aggregation:'source_group_sum',
    didWindow:w?{start:w.start,...(w.baselineEnd?{baselineEnd:w.baselineEnd}:{}),intervention:w.intervention,end:w.end}:null,state:days.some(day=>day.status==='ready')?'ready':'pending',dataThrough:firstPending?revDay(firstPending.date,-1):hiveFixture.asOf,canRefresh:false,canDownload};
}
function hiveGroupReader(facts,updatedAt){
  const partitions=new Map();
  for(const fact of facts){
    const key=JSON.stringify([fact.placement,fact.sid]);
    if(!partitions.has(key))partitions.set(key,new Map());
    const days=partitions.get(key);
    if(days.has(fact.dt))throw Error('Hive 分区重复：'+[fact.dt,fact.placement,fact.sid].join(' / '));
    days.set(fact.dt,fact);
  }
  return (placement,sid,control,start,end)=>{
    const controlDays=partitions.get(JSON.stringify([placement,control]));
    const days=partitions.get(JSON.stringify([placement,sid]));
    const pairs=[];
    for(const d of days?.values()||[]){
      const a=controlDays?.get(d.dt);
      if(!a||d.dt<start||end&&d.dt>end)continue;
      pairs.push({date:d.dt,values:['impressions','clicks','spend_yuan','deep'].flatMap(k=>[a[k],d[k]]),traffic:[a.assigned,d.assigned],updatedAt});
    }
    return pairs.sort((a,b)=>a.date.localeCompare(b.date));
  };
}
async function loadHiveDemo(){
  const response=await fetch('/api/demo/hive',{cache:'no-store'});
  if(!response.ok)throw Error('模拟 Hive 分区加载失败');
  const hive=await response.json(),base=exampleExperiments([])[0],updatedAt=new Date(revDay(hive.asOf,1)+'T00:00:00+08:00').toISOString();
  const revenue=hive.operating.map(r=>({date:r.dt,scene:r.scene,adType1:r.ad_type,revenue:r.income_yuan,impressions:r.impressions}));
  const exp=hive.experiment,groupDaysFromHive=hiveGroupReader(exp,updatedAt);
  const firstDay=exp.reduce((first,d)=>d.placement==='周边推荐卡'&&d.dt<first?d.dt:first,hive.switchDate);
  function sidDaily(placement,arms,start,end){
    const ids=new Set(arms.map(a=>a.sid));
    return exp.filter(d=>d.placement===placement&&ids.has(d.sid)&&d.dt>=start&&(!end||d.dt<=end)).map(d=>({
      sid:d.sid,date:d.dt,placement:d.placement,impressions:d.impressions,clicks:d.clicks,spend:d.spend_yuan,deep:d.deep,assigned:d.assigned,assignmentUnit:'user',updatedAt
    }));
  }
  function stage(old){
    const b=old?'B1':'B2',arms=[{role:'control',name:'基线',sid:'A',strategy:'线上排序'},
      {role:'treatment',name:'策略 B',sid:b,strategy:old?'初版排序':'调整竞价权重'},{role:'treatment',name:'策略 C',sid:'C',strategy:'素材优先'}];
    for(const a of arms)a.share=a.sid==='C'?20:40;
    const start=old?firstDay:hive.switchDate;
    const metricGroups=arms.slice(1).map(arm=>({name:arm.name,sid:arm.sid,controlSid:'A',controlStrategy:arms[0].strategy,change:arm.strategy,
      placement:'周边推荐卡',share:arm.sid==='C'?20:40,controlShare:40,screenshot:'',custom:false,note:'',
      days:groupDaysFromHive('周边推荐卡',arm.sid,'A',start,old?hive.switchDate:'')}));
    const didWindows=[{experimentId:'HIVE-RANK',metric:'消耗',unit:'元',start:revDay(start,1),intervention:revDay(start,2),
      end:old?revDay(hive.switchDate,-1):hive.asOf,observationSource:JSON.stringify([0,'A',b]),placements:['周边推荐卡']}];
    return {didWindows,placements:['周边推荐卡'],sidDaily:sidDaily('周边推荐卡',arms,start,old?hive.switchDate:null),sid:b,start,expStart:start,launchDate:start,experimentId:'HIVE-RANK',state:'实验中',primaryMetric:'消耗',unit:'元',experimentArms:arms,metricGroups,partitionDelays:old?[]:hive.delayed,dailyMeasurements:[]};
  }
  const history={...stage(true),number:1,closed:hive.switchDate,switchReason:'策略 B 更换流量组'};
  const row={...base,...stage(false),sidStart:hive.switchDate,id:1001,owner:'林可',engineers:['杨帆'],title:'推荐卡排序 · Hive 联调',source:'模拟 Hive · ads_sid_day',
    created:firstDay+'T00:00:00+08:00',updated:updatedAt,logs:[{at:updatedAt,text:'加载模拟分区 '+hive.batch}],segmentHistory:[history]};
  const portfolio=hive.portfolio.map(spec=>{
    const arms=[{role:'control',sid:spec.control,name:'线上对照',strategy:'沿用线上策略'},
      ...spec.arms.map(({name,sid,strategy})=>({role:'treatment',name,sid,strategy}))];
    const share=100/(1+spec.arms.reduce((sum,arm)=>sum+arm.ratio,0));
    arms.forEach((a,i)=>{a.share=i?spec.arms[i-1].ratio*share:share;});
    const places=spec.placements||[spec.placement];
    const metricGroups=places.flatMap(placement=>spec.arms.map(arm=>({name:arm.name,sid:arm.sid,controlSid:spec.control,controlStrategy:arms[0].strategy,change:arm.strategy,
      placement,share:share*arm.ratio,controlShare:share,custom:false,screenshot:'',note:'',
      days:groupDaysFromHive(placement,arm.sid,spec.control,spec.launch,spec.expEnd)})));
    const created=spec.launch+'T08:00:00+08:00';
    const logs=[{at:created,text:'上线模拟实验'}];
    if(spec.state==='已结束')logs.push({at:updatedAt,text:'状态由「实验中」调整为「已结束」'});
    return {id:spec.id,title:spec.title,owner:spec.owner,rank:spec.id-1000,priority:spec.id===1002?'P0 紧急':'P1 高',cat:'流量策略',
      state:spec.state,created,updated:updatedAt,archived:false,desc:spec.arms.map(a=>a.strategy).join('；'),metric:'消耗',primaryMetric:'消耗',unit:'元',
      placements:places,sidDaily:places.flatMap(placement=>sidDaily(placement,arms,spec.launch,spec.expEnd)),experimentId:spec.experimentId,sid:spec.arms[0].sid,experimentArms:arms,launchDate:spec.launch,expStart:spec.launch,expEnd:spec.expEnd||'',
      collected:spec.collected||'',dailyMeasurements:[],metricGroups,logs,source:'模拟 Hive · ads_sid_day'};
  });
  const today=revDay(hive.asOf,1);
  const development={id:1009,title:'广告素材审核进度回传',owner:'周宁',rank:9,priority:'P1 高',cat:'数据度量',state:'开发中',created:firstDay+'T08:00:00+08:00',
    updated:updatedAt,archived:false,planStart:today,planEnd:revDay(today,4),engineers:['杨帆'],desc:'接入素材审核事件，补齐每日回传状态。',logs:[]};
  hiveFixture=hive;demoRefill=false;
  window.FlowdeskDiagnostics.registerFollowup(async({date,workspace,evidence,task,rollout})=>{
    if(task==='rollout'){
      const hit=rollout.check.pairs[0];
      const last=rollout.previousDecision;
      const summary=['模拟分析 · '+date,hit?[hit.placement,hit.name,hit.control+' / '+hit.sid,hit.status].filter(Boolean).join(' · '):'等待有效的 SID 对照',
        rolloutCoverage(rollout.check),last&&['上次决定 '+last.outcome,last.review&&'约定 '+last.review+' 复查',last.note].filter(Boolean).join('，')];
      return {summary:summary.filter(Boolean).join('。')+'。'};
    }
    const tasks=evidence.filter(e=>!['已核对','仅留档'].includes(e.state));
    return {summary:tasks.length?'模拟 Agent · '+date+' 按 '+workspace.metricLabel+' 跟进：'+tasks.map(e=>e.title+' / '+(e.sid||'未分组')+' · '+e.state+'，'+e.reason).join('；')+'。':'模拟 Agent · 当前没有需要跟进的实验异常。'};
  });
  window.FlowdeskDiagnostics.register(async(input,{signal})=>{
    const params=new URLSearchParams({asOf:hive.asOf,metric:input.metric.key,scene:input.scene||'',adType:input.adType1||'',
      start:input.current.start,end:input.current.end,priorStart:input.prior.start,priorEnd:input.prior.end});
    const res=await fetch('/api/demo/agent?'+params,{signal,cache:'no-store'});
    if(!res.ok)throw Error('模拟诊断失败');return res.json();
  });
  if(new URLSearchParams(window.location?.search||'').get('edition')==='v2'){
    row.demandSummary='比较周边推荐卡的竞价权重和素材优先策略，观察消耗与深转化变化，复核 CPA。';
    row.expEnd=revDay(hive.asOf,3);
    row.title='推荐卡排序';
  }
  const demands=[row,...portfolio,development];
  restoreDemoObservations(demands);
  return {revision:0,records:{revenue,demands,tools:[]}};
}
document.addEventListener('click',event=>{
  if(!event.target.closest('[data-hive-partition]')||!hiveFixture)return;
  const {asOf,operating,experiment,delayed}=hiveFixture;
  const rows=operating.filter(r=>r.dt===asOf).map(r=>[r.scene,r.ad_type,r.income_yuan,r.impressions]);
  const groups=experiment.filter(r=>r.dt===asOf).map(r=>[r.sid,r.placement,r.spend_yuan,r.assigned]);
  openDialog(dhead('模拟 Hive 日分区')+'<div class="dbody"><p>dt = '+esc(asOf)+'</p><h3>ads_business_day</h3>'+
    monitorTable(['场景','广告类型','收入（元）','曝光'],rows)+'<h3>ads_sid_day</h3>'+
    monitorTable(['SID','版位','消耗（元）','入组量'],groups)+'<p>分区延迟：'+esc(delayed.map(r=>r.sid).join('、'))+'</p></div>');
});
