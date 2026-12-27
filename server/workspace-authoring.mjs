import {agentDigest} from './project-revisions.mjs';
import {workspaceApi} from './api.mjs';
import {auditRequestKey} from './audit.mjs';
import {hydrateSidDaily} from './sid-storage.mjs';
import {reviewFence} from './experiment-review.mjs';
import {sharedProjects} from './project-history.mjs';
import {readWorkspaceProject} from './workspace-projects.mjs';
import {workspaceInput,workspaceAnswer} from './workspace-threads.mjs';
import {planPrd,prdRewriteLine} from './workspace-prd.mjs';
import {workspaceVersions,retainedPrd} from './workspace-versions.mjs';
import {matchesAnalysisBlock} from './workspace-quote.mjs';
import {prdReviewQuery,listPrdAnalyses,analysisInsertion,analysisInterpretation} from './workspace-citations.mjs';
import {checkPrdAnalyses} from './workspace-checks.mjs';
import {workspaceReport} from './workspace-report.mjs';

const reply=data=>Response.json(data,{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function fail(status,message){throw Object.assign(Error(message),{status});}
const invalid=()=>fail(400,'请核对项目、方案修改及确认参数。');
const conflict=()=>fail(409,'项目、方案或分析依据已变化，请重新预览后确认。');
const missing=()=>fail(404,'未找到当前账号可用的项目。');
const positive=n=>Number.isSafeInteger(n)&&n>0;
const isObject=x=>x&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>isObject(x)&&Object.keys(x).every(k=>keys.includes(k));
const stable=value=>globalThis.ProjectDocs.stable(value);
const profileVersion='COALESCE((SELECT version FROM company_profiles WHERE id=?),0)';
const action={create:'新建',edit:'编辑',replace:'替换原文',append:'追加',rename:'重命名',restore:'恢复版本',refresh:'更新实验引用',archive:'归档',unarchive:'取消归档'};

async function readRow(db,scope,id,full){
  if(!positive(id))invalid();
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const {results:[entry]}=await db.prepare(cte+` SELECT version,${profileVersion} profile,${full?'data':"data->'$.projectDocs'"} payload
    FROM visible WHERE project=? AND NOT coalesce(data->>'$.archived',0)`).bind(...keys,scope.company,String(id)).all();
  if(!entry)missing();
  return {version:entry.version,profile:entry.profile,payload:JSON.parse(entry.payload)};
}

async function listPlans(db,scope,query){
  if([...query.keys()].some(k=>!['q','company','projectId'].includes(k)||query.getAll(k).length!==1))invalid();
  const projectId=+query.get('projectId'),q=query.get('q')?.trim().toLowerCase()||'';
  if(String(projectId)!==query.get('projectId')||q.length>100)invalid();
  const {version,payload}=await readRow(db,scope,projectId,false);
  const items=(payload||[]).filter(doc=>doc.kind==='方案'&&(!q||[doc.title,doc.body].some(s=>s.toLowerCase().includes(q))))
    .map(d=>({id:d.id,title:d.title,version:d.version,updated:d.updated,archived:!!d.archived,
      previousVersion:d.previous?.kind==='方案'?d.previous.version:null,assistant:globalThis.ProjectDocs.generated(d)||null}));
  return reply({projectId,projectVersion:version,items});
}

async function resolvedSource(db,scope,project,source,change,doc){
  if(change.operation==='refresh'||source?.type==='analysis'&&only(source,['type','selection']))
    return analysisInsertion(db,scope,project,change,source,doc);
  if(source===undefined){
    if(change.operation==='restore'&&change.priorVersion!==undefined){
      const edition=await retainedPrd(db,scope,project,change.id,change.priorVersion);
      return {change,edition,evidence:{type:'edition',version:edition.version,updated:edition.updated}};
    }
    return {change};
  }
  const field={create:'body',append:'text',replace:'after'}[change.operation];
  if(!field||Object.hasOwn(change,field)||!isObject(source))invalid();
  if(source.type!=='turn'||!only(source,['type','threadId','revision']))invalid();
  const {turn,guard}=await workspaceAnswer(db,scope,source.threadId,source.revision,project);
  const {evidence}=turn;
  let stamp,text=turn.answer;
  if(evidence.rewrite){
    const target=evidence.rewrite;
    if(target.projectId!==project.id||target.id!==change.id||target.version!==change.version||
      change.operation!=='replace'||doc?.kind!=='方案'||doc.archived||doc.version!==target.version||
      prdRewriteLine(doc.body,target.line)!==change.before)conflict();
    if(/[\r\n]/.test(text)||!prdRewriteLine(text,1))
      fail(409,'模型返回的内容不适合直接改写一行，请核对后手工修改。');
  }
  if(evidence.includeAnalysis){
    if(evidence.selection?.projectId!==project.id||!evidence.analysis?.dataVersion)conflict();
    const result=await workspaceReport(db,scope,project,evidence.selection,true);
    if(result.report.analysis.dataVersion!==evidence.analysis.dataVersion)conflict();
    stamp=result.stamp;
    if(change.operation!=='replace')
      text=await analysisInterpretation(db,scope,project,doc,result.report,turn.answer);
  }
  // Never copy the prompt, private file contents or the rest of the thread.
  return {change:{...change,[field]:text},assistant:'company',guard,stamp,
    evidence:{type:'turn',revision:turn.revision,createdAt:turn.createdAt,...(evidence.rewrite?{rewrite:evidence.rewrite}:{}),dataVersion:evidence.analysis?.dataVersion||null}};
}

// Check current visibility, the exact project version and, where applicable,
// the external observation and personal turn inside commitWorkspace's CAS.
function writeGuard(scope,project,resolved,preview,until){
  const {company,actor}=scope,{cte,keys}=sharedProjects(company,actor);
  const key=String(project.id),{id,version,previousVersion}=preview;
  let sql=` AND EXISTS(${cte} SELECT 1 FROM visible WHERE project=? AND version=? AND NOT coalesce(data->>'$.archived',0))
      AND ${profileVersion}=? AND (julianday('now')-2440587.5)*86400000<=?`;
  const args=[...keys,key,project.version,company,project.profile,until];
  if(resolved.stamp){
    const scoped=company!=='default';
    sql+=` AND EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} d
      WHERE ${scoped?'d.company_id=? AND ':''}d.collection='demands' AND d.record_id=? AND ${reviewFence(company).stamp}=?)`;
    args.push(...(scoped?[company]:[]),key,resolved.stamp);
  }
  if(resolved.guard){sql+=resolved.guard.sql;args.push(...resolved.guard.args);}
  const refs=[...new Set([previousVersion,version])].filter(positive).map(v=>[key,id,v]);
  return {sql,args,refs,quote:resolved.quote};
}

async function documentChange(db,scope,input){
  const {op,change,projectId,source,approval,eventId,confirmed}=input;
  const apply=op==='apply';
  if(!apply&&op!=='preview'||!only(input,['op','change','projectId','source',...(apply?['approval','eventId','confirmed']:[])])||
    !isObject(change)||typeof change.operation!=='string'||!Object.hasOwn(action,change.operation))invalid();
  const {company,actor,principal}=scope;
  const {version:projectVersion,profile,payload:row}=await readRow(db,scope,projectId,true);
  let key,writer;
  if(apply){
    if(confirmed!==true||typeof eventId!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(eventId)||
      !only(approval,['id','at','version','projectVersion','token'])||typeof approval.id!=='string'||
      typeof approval.at!=='string'||!Number.isFinite(Date.parse(approval.at))||!positive(approval.version)||
      typeof approval.token!=='string'||!/^[a-f0-9]{64}$/.test(approval.token))invalid();
    key='prd-'+eventId;
    writer={...actor,requestFingerprint:stable(['workspace-prd',company,principal,input])};
    const receipt=await auditRequestKey(db,company,writer,key,'');
    const revision=await receipt.lookup();
    if(revision!=null)return reply({ok:true,id:approval.id,version:approval.version,replayed:true,revision});
    const age=Date.now()-Date.parse(approval.at);
    if(approval.projectVersion!==projectVersion||age<0||age>900000)conflict();
  }
  const project={id:projectId,version:projectVersion,profile};
  const at=approval?.at||new Date().toISOString();
  const identified=change.operation==='create'&&!Object.hasOwn(change,'id')?
    {...change,id:approval?.id||crypto.randomUUID()}:change;
  const current=source===undefined&&change.operation!=='refresh'?project:await readWorkspaceProject(db,scope,projectId);
  if(current?.version!==projectVersion)conflict();
  const original=row.projectDocs?.find(d=>d.id===identified.id);
  const resolved=await resolvedSource(db,scope,current,source,identified,original);
  const {docs,preview}=planPrd(row.projectDocs,resolved.change,{at,assistant:resolved.assistant,edition:resolved.edition});
  if(resolved.quote&&!await matchesAnalysisBlock(preview.body,resolved.quote.proof))
    fail(409,'分析须单独成段，不能插入行内、代码块或既有解读之前。请改用文末追加。');
  if(change.operation==='refresh')preview.operation='refresh';
  const {id,version}=preview;
  const links=new Set([...globalThis.ProjectDocs.localLinks(original?.body||''),
    ...(change.operation==='restore'?globalThis.ProjectDocs.localLinks((resolved.edition||original?.previous)?.body||''):[])]);
  for(const link of globalThis.ProjectDocs.localLinks(preview.body)){
    if(!links.has(link))fail(400,'如需新增项目内部引用，请在项目编辑器核对来源版本。');
  }
  const token=await agentDigest(stable(['workspace-prd',company,principal,project,at,change,source,preview,resolved.evidence]));
  const expected={id,version,projectVersion,at,token};
  if(!apply)return reply({projectVersion,preview,approval:expected,evidence:resolved.evidence||null});
  if(stable(approval)!==stable(expected))conflict();

  // The ordinary save path enforces the roster, policy, revision and audit.
  // Rehydrate paged observations before round-tripping the rest of the row.
  await scope.prepareRoster();
  writer={...actor,requestFingerprint:writer.requestFingerprint,
    workspaceAuthoring:writeGuard(scope,project,resolved,preview,Date.parse(at)+900000)};
  await hydrateSidDaily(db,company==='default'?null:company,[row]);
  const note=action[change.operation]+(preview.priorVersion?' v'+preview.priorVersion:'')+' · 方案「'+preview.title+'」v'+version+
    (source?.type==='analysis'?' · 引用实验分析':source?' · 引用已确认的模型回答':'');
  const next={...row,updated:at,projectDocs:docs,logs:[...row.logs,{at,text:note}]};
  const patch={revision:0,demandVersion:projectVersion,changes:[{c:'demands',k:String(projectId),v:next}]};
  const request=new Request('https://workspace.local/api/workspace?company='+encodeURIComponent(company),{
    method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(patch)});
  const result=await workspaceApi(request,db,'',writer);
  const saved=await result.json();
  if(!result.ok)fail(result.status,saved.error);
  return reply({ok:true,id,version,replayed:false,revision:saved.revision,projectVersion:saved.demandVersion});
}

export async function workspaceAuthoring(request,db,scope){
  const url=new URL(request.url),plans=url.pathname==='/api/workspace-prds';
  if(scope.actor.managementRole!==globalThis.FlowTeam.superRole)fail(403,'请使用本人有助理权限的账号。');
  if(plans&&scope.actor.historyPolicy?.documents!==true)fail(403,'当前空间未启用项目文档。');
  if(plans&&request.method==='GET'){
    const view=url.searchParams.get('view');
    if(view==='versions'||view==='compare')return reply(await workspaceVersions(db,scope,url.searchParams));
    if(view==='analysis-review')return reply(await prdReviewQuery(db,scope,url.searchParams));
    if(view==='analysis-checks')return reply(await checkPrdAnalyses(db,scope,url.searchParams));
    if(view==='analyses')return reply(await listPrdAnalyses(db,scope,url.searchParams));
    return listPlans(db,scope,url.searchParams);
  }
  if(request.method!=='POST')fail(405,'请使用 POST。');
  if([...url.searchParams.keys()].some(k=>k!=='company'))invalid();
  const input=await workspaceInput(request,plans?256*1024:32*1024);
  if(!isObject(input)||!positive(input.projectId))invalid();
  if(plans)return documentChange(db,scope,input);
  if(!only(input,['projectId','selection']))invalid();
  const project=await readWorkspaceProject(db,scope,input.projectId);
  if(!project)missing();
  return reply((await workspaceReport(db,scope,project,input.selection)).report);
}
