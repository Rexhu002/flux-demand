// Server-only observation projection. The parent review owns the access
// predicate and repeats its version/visibility checks after this work.
import {agentDigest} from './project-revisions.mjs';
import {agentExperimentWindow,selectedReviewRun} from './experiment-sources.mjs';
import {armMap} from './review-leads.mjs';
import {prepareReviewDraft} from './review-draft.mjs';

const stale=message=>({state:'stale',message});
const core=()=>globalThis.FlowExperimentCore;

// Resolve the same stable slots as the source and Agent context. Never copy
// names, SID lists or the raw stage to the conversation or the model.
function armScope(stage,now,source,selection){
  const experiment=agentExperimentWindow(stage,now),configured=stage.experimentArms;
  const local=experiment&&armMap({arms:configured.map(a=>({role:a.role,id:a.sid}))},experiment,'workspace');
  if(!local)return selection.groups.length?null:{options:[]};
  const slots=experiment.arms.filter(a=>!selection.groups.length||selection.groups.includes(a.id));
  if(selection.groups.length&&(slots.length!==selection.groups.length||
    !['control','treatment'].every(role=>slots.some(a=>a.role===role))))return null;
  const selected=new Set(slots.map(a=>a.id));
  const arms=configured.filter(a=>selected.has(local.ids.get(a.sid)));
  const presentation=source==='external'?slots.map(a=>a.id):arms.map(a=>local.ids.get(a.sid));
  const count={control:0,treatment:0};
  const options=presentation.map(id=>{
    const role=slots.find(a=>a.id===id).role;
    return {id,role,index:++count[role]};
  });
  return {arms,options,subset:slots.length!==experiment.arms.length,selected};
}

function windowFor(stage,selection){
  const b=core().limits(stage,selection.method);
  if(!b)return stale('当前分段没有可用的完整日，请重新核对日期。');
  const checked=core().inspect(b,selection.start||b.start,selection.through||b.through,selection.excluded);
  if(checked.error)return stale(checked.error);
  if(checked.period.excluded.length!==selection.excluded.length)
    return stale('原排除日期已不适用，请重新核对。');
  return checked;
}

// Report dates are a read-only overlay. Preserve the configured switch,
// launch, baseline and DID end; the shared calendar excludes blocked days.
function projectedStage(stage,selection,scope,period){
  const {method,metric,placements}=selection;
  return {...stage,analysisMetric:metric,
    ...(placements.length?{trackingPlacements:placements}:{}),
    ...(period?{reportDateFilter:period,reportPeriod:period}:{}),
    ...(method==='ordinary'?{didWindows:[],...(period?{expStart:period.start,expEnd:period.through}:{})}:{}),
    // Legacy daily rollups do not identify which pair they describe.
    ...(scope.subset?{experimentArms:scope.arms,dailyMeasurements:[]}:{})};
}

// Date exclusions cannot cure a known assignment imbalance. Check the
// same selected pairs and placements, not an unrelated arm in the default
// result. Reuse the default evaluation whenever the scope already matches.
function retainRisk(stage,selection,scope,snapshot,coverage){
  if(coverage.source!=='workspace'||coverage.allocation==='suspect'||
    !selection.start&&!selection.excluded.length||
    !stage.sidDaily?.some(d=>d.assignmentUnit)&&!stage.metricGroups?.some(g=>g.days?.some(d=>d.assignmentUnit)))return;
  let full=snapshot;
  if(scope.subset||selection.placements.length||selection.method!==snapshot.method){
    const original=projectedStage(stage,selection,scope);
    full=globalThis.ProjectFocus.reviewSnapshot({row:stage,stage:original,run:core().workspace(original),
      source:'workspace',method:selection.method,metric:selection.metric});
  }
  if(full.allocation==='suspect'){
    coverage.allocation='suspect';
    coverage.risk='所选分组和版位在完整日期范围存在疑似分流异常，调整日期不能消除风险。';
  }
}

function narrowExternal(run,scope){
  if(!scope.subset||!run?.overview)return run;
  const pairs=list=>list.filter(p=>p.split&&scope.selected.has(p.control)&&scope.selected.has(p.treatment));
  return {...run,arms:run.arms.filter(a=>scope.selected.has(a.id)),overview:{...run.overview,
    pairs:pairs(run.overview.pairs),didPairs:pairs(run.overview.didPairs)}};
}

export async function workspaceProjection(db,company,selection,{stage,source,run,snapshot,now},{compare,fresh}){
  const defaults=armScope(stage,now,source,{groups:[]});
  const scope=selection.groups.length?armScope(stage,now,source,selection):defaults;
  if(!scope)return stale('请按当前分段的组别编号选择至少一组对照和一组实验。');
  const armVersion=await agentDigest([company,stage.id,stage.number,snapshot.watchKey,snapshot.watchSource]);
  if(selection.armVersion&&selection.armVersion!==armVersion)
    return stale('实验分组或口径已变化，请按当前分段重新选组。');
  const base={groupOptions:defaults.options,armVersion};
  if(!compare)return base;
  if(selection.segment!==snapshot.segment)return stale('已切换分段，原分析条件不会套用到新分段。');
  if(selection.primaryMetric!==snapshot.analysisMetric)return stale('主指标已变化，请重新核对分析口径。');
  if(selection.source&&selection.source!==source)return stale('当前复核数据源与所选数据源不同。');
  if(selection.placements.some(p=>!snapshot.places.includes(p)))return stale('原版位已变化，请重新选择。');
  // V3 saved ordinals but did not freeze the arm mapping. Do not turn
  // a historical bookmark into a result for a potentially different group.
  if(!fresh&&selection.groups.length&&!selection.armVersion)
    return {state:'exploratory',summary:null,message:'旧书签未固定分组版本，请重新选择对照组和实验组。'};
  const {method,metric}=selection;
  if(method==='did'&&snapshot.method!=='did')return stale('当前分段已无可用的 DID 时间窗口。');
  if(method===snapshot.method&&metric===snapshot.analysisMetric&&!selection.placements.length&&
     !selection.groups.length&&!selection.start&&!selection.excluded.length)return base;
  const {period,message}=windowFor(stage,selection);
  if(!period)return stale(message);
  const projected=projectedStage(stage,selection,scope,period);
  const places=core().placements(projected);
  const observation=source==='external'?
    narrowExternal(await selectedReviewRun(db,company,stage,run,places,method,period),scope):
    core().workspace(projected);
  const coverage=globalThis.ProjectFocus.reviewSnapshot({row:stage,stage:projected,run:observation,source,method,metric});
  retainRisk(stage,selection,scope,snapshot,coverage);
  const comparison=prepareReviewDraft(projected,observation,coverage);
  if(comparison)comparison.caveats.push('探索性筛选，不能替代默认范围或作为放量依据。');
  return {...base,selected:{coverage,comparison,groupOptions:scope.options}};
}
