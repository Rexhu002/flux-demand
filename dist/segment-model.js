'use strict';
// Pure transitions shared by the browser editor and authorized server actions.
globalThis.FlowSegmentModel=(()=>{
function revDay(date,offset){
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+offset);
  return value.toISOString().slice(0,10);
}
const segmentFields=['analysisMetric','experimentId','primaryMetric','unit','launchDate','expStart','expStartMode','carryThrough','priorSwitchDays','expEnd','ganttExperimentPlan','control','treatment','guardrail','source','collected','conclusion','conclusionChangeReason','conclusionChangeAt','sidChangeReason','dailyMeasurements','dailyRevisions','didWindows','metricGroups','experimentArms','partitionDelays','experimentDecisions','placements','trackingPlacements','mergeTrackingPlacements','manualWindow','manualObservations','sidDaily'];
function runNumber(row){return (row.segmentHistory||[]).length+1}
function segmentLabel(s){
  if(s.experimentArms?.length)return '第 '+s.number+' 段 · '+s.experimentArms.map(a=>a.name+' ('+a.sid+')').join(' / ');
  return '第 '+s.number+' 段 · '+(s.sid?'SID '+s.sid:'原始流量组（未标注 SID）')}
function activeSegment(row){
  return {number:runNumber(row),sid:row.sid||'',start:row.sidStart||'',closed:'',state:row.state,...Object.fromEntries(segmentFields.filter(k=>k in row).map(k=>[k,row[k]]))};
}
function sidNextDay(date){
  return date&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))?revDay(date,1):'';
}
// The configured A/B lower bound is not a statement that data has arrived.
// DID has separate pre/post windows. Inherited starts still skip switch days.
function ordinaryFirst(stage){
  return [stage.expStart,stage.expStartMode!=='inherit'&&sidNextDay(stage.sidStart||stage.start),
    sidNextDay(stage.launchDate)].filter(Boolean).sort().at(-1)||'';
}
// Only the ordinary A/B window can cross a segment boundary. Never copy measurements.
function previousStatistics(previous,switchDay){
  if(!previous||previous.deleted||!hasExistingSegment(previous)||!sidNextDay(switchDay))return null;
  const inherited=previous.expStartMode==='inherit',sid=previous.sidStart||previous.start;
  const first=ordinaryFirst(previous);
  const through=[revDay(switchDay,-1),previous.expEnd].filter(Boolean).sort()[0];
  if(!sidNextDay(first)||first>through||(sid&&sid>switchDay))return null;
  const priorSwitchDays=inherited?[...new Set([...(previous.priorSwitchDays||[]),sid].filter(Boolean))]:[];
  return {expStart:first,carryThrough:through,priorSwitchDays};
}
function carryExplanation(stage){
  const day=stage.sidStart||stage.start;
  const skipped=[...(stage.priorSwitchDays||[]),day].join('、');
  return 'A/B 统计起点 '+stage.expStart+' · 与上一段重叠 '+stage.expStart+' 至 '+stage.carryThrough+
    '。按本段新 SID 组合重新取数，历史流量占比可能不同，不与旧段相加。切换日 '+skipped+' 不计入。';
}
function switchSegment(row,{sid,original,start,reason,arms,expStartMode='follow',expStart,guardrail=row.guardrail||'',expEnd=row.expEnd||''},now=new Date().toISOString(),today){
  sid=sid.trim();original=original.trim();reason=reason.trim();
  if(!sid||(!arms && sid===(row.sid||original)))throw new Error('请输入不同于当前流量组的新 SID。');
  if(hasExistingSegment(row)&&!reason)throw new Error('请填写本次调整实验分组的原因。');
  const last=[row.sidStart||'',row.collected||'',...(row.dailyMeasurements||[]).map(s=>s.date),...(row.sidDaily||[]).map(s=>s.date),...(row.metricGroups||[]).flatMap(g=>g.days.map(d=>d.date))].sort().at(-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||revDay(start,0)!==start||start>today||start<last)
    throw new Error('切换日期应在旧段最近观测或回收日当天及以后，且不晚于今天。');
  const carry=expStartMode==='inherit'?previousStatistics(row,start):null;
  if(expStartMode==='inherit'&&!carry)throw Error('上一段没有可沿用的完整统计日，请选择切换日次日。');
  if(carry)expStart=carry.expStart;
  expStart??=expStartMode==='manual'?(row.expStart||''):sidNextDay(start);
  if(expEnd && expEnd<start)throw new Error('观察结束日早于本次生效日，请调整或清空结束日。');
  if(arms && !hasExistingSegment(row)){
    return {...row,sid,sidChangeReason:reason,sidStart:start,expStart,expStartMode,guardrail,expEnd,armDraftStart:undefined,experimentArmDraft:undefined,experimentArms:arms,updated:now,
      logs:[...row.logs,{at:now,text:'设置实验分组：'+arms.map(a=>a.name+' ('+a.sid+')').join(' / ')+'；生效日 '+start+(reason?'；'+reason:'')}]};
  }
  const previous={...activeSegment(row),sid:row.sid||original,closed:start,closedAt:now,switchReason:reason};
  const history=[...(row.segmentHistory||[]),previous];
  const next={...row,experimentArms:arms,sid,sidChangeReason:reason,sidStart:start,segmentHistory:history,manualWindow:null,manualObservations:[],sidDaily:[],launchDate:'',expStart,expStartMode,expEnd,collected:'',control:'',treatment:'',
    guardrail,source:row.source||'',conclusion:'',conclusionChangeReason:'',conclusionChangeAt:'',dailyMeasurements:[],dailyRevisions:[],didWindows:[],metricGroups:[],partitionDelays:[],experimentDecisions:[],updated:now};
  delete next.priorSwitchDays;delete next.carryThrough;
  if(carry)Object.assign(next,carry);
  next.logs=[...row.logs,{at:now,text:'切换流量组：'+segmentLabel(previous)+' → '+segmentLabel(activeSegment(next))+'；生效日 '+start+(carry?'；'+carryExplanation(next):'')+(reason?'；'+reason:'')}];
  return Array.isArray(row.placements)?withDemandPlacements(next,row.placements):next;
}
function hasExistingSegment(row){
  return !!(row.sid||row.experimentArms?.length||row.sidDaily?.length||
    row.metricGroups?.some(g=>g.sid||g.controlSid||g.days?.length||g.revisions?.length)||row.dailyMeasurements?.length||row.dailyRevisions?.length||row.experimentDecisions?.length||
    row.collected||row.control!=null&&row.control!==''||row.treatment!=null&&row.treatment!==''||row.conclusion);
}
// A deliberate demand placement change establishes the active scope. Closed segments retain their snapshot.
function withDemandPlacements(row,placements){
  const next={...row,placements};
  delete next.trackingPlacements;
  if(placements.length<2)delete next.mergeTrackingPlacements;
  return next;
}
return {segmentLabel,activeSegment,sidNextDay,ordinaryFirst,previousStatistics,carryExplanation,switchSegment,hasExistingSegment,withDemandPlacements};
})();
