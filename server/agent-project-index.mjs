import {memorySegmentSQL} from './project-memory.mjs';
import {lineageCurrent,decisionEvidenceState,decisionProofArgs} from './project-lineage.mjs';
import {analysisTopic,analysisIsLatest,questionIdentity} from './analysis-questions.mjs';
import {agentDigest,revisionAudience} from './project-revisions.mjs';
import {projectHistoryPolicy} from './project-history.mjs';

const size=16;
const categories=['blocker','decision','action','followup','hypothesis','refuted','supported','progress'];
const applicable=`${lineageCurrent} AND (m.payload->>'$.segment' IS NULL OR m.payload->>'$.segment'=t.segment)`;
const humanDecision=`m.kind='decision' AND m.state='open' AND coalesce(m.payload->>'$.origin.kind','')<>'agent'`;

// A hand-written action is a lead until promoted. Only disclose the lifecycle
// of an explicit link, never a feedback body, assignee or unlinked record.
function resumeInputs(company,id){
  const scoped=company!=='default';
  return {sql:`tasks AS MATERIALIZED (
      SELECT f.payload->>'$.sourceMemory.id' thread,
        max(CASE WHEN f.payload->>'$.status' IN ('待跟进','跟进中') THEN f.payload->>'$.sourceMemory.version' END) active,
        max(CASE WHEN f.payload->>'$.status'='跟进中' THEN 1 ELSE 0 END) working
      FROM ${scoped?'company_records':'workspace_records'} f
      WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback' AND f.payload->>'$.demandId'=?
        AND f.payload->>'$.sourceMemory.id' IS NOT NULL GROUP BY 1
    ), progress AS (
      SELECT m.seq FROM target t CROSS JOIN project_memory m
      WHERE m.company=? AND m.demand=? AND m.kind='progress' AND m.state='open' AND ${applicable}
      ORDER BY m.seq DESC LIMIT 1
    ),`,args:[...(scoped?[company]:[]),Number(id),company,Number(id)]};
}
const resumeFields=`CASE WHEN m.kind='action' AND f.active IS NOT NULL THEN 'followup'
      WHEN m.kind='hypothesis' AND m.state<>'open' THEN m.state ELSE m.kind END category,
    CASE WHEN f.active IS NOT NULL THEN CASE WHEN f.working=1 THEN '跟进中' ELSE '待跟进' END END followup,
    coalesce(f.active<>m.revision,0) changed`;
const resumeKinds=`((${humanDecision}) OR
    (m.kind='action' AND m.state='open' AND (f.thread IS NULL OR f.active IS NOT NULL)) OR
    (m.kind='blocker' AND m.state='open') OR
    (m.kind='hypothesis' AND m.state IN ('open','supported','refuted')) OR
    (m.kind='progress' AND m.seq=(SELECT seq FROM progress)))`;

// Balance categories before recency so a long list of tasks cannot bury
// the only blocker or counterexample. Use the same order on every page.
const ranking=`row_number() OVER (PARTITION BY category ORDER BY (pending>0 OR coalesce(newer,0) OR changed) DESC,seq DESC) choice,
  CASE category ${categories.map((name,i)=>"WHEN '"+name+"' THEN "+i).join(' ')} END priority`;
const ordering='choice,priority,seq DESC';

export async function readProjectIndex(ctx,id,{base,view,page,exchange=false,expected,query,agentMissing,agentConflict}){
  const {company,service}=ctx,resume=view==='resume';
  const proof=await decisionProofArgs(company,()=>service.actions.includes('project.analysis.read')?ctx.apps:[],[id]);
  const inputs=resume?resumeInputs(company,id):{sql:'',args:[]};
  // Recheck scope, reader and producer in the same statement. Keep the
  // decision-only revision and projection unchanged for existing clients.
  // An open correction also holds back actions citing the exact same
  // receipt. Other questions in the same project stay independently usable.
  const directory=`WITH target AS MATERIALIZED (
      SELECT d.record_version demandVersion,${memorySegmentSQL} segment,
        d.payload->>'$.title' title,d.payload->>'$.state' projectState ${base.sql}
    ), ${inputs.sql} candidates AS MATERIALIZED (
      SELECT m.seq,${exchange?'m.thread,m.revision,':''}m.payload->>'$.analysisReceipt' receipt,${decisionEvidenceState(true,resume)} pending,
        ${resume?resumeFields:"'decision' category,NULL followup,0 changed"}
      FROM target t CROSS JOIN project_memory m
      ${resume?"LEFT JOIN tasks f ON m.kind='action' AND f.thread=m.thread":''}
      WHERE m.company=? AND m.demand=? AND ${applicable} AND ${resume?resumeKinds:humanDecision}
    ), heads AS MATERIALIZED (
      SELECT c.seq,${exchange?'c.thread,c.revision,':''}c.category,c.followup,c.changed,
        CASE WHEN c.category IN ('action','followup') AND c.pending=0 AND
          c.receipt IN (SELECT receipt FROM candidates WHERE pending=1)
          THEN 1 ELSE c.pending END pending,
        p.seq proofSeq,CASE WHEN p.seq IS NOT NULL THEN NOT (${analysisIsLatest}) END newer
      FROM candidates c LEFT JOIN project_analysis p ON c.pending=0 AND p.company=? AND p.demand=?
        AND p.receipt=c.receipt AND p.payload IS NOT NULL
    ), summary AS (
      SELECT count(*) total,json_group_array(json_array(seq,pending,proofSeq,newer${resume?',category,followup,changed':''})) stamp
        ${exchange?',json_group_array(json_array(thread,revision)) versions':''}
      FROM (SELECT * FROM heads ORDER BY seq DESC)
    )`;
  const args=[...base.args,...inputs.args,...proof,company,Number(id),company,id];
  // The optional comparison only needs the authorized index. Never load
  // a page of note bodies, source details or receipt labels for this route.
  const rows=exchange?await query(ctx,directory+
    ' SELECT t.demandVersion,t.segment,s.* FROM target t CROSS JOIN summary s',args):
    await query(ctx,directory+`, selected AS (
      SELECT *,${resume?ranking:'0 choice,0 priority'} FROM heads ORDER BY ${ordering} LIMIT ? OFFSET ?
    )
    SELECT t.*,s.total,
      CASE WHEN h.seq IS NULL OR h.seq=(SELECT max(seq) FROM selected) THEN s.stamp END stamp,
      m.thread id,m.revision version,m.at,m.payload->>'$.segment' noteSegment,
      m.payload->>'$.origin.kind' origin,m.payload->>'$.origin.via' generatedVia,
      m.payload->'$.origin.capture' capture,m.payload->>'$.origin.at' sourceTime,m.payload->>'$.origin.edited' edited,
      h.pending,h.newer,h.category,h.followup,h.changed,
      CASE WHEN h.pending=0 AND NOT coalesce(h.newer,0) AND NOT h.changed THEN m.payload->>'$.text' END body,
      CASE WHEN h.category IN ('supported','refuted') THEN m.payload->>'$.result' END result,
      p.receipt,${analysisTopic('p')} topic,p.payload->>'$.skill.id' skill,p.payload->'$.question' question
    FROM target t CROSS JOIN summary s LEFT JOIN selected h ON 1
      LEFT JOIN project_memory m ON m.seq=h.seq
      LEFT JOIN project_analysis p ON p.seq=h.proofSeq AND h.pending=0 AND p.superseded=0
    ORDER BY h.choice,h.priority,h.seq DESC`,
    [...args,size,(page-1)*size]);
  if(!rows.length)agentMissing();
  const {demandVersion,segment,total,title,projectState}=rows[0];
  // Do not transfer the complete index stamp once per item.
  const {stamp,versions}=rows.find(row=>row.stamp!=null);
  const history=resume&&['project.lineage.read','project.handover.read'].every(k=>service.actions.includes(k));
  const previous=!history?'missing_grant':projectHistoryPolicy(ctx.env,company).links?'available':'disabled';
  const revision=await agentDigest([view+'-v1',company,revisionAudience(ctx),id,demandVersion,segment,stamp,
    ...(resume?[previous]:[])]);
  if(expected&&expected!==revision)agentConflict();
  const header={schemaVersion:1,company,demandId:id,demandVersion,segment,scope:'current_shared',revision,total};
  const counts=Object.fromEntries(categories.map(k=>[k,0]));
  let needsReview=0;
  if(resume)for(const [,pending,,newer,category,,changed] of JSON.parse(stamp)){
    counts[category]++;
    if(pending||newer||changed)needsReview++;
  }
  // Keep the reader-bound revision local. Only the digest of the authorized
  // shared projection, including later pages, can be compared by two readers.
  if(exchange)return {...header,view:'exchange',needsReview,requiresHumanDecision:true,
    reader:await agentDigest(['handoff-app-v1',company,id,service.id]),
    index:await agentDigest(['handoff-index-v1',company,id,stamp,versions])};
  const items=await Promise.all(rows.filter(r=>r.id).map(async r=>{
    const item={id:r.id,version:r.version,at:r.at,segment:r.noteSegment,origin:r.origin};
    if(resume){
      item.category=r.category;
      item.generated=globalThis.FlowMemory.generated({origin:{kind:r.origin,via:r.generatedVia}});
      if(item.generated&&r.capture&&r.origin==='agent'){
        item.capture={...JSON.parse(r.capture),preparedAt:r.sourceTime,editedAtIntake:!!r.edited};
      }
      if(r.followup)item.followupStatus=r.followup;
    }
    if(r.pending)return {...item,state:'needs_review',reason:r.pending===1?'correction_pending':'evidence_unavailable'};
    if(r.changed)return {...item,state:'needs_review',reason:'followup_changed'};
    if(r.receipt){
      const {key,question}=await questionIdentity(agentDigest,company,id,r.topic,
        {question:JSON.parse(r.question),skill:{id:r.skill}});
      Object.assign(item,{analysisReceipt:r.receipt,questionKey:key,question});
    }
    if(r.newer)return {...item,state:'needs_review',reason:r.receipt?'new_analysis':'evidence_unavailable'};
    return {...item,state:'recorded',text:r.body,...(r.result?{result:r.result}:{})};
  }));
  const result={...header,page,next:total>page*size?page+1:null,items};
  if(!resume)return result;
  return {...result,view,title,projectState,counts,needsReview,latestProgressOnly:true,
    previous,requiresHumanDecision:true};
}
