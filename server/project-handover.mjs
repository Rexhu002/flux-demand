import {earlierEvidence,upstreamWarning,lineageReach,lineageCurrent,decisionEvidenceState,decisionProofArgs,correctionEdition} from './project-lineage.mjs';

// A live reading aid, never a copy of statements into a child. One row per
// current thread, one ancestry walk, one read fence. Interleave categories so
// even a high-volume recent phase cannot crowd out an earlier refutation.
const size=16;
export async function handoverView(ctx){
  const {company,policy,input,only,positive,invalid,fail,conflict,qs,all}=ctx;
  if(input)fail(405,'仅支持查看上期经验。');
  only(['origin','page']);
  const origin=qs.get('origin'),page=qs.get('page')??'1';
  if(origin!==null&&origin!=='1'||!positive(page)||Number(page)>100000)invalid();
  if(!policy.links)return {enabled:false,items:[],projects:0,total:0,page:Number(page),next:null};
  const scoped=company!=='default';
  const proof=await decisionProofArgs(company,ctx.sources),trace=policy.documents&&ctx.materials!==false;
  const rows=await all(`, ${lineageReach(true,origin==='1')},
    tasks AS MATERIALIZED (
      SELECT payload->>'$.demandId' demand,payload->>'$.sourceMemory.id' thread,
        max(CASE WHEN payload->>'$.status' IN ('待跟进','跟进中') THEN payload->>'$.sourceMemory.version' ELSE 0 END) active
      FROM ${scoped?'company_records':'workspace_records'} WHERE ${scoped?'company_id=? AND ':''}
        collection='feedback' AND payload->>'$.sourceMemory.id' IS NOT NULL GROUP BY 1,2
    ), heads AS MATERIALIZED (
      SELECT x.project,x.depth,m.seq,m.kind,m.state, m.payload->>'$.segment' segment,
        ${decisionEvidenceState(true)} pending,t.active
      FROM closest x CROSS JOIN project_memory m ON m.demand=CAST(x.project AS INTEGER)
        LEFT JOIN tasks t ON m.kind='action' AND t.demand=m.demand AND t.thread=m.thread
      WHERE x.depth<=32 AND m.company=? AND ${lineageCurrent} AND (
        (m.kind='decision' AND m.state='open' AND coalesce(m.payload->>'$.origin.kind','')<>'agent')
        OR (m.kind='hypothesis' AND m.state IN ('refuted','open','supported'))
        OR (m.kind='blocker' AND m.state IN ('open','resolved'))
        OR (m.kind='action' AND m.state='open' AND (t.active IS NULL OR t.active=m.revision)))
    ), classified AS (
      SELECT *,CASE WHEN pending>0 THEN 'review' WHEN state='refuted' THEN 'counterexample'
        WHEN state='open' AND kind='blocker' THEN 'blocker' WHEN kind='decision' THEN 'decision'
        WHEN state='open' AND kind='hypothesis' THEN 'question' WHEN active IS NOT NULL THEN 'followup'
        WHEN kind='action' THEN 'action' ELSE state END category FROM heads
    ), ranked AS (
      SELECT *,row_number() OVER (PARTITION BY category ORDER BY depth,seq DESC) choice,
        CASE category WHEN 'review' THEN 0 WHEN 'counterexample' THEN 1 WHEN 'blocker' THEN 2
          WHEN 'decision' THEN 3 WHEN 'question' THEN 4 WHEN 'followup' THEN 5 WHEN 'action' THEN 6 ELSE 7 END priority
      FROM classified
    ), selected AS (
      SELECT *,CASE WHEN segment>=1 THEN '$.segmentHistory['||(segment-1)||']' END oldPath
        FROM ranked ORDER BY choice,priority,depth,seq DESC LIMIT ? OFFSET ?
    ), ${earlierEvidence('selected',trace)}, located AS (
      SELECT r.*,p.version,p.data->>'$.title' title,
        CASE WHEN r.segment IS NULL OR r.segment=1+coalesce(json_array_length(p.data,'$.segmentHistory'),0) THEN '$'
          WHEN json_type(p.data,r.oldPath)='object' AND NOT coalesce(json_extract(p.data,r.oldPath||'.deleted'),0)
          THEN r.oldPath END path
        FROM selected r JOIN visible p ON p.project=r.project
    )
    SELECT f.version currentVersion,(SELECT count(*) FROM heads) total,
      (SELECT count(*) FROM closest WHERE depth<=32) projects,EXISTS(SELECT 1 FROM closest WHERE depth>32) truncated,
      w.payload upstream,w.partial,x.project id,x.depth,x.version,x.title,x.category,x.kind,x.state,x.pending,x.segment,x.path,
      m.thread,m.revision,m.at,m.payload->>'$.origin.kind' origin,
      CASE WHEN x.pending=0 THEN substr(m.payload->>'$.text',1,240) END text,
      CASE WHEN x.pending=0 THEN substr(m.payload->>'$.result',1,180) END result,
      CASE WHEN x.pending=0 THEN substr(m.payload->>'$.reason',1,180) END reason,
      CASE WHEN x.pending=0 THEN length(m.payload->>'$.text')>240 OR length(coalesce(m.payload->>'$.result',''))>180
        OR length(coalesce(m.payload->>'$.reason',''))>180 END clipped,
      CASE WHEN x.kind='decision' AND x.pending=0 THEN EXISTS(SELECT 1 FROM project_corrections k
        WHERE k.company=m.company AND k.memory_seq=${correctionEdition}) END reviewed,
      CASE WHEN x.pending=0 AND x.kind='decision' AND m.payload->>'$.analysisReceipt' IS NOT NULL THEN (
        SELECT json_object('from',a.payload->>'$.scope.startDate','through',a.payload->>'$.scope.endDate',
          'placements',a.payload->'$.scope.placements','excluded',json_array_length(a.payload,'$.scope.excludedDates'),
          'coverage',a.payload->>'$.provenance.coverage','method',CASE WHEN a.payload->'$.scope.did' IS NULL THEN 'ordinary' ELSE 'did' END)
        FROM project_analysis a WHERE a.company=m.company AND a.demand=x.project AND a.segment=x.segment
          AND a.receipt=m.payload->>'$.analysisReceipt' AND a.payload IS NOT NULL) END receipt,
      ${ctx.references!==false?"m.payload->'$.verificationRef'":"NULL"} proof,
      json_extract(p.data,x.path||'.analysisMetric') metric,
      coalesce(json_extract(p.data,x.path||'.trackingPlacements'),json_extract(p.data,x.path||'.placements')) places
    FROM focus f LEFT JOIN located x LEFT JOIN warnings w ON w.origin=x.seq LEFT JOIN project_memory m ON m.seq=x.seq
      LEFT JOIN visible p ON p.project=x.project
    ORDER BY x.choice,x.priority,x.depth,x.seq DESC`,
    [company,...(scoped?[company]:[]),...proof,company,size,(Number(page)-1)*size,...(trace?proof:[])]);
  if(!rows.length||rows[0].currentVersion!==ctx.target.version)conflict();
  const {total,projects,truncated}=rows[0];
  const items=rows.filter(r=>r.id).map(({currentVersion,total,projects,truncated,places,metric,path,pending,reviewed,receipt,proof,
    upstream,partial,text,result,reason,clipped,...item})=>{
    const placements=places?JSON.parse(places):[];
    // Prefer the actual cited scope. A current configuration is context,
    // never proof that the original experiment used the same settings.
    const scope=receipt?{...JSON.parse(receipt),basis:'receipt',analysisMetric:null}:
      {basis:!path?'unavailable':path!=='$'?'sealed':item.segment?'current':'project',
        placements:Array.isArray(placements)?placements:[],analysisMetric:metric||null};
    const ref=proof&&JSON.parse(proof);
    if(ref)scope.atVerification={method:ref.method,from:ref.from||ref.window?.start||null,
      through:ref.through||ref.window?.end||null,excluded:ref.excluded||0,exploratory:!!ref.exploratory};
    return {...item,...upstreamWarning(upstream,partial),scope,evidence:pending===2?'unavailable':pending?'pending':reviewed?'reviewed':'current',
      ...(!pending?{text,result:result||'',reason:reason||'',clipped:!!clipped}:{})};
  });
  return {enabled:true,items,total,projects,truncated:!!truncated,page:Number(page),next:total>Number(page)*size?Number(page)+1:null};
}
