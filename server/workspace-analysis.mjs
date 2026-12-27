import {agentDigest} from './project-revisions.mjs';
import {workspaceProjection} from './workspace-observations.mjs';
import {readReview} from './experiment-review.mjs';
import {agentReadable} from './agent.mjs';
import {visibilityPrincipal} from './visibility.mjs';

const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&
  new Date(d).toISOString().slice(0,10)===d;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const keys=['projectId','segment','method','metric','primaryMetric','source','placements','groups','start','through','excluded','armVersion'];
function invalid(){throw Object.assign(Error('请核对当前项目、实验分段、分析口径和排除日期。'),{status:400});}
function list(values=[],max,valid){
  if(!Array.isArray(values)||values.length>max||new Set(values).size!==values.length||!values.every(valid))invalid();
  return [...values].sort();
}

export function workspaceSelection(value,project){
  if(!project||!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))invalid();
  const {projectId=project.id,segment=project.segment,method='ordinary',metric=project.primaryMetric,source,start,through}=value;
  if(!positive(projectId)||projectId!==project.id||!positive(segment)||segment!==project.segment||
    !['ordinary','did'].includes(method)||globalThis.FlowTeam.memberMetric(metric)!==metric||
    (source!==undefined&&!['workspace','external'].includes(source))||
    ((start!==undefined||through!==undefined)&&(!day(start)||!day(through)||start>through)))invalid();
  const placements=list(value.placements,32,p=>typeof p==='string'&&p.length<=120&&p.trim()&&p.trim()===p&&
    project.placements?.includes(p));
  // Use canonical role ordinals only. Never treat arbitrary SID strings as a
  // group key or use old ordinals to infer a new segment's strategy.
  const groups=list(value.groups,32,id=>typeof id==='string'&&/^arm-[1-9]\d{0,3}$/.test(id));
  if(value.armVersion!==undefined&&(!groups.length||typeof value.armVersion!=='string'||!/^[a-f0-9]{64}$/.test(value.armVersion)))invalid();
  const excluded=list(value.excluded,globalThis.FlowExperimentCore.maxExcluded,d=>day(d)&&(!start||d>=start&&d<=through));
  return {projectId,segment,method,metric,primaryMetric:project.primaryMetric,placements,groups,excluded,
    ...(value.armVersion?{armVersion:value.armVersion}:{}),...(source?{source}:{}),...(start?{start,through}:{})};
}

const unavailable=()=>({state:'unavailable',message:'当前无法核对该项目的实验，请重新选择可访问的在跑项目。'});

async function readSelection(db,scope,selection,compare,fresh){
  const {company,principal,actor,env}=scope;
  if(!company||!principal||visibilityPrincipal(actor)!==principal||actor.workAssistant!==true||
    actor.managementRole!==globalThis.FlowTeam.superRole||!positive(selection?.projectId))return null;
  const id=selection.projectId;
  // Reuse both the project grant fence and the review's final read fence.
  // Do not ask for memory, notes, model calls or fresh external queries.
  const access=agentReadable({company,actor},String(id));
  access.sql+=" AND d.payload->>'$.state'='实验中'";
  return readReview(db,{company,id,scope:access,env,workspaceComparison:compare,
    workspaceProjector:data=>{
      // Only a new, server-normalized selection may adopt live defaults.
      // A resumed bookmark never rebases to a changed source or method.
      if(fresh){
        if(fresh.method===undefined)selection.method=data.method;
        if(fresh.source===undefined)selection.source=data.source;
      }
      return workspaceProjection(db,company,selection,data,{compare,fresh:!!fresh});
    }});
}

async function bindSelection(db,scope,value,project,compare){
  const saved=workspaceSelection(value,project);
  const review=await readSelection(db,scope,saved,compare,value);
  if(!review||review.result.demandVersion!==project.version)
    throw Object.assign(Error('请核对正在实验的项目及版本。'),{status:409});
  if(review.projected.state==='stale')throw Object.assign(Error(review.projected.message),{status:409});
  if(saved.groups.length)saved.armVersion=review.projected.armVersion;
  return {selection:saved,review};
}

export async function captureSelection(db,scope,value,project){
  return (await bindSelection(db,scope,value,project,false)).selection;
}

// An immediate comparison (e.g. a report preview) binds and evaluates the
// requested scope from the same guarded observations, without rereading them.
export async function analyzeWorkspaceSelection(db,scope,value,project,onVerified){
  const {selection,review}=await bindSelection(db,scope,value,project,true);
  return {selection,analysis:await publicAnalysis(review,selection,onVerified)};
}

function facts(c,comparison){
  const {segment,source,method,analysisMetric,expected,baselineDays,pairedDays,pairedThrough,required,
    comparable,incomplete,failed,allocation}=c;
  const period=c.period?{start:c.period.start,through:c.period.through,excludedCount:c.period.excluded.length,
    ...(method==='did'?{baselineEnd:c.period.baselineEnd,intervention:c.period.intervention}:{})}:null;
  const summary=comparison?{comparisons:comparison.comparisons,plannedSplit:comparison.allocation,
    caveats:comparison.caveats,scale:'raw',relativeUnit:'percent'}:null;
  return {summary,coverage:{segment,source,method,analysisMetric,aggregation:c.aggregation,period,expected,baselineDays,
    pairedDays,pairedThrough,required,comparable,incomplete,failed,allocation,gaps:c.gaps.map(g=>g.code)}};
}

// onVerified is internal only. A caller saving a draft can repeat this
// exact read fence in its commit without exposing an SQL stamp to the client.
export async function workspaceAnalysis(db,scope,selection,onVerified){
  const review=await readSelection(db,scope,selection,true);
  return review?publicAnalysis(review,selection,onVerified):unavailable();
}

async function publicAnalysis(review,selection,onVerified){
  const {projected,result:{coverage:c,asOf,demandVersion}}=review;
  if(projected.state)return projected;
  onVerified?.(review.stamp,demandVersion,await agentDigest([projected.armVersion,c.versions]));
  const {groupOptions,selected,armVersion}=projected;
  const defaults=facts(c,review.comparison);
  // Fingerprint the comparison and scope. Updating only a project document
  // advances the write fence but cannot invalidate the numbers just quoted.
  const dataVersion=await agentDigest([armVersion,c.versions,c.period,groupOptions,defaults]);
  const defaultAnalysis={state:'current',asOf,...defaults,groupOptions,dataVersion,
    message:c.incomplete?'当前分段默认口径存在数据缺口。':'当前分段默认口径配对完整，仍需人工判断。'};
  if(!selected)return defaultAnalysis;
  const {summary,coverage:selectedCoverage}=facts(selected.coverage,selected.comparison);
  return {state:'exploratory',asOf,summary,selectedCoverage,groupOptions:selected.groupOptions,defaultAnalysis,
    dataVersion:await agentDigest([dataVersion,selection.placements,selection.groups,selection.excluded,
      selected.coverage.period,selectedCoverage,summary]),
    message:summary?'已按筛选范围重算，保留默认结果供核对。':'筛选范围内没有完整的可比结果，请核对组别、日期和数据缺口。'};
}
