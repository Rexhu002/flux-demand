// One project, active native PRDs, no model or outbound calls. A page is
// bound to the same observation snapshot as the individual refresh preview.
import {agentDigest} from './project-revisions.mjs';
import {reviewFence} from './experiment-review.mjs';
import {sharedProjects} from './project-history.mjs';
import {readWorkspaceProject} from './workspace-projects.mjs';
import {workspaceReport,workspaceGapText} from './workspace-report.mjs';
import {quoteReviewKey,inspectAnalysisBlock,assessAnalysisRefresh} from './workspace-quote.mjs';

const size=4;
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const invalid=()=>fail(400,'请核对项目编号、页码与核对版本。');
const changed=()=>fail(409,'项目或实验结果已变化，请从第一页重新核对。');
const positive=v=>Number.isSafeInteger(+v)&&+v>0&&String(+v)===v;
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);

async function snapshot(db,scope,id,includeDocs){
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const {stamp}=reviewFence(scope.company);
  const {results:[row]}=await db.prepare(cte+`, focus AS (
    SELECT data payload,version record_version,project record_id,? company_id FROM visible
    WHERE project=? AND NOT coalesce(data->>'$.archived',0)
  ) SELECT d.record_version version,${stamp} stamp
    ${includeDocs?",d.payload->'$.projectDocs' docs":''} FROM focus d`)
    .bind(...keys,scope.company,String(id)).all();
  if(!row)fail(404,'未找到可核对的项目。');
  return row;
}

function markers(docs){
  const entries=[];
  for(const doc of docs){
    const seen=new Set();
    for(const match of doc.body.matchAll(/^数据版本 `([a-f0-9]{64})`\r?$/gm)){
      if(seen.has(match[1]))continue;
      seen.add(match[1]);
      entries.push({doc,dataVersion:match[1],line:doc.body.slice(0,match.index).split('\n').length});
    }
  }
  return entries;
}

// Use the same document and project only. A pasted footer is never proof.
// A result can recur in multiple editions, so retain earlier matching proofs.
async function proofs(db,scope,project,slice){
  if(!slice.length)return [];
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const want=slice.map(x=>[x.doc.id,x.dataVersion]);
  const {results}=await db.prepare(cte+` SELECT q.document id,q.revision priorVersion,
      q.data_version dataVersion,q.selection,q.proof
    FROM visible v JOIN json_each(?) w
    JOIN workspace_prd_quotes q ON q.demand=v.project AND q.company=? AND q.document=w.value->>0
      AND q.data_version=w.value->>1
    JOIN project_editions e USING(company,demand,document,revision)
    WHERE v.project=? AND v.version=? AND NOT coalesce(v.data->>'$.archived',0)
    ORDER BY q.revision DESC LIMIT 501`)
    .bind(...keys,JSON.stringify(want),scope.company,String(project.id),project.version).all();
  if(results.length>500)fail(409,'引用历史过多，请在原方案中按引用版本核对。');
  return results;
}

async function check(scope,entry,rows,project,reportFor){
  const {doc,dataVersion,line}=entry;
  const item={id:doc.id,title:doc.title,version:doc.version,line};
  let original,quote;
  const candidates=rows.filter(q=>q.id===doc.id&&q.dataVersion===dataVersion);
  for(const row of candidates.length?candidates:[null]){
    original=await inspectAnalysisBlock(doc.body,dataVersion,row?.proof);
    if(!original.reason){quote=row;break;}
    if(original.reason!=='edited')break;
  }
  if(!quote)return {...item,state:'manual',reason:original.reason,message:original.message};
  const selection=JSON.parse(quote.selection);
  const {source,segment,method,metric}=selection;
  const info={...item,priorVersion:quote.priorVersion,source,segment,method,metric};
  if(project.state!=='实验中')
    return {...info,state:'manual',reason:'inactive',message:'项目当前不在实验中，请核对原报告。'};
  if(segment!==project.segment)
    return {...info,state:'manual',reason:'segment_changed',message:'已切换分段，请保留原分析并单独核对新分段。'};
  const current=await reportFor(selection);
  if(!current)return {...info,state:'manual',reason:'scope_changed',message:'原分组或统计口径无法继续核对，请查看当前分段。'};
  const {report,armVersion}=current;
  const {state,reason,message,proof}=await assessAnalysisRefresh(doc.body,dataVersion,original,report,armVersion);
  if(state==='changed'){
    const target={projectId:project.id,id:item.id,version:item.version,priorVersion:quote.priorVersion};
    info.review={...target,reviewKey:await quoteReviewKey(scope,target,quote.proof,proof)};
  }
  const coverage=report.analysis.selectedCoverage||report.analysis.coverage;
  const gaps=coverage?.gaps||[];
  const explanation=state==='waiting'&&gaps.length?workspaceGapText(gaps)+'，请先核对数据覆盖。':message;
  return {...info,state,reason,message:explanation,pairedDays:coverage?.pairedDays,through:coverage?.pairedThrough,
    expectedDays:coverage?.expected.post,gaps};
}

export async function checkPrdAnalyses(db,scope,params){
  for(const k of params.keys())if(!['company','projectId','view','page','revision'].includes(k)||params.getAll(k).length!==1)invalid();
  const id=params.get('projectId'),n=params.get('page')??'1',prior=params.get('revision');
  if(!positive(id)||!positive(n)||+n>10000||(+n>1||prior!==null)&&!/^[a-f0-9]{64}$/.test(prior||''))invalid();
  const projectId=+id,page=+n,date=today();
  const first=await snapshot(db,scope,projectId,true);
  const revision=await agentDigest(['prd-checks-v1',scope.company,projectId,first.stamp,date]);
  if(prior&&prior!==revision)changed();
  const docs=(JSON.parse(first.docs||'[]')||[]).filter(d=>d.kind==='方案'&&!d.archived);
  docs.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const all=markers(docs),slice=all.slice((page-1)*size,page*size);
  const project=await readWorkspaceProject(db,scope,projectId);
  if(!project||project.version!==first.version)changed();
  const rows=await proofs(db,scope,project,slice);
  const cache=new Map();
  const reportFor=async selection=>{
    const key=JSON.stringify(selection);
    if(!cache.has(key)){
      let value;
      try{value=await workspaceReport(db,scope,project,selection,true);}
      catch(error){if(error.status!==409)throw error;}
      if(value&&value.stamp!==first.stamp)changed();
      cache.set(key,value);
    }
    return cache.get(key);
  };
  const items=[];
  for(const entry of slice)items.push(await check(scope,entry,rows,project,reportFor));
  if((await snapshot(db,scope,projectId,false)).stamp!==first.stamp||date!==today())changed();
  return {projectId,projectVersion:first.version,asOf:date,revision,page,documents:docs.length,
    total:all.length,next:page*size<all.length?page+1:null,items};
}
