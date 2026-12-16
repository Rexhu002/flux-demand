'use strict';

const baseColumns=['曝光','点击','消耗','深转化'];
const groupMetrics=[
  ['消耗','cost'],['曝光','imp'],['点击','click'],['CTR','ctr','%'],['深转化','deep'],['CVR','cvr','%'],['CPA','cpa']
];
// A demand can override the display/decision metric. It never changes the identity of a stored time series.
function demandProfile(row,profile=companyProfile){
  const selected=row?.analysisMetric&&groupMetrics.find(([,key])=>key===row.analysisMetric);
  return selected?{...profile,primary_metric:selected[1],metricLabel:selected[0]}:profile;
}
function groupColumns(custom){
  return ['日期',...(custom?[...baseColumns,'CVR 转化数','CVR 基数']:baseColumns).flatMap(n=>['对照'+n,'实验'+n]),'对照入组量（可选）','实验入组量（可选）'];
}
function parseGroupDays(text,custom,now){
  const lines=text.trim().split(/\r?\n/).filter(s=>s.trim());
  if(lines.length && lines[0].startsWith('日期'))lines.shift();
  const result=new Map();
  for(const [i,line] of lines.entries()){
    const [date,...cells]=line.trim().split(/\t|,|，/).map(s=>s.trim());
    const fail=message=>{throw Error('第 '+(i+1)+' 条日报：'+message);};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||revDay(date,0)!==date)fail('日期应为 YYYY-MM-DD');
    if(result.has(date))fail('日期重复');
    const size=custom?12:8;
    let traffic;
    if(cells.length===size+2){
      const extra=cells.splice(size);
      if(extra.some(Boolean)){
        traffic=extra.map(Number);
        if(extra.some(v=>!v)||traffic.some(v=>!Number.isSafeInteger(v)||v<0))fail('两组实际入组量须同时填写非负整数。');
      }
    }
    if(cells.length!==size)fail('请按表头提供两组完整数值');
    const values=cells.map(Number);
    if(cells.some(s=>!s)||values.some(v=>!Number.isFinite(v)||v<0))fail('数值须为非负数');
    result.set(date,{date,values,...(traffic?{traffic}:{}),updatedAt:now});
  }
  return [...result.values()].sort((a,b)=>a.date.localeCompare(b.date));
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

function groupNoteChanges(prior,note,at){
  const changes=prior?.noteChanges||[];
  return (prior?.note||'')===note?changes:[...changes,{at,note}];
}

function groupNoteAt(group,date){
  if(date>=reportToday())return group.note||'';
  // Legacy notes have no recording time. Only dated entries can establish a past judgment.
  const end=Date.parse(date+'T00:00:00+08:00')+86400000;
  return group.noteChanges?.findLast(change=>Date.parse(change.at)<end)?.note||'';
}

function reportGroupAt(group,date){
  return {...group,note:groupNoteAt(group,date),days:group.days.filter(day=>day.date<=date)};
}

// One as-of view for the demand list, detail, experiment and work report.
function sidSpendReadings(stage,through=reportToday()){
  const arms=knownArms(stage),controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  if(!controls.length||!treatments.length)return null;
  const target=[through,experimentCalendar(stage).last,stage.expEnd||'9999'].sort()[0];
  const period={start:stage.expStartMode==='inherit'?stage.expStart:stage.start||stage.sidStart||'0001-01-01',through:target};
  const groups=scopedMetricGroups(stage,arms);
  const uniquePair=controls.length===1&&treatments.length===1;
  const readings=[];
  for(const g of groups){
    const day=groupDays(stage,g,period).at(-1);
    if(!day)continue;
    const a=groupTotals([day],0,g.custom),b=groupTotals([day],1,g.custom);
    readings.push({date:day.date,kind:'最近完整日',metric:'消耗',unit:'元',control:a.cost,treatment:b.cost,
      sid:g.sid,group:g.name+'（'+g.controlSid+' / '+g.sid+'）',placement:g.placement,
      metrics:groupMetrics.filter(([,key])=>key!=='cost').map(([label,key])=>({label,lift:relativeLift(a[key],b[key])}))});
  }
  readings.sort((a,b)=>b.date.localeCompare(a.date));
  const sample=completeSpendDays(stage).find(d=>d.date<=target);
  if(sample && (!uniquePair||!readings.length||sample.date>readings[0].date)){
    const item={...sample,kind:'最近完整日',sid:uniquePair?treatments[0].sid:'',group:uniquePair?'实验日报 · 对照 SID '+controls[0].sid+' / 实验 SID '+treatments[0].sid:'整段汇总'};
    if(uniquePair)readings.unshift(item);else readings.push(item);
  }
  const places=trackPlacements(stage);
  const waiting=treatments.flatMap(arm=>(places.length?places:['']).filter(place=>
    !readings.some(r=>r.sid===arm.sid&&r.date===target&&(!place||r.placement===place))).map(place=>({arm,place})));
  const calendar=experimentCalendar(stage);
  const pending=waiting.map(({arm,place})=>{
    const paired=groups.filter(g=>g.sid===arm.sid&&(!place||g.placement===place));
    const last=readings.find(r=>r.sid===arm.sid&&(!place||r.placement===place))?.date;
    const unconfirmed=paired.some(g=>g.days.some(d=>d.date===target&&savedBeforeDayEnd(d)))||
      (uniquePair&&(stage.dailyMeasurements||[]).some(d=>d.date===target&&d.metric==='消耗'&&savedBeforeDayEnd(d)));
    let reason;
    if(calendar.first&&target<calendar.first)reason='新段首个可统计日 '+calendar.first;
    else if(calendar.excluded.has(target))reason=calendar.excluded.get(target)+'仅留档';
    else if(unconfirmed)reason='已有当日快照，待补录完整日数据';
    else if(delayedPartitionDates(stage,[arm.sid,...paired.map(g=>g.controlSid)]).has(target))reason='数据源已标记该分区延迟';
    else if(!paired.length)reason='未匹配到该 SID 的分组报告';
    else reason='该日期尚无完整观测';
    return target+' · '+(place?place+' · ':'')+arm.name+'（'+arm.sid+'） 待出数：'+reason+(last?'；最近完整日 '+last:'');
  }).join(' / ');
  return {groups,uniquePair,readings,pending};
}
function spendReadingLine(r){
  return r.group+' · '+r.date+' · 实际消耗 '+groupNumber(r.control,' 元')+' → '+groupNumber(r.treatment,' 元')+'（'+groupNumber(relativeLift(r.control,r.treatment),'%',true)+'）';
}
function sidSpendLines(result){
  return result?[...result.readings.map(spendReadingLine),result.pending].filter(Boolean):[];
}
function groupTotals(days,side,custom){
  const sum=n=>days.reduce((total,day)=>total+day.values[n*2+side],0);
  const ratio=(a,b,factor=1)=>b?a/b*factor:null;
  const n=days.length,imp=sum(0),click=sum(1),cost=sum(2),deep=sum(3);
  return {imp:ratio(imp,n),click:ratio(click,n),cost:ratio(cost,n),deep:ratio(deep,n),
    ctr:ratio(click,imp,100),cvr:ratio(custom?sum(4):deep,custom?sum(5):click,100),cpa:ratio(cost,deep)};
}
function relativeLift(a,b){return a==null||b==null||a===0?null:(b-a)/a*100;}
function experimentMetricLabel(metric){
  return metric==='点击率'||/^ctr$/i.test(metric)?'CTR':metric;
}
function groupNumber(n,suffix='',signed=false,metric=''){
  if(n==null||!Number.isFinite(n))return '—';
  const rounded=Number(n.toFixed(2));
  return (signed&&rounded>0?'+':'')+(rounded||0).toLocaleString('zh-CN',{minimumFractionDigits:experimentMetricLabel(metric)==='CTR'?2:0,maximumFractionDigits:2})+suffix;
}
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
  return plan.every(v=>Number.isFinite(v)&&v>0)&&plan[0]+plan[1]<=100.000001;
}
// Conditional on the pair total, mutually exclusive, independent first
// assignments are binomial with q = planControl / (planControl + planTreatment).
// P(|deviation| at least this large) is assessed by two one-sided KL bounds.
// Keep the test conservative at small n. A flag is a review prompt only.
function assignmentSignal(counts,plan,tests=1){
  if(!validAssignmentPlan(plan)||!counts?.every(n=>Number.isSafeInteger(n)&&n>=0))return null;
  const n=counts[0]+counts[1],q=plan[0]/(plan[0]+plan[1]);
  if(!Number.isSafeInteger(n)||n<100||n*Math.min(q,1-q)<10)return null;
  const p=counts[0]/n;
  const term=(x,y)=>x>0?x*Math.log(x/y):0;
  const divergence=term(p,q)+term(1-p,1-q);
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
function periodMetrics(group,days){
  const a=groupTotals(days,0,group.custom),b=groupTotals(days,1,group.custom);
  const {actual,traffic,scale,basis,review}=groupTraffic(group,days);
  const metrics={};
  for(const [,key] of groupMetrics){
    const volume=['cost','imp','click','deep'].includes(key);
    const value=volume?(scale==null||b[key]==null?null:b[key]*scale):b[key];
    metrics[key]={control:a[key],treatment:b[key],change:relativeLift(a[key],value),basis:volume?basis:'组内比率'};
  }
  return {metrics,actual,traffic,scale,basis,review};
}
function observationEvidence(stage,group,through=reportToday(),dailyMetric,dailyPair){
  const targetGroup=group||dailyPair;
  const sids=targetGroup?[targetGroup.controlSid,targetGroup.sid].filter(Boolean):undefined;
  const series=dailyMetric==='消耗'?spendSeriesRow(stage):stage;
  const cal=experimentCalendar(group?stage:series,undefined,undefined,sids);
  if(group)cal.placement=group.placement;
  const raw=group?(group.days||[]):dailyRollups(series,currentDaily(series));
  const target=[through,cal.last,stage.expEnd||'9999'].sort()[0];
  const start=[cal.first,cal.observationStart,cal.launch&&revDay(cal.launch,1)].filter(Boolean).sort().at(-1);
  const inWindow=date=>date&&date<=target&&(!start||date>=start)&&!cal.excluded.has(date);
  const days=raw.filter(day=>day.date<=target&&!ordinaryExclusionReason(cal,day));
  const pair=targetGroup?(sids.length?'SID '+sids.join(' / '):'分组 SID 未记录'):'整段指标日报';
  const name=group?[group.name,group.placement].filter(Boolean).join(' · '):series.primaryMetric||'指标日报';
  const detailByDate=new Map();
  for(const day of raw){
    if(inWindow(day.date)){
      const issue=day.rollupReason||(savedBeforeDayEnd(day)?'待确认完整日':'');
      detailByDate.set(day.date,issue?{reason:issue,sid:pair}:null);
    }
  }
  const delayed=new Map();
  for(const part of matchingPartitionDelays(stage,sids)){
    if(!inWindow(part.date))continue;
    if(!delayed.has(part.date))delayed.set(part.date,new Set());
    part.sids.forEach(sid=>delayed.get(part.date).add(sid));
  }
  for(const [date,members] of delayed)detailByDate.set(date,{reason:'分区延迟',sid:'SID '+[...members].join('、')});
  for(const date of cal.excluded.keys()){
    if(start&&date>=start&&date<=target)detailByDate.set(date,null);
  }

  const gaps=[];
  let missing=0;
  function addGap(first,last,reason,sid){
    if(first>last)return;
    missing+=Math.round((Date.parse(last)-Date.parse(first))/86400000)+1;
    const previous=gaps.at(-1);
    if(previous&&previous.reason===reason&&previous.sid===sid&&revDay(previous.last,1)===first)previous.last=last;
    else gaps.push({first,last,reason,sid});
  }
  const missingReason=group?'缺配对日报':'缺指标日报';
  let cursor=start;
  for(const [date,issue] of [...detailByDate].sort(([a],[b])=>a.localeCompare(b))){
    if(cursor&&cursor<date)addGap(cursor,revDay(date,-1),missingReason,pair);
    if(issue)addGap(date,date,issue.reason,issue.sid);
    if(cursor)cursor=revDay(date,1);
  }
  if(cursor&&cursor<=target)addGap(cursor,target,missingReason,pair);

  let basis='未提供入组分母',basisDetail='指标日报仅提供两组指标原值';
  if(group){
    const {actual,traffic,scale,review,basis:trafficBasis}=groupTraffic(group,days);
    const actualDays=days.filter(hasGroupTraffic).length;
    if(actual||scale!=null){
      const label=actual?'实际入组':'计划分流';
      basis=label+' '+traffic.map(v=>groupNumber(v,actual?'':'%')).join(' / ');
      basisDetail=(actual?'按完整日报合计':'按计划比例估算')+'，顺序为对照 / 实验';
      if(!actual&&actualDays)basisDetail+='。实际入组仅覆盖 '+actualDays+'/'+days.length+' 天';
      if(review?.block)basisDetail+='。'+trafficBasis;
      else if(actual&&scale==null){
        basis+='（分母含零）';
        basisDetail+='。入组分母含零，无法折算等流量变化';
      }
    }else{
      basis='缺有效分流分母';
      basisDetail=review?.block?trafficBasis:'等流量比较需要两组实际入组量或有效计划比例';
      if(actualDays)basisDetail+='。实际入组仅覆盖 '+actualDays+'/'+days.length+' 天';
    }
  }
  return {group,targetGroup,name,pair,start,through:target,complete:days.length,missing,gaps,basis,basisDetail};
}

function experimentEvidence(stage,through=reportToday()){
  const arms=knownArms(stage),controls=arms.filter(a=>a.role==='control'),treatments=arms.filter(a=>a.role==='treatment');
  const groups=scopedMetricGroups(stage,arms);
  const entries=groups.map(g=>observationEvidence(stage,g,through));
  const scalarMetric=demandProfile(stage).metricLabel||'消耗';
  const solePair=controls.length===1&&treatments.length===1?{controlSid:controls[0].sid,sid:treatments[0].sid}:null;
  const daily=observationEvidence(stage,null,through,scalarMetric,solePair);
  if((!entries.length&&!treatments.length)||(daily.complete&&(!entries.some(e=>e.complete)||!solePair)))entries.push(daily);
  for(const arm of treatments){
    if(groups.some(g=>g.sid===arm.sid)||solePair&&entries.includes(daily))continue;
    for(const control of controls.length?controls:[{}]){
      const group={name:arm.name,sid:arm.sid,controlSid:control.sid||'',days:[]};
      entries.push(observationEvidence(stage,group,through));
    }
  }
  return entries;
}

function evidenceForReading(evidence,reading){
  if(!reading)return evidence;
  if(reading.metrics){
    return evidence.filter(e=>e.group&&e.group.sid===reading.sid&&e.group.controlSid===reading.controlSid&&e.group.placement===reading.placement&&
      (!e.group.name||reading.group?.startsWith(e.group.name)));
  }
  return evidence.filter(e=>!e.group&&e.name===reading.metric);
}

function evidenceGapText(gap){
  return (gap.first===gap.last?gap.first:gap.first+' 至 '+gap.last)+' · '+gap.sid+' · '+gap.reason;
}
function evidenceSummary(e){
  return e.complete+' 个完整日 · '+e.basis+(e.missing?' · 缺 '+e.missing+' 天':'');
}
function evidenceMarkup(entries,compact=false,labelGroup=false){
  if(!entries.length)return '';
  return entries.map(e=>{
    const last=e.gaps.at(-1);
    if(compact)return '<div class="observation-evidence brief"><strong>判断依据</strong><span>'+esc((labelGroup?e.pair+' · ':'')+evidenceSummary(e))+'</span>'+
      (last?'<small>'+esc(evidenceGapText(last))+'</small>':'')+'</div>';
    const range=e.start?(e.start>e.through?'首个可统计日 '+e.start:'观察日期 '+e.start+' 至 '+e.through):'观察起点未记录，仅核对已有记录';
    const target=e.targetGroup;
    const attrs=target?' data-evidence-target data-control-sid="'+esc(target.controlSid||'')+'" data-sid="'+esc(target.sid||'')+'" data-placement="'+esc(target.placement||'')+'"':'';
    return '<details class="observation-evidence"'+attrs+'><summary><strong>判断依据</strong><span>'+esc(evidenceSummary(e))+'</span></summary>'+
      '<p>'+esc([e.name,e.pair,range].filter(Boolean).join(' · '))+'</p><p>'+esc(e.basisDetail)+'</p>'+
      (last?'<ul>'+e.gaps.map(g=>'<li>'+esc(evidenceGapText(g))+'</li>').join('')+'</ul>':'')+'</details>';
  }).join('');
}

function standupEvidence(row,through=reportToday()){
  if(!(row.experimentId||row.sid||row.metricGroups?.length||row.experimentArms?.length||row.dailyMeasurements?.length||row.segmentHistory?.length||row.state==='实验中'))return '';
  const stage=row.segmentHistory?.length?allSegments(row).find(s=>(!s.start||s.start<=through)&&(!s.closed||through<s.closed)):row;
  if(!stage)return '';
  return experimentEvidence(stage,through).map(e=>{
    const last=e.gaps.at(-1);
    return [e.name&&e.name+'（'+e.pair+'）',evidenceSummary(e),last&&evidenceGapText(last)].filter(Boolean).join(' · ');
  }).join('；');
}

function spendComparison(g,days){
  if(!days.length)return '等待完整日消耗数据。';
  const {metrics,traffic,actual,scale,basis:explanation,review}=periodMetrics(g,days),m=metrics.cost;
  const raw='实际日均消耗：对照 '+groupNumber(m.control,' 元')+' / 实验 '+groupNumber(m.treatment,' 元')+'（原值变化 '+groupNumber(relativeLift(m.control,m.treatment),'%',true)+'）';
  const basis=(actual?'实际入组量 ':'计划分流估算 ')+traffic.map(v=>groupNumber(v,actual?'':'%')).join(' / ');
  if(scale==null&&review?.block)return raw+'；'+explanation+'。';
  if(scale==null)return raw+(actual?'；等流量变化：入组量为零（'+basis+'）。':'；等流量变化：待补两组入组量或计划分流比例。');
  return raw+'；按对照组流量折算：实验 '+groupNumber(m.treatment*scale,' 元')+'，变化 '+groupNumber(m.change,'%',true)+'（'+basis+'）。';
}
function periodReading(stage,g,key,days=groupDays(stage,g)){
  if(!days.length)return null;
  const {metrics,scale,basis,actual,traffic,review}=periodMetrics(g,days),m=metrics[key];
  const [label]=groupMetrics.find(([,k])=>k===key);
  const volume=['imp','cost','click','deep'].includes(key);
  return {date:days.at(-1).date,start:days[0].date,days:days.length,assigned:actual?traffic:null,kind:days.length+' 个完整日',sid:g.sid,controlSid:g.controlSid,
    group:[g.name,g.sid&&'（'+(g.controlSid||'—')+' / '+g.sid+'）'].filter(Boolean).join(''),placement:g.placement,metric:label,
    unit:({ctr:'%',cvr:'%',cost:'元',cpa:'元'})[key]||'次',control:m.control,treatment:m.treatment,change:m.change,
    comparison:volume&&!g.externalBasis?'等流量变化':'相对变化',basis:volume?(scale==null&&!review?.block?'缺少有效分流量':basis):'期间合计比率',
    metrics:groupMetrics.filter(([,k])=>k!==key).map(([label,k])=>({label,lift:metrics[k].change}))};
}
function dailyPeriodReading(series){
  if(!series.length)return null;
  const first=series[0],last=series.at(-1),mean=k=>series.reduce((n,s)=>n+Number(s[k]),0)/series.length;
  return {...first,metric:experimentMetricLabel(first.metric),start:last.date,days:series.length,kind:series.length+' 个完整日 · 逐日均值',
    control:mean('control'),treatment:mean('treatment'),comparison:'原值变化',basis:'原始日报均值'};
}
function groupFindings(days,custom,group){
  if(!days.length)return '暂无可统计的完整自然日。';
  const a=groupTotals(days,0,custom),b=groupTotals(days,1,custom);
  const lines=['实际日均消耗 '+groupNumber(a.cost,' 元')+' → '+groupNumber(b.cost,' 元')+'（'+groupNumber(relativeLift(a.cost,b.cost),'%',true)+'），实际深转化 '+groupNumber(relativeLift(a.deep,b.deep),'%',true)+'，CVR '+groupNumber(relativeLift(a.cvr,b.cvr),'%',true)+'，CPA '+groupNumber(relativeLift(a.cpa,b.cpa),'%',true)+'（相对对照组）。'];
  if(group){
    const result=periodMetrics(group,days);
    lines.unshift('等流量消耗变化 '+groupNumber(result.metrics.cost.change,'%',true)+'（'+(result.scale==null?'缺少有效分流量':result.basis)+'）。');
  }
  let streak=0;
  for(let i=days.length-1;i>=0;i--){
    if(i<days.length-1 && revDay(days[i].date,1)!==days[i+1].date)break;
    if(days[i].values[7]<=days[i].values[6])break;
    streak++;
  }
  if(streak)lines.push('截至 '+days.at(-1).date+'，深转化连续 '+streak+' 个自然日高于对照。');
  const breakdown=[];
  for(const [label,kinds] of [['工作日',['workday','makeup']],['周末',['weekend']]]){
    const subset=days.filter(d=>kinds.includes(chinaCalendarDay(d.date).kind));
    const lift=relativeLift(groupTotals(subset,0,custom).cvr,groupTotals(subset,1,custom).cvr);
    if(subset.length&&lift!=null)breakdown.push(label+' '+groupNumber(lift,'%',true)+'（'+subset.length+' 天）');
  }
  if(breakdown.length)lines.push('CVR 相对变化：'+breakdown.join('，')+'。');
  return lines.join(' ');
}
function safeHttpUrl(value){
  try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
// Sources supply observations and their comparison basis. Both render the same ordinary report.
function ordinaryReportLayout({summary,core,context='',trend,groups}){
  return summary+core+context+trend+groups;
}
function staticExperimentReport(title,content){
  const body=document.createElement('template');body.innerHTML=content;
  for(const el of body.content.querySelectorAll('button,.inspect-day,[data-did-result][hidden]'))el.remove();
  for(const select of body.content.querySelectorAll('select'))select.replaceWith(select.selectedOptions[0]?.textContent||'');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+esc(title)+'</title><style>'+
    'body{font:16px/1.5 system-ui;margin:2em;color:#26372d}table{border-collapse:collapse}th,td{border:1px solid #ccd5cb;padding:.45em;text-align:center}'+
    '.experiment-takeaway{display:flex;gap:1em;flex-wrap:wrap}.experiment-takeaway>div,.core-readout{padding:12px;margin:10px 0;background:#f0f5ed}'+
    '.experiment-takeaway strong,.experiment-takeaway small{display:block}.experiment-quality span{margin-right:1em}svg{width:100%;max-width:760px;display:block}'+
    '.external-key span{margin-right:1em}.tablewrap,.strategy-matrix{overflow:auto}.strategy-matrix th,.strategy-matrix td{white-space:nowrap}.exp-delta-up{color:#ae3235}.exp-delta-down{color:#187149}.exp-delta-flat{color:#5d665f}a{overflow-wrap:anywhere}</style><h1>'+esc(title)+'</h1>'+body.innerHTML+'</html>';
}
function downloadExperimentDocument(title,content){
  const html=staticExperimentReport(title,content);
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download=title+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function reportTakeawayCard(title,delta,period,quality,basis,evidence=''){
  return '<div><span>'+esc(title)+'</span><strong>'+esc(delta||'—')+'</strong>'+
    (period?'<small class="reading-period">'+esc(period)+'</small>':'')+
    '<p class="experiment-quality">'+quality+'</p><small>'+esc(basis)+'</small>'+evidence+'</div>';
}
function reportCoreSection(scope,content){
  return '<section class="experiment-core"><h3>核心指标 · '+esc(scope)+'</h3>'+content+'</section>';
}
function experimentChangeCell(value,unit='%',unavailable='—',metric='',annotation=''){
  if(!Number.isFinite(value))return '<td class="exp-delta-flat">'+esc(unavailable)+'</td>';
  const direction=value>0?'up':value<0?'down':'flat';
  const text=value!==0&&Number(Math.abs(value).toFixed(2))===0?
    (value>0?'↑':'↓')+' <0.01'+unit:groupNumber(value,unit,true,metric);
  return '<td class="exp-delta-'+direction+'">'+esc(text)+annotation+'</td>';
}
function experimentChangeTable(headers,rows,metric){
  return '<div class="monitor-scroll"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(([label,a,b,change])=>'<tr><th scope="row">'+esc(label)+'</th><td>'+esc(a)+'</td><td>'+esc(b)+'</td>'+experimentChangeCell(change,'%','—',metric||label)+'</tr>').join('')+'</tbody></table></div>';
}
function experimentSpendDescription(pair){
  const a=pair.a.cost,b=pair.b.cost;
  if(!Number.isFinite(a)||!Number.isFinite(b))return pair.name+' 暂无成对数据';
  if(a===b)return pair.name+' 持平（'+groupNumber(a,' 元')+'）';
  if(a===0)return pair.name+' 从 0 元涨至 '+groupNumber(b,' 元');
  const change=relativeLift(a,b),amount=Math.abs(change);
  const size=Number(amount.toFixed(2))===0?'不足 0.01%':groupNumber(amount,'%');
  return pair.name+(change>0?' 上涨':' 下跌')+size;
}
function reportCoreTable({title,range,basis,evidence='',headers,rows}){
  return '<div class="core-readout"><p><strong>'+esc(title)+'</strong> · '+esc(range)+'</p><p class="exp-note">'+esc(basis)+'</p>'+
    evidence+experimentChangeTable(headers,rows)+'</div>';
}
function reportTrendSection(scope,selector,legend,plot){
  return '<section class="core-trend"><div class="exp-caption"><h3>逐日趋势 · '+esc(scope)+'</h3>'+selector+'</div>'+legend+
    '<div class="core-trend-plot">'+plot+'</div></section>';
}
function reportComparisonMatrix(a,b,headers,groupCells,notes){
  const block=html=>'<td rowspan="'+groupMetrics.length+'">'+html+'</td>';
  const body=groupMetrics.map(([label,key,unit],i)=>{
    const diff=a[key]==null||b[key]==null?null:b[key]-a[key];
    return '<tr>'+(i===0?groupCells.map(block).join(''):'')+'<th scope="row">'+label+'</th><td>'+groupNumber(a[key],unit,false,key)+'</td><td>'+
      groupNumber(b[key],unit,false,key)+'</td>'+experimentChangeCell(diff,unit?' pp':'','—',key)+experimentChangeCell(relativeLift(a[key],b[key]),'%','—',key)+
      (i===0&&notes?block(notes):'')+'</tr>';
  }).join('');
  return '<div class="tablewrap group-matrix"><table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}
function groupTable(stage,g,period){
  const days=groupDays(stage,g,period),a=groupTotals(days,0,g.custom),b=groupTotals(days,1,g.custom);
  const link=safeHttpUrl(g.screenshot);
  const cells=['<strong>'+esc(g.name)+'</strong><br>'+esc(groupNumber(g.share,'%')),esc(g.sid||stage.sid||'—'),
    '对照组：'+esc(g.controlStrategy||'待补充')+'<br>实验组：'+esc(g.change||'待补充'),
    link?'<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">查看截图</a>':'—'];
  const notes=esc(groupFindings(days,g.custom,g))+(g.note?'<p>复盘备注：'+esc(g.note)+'</p>':'');
  const scope=days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整观测日':'暂无完整观测日';
  return '<p class="exp-note">'+esc(spendComparison(g,days))+'</p><p class="exp-note">'+scope+'，原始日报 '+(g.days||[]).length+' 条。规模指标取日均值，CTR、CVR、CPA 按期间分子和分母汇总计算。CVR 口径：'+(g.custom?'自定义转化数 / 基数':'深转化 / 点击')+'。两组规模按录入口径对比。</p>'+
    (days.length?'<details><summary>纳入统计的日期（'+days.length+' 天）</summary><p>'+esc(days.map(d=>d.date).join('、'))+'</p></details>':'')+
    reportComparisonMatrix(a,b,['分组 / 流量','实验 SID','分组策略','线上截图','指标','对照组'+(g.controlSid?'（'+g.controlSid+'）':''),'实验组','原值绝对差','原值相对差','结论'],cells,notes);
}
function coreMetricTable(stage,group,includeEvidence=true){
  const days=group?groupDays(stage,group):[];
  const samples=group?[]:[dailyPeriodReading(completeSpendDays(stage)),dailyPeriodReading(completeDaily(stage))].filter(Boolean);
  const stats=group?periodMetrics(group,days):null;
  const range=group?(days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整日':'等待完整日数据'):'逐日均值';
  const rows=orderedMetrics(groupMetrics,stage.reportOrder).map(([label,key,unit])=>{
    const sample=samples.find(s=>experimentMetricLabel(s.metric)===label);
    const m=stats?.metrics[key]||sample||{};
    return [label,groupNumber(m.control,unit,false,key),groupNumber(m.treatment,unit,false,key),stats?m.change:relativeLift(m.control,m.treatment)];
  });
  const basis=stats?(stats.scale==null&&!group.mergedPlacements?'规模指标缺少有效分流量，暂无法折算':stats.basis)+' · 规模取日均，比例按合计计算':samples.map(s=>s.metric+' '+s.start+' 至 '+s.date+' · '+s.days+' 天').join(' / ');
  return reportCoreTable({title:group?[group.name,group.controlSid&&group.sid&&'（'+group.controlSid+' / '+group.sid+'）'].filter(Boolean).join(' '):'指标日报',range,basis,
    evidence:includeEvidence?evidenceMarkup(group?[observationEvidence(stage,group)]:experimentEvidence(stage).filter(e=>!e.group)):'',
    headers:['核心指标','对照组','实验组',stats?'变化（规模按等流量）':'原值变化'],rows});
}
// A shared baseline and the row labels are outside the comparison column groups.
function focusStrategyMatrix(table,key){
  if(!table?.tHead)return;
  const heads=[...table.tHead.rows[0].querySelectorAll('[data-overview-pair]')];
  const matched=heads.some(h=>h.dataset.overviewPair===key);
  const columns=[];
  for(const h of heads){
    const active=h.dataset.overviewPair===key;
    h.classList.toggle('active-pair',active);
    h.classList.toggle('other-pair',matched&&!active);
    for(let i=0;i<h.colSpan;i++)columns.push(matched&&!active);
  }
  if(!columns.length)return;
  for(const row of [...table.rows].slice(1)){
    const offset=row.cells.length-columns.length;
    columns.forEach((hide,i)=>row.cells[offset+i]?.classList.toggle('other-pair',hide));
  }
  const scroller=table.parentElement;
  if(scroller.dataset.selectedPair!==key){
    scroller.dataset.selectedPair=key||'';
    scroller.scrollLeft=0;
  }
}
function orderedMetrics(metrics,order){
  if(!order)return metrics;
  const rank=key=>order.includes(key)?order.indexOf(key):order.length;
  return [...metrics].sort((a,b)=>rank(a[1])-rank(b[1]));
}
function strategyMetricTable(pairs,common,normalized,metrics=groupMetrics,method='ordinary'){
  const first=pairs[0];
  const head=tag=>'<th scope="col">'+esc(tag)+'</th>';
  const did=method==='did';
  const volume=key=>['cost','imp','click','deep'].includes(key);
  const valueCell=(pair,side,key,unit)=>{
    const value=pair[side][key],days=pair.totalDays;
    // Only the ordinary overview supplies totals. Placement tables and DID already use means.
    const daily=volume(key)&&Number.isSafeInteger(days)&&days>0&&Number.isFinite(value)
      ?'<small class="overview-daily">日均 '+esc(groupNumber(value/days,unit,false,key))+'</small>':'';
    return '<td>'+esc(groupNumber(value,unit,false,key))+daily+'</td>';
  };
  const changes=(pair,key,unit)=>{
    if(did){
      const effect=pair.effects[key],reference=pair.a[key];
      const netUnit=unit.trim()==='%'?' 个百分点':unit;
      return experimentChangeCell(effect,netUnit,'—',key)+experimentChangeCell(reference>0&&Number.isFinite(effect)?100*effect/reference:null,'%', '—',key);
    }
    const raw=relativeLift(pair.a[key],pair.b[key]);
    const adjusted=volume(key)&&Number.isFinite(pair.scale)&&pair.b[key]!=null?relativeLift(pair.a[key],pair.b[key]*pair.scale):null;
    const annotation=pair.flow?reportReview.cell(pair.flow,key,pair.a[key],pair.b[key]):'';
    return experimentChangeCell(raw,'%', '—',key,annotation)+(normalized?experimentChangeCell(adjusted):'');
  };
  const shareHead=common?'<th rowspan="2" scope="col">'+esc(first.control)+'</th>':'';
  const headers='<tr><th rowspan="2" scope="col">核心指标</th>'+shareHead+pairs.map(p=>'<th scope="colgroup"'+(p.pairKey?' data-overview-pair="'+esc(p.pairKey)+'"':'')+' colspan="'+(2+Number(!common)+Number(normalized)+Number(did))+'">'+esc(p.name)+'</th>').join('')+'</tr><tr>'+
    pairs.map(p=>(common?'':head(p.control))+head('实验值')+(did?head('净变化')+head('相对净变化'):head('原值变化'))+(normalized?head('等流量变化'):'')).join('')+'</tr>';
  const body=metrics.map(([label,key,unit])=>'<tr><th scope="row">'+esc(label)+'</th>'+(common?valueCell(first,'a',key,unit):'')+
    pairs.map(p=>(common?'':valueCell(p,'a',key,unit))+valueCell(p,'b',key,unit)+changes(p,key,unit)).join('')+'</tr>').join('');
  return '<div class="monitor-scroll strategy-matrix" tabindex="0" aria-label="策略对照指标"><table><thead>'+headers+'</thead><tbody>'+body+'</tbody></table></div>';
}
// A baseline column is shared only when it represents the same observations.
function strategyComparisonTables(comparisons,dayBasis='各组共同出数的完整日',order){
  const buckets=new Map();
  for(const pair of comparisons){
    if(!buckets.has(pair.scope))buckets.set(pair.scope,[]);
    buckets.get(pair.scope).push(pair);
  }
  return [...buckets.values()].map(pairs=>{
    const first=pairs[0],common=pairs.every(p=>p.baseline===first.baseline);
    const normalized=pairs.some(p=>Number.isFinite(p.scale));
    const bases=new Set(pairs.map(p=>p.basis));
    const dates=!common?'<details><summary>查看各策略纳入日期</summary>'+pairs.map(p=>'<p>'+esc(p.name+' · '+(p.dates.join('、')||'暂无完整日'))+'</p>').join('')+'</details>':'';
    const notes=(bases.size===1?first.basis:pairs.map(p=>p.name+'：'+p.basis).join('；'))+(normalized?'。等流量变化仅用于规模指标。':'');
    const description='按'+dayBasis+'比较日均消耗原值，'+pairs.map(experimentSpendDescription).join('，')+'。';
    return '<div class="core-readout"><p><strong>'+esc([first.place,first.control].filter(Boolean).join(' · '))+'</strong> · '+
      esc(common?first.range:pairs.map(p=>p.name+' '+p.range).join('；'))+'</p><p class="strategy-description">'+esc(description)+'</p>'+strategyMetricTable(pairs,common,normalized,orderedMetrics(groupMetrics,order))+'<small>'+esc(notes)+'</small>'+dates+'</div>';
  }).join('');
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
function workspaceComparisonTables(stage,groups){
  const arms=knownArms(stage);
  function pair(group,days,index,full){
    const a=groupTotals(days,0,group.custom),b=groupTotals(days,1,group.custom);
    const traffic=groupTraffic(group,days);
    const control=arms.find(arm=>arm.role==='control'&&arm.sid===group.controlSid)?.name||'基线';
    return {scope:JSON.stringify([group.controlSid||['unknown',index]]),place:group.mergedPlacements?'版位合计':group.placement,
      dates:days.map(d=>d.date),control:full&&group.controlSid?control+' · '+group.controlSid:control,name:group.name,
      baseline:JSON.stringify(days.map(day=>[day.date,...day.values.filter((_,i)=>i%2===0)])),
      range:days.length?days[0].date+' 至 '+days.at(-1).date+' · '+days.length+' 个完整日':'暂无完整日',
      a,b,scale:full?traffic.scale:null,basis:full?(traffic.scale==null&&!group.mergedPlacements&&!traffic.review?.block?'缺少有效分流量，无法折算等流量变化':traffic.basis):'规模指标取日均，比率按同期分子、分母的合计值计算。'};
  }
  return workspaceComparisonScopes(stage,groups).map(({entries,shared})=>{
    const raw=entries.map(({group,days},i)=>pair(group,days.filter(d=>shared.has(d.date)),i,false));
    const otherDates=new Set(entries.flatMap(({days})=>days.filter(d=>!shared.has(d.date)).map(d=>d.date)));
    const main=shared.size?strategyComparisonTables(raw,undefined,stage.reportOrder):'<p class="exp-empty">当前版位暂无各组共同出数的完整日。</p>';
    const counts=otherDates.size?'另有 '+otherDates.size+' 天仅部分组有数据。':'';
    const full=entries.map(({group,days},i)=>pair(group,days,i,true));
    const detail=otherDates.size||full.some(p=>p.scale!=null)||entries.some(e=>e.group.mergedPlacements)?
      '<details class="pair-observations"><summary>各策略完整日与分流口径</summary>'+strategyComparisonTables(full,'各策略分别纳入的完整日',stage.reportOrder)+'</details>':'';
    return main+(counts?'<p class="exp-note">'+counts+'</p>':'')+detail;
  }).join('');
}
function automaticPlacementTotals(stage){
  const places=trackPlacements(stage);
  if(places.length<2)return '';
  const arms=sourceArmDefaults(stage);
  const groups=[],missing=[];
  for(const arm of arms.groups){
    const sources=manualSidSources(stage,{controlSids:arms.controls,treatmentSids:arm.sids});
    const totals=mergePlacementSources(sources,places);
    groups.push(...totals.map(s=>({...s.group,name:arm.name,days:s.days})));
    if(!totals.length)missing.push(arm.name);
  }
  const pending=missing.length?'<p class="exp-note">'+esc(missing.join('、'))+' · 暂无所选版位均已出数的完整日。</p>':'';
  return '<details class="experiment-core"'+(stage.mergeTrackingPlacements?' open':'')+'><summary>版位合计 · '+esc(places.join('、'))+'</summary>'+workspaceComparisonTables(stage,groups)+pending+'</details>';
}
function experimentCorePanel(stage,linked=sidSpendReadings(stage)){
  const groups=linked?.groups||scopedMetricGroups(stage);
  return reportCoreSection(stage.reportPeriod?analysisTemplates.periodLabel(stage.reportPeriod):'本段全部完整日',groups.length?workspaceComparisonTables(stage,groups):(linked&&!linked.uniquePair?'':coreMetricTable(stage,null,false))+'<p class="exp-note">在「实验分组报告」录入曝光、点击、消耗和深转化后，可计算全部七项指标。</p>');
}

function groupReportPanel(row,stage,groups=scopedMetricGroups(stage)){
  const stored=(stage.reportOriginal||stage).metricGroups||[];
  const storedIndex=g=>stored.findIndex(item=>item===g||(!item.custom&&!g.custom&&item.sid===g.sid&&item.controlSid===g.controlSid&&(item.placement||'')===(g.placement||'')));
  const visible=new Set(groups.map(storedIndex));
  const others=stage.closed?[]:stored.map((g,index)=>visible.has(index)||stage.reportOriginal&&!stage.metricGroups.includes(g)?null:{g,index}).filter(Boolean);
  const attrs=' data-report-row="'+row.id+'" data-report-stage="'+stage.number+'"';
  return '<section class="group-review"><div class="exp-caption"><h3>实验分组报告</h3><div class="exp-actions">'+
    (!stage.closed?'<button class="outline" data-group-add'+attrs+'>录入分组日报</button>':'')+
    (groups.length?'':'<button class="outline" data-group-example>查看示例报告</button>')+'</div></div>'+
    (groups.length?groups.map(g=>'<details><summary>'+esc(g.name)+'</summary>'+(!stage.closed&&storedIndex(g)>=0?'<button class="outline" data-group-edit="'+storedIndex(g)+'"'+attrs+'>编辑分组日报</button>':'')+groupTable(stage,g)+'</details>').join(''):
    '<p class="exp-note">录入各组每日曝光、点击、消耗和深转化，生成七项指标的对照表与结论。</p>')+
    (others.length?'<details><summary>其他已录入分组（'+others.length+'）</summary>'+others.map(({g,index})=>'<button class="outline" data-group-edit="'+index+'"'+attrs+'>'+esc([g.name,g.placement].filter(Boolean).join(' · '))+' · 编辑</button>').join('')+'</details>':'')+'</section>';
}
function singleGroupDay(custom){
  const labels=[...baseColumns,...(custom?['CVR 转化数','CVR 基数']:[]),'入组量（可选）'];
  return '<table><thead><tr><th>指标</th><th>对照组</th><th>实验组</th></tr></thead><tbody>'+
    labels.map(n=>'<tr><th>'+n+'</th>'+['对照组','实验组'].map(side=>'<td><input type="number" min="0" step="any" data-day-value aria-label="'+side+n+'"></td>').join('')+'</tr>').join('')+'</tbody></table>';
}
function reportArmField(row,role,selected,locked){
  const options=knownArms(row).filter(a=>a.role===role),control=role==='control';
  const chosen=selected||(options.length===1?options[0].sid:'');
  return '<label class="field">'+(control?'对照组':'实验组')+'<select required data-report-arm="'+role+'" name="'+(control?'controlSid':'sid')+'" '+(locked?'disabled':'')+'>'+
    '<option value="">请选择</option>'+options.map(a=>'<option value="'+esc(a.sid)+'" '+(a.sid===chosen?'selected':'')+'>'+esc(a.name+' · '+a.sid)+'</option>').join('')+'</select>'+
    '<small>'+esc(options.find(a=>a.sid===chosen)?.strategy||'')+'</small></label>';
}
function confirmGroupDates(days,today){
  const pending=days.filter(day=>day.date<today&&savedBeforeDayEnd(day));
  if(!pending.length)return '';
  return '<fieldset><legend>确认完整日数据</legend><p>核对分区已出齐后，勾选对应日期并保存。</p>'+
    pending.map(day=>'<label class="person-choice"><input type="checkbox" name="confirmDay" value="'+esc(day.date)+'">'+esc(day.date)+'</label>').join('')+'</fieldset>';
}
function reconcileGroupDays(prior,parsed,confirmed,now){
  const previous=new Map((prior?.days||[]).map(day=>[day.date,day]));
  const revisions=[...(prior?.revisions||[])];
  const days=parsed.map(day=>{
    const old=previous.get(day.date);
    if(!old)return day;
    previous.delete(day.date);
    const same=JSON.stringify(old.values)===JSON.stringify(day.values)&&JSON.stringify(old.traffic)===JSON.stringify(day.traffic);
    const pending=savedBeforeDayEnd(old);
    const confirm=pending&&confirmed.has(day.date)&&!savedBeforeDayEnd(day);
    if(same&&!confirm)return old;
    revisions.push({...old,supersededAt:now});
    if(same)return {...old,confirmedAt:now};
    if(pending)return {...day,confirmedAt:confirm?now:null};
    return day;
  });
  for(const old of previous.values())revisions.push({...old,supersededAt:now});
  return {days,revisions};
}
function groupEditor(row,index){
  const arms=knownArms(row),mapped=['control','treatment'].every(role=>arms.some(a=>a.role===role));
  if(index<0&&!mapped){
    segmentForm(row);toast('请先在实验配置中登记分组与 SID。');return;
  }
  const g=row.metricGroups?.[index]||{},custom=!!g.custom;
  const field=(label,name,value,attrs='')=>'<label class="field">'+label+'<input name="'+name+'" value="'+esc(value??'')+'" '+attrs+'></label>';
  const initialShare=role=>{
    const sid=role==='control'?g.controlSid:g.sid;
    const matches=arms.filter(a=>a.role===role&&(!sid||a.sid===sid));
    const recorded=role==='control'?g.controlShare:g.share;
    return matches.length===1&&(recorded==null||recorded===matches[0].share)?matches[0].share:undefined;
  };
  const tableText=(g.days||[]).map(d=>[d.date,...d.values,...(d.traffic||[])].join('\t')).join('\n');
  openDialog(dhead('分组日报',row.title)+'<form id="metric-group-form" data-row="'+row.id+'" data-run="'+runNumber(row)+'" data-index="'+index+'"><div class="dbody">'+
    '<div class="formgrid">'+field('报告名称','name',g.name,'maxlength="80" '+(mapped?'placeholder="默认使用实验组名"':'required'))+field('报告对照组分流（%，可选）','controlShare',g.controlShare??initialShare('control'),'type="number" step="any" min="0" max="100" '+(initialShare('control')!=null?'readonly':''))+field('报告实验组分流（%，可选）','share',g.share??initialShare('treatment'),'type="number" step="any" min="0" max="100" '+(initialShare('treatment')!=null?'readonly':''))+
    (mapped?reportArmField(row,'control',g.controlSid,!!g.days?.length)+reportArmField(row,'treatment',g.sid,!!g.days?.length):
      field('已登记对照 SID','controlSid',g.controlSid,'readonly')+field('已登记实验 SID','sid',g.sid??row.sid,'readonly'))+'<p class="exp-note">本段上线日 · '+esc(experimentCalendar(row).launch||'待配置')+'</p>'+'</div>'+
    '<div class="formgrid">'+field('数据所属流量版位','placement',g.placement??(trackPlacements(row).length===1?trackPlacements(row)[0]:''),'maxlength="120"')+field('验证点','hypothesis',g.hypothesis,'maxlength="500"')+'</div>'+
    (mapped?'':field('对照组策略','controlStrategy',g.controlStrategy,'maxlength="500"')+field('实验组策略','change',g.change,'required maxlength="500"'))+field('线上截图链接','screenshot',g.screenshot,'type="url" maxlength="2000"')+
    '<label class="field">CVR 口径<select name="custom"><option value="0">深转化 / 点击</option><option value="1" '+(custom?'selected':'')+'>自定义转化数 / 基数</option></select></label>'+
    '<details class="single-day"><summary>逐项填写一天的数据</summary>'+field('统计日','entryDate',revDay(reportToday(),-1),'type="date"')+'<div class="day-grid">'+singleGroupDay(custom)+'</div><button type="button" class="outline" data-append-group-day>填入下方日报</button></details>'+
    '<label class="field">逐日数据（支持从 Excel 粘贴）<small id="group-input-columns">'+groupColumns(custom).join(' ｜ ')+'</small><textarea name="days" rows="6" wrap="off" placeholder="每行一个日期，用制表符或逗号分列">'+esc(tableText)+'</textarea></label>'+
    '<p class="exp-note">两组使用可比流量口径。消耗单位为元，每行填写当日值；上线或切换当天只留档。当天采集的数据从次日起可按日期确认。</p>'+confirmGroupDates(g.days||[],reportToday())+
    '<label class="field">复盘备注<textarea name="note" maxlength="1500">'+esc(g.note||'')+'</textarea></label><p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存并生成报告</button></div></form>');
}
function sampleGroupReport(){
  const group={name:'示例 · 提示文案 B',share:40,sid:'示例 B1、B2',controlSid:'示例 A1',change:'调整底部提示文案',days:[
    {date:'2026-11-13',values:[10000,10200,200,210,600,608,20,22],updatedAt:'2026-11-14T10:00:00+08:00'},
    {date:'2026-11-14',values:[12000,12100,216,224,630,631,21,24],updatedAt:'2026-11-15T10:00:00+08:00'}]};
  return groupTable({},group);
}
document.addEventListener('change',e=>{
  if(e.target.matches('[data-report-arm]')){
    const row=rows.find(r=>r.id===Number(e.target.form.dataset.row));
    const arm=row&&knownArms(row).find(a=>a.role===e.target.dataset.reportArm&&a.sid===e.target.value);
    e.target.nextElementSibling.textContent=arm?.strategy||'';
    if(e.target.form.dataset.index==='-1'){
      const share=e.target.form.elements[e.target.dataset.reportArm==='control'?'controlShare':'share'];
      share.value=arm?.share??'';share.readOnly=arm?.share!=null;
    }
  }
  if(e.target.form?.id==='metric-group-form'&&e.target.name==='custom'){
    const custom=e.target.value==='1';
    document.querySelector('#group-input-columns').textContent=groupColumns(custom).join(' ｜ ');
    e.target.form.querySelector('.day-grid').innerHTML=singleGroupDay(custom);
  }
});
document.addEventListener('click',e=>{
  if(e.target.closest('[data-append-group-day]')){
    const form=e.target.closest('form'),error=form.querySelector('.exp-error'),daily=form.elements.days;
    try{
      const date=form.elements.entryDate.value,custom=form.elements.custom.value==='1';
      const values=[...form.querySelectorAll('[data-day-value]')].map(input=>input.value);
      const line=[date,...values].join('\t');
      parseGroupDays(line,custom,new Date().toISOString());
      const lines=daily.value.split(/\r?\n/).filter(t=>t.trim() && t.split(/[\t,，]/)[0].trim()!==date);
      daily.value=[...lines,line].join('\n');error.textContent='';daily.focus();
    }catch(err){error.textContent=err.message;}
    return;
  }
  const b=e.target.closest('[data-group-add],[data-group-edit],[data-group-export],[data-group-example]');
  if(!b)return;
  if(b.hasAttribute('data-group-example')){openDialog(dhead('示例报告')+'<div class="dbody">'+sampleGroupReport()+'</div>');return;}
  const row=rows.find(r=>r.id===Number(b.dataset.reportRow)),stage=row&&allSegments(row).find(s=>s.number===Number(b.dataset.reportStage));
  if(!stage)return;
  if(!b.hasAttribute('data-group-export')){
    if(!stage.closed)groupEditor(row,b.hasAttribute('data-group-add')?-1:Number(b.dataset.groupEdit));
    return;
  }
  const filtered=reportAnalysisStage(overviewStage(row,stage),reportPlacementScope(companyId,row.id,stage),b.dataset.reportMethod);
  const dateNote=filtered.reportDateFilter?reportDates.note(filtered.reportDateFilter):'';
  if(b.dataset.reportMethod==='did'){
    const title='AD-'+row.id+' 第 '+stage.number+' 段 · 工作区 DID 报告';
    const report=document.querySelector('#exp-content [data-workspace-report] #experiment-analysis');
    const picker=report?.closest('[data-workspace-report]')?.querySelector('.report-group-choice');
    if(picker&&!report.querySelector('[data-did-result]:not([hidden])')){toast('请先选择比较分组');return;}
    const snapshot=report?.cloneNode(true),choice=picker?.querySelector('select')?.value;
    if(snapshot&&picker&&!report.contains(picker))snapshot.prepend(picker.cloneNode(true));
    for(const option of snapshot?.querySelectorAll('[data-did-detail] option')||[])option.toggleAttribute('selected',option.value===choice);
    downloadExperimentDocument(title,dateNote+'<p>工作区数据 · '+esc(segmentLabel(stage))+' · '+esc(trackPlacements(filtered).join('、'))+'</p>'+(snapshot?.innerHTML||didPanel(filtered,true)));
    return;
  }
  const linked=sidSpendReadings(filtered),groups=linked?.groups||scopedMetricGroups(filtered);
  const report=workspaceOrdinaryReport(row,filtered,{...row,...filtered},linked,groups,true);
  const source=document.querySelector('#exp-content [data-workspace-report]');
  const currentPlot=source?.querySelector('[data-core-trend]');
  const snapshot=document.createElement('div');snapshot.innerHTML=report;
  if(currentPlot){
    const selector=snapshot.querySelector('[data-core-trend]');
    if(selector){
      snapshot.querySelector('.core-trend').innerHTML=currentPlot.closest('.core-trend').innerHTML;
      snapshot.querySelector('[data-core-trend]').replaceWith(currentPlot.selectedOptions[0]?.textContent||'');
    }
  }
  const html=staticExperimentReport(row.title+' · 实验报告',dateNote+'<p>工作区数据 · '+esc(segmentLabel(stage))+'</p><p>流量版位 · '+
    esc(trackPlacements(filtered).join('、')||'全部版位')+'</p>'+armOverview(stage)+segmentStartNotice(stage)+'<h2>普通实验分析</h2>'+snapshot.innerHTML+
    manualRecords(filtered).map(record=>'<h2>自定义对照 · '+esc(record.name)+'</h2>'+manualResults(filtered,record)).join('')+
    ((filtered.didWindows||[]).length?'<h2>DID 分析（双重差分）</h2>'+filtered.didWindows.map(w=>'<p>'+esc(didReportLine({...filtered,id:row.id},w,experimentCalendar(stage).last))+'</p>').join(''):''));
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');
  a.href=url;a.download='实验报告-AD-'+row.id+'-第'+stage.number+'段.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='metric-group-form')return;e.preventDefault();
  const button=form.querySelector('[type="submit"]');button.disabled=true;
  try{
    const row=rows.find(r=>r.id===Number(form.dataset.row));
    if(!row||row.archived||runNumber(row)!==Number(form.dataset.run))throw Error('实验分段已变化，请重新打开。');
    const f=new FormData(form),get=k=>String(f.get(k)||'').trim(),groups=[...(row.metricGroups||[])],index=Number(form.dataset.index);
    const prior=groups[index],custom=get('custom')==='1',now=new Date().toISOString();
    const parsed=parseGroupDays(get('days'),custom,now),screenshot=get('screenshot');
    if(screenshot&&!safeHttpUrl(screenshot))throw Error('请填写 HTTP 或 HTTPS 截图链接。');
    const sid=form.elements.sid.value.trim(),controlSid=form.elements.controlSid.value.trim();
    const treatment=knownArms(row).find(a=>a.role==='treatment'&&a.sid===sid);
    const control=knownArms(row).find(a=>a.role==='control'&&a.sid===controlSid);
    if(row.experimentArms&&(!control||!treatment))throw Error('请选择本段配置中的对照组和实验组。');
    const change=treatment?.strategy||get('change'),controlStrategy=control?.strategy||get('controlStrategy');
    const name=get('name')||treatment?.name;
    if(!name||!change)throw Error('请填写分组名称和实验组策略。');
    const today=reportToday();
    // Only the first segment can keep pre-launch observations for its explicitly matched SID pair.
    const permitsBaseline=runNumber(row)===1&&control&&treatment;
    if(parsed.some(d=>d.date>today||(row.expStartMode==='inherit'?d.date<row.expStart||d.date===row.sidStart||row.priorSwitchDays?.includes(d.date):!permitsBaseline&&row.sidStart&&d.date<row.sidStart)))throw Error('日报日期须在本段范围内且不能晚于今天。');
    const {days,revisions}=reconcileGroupDays(prior,parsed,new Set(f.getAll('confirmDay')),now);
    const controlShare=get('controlShare')===''?null:Number(get('controlShare'));
    const share=get('share')===''?null:Number(get('share'));
    if(controlShare!=null&&share!=null&&controlShare+share>100.000001)throw Error('对照组与实验组的计划分流比例之和不能超过 100%。');
    const g={...(controlShare==null?{}:{controlShare}),name,placement:get('placement'),hypothesis:get('hypothesis'),...(share==null?{}:{share}),sid,controlSid,change,controlStrategy,screenshot,custom,days,revisions,note:get('note')};
    const sameScope=prior&&prior.sid===sid&&prior.controlSid===controlSid&&(prior.placement||'')===g.placement;
    const noteChanges=groupNoteChanges(sameScope?prior:null,g.note,now);
    if(noteChanges.length)g.noteChanges=noteChanges;
    if(index<0)groups.push(g);else groups[index]=g;
    const next={...row,metricGroups:groups,updated:now,logs:[...row.logs,{at:now,text:'更新实验分组报告「'+g.name+'」'}]};
    if(await save(rows.map(r=>r.id===row.id?next:r))){dialog.close();renderExperiments();toast('实验分组报告已保存');}
  }catch(error){form.querySelector('.exp-error').textContent=error.message;}finally{button.disabled=false;}
});

function groupMarkdown(stage,g,days){
  const a=groupTotals(days,0,g.custom),b=groupTotals(days,1,g.custom);
  const lines=['分组：'+g.name+'（'+groupNumber(g.share,'%')+'）；实验 SID：'+(g.sid||stage.sid||'—')+'；对照 SID：'+(g.controlSid||'—'),
    '对照组策略：'+(g.controlStrategy||'待补充'),'实验组策略：'+(g.change||'—'),'统计：'+days.length+' 个完整观测日；规模取日均，比例按合计计算。CVR：'+(g.custom?'自定义转化数 / 基数':'深转化 / 点击')];
  if(safeHttpUrl(g.screenshot))lines.push('线上截图：'+safeHttpUrl(g.screenshot));
  lines.push(spendComparison(g,days));
  lines.push('','| 指标 | 对照组 | 实验组 | 原值绝对差 | 原值相对差 |','| --- | ---: | ---: | ---: | ---: |');
  for(const [label,key,unit] of groupMetrics){
    const diff=a[key]==null||b[key]==null?null:b[key]-a[key];
    lines.push('| '+[label,groupNumber(a[key],unit,false,key),groupNumber(b[key],unit,false,key),groupNumber(diff,unit?' pp':'',true,key),groupNumber(relativeLift(a[key],b[key]),'%',true,key)].join(' | ')+' |');
  }
  lines.push('','结论：'+groupFindings(days,g.custom,g));
  if(g.note)lines.push('复盘备注：'+g.note);
  return lines.join('\n');
}
