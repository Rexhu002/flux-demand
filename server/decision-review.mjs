// Compare one human decision to its own question, never to the newest
// analysis of the project as a whole. No free text is interpreted as an
// approval or a causal claim. The same projection serves the API and worker.
import {analysisTopic,analysisSource,analysisIsLatest,analysisGrants,analysisShape,analysisDifferences} from './analysis-questions.mjs';
import {memoryCurrent,memoryWatchFields,memoryWatch} from './project-memory.mjs';
import {reviewFence} from './experiment-review.mjs';

const linkedDecision=`m.detached=0 AND m.private_to='' AND m.state='open' AND m.kind='decision'
  AND json_extract(m.payload,'$.analysisReceipt') IS NOT NULL`;

// Untouched and retired decisions must not take slots from a time-bound
// watch. This preliminary index lookup returns no material or authority.
export const decisionCandidate=`${linkedDecision} AND coalesce(m.payload->>'$.watchChanges',1)=1
  AND EXISTS(SELECT 1 FROM project_analysis p WHERE p.company=m.company AND p.demand=CAST(m.demand AS TEXT)
    AND p.receipt=m.payload->>'$.analysisReceipt' AND p.superseded=0 AND p.payload IS NOT NULL
    AND NOT (${analysisIsLatest}))`;

// A time-bound next step owns its own reminder, even after it is withdrawn
// or transferred to follow-up. Do not invent a second clock for the decision.
const companion=`a.company=m.company AND a.demand=m.demand AND a.thread<>m.thread AND a.actor=m.actor
    AND a.payload->>'$.capture.id'=m.payload->>'$.capture.id'`;
function decisionStandalone(company){
  const scoped=company!=='default';
  return `coalesce(m.payload->>'$.watchChanges',1)=1 AND (m.payload->>'$.capture.count'=1 OR NOT EXISTS(
    SELECT 1 FROM project_memory a WHERE ${companion}
      AND (a.kind<>'action' OR a.state<>'open' OR a.payload->>'$.watchKey' IS NOT NULL
        OR EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} f
          WHERE ${scoped?'f.company_id=m.company AND ':''}f.collection='feedback'
          AND f.payload->>'$.demandId'=m.demand AND f.payload->>'$.sourceMemory.id'=a.thread))))`;
}

const decisionPair=`${linkedDecision} AND prior.receipt=m.payload->>'$.analysisReceipt'
  AND prior.company=m.company AND prior.demand=CAST(m.demand AS TEXT) AND prior.segment=m.payload->>'$.segment'
  AND prior.superseded=0 AND prior.payload IS NOT NULL
  AND p.company=prior.company AND p.demand=prior.demand AND p.superseded=0 AND p.payload IS NOT NULL
  AND p.fingerprint=prior.fingerprint AND ${analysisTopic('p')}=${analysisTopic('prior')} AND ${analysisSource}`;

// Resolve the head again during acknowledgement so a late revision
// cannot be marked as read by a click on an older analysis.
export function decisionHead(column='seq'){
  return `(SELECT h.${column} FROM project_analysis h
      WHERE h.company=prior.company AND h.demand=prior.demand AND h.superseded=0 AND h.payload IS NOT NULL
        AND h.connector=prior.connector AND h.fingerprint=prior.fingerprint AND ${analysisTopic('h')}=${analysisTopic('prior')}
      ORDER BY h.generated_at DESC,h.seq DESC LIMIT 1)`;
}

// Events carry just two database pointers. Every display or personal action
// must still have both original grants, receipts and a current note.
export function decisionEventQuery(company,apps){
  const grants=analysisGrants(apps);
  if(!grants.length)return {join:'',where:'0',fields:'',args:[]};
  return {
    join:` LEFT JOIN project_analysis prior ON prior.seq=e.evidence->>'$.originalSeq'
      LEFT JOIN project_analysis p ON p.seq=e.evidence->>'$.triggerSeq'`,
    where:`e.evidence->>'$.type'='analysis_change' AND ${decisionPair} AND ${decisionStandalone(company)}`,
    fields:`,prior.payload->>'$.primaryMetric' decisionMetric`,
    args:[JSON.stringify(grants)]
  };
}

const decisionShapes=['prior','p'].map(alias=>{
  const shape=analysisShape(alias);
  return `${alias}.receipt ${alias}Id,${alias}.payload ${alias}Data,${shape.status} ${alias}Status,
    ${shape.scope} ${alias}Scope,${shape.measures} ${alias}Metrics`;
}).join(',');
// Do not project full payloads into counts, the personal event table or clients.
export const decisionEventFields=`${decisionShapes},CASE WHEN p.seq IS NOT NULL THEN NOT (${analysisIsLatest}) END newer`;

function decisionPoint(a,id,status){
  return {id,status,generatedAt:a.generatedAt,startDate:a.scope.startDate,endDate:a.scope.endDate,
    coverage:a.provenance.coverage,dataThrough:a.provenance.dataThrough,coveredDays:a.coveredDays,eligibleDays:a.eligibleDays};
}

// A sign change is a descriptive ordering only. Compare exact reported
// values, never pool arms, use an audit aggregate or estimate significance.
function decisionDirections(a,b,record){
  const main=o=>o.facts.filter(f=>!f.aggregation||f.aggregation===o.scope.aggregation);
  const left=new Map(main(a).map(f=>[f.key,f]));
  const controls=b.arms.filter(g=>g.role==='control'),treatments=b.arms.filter(g=>g.role==='treatment');
  for(const f of main(b)){
    const old=left.get(f.key);
    if(!old||old.unit!==f.unit)continue;
    for(const control of controls)for(const treatment of treatments){
      const a0=old.values[control.id],a1=old.values[treatment.id],b0=f.values[control.id],b1=f.values[treatment.id];
      if(![a0,a1,b0,b1].every(Number.isFinite))continue;
      if(Math.sign(a1-a0)*Math.sign(b1-b0)!==-1)continue;
      record({type:'ordering',key:f.key,label:f.label,unit:f.unit,control:control.name,treatment:treatment.name,
        armIds:[control.id,treatment.id],before:[a0,a1],after:[b0,b1]});
    }
  }
}

export function decisionComparison(r){
  const old=JSON.parse(r.priorData),next=JSON.parse(r.pData),scope=old.scope;
  const changes=[],gaps=[];
  const different=analysisDifferences(r.priorScope,r.pScope,r.priorMetrics,r.pMetrics===null||r.priorMetrics===null?null:r.pMetrics);
  const extended=different.length===1&&different[0]==='endDate'&&scope.endDate<next.scope.endDate;
  const result={segment:old.segment,question:old.question||{id:old.skill.id,label:old.skill.id},
    skill:old.skill,source:old.sourceLabel,provider:old.provenance.provider,
    primaryMetric:old.primaryMetric,aggregation:scope.aggregation,placements:scope.placements,excludedDates:scope.excludedDates,
    original:decisionPoint(old,r.priorId,r.priorStatus),latest:decisionPoint(next,r.pId,r.pStatus),
    extended,differences:different,changes,gaps};
  const finish=state=>({...result,state});
  // Never accumulate all arm pairs in a multi-question inbox.
  const record=item=>{
    if(changes.length<4)changes.push(item);
    else result.moreChanges=(result.moreChanges||0)+1;
  };
  if(r.pId===r.priorId)return finish('waiting');
  if(different.length&&!extended)return finish('not_comparable');
  if(next.provenance.coverage!=='complete')return finish('incomplete');
  // An absent or unknown check is not a pass. Preserve any other
  // outstanding checks even if one explicitly changed from review to ok.
  const keyed=checks=>new Map(checks.map(c=>[c.key,c]));
  const before=keyed(old.qualityChecks),after=keyed(next.qualityChecks);
  for(const c of before.values()){
    const d=after.get(c.key);
    if(!d||c.unit!==d.unit){
      gaps.push({key:c.key,label:c.label,reason:d?'unit_changed':'missing'});
    }else if(c.status!==d.status&&d.status!=='unknown'){
      record({type:'quality',key:c.key,label:c.label,unit:c.unit,before:c.value,after:d.value,
        from:c.status,to:d.status});
    }
  }
  for(const c of after.values()){
    if(c.status!=='ok')gaps.push({key:c.key,label:c.label,reason:c.status});
  }
  const missing=a=>a.facts.some(f=>Object.values(f.values).includes(null));
  if(missing(next))gaps.push({reason:'missing_values'});
  if(!gaps.length&&r.pStatus==='ready'){
    if(old.provenance.coverage!=='complete'||missing(old))record({type:'coverage'});
    else if(!extended&&r.priorStatus==='ready')decisionDirections(old,next,record);
  }
  return finish(changes.length?'changed':gaps.length?'incomplete':'unchanged');
}

// One indexed head per note. Rank BEFORE checking coverage or comparability:
// a newer incomplete attempt cannot be skipped to obtain a nicer result.
export async function readDecisionChanges(db,{company,id,scope,apps,ref,principal,sequences}){
  const background=!!sequences;
  const grants=analysisGrants(apps,[id]);
  if(!grants.length)return [];
  const {segment,stamp}=reviewFence(company);
  const selection=background?`m.actor=? AND m.seq IN (SELECT value FROM json_each(?))
    AND ${decisionStandalone(company)}
    AND NOT EXISTS(SELECT 1 FROM ${company==='default'?'workspace_records':'company_records'} f
      WHERE ${company==='default'?'':'f.company_id=m.company AND '}f.collection='feedback'
        AND f.payload->>'$.demandId'=m.demand AND f.payload->>'$.sourceMemory.id'=m.thread)
    AND NOT EXISTS(SELECT 1 FROM project_review_events old JOIN project_memory first ON first.seq=old.memory_seq
      WHERE first.company=m.company AND first.demand=m.demand AND first.thread=m.thread)`:'m.thread=? AND m.revision=?';
  const query=`FROM project_memory m
    JOIN (SELECT d.record_id,d.record_version,d.payload${company==='default'?'':',d.company_id'}
      ${scope.sql} AND d.payload->>'$.state'='实验中') d ON d.record_id=CAST(m.demand AS TEXT)
    JOIN project_analysis prior ON prior.company=m.company AND prior.demand=d.record_id
      AND prior.receipt=m.payload->>'$.analysisReceipt' AND prior.superseded=0
    JOIN project_analysis p ON p.seq=${decisionHead()}
    WHERE m.company=? AND m.demand=? AND ${selection} AND ${memoryCurrent}
      AND m.payload->>'$.segment'=${segment} AND ${decisionPair}
      ${background?'AND p.seq<>prior.seq':''}`;
  const args=[...scope.args,company,Number(id),...(background?[principal,JSON.stringify(sequences)]:[ref.id,ref.version]),JSON.stringify(grants)];
  const {results}=await db.prepare(`SELECT m.seq,m.thread,m.revision,m.at,d.record_version demandVersion,
    prior.seq originalSeq,p.seq triggerSeq,${decisionShapes} ${memoryWatchFields(company)}
    ${background?`, ${stamp} stamp,m.payload->>'$.text' decisionText,
      CASE WHEN m.payload->>'$.capture.count'=2 THEN (
        SELECT a.payload->>'$.text' FROM project_memory a WHERE ${companion} AND a.private_to='' AND a.detached=0
        ORDER BY a.seq DESC LIMIT 1) END nextText`:''} ${query}`).bind(...args).all();
  const items=[];
  for(const r of results){
    // Linked notes from before the preference existed have no flag. Respect
    // their original wording too, without rewriting the journal.
    if(background&&!globalThis.ProjectFocus.analysisWatch([
      {kind:'decision',text:r.decisionText},{kind:'action',text:r.nextText||''}
    ]))continue;
    if(memoryWatch(r).watchMetric!==JSON.parse(r.priorData).primaryMetric)continue;
    const comparison=decisionComparison(r);
    const result={schemaVersion:1,company,demandId:id,demandVersion:r.demandVersion,
      note:{id:r.thread,version:r.revision,at:r.at},comparison};
    if(!background){items.push({result});continue;}
    if(comparison.state!=='changed')continue;
    // The insert must independently revalidate the note, grants, receipts,
    // latest attempt, profile, project, follow-up and personal eligibility.
    items.push({result,seq:r.seq,pointers:{originalSeq:r.originalSeq,triggerSeq:r.triggerSeq},
      guard:{sql:query+` AND m.seq=? AND prior.seq=? AND p.seq=? AND ${stamp}=?`,
        args:[...args,r.seq,r.originalSeq,r.triggerSeq,r.stamp]}});
  }
  return items;
}
