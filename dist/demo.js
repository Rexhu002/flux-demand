'use strict';

const demoMode=new URLSearchParams(window.location?.search||'').get('demo')==='hive';
let hiveFixture=null;
async function loadHiveDemo(){
  const response=await fetch('/api/demo/hive',{cache:'no-store'});
  if(!response.ok)throw Error('模拟 Hive 分区加载失败');
  const hive=await response.json(),base=exampleExperiments([])[0],updatedAt=new Date(Date.parse(hive.asOf)+86400000).toISOString();
  const revenue=hive.operating.map(r=>({date:r.dt,scene:r.scene,adType1:r.ad_type,revenue:r.income_yuan,impressions:r.impressions}));
  const exp=hive.experiment,byKey=new Map(exp.map(r=>[r.dt+'/'+r.sid,r]));
  function stage(old){
    const b=old?'B1':'B2',arms=[{role:'control',name:'基线',sid:'A',strategy:'线上排序'},
      {role:'treatment',name:'策略 B',sid:b,strategy:old?'初版排序':'调整竞价权重'},{role:'treatment',name:'策略 C',sid:'C',strategy:'素材优先'}];
    const start=old?exp[0].dt:hive.switchDate;
    const metricGroups=arms.slice(1).map(arm=>({name:arm.name,sid:arm.sid,controlSid:'A',controlStrategy:arms[0].strategy,change:arm.strategy,
      placement:'周边推荐卡',share:arm.sid==='C'?20:40,controlShare:40,screenshot:'',custom:false,note:'',
      days:exp.filter(r=>r.sid===arm.sid&&r.dt>=start&&(!old||r.dt<=hive.switchDate)).map(r=>{
        const a=byKey.get(r.dt+'/A');
        return {date:r.dt,values:['impressions','clicks','spend_yuan','deep'].flatMap(k=>[a[k],r[k]]),traffic:[a.assigned,r.assigned],updatedAt};
      })}));
    return {sid:b,start,expStart:start,launchDate:start,experimentId:'HIVE-RANK',state:'实验中',primaryMetric:'消耗',unit:'元',experimentArms:arms,metricGroups,partitionDelays:old?[]:hive.delayed,dailyMeasurements:[]};
  }
  const history={...stage(true),number:1,closed:hive.switchDate,switchReason:'策略 B 更换流量组'};
  const row={...base,...stage(false),sidStart:hive.switchDate,id:1001,title:'推荐卡排序 · Hive 联调',source:'模拟 Hive · ads_sid_day',
    created:exp[0].dt+'T00:00:00+08:00',updated:updatedAt,logs:[{at:updatedAt,text:'加载模拟分区 '+hive.batch}],segmentHistory:[history]};
  hiveFixture=hive;
  window.FlowdeskDiagnostics.registerFollowup(async({date,workspace,evidence})=>{
    const tasks=evidence.filter(e=>!['已核对','仅留档'].includes(e.state));
    return {summary:tasks.length?'模拟 Agent · '+date+' 按 '+workspace.metricLabel+' 跟进：'+tasks.map(e=>e.title+' / '+(e.sid||'未分组')+' · '+e.state+'，'+e.reason).join('；')+'。':'模拟 Agent · 当前没有需要跟进的实验异常。'};
  });
  window.FlowdeskDiagnostics.register(async(input,{signal})=>{
    const params=new URLSearchParams({asOf:hive.asOf,metric:input.metric.key,scene:input.scene||'',adType:input.adType1||'',
      start:input.current.start,end:input.current.end,priorStart:input.prior.start,priorEnd:input.prior.end});
    const res=await fetch('/api/demo/agent?'+params,{signal,cache:'no-store'});
    if(!res.ok)throw Error('模拟诊断失败');return res.json();
  });
  return {revision:0,records:{revenue,demands:[row],tools:[]}};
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
