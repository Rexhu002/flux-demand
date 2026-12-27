import {sharedProjects,projectHistoryPolicy} from './project-history.mjs';
import {revisionAudience} from './project-revisions.mjs';
import {referenceChecks} from './reference-checks.mjs';
import {impactView} from './project-impact.mjs';
import {handoverView} from './project-handover.mjs';
import {lineageView,citationView} from './project-lineage.mjs';
import {agentExperimentWindow} from './experiment-sources.mjs';

// Only the read paths are reachable. The caller validates the project,
// grants and page. Neither an edge nor a citation confers project access.
export async function agentProjectHistory(ctx,id,view,target,page,conflict,impact){
  const {company,service,db}=ctx,policy=projectHistoryPolicy(ctx.env,company);
  const {cte,keys}=sharedProjects(company,{},service);
  const base=cte+',focus AS (SELECT * FROM visible WHERE project=? AND version=?) ';
  const all=async(sql,args)=>(await db.prepare(base+sql).bind(...keys,id,target.version,...args).all()).results;
  const memory=service.actions.includes('project.memory.read');
  // Legacy grants keep their previous projection, including direct source state.
  const trace=['project.impact.read','project.memory.lookup','project.materials.read'].every(a=>service.actions.includes(a));
  const sources=()=>service.actions.includes('project.analysis.read')?ctx.apps:[];
  const query={company,id,policy,target,sources,trace,all,conflict,qs:new URLSearchParams({page}),
    only(){},positive:v=>v===String(page),invalid:conflict};
  if(view==='reference-checks')return referenceChecks({...query,qs:impact.params,invalid:impact.invalid,
    audience:revisionAudience(ctx)});
  if(view==='impact')return impactView({...query,service:true,missing:impact.missing,audience:revisionAudience(ctx),
    qs:impact.params,positive:v=>Number.isSafeInteger(+v)&&+v>0&&String(+v)===v});
  if(view==='handover')return handoverView({...query,materials:trace,references:service.actions.includes('project.references.read')});
  const index=await (view==='citations'?citationView:lineageView)(query);
  if(!index.enabled)return {enabled:false,items:[],total:0,page,next:null};
  const items=index.items.map(item=>{
    if(view==='citations'){
      // Never forward a historic excerpt, even if a newer edition is visible.
      const {citation,parent,document,edition,documentTitle,thread,version,currentVersion,at,state}=item;
      return {citation,parent,document,edition,documentTitle,thread,version,currentVersion,at,state,...(trace&&item.upstream?{upstream:item.upstream}:{}),
        ...(trace&&item.upstreamTruncated?{upstreamTruncated:true}:{})};
    }
    const {id,title,version,state,depth,at,noteCount}=item;
    const project={id,title,version,state,depth,at};
    if(!memory)return project;
    const notes=item.notes.map(({id,version,at,kind,state,eligible,pending,text,result})=>({
      id,version,at,kind,state,eligible,pending,...(!pending?{text,result}:{})
    }));
    return {...project,noteCount,notes};
  });
  return {enabled:true,page,total:index.total,next:index.next,items,
    ...(view==='lineage'?{truncated:index.truncated,includesMemory:memory}:{})};
}

const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const pairKey=s=>{
  try{
    const a=JSON.parse(s);
    if(Array.isArray(a)&&a.length===3&&a.slice(1).every(v=>typeof v==='string'&&v))return a;
  }catch{}
  return null;
};
const sourceArm=id=>typeof id==='string'&&/^arm-[1-9]\d*$/.test(id);
const members=s=>JSON.stringify(s.split(/[,，、]/).map(v=>v.trim()).sort());

// Report references predate the Agent API. Workspace keys contain raw SID
// sets. Only return canonical arm IDs for an exact match in that segment.
// External arm IDs belong to the *saved provider version*, not today's run.
function selection(ref,arms,gap,check){
  const workspace=ref.source==='workspace';
  const selected=check?(ref.method==='did'?check.pair:''):ref.observation;
  const invalid=()=>{gap('groups_unresolved');return {mode:'unknown'};};
  if(!selected){
    if(check?.reference&&ref.method!=='did'){
      if(sourceArm(check.reference))return {mode:'control',controlId:check.reference};
      if(check.reference!=='control')return invalid();
    }
    if(ref.method==='did'&&ref.basis!=='overview')return invalid();
    return {mode:'all'};
  }
  if(workspace&&ref.method==='did'&&selected==='daily')return {mode:'daily'};
  const pair=pairKey(selected);
  if(!pair)return invalid();
  const [split,c,t]=pair;
  if(!workspace||ref.basis==='overview'){
    if(split===false&&c==='control'&&t==='treatment')return {mode:'merged'};
    if(split!==true)return invalid();
  }
  if(!workspace)return sourceArm(c)&&sourceArm(t)&&c!==t?{mode:'pair',controlId:c,treatmentId:t}:invalid();
  const match=(role,s)=>arms.find(a=>a.role===role&&JSON.stringify(a.sids)===members(s))?.id;
  const controlId=match('control',c),treatmentId=match('treatment',t);
  return controlId&&treatmentId?{mode:'pair',controlId,treatmentId}:invalid();
}

function didWindow(w,gap){
  const baselineEnd=w?.baselineEnd||(date(w?.intervention)?new Date(Date.parse(w.intervention)-86400000).toISOString().slice(0,10):null);
  if(![w?.start,baselineEnd,w?.intervention,w?.end].every(date)||w.start>baselineEnd||baselineEnd>=w.intervention||w.intervention>w.end){
    gap('did_window_missing');return null;
  }
  return {startDate:w.start,baselineEnd,intervention:w.intervention,endDate:w.end,
    ...(w.baselineScope==='same-sids'?{baselineScope:'same-sids'}:{})};
}

// Keep the saved selection separate from current data and from any Agent
// submission. Do not parse result prose or recreate missing fields from a
// newer segment, a local filter, or a report's publication date.
function referenceScope(ref,arms){
  const gaps=new Set(),gap=code=>gaps.add(code);
  const {places,analysisMetric,method,source,period,overviewVersion}=ref;
  if(!places.length)gap('placements_missing');
  if(!analysisMetric)gap('metric_missing');
  const scope={method,analysisMetric:analysisMetric||null,placements:places,
    basis:ref.basis==='overview'?'overview':'detail',exploratory:period?.range==='filter'};
  if(period){
    scope.range=['filter','template','overview'].includes(period.range)?period.range:'period';
    scope.startDate=period.start;scope.endDate=period.through;scope.excludedDates=period.excluded||[];
    if(period.reason)scope.reason=period.reason;
    if(period.adjustedAt)scope.adjustedAt=period.adjustedAt;
  }else if(method==='ordinary')gap('date_range_missing');
  if(source==='external'&&scope.basis==='detail'){
    scope.details=(ref.checks||[]).map(c=>{
      if(!c.version)gap('source_version_missing');
      return {placement:c.place,sourceVersion:c.version||null,selection:selection(ref,[],gap,c),
        ...(c.before?{before:c.before}:{}),...(method==='did'?{did:didWindow(c.did?.window,gap),
          calendarExclusions:(c.did?.excluded||[]).filter(date)}:{})};
    });
    if(!scope.details.length||places.some(p=>!scope.details.some(d=>d.placement===p)))gap('placement_details_missing');
  }else{
    if(source==='external'){
      scope.sourceVersion=overviewVersion||null;
      if(!overviewVersion)gap('source_version_missing');
    }
    if(method==='did')scope.did=didWindow(ref.windowSpec,gap);
    scope.selection=selection(ref,arms,gap);
    if(source==='workspace'&&scope.selection.mode==='all'){
      // groupKeys are a captured inventory. They are not an assertion that
      // each pair had complete observations on the selected dates.
      scope.groups=[];
      for(const key of ref.groupKeys||[]){
        const pair=pairKey(key);
        if(!pair||typeof pair[0]!=='string'||pair[0]&&!places.includes(pair[0])){gap('groups_unresolved');continue;}
        const group=selection({...ref,observation:JSON.stringify([true,pair[1],pair[2]])},arms,gap);
        if(group.mode==='pair')scope.groups.push({placement:pair[0]||null,controlId:group.controlId,treatmentId:group.treatmentId});
      }
      if(!scope.groups.length)gap('groups_unresolved');
    }
  }
  return {scope,gaps:[...gaps]};
}

export function agentReportReferences(row,page){
  const segment=1+(row.segmentHistory?.length||0),armCache=new Map();
  function armsFor(number){
    if(!armCache.has(number)){
      const stage=number===segment?row:row.segmentHistory?.find(s=>s.number===number&&!s.deleted);
      armCache.set(number,stage?agentExperimentWindow(stage)?.arms||[]:[]);
    }
    return armCache.get(number);
  }
  const versions=(row.reportReferences||[]).flatMap(ref=>[ref,...(ref.previous||[])].map(v=>({v,latest:v===ref})))
    .sort((a,b)=>Date.parse(b.v.at)-Date.parse(a.v.at)||a.v.id.localeCompare(b.v.id));
  const limit=10,total=versions.length;
  const items=versions.slice((page-1)*limit,page*limit).map(({v,latest})=>({
    id:v.id,at:v.at,latest,segment:v.segment,source:v.source,meeting:v.meeting,week:v.week,
    ...referenceScope(v,v.source==='workspace'?armsFor(v.segment):[])
  }));
  return {timezone:'Asia/Shanghai',segment,items,total,page,next:total>limit*page?page+1:null};
}
