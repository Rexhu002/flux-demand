import {leadReportScope,validLeadPair} from '../adapters/workspace/client.mjs';
import {readDraftLeadPair} from './agent.mjs';
import {sharedProjects} from './project-history.mjs';
import {agentDigest} from './project-revisions.mjs';
import {completeWorkspaceTurn} from './assistant-ai.mjs';
import {saveWorkspaceWork,resumeWorkspace,workspacePreview,sameWorkspaceProject} from './workspace-context.mjs';
import {workspaceSelection} from './workspace-analysis.mjs';
import {workspaceReport,reportGuard} from './workspace-report.mjs';
import {analysisScopeKey} from './workspace-quote.mjs';

export async function workspaceThreads(request,db,scope){
  const url=new URL(request.url);
  if([...url.searchParams.keys()].some(key=>url.searchParams.getAll(key).length!==1))invalid();
  if(request.method==='GET')return readThreads(db,scope,url.searchParams);
  if([...url.searchParams.keys()].some(k=>k!=='company'))invalid();
  return writeThread(db,scope,await workspaceInput(request));
}

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const invalid=()=>fail(400,'请检查会话、操作、版本及分页参数。');
const missing=()=>fail(404,'找不到可用的会话。');
const conflict=()=>fail(409,'会话、权限或材料已经更新，请保留本地草稿并重新读取。');
const positive=n=>Number.isSafeInteger(n)&&n>0;
const key=v=>typeof v==='string'&&/^[-a-zA-Z0-9_]{1,80}$/.test(v);
const fields=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const columns='t.id,t.title,t.revision,t.created_at createdAt,t.updated_at updatedAt,t.pinned,t.archived';
const own='t.company=? AND t.principal=?';
const stamp="(julianday('now')-2440587.5)*86400000";

export async function workspaceInput(request,max=80*1024){
  const reader=request.body?.getReader(),decoder=new TextDecoder();
  if(!reader)invalid();
  let raw='',n=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if((n+=value.byteLength)>max){await reader.cancel();fail(413,'提交内容过长。');}
    raw+=decoder.decode(value,{stream:true});
  }
  try{return JSON.parse(raw+decoder.decode());}catch{invalid();}
}

function linkedSources(work,links=[]){
  // Historical turns can quote a project that is no longer in the current
  // selection. Removing a chip must not weaken the thread's access boundary.
  const map=new Map(links.map(l=>[l.id,new Set(l.docs)]));
  for(const {id} of work.projects)if(!map.has(id))map.set(id,new Set());
  for(const doc of work.documents)map.get(doc.projectId).add(doc.id);
  if(map.size>32)fail(400,'本会话已关联 32 个不同项目，请另开一条会话。');
  return [...map].map(([id,docs])=>({id,docs:[...docs]}));
}

function threads(db,scope){
  const {company,actor,principal,access}=scope;
  const {cte,keys}=sharedProjects(company,actor);
  const owner=[company,principal];
  const allowed=source=>`NOT EXISTS(SELECT 1 FROM json_each(${source}) l
    WHERE NOT EXISTS(SELECT 1 FROM visible v WHERE v.project=CAST(l.value->>'$.id' AS TEXT)
      AND NOT coalesce(v.data->>'$.archived',0)
      AND NOT EXISTS(SELECT 1 FROM json_each(l.value,'$.docs') ref WHERE
        ${actor.historyPolicy?.documents===true?'':'1 OR '}NOT EXISTS(SELECT 1 FROM json_each(v.data,'$.projectDocs') d
          WHERE d.value->>'$.id'=ref.value AND NOT coalesce(d.value->>'$.archived',0)))))`;
  const visible='t.detached=0 AND '+allowed('t.links');
  const guard=`${own} AND ${access.sql}`;
  const statement=(sql,...args)=>db.prepare(cte+' '+sql).bind(...keys,...owner,...access.args,...args);
  const run=async(sql,...args)=>(await statement(sql,...args).all()).results;
  const get=async id=>{
    const [row]=await run(`SELECT ${columns},t.work,t.links,t.lease FROM workspace_threads t WHERE ${guard} AND t.id=? AND ${visible}`,id);
    if(!row)missing();
    return {...row,work:JSON.parse(row.work),links:JSON.parse(row.links)};
  };
  return {get,guard,statement,allowed,visible,run,owner};
}
function present({lease,links,...row}){
  return {...row,pinned:!!row.pinned,archived:!!row.archived};
}
async function history(db,scope,id,before,limit,pins){
  const {results}=await db.prepare(`SELECT revision,created_at createdAt,question,answer,model,evidence FROM workspace_turns
    WHERE company=? AND principal=? AND thread=? AND revision<? ORDER BY revision DESC LIMIT ?`)
    .bind(scope.company,scope.principal,id,before,limit).all();
  return results.map(r=>{
    const evidence=JSON.parse(r.evidence);
    // Pinned references are private storage metadata, never model input.
    if(evidence?.kind==='analysisDraft'&&evidence.leadReceipts){
      if(pins&&r.revision===1)pins.receipts=evidence.leadReceipts;
      delete evidence.leadReceipts;
    }
    return {...r,evidence};
  });
}
// Only return an exact, single-project model turn to the internal PRD planner.
// Thread visibility also covers projects and documents removed from work later.
export async function workspaceAnswer(db,scope,id,revision,project){
  if(!key(id)||!positive(revision))invalid();
  const thread=await threads(db,scope).get(id);
  const [turn]=await history(db,scope,id,revision+1,1);
  if(thread.archived||turn?.revision!==revision||!turn.answer||!turn.model||turn.evidence.answerTruncated)
    fail(409,'请选用有效会话中完整的模型回答。');
  if(turn.evidence.quoteReview)fail(409,'引用复核解读仅供本人核对。请从原引用预览更新，保留原文和人工决定。');
  const {projects,excerpt}=turn.evidence;
  if(projects?.length!==1||projects[0].id!==project.id||!sameWorkspaceProject(projects[0],project)||
     thread.links.some(link=>link.id!==project.id)||excerpt?.type==='file')
    fail(409,'仅可引用当前单项目版本的回答。含个人文件摘录的回答请另行整理。');
  const sql=` AND EXISTS(SELECT 1 FROM workspace_threads WHERE company=? AND principal=? AND id=?
      AND revision=? AND detached=0 AND archived=0)`;
  return {turn,guard:{sql,args:[scope.company,scope.principal,id,thread.revision]}};
}
function page(q,name,fallback,max){
  if(!q.has(name))return fallback;
  const value=Number(q.get(name));
  if(!positive(value)||String(value)!==q.get(name)||value>max)invalid();
  return value;
}
async function readThreads(db,scope,params){
  const {get,run,guard,visible}=threads(db,scope);
  const id=params.get('id'),limit=page(params,'limit',20,50);
  const drafts=params.get('view')==='analysisDrafts';
  const keys=id?['id','before']:drafts?['view','projectId','offset']:['offset','q','archived','projectId','unavailable'];
  if([...params.keys()].some(k=>!['company','limit',...keys].includes(k)))invalid();
  if(id){
    if(!key(id))invalid();
    const thread=await get(id);
    const before=page(params,'before',Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER);
    const pins={};
    const messages=await history(db,scope,id,before,limit+1,pins);
    const turns=messages.slice(0,limit).reverse();
    const first=turns[0];
    const draft=first?.revision===1&&first.evidence?.kind==='analysisDraft'?first.evidence:null;
    const live=await resumeWorkspace(db,scope,thread.work,draft);
    if(draft&&pins.receipts){
      const pair=await draftLeadPair(db,scope,draft,pins.receipts);
      live.leadCheck=pair?{state:'current',comparison:pair.comparison}:
        {state:'needs_review',message:'原两路线索依据已更新或不可用，请重新核对。原稿和手写补充已保留。'};
      if(!pair&&live.draftCheck.state==='current')
        live.draftCheck={state:'unavailable',message:'实验数据与原稿一致，两路线索仍需复核。'};
    }
    if((await get(id)).revision!==thread.revision)conflict();
    return reply({thread:present(thread),live,turns,before:messages.length>limit?turns[0].revision:null});
  }
  const offset=params.get('offset')==='0'?0:page(params,'offset',0,1000000);
  const q=(params.get('q')||'').trim(),archived=params.get('archived')??'0';
  const project=page(params,'projectId',null,Number.MAX_SAFE_INTEGER);
  const locked=params.get('unavailable')??'0';
  if(q.length>100||q.includes('\0')||!['0','1'].includes(archived)||!['0','1'].includes(locked))invalid();
  if(locked==='1'){
    if(q||project||params.has('archived'))invalid();
    const items=await run(`SELECT id,revision FROM workspace_threads t WHERE ${guard}
      AND NOT (${visible}) ORDER BY id LIMIT ? OFFSET ?`,limit+1,offset);
    return reply({items:items.slice(0,limit),nextOffset:items.length>limit?offset+limit:null});
  }
  const filters=['t.archived=?',visible],args=[Number(archived)];
  if(drafts){
    if(!project)invalid();
    // Titles and the thread's current work can change. The first turn is
    // immutable and belongs to exactly one project.
    filters.push(`EXISTS(SELECT 1 FROM workspace_turns m WHERE m.company=t.company
      AND m.principal=t.principal AND m.thread=t.id AND m.revision=1
      AND m.evidence->>'$.kind'='analysisDraft' AND m.evidence->>'$.projectId'=?)`);
    args.push(project);
  }else if(project){
    filters.push("EXISTS(SELECT 1 FROM json_each(t.links) l WHERE l.value->>'$.id'=?)");
    args.push(project);
  }
  if(q){
    filters.push(`(instr(lower(t.title),lower(?)) OR instr(lower(t.work->>'$.draft'),lower(?))
      OR instr(lower(t.work->>'$.nextStep'),lower(?)) OR EXISTS(
        SELECT 1 FROM workspace_turns m WHERE m.company=t.company AND m.principal=t.principal AND m.thread=t.id
        AND (instr(lower(m.question),lower(?)) OR instr(lower(m.answer),lower(?)))))`);
    args.push(q,q,q,q,q);
  }
  const rows=await run(`SELECT ${columns} FROM workspace_threads t WHERE ${guard} AND ${filters.join(' AND ')}
    ORDER BY t.pinned DESC,t.updated_at DESC,t.id LIMIT ? OFFSET ?`,...args,limit+1,offset);
  return reply({items:rows.slice(0,limit).map(present),nextOffset:rows.length>limit?offset+limit:null});
}

const contextKeys=['model','question','includeHistory','includeDraft','includeNextStep','includeAnalysis','excerpt','rewrite','quoteReview'];
const allowedOps={create:['title','work'],update:['title','pinned','archived','work'],delete:[],
  note:['eventId','question'],preview:contextKeys,ask:[...contextKeys,'eventId','token']};

async function newThread(db,scope,{work={},title},id=crypto.randomUUID()){
  const saved=await saveWorkspaceWork(db,scope,work);
  return {id,revision:1,title:title?.trim()||saved.projects[0]?.title.slice(0,120)||'新会话',work:saved,links:linkedSources(saved)};
}

// The optional lease reserves the first answer in the very same insert.
// A duplicate submission must never write to an existing conversation.
function insertThread(db,scope,thread,lease=null,guard={sql:'',args:[]}){
  const {owner,allowed}=threads(db,scope);
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const {id,title,work,links}=thread,now=new Date().toISOString(),refs=JSON.stringify(links);
  return db.prepare(`${cte} INSERT INTO workspace_threads(company,principal,id,title,created_at,updated_at,work,links,lease,lease_until)
    SELECT ?,?,?,?,?,?,?,?,?,${lease?stamp+'+90000':'NULL'} WHERE ${scope.access.sql} AND ${allowed('?')}${guard.sql}
    ON CONFLICT(company,principal,id) DO NOTHING`)
    .bind(...keys,...owner,id,title,now,now,JSON.stringify(work),refs,lease,...scope.access.args,refs,...guard.args);
}

async function draftLeadPair(db,scope,report,receipts){
  if(!validLeadPair(receipts))return null;
  try{
    const range=leadReportScope({...report,company:scope.company},scope.company,report.projectId);
    const pair=await readDraftLeadPair(db,scope,report.projectId,receipts,range.params);
    if(pair)range.check(pair.comparison);
    return pair;
  }catch(error){
    if(error.agentStatus||error.code==='scope_mismatch')return null;
    throw error;
  }
}

// An explicit private save. The client supplies only the reviewed identifiers,
// selection and optional personal prose. Rebuild all facts on the server.
async function saveAnalysisDraft(db,scope,input){
  const {projectId,projectVersion,selection,dataVersion,asOf,eventId,draft,leadReceipts}=input;
  if(leadReceipts!==undefined&&!validLeadPair(leadReceipts))invalid();
  if(!fields(input,['op','projectId','projectVersion','selection','dataVersion','asOf','eventId','draft','leadReceipts'])||
    !positive(projectId)||!key(eventId)||!selection||selection.projectId!==projectId||
    !(positive(projectVersion)||typeof projectVersion==='string'&&/^[^\r\n]{1,80}$/.test(projectVersion))||
    typeof dataVersion!=='string'||!/^[a-f0-9]{64}$/.test(dataVersion)||
    typeof asOf!=='string'||!/^\d{4}-\d\d-\d\d$/.test(asOf))invalid();
  const {get,owner}=threads(db,scope),stable=globalThis.ProjectDocs.stable;
  const id='draft-'+await agentDigest([...owner,eventId]);
  const fingerprint=await agentDigest(stable(input));
  const receipt=async replayed=>{
    const [prior]=(await db.prepare(`SELECT fingerprint FROM workspace_turns
      WHERE company=? AND principal=? AND thread=? AND revision=1`).bind(...owner,id).all()).results;
    if(!prior)return null;
    const thread=await get(id);
    if(prior.fingerprint!==fingerprint)conflict();
    return reply({id,revision:thread.revision,replayed},replayed?200:201);
  };
  const prior=await receipt(true);
  if(prior)return prior;
  const thread=await newThread(db,scope,{work:{projectIds:[projectId],draft}},id);
  const project=thread.work.projects[0];
  if(project.version!==projectVersion)conflict();
  const normalized=workspaceSelection(selection,project);
  if(stable(normalized)!==stable(selection)||!selection.source||selection.groups.length&&!selection.armVersion)invalid();
  const {report,armVersion,stamp}=await workspaceReport(db,scope,project,normalized,true);
  if(report.analysis.dataVersion!==dataVersion||report.analysis.asOf!==asOf)conflict();
  const method=normalized.method==='did'?'DID':'普通实验';
  const range=report.analysis.state==='exploratory'?'探索':'默认';
  thread.title=['实验周报',project.title.slice(0,64),'第 '+normalized.segment+' 段',method,range,asOf].join(' · ');
  thread.work.selection=normalized;
  const evidence={kind:'analysisDraft',oneTurn:true,scopeVersion:await analysisScopeKey(report,armVersion),...report};
  const guard=reportGuard(scope.company,projectId,stamp);
  guard.sql+=" AND date('now','+8 hours')=?";
  guard.args.push(asOf);
  if(leadReceipts){
    const pair=await draftLeadPair(db,scope,report,leadReceipts);
    if(!pair)conflict();
    evidence.leadReceipts=leadReceipts;
    guard.sql+=pair.guard.sql;
    guard.args.push(...pair.guard.args);
  }
  // Revision 1 is reserved in this id namespace. The batch cannot append to a
  // retry, leave an empty thread or overwrite an edited personal note.
  const [created]=await db.batch([
    insertThread(db,scope,thread,null,guard),
    db.prepare(`INSERT INTO workspace_turns(company,principal,thread,revision,event_id,fingerprint,created_at,question,evidence)
      SELECT company,principal,id,1,?,?,created_at,'实验周报 · 保存时的依据',? FROM workspace_threads
      WHERE company=? AND principal=? AND id=? AND revision=1 AND detached=0
      ON CONFLICT(company,principal,thread,revision) DO NOTHING`)
      .bind(eventId,fingerprint,JSON.stringify(evidence),...owner,id)
  ]);
  return await receipt(!created.meta.changes)||conflict();
}

async function writeThread(db,scope,input){
  const {op,id,revision,opening}=input||{};
  if(op==='saveAnalysisDraft')return saveAnalysisDraft(db,scope,input);
  const first=opening!==undefined;
  if(!Object.hasOwn(allowedOps,op))invalid();
  if(first&&(!['preview','ask'].includes(op)||!fields(opening,allowedOps.create)||input.includeHistory))invalid();
  const identity=op==='create'||first&&op==='preview'?[]:['id','revision'];
  if(!fields(input,['op',...identity,...allowedOps[op],...(first?['opening']:[]),...(first&&op==='ask'?['issuedAt']:[])]))invalid();
  if(identity.length&&(!key(id)||!positive(revision)))invalid();
  const title=first?opening.title:input.title;
  if(title!==undefined&&(typeof title!=='string'||!title.trim()||title.length>120||title.includes('\0')))invalid();
  for(const k of ['pinned','archived'])if(k in input&&typeof input[k]!=='boolean')invalid();
  if(first&&op==='preview'){
    const thread=await newThread(db,scope,opening);
    const issuedAt=Date.now();
    const {prompt,token,evidence}=await workspacePreview(db,scope,thread,{...input,issuedAt},[]);
    return reply({prompt,evidence,approval:{id:thread.id,issuedAt,token}});
  }
  if(first&&(revision!==1||!positive(input.issuedAt)||!/^[-a-f0-9]{36}$/.test(id)))invalid();
  const {get,guard,statement,visible,allowed,owner}=threads(db,scope);
  const now=new Date().toISOString();
  const changed=async query=>{
    const [result]=await db.batch([query]);
    if(!result.meta.changes)conflict();
  };
  if(op==='create'){
    const thread=await newThread(db,scope,input);
    await changed(insertThread(db,scope,thread));
    return reply({thread:present(await get(thread.id))},201);
  }
  if(op==='delete'){
    await changed(statement(`DELETE FROM workspace_threads AS t WHERE ${guard} AND id=? AND revision=?`,id,revision));
    return reply({deleted:true});
  }
  const thread=first?null:await get(id);
  if(op==='update'){
    if(thread.revision!==revision)conflict();
    if(!allowedOps.update.some(k=>k in input))invalid();
    const work=input.work===undefined?thread.work:await saveWorkspaceWork(db,scope,input.work,thread.work);
    const refs=JSON.stringify(linkedSources(work,thread.links));
    const {cte,keys}=sharedProjects(scope.company,scope.actor);
    await changed(db.prepare(`${cte} UPDATE workspace_threads AS t SET title=?,pinned=?,archived=?,work=?,links=?,updated_at=?,
      revision=revision+1,lease=NULL,lease_until=NULL WHERE ${guard} AND id=? AND revision=? AND ${visible} AND ${allowed('?')}`)
      .bind(...keys,input.title?.trim()??thread.title,Number(input.pinned??thread.pinned),Number(input.archived??thread.archived),
        JSON.stringify(work),refs,now,...owner,...scope.access.args,id,revision,refs));
    return reply({thread:present(await get(id))});
  }
  if(op==='preview'){
    if(thread.revision!==revision||thread.archived)conflict();
    const preview=await workspacePreview(db,scope,thread,input,await history(db,scope,id,revision+1,3));
    if((await get(id)).revision!==revision)conflict();
    return reply(preview);
  }
  const {eventId,question}=input;
  if(!key(eventId)||typeof question!=='string'||!question.trim()||question.length>6000||
    question.includes('\0')||op==='ask'&&typeof input.token!=='string')invalid();
  const fingerprint=await agentDigest(globalThis.ProjectDocs.stable(input));
  const prior=(await db.prepare(`SELECT revision,fingerprint FROM workspace_turns
    WHERE company=? AND principal=? AND thread=? AND event_id=?`).bind(...owner,id,eventId).all()).results[0];
  if(prior){
    if(prior.fingerprint!==fingerprint)conflict();
    const [turn]=await history(db,scope,id,prior.revision+1,1);
    const fresh=await get(id);
    return reply({turn,revision:fresh.revision,replayed:true});
  }
  if(first){
    const age=Date.now()-input.issuedAt;
    if(age<0||age>900000)conflict();
    const initial=await newThread(db,scope,opening,id);
    const preview=await workspacePreview(db,scope,initial,input,[]);
    if(preview.token!==input.token)conflict();
    return appendTurn(db,scope,initial,input,fingerprint);
  }
  if(thread.revision!==revision||thread.archived)conflict();
  return appendTurn(db,scope,thread,input,fingerprint);
}

// A short reservation prevents two tabs from paying for the same turn. Edits
// invalidate it. A crashed process never blocks the conversation indefinitely.
async function appendTurn(db,scope,thread,input,fingerprint){
  const {id,revision,work}=thread;
  const {guard,visible,owner,get}=threads(db,scope);
  const lease=crypto.randomUUID(),ask=input.op==='ask';
  const {cte,keys}=sharedProjects(scope.company,scope.actor);
  const first=!!input.opening;
  const [reserved]=await db.batch([first?insertThread(db,scope,thread,lease):db.prepare(`${cte} UPDATE workspace_threads AS t
    SET lease=?,lease_until=${stamp}+90000 WHERE ${guard} AND t.id=? AND t.revision=? AND ${visible}
    AND NOT t.archived AND (lease IS NULL OR lease_until<=${stamp})`)
    .bind(...keys,lease,...owner,...scope.access.args,id,revision)]);
  if(!reserved.meta.changes)conflict();
  try{
    let answer=null,evidence={projects:work.projects,selection:work.selection,files:work.files,documents:work.documents,oneTurn:true};
    if(ask){
      const check=async()=>{
        const current=await get(id);
        if(current.revision!==revision||current.lease!==lease)return false;
        const preview=await workspacePreview(db,scope,current,input,await history(db,scope,id,revision+1,3));
        return preview.token===input.token&&await scope.valid()?preview:null;
      };
      const preview=await check();
      if(!preview)conflict();
      evidence=preview.evidence;
      const completion=await completeWorkspaceTurn(scope.env,scope.company,preview.prompt,check);
      answer=completion.text;
      evidence.answerTruncated=completion.truncated;
    }
    const at=new Date().toISOString();
    const title=thread.title==='新会话'?input.question.trim().slice(0,60):thread.title;
    const current=`${guard} AND t.id=? AND t.revision=? AND t.lease=? AND t.lease_until>${stamp} AND ${visible}`;
    const batch=[
      db.prepare(`${cte} INSERT INTO workspace_turns(company,principal,thread,revision,event_id,fingerprint,created_at,question,answer,model,evidence)
        SELECT t.company,t.principal,t.id,t.revision+1,?,?,?,?,?,?,? FROM workspace_threads t WHERE ${current}`)
        .bind(...keys,input.eventId,fingerprint,at,input.question,answer,input.model??null,JSON.stringify(evidence),
          ...owner,...scope.access.args,id,revision,lease),
      db.prepare(`UPDATE workspace_threads SET lease=NULL,lease_until=NULL,revision=revision+1,title=?,updated_at=?
        WHERE company=? AND principal=? AND id=? AND revision=? AND lease=? AND EXISTS(
          SELECT 1 FROM workspace_turns WHERE company=? AND principal=? AND thread=? AND revision=? AND event_id=?)`)
        .bind(title,at,...owner,id,revision,lease,...owner,id,revision+1,input.eventId)
    ];
    const [insert,updated]=await db.batch(batch);
    if(!insert.meta.changes||!updated.meta.changes)conflict();
    await get(id);
    return reply({revision:revision+1,turn:{revision:revision+1,createdAt:at,question:input.question,answer,
      model:input.model??null,evidence},replayed:false});
  }catch(error){
    // Only discard this first-turn reservation if nobody edited or saved it.
    // A user-created draft and any successfully committed turn are retained.
    const cleanup=first?'DELETE FROM workspace_threads WHERE revision=1 AND ':
      'UPDATE workspace_threads SET lease=NULL,lease_until=NULL WHERE ';
    await db.batch([db.prepare(cleanup+'company=? AND principal=? AND id=? AND lease=?').bind(...owner,id,lease)]);
    throw error;
  }
}
