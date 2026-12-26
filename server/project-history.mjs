import {agentSourceGuard} from './analysis-questions.mjs';
import {correctionView} from './project-corrections.mjs';
import {referenceChecks} from './reference-checks.mjs';
import {impactView} from './project-impact.mjs';
import {handoverView} from './project-handover.mjs';
import {lineageView,citationView} from './project-lineage.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {materialView} from './project-materials.mjs';
import {editionView} from './project-editions.mjs';

// History is project material, never a grant. Keep a single positive list of
// readable shared projects for every join (including each graph traversal).
export function projectHistoryPolicy(env,company){
  const denied={documents:false,corrections:false,materials:false,links:false};
  let config=env.FLOWDESK_HISTORY_POLICY;
  if(config===undefined||config==='')config={};
  if(typeof config==='string')try{config=JSON.parse(config);}catch{return denied;}
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
  if(!object(config))return denied;
  const settings=Object.hasOwn(config,company)?config[company]:{};
  if(!object(settings)||Object.keys(settings).some(k=>!Object.hasOwn(denied,k)||typeof settings[k]!=='boolean'))return denied;
  // Reopening retained analysis and recording read receipts for external
  // documents require an explicit decision by the deployment owner.
  return {documents:true,links:true,materials:false,corrections:false,...settings};
}
const historyHandlers={'reference-checks':referenceChecks,corrections:correctionView,lineage:lineageView,handover:handoverView,impact:impactView,citations:citationView,editions:editionView,materials:materialView};
export const isProjectHistoryView=name=>Object.hasOwn(historyHandlers,name);
// Reuse the same read fence for the tiny document citation hint included
// with a local version check. No source IDs or labels leave that check.
// The service scope only narrows the Web graph. Each step must be explicitly
// granted, including finished predecessors reached from an active project.
export function sharedProjects(company,actor,service=null){
  const guard=agentSourceGuard(company,service);
  const grant=actor.entitlement,scoped=company!=='default';
  const cte=`WITH RECURSIVE visible AS NOT MATERIALIZED (
    SELECT d.record_id project,d.record_version version,d.payload data
    FROM ${scoped?'company_records':'workspace_records'} d
    WHERE ${scoped?'d.company_id=? AND ':''} d.collection='demands' AND coalesce(d.payload->>'$.visibility','')<>'private'
      AND NOT EXISTS(SELECT 1 FROM demand_visibility a WHERE a.company_id=? AND a.demand_id=CAST(d.record_id AS INTEGER) AND a.is_private=1)
      ${service?`AND d.record_id IN (SELECT value FROM json_each(?))
        AND NOT coalesce(d.payload->>'$.archived',0)${guard.sql}`:''}
      ${grant?`AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?
        AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)`:''}
    )`;
  const keys=[...(scoped?[company]:[]),company,
    ...(service?[JSON.stringify(service.demandIds),...guard.args]:[]),...(grant?[company,grant.revision,grant.expiresAt,grant.expiresAt]:[])];
  return {cte,keys};
}
export async function projectHistoryApi(request,db,company,actor,author,sources){
  const principal=visibilityPrincipal(actor),policy=actor.historyPolicy;
  const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
  const invalid=()=>fail(400,'请检查项目编号、版本与操作内容。');
  const conflict=()=>fail(409,'项目或依据已更新，请刷新后再核对。没有覆盖原记录。');
  const missing=()=>fail(404,'未找到可查看的项目或依据。');
  const positive=v=>Number.isSafeInteger(+v)&&+v>0&&String(+v)===v;
  if(!actor.managementRole||!principal)fail(403,'当前账号无权查阅项目历史。');
  if(!['GET','POST'].includes(request.method))fail(405,'请求方法无效');
  const qs=new URL(request.url).searchParams,id=qs.get('id'),view=qs.get('view'),post=request.method==='POST';
  const inbox=!post&&view==='corrections'&&(qs.get('inbox')==='1'||qs.has('links'))&&id===null;
  if(!inbox&&!positive(id)||[...qs.keys()].some(k=>qs.getAll(k).length!==1))invalid();
  let input;
  if(post){
    if(request.headers.get('sec-fetch-site')==='cross-site')fail(403,'请在工作台内提交记录。');
    if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail(415,'请使用 JSON');
    const bytes=await request.arrayBuffer();
    if(bytes.byteLength>24576)fail(413,'请求过大');
    try{input=JSON.parse(new TextDecoder().decode(bytes));}catch{invalid();}
    if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.demandVersion!=='string'||!input.demandVersion||input.demandVersion.length>80)invalid();
  }
  function only(query=[],fields=[]){
    if([...qs.keys()].some(k=>!['id','company','view',...query].includes(k))||
        input&&Object.keys(input).some(k=>!['demandVersion',...fields].includes(k)))invalid();
  }
  const scoped=company!=='default';
  const visible=sharedProjects(company,actor);
  const base=visible.cte+`, focus AS (SELECT * FROM visible WHERE project=? AND (? IS NULL OR version=?)
        ${post?"AND coalesce(data->>'$.archived',0)=0":''})`;
  const keys=[...visible.keys,id];
  let fence=post?input.demandVersion:null;
  const sql=(query,args=[])=>db.prepare(base+' '+query).bind(...keys,fence,fence,...args);
  const all=async(...args)=>(await sql(...args).all()).results;
  const [target]=inbox?[{version:null}]:await all("SELECT version,coalesce(data->>'$.archived',0) archived FROM focus");
  if(!target)post?conflict():missing();
  fence=target.version;
  const nonce=crypto.randomUUID(),at=new Date().toISOString();
  // Audit records never carry titles, excerpts, linked IDs or measurement values.
  // 'proof' is supplied by the handler, and is tied to this transaction's nonce.
  async function change(statement,label,proof,bindings=[],extra=[]){
    const detail={changes:[{field:'projectHistory',label:'项目依据',before:'',after:label}]};
    const audit=db.prepare(`INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,delegated_by,request_id,legacy_count,detail)
      SELECT ?,?,'project.memory',?,'user',?,?,?,?,coalesce(json_array_length(d.payload,'$.logs'),0),?
      FROM ${scoped?'company_records':'workspace_records'} d WHERE ${scoped?'d.company_id=? AND ':''}d.collection='demands' AND d.record_id=?
        AND EXISTS(${proof})`).bind(company,Number(id),at,principal,author,actor.delegatedBy||null,nonce,JSON.stringify(detail),
        ...(scoped?[company]:[]),id,...bindings);
    const [result]=await db.batch([statement,...extra,audit]);
    return result.meta.changes>0;
  }
  const value=await historyHandlers[view]({db,company,id,actor,author,principal,policy,sources,qs,input,post,only,positive,
    invalid,fail,conflict,missing,at,nonce,sql,all,change,target});
  return Response.json({version:target.version,archived:!!target.archived,...value},
    {headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
