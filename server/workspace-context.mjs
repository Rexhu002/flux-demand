import '../dist/project-passage.js';
import {readQuoteReview} from './workspace-citations.mjs';
import {prdRewriteLine} from './workspace-prd.mjs';
import {agentDigest} from './project-revisions.mjs';
import {readWorkspaceDocument,workspaceHeaders} from './workspace-projects.mjs';
import {readWorkspaceFile,workspaceFileInfo} from './workspace-files.mjs';
import {captureSelection,workspaceAnalysis} from './workspace-analysis.mjs';
import {formatWorkspaceReport} from './workspace-report.mjs';
import {analysisScopeKey} from './workspace-quote.mjs';

function fail(status,message){throw Object.assign(Error(message),{status});}
const invalid=()=>fail(400,'请检查项目、引用版本和草稿范围。');
const missing=()=>fail(404,'项目或材料已不可用，请重新选择。');
const positive=n=>Number.isSafeInteger(n)&&n>0;
const object=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
function array(value,max,key){
  if(!Array.isArray(value)||value.length>max||new Set(value.map(key)).size!==value.length)invalid();
  return value;
}
async function summaries(db,scope,ids){
  if(!ids.every(positive))invalid();
  const rows=await workspaceHeaders(db,scope,ids);
  if(rows.length!==ids.length||rows.some(r=>!r))missing();
  return rows.map(({documents,...header})=>header);
}
function pointer(item,document){
  if(!object(item,document?['projectId','id','version']:['id','version'])||!positive(item.version)||
      typeof item.id!=='string'||!/^[-\w]{1,80}$/.test(item.id)||document&&!positive(item.projectId))invalid();
  return {...(document?{projectId:item.projectId}:{}),id:item.id,version:item.version};
}
const match=(a,b)=>a.id===b.id&&a.version===b.version&&a.projectId===b.projectId;
export const sameWorkspaceProject=(a,b)=>a.version===b.version&&a.segment===b.segment&&a.primaryMetric===b.primaryMetric;

// A draft edit must never silently rebase an experiment or upgrade an attachment.
export async function saveWorkspaceWork(db,scope,patch,previous={}){
  if(!object(patch,['projectIds','files','documents','selection','draft','nextStep']))invalid();
  const {projectIds,files,documents}=patch;
  let projects=previous.projects||[];
  if(projectIds!==undefined){
    projects=await summaries(db,scope,array(projectIds,8,id=>id));
  }
  const next={projects,files:previous.files||[],documents:previous.documents||[],selection:previous.selection||null};
  for(const [key,limit] of [['draft',12000],['nextStep',500]]){
    const text=patch[key]===undefined?previous[key]||'':patch[key];
    if(typeof text!=='string'||text.length>limit||text.includes('\0'))invalid();
    next[key]=text;
  }
  if(files!==undefined){
    next.files=[];
    for(const item of array(files,12,r=>r?.id)){
      const ref=pointer(item,false);
      if(!await workspaceFileInfo(db,scope,ref))missing();
      next.files.push(ref);
    }
  }
  if(documents!==undefined){
    next.documents=[];
    for(const item of array(documents,8,r=>r?.projectId+':'+r?.id)){
      const ref=pointer(item,true);
      const doc=await readWorkspaceDocument(db,scope,ref);
      if(!doc)missing();
      next.documents.push({...ref,checksum:await agentDigest([doc.title,doc.text,doc.updated])});
    }
  }
  if(next.documents.some(d=>!projects.some(p=>p.id===d.projectId)))invalid();
  if(patch.selection===null)next.selection=null;
  else if(patch.selection!==undefined){
    const p=projects.find(p=>p.id===patch.selection?.projectId);
    if(!p)invalid();
    if(projectIds===undefined&&!sameWorkspaceProject(p,(await summaries(db,scope,[p.id]))[0]))fail(409,'项目已变更，请重新核对分段与观察条件。');
    next.selection=await captureSelection(db,scope,patch.selection,p);
  }
  if(next.selection&&!projects.some(p=>p.id===next.selection.projectId))invalid();
  if(next.selection&&patch.selection===undefined&&projectIds!==undefined){
    const picked=p=>p.id===next.selection.projectId;
    if(!sameWorkspaceProject(previous.projects.find(picked),projects.find(picked)))
      fail(409,'观察项目有变化，请重新选择分析条件或显式清除原口径。');
  }
  return next;
}

// A saved draft is a historical observation, even when the owner later edits
// the conversation's selection. Never compare unrelated results as a revision.
async function checkDraft(evidence,project,selection,analysis,version,arms){
  if(!project||globalThis.ProjectDocs.stable(selection)!==globalThis.ProjectDocs.stable(evidence.selection)||
      analysis?.state==='stale')
    return {state:'scope_changed',message:'分段或分析条件已变化，请保留原稿并重新选择口径。'};
  if(!arms||version!==project.version||!analysis?.dataVersion)
    return {state:'unavailable',message:'当前无法核对原稿，请稍后重试。'};
  const report=formatWorkspaceReport(project,selection,analysis);
  if(await analysisScopeKey(report,arms)!==evidence.scopeVersion)
    return {state:'scope_changed',message:'实验配置或统计范围已变化，请另存新分析。'};
  const c=analysis.selectedCoverage||analysis.coverage;
  if(!analysis.summary||c.failed||c.incomplete||!c.comparable)
    return {state:'waiting',message:'当前结果有缺口，原稿已保留。'};
  if(analysis.dataVersion===evidence.analysis.dataVersion)
    return {state:'current',message:'当时依据与当前结果一致。'};
  return {state:'changed',message:'同一口径有新数据，请对照原稿核实。',markdown:report.markdown};
}

export async function resumeWorkspace(db,scope,work,draft){
  const files=[],documents=[];
  const rows=await summaries(db,scope,work.projects.map(p=>p.id));
  const projects=rows.map((p,i)=>({...p,changed:!sameWorkspaceProject(work.projects[i],p)}));
  for(const ref of work.files){
    const file=await workspaceFileInfo(db,scope,ref);
    files.push(file?{...file,state:file.version===file.latestVersion?'current':'updated'}:{...ref,state:'missing'});
  }
  for(const ref of work.documents){
    const d=await readWorkspaceDocument(db,scope,ref);
    const current=d&&ref.checksum===await agentDigest([d.title,d.text,d.updated]);
    documents.push(current?{...ref,title:d.title,latestVersion:d.latestVersion,state:d.version===d.latestVersion?'current':'updated'}:
      {...ref,state:'missing'});
  }
  let version,arms;
  const verified=(_,v,a)=>{version=v;arms=a;};
  const analysis=work.selection?await workspaceAnalysis(db,scope,work.selection,verified):null;
  const live={projects,documents,files,analysis};
  if(draft)live.draftCheck=await checkDraft(draft,projects.find(p=>p.id===draft.selection.projectId),
    work.selection,analysis,version,arms);
  return live;
}

async function excerpt(db,scope,work,input){
  if(!object(input,['type','id','version','projectId','lines'])||!['document','file'].includes(input.type))invalid();
  const isDoc=input.type==='document',refs=isDoc?work.documents:work.files;
  const ref=refs.find(item=>match(item,input));
  if(!ref)invalid();
  const material=isDoc?await readWorkspaceDocument(db,scope,ref):await readWorkspaceFile(db,scope,ref);
  if(!material||material.latestVersion!==ref.version||material.assistant||material.hasReferences||material.basis||
    typeof material.text!=='string'||isDoc&&ref.checksum!==await agentDigest([material.title,material.text,material.updated]))
    fail(409,'该版本不支持摘录或已有更新，请核对当前原文。');
  // A partial preview cannot establish the final line of a truncated file.
  const body=material.textTruncated?material.text.slice(0,Math.max(0,material.text.lastIndexOf('\n'))):material.text;
  const candidates=globalThis.ProjectPassage.candidates({body});
  const lines=array(input.lines,3,n=>n);
  const selected=candidates.filter(item=>lines.includes(item.line));
  if(!selected.length||selected.length!==lines.length||selected.reduce((n,item)=>n+item.text.length,0)>600)
    fail(400,'请从当前正文中选取最多 3 行、合计 600 字的可用原句。');
  return {source:input.type,version:ref.version,lines:selected};
}

// A labelled, one-turn copy-edit. The stored reference contains only a
// version and a line number. Never add a generated draft to factual excerpts.
async function rewriteLine(db,scope,work,pick){
  if(!object(pick,['projectId','id','version','line'])||!positive(pick.line)||
    work.projects.length!==1||work.projects[0].id!==pick.projectId)invalid();
  const ref=work.documents.find(d=>match(d,pick));
  if(!ref)invalid();
  const doc=await readWorkspaceDocument(db,scope,ref);
  if(!doc||doc.kind!=='方案'||doc.latestVersion!==pick.version||doc.basis||doc.hasReferences||
    ref.checksum!==await agentDigest([doc.title,doc.text,doc.updated]))conflictLine();
  const text=prdRewriteLine(doc.text,pick.line);
  if(!text)fail(400,'请只选择一行唯一的方案正文。实验数据块、链接、代码和引用不能参与改写。');
  return {version:pick.version,line:pick.line,text,origin:doc.assistant||'user',purpose:'只改写所选文字，内容未经核实，不能作为业务事实。'};
}
function conflictLine(){fail(409,'当前方案或可用范围已改变，请重新核对版本及所选行。');}

// The human can reopen every authorized turn. The model gets a much narrower
// preview, with no ambient access to files, other threads or project memory.
export async function workspacePreview(db,scope,thread,input,turns){
  const {question,model,includeHistory=false,includeDraft=false,includeNextStep=false,includeAnalysis=false}=input;
  if(typeof question!=='string'||!question.trim()||question.length>1000||
    typeof model!=='string'||!model.trim()||model.length>256||
    [includeHistory,includeDraft,includeNextStep,includeAnalysis].some(x=>typeof x!=='boolean'))
    fail(400,'请检查提问、模型和本轮材料。');
  const {work}=thread;
  // A simple question only needs fresh project headers. Resolve file bytes,
  // evidence and review data strictly on demand, also during revalidation.
  const headers=await summaries(db,scope,work.projects.map(p=>p.id));
  if(headers.some((p,i)=>!sameWorkspaceProject(work.projects[i],p)))fail(409,'项目有更新，请核对当前版本后再继续。');
  const projects=headers.map(({title,state,segment,primaryMetric,placements,placementCount})=>
    ({title,state,segment,primaryMetric,placements,placementCount}));
  const context=input.quoteReview===undefined?{projects}:{};
  const evidence={projects:work.projects,files:work.files,documents:work.documents,selection:work.selection,
    includeDraft,includeNextStep,includeAnalysis,oneTurn:!!(input.excerpt||includeDraft||includeNextStep||includeAnalysis)};
  if(input.quoteReview!==undefined){
    if(includeHistory||includeDraft||includeNextStep||includeAnalysis||input.excerpt!==undefined||input.rewrite!==undefined)invalid();
    const review=await readQuoteReview(db,scope,input.quoteReview,work);
    context.quoteReview=review.comparison;
    // No ordinary project summary was shared. Keep the project binding
    // inside the review, so older servers cannot append this as a normal turn.
    evidence.projects=[];
    evidence.quoteReview=review;
    evidence.documents=work.documents.filter(d=>d.projectId===review.target.projectId&&d.id===review.target.id);
    evidence.files=[];
    evidence.selection=null;
    evidence.oneTurn=true;
  }
  if(input.rewrite!==undefined){
    if(includeHistory||includeDraft||includeNextStep||includeAnalysis||input.excerpt!==undefined)invalid();
    context.rewrite=await rewriteLine(db,scope,work,input.rewrite);
    evidence.rewrite=input.rewrite;
    evidence.oneTurn=true;
  }
  if(input.excerpt!==undefined){
    context.excerpt=await excerpt(db,scope,work,input.excerpt);
    evidence.excerpt=input.excerpt;
  }
  if(includeDraft){
    if(!work.draft.trim()||work.draft.length>12000)fail(400,'本轮可附一份 1 至 12000 字的草稿。');
    context.userDraft=work.draft;
    evidence.draftDigest=await agentDigest(work.draft);
  }
  if(includeNextStep){
    if(!work.nextStep.trim())fail(400,'会话中还没有待办说明。');
    context.userNextStep=work.nextStep;
    evidence.nextStepDigest=await agentDigest(work.nextStep);
  }
  if(includeAnalysis){
    const analysis=work.selection&&await workspaceAnalysis(db,scope,work.selection);
    if(!analysis?.dataVersion||['stale','unavailable'].includes(analysis.state))
      fail(409,'分析口径或覆盖已变化，请先核对。');
    context.observation={project:projects[work.projects.findIndex(p=>p.id===work.selection.projectId)].title,
      selection:work.selection,review:analysis};
    evidence.analysis=analysis;
  }
  const history=[];
  evidence.scopeKey=await agentDigest(work.projects);
  evidence.historyStatus=!includeHistory?'off':evidence.oneTurn?'single_turn':'empty';
  if(includeHistory&&!evidence.oneTurn){
    for(const turn of turns){
      const stop=!turn.answer?'note':turn.evidence.oneTurn?'single_turn':turn.model!==model?'model_changed':
        turn.evidence.scopeKey!==evidence.scopeKey?'project_changed':'';
      if(stop){evidence.historyStop=stop;break;}
      evidence.historyStatus='included';
      if(turn.question.length>600||turn.answer.length>600)evidence.historyTruncated=true;
      history.unshift({role:'user',content:turn.question.slice(0,600)},{role:'assistant',content:turn.answer.slice(0,600)});
    }
  }
  evidence.historyTurns=history.length/2;
  const prompt={model,question,context,history};
  if(JSON.stringify(prompt).length>16000)fail(400,'本轮上下文过长，请减少引用或项目。');
  const proof=[scope.company,scope.principal,thread.id,thread.revision,prompt,evidence];
  // A first turn also confirms the private material that will be saved.
  // None of these extra fields go to the model.
  if(input.opening)proof.push('opening-v1',input.issuedAt,input.opening,work);
  const token=await agentDigest(globalThis.ProjectDocs.stable(proof));
  return {prompt,token,evidence};
}
