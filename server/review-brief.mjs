// Page shared agreements, not personal deliveries or upstream analysis attempts.
// Use the same materials and linked-decision comparison as a single trace.
import {agentDigest,revisionAudience} from './project-revisions.mjs';
import {reviewFence} from './experiment-review.mjs';
import {decisionReviewIndex,readDecisionChanges} from './decision-review.mjs';

const pageSize=5;
const beijing=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);

export function reviewConditionSummary(coverage,checks){
  const {method,pairedDays}=coverage;
  const counts={ready:0,waiting:0,manual:0,paused:0},examples=[];
  // A later five-day note must not obscure an earlier three-day threshold.
  // Preserve the existing most-recent example per state for older readers.
  const progress={
    complete:coverage.comparable&&!coverage.incomplete&&!coverage.failed,
    expectedDays:coverage.expected.post,expectedBaselineDays:coverage.expected.pre,
    gaps:[...new Set(coverage.gaps.map(g=>g.code))],nextDays:null
  };
  for(const {status,note,decision,message,rule} of checks){
    if(status==='waiting'&&(!rule.postOnly||method==='did')&&rule.days>pairedDays&&
       (progress.nextDays===null||rule.days<progress.nextDays))progress.nextDays=rule.days;
    // Keep mixed states visible, even if the most recent notes all qualify.
    counts[status]++;
    if(counts[status]===1)examples.push({status,note:{id:note.id,version:note.version},decision,
      message,days:rule.days??null,postOnly:!!rule.postOnly});
  }
  return {counts,examples,progress};
}

function summarize(title,packet){
  const {demandId,revision,state,coverage,checks,draft}=packet;
  const {segment,method,analysisMetric,source,period,pairedDays,baselineDays,allocation,risk}=coverage;
  const {counts,examples,progress}=reviewConditionSummary(coverage,checks);
  const evidence=draft?.facts.leadEvidence;
  // No raw note, SID, personal reminder, Markdown or unpaired numbers.
  return {demandId,title,revision,state,segment,method,analysisMetric,source,period,
    pairedDays,baselineDays,progress,counts,examples,omitted:checks.length-examples.length,
    allocation,risk,leadState:evidence?.state??null,leadMessage:evidence?.message??null,
    leadAttention:evidence?.attention??null,
    validUntil:evidence?.expiresAt??checks.find(c=>c.verification?.expiresAt)?.verification.expiresAt??null};
}

// Preselect open shared heads only. Unbound historical or manual rules still
// need the normal parser. Do not scan SID observations for unrelated projects.
async function directory(ctx,scope,guards=[]){
  const {company,service,db}=ctx;
  const {stamp,segment}=reviewFence(company);
  const decisions=decisionReviewIndex(ctx,segment);
  const other=company!=='default';
  const source=service.actions.includes('project.analysis.read')?ctx.apps?.find(a=>a.reviewCheck):null;
  // Scope the version to this reader's approved producer, never unrelated analyses.
  const analysis=source?`(SELECT max(p.seq) FROM project_analysis p WHERE p.company=? AND p.demand=d.record_id
    AND p.segment=${segment} AND p.connector=? AND p.generation=? AND p.payload IS NOT NULL AND p.superseded=0
    AND p.demand IN (SELECT value FROM json_each(?)))`:'NULL';
  const keys=source?[company,source.id,source.generation,JSON.stringify(source.demandIds)]:[];
  const gate=guards.map(g=>'EXISTS(SELECT 1 '+g.sql+')').join(' AND ')||'1';
  const sql=`WITH assigned AS MATERIALIZED (
    SELECT f.payload->>'$.demandId' demand,f.payload->>'$.sourceMemory.id' thread
      FROM ${other?'company_records':'workspace_records'} f
      WHERE ${other?'f.company_id=? AND ':''}f.collection='feedback' AND f.payload->>'$.sourceMemory.id' IS NOT NULL
  ), live AS MATERIALIZED (
    SELECT d.record_id id,d.payload->>'$.title' title,${stamp} stamp,
      ${analysis} analysisSeq,${decisions.sql} decisionIndex,
      (SELECT json_group_array(m.seq ORDER BY m.seq) FROM project_memory m
        WHERE m.company=? AND m.demand=CAST(d.record_id AS INTEGER)
          AND m.kind IN ('action','hypothesis') AND m.state='open' AND m.private_to='' AND m.detached=0
          AND NOT EXISTS(SELECT 1 FROM project_memory newer WHERE newer.company=m.company
            AND newer.demand=m.demand AND newer.thread=m.thread AND newer.revision>m.revision)
          AND NOT EXISTS(SELECT 1 FROM assigned f WHERE f.demand=m.demand AND f.thread=m.thread)
      ) heads
    ${scope.sql} AND d.record_id IN (SELECT value FROM json_each(?)) AND d.payload->>'$.state'='实验中'
  )
  SELECT id,title,stamp,heads,analysisSeq,decisionIndex FROM live WHERE ${gate} ORDER BY CAST(id AS INTEGER)`;
  const {results}=await db.prepare(sql).bind(...(other?[company]:[]),...keys,...decisions.args,company,...scope.args,
    JSON.stringify(service.demandIds),...guards.flatMap(g=>g.args)).all();
  return {rows:results,binding:source?.reviewCheck.binding??null};
}

// Independent ordinary analyses can affect what needs review, never the
// readiness, numbers or method of the underlying experiment. Read all ready
// watches (including those outside examples) in one decision query per project.
async function decisionSignals(ctx,scope,packet,index,item){
  if(!index||index==='[]'||packet.state!=='ready')return [];
  const linked=new Map(JSON.parse(index));
  const watches=packet.checks.filter(c=>c.status==='ready'&&c.note.segment===packet.coverage.segment&&
    c.decision&&linked.get(c.decision.id)===c.decision.version);
  if(!watches.length)return [];
  const refs=watches.map(c=>c.decision);
  const rows=await readDecisionChanges(ctx.db,{company:ctx.company,id:packet.demandId,scope,apps:ctx.apps,refs});
  const byDecision=new Map(rows.map(({result:r})=>[r.note.id,r]));
  const findings=[];
  for(const {decision,note:{id,version}} of watches){
    const r=byDecision.get(decision.id);
    if(!r)continue;
    const {comparison:c,intermediate}=r,signals=[];
    if(c.changes.some(x=>x.type==='quality'&&x.to==='review'))signals.push('quality');
    if(c.changes.some(x=>x.type==='ordering'))signals.push('ordering');
    if(c.state==='not_comparable')signals.push('not_comparable');
    if(c.state==='incomplete')signals.push(['pending','no_data'].includes(c.latest.status)?c.latest.status:'incomplete');
    if(!signals.length&&c.state==='changed')signals.push(c.gaps.length?'incomplete':'updated');
    if(intermediate)signals.push('history');
    if(!signals.length)continue;
    // Detect a different check or arm changing between scans. Identical
    // findings with a new receipt ID or timestamp should not wake a reader.
    const changes=c.changes.map(x=>[x.type,x.key,x.armIds,x.to]).sort();
    // A later independent risk can have appeared and cleared between reads.
    // Bind the intervening occurrence only inside the digest, never the public examples.
    findings.push({note:{id,version},signals,changes,history:intermediate?.latest.id});
  }
  const risk=f=>Number(f.signals.includes('quality')||f.signals.includes('ordering'));
  findings.sort((a,b)=>risk(b)-risk(a)||a.note.id.localeCompare(b.note.id));
  if(findings.length)item.decisionReview={method:'ordinary',affected:findings.length,
    signals:[...new Set(findings.flatMap(f=>f.signals))],
    examples:findings.slice(0,3).map(({note,signals})=>({note,signals}))};
  return findings;
}

// Separate business changes from the strict citation revision. Reading a new
// record version (e.g. a title edit) must still invalidate old citations.
// Hash the whole check set, including agreements omitted from the preview.
async function changeMarks(tracker,packet,definition,findings){
  const {demandId,coverage:c,checks,draft,state}=packet;
  const facts=draft?.facts,lead=facts?.leadEvidence;
  const ordered=[...checks].sort((a,b)=>a.note.id.localeCompare(b.note.id));
  const groups={
    definition:[definition,c.segment,c.method,c.source,c.analysisMetric,c.versions,c.aggregation],
    agreements:ordered.map(({note,decision})=>[note.id,note.version,decision?.id,decision?.version]),
    conditions:[state,ordered.map(({status,verification})=>[status,verification?.state])],
    coverage:[c.period,c.expected,c.required,c.comparisons,c.pairedThrough,c.comparable,c.incomplete,
      c.failed,c.failedPlaces,c.gaps],
    figures:facts?.comparisons??null,
    risk:[c.allocation,c.risk],
    leads:[lead?.state,lead?.attention,lead?.pairs]
  };
  // Retain the v1 checkpoint shape and previous hashes on unaffected projects.
  if(findings.length)groups.conditions.push(findings);
  return Object.fromEntries(await Promise.all(Object.entries(groups).map(async([name,value])=>
    [name,await agentDigest([tracker,demandId,name,value])])));
}

export async function sharedReviewBrief(ctx,{scope,page,expected,track,material,conflict}){
  const asOf=beijing(),first=await directory(ctx,scope);
  const revision=await agentDigest(['review-directory-v1',ctx.company,revisionAudience(ctx),asOf,first]);
  if(expected&&expected!==revision)conflict();
  const tracker=track?await agentDigest(['review-changes-v1',ctx.company,revisionAudience(ctx)]):null;
  const candidates=first.rows.filter(r=>r.heads!=='[]'),start=(page-1)*pageSize;
  if(page>1&&start>=candidates.length)conflict();
  const slice=candidates.slice(start,start+pageSize);
  const items=[],guards=[],counts={ready:0,waiting:0,needsHuman:0,unavailable:0,noRule:0};
  for(const {id,title,decisionIndex} of slice){
    const {packet,guard,definition}=await material(ctx,id);
    if(!packet.active||packet.asOf!==asOf)conflict();
    guards.push(guard);
    if(packet.state==='no_rule'){counts.noRule++;continue;}
    const item=summarize(title,packet);
    const findings=await decisionSignals(ctx,scope,packet,decisionIndex,item);
    if(track)item.marks=await changeMarks(tracker,packet,definition,findings);
    items.push(item);
    if(item.state==='ready')counts.ready++;
    if(item.state==='unavailable')counts.unavailable++;
    if(item.counts.waiting)counts.waiting++;
    if(item.counts.manual||item.counts.paused)counts.needsHuman++;
  }
  // Validate every project's read, any supporting receipt, and follow-ups
  // in the same final SQLite statement. Never deliver a partial stale page.
  const final=await directory(ctx,scope,guards);
  if(asOf!==beijing()||JSON.stringify(first)!==JSON.stringify(final))conflict();
  return {schemaVersion:1,company:ctx.company,view:'review-brief',scope:'current_shared',
    requiresHumanDecision:true,asOf,timezone:'Asia/Shanghai',page,pageSize,revision,...(track?{tracker}:{}),
    next:start+slice.length<candidates.length?page+1:null,activeProjects:first.rows.length,
    candidates:candidates.length,checked:slice.length,counts,items};
}
