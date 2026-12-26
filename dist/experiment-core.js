'use strict';
// These are the same pure operations used by the report, export and review.
// The server supplies a per-read Beijing day and resolved metric. No shared
// company state or browser clock is mutated during concurrent evaluations.
const experimentAsOf=Symbol('experimentAsOf');
function observationToday(row){
  return row[experimentAsOf]||(typeof reportToday==='function'?reportToday():new Date(Date.now()+28800000).toISOString().slice(0,10));
}
function observationShift(date,offset){
  return new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10);
}


// Segment identity and the complete-day calendar.

function knownArms(stage){
  if(stage.experimentArms)return stage.experimentArms;
  const arms=[];
  for(const g of stage.metricGroups||[]){
    for(const [role,sid,strategy] of [['control',g.controlSid,g.controlStrategy],['treatment',g.sid,g.change]]){
      if(!sid||arms.some(a=>a.role===role&&a.sid===sid))continue;
      const name=role==='control'?'对照组 '+(1+arms.filter(a=>a.role===role).length):g.name;
      arms.push({role,name,sid,strategy:strategy||''});
    }
  }
  return arms;
}

function trackPlacements(r){
  return r.trackingPlacements??r.placements??[];
}

const groupMetrics=[
  ['消耗','cost'],['曝光','imp'],['点击','click'],['CTR','ctr','%'],['深转化','deep'],['CVR','cvr','%'],['CPA','cpa']
];

function groupTotals(days,side,custom){
  const sum=n=>days.reduce((total,day)=>total+day.values[n*2+side],0);
  const ratio=(a,b,factor=1)=>b?a/b*factor:null;
  const n=days.length,imp=sum(0),click=sum(1),cost=sum(2),deep=sum(3);
  return {imp:ratio(imp,n),click:ratio(click,n),cost:ratio(cost,n),deep:ratio(deep,n),
    ctr:ratio(click,imp,100),cvr:ratio(custom?sum(4):deep,custom?sum(5):click,100),cpa:ratio(cost,deep)};
}

function experimentMetricLabel(metric){
  return metric==='点击率'||/^ctr$/i.test(metric)?'CTR':metric;
}

function currentDaily(row) {
  return (row.dailyMeasurements || []).filter(s=>s.experimentId===row.experimentId &&
    experimentMetricLabel(s.metric)===experimentMetricLabel(row.primaryMetric) && s.unit===(row.unit||'')).sort((a,b)=>b.date.localeCompare(a.date));
}
function dailyPlacementOptions(row){
  return [...new Set([...(row.placements||[]),...(row.trackingPlacements||[])])];
}
function dailyPlacement(sample,options=[]){
  const place=typeof sample.placement==='string'?sample.placement.trim():'';
  return place||(options.length===1?options[0]:'');
}
// A daily series has one observation per date. Volumes can be added across
// placements. Rates require raw numerators and denominators from a group report.
function dailyRollups(row,samples,selected=trackPlacements(row)){
  const options=dailyPlacementOptions(row),series=new Map(),result=[];
  for(const sample of samples){
    const key=JSON.stringify([sample.experimentId,experimentMetricLabel(sample.metric),sample.unit]);
    if(!series.has(key))series.set(key,{places:new Set(),dates:new Map()});
    const part=series.get(key),place=dailyPlacement(sample,options);
    if(place)part.places.add(place);
    if(!part.dates.has(sample.date))part.dates.set(sample.date,new Map());
    const byPlace=part.dates.get(sample.date);
    // An explicitly attributed correction takes precedence over a legacy row.
    if(!byPlace.has(place)||sample.placement)byPlace.set(place,sample);
  }
  for(const {places,dates} of series.values()){
    const required=selected.length?selected:[...new Set([...options,...places])];
    for(const byPlace of dates.values()){
      const unplaced=byPlace.get('');
      if(unplaced&&!selected.length&&!options.length){result.push(unplaced);continue;}
      const parts=required.map(place=>byPlace.get(place));
      const first=parts.find(Boolean)||unplaced||byPlace.values().next().value;
      const missing=required.filter(place=>!byPlace.has(place));
      let reason='';
      if(missing.length){
        reason=unplaced&&options.length>1?'历史日报未标注版位':'缺少版位日报：'+missing.join('、');
      }else if(parts.length>1){
        if(parts.some(savedBeforeDayEnd))reason='部分版位尚未确认完整日';
        else if(!['消耗','曝光','点击','深转化'].includes(first.metric))reason='跨版位比率需要分子和分母';
      }
      if(reason){result.push({...first,rollupReason:reason});continue;}
      if(parts.length<2){result.push({...first,placement:required[0]||''});continue;}
      result.push({...first,rollupPlacements:required,
        control:parts.reduce((sum,s)=>sum+s.control,0),treatment:parts.reduce((sum,s)=>sum+s.treatment,0),
        source:[...new Set(parts.map(s=>s.source))].join('、')});
    }
  }
  return result.sort((a,b)=>b.date.localeCompare(a.date));
}
function spendSeriesRow(row){
  return {...row,primaryMetric:'消耗',unit:row.primaryMetric==='消耗'?(row.unit||'元'):'元'};
}
function partitionSidMembers(value){
  return String(value||'').split(/[,，、]/).map(id=>id.trim()).filter(Boolean);
}
function matchingPartitionDelays(stage,sids){
  const delays=stage.partitionDelays||[];
  if(!delays.length)return [];
  const members=new Set((sids||[stage.sid,...knownArms(stage).map(arm=>arm.sid)]).flatMap(partitionSidMembers));
  return delays.flatMap(part=>{
    const matched=partitionSidMembers(part.sid).filter(id=>!members.size||members.has(id));
    return matched.length?[{date:part.dt,sids:matched}]:[];
  });
}
function delayedPartitionDates(stage,sids){
  return new Set(matchingPartitionDelays(stage,sids).map(part=>part.date));
}
function experimentCalendar(row,identity=didSeries(row),today=observationToday(row),sids) {
  const launch=row.launchDate||'';
  const excluded=new Map();
  for(const date of row.reportDateFilter?.excluded||[])excluded.set(date,'报告已排除');
  if(launch)excluded.set(launch,'上线日');
  const switchIn=row.sidStart||row.start, switchOut=row.closed;
  if(row.expStartMode==='inherit')for(const date of row.priorSwitchDays||[])excluded.set(date,'SID 切换日');
  if(switchIn)excluded.set(switchIn,'SID 切换日');
  if(switchOut)excluded.set(switchOut,'SID 切换日');
  return {launch,excluded,dailyOptions:dailyPlacementOptions(row),placements:row.trackingPlacements??row.placements??[],observationStart:row.expStart,end:row.expEnd,delayed:delayedPartitionDates(row,sids),first:row.expStartMode==='inherit'?row.expStart:switchIn?observationShift(switchIn,1):'',last:[observationShift(switchOut && switchOut<today?switchOut:today,-1),row.reportDateFilter?.through].filter(Boolean).sort()[0],today};
}
function savedBeforeDayEnd(sample) {
  const time=Object.hasOwn(sample,'confirmedAt')?sample.confirmedAt:sample.updatedAt;
  return !(Date.parse(time)>=Date.parse(sample.date+'T00:00:00+08:00')+86400000);
}
function exclusionReason(cal,sample) {
  if(cal.excluded.has(sample.date))return cal.excluded.get(sample.date);
  if(sample.date>=cal.today)return '自然日尚未结束';
  if(sample.date<cal.first || sample.date>cal.last)return '段外日期';
  if(cal.delayed.has(sample.date))return '分区延迟';
  if(savedBeforeDayEnd(sample))return '待补录完整日报';
  return '';
}
function observationDateReason(cal,date){
  if(cal.launch&&date<=cal.launch)return '上线前';
  if(cal.observationStart&&date<cal.observationStart)return '观察期开始前';
  if(cal.end&&date>cal.end)return '观察期结束后';
  return '';
}
function ordinaryExclusionReason(cal,sample){
  if(sample.rollupReason)return sample.rollupReason;
  const place=cal.placement??(sample.metric?dailyPlacement(sample,cal.dailyOptions||[]):sample.placement);
  if(cal.placements?.length&&!sample.rollupPlacements&&!cal.placements.includes(place))return !place&&sample.metric?'历史日报未标注版位':'所选版位之外';
  return exclusionReason(cal,sample)||observationDateReason(cal,sample.date);
}
function completeDaily(row){
  const cal=experimentCalendar(row);
  return dailyRollups(row,currentDaily(row)).filter(s=>!ordinaryExclusionReason(cal,s));
}
function completeSpendDays(stage){
  return completeDaily(spendSeriesRow(stage));
}

// Assignment evidence and SID pairing. Group totals never imply traffic counts.

function hasGroupTraffic(day){
  return Array.isArray(day.traffic)&&day.traffic.length===2&&day.traffic.every(v=>Number.isSafeInteger(v)&&v>=0);
}
// The denominator is an assignment count, never an ad outcome. An allocation
// claim applies to one stable SID pair and placement. Keep the original metrics.
function groupPlan(stage,group,bySid){
  const control=bySid.get(group.controlSid)?.share,treatment=bySid.get(group.sid)?.share;
  const conflicts=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)>1e-6;
  const conflict=conflicts(group.controlShare,control)||conflicts(group.share,treatment);
  const switched=stage.expStartMode==='inherit'&&(stage.sidStart||stage.start);
  if(!conflict&&!switched&&(group.controlShare!=null||control==null)&&(group.share!=null||treatment==null))return group;
  return {...group,controlShare:group.controlShare??control,share:group.share??treatment,
    ...(switched?{planSwitch:switched}:{}),...(conflict?{planConflict:true}:{})};
}
function validAssignmentPlan(plan){
  return Array.isArray(plan)&&plan.length===2&&plan.every(v=>Number.isFinite(v)&&v>0)&&plan[0]+plan[1]<=100.000001;
}
// Recover the common decimal scale of finite JSON numbers for inclusive
// comparisons. Never round a displayed percentage or persist a BigInt.
function decimalIntegers(values){
  if(values.every(Number.isSafeInteger))return values.map(BigInt);
  const parts=values.map(value=>{
    const [base,exponent='0']=String(value).split('e');
    const [whole,fraction='']=base.split('.');
    return [BigInt(whole+fraction),Number(exponent)-fraction.length];
  });
  const min=parts.reduce((lowest,[,power])=>Math.min(lowest,power),Infinity);
  return parts.map(([digits,power])=>digits*10n**BigInt(power-min));
}
// The summary and a single-day guard compare the same raw quantities.
// Sum decimal inputs exactly before the cross product. A shared day count
// cancels for volumes, which still use the report's own allocation basis.
function periodChangeAtLeast(group,days,period,key,direction,threshold){
  if(!days.length||!Number.isFinite(period?.metrics[key]?.change)||!Number.isFinite(threshold))return false;
  const [num,den]={ctr:[2,0],cvr:group.custom?[8,10]:[6,2],cpa:[4,6],imp:[0],click:[2],cost:[4],deep:[6]}[key];
  const factors=den!=null?[0,0]:group.externalBasis?[1,1]:period.traffic;
  const inputs=[100,threshold,...factors];
  for(const {values:v} of days){
    inputs.push(v[num],v[num+1]);
    if(den!=null)inputs.push(v[den],v[den+1]);
  }
  if(!inputs.every(Number.isFinite))return false;
  const exact=decimalIntegers(inputs),[hundred,limit]=exact;
  let a=0n,b=0n,x=exact[2],y=exact[3];
  for(let i=4;i<exact.length;){
    a+=exact[i++];b+=exact[i++];
    if(den!=null){x+=exact[i++];y+=exact[i++];}
  }
  return ratioThreshold(hundred,limit,a,b,x,y,direction);
}
function ratioThreshold(hundred,limit,a,b,x,y,direction){
  if(a<=0n||x<=0n||y<=0n)return false;
  const diff=b*x-a*y;
  const upward=direction==='either'?diff>=0n:direction==='up';
  return (upward?diff:-diff)*hundred>=a*y*limit;
}
function ratioChangeAtLeast(a,b,x,y,direction,threshold){
  const inputs=[100,threshold,a,b,x,y];
  return inputs.every(Number.isFinite)&&ratioThreshold(...decimalIntegers(inputs),direction);
}
function dailyChangeAtLeast(group,day,period,key,direction,threshold){
  return periodChangeAtLeast(group,[day],period,key,direction,threshold);
}
// Conditional on the pair total, mutually exclusive, independent first
// assignments are binomial with q = planControl / (planControl + planTreatment).
// P(|deviation| at least this large) is assessed by two one-sided KL bounds.
// Keep the test conservative at small n. A flag is a review prompt only.
function assignmentSignal(counts,plan,tests=1){
  if(!validAssignmentPlan(plan)||!Array.isArray(counts)||counts.length!==2||!counts.every(n=>Number.isSafeInteger(n)&&n>=0))return null;
  const n=counts[0]+counts[1],sum=plan[0]+plan[1];
  if(!Number.isSafeInteger(n)||n<100)return null;
  const [a,b]=decimalIntegers(plan);
  if(BigInt(n)*(a<b?a:b)<10n*(a+b))return null;
  const p=counts[0]/n,q=plan[0]/sum;
  const term=(x,y)=>x>0?x*Math.log(x/y):0;
  const divergence=term(p,q)+term(counts[1]/n,plan[1]/sum);
  const bound=Math.min(1,2*tests*Math.exp(-n*divergence));
  return {flag:bound<0.01,bound,n,p,q};
}
function assignmentReview(group,days,traffic){
  const plan=[group.controlShare,group.share];
  const valid=validAssignmentPlan(plan),units=new Set(days.map(d=>d.assignmentUnit));
  const unit=units.size===1&&['user','device','request'].includes(days[0]?.assignmentUnit)?days[0].assignmentUnit:'';
  const labels={user:'用户',device:'设备',request:'请求'};
  const unknown=(why,block=false)=>({state:'unknown',why,block,plan,unit});
  if(group.planSwitch&&days.some(d=>d.date<=group.planSwitch))return unknown('含 '+group.planSwitch+' 切换前的数据，按生效时间拆开核对',true);
  if(group.planConflict)return unknown('报告与分段的计划比例不一致',true);
  if(group.mergedPlacements)return unknown('跨版位入组可能重叠，请选择单个版位');
  if(units.size>1||units.has('mixed'))return unknown('入组单位不一致或部分缺失',true);
  if(!valid)return unknown('缺少两组有效计划比例');
  if(!traffic){
    const n=days.filter(hasGroupTraffic).length;
    return unknown(n||days.some(d=>d.partialTraffic)?'实际入组不完整，成对 '+n+'/'+days.length+' 天':'缺少实际入组量');
  }
  if(!unit)return unknown('未确认独立随机单位及跨日去重');
  const total=assignmentSignal(traffic,plan);
  if(!total)return unknown('样本不足，需合计至少 100 且各组期望至少 10');
  const flags=days.length===1?[]:days.filter(d=>assignmentSignal(d.traffic,plan,days.length)?.flag).map(d=>d.date);
  const flagged=total.flag||flags.length>0;
  return {state:flagged?'suspect':'clear',plan,unit,flags,total,block:flagged,
    why:'按独立'+labels[unit]+'首次入组核对'+(flags.length?'，'+flags.slice(0,4).join('、')+(flags.length>4?' 等 '+flags.length+' 天':'')+'需复核':'')};
}

function groupTraffic(group,days){
  if(group.externalBasis)return {actual:false,traffic:[null,null],scale:1,basis:group.externalBasis+' · 原值对比'};
  const actual=days.length>0&&days.every(hasGroupTraffic);
  if(group.mergedPlacements&&!actual&&days.some(d=>d.traffic||d.partialTraffic)){
    return {actual:false,traffic:[null,null],scale:null,basis:'实际入组量仅覆盖部分版位或日期，暂无法折算'};
  }
  const traffic=actual?[0,1].map(side=>days.reduce((n,d)=>n+d.traffic[side],0)):[group.controlShare,group.share];
  const review=assignmentReview(group,days,actual?traffic:null);
  const usable=actual?traffic.every(v=>Number.isSafeInteger(v)&&v>0):validAssignmentPlan(traffic);
  const scale=usable&&!review.block?traffic[0]/traffic[1]:null;
  let basis=actual?'按实际入组量折算':'按计划流量估算';
  if(group.mergedPlacements){
    if(actual)basis=scale==null?'合计实际入组量为零，暂无法折算':'按各版位实际入组量之和折算';
    else basis=scale==null?'缺少各版位一致且有效的计划分流比例，暂无法折算':'按各版位一致的计划分流比例估算';
  }
  if(review.block)basis=(review.state==='suspect'?'疑似分流异常，':'')+review.why+'，暂停折算';
  return {actual,traffic,scale,basis,review};
}

function mergePlacementSources(sources,placements){
  const result=[];
  if(placements.length<2)return result;
  for(const custom of [false,true]){
    const parts=placements.map(p=>sources.find(s=>s.group?.placement===p&&!!s.group.custom===custom));
    if(parts.some(s=>!s))continue;
    const byDate=parts.map(s=>new Map(s.days.map(d=>[d.date,d])));
    const days=[];
    for(const date of byDate[0].keys()){
      const paired=byDate.map(m=>m.get(date));
      if(paired.some(d=>!d||savedBeforeDayEnd(d)))continue;
      const day={date,updatedAt:observationShift(date,1)+'T00:00:00+08:00',values:paired[0].values.map((_,i)=>paired.reduce((n,d)=>n+d.values[i],0))};
      if(paired.every(hasGroupTraffic)){
        day.traffic=[0,1].map(side=>paired.reduce((sum,part)=>sum+part.traffic[side],0));
      }else if(paired.some(part=>part.traffic||part.partialTraffic)){
        day.partialTraffic=true;
      }
      days.push(day);
    }
    if(!days.length)continue;
    const group={...parts[0].group,mergedPlacements:placements};
    for(const key of ['controlShare','share'])if(!parts.every(s=>s.group[key]===group[key]))group[key]=null;
    result.push({name:'版位合计 · '+placements.join('、')+(custom?' · 自定义 CVR':''),group,days});
  }
  return result;
}

function sidKey(ids){return JSON.stringify([...ids].sort());}
function manualSidSources(stage,record){
  // Keep placements and CVR definitions separate. A reported SID bucket is indivisible.
  const scopes=new Map();
  function add(placement,custom,ids,date,values,traffic,share,raw,unit){
    const key=JSON.stringify([placement,custom]);
    if(!scopes.has(key))scopes.set(key,{placement,custom,dates:new Map()});
    const dates=scopes.get(key).dates;
    if(!dates.has(date))dates.set(date,new Map());
    const map=dates.get(date),bucket=sidKey(ids),old=map.get(bucket);
    if(old&&old.raw&&!raw)return;
    if(!old||raw&&!old.raw){map.set(bucket,{values,traffic,share:share??old?.share,raw,unit});return;}
    // A shared control can occur in several pairs. Count identical readings once.
    if(JSON.stringify(old.values)!==JSON.stringify(values)||traffic!=null&&old.traffic!=null&&old.traffic!==traffic)old.conflict=true;
    old.traffic??=traffic;
    if(old.unit!==unit)old.unit=null;
    if(old.share!==share)old.share=null;
  }
  for(const g of stage.metricGroups||[]){
    for(const d of g.days||[]){
      if(savedBeforeDayEnd(d))continue;
      for(const side of [0,1]){
        const ids=partitionSidMembers(side?g.sid:g.controlSid);
        if(ids.length)add(g.placement||'',!!g.custom,ids,d.date,d.values.filter((_,i)=>i%2===side),
          d.traffic?.[side],side?g.share:g.controlShare,false);
      }
    }
  }
  for(const d of stage.sidDaily||[]){
    if(savedBeforeDayEnd(d))continue;
    add(d.placement||'',false,[d.sid],d.date,[d.impressions,d.clicks,d.spend,d.deep],d.assigned,null,true,d.assignmentUnit);
  }
  function total(map,ids,subgroups){
    const singles=ids.map(id=>map.get(sidKey([id])));
    let parts=singles.every(Boolean)?singles:[map.get(sidKey(ids))];
    if(!parts[0]&&subgroups)parts=subgroups.map(group=>total(map,group));
    if(parts.some(p=>!p||p.conflict))return null;
    const sum=field=>parts.every(p=>Number.isFinite(p[field]))?parts.reduce((n,p)=>n+p[field],0):null;
    const traffic=sum('traffic');
    const units=new Set(parts.map(p=>p.unit));
    return {values:parts[0].values.map((_,i)=>parts.reduce((n,p)=>n+p.values[i],0)),traffic,share:sum('share'),
      unit:units.size===1?parts[0].unit:'mixed',
      partialTraffic:traffic==null&&parts.some(p=>p.traffic!=null||p.partialTraffic)};
  }
  const sources=[];
  for(const {placement,custom,dates} of scopes.values()){
    const days=[],controlShares=new Set(),shares=new Set();
    for(const [date,map] of dates){
      const a=total(map,record.controlSids),b=total(map,record.treatmentSids,record.treatmentParts);
      if(!a||!b)continue;
      controlShares.add(a.share);shares.add(b.share);
      const day={date,updatedAt:observationShift(date,1)+'T00:00:00+08:00',values:a.values.flatMap((v,i)=>[v,b.values[i]])};
      if(a.traffic!=null&&b.traffic!=null){
        day.traffic=[a.traffic,b.traffic];
        if(a.unit||b.unit)day.assignmentUnit=a.unit===b.unit?a.unit:'mixed';
      }
      else if(a.traffic!=null||b.traffic!=null||a.partialTraffic||b.partialTraffic)day.partialTraffic=true;
      days.push(day);
    }
    if(!days.length)continue;
    const group={name:placement||'当前版位',placement,custom,controlSid:record.controlSids.join(','),sid:record.treatmentSids.join(','),
      controlShare:controlShares.size===1?[...controlShares][0]:null,share:shares.size===1?[...shares][0]:null};
    sources.push({name:group.name+(custom?' · 自定义 CVR':''),group,days});
  }
  return sources;
}

function groupDays(stage,group,period){
  const cal=experimentCalendar(stage,undefined,undefined,[group.controlSid,group.sid]);
  cal.placement=group.placement;
  return (group.days||[]).filter(s=>!ordinaryExclusionReason(cal,s) &&
    (!period||(s.date>=period.start&&s.date<=period.through))).sort((a,b)=>a.date.localeCompare(b.date));
}
function scopedMetricGroups(stage,arms=knownArms(stage)){
  const controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  const places=trackPlacements(stage);
  const paired=controls.length&&treatments.length;
  const groups=(stage.metricGroups||[]).filter(group=>(!places.length||places.includes(group.placement))&&
    (!paired||controls.some(arm=>arm.sid===group.controlSid)&&treatments.some(arm=>arm.sid===group.sid)));
  const bySid=new Map(arms.map(arm=>[arm.sid,arm]));
  const planned=g=>groupPlan(stage,g,bySid);
  if(!paired||!stage.sidDaily?.length)return groups.map(planned);
  const resolved=[...groups];
  for(const control of controls){
    for(const treatment of treatments){
      const controlSids=partitionSidMembers(control.sid),treatmentSids=partitionSidMembers(treatment.sid);
      if(!controlSids.length||!treatmentSids.length)continue;
      const members=new Set([...controlSids,...treatmentSids]);
      const rawDates=new Map();
      for(const day of stage.sidDaily){
        const place=day.placement||'';
        if(!members.has(day.sid)||(places.length&&!places.includes(place))||savedBeforeDayEnd(day))continue;
        if(!rawDates.has(place))rawDates.set(place,new Set());
        rawDates.get(place).add(day.date);
      }
      if(!rawDates.size)continue;
      for(const source of manualSidSources(stage,{controlSids,treatmentSids})){
        const place=source.group.placement;
        if(source.group.custom||!rawDates.has(place))continue;
        const days=source.days.filter(day=>rawDates.get(place).has(day.date));
        if(!days.length)continue;
        const index=resolved.findIndex(g=>!g.custom&&(g.placement||'')===place&&g.controlSid===control.sid&&g.sid===treatment.sid);
        const base=resolved[index]||{...source.group,name:treatment.name,controlSid:control.sid,sid:treatment.sid,controlStrategy:control.strategy,change:treatment.strategy,
          controlShare:control.share??source.group.controlShare,share:treatment.share??source.group.share};
        const byDate=new Map((base.days||[]).map(day=>[day.date,day]));
        for(const day of days)byDate.set(day.date,day);
        const group={...base,days:[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date))};
        if(index<0)resolved.push(group);else resolved[index]=group;
      }
    }
  }
  return resolved.map(planned);
}

// Keep the expected matrix separate from observed data. A report for A/B
// neither satisfies C/B nor covers another selected placement.
function configuredComparisons(stage,arms=knownArms(stage),groups=scopedMetricGroups(stage,arms)){
  const controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  const places=trackPlacements(stage);
  const selected=[...new Set(places.length?places:groups.map(g=>g.placement||''))];
  const key=(control,sid,placement)=>JSON.stringify([control,sid,placement||'']);
  const index=new Map();
  for(const group of groups){
    const id=key(group.controlSid,group.sid,group.placement);
    if(!index.has(id))index.set(id,[]);
    index.get(id).push(group);
  }
  const pairs=[];
  for(const placement of selected.length?selected:['']){
    for(const control of controls)for(const treatment of treatments){
      const id=key(control.sid,treatment.sid,placement);
      pairs.push({control,treatment,placement,groups:index.get(id)||[]});
    }
  }
  return pairs;
}

function workspaceComparisonScopes(stage,groups,readDays=groupDays){
  const arms=knownArms(stage);
  // Partition by placement and metric definition before intersecting calendar days.
  const scopes=new Map();
  for(const group of groups){
    const key=JSON.stringify([group.mergedPlacements||group.placement||'',!!group.custom]);
    if(!scopes.has(key))scopes.set(key,[]);
    scopes.get(key).push({group,days:readDays(stage,group)});
  }
  return [...scopes.values()].map(entries=>{
    const dates=entries.map(({days})=>new Set(days.map(d=>d.date)));
    const members=role=>new Set(entries.flatMap(({group})=>partitionSidMembers(role==='control'?group.controlSid:group.sid)));
    const controls=members('control'),treatments=members('treatment');
    const covered=arms.every(arm=>partitionSidMembers(arm.sid).every(sid=>(arm.role==='control'?controls:treatments).has(sid)));
    const shared=new Set(covered?[...dates[0]].filter(date=>dates.every(set=>set.has(date))):[]);
    return {entries,shared};
  });
}

// DID windows and paired daily observations.

function didSeriesMatches(a,b) {
  return a.experimentId===b.experimentId && experimentMetricLabel(a.metric)===experimentMetricLabel(b.metric) && (a.unit||'')===(b.unit||'');
}
function didSeries(row) {
  return {experimentId:row.experimentId||'',metric:row.primaryMetric||'消耗',unit:row.unit||(row.primaryMetric?'':'元')};
}
function storedDidWindow(row){
  return row.didWindows?.find(w=>didSeriesMatches(w,didSeries(row)));
}
function resolveDidWindow(row,w,through){
  if(w?.endMode!=='segment')return w;
  const {endMode,...fixed}=w;
  const limit=[row.expEnd,row.closed&&observationShift(row.closed,-1)].filter(Boolean).sort()[0];
  // The reporting calendar clips planned dates to the last completed day.
  const end=limit||[through||observationShift(observationToday(row),-1),w.intervention].sort().at(-1);
  return {...fixed,end};
}
function currentDidWindow(row){return resolveDidWindow(row,storedDidWindow(row));}
// Locate the stored window by its original daily series first. The report's
// display metric is independent of that series and must not rename it on disk.
function didAnalysisWindow(row,w){
  if(!w)return w;
  const key=row.analysisMetric||(typeof companyProfile!=='undefined'&&companyProfile?.primary_metric);
  const metric=key&&didMetricList(w).find(m=>m.key===key);
  return metric?{...w,metric:metric.label,unit:metric.unit}:w;
}

function firstDidSegment(row){return (row.number||1+(row.segmentHistory?.length||0))===1;}
function canReadEarlierBaseline(row,w){
  return w?.baselineScope==='same-sids'&&w.intervention>=(row.sidStart||row.start||'')&&firstDidSegment(row)&&['control','treatment'].every(role=>
    knownArms(row).some(a=>a.role===role&&a.sid?.trim()));
}
function didCalendar(row,w,sids){
  const calendar=experimentCalendar(row,undefined,undefined,sids);
  if(row.expStartMode==='inherit')calendar.first=observationShift(row.sidStart||row.start,1);
  if(canReadEarlierBaseline(row,w)&&calendar.first&&w.start<calendar.first)calendar.first=w.start;
  const cutoff=(row.archived||row.state==='已结束')&&(row.externalEnd||row.demandEnd||row.collected||row.expEnd||String(row.updated||'').slice(0,10));
  calendar.last=[calendar.last,row.expEnd,cutoff].filter(Boolean).sort()[0];
  if(row.reportDateFilter)calendar.first=[calendar.first,row.reportDateFilter.start].filter(Boolean).sort().at(-1);
  calendar.excluded.set(w.intervention,'策略生效日');
  return calendar;
}
function didBaselineEnd(w){
  return w.baselineEnd||(w.intervention?observationShift(w.intervention,-1):'');
}

function validDidWindow(w) {
  return [w.start,w.intervention,w.end].every(date=>typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date) &&
    w.start<w.intervention && w.intervention<=w.end && (!w.baselineEnd||(w.start<=w.baselineEnd&&w.baselineEnd<w.intervention));
}
const didGroupCache=new WeakMap();
function didSidGroups(row){
  // Workspace rows are replaced on edits and refresh. Reuse SID pairing across metrics and comparison arms.
  if(!didGroupCache.has(row))didGroupCache.set(row,scopedMetricGroups(row));
  return didGroupCache.get(row);
}
function didSources(row,w){
  const metric=groupMetrics.find(([label])=>label===experimentMetricLabel(w.metric));
  const units={cost:['元'],imp:['','次'],click:['','次'],deep:['','次','个'],ctr:['%','％'],cvr:['%','％'],cpa:['元','元/次']};
  const list=[];
  const arms=knownArms(row);
  if(metric&&units[metric[1]].includes(w.unit||'')){
    const stored=(row.reportOriginal||row).metricGroups||[];
    const groups=row.sidDaily?.length?didSidGroups(row):row.metricGroups||[];
    groups.forEach(g=>{
      if(!g.sid||!g.controlSid||!arms.some(a=>a.role==='control'&&a.sid===g.controlSid)||!arms.some(a=>a.role==='treatment'&&a.sid===g.sid))return;
      const original=stored.indexOf(g);
      const index=original>=0?original:stored.findIndex(v=>v.sid===g.sid&&v.controlSid===g.controlSid&&v.placement===g.placement&&!!v.custom===!!g.custom);
      list.push({key:JSON.stringify([index>=0?index:g.placement||'',g.controlSid,g.sid]),group:g,metric:metric[1],
        label:[g.name,g.placement].filter(Boolean).join(' · ')+'（'+g.controlSid+' / '+g.sid+'）'});
    });
  }
  return list;
}
function uniqueDidGroup(row,options){
  const arms=knownArms(row);
  return options.length===1&&arms.filter(a=>a.role==='control').length===1&&arms.filter(a=>a.role==='treatment').length===1;
}
// The summary and the individual DID table must use the same eligible days.
function didSharedDays(row,w,groups){
  return workspaceComparisonScopes(row,groups,(stage,g)=>{
    const cal=didCalendar(stage,w,[g.controlSid,g.sid]);
    return g.days.filter(day=>!exclusionReason(cal,day));
  });
}
function didObservations(row,w,cache){
  const options=didSources(row,w);
  const single=uniqueDidGroup(row,options);
  const selected=w.observationSource?options.find(o=>o.key===w.observationSource):single?options[0]:null;
  const aggregate=!selected&&(!w.observationSource||w.observationSource==='daily');
  const group=selected?.group, calendar=didCalendar(row,w,group?[group.controlSid,group.sid]:undefined);
  const samples=new Map();
  if(aggregate||selected&&single){
    const places=w.placements?.length?w.placements:group?.placement?[group.placement]:[];
    for(const d of dailyRollups(row,(row.dailyMeasurements||[]).filter(s=>didSeriesMatches(s,w)),places)){
      if(d.date>=(row.sidStart||row.start||'')&&!d.rollupReason&&!exclusionReason(calendar,d))samples.set(d.date,d);
    }
  }
  const places=w.placements||[];
  let groupDaysForWindow=group?.days||[];
  if(group&&places.length){
    const sources=manualSidSources(row,{controlSids:partitionSidMembers(group.controlSid),treatmentSids:partitionSidMembers(group.sid)})
      .filter(source=>places.includes(source.group.placement)&&!!source.group.custom===!!group.custom);
    groupDaysForWindow=places.length===1?(sources[0]?.days||[]):(mergePlacementSources(sources,places)[0]?.days||[]);
  }
  for(const d of groupDaysForWindow){
    if(exclusionReason(calendar,d))continue;
    const control=groupTotals([d],0,group.custom)[selected.metric],treatment=groupTotals([d],1,group.custom)[selected.metric];
    samples.set(d.date,{date:d.date,control,treatment});
  }
  let label=aggregate?'整段实验日报':'原分组已不可用';
  if(selected)label=selected.label+(single?' · 缺日时使用同一对分组的实验日报':'');
  if(selected&&row.experimentArms?.length>2){
    const selectedPlaces=places.length?places:[group.placement||''];
    const scopeKey=JSON.stringify([selectedPlaces,!!group.custom]);
    let scopes=cache?.get(scopeKey);
    if(!scopes){
      const peers=scopedMetricGroups(row).filter(g=>selectedPlaces.includes(g.placement||'')&&!!g.custom===!!group.custom);
      scopes=didSharedDays(row,w,peers);
      cache?.set(scopeKey,scopes);
    }
    for(const date of samples.keys())if(scopes.length!==selectedPlaces.length||!scopes.every(s=>s.shared.has(date)))samples.delete(date);
    label+=' · 各组共同完整日';
  }
  if(places.length)label+=' · '+(places.length>1?'合并流量版位 ':'流量版位 ')+places.join('、');
  return {samples,calendar,label};
}
function didEstimate(row,w,through) {
  return estimateDidSamples(w,through,didObservations(row,w));
}
function estimateDidSamples(w,through,{samples,calendar,label}){
  const pre={count:0,control:0,treatment:0,dates:[]},post={count:0,control:0,treatment:0,dates:[]};
  const baseEnd=didBaselineEnd(w);
  through=through<calendar.last?through:calendar.last;
  for(const s of [...samples.values()].sort((a,b)=>a.date.localeCompare(b.date))) {
    if((s.date>baseEnd&&s.date<=w.intervention)||calendar.excluded.has(s.date)||s.date<calendar.first||s.date<w.start || s.date>w.end || s.date>through || !Number.isFinite(s.control)||!Number.isFinite(s.treatment))continue;
    const phase=s.date<w.intervention?pre:post;
    phase.dates.push(s.date);
    phase.count++;phase.control+=s.control;phase.treatment+=s.treatment;
  }
  for(const [phase,start,end] of [[pre,w.start,baseEnd],[post,w.intervention,w.end]]) {
    const cutoff=end>through?through:end;
    const first=start<calendar.first?calendar.first:start;
    const skipped=[...calendar.excluded.keys()].filter(date=>date>=first && date<=cutoff).length;
    phase.expected=Math.max(0,1+(Date.parse(cutoff)-Date.parse(first))/86400000-skipped);
    for(const group of ['control','treatment'])phase[group]=phase.count?phase[group]/phase.count:null;
  }
  const effect=pre.count&&post.count?didContrast(pre.control,pre.treatment,post.control,post.treatment)?.effect??null:null;
  return {pre,post,effect,label,through:through<w.end?through:w.end};
}

// Both workspace observations and authorized analysis receipts supply
// comparable means or rates, never raw period totals with different lengths.
function didContrast(a,b,c,d){
  return [a,b,c,d].every(Number.isFinite)?{reference:b+c-a,effect:(d-b)-(c-a)}:null;
}

function didMetricList(w){
  const metrics=groupMetrics.map(([label,key,unit])=>({label,key,unit:unit||({cost:'元',cpa:'元'})[key]||'次'}));
  const name=experimentMetricLabel(w.metric);
  const primary=metrics.find(m=>m.label===name);
  if(primary)primary.unit=w.unit||'';
  else metrics.unshift({label:name,key:'custom',unit:w.unit||''});
  return metrics;
}

function summaryDidWindow(row){
  const w=row.didWindows?.length&&currentDidWindow(row);
  return w&&validDidWindow(w)?w:null;
}

// Comparison across the same dates, arms and placements.

const overviewMetrics={cost:'消耗',click:'点击数',deep:'转化数',imp:'曝光',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
function overviewStage(row,stage){
  if(stage.closed||(!row.archived&&row.state!=='已结束'))return stage;
  return {...stage,state:row.state,archived:row.archived,externalEnd:row.externalEnd,demandEnd:row.demandEnd,updated:row.updated};
}
function overviewValue(v,key){
  if(key==='ctr')return v.impressions>0?100*v.clicks/v.impressions:null;
  if(key==='cvr')return (v.cvrDen??v.clicks)>0?100*(v.cvrNum??v.deep)/(v.cvrDen??v.clicks):null;
  if(key==='cpa')return v.deep>0?v.spend/v.deep:null;
  return v[{cost:'spend',click:'clicks',deep:'deep',imp:'impressions'}[key]]??null;
}
function addOverviewValues(total,values){
  for(const [key,n] of Object.entries(values))if(Number.isFinite(n))total[key]=(total[key]||0)+n;
}
// Cite a missing day from the same placement/pair index used to count days.
// Never expose SID values. A valid daily supplement would need a different
// index; avoid naming a day in that case rather than inventing a gap.
function workspaceGapExamples(stage,overview,arms,places,strategies,did){
  if(stage.dailyMeasurements?.length||!strategies.size||!stage.experimentArms?.length)return;
  const core=globalThis.FlowExperimentCore,b=core.limits(stage,did?'did':'ordinary');
  if(!b)return;
  const {pre,post,error}=core.inspect(b,b.start,b.through,[]);
  if(error)return;
  const controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  const pairs=did?overview.didPairs:overview.pairs;
  const sample=(from,to,phase,days)=>{
    if(!days||pairs.length===controls.length*treatments.length&&pairs.every(p=>p[phase]===days))return;
    for(const [i,c] of controls.entries())for(const [j,t] of treatments.entries()){
      const entries=[false,true].map(custom=>strategies.get(JSON.stringify([c.id,t.id,true,custom])));
      for(let date=from;date<=to;date=observationShift(date,1)){
        if(!core.usable(date,b))continue;
        const absent=places.filter(p=>!entries.some(days=>days?.get(date)?.get(p)));
        if(absent.length){
          const where=absent.length===places.length&&places.length>1?'所有版位':absent[0];
          const pair=arms.length>2?'对照组 '+(i+1)+' / 实验组 '+(j+1):'';
          return [date,where,pair].filter(Boolean).join(' · ');
        }
      }
    }
  };
  const baseline=did&&sample(b.start,b.preEnd,'pre',pre);
  const experiment=sample(did?core.latest(b.start,observationShift(b.cut,1)):b.start,b.through,did?'post':'n',post);
  if(baseline||experiment)overview.gapExamples={baseline,experiment,did};
}
function placementRiskLabel(places){
  const names=[...new Set(places.filter(Boolean))];
  return names.slice(0,3).join('、')+(names.length>3?' 等 '+names.length+' 个版位':'');
}
function placementWarning(places,postOnly,retained=false){
  const where=placementRiskLabel(places);
  const why=(where?where+' · ':'')+(postOnly?'干预后':'')+
    (retained?'完整范围或当前筛选触发复核':'入组需复核')+'，仅按单个版位核对';
  return {scale:null,basis:'疑似分流异常，暂停折算',review:{state:'suspect',block:true,why,places,postOnly}};
}
// A complete pair in one placement can identify a risk even when another
// placement is missing that date. Never combine counts or infer a safe split.
function checkPlacementRisks(pair,days,places,first,last,postOnly=false){
  const flagged=places.filter(place=>{
    const samples=[];
    let group;
    for(const [date,blocks] of days){
      if(date<first||date>last||!blocks.has(place))continue;
      const entry=blocks.get(place)?.allocation;
      if(!entry||group&&group!==entry.group)return false;
      group=entry.group;
      samples.push(entry.day);
    }
    return group&&groupTraffic(group,samples).review?.state==='suspect';
  });
  if(flagged.length)pair.flow=placementWarning(flagged,postOnly);
}
function browserSegmentOverview(stage,arms,places,records,w,aggregation){
  const cal=experimentCalendar(stage),first=[cal.first,stage.expStart,cal.launch&&observationShift(cal.launch,1)].filter(Boolean).sort().at(-1)||'';
  const cutoff=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
  const last=[cal.last,stage.expEnd,cutoff].filter(Boolean).sort()[0];
  const overview={places:places.length,first,last,pairs:[],didPairs:[]},strategies=new Map();
  const didFirst=w?didCalendar(stage,w).first:cal.first;
  const from=stage.expStartMode==='inherit'&&first<didFirst?first:didFirst;
  const allowed=w&&(!w.placements?.length||places.every(p=>w.placements.includes(p)));
  const coverage=new Set(),omitted=new Set();
  for(const r of records){
    if(r.date<from||r.date>last||cal.excluded.has(r.date)||!places.includes(r.place))continue;
    const key=JSON.stringify([r.control,r.treatment,r.split,!!r.custom]);
    if(!strategies.has(key))strategies.set(key,new Map());
    const days=strategies.get(key);
    if(!days.has(r.date))days.set(r.date,new Map());
    const blocks=days.get(r.date);
    blocks.set(r.place,blocks.has(r.place)?null:r);
  }
  for(const [key,days] of strategies){
    const [control,treatment,split,custom]=JSON.parse(key),ab=[],pre=[],post=[];
    for(const [date,blocks] of [...days].sort(([a],[b])=>a.localeCompare(b))){
      const phase=allowed&&date>=didFirst&&date>=w.start&&date<=w.end?(date<=didBaselineEnd(w)?'pre':date>w.intervention?'post':''):'';
      if(!places.every(p=>blocks.get(p))){
        if(phase)coverage.add('partial-'+phase);
        continue;
      }
      const included=phase&&places.every(p=>blocks.get(p).didShared!==false);
      if(phase&&!included)omitted.add(date);
      if(included)coverage.add(phase);
      const a={},b={};
      for(const pair of blocks.values()){addOverviewValues(a,pair.a);addOverviewValues(b,pair.b);}
      const day={date,a,b};
      if(aggregation==='workspace'&&places.length===1)day.allocation=blocks.get(places[0]).allocation;
      if(date>=first&&places.every(p=>blocks.get(p).shared!==false))ab.push(day);
      if(included&&phase==='pre')pre.push(day);
      if(included&&phase==='post')post.push(day);
    }
    if(ab.length){
      const a={},b={};
      for(const day of ab){addOverviewValues(a,day.a);addOverviewValues(b,day.b);}
      const pair={control,treatment,split,...(custom?{custom}:{}),first:ab[0].date,last:ab.at(-1).date,n:ab.length,a,b};
      if(ab.every(d=>d.allocation))pair.flow=groupTraffic(ab[0].allocation.group,ab.map(d=>d.allocation.day));
      else if(aggregation==='workspace'&&split&&places.length>1)checkPlacementRisks(pair,days,places,first,last);
      for(const metric of ['ctr','cvr','cpa']){
        const valid=ab.filter(d=>Number.isFinite(overviewValue(d.a,metric))&&Number.isFinite(overviewValue(d.b,metric)));
        if(valid.length!==ab.length)(pair.metricDays??={})[metric]={n:valid.length,first:valid[0]?.date??null,last:valid.at(-1)?.date??null};
      }
      overview.pairs.push(pair);
    }
    if(pre.length&&post.length){
      const values={},metricDays={};
      for(const k of Object.keys(overviewMetrics)){
        const valid=list=>list.map(d=>({date:d.date,a:overviewValue(d.a,k),b:overviewValue(d.b,k)}))
          .filter(d=>Number.isFinite(d.a)&&Number.isFinite(d.b));
        const before=valid(pre),after=valid(post);
        if(before.length!==pre.length||after.length!==post.length)
          metricDays[k]={pre:before.length,post:after.length,first:before[0]?.date,last:after.at(-1)?.date};
        const mean=list=>list.length?['a','b'].map(side=>list.reduce((n,v)=>n+v[side],0)/list.length):[];
        const [a,b]=mean(before),[c,d]=mean(after);
        const contrast=didContrast(a,b,c,d);if(contrast)values[k]=contrast;
      }
      const pair={control,treatment,split,...(custom?{custom}:{}),placement:'全部版位',first:pre[0].date,last:post.at(-1).date,pre:pre.length,post:post.length,values,
        ...(Object.keys(metricDays).length?{metricDays}:{})};
      if(aggregation==='workspace'&&split)checkPlacementRisks(pair,days,places,observationShift(w.intervention,1),w.end,true);
      overview.didPairs.push(pair);
    }
  }
  if(aggregation==='workspace')workspaceGapExamples(stage,overview,arms,places,strategies,!!w);
  if(omitted.size)overview.omittedDays=[...omitted].sort();
  if(!overview.didPairs.length){
    const pre=coverage.has('pre'),post=coverage.has('post');
    const reason=!w?'NO_WINDOW':!allowed?'PLACEMENT_SCOPE':didFirst>didBaselineEnd(w)?'BASELINE_OUTSIDE_WINDOW':
      pre&&post?'UNMATCHED_GROUPS':pre?'NO_POST':post?'NO_BASELINE':'NO_PAIRED_DAYS';
    overview.didEmpty={reason,partialPlacements:(!pre&&coverage.has('partial-pre'))||(!post&&coverage.has('partial-post'))};
  }
  const eligible=first&&last&&first<=last?1+(Date.parse(last)-Date.parse(first))/86400000-
    [...cal.excluded.keys()].filter(d=>d>=first&&d<=last).length:undefined;
  return {analysisMetric:stage.analysisMetric,segment:stage.number||1+(stage.segmentHistory?.length||0),arms,did:w,aggregation,overview,eligible,
    ...(stage.expStartMode==='inherit'?{planSwitch:stage.sidStart||stage.start}:{})};
}


// Daily observations can fill missing dates only for an unambiguous SID pair.
// The aggregate daily series has its own identity and is never assigned to an arm.
function includeDidDaily(stage,overview,w,detail=null){
  const sources=didSources(stage,w),single=uniqueDidGroup(stage,sources);
  const choices=single?[sources[0]]:[];
  if(w.observationSource==='daily'||!single&&!w.observationSource)choices.unshift({key:'daily'});
  for(const {key,group} of choices){
    const control=group?.controlSid||'control',treatment=group?.sid||'treatment',split=!!group;
    const existing=overview.didPairs.find(p=>p.control===control&&p.treatment===treatment&&p.split===split);
    const pair=existing||{control,treatment,split,placement:'全部版位',values:{}};
    for(const metric of didMetricList(w)){
      const spec={...w,metric:metric.label,unit:metric.unit,observationSource:key};
      const primary=metric.label===experimentMetricLabel(w.metric);
      if(metric.key==='custom'||(existing||!primary)&&!stage.dailyMeasurements.some(s=>didSeriesMatches(s,spec)))continue;
      const observations=didObservations(stage,spec);
      const {pre,post,effect}=estimateDidSamples(spec,overview.last,observations);
      if(detail)for(const date of [...pre.dates,...post.dates]){
        const sample=observations.samples.get(date);
        // A paired group observation overrides a same-day daily measurement.
        // Only true daily supplements belong here; group rows are already present.
        if(!Object.hasOwn(sample,'metric'))continue;
        detail.push({date,control,treatment,place:trackPlacements(stage).join('、'),dailyMetric:metric.key,a:sample.control,b:sample.treatment});
      }
      const days={pre:pre.count,post:post.count,first:pre.dates[0],last:post.dates.at(-1)};
      (pair.metricDays??={})[metric.key]=days;
      if(!Number.isFinite(effect)){
        delete pair.values[metric.key];
        if(primary&&overview.didEmpty?.reason==='NO_PAIRED_DAYS'&&(days.pre||days.post))
          overview.didEmpty.reason=days.pre?'NO_POST':'NO_BASELINE';
        continue;
      }
      if(!existing&&(primary||!pair.first))Object.assign(pair,days);
      pair.values[metric.key]={reference:pre.treatment+post.control-pre.control,effect};
    }
    if(!existing&&pair.first){
      if(split)overview.didPairs.push(pair);else overview.didPairs.unshift(pair);
      delete overview.didEmpty;
    }
  }
}
function calculateWorkspaceOverview(stage,detail=null){
  const groups=scopedMetricGroups(stage),configured=knownArms(stage);
  const arms=configured.map(a=>({id:a.sid,role:a.role,name:a.name})),records=[];
  const places=trackPlacements(stage);
  const scope=places.length?places:[...new Set(groups.map(g=>g.placement||''))];
  const cal=experimentCalendar(stage),w=summaryDidWindow(stage);
  const first=w&&stage.expStartMode!=='inherit'?didCalendar(stage,w).first:cal.first;
  const shared=new Map(),didShared=new Map();
  if(stage.experimentArms?.length>2){
    for(const scope of workspaceComparisonScopes(stage,groups))for(const {group} of scope.entries)shared.set(group,scope.shared);
    if(w)for(const scope of didSharedDays(stage,w,groups))for(const {group} of scope.entries)didShared.set(group,scope.shared);
  }
  for(const g of groups){
    const control=g.controlSid||'control',treatment=g.sid||g.name||'treatment';
    if(!arms.some(a=>a.id===control))arms.push({id:control,role:'control',name:'对照组'});
    if(!arms.some(a=>a.id===treatment))arms.push({id:treatment,role:'treatment',name:g.name||'实验组'});
    const calendar={...cal,first,delayed:delayedPartitionDates(stage,[g.controlSid,g.sid])};
    for(const d of g.days||[]){
      if(exclusionReason(calendar,d))continue;
      const side=i=>({impressions:d.values[i],clicks:d.values[2+i],spend:d.values[4+i],deep:d.values[6+i],
        ...(g.custom?{cvrNum:d.values[8+i],cvrDen:d.values[10+i]}:{})});
      records.push({date:d.date,allocation:{day:d,group:g},shared:shared.get(g)?.has(d.date),didShared:didShared.get(g)?.has(d.date),place:g.placement||'',control,treatment,custom:g.custom,split:true,a:side(0),b:side(1)});
    }
  }
  if(detail)for(const {allocation,...r} of records)detail.push(r);
  const run=browserSegmentOverview(stage,arms,scope,records,w,'workspace');
  if(w&&stage.dailyMeasurements?.length&&(!w.placements?.length||scope.every(p=>w.placements.includes(p))))
    includeDidDaily(stage,run.overview,didAnalysisWindow(stage,w),detail);
  if(!groups.length){
    const days=completeSpendDays(stage).filter(d=>d.date<=run.overview.last&&Number.isFinite(d.control)&&Number.isFinite(d.treatment)).sort((a,b)=>a.date.localeCompare(b.date));
    if(days.length){
      if(detail)for(const d of days)detail.push({date:d.date,control:'control',treatment:'treatment',place:scope.join('、'),a:{spend:d.control},b:{spend:d.treatment},ordinaryOnly:true});
      run.overview.pairs.push({control:'control',treatment:'treatment',split:false,first:days[0].date,last:days.at(-1).date,n:days.length,
        a:{spend:days.reduce((n,d)=>n+d.control,0)},b:{spend:days.reduce((n,d)=>n+d.treatment,0)}});
    }
  }
  return run;
}

globalThis.FlowExperimentCore=(()=>{
  const maxExcluded=366;
  const latest=(...dates)=>dates.filter(Boolean).sort().at(-1);
  const earliest=(...dates)=>dates.filter(Boolean).sort()[0];
  const count=(a,b)=>a&&b&&a<=b?1+(Date.parse(b)-Date.parse(a))/86400000:0;
  const dayIn=(date,range)=>date>=range.start&&date<=range.through;
  function limits(stage,method){
    const did=method==='did',w=did&&currentDidWindow(stage);
    if(did&&(!w||!validDidWindow(w)))return null;
    const cal=did?didCalendar(stage,w):experimentCalendar(stage);
    const end=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
    const through=earliest(cal.last,stage.expEnd,end,w?.end);
    let start=did?latest(w.start,cal.first):latest(cal.first,stage.expStart,cal.launch&&observationShift(cal.launch,1));
    if(!start){
      for(const list of [stage.dailyMeasurements,stage.sidDaily,...(stage.metricGroups||[]).map(g=>g.days)])
        for(const d of Array.isArray(list)?list:[])if(d.date&&(!start||d.date<start))start=d.date;
    }
    if(!start||start>through)return null;
    const blocked=[...cal.excluded.keys()].filter(d=>d>=start&&d<=through);
    return {start,through,blocked,...(did?{preEnd:didBaselineEnd(w),cut:w.intervention}:{})};
  }
  const usable=(date,b)=>dayIn(date,b)&&!b.blocked.includes(date)&&(!b.cut||date<=b.preEnd||date>b.cut);
  function inspect(b,from,to,omit){
    if(!from||!to||![from,to].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&observationShift(d,0)===d))return {error:'请填全有效的开始和结束日期。'};
    if(from>to)return {error:'开始日期不能晚于结束日期。'};
    if(from<b.start||to>b.through)return {error:'日期应在本段可分析范围内。'};
    const excluded=[...new Set(omit)].filter(d=>d>=from&&d<=to&&usable(d,b)).sort();
    if(excluded.length>maxExcluded)return {error:'最多排除 366 天，请缩小日期范围。'};
    const skipped=new Set([...b.blocked,...excluded]);
    const days=(a,z)=>count(a,z)-[...skipped].filter(d=>d>=a&&d<=z).length;
    const pre=b.cut?days(from,earliest(to,b.preEnd)):0,post=b.cut?days(latest(from,observationShift(b.cut,1)),to):days(from,to);
    if(b.cut&&(!pre||!post))return {error:'DID 需要空转期和干预后各保留至少一天。'};
    if(!post)return {error:'没有可分析日期，请至少保留一天。'};
    return {period:{start:from,through:to,excluded,range:'filter'},pre,post};
  }
  function stage(row,metric,today){
    return {...row,number:1+(row.segmentHistory?.length||0),analysisMetric:metric,[experimentAsOf]:today};
  }
  return {stage,didContrast,placements:trackPlacements,workspace:calculateWorkspaceOverview,window:summaryDidWindow,metric:overviewValue,
    knownArms,placementRiskLabel,latest,earliest,count,dayIn,limits,usable,inspect,maxExcluded,ratioChangeAtLeast};
})();
