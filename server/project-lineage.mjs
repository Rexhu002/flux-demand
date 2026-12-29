import {analysisGrants,analysisSourceSet} from './analysis-questions.mjs';
import {referencedEditions} from './project-editions.mjs';

// Every hop is resolved against the current audience. Never infer a relation
// from a title, a shared placement or a Markdown link pasted by a user.
const latestSharedMemory=alias=>`${alias}.private_to='' AND ${alias}.detached=0 AND NOT EXISTS(SELECT 1 FROM project_memory newer
  WHERE newer.company=${alias}.company AND newer.demand=${alias}.demand AND newer.thread=${alias}.thread AND newer.revision>${alias}.revision)`;
export const lineageCurrent=latestSharedMemory('m');
const lineageShareable=`((m.kind='decision' AND m.state='open' AND coalesce(m.payload->>'$.origin.kind','')<>'agent')
    OR (m.kind='hypothesis' AND m.state IN ('refuted','supported'))
    OR (m.kind='blocker' AND m.state='resolved'))`;
// An author's typo fix is a new wording, not a fresh copy of the source
// figures. Use the nearest maintained edition of this decision, bounded by
// the cited version. A new correction always belongs to the actual edition.
// Superseding a decision or changing kind drops the receipt in FlowMemory.
export const correctionEdition=`CASE WHEN m.revision=1 OR m.payload->>'$.op'<>'correct'
  OR EXISTS(SELECT 1 FROM project_corrections own WHERE own.company=m.company AND own.memory_seq=m.seq)
  THEN m.seq ELSE (SELECT prior.seq FROM project_memory prior
    WHERE prior.company=m.company AND prior.demand=m.demand AND prior.thread=m.thread AND prior.revision<m.revision
      AND prior.kind='decision' AND prior.state='open' AND prior.detached=0 AND prior.private_to=''
      AND prior.payload->>'$.segment'=m.payload->>'$.segment'
      AND prior.payload->>'$.analysisReceipt'=m.payload->>'$.analysisReceipt'
      AND (SELECT ack.outcome FROM project_corrections x
        LEFT JOIN correction_decisions ack ON ack.company=x.company AND ack.memory_seq=x.memory_seq AND ack.revision=x.revision
        WHERE x.company=prior.company AND x.memory_seq=prior.seq ORDER BY x.revision DESC LIMIT 1)='maintain'
    ORDER BY prior.revision DESC LIMIT 1) END`;
export const lineageCorrection=`EXISTS(SELECT 1 FROM project_corrections r WHERE r.company=m.company AND r.memory_seq=m.seq
  AND NOT EXISTS(SELECT 1 FROM correction_decisions approved WHERE approved.company=r.company
    AND approved.memory_seq=r.memory_seq AND approved.revision=r.revision)
  AND r.revision=(SELECT max(revision) FROM project_corrections WHERE company=m.company AND memory_seq=m.seq))`;
// 0 clear, 1 waiting for the author, 2 cannot verify the original source.
// Do not require superseded=0 here. Closing a project retires its *live*
// data stream, while a cited historical receipt can remain authorized.
export function decisionEvidenceState(registered=false,includeActions=false){
  const kinds=includeActions?"m.kind IN ('decision','action')":"m.kind='decision'";
  return `CASE WHEN ${kinds} AND m.payload->>'$.analysisReceipt' IS NOT NULL THEN
    CASE WHEN NOT EXISTS(SELECT 1 FROM project_analysis p
      WHERE p.company=m.company AND p.demand=CAST(m.demand AS TEXT)
        AND p.receipt=m.payload->>'$.analysisReceipt' AND p.payload IS NOT NULL AND
        ${registered?analysisSourceSet:`EXISTS(SELECT 1 FROM agent_connectors app
          WHERE app.company=p.company AND app.connector=p.connector AND app.enabled=1
            AND app.generation=p.generation AND app.fingerprint=p.fingerprint)`})
      THEN 2 WHEN ${lineageCorrection} THEN 1 ELSE 0 END ELSE 0 END`;
}

export async function decisionProofArgs(company,sources,ids){
  // Invalid or absent provider settings must not expose an old result.
  // Reading unrelated human decisions and documents should still work.
  try{return [JSON.stringify(analysisGrants(await sources(),ids)),company];}catch{return ['[]',company];}
}
const lineageKey=v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v);
const lineageVersion=v=>typeof v==='string'&&v.length&&v.length<=80;
const lineageLimit=16;

export function lineageReach(upward,includeOrigin=false){
  const from=upward?'child':'parent',to=upward?'parent':'child';
  const edgeIndex=upward?'linked_project_parents':'linked_project_children';
  // Keep the current frontier first and probe just its open edges. Without
  // this order SQLite can walk every company edge at each recursive step.
  // DISTINCT(project, depth) keeps diamonds bounded. A project is shown
  // once, with the shortest distance. Expose a boundary when depth is capped.
  return `reach(project,depth) AS (
    SELECT project,0 FROM focus
    UNION SELECT p.project,r.depth+1 FROM reach r
      CROSS JOIN project_links e INDEXED BY ${edgeIndex}
        ON e.company=? AND e.${from}=r.project AND e.closed_at IS NULL
      CROSS JOIN visible p ON p.project=e.${to} WHERE r.depth<33
  ), closest AS (
    SELECT project,min(depth) depth FROM reach ${includeOrigin?'':'WHERE depth>0'} GROUP BY project
  )`;
}

export async function lineageView(ctx){
  const {company,id,principal,policy,qs,input,only,positive,invalid,fail,conflict,at,nonce,sql,all,change}=ctx;
  if(!policy.links){
    if(input)fail(403,'当前空间未启用项目承接。');
    return {enabled:false,items:[]};
  }
  if(input){
    if(input.op==='link'){
      only([],['op','parent','parentVersion']);
      const {parent,parentVersion}=input;
      if(!positive(parent)||!lineageVersion(parentVersion))invalid();
      if(parent===id)fail(409,'项目不能承接自身。');
      // The write transaction checks the entire path. The display page
      // budget and presentation depth never limit cycle detection.
      const statement=sql(`, predecessors(project) AS (
        SELECT project FROM visible WHERE project=? AND version=?
        UNION SELECT l.parent FROM predecessors r
          CROSS JOIN project_links l INDEXED BY linked_project_parents
            ON l.company=? AND l.child=r.project AND l.closed_at IS NULL
      ) INSERT INTO project_links(company,child,parent,edge,actor,at,nonce)
        SELECT ?,f.project,p.project,?,?,?,? FROM focus f JOIN visible p ON p.project=? AND p.version=?
        WHERE NOT EXISTS(SELECT 1 FROM predecessors WHERE project=f.project)
        ON CONFLICT DO NOTHING`,[parent,parentVersion,company,company,nonce,principal,at,nonce,parent,parentVersion]);
      const saved=await change(statement,'关联上期','SELECT 1 FROM project_links WHERE company=? AND edge=?',[company,nonce]);
      if(saved)return {edge:nonce,replayed:false};
      const [prior]=await all(`SELECT l.edge FROM focus f JOIN project_links l ON l.child=f.project AND l.company=?
        JOIN visible p ON p.project=l.parent WHERE p.project=? AND p.version=? AND l.closed_at IS NULL`,
        [company,parent,parentVersion]);
      if(!prior)fail(409,'无法关联。请确认项目版本和权限，且上下期不会形成循环。');
      return {edge:prior.edge,replayed:true};
    }
    if(input.op!=='unlink'||!lineageKey(input.edge))invalid();
    only([],['op','edge']);
    const saved=await change(sql(`UPDATE project_links SET closed_at=?,nonce=? WHERE company=? AND edge=? AND closed_at IS NULL
      AND child IN (SELECT project FROM focus) AND parent IN (SELECT project FROM visible)`,[at,nonce,company,input.edge]),
      '解除上期关联','SELECT 1 FROM project_links WHERE company=? AND edge=? AND nonce=?',[company,input.edge,nonce]);
    if(!saved)conflict();
    return {removed:true};
  }
  only(['direction','page']);
  const direction=qs.get('direction')??'parents',page=qs.get('page')??'1';
  const origin=direction==='origin';
  if(!['parents','children','origin'].includes(direction)||!positive(page)||Number(page)>100000||origin&&page!=='1')invalid();
  const upward=direction==='parents',from=upward?'child':'parent',to=upward?'parent':'child';
  const proof=await decisionProofArgs(company,ctx.sources,origin?[id]:undefined);
  // Creating a next phase previews the originating project's own records.
  // Apply the same per-kind limits, status and visibility as a later visit.
  const path=origin?'closest AS (SELECT project,0 depth FROM focus)':lineageReach(upward);
  const result=await all(`,${path}, page AS (
    SELECT project,depth FROM closest WHERE depth<=32 ORDER BY depth,CAST(project AS INTEGER) LIMIT ? OFFSET ?
  ), notes AS (
    SELECT m.demand,m.seq,m.kind,m.state,row_number() OVER(PARTITION BY m.demand,m.kind,m.state ORDER BY m.seq DESC) rank
    FROM page x CROSS JOIN project_memory m ON m.demand=CAST(x.project AS INTEGER)
    WHERE m.company=? AND ${lineageCurrent} AND (${lineageShareable} OR m.kind IN ('action','blocker') AND m.state='open')
  )
  SELECT f.version currentVersion,x.project,x.depth,p.version,p.data->>'$.title' title,p.data->>'$.state' state,
    p.data->>'$.archived' archived,l.edge,l.at,(SELECT count(*) FROM closest WHERE depth<=32) total,
    EXISTS(SELECT 1 FROM closest WHERE depth>32) truncated,
    (SELECT count(*) FROM notes n WHERE n.demand=CAST(x.project AS INTEGER)) noteCount,
    (SELECT json_group_array(json_object('id',m.thread,'version',m.revision,'kind',m.kind,'state',m.state,
      'text',substr(m.payload->>'$.text',1,180),'result',substr(m.payload->>'$.result',1,180),'pending',${decisionEvidenceState(true)},
      'at',m.at,'eligible',${lineageShareable}))
      FROM notes n JOIN project_memory m ON m.seq=n.seq
      WHERE n.demand=CAST(x.project AS INTEGER) AND n.rank<=2) notes
    FROM focus f LEFT JOIN page x LEFT JOIN visible p ON p.project=x.project
      LEFT JOIN project_links l ON l.company=? AND l.${from}=f.project AND l.${to}=x.project AND l.closed_at IS NULL
    ORDER BY x.depth,CAST(x.project AS INTEGER)`,
    [...(origin?[]:[company]),lineageLimit,(Number(page)-1)*lineageLimit,company,...proof,company]);
  if(!result.length||result[0].currentVersion!==ctx.target.version)conflict();
  const {total,truncated}=result[0];
  const items=result.filter(n=>n.project).map(({project,depth,version,title,state,archived,edge,at,noteCount,notes})=>({
    id:project,depth,version,title,state,archived:!!archived,edge,at,noteCount,notes:JSON.parse(notes).map(n=>({...n,
      pending:!!n.pending,eligible:!!n.eligible&&!n.pending})).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))
  }));
  return {enabled:true,documents:policy.documents,items,total,truncated:!!truncated,page:Number(page),
    next:total>Number(page)*lineageLimit?Number(page)+1:null};
}


// Status of the version that was cited. Never substitute the newest text.
export function citationStatus(currentState,version,currentVersion,pending,revised){
  return currentState==='withdrawn'?'withdrawn':version!==currentVersion?'changed':
    pending===2?'unavailable':pending?'pending':revised?'reviewed':'current';
}

// The same two exact pointers define the forward and reverse trace.
// Bind the recursive query only to records on this page, in the same SQL
// snapshot. A warning is contextual, never a new state for a later decision.
export const pointsAtEdition=(m,d)=>`((${m}.payload->>'$.doc.id'=${d}.document AND ${m}.payload->>'$.doc.version'=${d}.edition)
  OR (${m}.payload->>'$.verificationDoc.id'=${d}.document AND ${m}.payload->>'$.verificationDoc.version'=${d}.edition))`;
export function priorEvidencePaths(page,start=0){
  return `prior_refs(origin,seq,depth) AS (
    SELECT DISTINCT seq,seq,${start} FROM ${page}
    UNION SELECT q.origin,m.seq,q.depth+1
      FROM prior_refs q CROSS JOIN project_memory d ON d.seq=q.seq
      CROSS JOIN project_links l INDEXED BY linked_project_parents
        ON l.company=d.company AND l.child=CAST(d.demand AS TEXT) AND l.closed_at IS NULL
      CROSS JOIN project_citations c ON c.company=l.company AND c.edge=l.edge AND c.closed_at IS NULL AND ${pointsAtEdition('d','c')}
      CROSS JOIN project_editions e ON e.company=l.company AND e.demand=l.child AND e.document=c.document AND e.revision=c.edition
      CROSS JOIN visible p ON p.project=l.parent
      CROSS JOIN project_memory m ON m.seq=c.source_seq AND m.company=l.company AND m.demand=CAST(l.parent AS INTEGER)
        AND m.detached=0 AND m.private_to=''
      WHERE q.depth<33
    )`;
}
export function earlierEvidence(page,enabled=true){
  if(!enabled)return 'warnings AS (SELECT NULL origin,NULL payload,0 partial WHERE 0)';
  return `${priorEvidencePaths(page)}, prior_heads AS MATERIALIZED (
      SELECT q.origin,q.depth,p.project,p.version,p.data->>'$.title' title,m.thread,m.revision,h.state,h.revision head,
        ${decisionEvidenceState(true)} pending,EXISTS(SELECT 1 FROM project_corrections x
          WHERE x.company=m.company AND x.memory_seq=${correctionEdition}) revised
      FROM (SELECT origin,seq,min(depth) depth FROM prior_refs WHERE depth BETWEEN 1 AND 32 GROUP BY origin,seq) q
      JOIN project_memory m ON m.seq=q.seq JOIN visible p ON p.project=CAST(m.demand AS TEXT)
      JOIN project_memory h ON h.company=m.company AND h.demand=m.demand AND h.thread=m.thread AND ${latestSharedMemory('h')}
    ), priority AS (
      SELECT *,count(*) OVER (PARTITION BY origin) total,row_number() OVER (PARTITION BY origin ORDER BY
        CASE WHEN state='withdrawn' THEN 0 WHEN revision<>head THEN 1 WHEN pending THEN 2 ELSE 3 END,
        depth,project,thread,revision) choice
      FROM prior_heads WHERE state='withdrawn' OR revision<>head OR pending<>0 OR revised
    ), warnings AS (
      SELECT seen.origin,seen.partial,CASE WHEN choice=1 THEN json_object('id',project,'version',version,'title',title,
        'thread',thread,'revision',revision,'state',state,'head',head,'pending',pending,'revised',revised,'depth',depth,
        'total',total) END payload
      FROM (SELECT origin,max(depth)>32 partial FROM prior_refs GROUP BY origin) seen
        LEFT JOIN priority ON priority.origin=seen.origin AND choice=1
    )`;
}
export function upstreamWarning(value,partial){
  const scope=partial?{upstreamTruncated:true}:{};
  if(!value)return scope;
  const {head,pending,revised,state,...origin}=JSON.parse(value);
  return {...scope,upstream:{...origin,status:citationStatus(state,origin.revision,head,pending,revised)}};
}


export async function citationView(ctx){
  const {db,company,id,actor,principal,policy,qs,input,only,positive,invalid,fail,conflict,at,nonce,sql,all,change}=ctx;
  if(!policy.links||!policy.documents){
    if(input)fail(403,'请先由部署方允许项目承接和被引用版本留存。');
    return {enabled:false,items:[]};
  }
  if(input){
    if(input.op==='remove'){
      only([],['op','citation']);
      if(!lineageKey(input.citation))invalid();
      const saved=await change(sql(`UPDATE project_citations SET closed_at=?,nonce=? WHERE company=? AND citation=?
        AND closed_at IS NULL AND edge IN (SELECT l.edge FROM project_links l JOIN focus f ON f.project=l.child
          JOIN visible p ON p.project=l.parent WHERE l.company=? AND l.closed_at IS NULL)`,
        [at,nonce,company,input.citation,company]),
        '取消文档引用','SELECT 1 FROM project_citations WHERE company=? AND citation=? AND nonce=?',[company,input.citation,nonce]);
      if(!saved)conflict();
      return {removed:true};
    }
    only([],['op','edge','parentVersion','doc','edition','thread','version']);
    const {op,edge,parentVersion,doc,edition,thread,version}=input;
    if(op!=='cite'||!lineageKey(edge)||!lineageVersion(parentVersion)||!globalThis.FlowMemory.validId(thread)||
      !globalThis.FlowMemory.validId(doc)||doc.length>64||![edition,version].every(v=>Number.isSafeInteger(v)&&v>0))invalid();
    const source=`FROM focus f JOIN project_links l ON l.child=f.project AND l.company=? AND l.edge=? AND l.closed_at IS NULL
      JOIN visible p ON p.project=l.parent AND p.version=?
      JOIN project_memory m ON m.company=l.company AND m.demand=CAST(p.project AS INTEGER) AND m.thread=? AND m.revision=?
      JOIN json_each(f.data,'$.projectDocs') d ON d.value->>'$.id'=? AND d.value->>'$.version'=? AND coalesce(d.value->>'$.archived',0)=0
      WHERE ${lineageCurrent} AND ${lineageShareable} AND NOT (${decisionEvidenceState(true)})`;
    const keys=[company,edge,parentVersion,thread,version,doc,edition,...await decisionProofArgs(company,ctx.sources)];
    const stmt=sql(`INSERT INTO project_citations(company,edge,citation,source_seq,document,edition,actor,at,nonce)
      SELECT l.company,l.edge,?,m.seq,?,?,?,?,? ${source} ON CONFLICT DO NOTHING`,
      [nonce,doc,edition,principal,at,nonce,...keys]);
    const guardSql='SELECT 1 FROM project_citations WHERE company=? AND citation=? AND nonce=?',guardArgs=[company,nonce,nonce];
    const pins=referencedEditions(db,company,actor,[[id,doc,edition]],{guardSql,guardArgs});
    const saved=await change(stmt,'引用上期依据 · v'+edition,guardSql,guardArgs,pins);
    if(saved)return {citation:nonce,replayed:false};
    const [prior]=await all(`SELECT c.citation FROM (SELECT m.seq ${source}) current
      JOIN project_citations c ON c.source_seq=current.seq AND c.company=? AND c.edge=? AND c.document=? AND c.edition=? AND c.closed_at IS NULL`,
      [...keys,company,edge,doc,edition]);
    if(!prior)conflict();
    return {citation:prior.citation,replayed:true};
  }
  only(['doc','edition','direction','page','thread','version']);
  const doc=qs.get('doc'),edition=qs.get('edition'),direction=qs.get('direction')??'in',page=qs.get('page')??'1';
  const uses=direction==='out',thread=qs.get('thread'),version=qs.get('version');
  if((thread!==null||version!==null)&&(!uses||!globalThis.FlowMemory.validId(thread)||!positive(version)))invalid();
  if(!['in','out'].includes(direction)||!positive(page)||Number(page)>100000||
    doc!==null&&(uses||!globalThis.FlowMemory.validId(doc)||doc.length>64)||edition!==null&&(!doc||!positive(edition)))invalid();
  const proof=await decisionProofArgs(company,ctx.sources);
  const trace=ctx.trace!==false;
  const records=await all(`, cited AS MATERIALIZED (SELECT m.seq,c.citation,c.document,c.edition,c.at,e.payload->>'$.title' documentTitle,
    p.project parent,p.data->>'$.title' parentTitle,f.project child,f.data->>'$.title' childTitle,
    m.thread,m.revision version,h.revision currentVersion,h.state currentState,
    CASE WHEN h.state<>'withdrawn' THEN substr(m.payload->>'$.text',1,180) END original,
    ${decisionEvidenceState(true)} pending,EXISTS(SELECT 1 FROM project_corrections x WHERE x.company=c.company AND x.memory_seq=${correctionEdition}) revised,
    count(*) OVER() total
    FROM project_citations c JOIN project_links l ON l.company=c.company AND l.edge=c.edge AND l.closed_at IS NULL
    JOIN ${uses?'focus':'visible'} p ON p.project=l.parent JOIN ${uses?'visible':'focus'} f ON f.project=l.child
    JOIN project_editions e ON e.company=l.company AND e.demand=l.child AND e.document=c.document AND e.revision=c.edition
    JOIN project_memory m ON m.seq=c.source_seq AND m.company=l.company AND m.demand=CAST(l.parent AS INTEGER)
      AND m.detached=0 AND m.private_to=''
    JOIN project_memory h ON h.company=m.company AND h.demand=m.demand AND h.thread=m.thread AND h.detached=0 AND h.private_to=''
      AND h.revision=(SELECT max(revision) FROM project_memory head WHERE head.company=m.company AND head.demand=m.demand AND head.thread=m.thread)
    WHERE c.company=? AND c.closed_at IS NULL ${thread?'AND m.thread=? AND m.revision=?':''} ${doc?'AND c.document=?':''} ${edition?'AND c.edition=?':''}
    ORDER BY c.at DESC,c.citation LIMIT ? OFFSET ?),${earlierEvidence('cited',trace)}
    SELECT c.*,w.payload upstream,w.partial FROM cited c LEFT JOIN warnings w ON w.origin=c.seq ORDER BY c.at DESC,c.citation`,
    [...proof,company,...(thread?[thread,Number(version)]:[]),...(doc?[doc]:[]),...(edition?[Number(edition)]:[]),lineageLimit,(Number(page)-1)*lineageLimit,...(trace?proof:[])]);
  const total=records[0]?.total||0,items=records.map(({seq,total,currentState,pending,revised,upstream,partial,...n})=>({...n,...upstreamWarning(upstream,partial),
    state:citationStatus(currentState,n.version,n.currentVersion,pending,revised)}));
  return {enabled:true,items,total,page:Number(page),next:Number(page)*lineageLimit<total?Number(page)+1:null};
}
