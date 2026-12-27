import {sharedProjects} from './project-history.mjs';
import {readWorkspaceProject,readWorkspaceDocument} from './workspace-projects.mjs';
import {prdDifference} from './workspace-prd.mjs';

function fail(status,message){throw Object.assign(Error(message),{status});}
const invalid=()=>fail(400,'请核对方案编号、版本和分页参数。');
const missing=()=>fail(404,'未找到可用的方案版本。');
const stale=()=>fail(409,'方案所在项目已变化，请重新核对版本。');
const positive=v=>Number.isSafeInteger(v)&&v>0;
const metadata=({version,title,updated,assistant},latest)=>({version,title,updated,
  ...(assistant?{assistant}:{}),current:version===latest});

// A retained edition is not a grant. Require a currently readable, active
// 方案 even if the old edition itself was a 方案.
async function head(db,scope,projectId,id){
  if(!positive(projectId)||typeof id!=='string'||!/^[-\w]{1,64}$/.test(id)||id==='new')invalid();
  if(scope.actor.kind==='service'||scope.actor.historyPolicy?.documents!==true)fail(403,'当前账号不可查阅方案。');
  const project=await readWorkspaceProject(db,scope,projectId);
  const doc=project?.documents.find(d=>d.id===id&&d.kind==='方案');
  if(!doc)missing();
  return {projectId,id,projectVersion:project.version,latestVersion:doc.version};
}

async function edition(db,scope,current,version){
  if(!positive(version))invalid();
  if(version>current.latestVersion)missing();
  const {projectId,id}=current;
  const doc=await readWorkspaceDocument(db,scope,{projectId,id,version});
  if(doc?.kind!=='方案')missing();
  if(doc.projectVersion!==current.projectVersion||doc.latestVersion!==current.latestVersion)stale();
  return doc;
}

export async function retainedPrd(db,scope,project,id,priorVersion){
  const current=await head(db,scope,project.id,id);
  if(!positive(priorVersion))invalid();
  if(current.projectVersion!==project.version||priorVersion>=current.latestVersion)stale();
  const {title,text,kind,version,updated,assistant}=await edition(db,scope,current,priorVersion);
  return {title,body:text,kind,version,updated,...(assistant?{assistant}:{})};
}

export async function workspaceVersions(db,scope,params){
  const view=params.get('view'),compare=view==='compare';
  if(!compare&&view!=='versions')invalid();
  const keys=['company','view','projectId','id',...(compare?['from','to']:['limit','before'])];
  for(const k of params.keys())if(!keys.includes(k)||params.getAll(k).length!==1)invalid();
  if(params.has('company')&&params.get('company')!==scope.company)fail(403,'公司空间不一致。');
  const number=k=>{
    const v=params.get(k);
    if(!positive(+v)||String(+v)!==v)invalid();
    return +v;
  };
  const current=await head(db,scope,number('projectId'),params.get('id'));
  const {projectId,id,projectVersion,latestVersion}=current;
  if(compare){
    const a=number('from'),b=number('to');
    const from=await edition(db,scope,current,a);
    const to=a===b?from:await edition(db,scope,current,b);
    return {...current,from:metadata(from,latestVersion),to:metadata(to,latestVersion),diff:prdDifference(from.text,to.text)};
  }

  const limit=params.has('limit')?number('limit'):20;
  if(limit>50)invalid();
  const max=params.has('before')?number('before')-1:latestVersion;
  const visible=sharedProjects(scope.company,scope.actor);
  // Prefer the two native revisions. Seek directly into retained history,
  // including v-1 when the live document has no previous snapshot.
  const sql=visible.cte+`, focus AS (
    SELECT d.value doc FROM visible v JOIN json_each(v.data,'$.projectDocs') d
    WHERE v.project=? AND v.version=? AND d.value->>'$.id'=? AND d.value->>'$.kind'='方案'
      AND NOT coalesce(v.data->>'$.archived',0) AND NOT coalesce(d.value->>'$.archived',0)
  ), retained AS (
    SELECT e.payload payload FROM focus f JOIN project_editions e
    WHERE e.company=? AND e.demand=? AND e.document=? AND e.revision<=?
      AND e.revision<coalesce(f.doc->>'$.previous.version',f.doc->>'$.version')
      AND e.payload->>'$.kind'='方案' ORDER BY e.revision DESC LIMIT ?
  ), editions(payload) AS (
    SELECT doc FROM focus UNION ALL SELECT doc->'$.previous' FROM focus UNION ALL SELECT payload FROM retained
  ), page AS (
    SELECT payload->>'$.version' version,payload->>'$.title' title,payload->>'$.updated' updated,payload->>'$.assistant' assistant
    FROM editions WHERE payload->>'$.kind'='方案' AND payload->>'$.version'<=? ORDER BY version DESC LIMIT ?
  )
  SELECT page.* FROM focus LEFT JOIN page ON 1 ORDER BY page.version DESC`;
  const {results}=await db.prepare(sql).bind(...visible.keys,String(projectId),projectVersion,id,
    scope.company,String(projectId),id,max,limit+1,max,limit+1).all();
  if(!results.length)stale(); // Access or the project version changed between the two reads.
  const items=results.slice(0,limit).filter(row=>row.version!=null).map(row=>metadata(row,latestVersion));
  return {...current,items,before:results.length>limit?items.at(-1).version:null};
}
