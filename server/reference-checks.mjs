import {agentDigest,revisionAudience} from './project-revisions.mjs';
import {citationStatus,correctionEdition,decisionEvidenceState,decisionProofArgs,lineageCurrent,lineageReach,priorEvidencePaths} from './project-lineage.mjs';

// One row per destination edition and exact source. A prior refutation not
// used by any edition is context only, never a newly invented citation.
const size=16;
const actions={
  withdrawn:'stop_reuse',changed:'compare_versions',unavailable:'verify_access',
  pending:'await_author',reviewed:'read_correction',current:'check_fit'
};

export async function referenceChecks(ctx){
  const {company,id,policy,qs,all,invalid,conflict}=ctx;
  if(ctx.input)ctx.fail(405,'仅支持查看引用核对清单。');
  ctx.only(['page','revision']);
  const page=Number(qs.get('page')??'1'),revision=qs.get('revision');
  if(!Number.isSafeInteger(page)||page<1||page>100000||qs.has('page')&&qs.get('page')!==String(page)||
    (page>1||revision!==null)&&!/^[a-f0-9]{64}$/.test(revision||''))invalid();
  const base={scope:'visible_explicit',page};
  if(!policy.links||!policy.documents){
    if(revision)conflict();
    return {...base,enabled:false,reason:'disabled',items:[],total:0,next:null};
  }
  const proof=await decisionProofArgs(company,ctx.sources);
  const from=(page-1)*size+1,to=page*size;
  // Only traverse retained editions and visible projects. Reuse the exact
  // ancestry walk used by the single upstream warning in citations/handover.
  const rows=await all(`, ${lineageReach(true)},
    roots AS MATERIALIZED (
      SELECT m.seq,c.citation,c.document,c.edition
      FROM focus f CROSS JOIN project_links l INDEXED BY linked_project_parents
        ON l.company=? AND l.child=f.project AND l.closed_at IS NULL
      CROSS JOIN visible p ON p.project=l.parent
      CROSS JOIN project_citations c ON c.company=l.company AND c.edge=l.edge AND c.closed_at IS NULL
      CROSS JOIN project_editions e ON e.company=c.company AND e.demand=f.project AND e.document=c.document AND e.revision=c.edition
      CROSS JOIN project_memory m ON m.seq=c.source_seq AND m.company=l.company AND m.demand=CAST(p.project AS INTEGER)
        AND m.detached=0 AND m.private_to=''
    ), ${priorEvidencePaths('roots',1)}, routes AS (
      SELECT r.document,r.edition,r.citation,q.seq,q.depth,
        row_number() OVER (PARTITION BY r.document,r.edition,q.seq ORDER BY q.depth,r.citation) choice
      FROM prior_refs q JOIN roots r ON r.seq=q.origin WHERE q.depth<=32
    ), references_only AS MATERIALIZED (
      SELECT document,edition,citation,seq,depth FROM routes WHERE choice=1
    ), choices AS (
      SELECT * FROM references_only
      UNION ALL SELECT NULL,NULL,NULL,m.seq,x.depth FROM closest x
        CROSS JOIN project_memory m ON m.company=? AND m.demand=CAST(x.project AS INTEGER)
        WHERE x.depth<=32 AND m.kind='hypothesis' AND m.state='refuted' AND ${lineageCurrent}
          AND NOT EXISTS(SELECT 1 FROM references_only c WHERE c.seq=m.seq)
    ), facts AS MATERIALIZED (
      SELECT c.*,p.project,p.version,m.thread,m.revision,m.kind,m.payload->>'$.segment' segment,
        h.seq headSeq,h.revision head,h.state,h.state='refuted' AND h.revision=m.revision counterexample,
        ${decisionEvidenceState(true)} pending,
        CASE WHEN m.kind='decision' THEN (SELECT max(k.revision) FROM project_corrections k
          WHERE k.company=m.company AND k.memory_seq=${correctionEdition}) END corrected
      FROM choices c JOIN project_memory m ON m.seq=c.seq
      JOIN visible p ON p.project=CAST(m.demand AS TEXT)
      JOIN project_memory h ON h.company=m.company AND h.demand=m.demand AND h.thread=m.thread
        AND h.detached=0 AND h.private_to='' AND h.revision=(
          SELECT max(n.revision) FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand AND n.thread=m.thread)
    ), ranked AS MATERIALIZED (
      SELECT *,row_number() OVER (ORDER BY CASE WHEN state='withdrawn' THEN 0 WHEN pending THEN 1
          WHEN revision<>head THEN 2 WHEN corrected IS NOT NULL THEN 3 WHEN counterexample THEN 4 ELSE 5 END,
          depth,project,thread,revision,document,edition) ordinal
      FROM facts
    ), packed AS (
      -- Bound each signature row on D1. Only this page needs presentation
      -- fields. Never transfer note text, document bodies or user identity.
      SELECT (ordinal-1)/128 chunk,count(*) n,
        sum(CASE WHEN state='withdrawn' OR pending OR revision<>head OR corrected IS NOT NULL THEN 1 ELSE 0 END) changes,
        sum(counterexample) examples,sum(document IS NOT NULL) cited,
        json_group_array(json_array(seq,headSeq,version,citation,depth,pending,
          CASE WHEN pending<>2 THEN corrected END)) stamp,
        json_group_array(json_object('project',project,'version',version,'thread',thread,'kind',kind,
          'revision',revision,'head',head,'segment',segment,'document',document,'edition',edition,
          'state',state,'citation',citation,'counterexample',counterexample,'pending',pending,
          'corrected',corrected IS NOT NULL,'depth',depth,
          'title',(SELECT data->>'$.title' FROM visible p WHERE p.project=r.project),
          -- SQLite 3.54 no longer preserves JSON subtypes through scalar
          -- subqueries. Reassert the type so [version, archived] stays an array.
          'live',json((SELECT json_array(d.value->>'$.version',coalesce(d.value->>'$.archived',0))
            FROM focus f,json_each(f.data,'$.projectDocs') d WHERE d.value->>'$.id'=r.document LIMIT 1))
        )) FILTER (WHERE ordinal BETWEEN ? AND ?) members
      FROM (SELECT * FROM ranked ORDER BY ordinal) r GROUP BY 1
    ) SELECT f.version currentVersion,EXISTS(SELECT 1 FROM closest WHERE depth>32)
          OR EXISTS(SELECT 1 FROM prior_refs WHERE depth>32) truncated,s.*
      FROM focus f LEFT JOIN packed s ORDER BY s.chunk`,[company,company,company,...proof,from,to]);
  if(!rows.length||rows[0].currentVersion!==ctx.target.version)conflict();
  const marks=rows.filter(r=>r.chunk!=null),truncated=!!rows[0].truncated;
  const version=await agentDigest(['reference-checks-v1',company,id,ctx.target.version,ctx.audience||revisionAudience(ctx),truncated,marks.map(r=>r.stamp)]);
  if(revision&&revision!==version)conflict();
  const sum=field=>marks.reduce((n,r)=>n+r[field],0);
  const total=sum('n'),citations=sum('cited');
  const items=marks.flatMap(r=>JSON.parse(r.members)).map(r=>{
    const status=citationStatus(r.state,r.revision,r.head,r.pending,!!r.corrected);
    const [current,archived]=r.live||[null,false];
    return {
      relation:!r.document?'context':r.depth===1?'direct':'upstream',depth:r.depth,status,
      source:{demandId:r.project,title:r.title,demandVersion:r.version,thread:r.thread,kind:r.kind,
        version:r.revision,currentVersion:r.head,segment:r.segment},
      ...(r.document?{document:{id:r.document,edition:r.edition,currentVersion:current,citation:r.citation,
        state:!current?'removed':archived?'archived':current===r.edition?'current':'changed'}}:{}),
      counterexample:!!r.counterexample,
      action:r.counterexample?'review_counterexample':actions[status]
    };
  });
  return {...base,enabled:true,revision:version,total,citations,changes:sum('changes'),counterexamples:sum('examples'),
    truncated,items,next:total>to?page+1:null,...(!citations?{reason:'no_visible_citations'}:{})};
}
