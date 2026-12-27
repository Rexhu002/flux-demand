// Read-only workspace picker. A conversation remembers pointers, not grants.
// Each lookup reuses the shared-project fence in the same SQL read as its data.
import '../dist/project-docs.js';
import {reviewMetric} from './experiment-review.mjs';
import {sharedProjects} from './project-history.mjs';
import {visibilityPrincipal} from './visibility.mjs';

const allowed=({company,principal,actor})=>!!company&&!!principal&&principal===visibilityPrincipal(actor)&&
  actor.workAssistant===true&&actor.managementRole===globalThis.FlowTeam.superRole;
const canReadDocs=scope=>scope.actor.historyPolicy?.documents===true;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const validDocument=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(id)&&id!=='new';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const active="coalesce(v.data->>'$.archived',0)=0";
const currentDocs="JOIN json_each(v.data,'$.projectDocs') d ON coalesce(d.value->>'$.archived',0)=0";
const docFields="d.value->>'$.id' id,d.value->>'$.title' title,d.value->>'$.version' version,d.value->>'$.kind' kind,d.value->>'$.updated' updated";

function query(db,{company,actor},sql,args){
  const {cte,keys}=sharedProjects(company,actor);
  return db.prepare(cte+' '+sql).bind(...keys,...args).all();
}

// Project listings never load document text, the PRD URL, notes, members,
// experiment arms or observations into the conversation. Keep titles literal
// (including %, _). A document search only matches titles and project keys.
async function directory(db,scope,{id,ids,docs=false,q='',mine=false,limit=1,offset=0}){
  const where=[active],args=[];
  if(id){where.push('v.project=?');args.push(String(id));}
  if(ids){where.push('v.project IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(ids.map(String)));}
  if(mine){
    where.push(`((json_type(v.data,'$.owners') IS NOT 'array' AND v.data->>'$.owner'=?)
      OR EXISTS (SELECT 1 FROM json_each(v.data,'$.owners') WHERE type='text' AND value=?))`);
    args.push(scope.actor.subject,scope.actor.subject);
  }
  if(q){
    where.push(`(v.project=? OR instr(lower(v.data->>'$.title'),lower(?))>0${docs?" OR instr(lower(d.value->>'$.title'),lower(?))>0":''})`);
    args.push(q,q);
    if(docs)args.push(q);
  }
  const page=`WHERE ${where.join(' AND ')} ORDER BY ${docs?'updated DESC,':''}CAST(v.project AS INTEGER)${docs?',id':''} LIMIT ? OFFSET ?`;
  if(docs){
    const {results}=await query(db,scope,`SELECT CAST(v.project AS INTEGER) projectId,substr(v.data->>'$.title',1,200) projectTitle,
      v.version projectVersion,${docFields} FROM visible v ${currentDocs} ${page}`,[...args,limit,offset]);
    return results;
  }
  const documents=!ids&&canReadDocs(scope)?`(SELECT json_group_array(json_object(
    'id',d.value->>'$.id','title',d.value->>'$.title','version',d.value->>'$.version','kind',d.value->>'$.kind','updated',d.value->>'$.updated'))
    FROM json_each(v.data,'$.projectDocs') d WHERE coalesce(d.value->>'$.archived',0)=0)`:"'[]'";
  const places="coalesce(v.data->>'$.trackingPlacements',v.data->>'$.placements','[]')";
  // Read the company fallback once per page, in the same snapshot. The
  // profile may be large and is never part of the returned projection.
  const {results}=await query(db,scope,`SELECT page.*,
    CASE WHEN row_number() OVER ()=1 THEN (SELECT markdown FROM company_profiles WHERE id=?) END profile
    FROM (SELECT CAST(v.project AS INTEGER) id,v.version,substr(v.data->>'$.title',1,200) title,
    v.data->>'$.state' state,coalesce(json_array_length(v.data,'$.segmentHistory'),0)+1 segment,
    v.data->>'$.analysisMetric' analysisMetric,
    json_array_length(${places}) placementCount,
    (SELECT json_group_array(value) FROM (SELECT value FROM json_each(${places}) LIMIT 32)) places,
    ${documents} docs FROM visible v ${page}) page ORDER BY id`,[scope.company,...args,limit,offset]);
  const fallback=results.find(r=>r.profile)?.profile;
  return results.map(({docs,places,profile,analysisMetric,...project})=>({...project,
    primaryMetric:reviewMetric({analysisMetric},fallback),placements:JSON.parse(places),documents:JSON.parse(docs)}));
}

// One snapshot, in the caller's order, without document metadata.
export async function workspaceHeaders(db,scope,ids){
  if(!allowed(scope)||!ids.length||ids.length>8||!ids.every(positive))return [];
  const rows=await directory(db,scope,{ids,limit:ids.length});
  return ids.map(id=>rows.find(p=>p.id===id));
}

export async function readWorkspaceProject(db,scope,id){
  if(!allowed(scope)||!positive(id))return null;
  return (await directory(db,scope,{id}))[0]??null;
}

export async function readWorkspaceDocument(db,scope,{projectId,id,version}){
  if(!allowed(scope)||!canReadDocs(scope)||!positive(projectId)||!validDocument(id)||!positive(version))return null;
  // An exact, retained edition is usable only while the same document still
  // exists and is active. Never substitute a later revision for a missing one.
  const {results:[entry]}=await query(db,scope,`SELECT d.value->>'$.version' latestVersion,v.version projectVersion,
    CASE WHEN d.value->>'$.version'=? THEN json_remove(d.value,'$.previous')
      WHEN d.value->>'$.previous.version'=? THEN d.value->'$.previous'
      ELSE (SELECT e.payload FROM project_editions e WHERE e.company=? AND e.demand=CAST(v.project AS INTEGER)
        AND e.document=d.value->>'$.id' AND e.revision=?) END payload
    FROM visible v ${currentDocs} WHERE ${active} AND v.project=? AND d.value->>'$.id'=?`,
    [version,version,scope.company,version,String(projectId),id]);
  if(!entry?.payload)return null;
  const doc=JSON.parse(entry.payload),assistant=globalThis.ProjectDocs.generated(doc);
  return {projectId,id,version,latestVersion:entry.latestVersion,projectVersion:entry.projectVersion,
    title:doc.title,kind:doc.kind,updated:doc.updated,text:doc.body,
    ...(assistant?{assistant}:{}),...(doc.basis?{basis:true}:{}),
    hasReferences:!globalThis.ProjectDocs.localLinks(doc.body).next().done};
}

export async function workspaceProjects(request,db,scope){
  const params=new URL(request.url).searchParams;
  if(!allowed(scope)||request.headers.get('sec-fetch-site')==='cross-site'||
    params.has('company')&&params.get('company')!==scope.company)return reply({error:'当前账号不可查看该空间。'},403);
  if(request.method!=='GET')return reply({error:'仅支持读取。'},405);
  const view=params.get('view')??'projects',projectId=params.get('projectId'),id=params.get('id'),version=params.get('version');
  const valid=n=>positive(+n)&&String(+n)===n;
  const invalid=()=>reply({error:'请核对项目、文档、版本和分页参数。'},400);
  const keys=view==='document'?['id','version']:['q','mine','limit','offset'];
  for(const key of params.keys())if(!['company','view','projectId',...keys].includes(key)||params.getAll(key).length!==1)return invalid();
  if(!['projects','documents','document'].includes(view)||projectId!==null&&!valid(projectId))return invalid();
  if(view!=='projects'&&!canReadDocs(scope))return reply({error:'当前空间未启用文档查阅。'},403);
  if(view==='document'){
    if(!valid(projectId)||!validDocument(id)||!valid(version))return invalid();
    const document=await readWorkspaceDocument(db,scope,{projectId:+projectId,id,version:+version});
    return document?reply({document}):reply({error:'指定文档或版本不可用。'},404);
  }
  const q=params.get('q')??'',mine=params.get('mine')??'0',size=params.get('limit')??'20',start=params.get('offset')??'0';
  const limit=Number(size),offset=Number(start);
  if(q.length>100||!['0','1'].includes(mine)||!valid(size)||limit>50||
    start!=='0'&&(!valid(start)||offset>Number.MAX_SAFE_INTEGER-50))return invalid();
  const items=await directory(db,scope,{id:+projectId,docs:view==='documents',q:q.trim(),mine:mine==='1',limit:limit+1,offset});
  return reply({items:items.slice(0,limit),nextOffset:items.length>limit?offset+limit:null});
}
