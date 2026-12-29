import {agentDigest} from './project-revisions.mjs';
import {sharedProjects} from './project-history.mjs';
import {lineageCorrection,decisionEvidenceState,decisionProofArgs} from './project-lineage.mjs';
import {referencedEditions} from './project-editions.mjs';
import '../dist/project-docs.js';
import '../dist/agent-intent.js';
import '../dist/memory-extract.js';
import '../dist/memory-proof.js';
import '../dist/memory-matches.js';
import '../dist/project-sense.js';
import '../dist/memory-model.js';
import '../dist/project-focus.js';
import {reviewCheckFor} from './review-checks.mjs';
import {agentSourceGuard,analysisCaptureGuard} from './analysis-questions.mjs';
import {reviewMetric} from './experiment-review.mjs';
import {reviewSourceKey} from './experiment-sources.mjs';
import {visibilityPrincipal} from './visibility.mjs';

// A note can belong to a segment before the experiment is queryable.
export const memorySegmentSQL=`CASE WHEN json_extract(d.payload,'$.sidStart') OR length(json_extract(d.payload,'$.sid'))>0
      OR length(json_extract(d.payload,'$.experimentId'))>0 OR json_array_length(d.payload,'$.experimentArms')>0
      OR json_array_length(d.payload,'$.segmentHistory')>0
    THEN 1+COALESCE(json_array_length(d.payload,'$.segmentHistory'),0) END`;

// Read only the experiment configuration needed to bind an explicit watch.
// All field names are constants. No user-provided SQL paths or copied results.
export function memoryWatchProjection(command,company){
  const bound=p=>{
    const rule=globalThis.ProjectFocus.waitRule(p.text);
    return ['action','hypothesis'].includes(p.kind)&&rule;
  };
  if(!command||!(command.parts||[command]).some(bound))return '';
  return memoryWatchFields(company);
}
export function memoryWatchFields(company){
  const paths=globalThis.ProjectFocus.watchFields.map(k=>"'$."+k+"'").join(',');
  const key=company==='default'?"'default'":'d.company_id';
  return `,json_extract(d.payload,${paths}) AS watch,
    (SELECT markdown FROM company_profiles WHERE id=${key}) AS profile,
    (SELECT source FROM experiment_sources WHERE company=${key}) AS source`;
}
export function memoryWatch(target){
  if(!target.watch)return {};
  const data=JSON.parse(target.watch);
  const row=Object.fromEntries(globalThis.ProjectFocus.watchFields.map((k,i)=>[k,data[i]]));
  return {watchKey:globalThis.ProjectFocus.watchKey(row),watchMetric:reviewMetric(row,target.profile),
    watchSource:reviewSourceKey(target.source,row)};
}
export const memoryCurrent=`NOT EXISTS(SELECT 1 FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand AND n.thread=m.thread AND n.revision>m.revision)`;

// A follow-up is independent once created. Protect only a new or changed
// source. Existing links must remain editable after withdrawal or a restore.
// The journal can change without advancing the workspace revision, so this
// check belongs on the committing UPDATE, not only in an earlier read.
export function memoryFollowGuard(company,changes,review){
  const linked=changes.filter(x=>x.c==='feedback'&&x.v?.sourceMemory);
  if(!linked.length)return;
  const blocked=new Set(changes.filter(x=>x.c==='demands'&&(!x.v||x.v.archived||
    x.v.state==='已结束'||x.v.visibility==='private')).map(x=>Number(x.k)));
  const links=linked.map(({k,v})=>[k,v.demandId,v.sourceMemory.id,v.sourceMemory.version,Number(blocked.has(v.demandId))]);
  const table=company?'company_records':'workspace_records',scope=company||'default';
  const guard=company?'company_id=? AND ':'',args=company?[company]:[];
  if(review){
    // Optional precondition on one explicit "checked" completion. Do not
    // turn a note into a task or move its original pointer to the review.
    const {k,v}=linked[0];
    return {sql:` AND EXISTS(
      SELECT 1 FROM ${table} f JOIN ${table} d ON ${company?'d.company_id=f.company_id AND ':''}
        d.collection='demands' AND d.record_id=?
      JOIN project_memory m ON m.company=? AND m.demand=? AND m.thread=? AND m.revision=? AND m.state=?
      WHERE ${company?'f.company_id=? AND ':''} f.collection='feedback' AND f.record_id=?
        AND json_extract(f.payload,'$.demandId')=m.demand AND json_extract(f.payload,'$.sourceMemory.id')=m.thread
        AND json_extract(f.payload,'$.sourceMemory.version')=? AND json_extract(f.payload,'$.status') IN ('待跟进','跟进中')
        AND NOT COALESCE(json_extract(d.payload,'$.archived'),0) AND json_extract(d.payload,'$.state')<>'已结束'
        AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
        AND NOT EXISTS(SELECT 1 FROM demand_visibility a WHERE a.company_id=m.company AND a.demand_id=m.demand AND a.is_private=1)
        AND m.detached=0 AND m.private_to='' AND ${memoryCurrent})`,
      args:[String(v.demandId),scope,v.demandId,v.sourceMemory.id,review.version,review.state,...args,k,v.sourceMemory.version]};
  }
  return {sql:` AND NOT EXISTS (
    SELECT 1 FROM json_each(?) l
    WHERE NOT EXISTS(SELECT 1 FROM ${table} f WHERE ${guard} f.collection='feedback'
      AND f.record_id=json_extract(l.value,'$[0]') AND json_extract(f.payload,'$.demandId')=json_extract(l.value,'$[1]')
      AND json_extract(f.payload,'$.sourceMemory.id')=json_extract(l.value,'$[2]')
      AND json_extract(f.payload,'$.sourceMemory.version')=json_extract(l.value,'$[3]'))
    AND (json_extract(l.value,'$[4]') OR NOT EXISTS(
      SELECT 1 FROM ${table} d WHERE ${guard} d.collection='demands' AND d.record_id=CAST(json_extract(l.value,'$[1]') AS TEXT)
        AND NOT COALESCE(json_extract(d.payload,'$.archived'),0) AND json_extract(d.payload,'$.state')<>'已结束'
        AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
        AND NOT EXISTS(SELECT 1 FROM demand_visibility a WHERE a.company_id=? AND a.demand_id=json_extract(l.value,'$[1]') AND a.is_private=1))
    OR NOT EXISTS(SELECT 1 FROM project_memory m WHERE m.company=? AND m.demand=json_extract(l.value,'$[1]')
      AND m.thread=json_extract(l.value,'$[2]') AND m.revision=json_extract(l.value,'$[3]')
      AND m.detached=0 AND m.private_to='' AND m.state='open' AND ${memoryCurrent})))`,
    args:[JSON.stringify(links),...args,...args,scope,scope]};
}
// Only the explicitly published words and exact journal pointers enter a
// weekly note. A previous publication remains readable after a correction.
// A new link must still be a current shared decision/action at commit time.
export function memoryWeekGuard(company,changes){
  const links=[];
  for(const {c,k,v} of changes){
    if(c!=='demands'||!v?.weeklyNotes)continue;
    const current=!v.archived&&v.visibility!=='private'&&v.state==='实验中'?1+(v.segmentHistory?.length||0):0;
    for(const [week,note] of Object.entries(v.weeklyNotes)){
      for(const ref of note.analysisLinks||[])links.push([k,week,ref.id,ref.version,ref.kind,current]);
      // A historic edition may only retain references previously published
      // to this week. Do not introduce a fresh link through a past cutoff.
      const seen=new Set();
      for(const edition of note.previous||[])for(const ref of edition.analysisLinks||[]){
        const key=ref.id+'/'+ref.version+'/'+ref.kind;
        if(!seen.has(key))links.push([k,week,ref.id,ref.version,ref.kind,-1]);
        seen.add(key);
      }
    }
  }
  if(!links.length)return;
  const table=company?'company_records':'workspace_records';
  const same=`json_extract(e.value,'$.id')=json_extract(l.value,'$[2]') AND json_extract(e.value,'$.version')=json_extract(l.value,'$[3]')
    AND json_extract(e.value,'$.kind')=json_extract(l.value,'$[4]')`;
  return {sql:` AND NOT EXISTS(
    SELECT 1 FROM json_each(?) l WHERE NOT EXISTS(
      SELECT 1 FROM ${table} d WHERE ${company?'d.company_id=? AND ':''}d.collection='demands'
        AND d.record_id=json_extract(l.value,'$[0]') AND (
        EXISTS(SELECT 1 FROM json_each(d.payload,'$.weeklyNotes."'||json_extract(l.value,'$[1]')||'".analysisLinks') e WHERE ${same})
        OR (json_extract(l.value,'$[5]')=-1 AND EXISTS(
          SELECT 1 FROM json_each(d.payload,'$.weeklyNotes."'||json_extract(l.value,'$[1]')||'".previous') old,
            json_each(old.value,'$.analysisLinks') e WHERE ${same}))
        OR (json_extract(l.value,'$[5]')=1+COALESCE(json_array_length(d.payload,'$.segmentHistory'),0)
          AND json_extract(d.payload,'$.state')='实验中'
          AND NOT COALESCE(json_extract(d.payload,'$.archived'),0)
          AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
          AND EXISTS(SELECT 1 FROM project_memory m WHERE m.company=? AND m.demand=CAST(d.record_id AS INTEGER)
            AND m.thread=json_extract(l.value,'$[2]') AND m.revision=json_extract(l.value,'$[3]') AND m.kind=json_extract(l.value,'$[4]')
            AND m.state='open' AND m.private_to='' AND m.detached=0 AND ${memoryCurrent}
            AND json_extract(m.payload,'$.segment')=json_extract(l.value,'$[5]')
            AND json_extract(m.payload,'$.analysisReceipt') IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM demand_visibility a WHERE a.company_id=m.company AND a.demand_id=m.demand AND a.is_private=1)))
      )))`,args:[JSON.stringify(links),...(company?[company]:[]),company||'default']};
}

// An excerpt belongs to the first edition. Later decisions may replace its
// meaning without inheriting its source or making that line a new candidate.
const memoryRoot=`JOIN project_memory root ON root.company=m.company AND root.demand=m.demand
  AND root.thread=m.thread AND root.revision=1 AND root.detached=0 AND root.private_to=m.private_to`;

// The attention projection and the confirmation path must pick exactly the
// same candidate set. SQLite prunes only; ProjectFocus reads the actual words.
function memoryStatusClause(){
  const match=globalThis.ProjectFocus.statusTerms.map(()=>"instr(json_extract(m.payload,'$.text'),?)>0").join(' OR ');
  return `json_extract(m.payload,'$.origin') IS NULL AND COALESCE(json_extract(m.payload,'$.segment'),v.stage)=v.stage
    AND (${match})`;
}

// Callers have already authorized the visible, shared projects. Bind creation
// to the signed-in author. A later reviewer rechecks the original author's
// statements, never their own. Do not return their identity or note contents.
export async function memoryStatusGuards(db,company,refs,author=null){
  if(!refs.length)return [];
  const {statusLimit,statusTerms,projectNotes,statusMatches}=globalThis.ProjectFocus;
  const keys=refs.map(({row,reference,stage})=>[row.id,reference.id,reference.version,stage]);
  const {results}=await db.prepare(`WITH requested AS (
      SELECT j.key idx,root.demand,root.actor,root.seq origin,json_extract(j.value,'$[3]') stage
      FROM json_each(?) j JOIN project_memory root ON root.company=?
        AND root.demand=json_extract(j.value,'$[0]') AND root.thread=json_extract(j.value,'$[1]')
        AND root.revision=json_extract(j.value,'$[2]')
      WHERE root.detached=0 AND root.private_to='' AND root.state='open' ${author===null?'':'AND root.actor=?'}
    ), ranked AS (
      SELECT v.idx,v.origin,m.seq,row_number() OVER(PARTITION BY v.idx ORDER BY m.seq DESC) pos
      FROM requested v JOIN project_memory m ON m.company=? AND m.demand=v.demand AND m.actor=v.actor
      WHERE m.private_to='' AND m.detached=0 AND m.state='open' AND m.kind IN ('progress','decision')
        AND ${memoryCurrent} AND ${memoryStatusClause()}
    ) SELECT r.idx,r.origin,r.seq,m.payload,(SELECT max(seq) FROM project_memory) checkpoint
      FROM ranked r JOIN project_memory m ON m.seq=r.seq WHERE r.pos<=?`)
    .bind(JSON.stringify(keys),company,...(author===null?[]:[author]),company,...statusTerms,statusLimit).all();
  const notes=refs.map(()=>[]);
  for(const r of results)notes[r.idx].push({...JSON.parse(r.payload),seq:r.seq,mine:true});
  return refs.map(({row,stage,reference},idx)=>{
    if(!statusMatches(row,{number:stage},projectNotes(notes[idx]).items,reference))return null;
    const {origin,checkpoint}=results.find(r=>r.idx===idx);
    // Include withdrawals and new threads, not just corrections to the
    // referenced version. This predicate is part of the actual write.
    return {sql:` AND EXISTS(SELECT 1 FROM project_memory root WHERE root.seq=? AND root.detached=0
      AND root.private_to='' AND NOT EXISTS(SELECT 1 FROM project_memory newer
        WHERE newer.company=root.company AND newer.demand=root.demand AND newer.detached=0
          AND newer.actor=root.actor AND newer.private_to='' AND newer.seq>?))`,args:[origin,checkpoint]};
  });
}

// Only match text the reviewer already sees, inside one visible project and
// privacy boundary. Keep one result per segment, but never hide an exact
// document citation even if the user has since corrected the note.
export async function memoryAssociations(db,scope,keys,privateTo,candidates,docId){
  if(!candidates.length)return [];
  const {text,key}=globalThis.FlowMatches;
  const texts=candidates.filter(c=>key(c.intent||c.kind,c.text)).map(c=>text(c.text));
  if(!docId&&!texts.length)return [];
  const values=[...keys,privateTo,JSON.stringify([...new Set(texts)])];
  const origin=docId?` OR (json_extract(root.payload,'$.origin.docId')=?
    AND json_extract(root.payload,'$.origin.quote') IN (SELECT value FROM json_each(?)))`:'';
  if(docId)values.push(docId,JSON.stringify(candidates.map(c=>c.text)));
  const sql=`WITH found AS (
    SELECT m.seq,m.kind,rtrim(json_extract(m.payload,'$.text'),' 。') body,
      json_extract(m.payload,'$.segment') stage
      ${docId?",CASE WHEN json_extract(root.payload,'$.origin.docId') IS NOT NULL THEN root.seq END AS original":''}
    FROM project_memory m ${docId?memoryRoot:''} WHERE ${scope} AND m.private_to=? AND m.detached=0 AND m.state<>'withdrawn' AND ${memoryCurrent}
      AND (rtrim(json_extract(m.payload,'$.text'),' 。') IN (SELECT value FROM json_each(?))${origin})
    ), picked AS (SELECT max(seq) seq${docId?',original':''} FROM found GROUP BY kind,body,stage${docId?',original':''})
    SELECT p.seq,m.payload${docId?',first.payload original':''} FROM picked p JOIN project_memory m ON m.seq=p.seq
    ${docId?'LEFT JOIN project_memory first ON p.original=first.seq AND m.revision>1':''}
    ORDER BY p.seq DESC`;
  return (await db.prepare(sql).bind(...values).all()).results.map(r=>{
    const note={...JSON.parse(r.payload),seq:r.seq};
    if(note.previousDecision&&r.original)note.initialExcerpt=JSON.parse(r.original);
    return note;
  });
}

const evidenceFlags=value=>value?{evidencePending:true,...(value===2?{evidenceUnavailable:true}:{})}:{};

// Reuse the authenticated, single-snapshot shared version lookup, including
// the entitlement revision. The Request stays inside the application.
export async function projectTurnCurrent(request,db,company,actor,project,sources){
  const url=new URL('/api/project-memory',request.url);
  url.search=new URLSearchParams({id:project.id,view:'versions',shared:1});
  if(project.notes.length)url.searchParams.set('threads',project.notes.map(n=>n.id).join(','));
  try{
    const data=await (await projectMemoryApi(new Request(url),db,company,actor,undefined,sources)).json();
    return data.version===project.version&&!data.personal&&!data.archived&&data.items.length===project.notes.length&&
      project.notes.every(n=>data.items.some(m=>n.id===m.id&&n.version===m.version&&m.state==='open'&&!m.evidencePending));
  }catch(error){
    if([401,403,404].includes(error.status))return false;
    throw error;
  }
}

// Project records are an independent revision stream. A note cannot stale an IM
// suggestion, fire a data-source trigger or overwrite another demand field.
export async function projectMemoryApi(request,db,company,actor,author,sources){
  const model=globalThis.FlowMemory,principal=visibilityPrincipal(actor);
  const reply=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  function fail(status,message){throw Object.assign(Error(message),{status});}
  const invalid=()=>fail(400,'请检查项目编号、筛选条件和分页位置');
  const conflict=()=>fail(409,'项目或记录已更新，请刷新后再核对。未覆盖原记录。');
  if(!actor.managementRole||!principal)fail(403,'当前账号无权查看项目记忆');
  const qs=new URL(request.url).searchParams,rawId=qs.get('id'),id=Number(rawId);
  const view=qs.get('view'),lessons=view==='lessons',attention=view==='attention';
  const signals=lessons||attention||view==='signals',ids=(qs.get('ids')||'').split(',');
  const activity=qs.has('activity'),brief=qs.has('brief');
  if(brief&&(!attention||qs.get('brief')!=='1'||ids.length>12||new Set(ids).size!==ids.length||
    [...qs.keys()].some(k=>!['company','view','ids','brief'].includes(k)||qs.getAll(k).length!==1)))invalid();
  if(activity&&(view!=='signals'||qs.get('activity')!=='1'||new Set(ids).size!==ids.length||
    [...qs.keys()].some(k=>!['company','view','ids','activity'].includes(k)||qs.getAll(k).length!==1)))invalid();
  const valid=k=>Number.isSafeInteger(Number(k))&&Number(k)>0&&String(Number(k))===k;
  if(signals?request.method!=='GET'||ids.length>50||!ids.every(valid):!valid(rawId))invalid();
  if(lessons){
    if(!valid(rawId)||ids.length>16||new Set(ids).size!==ids.length||ids.includes(rawId))invalid();
    ids.push(rawId);
  }
  if(!['GET','POST'].includes(request.method))fail(405,'请求方法无效');
  const post=request.method==='POST';

  const story=view==='story',overview=view==='overview',capture=view==='capture';
  if(capture&&(post||!model.validId(qs.get('thread'))||!valid(qs.get('version'))||
    [...qs.keys()].some(k=>!['company','id','view','thread','version'].includes(k)||qs.getAll(k).length!==1)))invalid();
  // The overview, unlike the owner's full journal, uses the same audience
  // as the directory. Filter before ranking and pagination, including counts.
  if(overview&&(post||[...qs.keys()].some(k=>!['company','view','id','limit','from','through','skip'].includes(k)||qs.getAll(k).length!==1)))invalid();
  const saved=qs.has('from')||qs.has('through');
  const span=saved&&model.savedRange(qs.get('from'),qs.get('through'));
  if(saved&&(!overview||!span))invalid();
  if(qs.has('skip')&&(!span||!/^\d{1,6}$/.test(qs.get('skip'))))invalid();
  const skip=Number(qs.get('skip')||0);
  const versions=view==='versions',attachments=view==='attachments';
  // A short team update uses only shared material and is sensitive to new
  // threads, not just changes to the selected excerpts. Scope its read marker
  // to this one project. Regular loads, exports and model turns stay as-is.
  const shared=qs.get('shared')==='1';
  const work=qs.get('work')==='1';
  if(qs.has('work')&&(!shared||!versions||!work))invalid();
  if(qs.has('shared')&&(!shared||post||(!versions&&view!==null)||qs.getAll('shared').length!==1||
      !versions&&[...qs.keys()].some(k=>!['id','company','shared','limit'].includes(k)||qs.getAll(k).length!==1)))invalid();
  const citationHint=qs.has('citationDoc')||qs.has('citationRevision');
  if(citationHint&&(!versions||shared||!model.validId(qs.get('citationDoc'))||qs.get('citationDoc').length>64||
      !valid(qs.get('citationRevision'))))invalid();
  if((versions||attachments||qs.has('threads')||qs.has('feedback'))&&(!versions&&!attachments||post||
     attachments&&qs.has('feedback')||
     [...qs.keys()].some(k=>!['id','company','view','threads','feedback','shared','work','citationDoc','citationRevision'].includes(k)||qs.getAll(k).length!==1)))invalid();
  const exporting=qs.has('export');
  if(exporting&&(post||qs.get('export')!=='1'||qs.getAll('export').length!==1||
    ['history','revision','withdrawn','view'].some(k=>qs.has(k))||['kind','q','before','limit'].some(k=>qs.getAll(k).length>1)))invalid();
  if(story&&(post||qs.getAll('view').length!==1||['q','history','revision','kind','withdrawn','state'].some(k=>qs.has(k))))invalid();
  const topic=qs.get('topic'),origin=qs.get('origin'),stage=qs.get('stage');
  if(['topic','origin','stage'].some(key=>qs.has(key)&&(!story||qs.getAll(key).length!==1))||
    topic!==null&&!['decision','note'].includes(topic)||
    origin!==null&&!['message','agent','system','document','chat'].includes(origin)||
    stage!==null&&stage!=='none'&&!/^(?:around)?[1-9]\d{0,5}$/.test(stage)||stage==='around1')invalid();
  const state=qs.get('state'),type=qs.get('kind'),segment=qs.get('segment');
  if(segment!==null&&(!valid(segment)||post||qs.has('view')||qs.has('history')||qs.has('withdrawn')||
    qs.getAll('kind').length>1||type!==null&&!Object.hasOwn(model.kinds,type)||qs.getAll('segment').length!==1))invalid();
  if(state!==null&&(post||qs.has('view')||qs.has('history')||qs.has('withdrawn')||qs.getAll('state').length!==1||
    qs.getAll('kind').length!==1||!(type==='blocker'&&['open','resolved'].includes(state)||
      type==='hypothesis'&&['open','supported','refuted','reviewed'].includes(state))))invalid();
  const revision=qs.get('revision');
  if(revision!==null&&(post||!valid(revision)||qs.getAll('revision').length!==1||
     qs.getAll('history').length!==1||!model.validId(qs.get('history'))||
     ['view','before','kind','withdrawn','q'].some(k=>qs.has(k))))invalid();
  const extracts=qs.get('view')==='extracts',docId=qs.get('document');
  if(extracts&&(post||!model.validId(docId)))invalid();
  let command;
  if(post){
    if(request.headers.get('sec-fetch-site')==='cross-site')fail(403,'请在工作台内提交记录');
    if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail(415,'请使用 JSON');
    if(Number(request.headers.get('content-length'))>24576)fail(413,'请求过大');
    const bytes=await request.arrayBuffer();
    if(bytes.byteLength>24576)fail(413,'请求过大');
    let input;
    try{input=JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,'请检查记录内容');}
    command=model.command(input);
  }
  const scoped=company!=='default',grant=actor.entitlement;
  const guard=` FROM ${scoped?'company_records':'workspace_records'} d
    LEFT JOIN demand_visibility a ON a.company_id=? AND a.demand_id=CAST(d.record_id AS INTEGER)
    WHERE ${scoped?'d.company_id=? AND ':''}d.collection='demands' AND d.record_id ${signals?'IN (SELECT value FROM json_each(?))':'=?'}
    ${shared?'AND COALESCE(a.is_private,0)=0':''}
    AND ((COALESCE(a.is_private,0)=0 AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private')
      OR (a.is_private=1 AND a.principal=?))${grant?`
    AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)`:''}`;
  const args=[company,...(scoped?[company]:[]),signals?JSON.stringify(ids):rawId,principal,...(grant?[company,grant.revision,grant.expiresAt,grant.expiresAt]:[])];
  const query=async(sql,params)=>(await db.prepare(sql).bind(...params).all()).results;
  function projectGroups(results){
    const groups=new Map();
    for(const r of results){
      if(!groups.has(r.id))groups.set(r.id,{demand:r.id,version:r.version,notes:[]});
      if(r.payload)groups.get(r.id).notes.push(decodeNote(r));
    }
    return groups;
  }
  const current=memoryCurrent;
  // The policy controls access to amendment details, never whether a
  // disputed decision can become verified on its own. Check a single set of
  // current grants across each visible page, including predecessor projects.
  // Keep these live flags out of the stored note and its later revisions.
  const checkSource=!post&&sources&&(!signals||lessons)&&!extracts&&(!versions||qs.has('threads'));
  const proofArgs=checkSource?await decisionProofArgs(company,sources,lessons?ids:[rawId]):[];
  const warning=post?'':`,${decisionEvidenceState(checkSource)} evidencePending`;
  const decodeNote=r=>({...JSON.parse(r.payload),mine:!!r.mine,seq:r.seq,...evidenceFlags(r.evidencePending)});
  if(attachments){
    // Check the selected threads and the project in the same read. A newer
    // note elsewhere in the journal does not invalidate these exact editions.
    const ids=(qs.get('threads')||'').split(',');
    if(ids.length>3||new Set(ids).size!==ids.length||!ids.every(model.validId))invalid();
    const [v]=await query(`SELECT d.record_version AS version,
      (SELECT json_group_array(m.payload) FROM project_memory m
       WHERE m.company=? AND m.demand=? AND m.private_to='' AND m.detached=0 AND m.state='open'
       AND m.thread IN (SELECT value FROM json_each(?)) AND ${current} AND NOT (${decisionEvidenceState(checkSource)})) notes ${guard}
      AND COALESCE(a.is_private,0)=0 AND NOT COALESCE(json_extract(d.payload,'$.archived'),0)`,
      [company,id,JSON.stringify(ids),...proofArgs,...args]);
    if(!v)fail(404,'项目不存在或不可用');
    const byId=new Map(JSON.parse(v.notes).map(raw=>{const n=JSON.parse(raw);return [n.id,n];}));
    return reply({version:v.version,personal:false,archived:false,items:ids.map(id=>byId.get(id)).filter(n=>n&&!n.personal).map(model.excerpt)});
  }
  // Do not aggregate task discussions and revisions into the read marker.
  const taskView=`json_object('id',f.record_id,
        'updatedAt',json_extract(f.payload,'$.updatedAt'),'status',json_extract(f.payload,'$.status')
        ${work||brief?`,'owner',json_extract(f.payload,'$.owner'),'dueDate',json_extract(f.payload,'$.dueDate'),'text',json_extract(f.payload,'$.text'),
        'sourceDoc',json_extract(f.payload,'$.sourceDoc'),'sourceDocMark',json_extract(f.payload,'$.sourceDocMark')`:''})`;
  if(versions){
    // A read-only check just before turning a local answer into a document.
    // Scope all citations and the authorized project to one SQLite snapshot.
    const idsFor=k=>qs.has(k)?qs.get(k).split(','):[];
    const threads=idsFor('threads'),feedback=idsFor('feedback');
    if(threads.length+feedback.length>30||[threads,feedback].some(a=>new Set(a).size!==a.length||!a.every(model.validId)))invalid();
    const hint=citationHint&&actor.historyPolicy?.links&&actor.historyPolicy.documents?sharedProjects(company,actor):null;
    const [v]=await query(`${hint?.cte||''} SELECT d.record_version AS version,COALESCE(a.is_private,0) personal,
      COALESCE(json_extract(d.payload,'$.archived'),0) archived,
      ${hint?`EXISTS(SELECT 1 FROM project_links l
        JOIN visible p ON p.project=l.parent JOIN visible t ON t.project=l.child
        JOIN project_citations c ON c.company=l.company AND c.edge=l.edge AND c.closed_at IS NULL
        JOIN project_memory m ON m.seq=c.source_seq AND m.company=l.company AND m.demand=CAST(l.parent AS INTEGER)
          AND m.detached=0 AND m.private_to=''
        WHERE l.company=? AND l.child=d.record_id AND l.closed_at IS NULL AND c.document=? AND c.edition=?) hasCitations,`:''}
      ${shared?`(SELECT COALESCE(max(m.seq),0) FROM project_memory m
        WHERE m.company=? AND m.demand=? AND m.detached=0 AND m.private_to='') AS cutoff,`:''}
      (SELECT json_group_array(json_object('id',m.thread,'version',m.revision,'state',m.state,'evidencePending',${decisionEvidenceState(checkSource)}))
        FROM project_memory m WHERE m.company=? AND m.demand=? AND m.detached=0 AND
        (m.private_to='' OR m.private_to=?) AND m.thread IN (SELECT value FROM json_each(?)) AND ${current}) AS notes,
      CASE WHEN a.is_private=1 THEN '[]' ELSE (SELECT json_group_array(${taskView})
        FROM ${scoped?'company_records':'workspace_records'} f
        WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback' ${work?'':'AND f.record_id IN (SELECT value FROM json_each(?))'}
        AND json_extract(f.payload,'$.demandId')=?) END AS tasks ${guard}`,
      [...(hint?[...hint.keys,company,qs.get('citationDoc'),+qs.get('citationRevision')]:[]),
        ...(shared?[company,id]:[]),...proofArgs,company,id,shared?'':principal,JSON.stringify(threads),...(scoped?[company]:[]),
        ...(work?[]:[JSON.stringify(feedback)]),id,...args]);
    if(!v)fail(404,'未找到可查看的项目');
    // Only the opaque comparison value and the explicitly cited task
    // pointers leave this request. Never expose the internal task projection.
    const all=JSON.parse(v.tasks);
    return reply({version:v.version,personal:!!v.personal,archived:!!v.archived,...(shared?{cutoff:v.cutoff}:{}),
      ...(citationHint?{hasCitations:!!v.hasCitations}:{}),
      ...(work?{workMark:model.workMark(all)}:{}),items:JSON.parse(v.notes).map(({evidencePending,...n})=>({...n,...evidenceFlags(evidencePending)})),
      feedback:all.filter(f=>feedback.includes(f.id)).map(({id,status,updatedAt})=>({id,status,updatedAt}))});
  }
  if(lessons){
    // Both the target and every source must still be shared. Checking the
    // latest revision before ranking prevents a withdrawal or reopening from
    // resurfacing earlier text. The target itself contributes no excerpts.
    const results=await query(`WITH shared AS (
      SELECT CAST(d.record_id AS INTEGER) id,d.record_version version ${guard}
        AND COALESCE(a.is_private,0)=0 AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
    ), visible AS (
      SELECT * FROM shared WHERE EXISTS(SELECT 1 FROM shared WHERE id=?)
    ), ranked AS (
      SELECT m.demand,m.seq,row_number() OVER(PARTITION BY m.demand,m.state ORDER BY m.seq DESC) pos
      FROM project_memory m JOIN visible v ON m.demand=v.id
      WHERE m.company=? AND m.demand<>? AND m.detached=0 AND m.private_to=''
        AND ((m.kind='decision' AND m.state='open') OR (m.kind='blocker' AND m.state='resolved')
          OR (m.kind='hypothesis' AND m.state IN ('supported','refuted'))) AND ${current}
    ) SELECT v.id,v.version,r.seq,m.payload${warning} FROM visible v
      LEFT JOIN ranked r ON r.demand=v.id AND r.pos<=3
      LEFT JOIN project_memory m ON m.seq=r.seq`,[...args,id,company,id,...proofArgs]);
    const groups=projectGroups(results);
    if(!groups.has(id))fail(404,'未找到可查阅历史的共享项目');
    const {version}=groups.get(id);
    groups.delete(id);
    return reply({version,projects:[...groups.values()].map(({demand,version,notes})=>({demand,version,...model.lessons(notes)}))});
  }
  if(brief){
    // One authorized snapshot per page. Follow-ups have their own revision
    // stream, so the demand version alone cannot validate an old next step.
    const head=kind=>`(SELECT m.payload FROM project_memory m
      WHERE m.company=? AND m.demand=v.id AND m.detached=0 AND m.private_to='' AND ${current}
        ${kind?`AND m.kind='${kind}' AND m.state='open' AND COALESCE(json_extract(m.payload,'$.segment'),v.stage)=v.stage`:
          "AND m.state<>'withdrawn'"} ORDER BY m.seq DESC LIMIT 1)`;
    const rows=await query(`WITH visible AS MATERIALIZED (
      SELECT CAST(d.record_id AS INTEGER) id,d.record_version version,
        COALESCE(json_array_length(d.payload,'$.segmentHistory'),0)+1 stage ${guard}
        AND COALESCE(a.is_private,0)=0 AND COALESCE(json_extract(d.payload,'$.archived'),0)=0
        AND COALESCE(json_extract(d.payload,'$.state'),'') NOT IN ('已结束','已完成','已回收')
    ), tasks AS (
      SELECT v.id,json_group_array(${taskView}) records FROM ${scoped?'company_records':'workspace_records'} f
      JOIN visible v ON v.id=json_extract(f.payload,'$.demandId')
      WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback' GROUP BY v.id
    ) SELECT v.id,v.version,t.records,${head()} note,${head('decision')} decision,${head('blocker')} blocker
      FROM visible v LEFT JOIN tasks t ON t.id=v.id`,[...args,...(scoped?[company]:[]),company,company,company]);
    return reply({company,projects:rows.map(r=>model.brief(r.id,r.version,{
      note:JSON.parse(r.note),decision:JSON.parse(r.decision),blocker:JSON.parse(r.blocker)
    },JSON.parse(r.records||'[]')))});
  }
  if(attention){
    // This is a bounded read of the projects the caller can still see. Keep
    // revisions, visibility and ownership in the same database snapshot.
    const {statusLimit,statusTerms,projectNotes}=globalThis.ProjectFocus;
    const linked=qs.get('linked')==='1';
    // Only the reminder surfaces ask for this projection, and only if the
    // workspace already contains a linked, unfinished task. Select by company,
    // project and original thread. A withdrawal or reopening supersedes it.
    const reviews=linked?`UNION ALL
      SELECT DISTINCT m.demand,m.seq,0,'reviewed'
      FROM ${scoped?'company_records':'workspace_records'} f
      JOIN visible v ON v.id=json_extract(f.payload,'$.demandId') AND v.audience=''
      JOIN project_memory m ON m.company=? AND m.demand=v.id AND m.thread=json_extract(f.payload,'$.sourceMemory.id')
      WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback' AND json_extract(f.payload,'$.status') IN ('待跟进','跟进中')
        AND m.detached=0 AND m.private_to='' AND m.state IN ('resolved','supported','refuted')
        AND m.revision>json_extract(f.payload,'$.sourceMemory.version')
        AND julianday(m.at)>=julianday(json_extract(f.payload,'$.updatedAt')) AND ${current}`:'';
    const results=await query(`WITH visible AS (
      SELECT CAST(d.record_id AS INTEGER) id,d.record_version version,
        CASE WHEN a.is_private=1 THEN a.principal ELSE '' END audience,
        COALESCE(json_array_length(d.payload,'$.segmentHistory'),0)+1 stage ${guard}
        AND COALESCE(json_extract(d.payload,'$.archived'),0)=0
    ), candidates AS (
      SELECT m.demand,m.seq,m.actor=? mine,
        CASE WHEN m.kind IN ('progress','decision') AND json_extract(m.payload,'$.origin') IS NULL
          THEN 'status' ELSE m.kind END bucket
      FROM project_memory m JOIN visible v ON m.demand=v.id
      WHERE m.company=? AND m.detached=0 AND m.state='open' AND m.private_to=v.audience
        AND (m.kind IN ('blocker','action') OR m.actor=?) AND ${current}
        AND (m.kind IN ('blocker','hypothesis','action') OR json_extract(m.payload,'$.origin.kind')='document'
          OR (${memoryStatusClause()}))
      UNION ALL
      SELECT m.demand,m.seq,m.actor=?,'rollout'
      FROM project_memory m JOIN visible v ON m.demand=v.id
      WHERE m.company=? AND m.detached=0 AND m.state='open' AND m.private_to=v.audience
        AND m.kind='decision' AND instr(json_extract(m.payload,'$.text'),'放量')>0
        AND COALESCE(json_extract(m.payload,'$.segment'),v.stage)=v.stage AND ${current}
      ${reviews}
    ), ranked AS (
      SELECT *,row_number() OVER(PARTITION BY demand,bucket ORDER BY seq DESC) pos FROM candidates
    ) SELECT v.id,v.version,r.seq,r.mine,m.payload FROM visible v
      LEFT JOIN ranked r ON r.demand=v.id AND r.pos<=CASE WHEN r.bucket='status' THEN ? WHEN r.bucket='rollout' THEN ? ELSE 9 END
      LEFT JOIN project_memory m ON m.seq=r.seq`,[...args,principal,company,principal,...statusTerms,principal,company,
        ...(linked?[company,...(scoped?[company]:[])]:[]),statusLimit+1,globalThis.ProjectSense.rolloutLimit]);
    const groups=projectGroups(results);
    return reply({projects:[...groups.values()].map(({demand,version,notes})=>({demand,version,
      ...projectNotes(model.latest(notes),{linkedOnly:linked})}))});
  }
  if(signals){
    // One batched read per visible slice of the directory. No author IDs,
    // document bodies or experiment payloads are sent to the list.
    // Scope both counts and pointers to today's audience. A switch back
    // to shared must not expose a private blocker, even to the same author.
    const rows=await query(`WITH visible AS (SELECT CAST(d.record_id AS INTEGER) id,d.record_version version,
        CASE WHEN a.is_private=1 THEN a.principal ELSE '' END audience ${guard}),
      active AS (SELECT m.demand,m.kind,count(*) count,max(m.seq) head FROM project_memory m
        JOIN visible v ON m.demand=v.id WHERE m.company=? AND m.detached=0
        AND ${activity?'m.private_to=v.audience':"(m.private_to='' OR m.private_to=?)"}
        AND m.kind IN ('blocker','hypothesis') AND m.state='open' AND ${current}
        GROUP BY m.demand,m.kind)
      SELECT v.id demand,a.kind,a.count,CASE WHEN a.kind='blocker'
        THEN substr(json_extract(b.payload,'$.text'),1,100) END sample
        ${activity?",v.version,v.audience<>'' personal,p.payload":''}
        FROM visible v LEFT JOIN active a ON a.demand=v.id LEFT JOIN project_memory b ON b.seq=a.head
        ${activity?`LEFT JOIN project_memory p ON p.seq=(SELECT m.seq FROM project_memory m
          WHERE m.company=? AND m.demand=v.id AND m.detached=0 AND m.private_to=v.audience
          AND m.state<>'withdrawn' AND ${current} ORDER BY m.seq DESC LIMIT 1)`:''}`,
      [...args,company,activity?company:principal]);
    const items=[],links=new Map();
    for(const {demand,kind,count,sample,version,personal,payload} of rows){
      if(kind)items.push({demand,kind,count,sample});
      if(activity&&!links.has(demand))links.set(demand,{demand,version,personal:!!personal,
        note:payload?model.pointer(JSON.parse(payload)):null});
    }
    return reply({items,...(activity?{activity:[...links.values()]}:{})});
  }
  const [target]=await query(`SELECT d.record_version AS version,COALESCE(a.is_private,0) personal,
    COALESCE(json_extract(d.payload,'$.archived'),0) archived,
    ${memorySegmentSQL} segment
    ${post?",COALESCE(json_array_length(d.payload,'$.logs'),0) AS legacy":''}
    ${memoryWatchProjection(command,company)}
    ${command?.doc||extracts?",json_extract(d.payload,'$.projectDocs') AS docs":''}
    ${command?.reference?",json_extract(d.payload,'$.reportReferences') AS refs":''}${guard}`,args);
  if(!target)fail(404,'未找到可查看的项目');
  const scope=`m.company=? AND m.demand=? AND m.detached=0 AND ${overview||capture?'m.private_to=?':"(m.private_to='' OR m.private_to=?)"}
      AND EXISTS(SELECT 1 ${guard} AND d.record_version=?)`;
  const keys=[company,id,shared||(overview||capture)&&!target.personal?'':principal,...args,target.version];
  const fields='m.seq,m.payload,EXISTS(SELECT 1 FROM project_memory root WHERE root.company=m.company AND root.demand=m.demand AND root.thread=m.thread AND root.revision=1 AND root.actor=?) AS mine'+warning;
  const fieldArgs=[principal,...proofArgs];
  const decode=decodeNote;
  if(capture){
    // Require a current anchor in the same audience. A correction replaces an
    // excerpt. A withdrawal, detachment or new decision removes it from the set.
    const thread=qs.get('thread'),version=Number(qs.get('version'));
    const rows=await query(`SELECT ${fields} FROM project_memory m WHERE ${scope} AND m.state<>'withdrawn'
      AND json_extract(m.payload,'$.capture.id')=(
        SELECT json_extract(a.payload,'$.capture.id') FROM project_memory a
        WHERE a.company=? AND a.demand=? AND a.thread=? AND a.revision=? AND a.detached=0 AND a.private_to=?)
      AND ${current} ORDER BY json_extract(m.payload,'$.capture.part') LIMIT 6`,
      [...fieldArgs,...keys,company,id,thread,version,target.personal?principal:'']);
    const items=rows.map(decode);
    if(!items.some(n=>n.id===thread&&n.version===version))conflict();
    return reply({items,version:target.version,personal:!!target.personal});
  }
  if(extracts){
    const doc=JSON.parse(target.docs||'[]').find(d=>d.id===docId&&!d.archived);
    if(!doc)fail(404,'文档不存在或已归档。');
    const clips=globalThis.FlowExtract.items(doc);
    // The browser needs links for excerpts it can already see. Never send
    // old document lines, personal notes or a second copy of the document.
    const notes=await memoryAssociations(db,scope,keys,target.personal?principal:'',clips,docId);
    const items=globalThis.FlowExtract.summary(doc,notes);
    const find=globalThis.FlowMatches.index(notes,!!target.personal);
    return reply({items,version:target.version,docVersion:doc.version,
      ...globalThis.FlowMatches.documentLinks(clips,doc.basis?.segment,find,items)});
  }
  if(!post){
    const history=qs.get('history'),kind=qs.get('kind'),q=qs.get('q')?.trim(),before=qs.get('before');
    const limit=Number(qs.get('limit')||40);
    if(!Number.isSafeInteger(limit)||limit<1||limit>100||q?.length>100||
       kind&&!Object.hasOwn(model.kinds,kind)||history&&!model.validId(history)||
       before&&(!Number.isSafeInteger(Number(before))||Number(before)<1))invalid();
    const params=[...fieldArgs,...keys],conditions=[scope];
    if(span){
      // Keep the "latest edition" test global. A correction or withdrawal
      // after the date range must not resurrect the former edition.
      conditions.push('m.at>=? AND m.at<?');params.push(span.start,span.until);
    }
    if(revision!==null){
      // A citation pins one revision, even when the note has since been
      // corrected or withdrawn. Read the head in the same visibility snapshot.
      const rows=await query('SELECT '+fields+',m.revision,m.state FROM project_memory m WHERE '+scope+
        ' AND m.thread=? AND (m.revision=? OR '+current+') ORDER BY m.revision DESC LIMIT 2',
        [...params,history,Number(revision)]);
      const match=rows.find(r=>r.revision===Number(revision));
      return reply({items:match?[decode(match)]:[],heads:[],next:null,
        edition:{revision:Number(revision),latest:rows[0]?.revision??null,state:rows[0]?.state??null},
        version:target.version,personal:!!target.personal,archived:!!target.archived,segment:target.segment});
    }
    if(history){conditions.push('m.thread=?');params.push(history);}
    else{
      // Only the chronological projection includes the edition immediately
      // preceding each explicit change of decision. Corrections alone do not
      // create a historical decision. Withdrawal hides the entire thread.
      conditions.push(story?`(${current} OR (m.kind='decision' AND m.state='open'
        AND EXISTS(SELECT 1 FROM project_memory s WHERE s.company=m.company AND s.demand=m.demand AND s.thread=m.thread
          AND s.revision=m.revision+1 AND s.private_to=m.private_to AND s.detached=0 AND json_extract(s.payload,'$.op')='supersede')
        AND NOT EXISTS(SELECT 1 FROM project_memory w WHERE w.company=m.company AND w.demand=m.demand
          AND w.thread=m.thread AND w.revision>m.revision AND w.state='withdrawn')))`:current);
      if(state==='reviewed')conditions.push("m.state IN ('supported','refuted')");
      else if(state){conditions.push('m.state=?');params.push(state);}
      else conditions.push(qs.get('withdrawn')==='1'?"m.state='withdrawn'":"m.state<>'withdrawn'");
      if(kind){conditions.push('m.kind=?');params.push(kind);}
      // Same candidates as FlowStory.candidate. Apply to each visible
      // edition, never the thread's latest source or the original segment.
      if(topic)conditions.push(topic==='decision'?"m.kind='decision'":"m.kind<>'decision'");
      if(origin==='chat'){
        conditions.push("(json_extract(m.payload,'$.via')='chat' OR json_extract(m.payload,'$.verificationVia')='chat')");
      }else if(origin){
        const generated=origin==='agent'?" OR (json_extract(m.payload,'$.origin.kind')='document' AND length(json_extract(m.payload,'$.origin.via'))>0)":'';
        conditions.push("(json_extract(m.payload,'$.origin.kind')=? OR json_extract(m.payload,'$.verificationOrigin.kind')=?"+generated+")");
        params.push(origin,origin);
      }
      if(stage){
        const col="json_extract(m.payload,'$.segment')";
        if(stage==='none')conditions.push(col+' IS NULL');
        else if(stage.startsWith('around')){
          const number=Number(stage.slice(6));
          conditions.push(col+' IN (?,?)');params.push(number-1,number);
        }else{conditions.push(col+'=?');params.push(Number(stage));}
      }
      if(segment){
        conditions.push("COALESCE(json_extract(m.payload,'$.segment'),json_extract(m.payload,'$.verificationRef.segment'))=?");
        params.push(Number(segment));
      }
      if(q){
        conditions.push("instr(lower(json_extract(m.payload,'$.text') || char(10) || json_extract(m.payload,'$.result') || char(10) || COALESCE(json_extract(m.payload,'$.reason'),'')),lower(?))>0");
        params.push(q);
      }
    }
    if(before){conditions.push('m.seq<?');params.push(Number(before));}
    const extra=story?`,CASE WHEN ${current} THEN NULL ELSE m.revision+1 END AS replacedBy,
      (SELECT max(s.revision) FROM project_memory s WHERE s.company=m.company AND s.demand=m.demand
        AND s.thread=m.thread AND s.detached=0 AND s.private_to=m.private_to) AS latest`:'';
    // A recap merges saved project changes with notes by save time. A page
    // may consume just some of its notes, so resume after that exact count.
    // Sort ties by sequence and keep all other readers' cursors unchanged.
    const batch='SELECT '+fields+extra+(span?',m.at':'')+' FROM project_memory m WHERE '+conditions.join(' AND ')+
      (span?' ORDER BY m.at DESC,m.seq DESC LIMIT ? OFFSET ?':' ORDER BY m.seq DESC LIMIT ?');
    // Project notes have an independent, append-only revision history. A
    // demand version alone cannot detect an edit during a multi-page export.
    // Read the latest visible sequence and page in the same SQLite statement,
    // including when a withdrawal leaves the last page empty.
    const tracked=exporting||shared||overview;
    const result=tracked?await query('WITH batch AS ('+batch+') SELECT h.cutoff,b.* FROM '+
      '(SELECT COALESCE(max(m.seq),0) AS cutoff FROM project_memory m WHERE '+scope+') h '+
      'LEFT JOIN batch b ON 1 ORDER BY '+(span?'b.at DESC,':'')+'b.seq DESC',[...params,limit+1,...(span?[skip]:[]),...keys]):
      await query(batch,[...params,limit+1]);
    const rows=tracked?result.filter(r=>r.seq!=null):result;
    const items=rows.slice(0,limit).map(r=>r.replacedBy?{...decode(r),replacedBy:r.replacedBy,headVersion:r.latest}:decode(r));
    // Always include the latest open questions and decisions, even if older than the first page.
    const heads=span||exporting||story||history||before||q||kind||segment||qs.get('withdrawn')==='1'?[]:
      await query(`WITH heads AS (SELECT m.kind,max(m.seq) AS latest,count(*) AS count
        FROM project_memory m WHERE ${scope} AND ${current} AND m.state='open' GROUP BY m.kind)
        SELECT ${fields},h.count FROM heads h JOIN project_memory m ON h.latest=m.seq`,[...keys,...fieldArgs]);
    const firstPage=!span&&!exporting&&!story&&!history&&!before&&!q&&!segment&&qs.get('withdrawn')!=='1';
    const missing=kind==='decision'?!state||state==='open':!kind&&heads.some(h=>
      JSON.parse(h.payload).kind==='decision'&&h.count>items.filter(n=>n.kind==='decision'&&n.state==='open').length);
    let extraDecisions;
    if(firstPage&&rows.length>limit&&missing){
      // Only for a truncated first page. Scope the side lookup to the active
      // audience and segment. Never change a cursor or include this in exports.
      const recent=await query(`SELECT ${fields} FROM project_memory m WHERE ${scope}
        AND m.private_to=? AND m.kind='decision' AND m.state='open' AND ${current}
        AND json_extract(m.payload,'$.segment') IS ?
        AND instr(json_extract(m.payload,'$.text'),'放量')>0 ORDER BY m.seq DESC LIMIT ?`,
        [...fieldArgs,...keys,target.personal?principal:'',target.segment,globalThis.ProjectSense.rolloutLimit]);
      extraDecisions=globalThis.ProjectSense.supplement(recent.map(decode),target.segment,!!target.personal);
    }
    return reply({items,next:rows.length>limit?(span?skip+limit:items.at(-1).seq):null,heads:heads.map(r=>({...decode(r),count:r.count})),
      ...extraDecisions,
      ...(tracked?{cutoff:result[0].cutoff}:{}),...(span?{from:span.from,through:span.through,skip}:{}),
      version:target.version,personal:!!target.personal,archived:!!target.archived,segment:target.segment});
  }
  const hash=await agentDigest(command);
  async function replay(){
    const [saved]=await query(`SELECT ${fields},m.command_hash,m.actor FROM project_memory m WHERE ${scope} AND m.event_id=?`,
      [principal,...keys,command.eventId]);
    if(!saved)return null;
    if(saved.actor!==principal||saved.command_hash!==hash)conflict();
    return decode(saved);
  }
  async function captureReceipt(item,replayed){
    if(item?.capture?.id!==command.eventId)conflict();
    const rows=await query(`SELECT ${fields} FROM project_memory m WHERE ${scope} AND m.revision=1
      AND m.actor=? AND m.command_hash=? AND m.nonce=(SELECT nonce FROM project_memory
        WHERE company=? AND demand=? AND event_id=?) ORDER BY m.seq`,[principal,...keys,principal,hash,company,id,command.eventId]);
    if(rows.length!==command.parts.length)conflict();
    return reply({items:rows.map(decode),replayed});
  }
  const previous=await replay();
  if(previous)return command.op==='capture'?captureReceipt(previous,true):reply({item:previous,replayed:true});
  if(target.archived)fail(403,'项目已归档，只可查看记录');
  if(command.demandVersion!==target.version)conflict();
  if(command.op==='capture'){
    // One guarded INSERT ... SELECT, not a sequence of independent note saves.
    // Version/visibility changes or a replay affect the whole set. The shared
    // audit records only the count and segment, never the user's prose.
    const at=new Date().toISOString(),nonce=crypto.randomUUID();
    const receipt=command.analysisReceipt;
    if(receipt&&(!sources||receipt.startsWith('demo-')||target.personal||!target.segment))conflict();
    const requested=command.reviewPlan&&command.reviewPlan!=='note';
    const apps=(requested||receipt)&&sources?await sources():[];
    const app=requested&&reviewCheckFor(apps,id);
    if(requested&&(target.personal||!target.segment||app?.reviewCheck.binding!==command.reviewPlan))
      fail(409,'复核来源或定义已变化，请重新核对条件或仅保存原文。');
    const grantGuard=agentSourceGuard(company,app);
    const link=receipt?analysisCaptureGuard(apps,company,id,target.segment,receipt):null;
    const items=model.capture(command,{at,author,...memoryWatch(target),segment:target.segment,personal:!!target.personal},()=>crypto.randomUUID());
    const insert=db.prepare(`INSERT INTO project_memory
      (company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce)
      SELECT ?,?,json_extract(j.value,'$.id'),1,json_extract(j.value,'$.id'),?,?,
        json_extract(j.value,'$.kind'),'open',?,j.value,?,? FROM json_each(?) j
      WHERE EXISTS(SELECT 1 ${guard} AND d.record_version=? AND COALESCE(a.is_private,0)=?
        AND NOT COALESCE(json_extract(d.payload,'$.archived'),0)${grantGuard.sql}${link?.sql||''})
      AND NOT EXISTS(SELECT 1 FROM project_memory WHERE company=? AND demand=? AND event_id=?)
      ORDER BY j.key`).bind(company,id,principal,target.personal?principal:'',at,hash,nonce,JSON.stringify(items),
        ...args,target.version,target.personal,...grantGuard.args,...(link?.args||[]),company,id,command.eventId);
    const detail={changes:[{field:'projectMemory',label:'项目记录',before:'',after:(link?'关联分析 · ':'分项记录 · ')+items.length+' 条'}],segment:target.segment};
    const audit=memoryAudit(db,{company,id,at,principal,author,actor,eventId:command.eventId,legacy:target.legacy,nonce,detail});
    const [written]=await db.batch([insert,audit]);
    const saved=await replay();
    if(!saved&&app)fail(409,'复核来源、项目版本或授权已变化，请重新核对后再记录。');
    if(!saved&&link)fail(409,'本题已有新结果，或来源、项目权限已变化。请重新核对分析后再记录。');
    return captureReceipt(saved,!written.meta.changes);
  }
  let prior;
  if(command.op!=='add'){
    const [row]=await query(`SELECT ${fields} FROM project_memory m WHERE ${scope} AND m.thread=? ORDER BY m.revision DESC LIMIT 1`,
      [principal,...keys,command.id]);
    if(!row)conflict();
    if(!row.mine)fail(403,'仅原记录人可以更新这条记录');
    prior=decode(row);
    delete prior.mine;delete prior.seq;
  }
  const at=new Date().toISOString(),nonce=crypto.randomUUID();
  const next=model.evolve(prior,command,{at,author,...memoryWatch(target),segment:target.segment,docs:JSON.parse(target.docs||'[]'),
    refs:JSON.parse(target.refs||'[]'),personal:!!target.personal});
  // Reordering a list or saving a new version with the same excerpt should
  // not create another task. Check the latest state in the insertion itself.
  const unique=command.extractLine?` AND NOT EXISTS(SELECT 1 FROM project_memory m ${memoryRoot}
    WHERE m.company=? AND m.demand=? AND m.detached=0 AND m.private_to=? AND ${current}
      AND m.state<>'withdrawn' AND json_extract(root.payload,'$.origin.docId')=?
      AND json_extract(root.payload,'$.origin.intent')=? AND json_extract(root.payload,'$.origin.quote')=?)`:'';
  // A typo fix carries the original receipt forward. It may race with a
  // correction. Only an explicit decision can settle or retire that evidence.
  const wording=command.op==='correct'&&next.kind==='decision'&&next.analysisReceipt;
  const checked=wording?` AND NOT EXISTS(SELECT 1 FROM project_memory m
    WHERE m.company=? AND m.demand=? AND m.thread=? AND m.revision=? AND ${lineageCorrection})`:'';
  const [written]=await db.batch(memoryStatements(db,{company,id,next,actor,principal,author,hash,nonce,eventId:command.eventId,
    legacy:target.legacy,condition:`SELECT 1 ${guard} AND d.record_version=? AND COALESCE(a.is_private,0)=?${checked}${unique}`,
    bindings:[...args,target.version,target.personal,...(wording?[company,id,command.id,command.baseVersion]:[]),...(command.extractLine?
      [company,id,target.personal?principal:'',next.origin.docId,next.origin.intent,next.origin.quote]:[])]}));
  const item=await replay();
  if(!item&&wording)fail(409,'决定、依据或权限已变化，请刷新并先核对待处理的订正。未覆盖原记录。');
  if(!item)conflict();
  return reply({item,replayed:!written.meta.changes});
}

// The caller supplies a trusted SQL predicate for its own authorization and
// version checks. No user or adapter value is interpolated into that SQL.
export function memoryStatements(db,{company,id,next,actor,principal,author,hash,nonce,eventId,legacy,condition,bindings}){
  const at=next.at;
  const insert=db.prepare(`INSERT INTO project_memory(company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(${condition})
    AND COALESCE((SELECT max(revision) FROM project_memory WHERE company=? AND demand=? AND thread=? AND detached=0),0)=?
    ON CONFLICT DO NOTHING`).bind(company,id,next.id,next.version,eventId,principal,next.personal?principal:'',
      next.kind,next.state,at,JSON.stringify(next),hash,nonce,...bindings,company,id,next.id,next.version-1);
  // The shared audit trail intentionally excludes prose, document IDs, and channel content.
  const detail={changes:[{field:'projectMemory',label:'项目记录',before:'',after:(next.origin&&next.op==='add'?'收录':globalThis.FlowMemory.operations[next.op])+' · v'+next.version}],segment:next.recordedSegment};
  const linkedDocs=[next.doc,next.verificationDoc].filter(Boolean).map(v=>[String(id),v.id,v.version]);
  const editions=linkedDocs.length&&!next.personal?referencedEditions(db,company,actor,linkedDocs,{
    guardSql:'SELECT 1 FROM project_memory WHERE company=? AND demand=? AND event_id=? AND nonce=?',
    guardArgs:[company,id,eventId,nonce]
  }):[];
  return [insert,memoryAudit(db,{company,id,at,principal,author,actor,eventId,legacy,nonce,detail}),...editions];
}
function memoryAudit(db,{company,id,at,principal,author,actor,eventId,legacy,nonce,detail}){
  return db.prepare(`INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,delegated_by,request_id,legacy_count,detail)
    SELECT ?,?,'project.memory',?,'user',?,?,?,?,?,? WHERE EXISTS(
      SELECT 1 FROM project_memory WHERE company=? AND demand=? AND event_id=? AND nonce=?)`)
    .bind(company,id,at,principal,author,actor.delegatedBy||null,eventId,legacy,JSON.stringify(detail),company,id,eventId,nonce);
}
