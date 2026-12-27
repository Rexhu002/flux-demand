// Compare one human decision to its own question, never to the newest
// analysis of the project as a whole. No free text is interpreted as an
// approval or a causal claim. The same projection serves the API and worker.
import {analysisTopic,analysisQuestionKey,analysisSource,analysisSourceSet,analysisIsLatest,analysisGrants,analysisShape,analysisDifferences} from './analysis-questions.mjs';
import {memoryCurrent,memoryWatchFields,memoryWatch} from './project-memory.mjs';
import {reviewFence,reviewMetric} from './experiment-review.mjs';
import {agentDigest,revisionAudience} from './project-revisions.mjs';

const linkedDecision=`m.detached=0 AND m.private_to='' AND m.state='open' AND m.kind='decision'
  AND json_extract(m.payload,'$.analysisReceipt') IS NOT NULL`;

export function decisionReviewSignals({comparison:c,intermediate}){
  const signals=[];
  if(c.changes.some(x=>x.type==='quality'&&x.to==='review'))signals.push('quality');
  if(c.changes.some(x=>x.type==='ordering'))signals.push('ordering');
  if(c.state==='not_comparable')signals.push('not_comparable');
  if(c.state==='incomplete')signals.push(['pending','no_data'].includes(c.latest.status)?c.latest.status:'incomplete');
  if(!signals.length&&c.state==='changed')signals.push(c.gaps.length?'incomplete':'updated');
  if(intermediate)signals.push('history');
  return signals;
}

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

// A service digest follows the same explicit subscriptions and transfer
// rules. Personal reminder events and dispositions never enter that digest.
function decisionWatchable(company){
  return `${decisionStandalone(company)}
    AND NOT EXISTS(SELECT 1 FROM ${company==='default'?'workspace_records':'company_records'} f
      WHERE ${company==='default'?'':'f.company_id=m.company AND '}f.collection='feedback'
        AND f.payload->>'$.demandId'=m.demand AND f.payload->>'$.sourceMemory.id'=m.thread)`;
}
const decisionNextText=`CASE WHEN m.payload->>'$.capture.count'=2 THEN (
        SELECT a.payload->>'$.text' FROM project_memory a WHERE ${companion} AND a.private_to='' AND a.detached=0
        ORDER BY a.seq DESC LIMIT 1) END nextText`;
function acceptsChanges(r){
  return globalThis.ProjectFocus.analysisWatch([
    {kind:'decision',text:r.decisionText},{kind:'action',text:r.nextText||''}
  ]);
}

const decisionTopic=`p.company=prior.company AND p.demand=prior.demand AND p.superseded=0 AND p.payload IS NOT NULL
  AND p.connector=prior.connector AND p.fingerprint=prior.fingerprint AND ${analysisTopic('p')}=${analysisTopic('prior')}`;
const decisionScope=`${linkedDecision} AND prior.receipt=m.payload->>'$.analysisReceipt'
  AND prior.company=m.company AND prior.demand=CAST(m.demand AS TEXT) AND prior.segment=m.payload->>'$.segment'
  AND prior.superseded=0 AND prior.payload IS NOT NULL AND ${decisionTopic}`;
const decisionPair=`${decisionScope} AND ${analysisSource}`;

// Fence a directory page against late results, including intervening risks
// received out of order. Only related immutable attempts affect the fence.
// Never return this index to the reader or use it as authority to read a note.
export function decisionReviewIndex({company,service,apps},segment){
  const allowed=['project.memory.lookup','project.analysis.read'].every(k=>service.actions.includes(k));
  const grants=allowed?analysisGrants(apps,service.demandIds):[];
  if(!grants.length)return {sql:'NULL',args:[]};
  return {sql:`(SELECT json_group_array(json_array(thread,revision,last,n) ORDER BY seq) FROM (
    SELECT m.seq,m.thread,m.revision,max(p.seq) last,count(*) n FROM project_memory m
      JOIN project_analysis prior ON prior.company=m.company AND prior.demand=d.record_id
        AND prior.receipt=m.payload->>'$.analysisReceipt'
      JOIN project_analysis p ON p.company=prior.company AND p.demand=prior.demand
        AND p.seq>prior.seq AND p.generated_at>=prior.generated_at
    WHERE m.company=? AND m.demand=CAST(d.record_id AS INTEGER) AND ${memoryCurrent}
      AND m.payload->>'$.segment'=${segment} AND ${decisionScope} AND ${analysisSourceSet}
      AND EXISTS(SELECT 1 FROM project_memory a WHERE a.company=m.company AND a.demand=m.demand
        AND a.kind IN ('action','hypothesis') AND a.private_to='' AND a.detached=0 AND a.state='open'
        AND coalesce(a.payload->>'$.watchSilent',0)=0 AND a.payload->>'$.segment'=${segment}
        AND a.payload->>'$.capture.id'=m.payload->>'$.capture.id'
        AND NOT EXISTS(SELECT 1 FROM project_memory nx WHERE nx.company=a.company AND nx.demand=a.demand
          AND nx.thread=a.thread AND nx.revision>a.revision)
        AND NOT EXISTS(SELECT 1 FROM assigned f WHERE f.demand=a.demand AND f.thread=a.thread))
    GROUP BY m.seq))`,args:[company,JSON.stringify(grants),company]};
}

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

function decisionShapeFields(alias){
  const shape=analysisShape(alias);
  return `${alias}.receipt ${alias}Id,${alias}.payload ${alias}Data,${shape.status} ${alias}Status,
    ${shape.scope} ${alias}Scope,${shape.measures} ${alias}Metrics`;
}
const decisionShapes=['prior','p'].map(decisionShapeFields).join(',');
// Do not project full payloads into counts, the personal event table or clients.
export const decisionEventFields=`${decisionShapes},CASE WHEN p.seq IS NOT NULL THEN NOT (${analysisIsLatest}) END newer`;

function decisionPoint(a,id,status){
  return {id,status,generatedAt:a.generatedAt,startDate:a.scope.startDate,endDate:a.scope.endDate,
    coverage:a.provenance.coverage,dataThrough:a.provenance.dataThrough,coveredDays:a.coveredDays,eligibleDays:a.eligibleDays};
}

// A sign change is a descriptive ordering only. Compare exact reported
// values, never pool arms, use an audit aggregate or estimate significance.
function originalOrder(a){
  const controls=a.arms.filter(g=>g.role==='control'),treatments=a.arms.filter(g=>g.role==='treatment');
  const pairs=[];
  for(const f of a.facts){
    if(f.aggregation&&f.aggregation!==a.scope.aggregation)continue;
    for(const control of controls)for(const treatment of treatments){
      const x=f.values[control.id],y=f.values[treatment.id];
      if(Number.isFinite(x)&&Number.isFinite(y)&&x!==y)
        pairs.push([f.key,...(x<y?[control.id,treatment.id]:[treatment.id,control.id])]);
    }
  }
  return pairs;
}
function decisionDirections(a,b,record){
  const main=o=>o.facts.filter(f=>!f.aggregation||f.aggregation===o.scope.aggregation);
  const before=new Map(main(a).map(f=>[f.key,f])),after=new Map(main(b).map(f=>[f.key,f]));
  const arms=new Map(b.arms.map(g=>[g.id,g]));
  for(const [key,low,high] of originalOrder(a)){
    const old=before.get(key),f=after.get(key);
    if(!f||old.unit!==f.unit||!(f.values[low]>f.values[high]))continue;
    const [c,t]=arms.get(low).role==='control'?[low,high]:[high,low];
    record({type:'ordering',key,label:f.label,unit:f.unit,control:arms.get(c).name,treatment:arms.get(t).name,
      armIds:[c,t],before:[old.values[c],old.values[t]],after:[f.values[c],f.values[t]]});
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
  // The first change supplies the reminder title, and only four fit in
  // evidence. A recovered check must never displace an explicit regression.
  const recovered=[];
  for(const c of before.values()){
    const d=after.get(c.key);
    if(!d||c.unit!==d.unit){
      gaps.push({key:c.key,label:c.label,reason:d?'unit_changed':'missing'});
    }else if(c.status!==d.status&&d.status!=='unknown'){
      const change={type:'quality',key:c.key,label:c.label,unit:c.unit,before:c.value,after:d.value,
        from:c.status,to:d.status};
      if(d.status==='review')record(change);else recovered.push(change);
    }
  }
  recovered.forEach(record);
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

// A second submission can precede the next maintenance pass. Do not rewrite
// the latest attempt with a nicer result, or treat a mere end-date extension
// as a correction. Look back for actual failures and strict ordering reversals
// in the exact original scope. One matching receipt explains one notification.
async function intermediateRisk(db,anchor,origin){
  const first=JSON.parse(origin.priorData),last=JSON.parse(origin.pData);
  if(origin.originalSeq===origin.triggerSeq||first.provenance.coverage!=='complete')return;
  const order=origin.priorStatus==='ready'?originalOrder(first):[];
  const checks=first.qualityChecks.filter(c=>c.status!=='review').map(c=>[c.key,c.unit]);
  if(!order.length&&!checks.length)return;
  // Filter on the server using the same ordered arm IDs as the final
  // comparison. A long unchanged history should not consume one Worker
  // subrequest per page of raw facts. Never cache an approval or any rows.
  const memo=db.readMemo?.('decision:empty:1:'+origin.seq+':'+origin.originalSeq+':'+origin.triggerSeq+':'+origin.demandVersion);
  if(memo?.value)return;
  const shape=analysisShape('p'),page=16;
  let time=last.generatedAt,seq=origin.triggerSeq;
  const query=db.prepare(`WITH allowed AS MATERIALIZED (SELECT prior.seq original ${anchor.sql})
    SELECT p.seq,p.generated_at generated,${decisionShapeFields('p')}
    FROM allowed JOIN project_analysis prior ON prior.seq=allowed.original
      JOIN project_analysis p ON ${decisionTopic}
    WHERE p.seq>prior.seq AND p.generated_at>=prior.generated_at AND (p.generated_at,p.seq)<(?,?)
      AND p.payload->>'$.provenance.coverage'='complete'
      AND p.payload->>'$.scope.startDate'=prior.payload->>'$.scope.startDate'
      AND p.payload->>'$.scope.endDate'=prior.payload->>'$.scope.endDate'
      AND (
        EXISTS(SELECT 1 FROM json_each(?) q JOIN json_each(p.payload,'$.qualityChecks') c
          ON c.value->>'$.key'=q.value->>0 AND c.value->>'$.unit'=q.value->>1 WHERE c.value->>'$.status'='review')
        OR EXISTS(SELECT 1 FROM json_each(p.payload,'$.facts') f JOIN json_each(?) pair ON f.value->>'$.key'=pair.value->>0
          WHERE (f.value->>'$.aggregation' IS NULL OR f.value->>'$.aggregation'=p.payload->>'$.scope.aggregation')
            AND json_extract(f.value,'$.values.'||(pair.value->>1))>json_extract(f.value,'$.values.'||(pair.value->>2))))
      AND ${shape.scope}=? AND ${shape.measures}=?
    ORDER BY p.generated_at DESC,p.seq DESC LIMIT ${page}`);
  const definitions=[JSON.stringify(checks),JSON.stringify(order),origin.priorScope,origin.priorMetrics];
  while(true){
    const {results}=await query.bind(...anchor.args,time,seq,...definitions).all();
    for(const attempt of results){
      const comparison=decisionComparison({...origin,...attempt});
      if(comparison.changes.some(c=>c.type==='ordering'||c.type==='quality'&&c.to==='review'))
        return {seq:attempt.seq,comparison};
    }
    if(results.length<page){memo?.put?.('empty');return;}
    ({generated:time,seq}=results.at(-1));
  }
}

// One indexed head per note. Rank BEFORE checking coverage or comparability:
// a newer incomplete attempt cannot be skipped to obtain a nicer result.
export async function readDecisionChanges(db,{company,id,scope,apps,ref,refs,principal,sequences,showScope=false}){
  const background=!!sequences;
  const grants=analysisGrants(apps,[id]);
  if(!grants.length)return [];
  const {segment,stamp}=reviewFence(company);
  const selection=background?`m.actor=? AND m.seq IN (SELECT value FROM json_each(?))
    AND ${decisionWatchable(company)}
    AND NOT EXISTS(SELECT 1 FROM project_review_events old JOIN project_memory first ON first.seq=old.memory_seq
      WHERE first.company=m.company AND first.demand=m.demand AND first.thread=m.thread)`:
    refs?'(m.thread,m.revision) IN (SELECT value->>0,value->>1 FROM json_each(?))':'m.thread=? AND m.revision=?';
  // Resolve the requested notes first. Scanning every receipt and finding
  // its latest attempt before checking the note costs the same on a one-row
  // page as on the full journal. Keep the lookup on the exact receipt.
  const query=`FROM project_memory m
    JOIN (SELECT d.record_id,d.record_version,d.payload${company==='default'?'':',d.company_id'}
      ${scope.sql} AND d.payload->>'$.state'='实验中') d ON d.record_id=CAST(m.demand AS TEXT)
    CROSS JOIN project_analysis prior INDEXED BY project_analysis_receipt ON prior.company=m.company AND prior.demand=d.record_id
      AND prior.receipt=m.payload->>'$.analysisReceipt' AND prior.superseded=0
    CROSS JOIN project_analysis p ON p.seq=${decisionHead()}
    WHERE m.company=? AND m.demand=? AND ${selection} AND ${memoryCurrent}
      AND m.payload->>'$.segment'=${segment} AND ${decisionPair}
      ${background?'AND p.seq<>prior.seq':''}`;
  const keys=background?[principal,JSON.stringify(sequences)]:refs?[JSON.stringify(refs.map(n=>[n.id,n.version]))]:[ref.id,ref.version];
  const args=[...scope.args,company,Number(id),...keys,JSON.stringify(grants)];
  const {results}=await db.prepare(`SELECT m.seq,m.thread,m.revision,m.at,d.record_version demandVersion,
    prior.seq originalSeq,p.seq triggerSeq,${decisionShapes} ${memoryWatchFields(company)}
    ${background?`, ${stamp} stamp,m.payload->>'$.text' decisionText,
      ${decisionNextText}`:''} ${query}`).bind(...args).all();
  const items=[],history=new Map();
  for(const r of results){
    // Linked notes from before the preference existed have no flag. Respect
    // their original wording too, without rewriting the journal.
    if(background&&!acceptsChanges(r))continue;
    if(memoryWatch(r).watchMetric!==JSON.parse(r.priorData).primaryMetric)continue;
    const comparison=decisionComparison(r);
    const result={schemaVersion:1,company,demandId:id,demandVersion:r.demandVersion,
      note:{id:r.thread,version:r.revision,at:r.at},comparison};
    // Existing positive and pending-head rules still take precedence.
    // A prior pass can never cancel a more recent missing/failed check.
    const anchor={sql:query+' AND m.seq=? AND prior.seq=? AND p.seq=? AND d.record_version=?',
      args:[...args,r.seq,r.originalSeq,r.triggerSeq,r.demandVersion]};
    let risk;
    if(comparison.state!=='changed'&&comparison.state!=='waiting'){
      if(!history.has(r.originalSeq))history.set(r.originalSeq,await intermediateRisk(db,anchor,r));
      risk=history.get(r.originalSeq);
      if(risk)result.intermediate=risk.comparison;
      // Directory batches revalidate every source and the whole set of
      // immutable receipts together in their final paged SELECT.
      if(!background&&!refs&&!(await db.prepare('SELECT 1 '+anchor.sql).bind(...anchor.args).all()).results.length)continue;
    }
    if(background&&comparison.state!=='changed'&&!risk)continue;
    // Fence on the head seen at scan time, even when another, earlier
    // receipt triggered the notice. The event never owns a copy of the data.
    const proof=risk?` AND EXISTS(SELECT 1 FROM project_analysis p WHERE p.seq=? AND ${decisionTopic})`:'';
    // A composed read can fence this answer with the selected watch. Never
    // expose the SQL, grant set or internal sequence to a caller.
    if(!background){
      items.push({result,...(showScope?{scopeChanges:changedDimensions(r,comparison)}:{}),
        guard:{sql:anchor.sql+proof,args:[...anchor.args,...(risk?[risk.seq]:[])]}});
      continue;
    }
    items.push({result,seq:r.seq,pointers:{originalSeq:r.originalSeq,triggerSeq:risk?.seq??r.triggerSeq,
        ...(risk?{headSeq:r.triggerSeq}:{})},
      guard:{sql:anchor.sql+` AND ${stamp}=?`+proof,args:[...anchor.args,r.stamp,...(risk?[risk.seq]:[])]}});
  }
  return items;
}

// Reverse lookup requires an exact, current question pointer. A project
// preview, similar wording or a matching Skill name never creates a link.
// Both lists below contain immutable row ids. A new head, late attempt,
// replacement note or withdrawal invalidates the entire paged read.
export async function readQuestionDecisions(ctx,id,{scope,receipt,key,page,revision,ref,notes},
  {conflict,missing,sharedMemory}){
  const {company,apps,db}=ctx,pageSize=8;
  const query=db.prepare(`WITH visible AS MATERIALIZED (
      SELECT d.record_id demand,d.record_version demandVersion,${reviewFence(company).segment} segment,
        d.payload->>'$.analysisMetric' metric,(SELECT markdown FROM company_profiles WHERE id=?) profile
      ${scope.sql} AND d.payload->>'$.state'='实验中'
    ), picked AS MATERIALIZED (
      SELECT p.company,p.demand,p.connector,p.fingerprint,p.segment,${analysisTopic('p')} topic,
        (${analysisIsLatest}) isHead,p.payload->>'$.primaryMetric' primaryMetric,p.generated_at generatedAt,
        p.payload->>'$.provenance.dataThrough' dataThrough,json_type(p.payload,'$.scope.did') IS NOT NULL did,
        ${analysisShape('p').status} receiptStatus
      FROM visible v CROSS JOIN project_analysis p INDEXED BY project_analysis_receipt
        ON p.demand=v.demand AND p.segment=v.segment
      WHERE p.company=? AND p.receipt=? AND p.superseded=0 AND p.payload IS NOT NULL AND ${analysisSource}
    ), attempts AS MATERIALIZED (
      SELECT p.receipt,p.seq,p.payload->>'$.primaryMetric' metric FROM picked r
      CROSS JOIN project_analysis p INDEXED BY project_analysis_recent
        ON p.company=r.company AND p.demand=r.demand AND p.segment=r.segment
        AND p.connector=r.connector AND p.fingerprint=r.fingerprint AND p.superseded=0 AND p.payload IS NOT NULL
        AND ${analysisTopic('p')}=r.topic WHERE r.isHead AND NOT r.did
    ), linked AS MATERIALIZED (
      SELECT m.seq,m.thread,m.revision,m.at,a.metric FROM project_memory m
      JOIN attempts a ON a.receipt=m.payload->>'$.analysisReceipt'
      WHERE m.company=? AND m.demand=? AND ${linkedDecision} AND ${memoryCurrent}
        AND m.payload->>'$.segment'=(SELECT segment FROM visible)
    ) SELECT v.*,r.topic,r.isHead,r.did,r.primaryMetric,r.generatedAt,r.dataThrough,r.receiptStatus,
      (SELECT max(seq) FROM attempts) high,(SELECT count(*) FROM attempts) n,
      (SELECT max(seq) FROM linked) lastLink,(SELECT count(*) FROM linked) total,
      (SELECT json_group_array(json_array(thread,revision,at,metric)) FROM
        (SELECT * FROM linked ORDER BY seq DESC LIMIT ${pageSize} OFFSET ?)) links
      FROM visible v JOIN picked r ON v.demand=r.demand`);
  const args=[company,...scope.args,company,receipt,JSON.stringify(analysisGrants(apps,[id])),company,Number(id),pageSize*(page-1)];
  async function index(){
    const [r]=(await query.bind(...args).all()).results;
    if(!r)missing();
    if(!r.isHead||await analysisQuestionKey(company,id,r.topic)!==key)conflict();
    const metric=reviewMetric({analysisMetric:r.metric},r.profile);
    const stamp=await agentDigest(['question-decisions-v1',company,id,revisionAudience(ctx),key,receipt,
      r.demandVersion,r.segment,metric,r.high,r.n,r.lastLink,r.total]);
    return {r,metric,stamp};
  }
  const {r,metric,stamp}=await index();
  if(revision&&revision!==stamp||page>1&&pageSize*(page-1)>=r.total)conflict();
  const links=JSON.parse(r.links).map(([id,version,at,prior])=>({
    note:{id,version,at},comparableMetric:prior===metric&&r.primaryMetric===metric
  }));
  if(ref&&!links.some(x=>x.comparableMetric&&x.note.id===ref.id&&x.note.version===ref.version))conflict();
  const refs=links.filter(x=>x.comparableMetric).map(x=>x.note);
  const rows=refs.length?await readDecisionChanges(db,{company,id,scope,apps,refs}):[];
  const byNote=new Map(rows.map(({result})=>[result.note.id,result]));
  const items=links.map(({note,comparableMetric})=>{
    if(!comparableMetric)return {note,state:'metric_changed',signals:[]};
    const result=byNote.get(note.id),c=result?.comparison;
    if(!result||result.note.version!==note.version||result.demandVersion!==r.demandVersion||
      c.segment!==r.segment||c.latest.id!==receipt)conflict();
    return {note,state:c.state,signals:decisionReviewSignals(result),originalAt:c.original.generatedAt,
      extended:c.extended,gapCount:c.gaps.length};
  });
  let selection=null;
  if(ref){
    const {note,comparison,intermediate}=byNote.get(ref.id);
    selection={note,comparison,...(intermediate?{intermediate}:{})};
    if(notes){
      const [text]=await sharedMemory(ctx,id,{base:scope,version:r.demandVersion,segment:r.segment},ref);
      if(text?.kind!=='decision'||text.segment!==r.segment||text.analysisReceipt!==comparison.original.id)conflict();
      selection.text=text.text;
    }
  }
  if(refs.length){
    const end=await index();
    if(end.stamp!==stamp||end.r.links!==r.links)conflict();
  }
  return {schemaVersion:1,view:'question-decisions',scope:'current_shared',requiresHumanDecision:true,
    company,demandId:id,demandVersion:r.demandVersion,segment:r.segment,method:r.did?'did':'ordinary',
    receipt,key,receiptStatus:r.receiptStatus,generatedAt:r.generatedAt,dataThrough:r.dataThrough,revision:stamp,
    state:r.did?'unsupported_method':r.total?'linked':'no_links',
    page,pageSize,total:r.total,next:page*pageSize<r.total?page+1:null,items,selection};
}

// Display the exact canonical dimensions already compared, not raw receipts,
// SID lists, job references or arbitrary new fields from a future adapter.
function changedDimensions(r,c){
  if(!c.differences.length)return [];
  const keys=Object.keys(analysisShape('p').dimensions);
  const before=JSON.parse(r.priorScope),after=JSON.parse(r.pScope);
  const unpack=x=>typeof x==='string'?JSON.parse(x):x;
  const value=(key,data,metrics)=>{
    if(key==='metrics')return JSON.parse(metrics).map(unpack);
    const v=data[keys.indexOf(key)];
    return ['excludedDates','placements','armIds'].includes(key)?unpack(v):v;
  };
  return c.differences.filter(k=>['skillVersion','provider','startDate','endDate','aggregation','excludedDates',
    'placements','armIds','metrics'].includes(k)).map(key=>({key,
      before:value(key,before,r.priorMetrics),after:value(key,after,r.pMetrics)}));
}

// The company runner has its own opt-in and checkpoint. No personal events,
// inbox state or user identity. A note with its own watch remains on that path.
// Resolve the exact current note and original source *before* looking for
// subsequent attempts. Group per question, not per project or per decision.
export async function readDecisionFollowup(ctx,{id,scope,scopeFor,page,revision,ifRevision,conflict}){
  const {company,service,apps,db}=ctx,pageSize=8,ids=id?[id]:service.demandIds;
  const audience=await agentDigest(['decision-followup-v1',company,revisionAudience(ctx),id]);
  const query=db.prepare(`WITH visible AS MATERIALIZED (
      SELECT d.record_id demand,d.record_version demandVersion,d.payload->>'$.title' title,
        d.payload->>'$.analysisMetric' metric,${reviewFence(company).segment} segment
      ${scope.sql} AND d.record_id IN (SELECT value FROM json_each(?)) AND d.payload->>'$.state'='实验中'
    ), linked AS MATERIALIZED (
      SELECT v.demand,m.seq,m.thread,m.revision,m.payload->>'$.text' decisionText,
        ${decisionNextText},p.company,p.fingerprint,p.segment,
        p.seq origin,p.payload->>'$.primaryMetric' originalMetric,${analysisTopic('p')} topic
      FROM visible v CROSS JOIN project_memory m ON m.company=? AND m.demand=CAST(v.demand AS INTEGER)
        AND m.payload->>'$.segment'=v.segment AND ${memoryCurrent} AND ${linkedDecision} AND ${decisionWatchable(company)}
      CROSS JOIN project_analysis p INDEXED BY project_analysis_receipt ON p.company=m.company AND p.demand=v.demand
        AND p.receipt=m.payload->>'$.analysisReceipt' AND p.superseded=0 AND p.payload IS NOT NULL AND p.segment=v.segment
        AND json_type(p.payload,'$.scope.did') IS NULL AND ${analysisSourceSet}
    ), attempts AS MATERIALIZED (
      SELECT p.demand,p.fingerprint,${analysisTopic('p')} topic,count(*) n,max(p.seq) high
      FROM (SELECT DISTINCT company,demand,segment FROM linked) l
      CROSS JOIN project_analysis p INDEXED BY project_analysis_recent ON p.company=l.company AND p.demand=l.demand
        AND p.segment=l.segment AND p.superseded=0 AND p.payload IS NOT NULL
      GROUP BY p.demand,p.fingerprint,topic
    ), candidates AS (
      SELECT l.*,a.n,a.high FROM linked l JOIN attempts a USING(demand,fingerprint,topic) WHERE a.high>l.origin
    )
    SELECT v.*,c.seq,c.thread,c.revision,c.decisionText,c.nextText,c.topic,c.originalMetric,c.n,c.high,
      (SELECT markdown FROM company_profiles WHERE id=?) profile
    FROM visible v LEFT JOIN candidates c USING(demand) ORDER BY v.demand,c.seq DESC`);
  const args=[...scope.args,JSON.stringify(ids),company,JSON.stringify(analysisGrants(apps,ids)),company,company];
  async function index(){
    const {results}=await query.bind(...args).all();
    const projects=new Map(),rows=[];
    for(const r of results){
      if(!projects.has(r.demand))projects.set(r.demand,[r.demandVersion,r.segment,reviewMetric({analysisMetric:r.metric},r.profile)]);
      if(r.seq&&acceptsChanges(r))rows.push(r);
    }
    const stamp=await agentDigest([audience,[...projects],rows.map(r=>[r.seq,r.high,r.n])]);
    return {rows,projects,stamp};
  }
  const {rows,projects,stamp}=await index();
  const header={schemaVersion:1,view:'decision-followup',scope:'current_shared_standalone',method:'ordinary',
    requiresHumanDecision:true,company,audience,revision:stamp,projects:projects.size,total:rows.length};
  // Rebuild the authorized index even on a quiet poll. No client-held
  // snapshot may confer read access or hide a late intervening receipt.
  if(ifRevision===stamp)return {...header,notModified:true};
  const start=(page-1)*pageSize,slice=rows.slice(start,start+pageSize);
  if(revision&&revision!==stamp||page>1&&!slice.length)conflict();
  const items=[];
  let metricChanged=0;
  for(const demand of new Set(slice.map(r=>r.demand))){
    const metric=projects.get(demand)[2],selected=slice.filter(r=>r.demand===demand);
    const group=selected.filter(r=>r.originalMetric===metric);
    metricChanged+=selected.length-group.length;
    if(!group.length)continue;
    const refs=group.map(r=>({id:r.thread,version:r.revision}));
    const found=await readDecisionChanges(db,{company,id:demand,scope:scopeFor(demand),apps,refs,showScope:true});
    const notes=new Map(found.map(row=>[row.result.note.id,row]));
    for(const r of group){
      const {result,scopeChanges}=notes.get(r.thread)||{};
      if(result?.note.version!==r.revision||result.demandVersion!==r.demandVersion||result.comparison.segment!==r.segment)conflict();
      if(result.comparison.differences.includes('primaryMetric')){metricChanged++;continue;}
      const signals=decisionReviewSignals(result);
      if(!signals.length)continue;
      const {note,comparison,intermediate}=result;
      items.push({demandId:demand,title:r.title,demandVersion:r.demandVersion,segment:r.segment,
        key:await analysisQuestionKey(company,demand,r.topic),note,signals,comparison,scopeChanges,
        ...(intermediate?{intermediate}:{})});
    }
  }
  if(slice.length&&(await index()).stamp!==stamp)conflict();
  return {...header,page,pageSize,checked:slice.length,metricChanged,next:start+pageSize<rows.length?page+1:null,items};
}
