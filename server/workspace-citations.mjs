// Store only the scope of a calculation explicitly inserted into this PRD.
// Old free text, model answers and arbitrary Markdown carry no such authority.
import {sharedProjects} from './project-history.mjs';
import {agentDigest} from './project-revisions.mjs';
import {readWorkspaceDocument,readWorkspaceProject} from './workspace-projects.mjs';
import {workspaceReport} from './workspace-report.mjs';
import {analysisQuoteProof,matchesAnalysisBlock,planAnalysisRefresh,quoteReviewKey,compareQuoteText} from './workspace-quote.mjs';

function fail(status,message){throw Object.assign(Error(message),{status});}
const invalid=()=>fail(400,'请核对项目、文档和引用版本。');
const positive=v=>Number.isSafeInteger(v)&&v>0;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const missing=()=>fail(404,'未找到可用的方案或实验引用。');
const changed=()=>fail(409,'当前方案或分析来源已变更，请重新核对。');

async function quoteRows(db,scope,project,id,priorVersion,body){
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const args=[...keys,String(project.id),project.version,scope.company,id];
  let filter;
  if(priorVersion){
    filter='q.revision=?';
    args.push(priorVersion);
  }else{
    // Search by versions actually present in this 30k document. A loose
    // marker can narrow candidates only. Each complete block is verified below.
    const candidates=[...body.matchAll(/^数据版本 `([a-f0-9]{64})`\r?$/gm)].map(m=>m[1]);
    if(!candidates.length)return [];
    filter='q.data_version IN (SELECT value FROM json_each(?))';
    args.push(JSON.stringify(candidates));
  }
  const {results}=await db.prepare(cte+` SELECT q.revision version,q.data_version dataVersion,
      q.proof,q.selection,e.payload->>'$.updated' updated
    FROM visible v JOIN workspace_prd_quotes q ON q.demand=v.project
    JOIN project_editions e USING(company,demand,document,revision)
    WHERE v.project=? AND v.version=? AND q.company=? AND q.document=?
      AND NOT coalesce(v.data->>'$.archived',0) AND ${filter}
    ORDER BY q.revision DESC LIMIT 501`).bind(...args).all();
  if(results.length>500)fail(409,'引用历史超出本次核对范围，请按具体引用版本预览。');
  return results;
}

export async function listPrdAnalyses(db,scope,params){
  for(const k of params.keys())if(!['company','projectId','id','view'].includes(k)||params.getAll(k).length!==1)invalid();
  const projectId=Number(params.get('projectId')),id=params.get('id');
  if(!positive(projectId)||String(projectId)!==params.get('projectId')||!id||!/^[-\w]{1,64}$/.test(id))invalid();
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const {results:[head]}=await db.prepare(cte+` SELECT v.version projectVersion,d.value->>'$.version' version
    FROM visible v JOIN json_each(v.data,'$.projectDocs') d
    WHERE v.project=? AND d.value->>'$.id'=? AND d.value->>'$.kind'='方案'
      AND NOT coalesce(d.value->>'$.archived',0) AND NOT coalesce(v.data->>'$.archived',0)`)
    .bind(...keys,String(projectId),id).all();
  if(!head)missing();
  const doc=await readWorkspaceDocument(db,scope,{projectId,id,version:head.version});
  if(!doc||doc.projectVersion!==head.projectVersion)changed();
  const rows=await quoteRows(db,scope,{id:projectId,version:head.projectVersion},id,null,doc.text);
  const items=[],seen=new Set();
  for(const {version,dataVersion,selection,updated,proof} of rows){
    if(seen.has(dataVersion)||!await matchesAnalysisBlock(doc.text,proof))continue;
    items.push({version,dataVersion,selection:JSON.parse(selection),updated});
    seen.add(dataVersion);
  }
  return {projectId,id,...head,items};
}

// A second copy of the same table would make the original ambiguous.
// Refer to the verified edition instead, retaining that interpretation's basis.
export async function analysisInterpretation(db,scope,project,doc,report,answer){
  const {dataVersion}=report.analysis;
  const heading='### 模型解读（待人工核对）\n';
  if(!doc?.body.includes('数据版本 `'+dataVersion+'`'))return report.markdown+'\n\n'+heading+answer;
  const rows=await quoteRows(db,scope,project,doc.id,null,doc.body);
  for(const row of rows){
    if(row.dataVersion===dataVersion&&await matchesAnalysisBlock(doc.body,row.proof))
      return heading+'解读依据 · 方案 v'+row.version+' · 结果版本 `'+dataVersion+'`\n\n'+answer;
  }
  fail(409,'方案已包含相同数据版本，原分析已修改、已有解读或缺少留存依据，请另存解读。');
}

export async function analysisInsertion(db,scope,project,change,source,doc){
  const {id,version,priorVersion}=change,refresh=change.operation==='refresh';
  let prior;
  if(refresh){
    if(source!==undefined||!positive(version)||!positive(priorVersion)||priorVersion>version||
      change.reviewKey!==undefined&&!digest(change.reviewKey)||
      Object.keys(change).some(k=>!['operation','id','version','priorVersion','reviewKey'].includes(k)))invalid();
    if(!doc||doc.archived||doc.kind!=='方案')missing();
    if(doc.version!==version)changed();
    [prior]=await quoteRows(db,scope,project,id,priorVersion);
    if(!prior)missing();
  }
  const {stamp,armVersion,report}=await workspaceReport(db,scope,project,
    prior?JSON.parse(prior.selection):source.selection,refresh);
  if(!report.analysis.summary)fail(409,'暂时没有完整的对比结果，请先核对数据缺口。');
  const dataVersion=report.analysis.dataVersion;
  const evidence={type:'analysis',selection:report.selection,dataVersion};
  let proof,reviewKey;
  if(prior){
    const next=await planAnalysisRefresh(doc.body,prior.dataVersion,report,{priorProof:prior.proof,armVersion});
    reviewKey=await quoteReviewKey(scope,{projectId:project.id,id,version,priorVersion},prior.proof,next.proof);
    if(change.reviewKey!==undefined&&change.reviewKey!==reviewKey)changed();
    change={operation:'replace',id,version,before:next.before,after:next.after};
    proof=next.proof;
    evidence.priorVersion=prior.version;
    evidence.priorDataVersion=prior.dataVersion;
  }else{
    const field={create:'body',append:'text',replace:'after'}[change.operation];
    if(!field||Object.hasOwn(change,field))invalid();
    if(doc?.body.includes('数据版本 `'+dataVersion+'`'))fail(409,'方案已包含这一版分析，请勿重复引用。');
    change={...change,[field]:report.markdown};
    proof=await analysisQuoteProof(report,armVersion);
  }
  return {change,assistant:'local',stamp,evidence,reviewKey,quote:{projectId:project.id,id,version:version+1,
    dataVersion,proof,selection:report.selection}};
}

// Both the standalone reader and the one-turn assistant resolve originals
// on the server. A thread must additionally pin the current document.
export async function readQuoteReview(db,scope,pick,work){
  const keys=['projectId','id','version','priorVersion','reviewKey'];
  if(!pick||typeof pick!=='object'||Array.isArray(pick)||Object.keys(pick).some(k=>!keys.includes(k)))invalid();
  const {projectId,id,version,priorVersion,reviewKey}=pick;
  if(!positive(projectId)||typeof id!=='string'||!/^[-\w]{1,64}$/.test(id)||id==='new'||
    !positive(version)||!positive(priorVersion)||priorVersion>version||
    ((work||reviewKey!==undefined)&&!digest(reviewKey)))invalid();
  const ref=work?.documents.find(d=>d.projectId===projectId&&d.id===id&&d.version===version);
  if(work&&(!ref||work.projects.length!==1||work.projects[0].id!==projectId))invalid();
  const doc=await readWorkspaceDocument(db,scope,{projectId,id,version});
  if(!doc||doc.kind!=='方案')missing();
  if(doc.latestVersion!==version||ref&&ref.checksum!==await agentDigest([doc.title,doc.text,doc.updated]))changed();
  const project=await readWorkspaceProject(db,scope,projectId);
  if(!project||doc.projectVersion!==project.version||work&&work.projects[0].version!==project.version)changed();
  const input={operation:'refresh',id,version,priorVersion,reviewKey};
  const {change,evidence,reviewKey:key}=await analysisInsertion(db,scope,project,input,undefined,{...doc,body:doc.text});
  const comparison=compareQuoteText(change.before,change.after,evidence.selection);
  return {target:{projectId,id,version,priorVersion,reviewKey:key},projectVersion:project.version,
    priorDataVersion:evidence.priorDataVersion,dataVersion:evidence.dataVersion,comparison};
}

export async function prdReviewQuery(db,scope,params){
  const pick={};
  for(const [k,v] of params){
    if(params.getAll(k).length!==1)invalid();
    if(k==='company'||k==='view')continue;
    if(['projectId','version','priorVersion'].includes(k)){
      if(!positive(+v)||String(+v)!==v)invalid();
      pick[k]=+v;
    }else if(k==='id'||k==='reviewKey')pick[k]=v;
    else invalid();
  }
  return readQuoteReview(db,scope,pick);
}
