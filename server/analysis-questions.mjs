import '../dist/brief-metrics.js';
import {compareLeadSources,readLeadChecks} from './lead-comparison.mjs';
import {revisionAudience} from './project-revisions.mjs';
import {leadPlanSQL,leadReview} from './lead-review.mjs';
// A question is scoped to one grant, segment, method and explicit question
// (or Skill only for old v1 records). All aliases below are internal constants.
export const analysisTopic=p=>`json_array(${p}.connector,${p}.generation,${p}.segment,
  json_extract(${p}.payload,'$.skill.id'),CASE WHEN json_type(${p}.payload,'$.scope.did')='object'
    THEN 'did/'||coalesce(json_extract(${p}.payload,'$.question.id'),'') ELSE json_extract(${p}.payload,'$.question.id') END)`;
export const analysisIsLatest=`p.superseded=0 AND NOT EXISTS(
  SELECT 1 FROM project_analysis newer WHERE newer.company=p.company AND newer.demand=p.demand
    AND newer.superseded=0 AND newer.payload IS NOT NULL
    AND (newer.generated_at,newer.seq)>(p.generated_at,p.seq)
    AND newer.connector=p.connector AND newer.fingerprint=p.fingerprint
    AND ${analysisTopic('newer')}=${analysisTopic('p')})`;
export async function questionIdentity(digest,company,demand,topic,{question:q,skill}){
  const question=q?{...q,origin:'explicit'}:{id:skill.id,label:skill.id,origin:'skill'};
  return {key:await digest(['analysis-question-v1',company,demand,topic]),question};
}

const activeAnalysisApp=a=>a.enabled&&a.actions.includes('analysis.submit');
export function analysisGrants(apps,ids){
  return apps.filter(activeAnalysisApp).flatMap(a=>
    (ids?ids.filter(id=>a.demandIds.includes(id)):a.demandIds).map(id=>[a.id,a.generation,id,a.fingerprint]));
}
export function agentSourceGuard(company,app){
  return app?{sql:' AND EXISTS(SELECT 1 FROM agent_connectors WHERE company=? AND connector=? AND generation=? AND enabled=1 AND fingerprint=?)',
    args:[company,app.id,app.generation,app.fingerprint]}:{sql:'',args:[]};
}
// The caller supplies project scope and user authorization in the same SQL
// statement. Neither a receipt nor a journal entry confers access to analysis.
export const analysisSource=`EXISTS(SELECT 1 FROM json_each(?) g JOIN agent_connectors c
  ON c.company=p.company AND c.connector=p.connector AND c.generation=p.generation AND c.fingerprint=p.fingerprint AND c.enabled=1
  WHERE p.connector=json_extract(g.value,'$[0]') AND p.generation=json_extract(g.value,'$[1]')
    AND p.demand=json_extract(g.value,'$[2]') AND p.fingerprint=json_extract(g.value,'$[3]'))`;
// The same four grant fields as analysisSource plus the tenant. Build the
// membership set once per statement and re-check current connector grants
// inside SQLite. No authorization is cached across requests.
export const analysisSourceSet=`(p.company,p.connector,p.generation,p.demand,p.fingerprint) IN (
      SELECT a.company,a.connector,a.generation,g.value->>2,a.fingerprint
      FROM json_each(?) g JOIN agent_connectors a ON a.company=? AND a.enabled=1
        AND a.connector=g.value->>0 AND a.generation=g.value->>1 AND a.fingerprint=g.value->>3)`;
export function analysisCaptureGuard(apps,company,id,segment,receipt){
  return {sql:` AND json_extract(d.payload,'$.state')='实验中'
    AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
    AND EXISTS(SELECT 1 FROM project_analysis p WHERE p.company=? AND p.demand=d.record_id
      AND p.segment=? AND p.receipt=? AND p.payload IS NOT NULL AND json_type(p.payload,'$.scope.did') IS NULL AND ${analysisIsLatest} AND ${analysisSource})`,
    args:[company,segment,receipt,JSON.stringify(analysisGrants(apps,[String(id)]))]};
}
// A service with both grants gets only a join key for an exact receipt. Never
// include the analysis itself in general project context or model excerpts.
export function analysisMemoryProjection(ctx,id){
  if(!ctx.service.actions.includes('project.analysis.read'))return {sql:'',args:[]};
  return {sql:`,(SELECT p.receipt FROM project_analysis p WHERE json_extract(m.payload,'$.analysisReceipt') IS NOT NULL
    AND p.company=m.company AND p.demand=CAST(m.demand AS TEXT) AND p.receipt=json_extract(m.payload,'$.analysisReceipt')
    AND p.payload IS NOT NULL AND ${analysisSource} LIMIT 1) analysisReceipt`,
    args:[JSON.stringify(analysisGrants(ctx.apps,[id]))]};
}

// Normalize once for both the question list and a decision made on a
// particular receipt. Aliases are internal SQL constants.
export function analysisShape(alias){
  // Order within these sets is immaterial. Covered days, job and delivery time are
  // properties of the attempt, not of the requested scope. An unrelated title
  // edit changes the write fence but does not retire an already received result.
  const sorted=key=>`(SELECT json_group_array(value) FROM
    (SELECT value FROM json_each(${alias}.payload,'$.scope.${key}') ORDER BY value))`;
  const dimensions={
    primaryMetric:`json_extract(${alias}.payload,'$.primaryMetric')`,
    skillVersion:`json_extract(${alias}.payload,'$.skill.version')`,
    provider:`json_extract(${alias}.payload,'$.provenance.provider')`,
    startDate:`json_extract(${alias}.payload,'$.scope.startDate')`,
    endDate:`json_extract(${alias}.payload,'$.scope.endDate')`,
    aggregation:`json_extract(${alias}.payload,'$.scope.aggregation')`,
    excludedDates:sorted('excludedDates'),placements:sorted('placements'),armIds:sorted('armIds'),
    baseline:`json_extract(${alias}.payload,'$.scope.did.startDate','$.scope.did.baselineEnd','$.scope.did.intervention')`,
    baselineExcluded:sorted('did.excludedDates')
  };
  const scope=`json_array(${Object.values(dimensions).join(',')})`;
  // Pending and no_data have no metric definitions. Do not match a previous
  // number to a different reported key or unit when both attempts have facts.
  const measures=`(SELECT nullif(json_group_array(metric),'[]') FROM (
    SELECT json_extract(f.value,'$.key','$.unit','$.basis') metric FROM json_each(${alias}.payload,'$.facts') f
    WHERE json_extract(f.value,'$.aggregation') IS NULL
      OR json_extract(f.value,'$.aggregation')=json_extract(${alias}.payload,'$.scope.aggregation')
    ORDER BY metric))`;

  // "ready" means usable as a numeric reference, never approval or causality.
  const status=`CASE WHEN json_extract(${alias}.payload,'$.provenance.coverage')<>'complete'
      THEN json_extract(${alias}.payload,'$.provenance.coverage')
    WHEN EXISTS(SELECT 1 FROM json_each(${alias}.payload,'$.qualityChecks') q WHERE json_extract(q.value,'$.status')<>'ok')
      OR EXISTS(SELECT 1 FROM json_each(${alias}.payload,'$.leadDays') d
        WHERE d.value->>'$.unlinked' IS NOT 0 OR d.value->>'$.duplicates' IS NOT 0 OR d.value->>'$.conflicts' IS NOT 0)
      OR EXISTS(SELECT 1 FROM json_each(${alias}.payload,'$.facts') f,json_each(f.value,'$.values') v WHERE v.type='null')
      OR EXISTS(SELECT 1 FROM json_each(${alias}.payload,'$.facts') f,json_each(f.value,'$.before') v WHERE v.type='null')
      THEN 'needs_review' ELSE 'ready' END`;
  return {dimensions,scope,measures,status};
}

const scopeKeys=Object.keys(analysisShape('p').dimensions);
export function analysisDifferences(found,wanted,metrics,requested){
  const a=JSON.parse(found),b=JSON.parse(wanted);
  const differences=scopeKeys.filter((_,i)=>JSON.stringify(a[i])!==JSON.stringify(b[i]));
  if(requested!==null&&metrics!==requested)differences.push('metrics');
  return differences;
}

// The immutable analysis receipts are the source of truth. Rank within a question
// before paginating. A later attempt with a gap must never inherit older numbers.
// Window means come from the authorized source. Only deterministic, paired
// differences are derived here. Cap the Cartesian product, not the input rows.
function didProjection(a,facts){
  if(!a.scope.did)return {};
  const {arms,provenance}=a,pairs=[];
  const controls=arms.filter(x=>x.role==='control'),tests=arms.filter(x=>x.role==='treatment');
  const total=controls.length*tests.length*facts.length;
  if(provenance.coverage==='complete'){
    outer:for(const f of facts)for(const t of tests)for(const c of controls){
      if(pairs.length>=32)break outer;
      const contrast=globalThis.FlowExperimentCore.didContrast(f.before[c.id],f.before[t.id],f.values[c.id],f.values[t.id]);
      pairs.push({key:f.key,aggregation:f.aggregation||a.scope.aggregation,control:c.id,treatment:t.id,
        reference:contrast?.reference??null,effect:contrast?.effect??null,
        relativePct:contrast?.reference>0&&Number.isFinite(100*contrast.effect/contrast.reference)?100*contrast.effect/contrast.reference:null});
    }
  }
  return {didComparison:{pairs,total,complete:provenance.coverage==='complete'}};
}
export function projectAnalysisReader({agentReply,agentMissing,agentConflict,agentId,agentDigest,scoped,query,options,bad,denied}){
  const topic=analysisTopic('p');
  const {scope,measures,status}=analysisShape('p');
  const comparable='signature=expected AND (requested IS NULL OR metrics=requested)';
  function record(r,brief=false,now=Date.now()){
    const a={...JSON.parse(r.payload),id:r.receipt,demandVersion:r.record_version,historical:!!r.superseded};
    delete a.leadPathStamp;
    if(r.topic||r.current_attempt!=null){
      const current=!a.historical&&r.current_attempt!==0;
      const guard=current&&r.lead_guard?JSON.parse(r.lead_guard):null;
      const review=leadReview(a,{guard,current,brief,now});
      if(review)a.leadReview=review;
    }
    if(!brief&&a.scope.did)Object.assign(a,didProjection(a,a.facts));
    return a;
  }

  function questions(brief,selected=false){
    // Rank the same directory in both modes. Selection requires exactly one
    // authorized receipt. Resolve older references for visible heads only.
    const filter=selected?'h.topic=(SELECT min(topic) FROM ranked WHERE receipt=? HAVING count(*)=1)':'h.place>? AND h.place<=?';
    const heads=`ranked AS MATERIALIZED (
      SELECT *,row_number() OVER timeline pos,count(*) OVER timeline attemptCount
      FROM allowed WINDOW timeline AS (PARTITION BY demand,topic ORDER BY generated_at DESC,seq DESC
        ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
    ), heads AS (
      SELECT *,row_number() OVER (PARTITION BY demand ORDER BY generated_at DESC,seq DESC) place,
        count(*) OVER (PARTITION BY demand) total FROM ranked WHERE pos=1
    ), page AS MATERIALIZED (
      SELECT h.*,${status} status FROM heads h JOIN project_analysis p ON p.seq=h.seq
      WHERE ${filter}
    )`;
    if(brief)return heads+', listing AS (SELECT * FROM page)';
    return heads+`, missing AS MATERIALIZED (
      SELECT h.demand,h.topic,h.seq,${scope} expected,${measures} requested FROM page h JOIN project_analysis p ON p.seq=h.seq
      WHERE h.status<>'ready' AND h.attemptCount>1
    ), earlier AS MATERIALIZED (
      SELECT m.seq head,r.seq,r.receipt,r.generated_at,m.expected,m.requested,
        ${scope} signature,${measures} metrics FROM missing m
      JOIN ranked r ON r.demand=m.demand AND r.topic=m.topic AND r.pos>1
      CROSS JOIN project_analysis p ON p.seq=r.seq WHERE (${status})='ready'
    ), refs AS (
      SELECT *,row_number() OVER (PARTITION BY head ORDER BY (${comparable}) DESC,generated_at DESC,seq DESC) choice FROM earlier
    ), listing AS (
      SELECT h.*,ref.signature,ref.expected,ref.metrics,ref.requested,ref.receipt referenceId,ref.generated_at referenceTime
      FROM page h LEFT JOIN refs ref ON ref.head=h.seq AND ref.choice=1
    )`;
  }

  function records(batch,focus,receipt){
    const filter=focus?`AND a.superseded=0 AND ${topic}=(SELECT ${topic} FROM allowed k JOIN project_analysis p ON p.seq=k.seq
        WHERE k.receipt=? AND k.superseded=0)`:receipt?'AND a.receipt=?':'';
    return `ordered AS (
      SELECT a.*,row_number() OVER (PARTITION BY a.demand ORDER BY a.superseded,a.generated_at DESC,a.seq DESC) place
      FROM allowed a ${focus?'JOIN project_analysis p ON p.seq=a.seq':''} WHERE 1 ${filter}
    ), listing AS (SELECT * FROM ordered WHERE ${batch?'place=1':'place>? AND place<=?'})`;
  }

  async function identity(company,r,latestAttempt){
    return {...await questionIdentity(agentDigest,company,r.demand,r.topic,latestAttempt),
      demandId:r.demand,status:r.status,attemptCount:r.attemptCount};
  }

  async function card(company,r,brief,order){
    const latestAttempt=record(r,brief),item=await identity(company,r,latestAttempt);
    if(brief){
      const {id,demandId,demandVersion,segment,generatedAt,receivedAt,skill,sourceLabel,scope,provenance,
        eligibleDays,coveredDays,arms,qualityChecks,limitations}=latestAttempt;
      // Rank only after the grant and current-receipt checks. Return at most
      // one primary fact, even if the viewer requests every display slot.
      const {lead,validCpa}=globalThis.FlowBriefMetrics.select(latestAttempt,order);
      return {...item,latestAttempt:{id,demandId,demandVersion,segment,generatedAt,receivedAt,skill,sourceLabel,scope,
        provenance:{provider:provenance.provider,coverage:provenance.coverage,dataThrough:provenance.dataThrough},
        eligibleDays,coveredDays,arms,qualityChecks,limitations,
        ...(latestAttempt.baseline?{baseline:latestAttempt.baseline,...didProjection(latestAttempt,lead?[lead]:[])}:{}),
        ...(latestAttempt.leadReview?{leadReview:latestAttempt.leadReview}:{}),
        ...(validCpa?{validCpa}:{}),facts:lead?[lead]:[]}};
    }
    const result={...item,latestAttempt,latestValidResult:null,otherScopeResult:null};
    if(r.status==='ready')result.latestValidResult={id:r.receipt,generatedAt:r.generated_at};
    else if(r.referenceId){
      const differences=analysisDifferences(r.signature,r.expected,r.metrics,r.requested);
      const ref={id:r.referenceId,generatedAt:r.referenceTime};
      if(differences.length)result.otherScopeResult={...ref,differences};
      else result.latestValidResult=ref;
    }
    return result;
  }

  // Inspect one latest receipt per authorized topic, *before* removing healthy
  // questions. Counts describe the inspected slice. A client may only combine
  // slices if the project, grants, guards, local day and receipts still match.
  async function attentionPage(ctx,params,out,ids,access,args,offset,size){
    const expected=params.get('revision'),now=Date.now(),{company,page}=out;
    if(expected!==null&&!/^[0-9a-f]{64}$/.test(expected)||page>1&&!expected)bad();
    const verify=params.has('verify');
    if(verify&&(params.get('verify')!=='1'||!expected||page!==1))bad();
    // Check the same immutable sequence and grants without ranking, reading or
    // sending the individual receipts a second time. Ranking preserves row count.
    const listing=verify?'SELECT * FROM snapshot ORDER BY demand':`SELECT s.*,l.seq,l.receipt,l.topic,l.status,l.attemptCount,p.payload
      FROM snapshot s LEFT JOIN listing l ON l.demand=s.demand
      LEFT JOIN project_analysis p ON p.seq=l.seq ORDER BY s.demand,l.place`;
    const rows=await query(ctx,`${access}, ${verify?'':questions(true)+','} totals AS (
      SELECT demand,max(seq) high,count(*) attempts FROM ${verify?'allowed':'ranked'} GROUP BY demand
    ), snapshot AS MATERIALIZED (
      SELECT p.*${leadPlanSQL(ctx)},
        (SELECT count(*) FROM grants WHERE record_id=p.demand) sources,
        ${verify?'':'(SELECT count(*) FROM heads WHERE demand=p.demand) total,'}
        (SELECT json_group_array(json_array(connector,generation)) FROM (
          SELECT connector,generation FROM grants WHERE record_id=p.demand ORDER BY connector,generation
        )) producers,
        t.high,coalesce(t.attempts,0) attempts
      FROM (SELECT record_id demand,record_version,segment,? company FROM visible) p
      LEFT JOIN totals t ON t.demand=p.demand
    ) ${listing}`,[...args,...(verify?[]:[offset,offset+size]),company]);
    const byProject=new Map(rows.map(r=>[r.demand,r]));
    // A service must still be able to read every requested project in this
    // statement. A partial reply could otherwise look like cleared risks.
    if(ctx.service&&ids.some(id=>!byProject.has(id)))agentMissing();
    const stamp=[...byProject.values()].map(r=>[r.demand,r.record_version,r.segment,r.producers,r.high,r.attempts,r.lead_guard]);
    const revision=await agentDigest(['attention-v1',company,ids,revisionAudience(ctx),stamp,Math.floor((now+28800000)/86400000)]);
    if(expected&&expected!==revision)agentConflict();
    if(verify)return agentReply({schemaVersion:1,company,page,view:'attention',projection:'verification',revision});
    const projects=Object.fromEntries([...byProject.values()].map(r=>[r.demand,{
      demandVersion:r.record_version,segment:r.segment,hasSource:r.sources>0,total:r.total,
      checked:0,review:0,wait:0,more:r.total>offset+size
    }]));
    const signals=await Promise.all(rows.filter(r=>r.seq!=null).map(async r=>{
      const project=projects[r.demand],a=record(r,true,now);
      project.checked++;
      const check=a.qualityChecks.find(q=>q.status!=='ok');
      const risk=r.status==='needs_review'||check||a.leadReview?.attention;
      if(!risk&&r.status==='ready')return;
      const kind=risk?'review':'wait';
      project[kind]++;
      // A question can cover less than the project review. Carry the exact
      // bounds, but no daily data, guard, job ID, SID or recommendation.
      const {startDate,endDate,excludedDates,placements,armIds,aggregation,did}=a.scope;
      const period={startDate,endDate,excludedDays:excludedDates?.length,placementCount:placements?.length,
        armCount:armIds?.length,aggregation};
      if(did)period.did={startDate:did.startDate,baselineEnd:did.baselineEnd,intervention:did.intervention,
        excludedDays:did.excludedDates?.length};
      return {...await identity(company,r,a),kind,receipt:a.id,method:did?'did':'ordinary',period,
        generatedAt:a.generatedAt,receivedAt:a.receivedAt,sourceLabel:a.sourceLabel,
        eligibleDays:a.eligibleDays,coveredDays:a.coveredDays,dataThrough:a.provenance.dataThrough,
        ...(a.baseline?{baseline:a.baseline}:{}),...(check?{check}:{}),
        ...(a.leadReview?.attention?{summary:a.leadReview.summary}:{})};
    }));
    const more=Object.values(projects).some(v=>v.more);
    return agentReply({...out,enabled:Object.values(projects).some(v=>v.hasSource),projection:'attention',
      revision,projects,items:signals.filter(Boolean),next:more?page+1:null});
  }

  return async function results(ctx,params){
    const view=params.get('view'),batch=params.has('ids'),attention=view==='attention',
      checks=view==='lead-checks',compare=checks||view==='lead-comparison',current=attention||compare,
      byQuestion=view==='questions'||current,history=view==='history',
      selected=view==='questions'&&!batch&&params.has('receipt');
    const {service,company}=ctx;
    if(service){
      // Old grants keep their single-project boundary. The separate, opt-in
      // permission is limited to the signal projection, never cards or history.
      const single=!batch&&(byQuestion||history)&&service.actions.includes('project.analysis.read');
      const index=attention&&service.actions.includes('project.attention.read');
      if(!single&&!index)denied();
    }else if(!ctx.actor?.managementRole)denied();
    if(view!==null&&!byQuestion&&!history||batch&&(history||compare))bad();
    // A draft can request additional pages for one project. Use exactly the
    // same disclosure limits as the four-item batch, with the normal page
    // revision so selections from different snapshots cannot be combined.
    const draftPage=params.has('projection');
    if(draftPage){
      if(service)denied();
      if(view!=='questions'||batch||selected||params.get('projection')!=='brief')bad();
    }
    const brief=view==='questions'&&(batch||draftPage);
    const order=params.get('metricOrder')?.split(',');
    if(order&&(!brief||!globalThis.FlowBriefMetrics.valid(order)))bad();
    const withIndex=checks&&params.has('withIndex');
    if(withIndex&&!service?.actions.includes('project.resume.read'))denied();
    const expanded=checks&&params.has('span');
    if(expanded&&!service)denied();
    const page=options(params,checks?['view','demandId','page','revision','withIndex','span']:
      compare?['view','demandId','question','receipts','exclude','start','through']:[...(view?['view']:[]),...(batch?['ids']:['demandId','page']),
      ...(draftPage?['projection']:[]),
      ...(attention?['page','revision']:[]),...(attention&&batch&&service?['verify']:[]),
      ...(order?['metricOrder']:[]),...(history?['focus','receipt']:selected?['receipt']:[])]);
    if(withIndex&&(params.get('withIndex')!=='1'||page!==1))bad();
    if(expanded&&(params.get('span')!=='4'||withIndex))bad();
    const ids=batch?params.get('ids').split(','):[params.get('demandId')];
    if(!ids.length||ids.length>20||!ids.every(agentId)||new Set(ids).size!==ids.length)bad();
    const focus=params.get('focus'),receipt=params.get('receipt');
    if(focus&&receipt||receipt&&page!==1||[focus,receipt].some(id=>id!==null&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)))bad();
    if(service&&batch&&ids.some(id=>!service.demandIds.includes(id)))agentMissing();
    const base=scoped(ctx,batch?undefined:ids[0]);
    const grants=analysisGrants(ctx.apps,ids);
    const out={schemaVersion:1,enabled:view?!!grants.length:ctx.apps.some(activeAnalysisApp),items:[],next:null};
    if(view)Object.assign(out,{company,page,view});
    // Bound the number of full payloads examined in one attention response.
    // The legacy brief still returns the most recent four questions only.
    const size=attention?Math.min(24,Math.floor(160/ids.length)):byQuestion?(batch?4:8):10,offset=(page-1)*size;
    const limits=selected||(batch&&!byQuestion)?[]:[offset,offset+size+(byQuestion?0:1)];
    // Receipts are immutable and seq only grows. Fingerprint each visible
    // producer's active set in this same statement, including late arrivals.
    // Never expose a global sequence, grant list or receipt as a page token.
    const paged=byQuestion&&!batch&&!current&&!selected;
    const stamp=paged?`,(SELECT count(*) FROM heads) question_total,
      (SELECT json_group_array(json_array(connector,generation,high,n)) FROM (
        SELECT connector,generation,max(seq) high,count(*) n FROM ranked
        GROUP BY connector,generation ORDER BY connector,generation
      )) question_set`:'';
    // Both the reader's grant and each producer's current grant are checked in
    // the statement that reads payloads. A service never reads a past grant.
    const access=`WITH visible AS MATERIALIZED (
      SELECT d.record_id,d.record_version${current?",1+coalesce(json_array_length(d.payload,'$.segmentHistory'),0) segment":''}
      ${compare?",coalesce(d.payload->>'$.trackingPlacements',d.payload->>'$.placements','[]') places":''}
      ${base.sql} AND d.record_id IN (SELECT value FROM json_each(?))${current?" AND d.payload->>'$.state'='实验中'":''}
    ), grants AS MATERIALIZED (
      SELECT c.company,c.connector,c.generation,c.fingerprint,v.record_id${current?',v.segment':''}
      FROM json_each(?) j JOIN visible v ON v.record_id=json_extract(j.value,'$[2]')
      JOIN agent_connectors c ON c.company=? AND c.connector=json_extract(j.value,'$[0]')
        AND c.generation=json_extract(j.value,'$[1]') AND c.fingerprint=json_extract(j.value,'$[3]') AND c.enabled=1
    ), allowed AS (
      SELECT p.seq,p.demand,p.receipt,p.superseded,p.generated_at${byQuestion?','+topic+' topic':''}${paged?',p.connector,p.generation':''}
      ${checks?",(json_type(p.payload,'$.leadDays') IS 'array' OR json_type(p.payload,'$.leadPathStamp') IS 'text') eligible":''}
      -- Start with distinct visible projects even when many providers have
      -- grants. Keep SQLite from scanning all companies or re-reading a
      -- project's receipt history once per provider.
      FROM (SELECT DISTINCT company,record_id FROM grants) requested
      CROSS JOIN project_analysis p INDEXED BY project_analysis_recent
        ON p.company=requested.company AND p.demand=requested.record_id
      CROSS JOIN grants g ON p.company=g.company AND p.demand=g.record_id AND p.connector=g.connector
        AND p.fingerprint=g.fingerprint AND (${service?'':'p.superseded=1 OR '}p.generation=g.generation)
      WHERE p.payload IS NOT NULL ${byQuestion||batch?'AND p.superseded=0':''}${current?' AND p.segment=g.segment':''}
    )`;
    const accessArgs=[...base.args,JSON.stringify(ids),JSON.stringify(grants),company];
    if(compare){
      const read=checks?readLeadChecks:compareLeadSources;
      return agentReply(await read(ctx.db,{company,apps:ctx.apps,id:ids[0],params,access,args:accessArgs,status,
        page,withIndex,expanded,audience:revisionAudience(ctx),priorStatus:checks?analysisShape('prior').status:null,
        bad,conflict:agentConflict,missing:agentMissing}));
    }
    if(attention)return attentionPage(ctx,params,out,ids,access,accessArgs,offset,size);
    // Only the person allowed to manage these connectors may learn about a
    // stopped source. An empty list, missing registration or stale grant is
    // inconclusive. Check the entire configured set and prior project evidence
    // in the same authorized read, never projecting a retired payload.
    const sources=paged&&!service&&!draftPage&&ctx.actor.workAssistant===true&&
      ctx.actor.managementRole===globalThis.FlowTeam.superRole&&!grants.length?
      ctx.apps.filter(a=>a.actions.includes('analysis.submit')&&a.demandIds.includes(ids[0])):[];
    const checkDisabled=sources.length&&sources.every(a=>a.generation);
    const disabled=checkDisabled?`,(SELECT count(*)=? AND max(EXISTS(
      SELECT 1 FROM project_analysis old WHERE old.company=c.company AND old.connector=c.connector
        AND old.demand=v.record_id AND old.fingerprint=c.fingerprint AND old.payload IS NOT NULL))
      FROM json_each(?) entry JOIN agent_connectors c ON c.company=? AND c.enabled=0
        AND c.connector=entry.value->>0 AND c.generation=entry.value->>1 AND c.fingerprint=entry.value->>2) disabled`:'';
    const rows=await query(ctx,`${access}, ${byQuestion?questions(brief,selected):records(batch,focus,receipt)}
    SELECT l.*,v.record_version,p.payload${stamp}${disabled}${byQuestion||history?leadPlanSQL(ctx):''}${history?','+status+' status,('+analysisIsLatest+') current_attempt':''} FROM visible v LEFT JOIN listing l ON l.demand=v.record_id
      LEFT JOIN project_analysis p ON p.seq=l.seq
      ORDER BY ${batch?'l.generated_at DESC,l.seq DESC':'l.place'}`,
    [...accessArgs,...((focus||receipt)?[focus||receipt]:[]),...limits,
      ...(checkDisabled?[sources.length,JSON.stringify(sources.map(a=>[a.id,a.generation,a.fingerprint])),company]:[])]);
    if(rows[0]?.disabled)out.sourceState='disabled';
    const items=rows.filter(r=>r.seq!=null);
    if(service&&!rows.length||(focus||receipt)&&!items.length)agentMissing();
    if(byQuestion){
      if(selected){
        // Never redirect an old reminder to a newer attempt, or turn its
        // position into an assertion that earlier questions were inspected.
        const [head]=items;
        if(items.length!==1||head.receipt!==receipt)agentConflict();
        out.selection={position:head.place,total:head.total,demandVersion:head.record_version};
      }else out.totals=Object.fromEntries(items.map(r=>[r.demand,r.total]));
      if(!brief&&ctx.reviewDelivery)out.reviewEnabled=await ctx.reviewDelivery();
      out.projection=selected?'selection':brief?'brief':'questions';
      if(paged&&rows.length){
        const {record_version,question_set,question_total}=rows[0];
        out.range={revision:await agentDigest(['analysis-pages-v1',company,ids[0],record_version,question_set]),
          first:items.length?offset+1:0,last:items.length?offset+items.length:0,total:question_total};
      }
      out.items=await Promise.all(items.map(r=>card(company,r,brief,order)));
      if(paged&&items[0]?.total>offset+size)out.next=page+1;
    }else{
      if(!batch&&items.length>size){items.pop();out.next=page+1;}
      out.items=items.map(r=>history?{...record(r),status:r.status,currentAttempt:!!r.current_attempt}:record(r));
    }
    return agentReply(out);
  };
}
