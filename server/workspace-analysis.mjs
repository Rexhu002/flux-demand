import {agentDigest} from './project-revisions.mjs';
// A saved report selection is a bookmark. It never changes an experiment or
// becomes a claim about the coverage of a filtered subset.
import {readReview} from './experiment-review.mjs';
import {agentReadable} from './agent.mjs';
import {visibilityPrincipal} from './visibility.mjs';

const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&
  new Date(d).toISOString().slice(0,10)===d;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const keys=['projectId','segment','method','metric','primaryMetric','source','placements','groups','start','through','excluded'];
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
  const excluded=list(value.excluded,globalThis.FlowExperimentCore.maxExcluded,d=>day(d)&&(!start||d>=start&&d<=through));
  return {projectId,segment,method,metric,primaryMetric:project.primaryMetric,placements,groups,excluded,
    ...(source?{source}:{}),...(start?{start,through}:{})};
}

const stale=message=>({state:'stale',message});
const unavailable=()=>({state:'unavailable',message:'当前无法核对该项目的实验，请重新选择可访问的在跑项目。'});

async function readSelection(db,scope,selection,compare){
  const {company,principal,actor,env}=scope;
  if(!company||!principal||visibilityPrincipal(actor)!==principal||actor.workAssistant!==true||
    actor.managementRole!==globalThis.FlowTeam.superRole||!positive(selection?.projectId))return null;
  const id=selection.projectId;
  // Reuse both the project grant fence and the review's final read fence.
  // Do not ask for memory, notes, model calls or fresh external queries.
  const access=agentReadable({company,actor},String(id));
  access.sql+=" AND d.payload->>'$.state'='实验中'";
  return readReview(db,{company,id,scope:access,env,workspaceComparison:compare});
}

export async function captureSelection(db,scope,value,project){
  const saved=workspaceSelection(value,project);
  const review=await readSelection(db,scope,saved,false);
  if(!review||review.result.demandVersion!==project.version)
    throw Object.assign(Error('请核对正在实验的项目及版本。'),{status:409});
  const c=review.result.coverage;
  if(value.method===undefined)saved.method=c.method;
  if(value.source===undefined)saved.source=c.source;
  return saved;
}

export async function workspaceAnalysis(db,scope,selection){
  const review=await readSelection(db,scope,selection,true);
  if(!review)return unavailable();
  const {coverage:c,asOf}=review.result;
  if(selection.segment!==c.segment)return stale('已切换分段，原分析条件不会套用到新分段。');
  if(selection.primaryMetric!==c.analysisMetric)return stale('主指标已变化，请重新核对分析口径。');
  if(selection.source&&selection.source!==c.source)return stale('当前复核数据源与所选数据源不同。');
  if(selection.placements.some(p=>!c.places.includes(p)))return stale('原版位已变化，请重新选择。');
  if(selection.method==='did'&&c.method!=='did')return stale('当前分段已无可用的 DID 时间窗口。');
  if(selection.method===c.method&&(selection.start||selection.excluded.length)){
    const p=c.period;
    if(!p)return stale('当前分段没有可用的完整日，请重新核对日期。');
    const period={start:p.start,through:p.through,blocked:p.excluded,cut:p.intervention,preEnd:p.baselineEnd};
    const check=globalThis.FlowExperimentCore.inspect(period,selection.start||p.start,selection.through||p.through,selection.excluded);
    if(check.error)return stale(check.error);
    if(check.period.excluded.length!==selection.excluded.length)return stale('原排除日期已不适用，请重新核对。');
  }
  if(selection.method!==c.method||selection.metric!==c.analysisMetric||selection.placements.length||
    selection.groups.length||selection.start||selection.excluded.length)
    return {state:'exploratory',message:'探索条件已保存，尚未按这些筛选重算。请回到报告核对可用组别、日期和配对覆盖。'};
  const {segment,source,method,analysisMetric,expected,baselineDays,pairedDays,pairedThrough,required,
    comparable,incomplete,failed,allocation}=c;
  const period=c.period?{start:c.period.start,through:c.period.through,excludedCount:c.period.excluded.length,
    ...(method==='did'?{baselineEnd:c.period.baselineEnd,intervention:c.period.intervention}:{})}:null;
  const comparison=review.comparison;
  const summary=comparison?{comparisons:comparison.comparisons,plannedSplit:comparison.allocation,
    caveats:comparison.caveats,scale:'raw',relativeUnit:'percent'}:null;
  return {state:'current',asOf,summary,dataVersion:await agentDigest([c.versions,c.source,c.aggregation,c.period,summary,c.pairedDays,c.pairedThrough]),message:incomplete?'当前分段默认口径存在数据缺口。':'当前分段默认口径配对完整，仍需人工判断。',
    coverage:{segment,source,method,analysisMetric,aggregation:c.aggregation,period,expected,baselineDays,pairedDays,pairedThrough,required,
      comparable,incomplete,failed,allocation,gaps:c.gaps.map(g=>g.code)}};
}
