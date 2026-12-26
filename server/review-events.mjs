import {accountGrants,companyManager} from './team-access.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {agentReadable,agentSources} from './agent.mjs';
import {decisionCandidate,decisionEventQuery,decisionEventFields,decisionComparison,readDecisionChanges,decisionHead} from './decision-review.mjs';
import {memoryCurrent,memoryWatchFields,memoryWatch} from './project-memory.mjs';
import {reviewCheckEvents} from './review-checks.mjs';
import {reviewDocument} from './review-draft.mjs';
import {readReview,reviewUnassigned,reviewFence} from './experiment-review.mjs';

export function reviewInterval(env){
  // Worker variables may carry a JSON number. Only an explicit zero
  // disables the scheduler, never a missing, empty or malformed value.
  const raw=env.FLOWDESK_REVIEW_INTERVAL_MS;
  if(raw==='0'||raw===0)return 0;
  const interval=typeof raw==='string'?Number(raw):raw;
  return Number.isSafeInteger(interval)&&interval>=1000&&interval<=86400000?interval:30000;
}

const reviewDate=ms=>new Date(ms+28800000).toISOString().slice(0,10);
const reviewOpen=`m.detached=0 AND m.private_to='' AND m.state='open' AND m.kind IN ('action','hypothesis')
  AND json_extract(m.payload,'$.watchKey') IS NOT NULL
  AND (m.payload->>'$.watchKey' NOT LIKE 'check:%' OR m.payload->>'$.watchCheck' IS NOT NULL)`;

// A stored author is a lookup key, not a credential. Never trust a previous
// role, a display name or the owner flag from a request that made the note.
async function reviewManager(db,env,company,principal){
  const [issuer,subject]=JSON.parse(principal);
  const runtime=env.DB===db?'sites':env.FLOWDESK_PROXY_KEY?'company-sso':'local';
  if(issuer!==runtime||typeof subject!=='string'||!subject)return;
  const owner=issuer==='local'?subject==='owner':subject===env.FLOWDESK_OWNER_SUBJECT;
  if(issuer==='local'&&!owner)return;
  const actor={issuer,subject,owner};
  const entries=owner?[]:await accountGrants(db,env,actor);
  const {manager}=companyManager(actor,entries,company);
  if(manager.managementRole&&visibilityPrincipal(manager)===principal)return manager;
}

export async function reviewDeliveryEnabled(db,env,company,actor){
  const principal=visibilityPrincipal(actor);
  return !!(principal&&actor.managementRole&&reviewInterval(env)&&await reviewManager(db,env,company,principal));
}

// Bound each pass by number of watches, not by the first screenful of
// projects. Process one measurement per project and principal in a batch.
export async function tickProjectReviews(db,env,now=Date.now()){
  const stats={examined:0,created:0,errors:0};
  if(!reviewInterval(env))return stats;
  const limit=env.DB===db?4:16;
  const {results:[{after_seq:cursor}]}=await db.prepare('SELECT after_seq FROM project_review_cursor WHERE id=1').all();
  const active=new Map();
  const fields=`m.seq,m.company,m.demand,m.actor,m.thread,m.revision,m.kind,m.payload->>'$.segment' segment,m.payload->>'$.watchCheck' verification`;
  const current=`${memoryCurrent} AND NOT EXISTS(SELECT 1 FROM project_review_events e WHERE e.memory_seq=m.seq)
    AND COALESCE(m.payload->>'$.origin.kind','') NOT IN ('document','agent')`;
  const linked=!!env.FLOWDESK_AGENT_CONNECTORS;
  // Spend at most half the pass on fresh observations. Read a bounded head
  // including retired hints; an old or ineligible hint gets no review slot.
  const {results:signals}=await db.prepare(`WITH head AS (
      SELECT signal,memory_seq,generation FROM project_review_signals ORDER BY signal LIMIT ?
    ) SELECT h.signal,h.generation,${fields} FROM head h
    LEFT JOIN project_memory m ON m.seq=h.memory_seq AND ${current}
      AND ((${reviewOpen})${linked?' OR ('+decisionCandidate+')':''}) ORDER BY h.signal`).bind(limit/2).all();
  const selected=new Map();
  for(const row of signals)if(row.seq!=null)selected.set(row.seq,row);
  const candidates=where=>`SELECT ${fields} FROM project_memory m WHERE m.seq>? AND ${where} AND ${current}`;
  const {results}=await db.prepare(`${candidates(reviewOpen)}
    ${linked?'UNION ALL '+candidates(decisionCandidate):''}
    ORDER BY seq LIMIT ?`).bind(cursor,...(linked?[cursor]:[]),limit+1).all();
  // Only advance the sweep past actually examined rows. A watch present
  // in both lanes must not be evaluated twice or cost two slots.
  let consumed=0;
  for(const row of results){
    if(selected.size===limit&&!selected.has(row.seq))break;
    selected.set(row.seq,row);
    consumed++;
  }
  const groups=new Map();
  for(const candidate of selected.values()){
    const key=JSON.stringify([candidate.company,candidate.demand,candidate.actor]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(candidate);
  }
  for(const batch of groups.values()){
    const {company,demand,actor:principal}=batch[0],id=String(demand);
    stats.examined+=batch.length;
    try{
      const actor=await reviewManager(db,env,company,principal);
      if(!actor)continue;
      const scope=agentReadable({actor,company},id);
      const {segment}=reviewFence(company);
      scope.sql+=` AND d.payload->>'$.state'='实验中' AND ${segment} IN (SELECT value FROM json_each(?))`;
      scope.args.push(JSON.stringify([...new Set(batch.map(c=>c.segment))]));
      const decisions=batch.filter(c=>c.kind==='decision'),watches=batch.filter(c=>c.kind!=='decision');
      if(decisions.length){
        try{
          if(!active.has(company))active.set(company,agentSources(db,env,company));
          const changes=await readDecisionChanges(db,{company,id,scope,principal,apps:await active.get(company),
            sequences:decisions.map(c=>c.seq)});
          const writes=changes.map(({result,seq,guard,pointers})=>{
            const evidence={schemaVersion:1,type:'analysis_change',segment:result.comparison.segment,demandVersion:result.demandVersion,...pointers};
            return db.prepare(`INSERT INTO project_review_events(memory_seq,event_id,created,evidence)
              SELECT ?,?,?,? WHERE EXISTS(SELECT 1 ${guard.sql})
              ON CONFLICT(memory_seq) DO NOTHING`).bind(seq,crypto.randomUUID(),new Date(now).toISOString(),
                JSON.stringify(evidence),...guard.args);
          });
          if(writes.length)for(const saved of await db.batch(writes))stats.created+=saved.meta.changes;
        }catch{stats.errors++;}
      }
      if(!watches.length)continue;
      if((env.FLOWDESK_REVIEW_CHECKS||watches.some(c=>c.verification))&&!active.has(company))active.set(company,agentSources(db,env,company));
      const apps=active.has(company)?await active.get(company).catch(()=>[]):[];
      const read=await readReview(db,{company,id,scope,principal,env,apps,now,sequences:watches.map(c=>c.seq)});
      if(!read?.result.active)continue;
      const {result:{coverage,checks,demandVersion,asOf},guard}=read,statements=[];
      for(const candidate of watches){
        const check=checks.find(c=>c.note.id===candidate.thread&&c.note.version===candidate.revision);
        if(check?.status!=='ready')continue;
        const fence=candidate.verification?read.checkFence:null;
        if(candidate.verification&&(!fence||check.verification?.state!=='passed'))continue;
        const evidence={schemaVersion:1,asOf,demandVersion,coverage,decision:check.decision,rule:check.rule,
          ...(read.draft?{draft:read.draft}:{}),
          ...(fence?{verification:check.verification}:{})};
        const unlinked=reviewUnassigned(company,id,candidate.thread);
        // The final fence is evaluated in the same DB statement as the
        // unique insert. No claim, side effects or read-modify-write lock.
        statements.push(db.prepare(`INSERT INTO project_review_events(memory_seq,event_id,created,evidence)
          SELECT m.seq,?,?,? FROM project_memory m
          WHERE m.seq=? AND m.actor=? AND ${reviewOpen} AND ${memoryCurrent}
            AND EXISTS(SELECT 1 ${guard.sql})
            AND ${unlinked.sql}${fence?.sql||''}
          ON CONFLICT(memory_seq) DO NOTHING`).bind(crypto.randomUUID(),new Date(now).toISOString(),
            JSON.stringify(evidence),candidate.seq,principal,...guard.args,...unlinked.args,...(fence?.args||[])));
      }
      if(statements.length)for(const saved of await db.batch(statements))stats.created+=saved.meta.changes;
    }catch{
      // A bad record must not starve another company. Do not log project material.
      stats.errors++;
    }
  }
  // A crash before this batch leaves the hints for the next worker. Even a
  // failed check rejoins the ordinary sweep instead of pinning the queue.
  const next=consumed<results.length?results[consumed-1].seq:0,progress=[];
  if(cursor!==next)progress.push(db.prepare('UPDATE project_review_cursor SET after_seq=? WHERE id=1 AND after_seq=?').bind(next,cursor));
  if(signals.length){
    const checked=JSON.stringify(signals.map(s=>[s.signal,s.generation]));
    progress.push(db.prepare(`DELETE FROM project_review_signals WHERE (signal,generation)
      IN (SELECT value->>0,value->>1 FROM json_each(?))`).bind(checked));
    // An update during this pass survives the acknowledgement. Give it
    // another turn after already queued work, keeping its generation.
    // Only rotate the exact old signal once, even under concurrent workers.
    progress.push(db.prepare(`INSERT INTO project_review_signals(memory_seq,generation)
      SELECT s.memory_seq,s.generation FROM json_each(?) j CROSS JOIN project_review_signals s
      WHERE s.signal=j.value->>0 AND s.generation>j.value->>1 ORDER BY s.signal
      ON CONFLICT(memory_seq) DO UPDATE SET signal=excluded.signal`).bind(checked));
  }
  if(progress.length)await db.batch(progress);
  return stats;
}

// Personal receipt, separate from both a team's note and the experiment.
// Return the original evidence, not the latest values in its place.
export async function reviewEventsApi(request,db,env,company,actor){
  const send=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  const fail=(status,error)=>send({error},status);
  const principal=visibilityPrincipal(actor);
  if(!principal||!actor.managementRole||request.headers.get('sec-fetch-site')==='cross-site')return fail(403,'没有查看复核提醒的权限');
  const post=request.method==='POST';
  if(!post&&request.method!=='GET')return fail(405,'操作不支持');
  const params=new URL(request.url).searchParams,id=params.get('id'),before=params.get('before');
  const summary=params.has('summary'),draftId=params.get('draft');
  const invalid=()=>fail(400,'请核对项目、分页位置与提醒操作');
  if([...params.keys()].some(k=>!['view','company','id','before','summary','draft'].includes(k)||params.getAll(k).length!==1)||
    [id,before].some(v=>v!==null&&(!/^[1-9]\d{0,15}$/.test(v)||!Number.isSafeInteger(Number(v))))||post&&(id||before||summary)||
    draftId!==null&&(!id||post||summary||before||!/^[0-9a-f-]{36}$/.test(draftId))||
    summary&&!['1','projects'].includes(params.get('summary')))return invalid();
  const enabled=await reviewDeliveryEnabled(db,env,company,actor);
  if(!enabled)return post||draftId?fail(403,'当前账号未启用后台复核'):send({enabled:false,items:[],next:null});
  const stale=()=>fail(409,'提醒或依据已变化，请重新核对');
  let body;
  if(post){
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return fail(415,'请从工作台操作');
    try{body=await request.json();}catch{return invalid();}
    if(typeof body?.eventId!=='string'||!/^[a-f0-9-]{36}$/.test(body.eventId)||!Number.isSafeInteger(body.version)||body.version<1)return invalid();
    if(body.op==='acknowledge'){
      if(typeof body.receipt!=='string'||!/^[a-f0-9-]{36}$/.test(body.receipt)||Object.keys(body).length!==4)return invalid();
    }else if(!['ignore','snooze','restore'].includes(body.op)||Object.keys(body).length!==3)return invalid();
  }

  const {stamp,segment}=reviewFence(company),scope=agentReadable({company,actor},id);
  const scoped=company!=='default';
  // A broken or removed analysis connector must not disable day watches.
  const apps=env.FLOWDESK_AGENT_CONNECTORS?await agentSources(db,env,company).catch(()=>[]):[];
  const linked=decisionEventQuery(company,apps),verified=reviewCheckEvents(apps);
  const ack=body?.op==='acknowledge';
  if(ack&&!linked.join)return stale();
  const query=` FROM project_review_events e JOIN project_memory m ON m.seq=e.memory_seq
    JOIN (SELECT d.record_id,d.record_version,d.payload${scoped?',d.company_id':''} ${scope.sql}
      AND d.payload->>'$.state'='实验中') d ON d.record_id=CAST(m.demand AS TEXT)
    ${linked.join}
    WHERE m.company=? AND m.actor=? AND ${memoryCurrent}
      AND m.payload->>'$.segment'=${segment}
      AND NOT EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} f
        WHERE ${scoped?'f.company_id=m.company AND ':''}f.collection='feedback'
          AND f.payload->>'$.demandId'=m.demand AND f.payload->>'$.sourceMemory.id'=m.thread)
      AND ((${reviewOpen} AND (${verified.where}) AND (e.evidence->>'$.coverage.source'='workspace' OR EXISTS(
        SELECT 1 FROM experiment_runs r JOIN experiment_sources s ON s.company=r.company AND s.source=r.source
          WHERE r.company=m.company AND r.demand=d.record_id AND r.segment=m.payload->>'$.segment'
            AND r.version=e.evidence->>'$.coverage.versions[0]'))) OR (${linked.where}))
      ${summary?"AND (e.disposition='open' OR (e.disposition='snoozed' AND e.until_day<=date('now','+8 hours')))":''}
      ${ack?`AND m.kind='decision' AND ${decisionHead('receipt')}=?`:''}
      ${post||draftId?'AND e.event_id=?':before?'AND e.seq<?':''}`;
  const args=[...scope.args,company,principal,...verified.args,...linked.args,...(ack?[body.receipt]:[]),...(post||draftId?[draftId??body.eventId]:before?[Number(before)]:[])];
  // The directory needs only a count. Do not fetch note text, decisions
  // or evidence for its badge. Apply the same access and definition checks.
  const grouped=params.get('summary')==='projects';
  const detail=post?'e.event_id,e.version, '+stamp+' stamp,':summary?(grouped?'m.demand,m.kind,':''):`e.event_id,e.version,e.evidence,e.disposition,e.reviewed_receipt,e.until_day,e.created,e.handled_at,${draftId?stamp+' draftStamp,':''}
      m.demand,m.thread,m.revision,m.kind,m.payload->>'$.text' noteText,d.record_version demandVersion,
      (SELECT x.payload->>'$.text' FROM project_memory x
        WHERE x.company=m.company AND x.demand=m.demand AND x.actor=m.actor AND x.detached=0
          AND x.private_to='' AND x.state='open' AND x.kind='decision'
          AND x.thread=e.evidence->>'$.decision.id' AND x.revision=e.evidence->>'$.decision.version'
          AND NOT EXISTS(SELECT 1 FROM project_memory newer WHERE newer.company=x.company AND newer.demand=x.demand
            AND newer.thread=x.thread AND newer.revision>x.revision)) decision,`;
  const {results}=await db.prepare(`SELECT ${detail} e.seq,
      m.payload->>'$.watchKey' watchKey,m.payload->>'$.watchMetric' watchMetric,m.payload->>'$.watchSource' watchSource
      ${!summary&&!post?verified.fields:''}${linked.fields}${!summary&&!post&&linked.fields?', '+decisionEventFields:''}
      ${memoryWatchFields(company)} ${query}
    ORDER BY e.seq DESC LIMIT 51`).bind(...args).all();
  const at=Date.now(),today=reviewDate(at);
  const disposition=r=>r.reviewed_receipt?'reviewed':r.disposition==='snoozed'&&r.until_day<=today?'open':r.disposition;
  const items=[];
  const counts=new Map();
  let pending=0;
  for(const r of results.slice(0,50)){
    const binding=memoryWatch(r);
    if(r.decisionMetric&&r.decisionMetric!==binding.watchMetric)continue;
    if(globalThis.ProjectFocus.definitionChanged(r,{...binding,analysisMetric:binding.watchMetric}))continue;
    if(summary){
      pending++;
      if(grouped){
        const demandId=String(r.demand),c=counts.get(demandId)||{demandId,decisions:0,experiments:0};
        if(r.kind==='decision')c.decisions++;else c.experiments++;
        counts.set(demandId,c);
      }
      continue;
    }
    if(post){
      if(r.version!==body.version)return stale();
      const next={ignore:'ignored',snooze:'snoozed',restore:'open',acknowledge:'reviewed'}[body.op];
      const until=next==='snoozed'?reviewDate(at+86400000):null;
      const handledAt=new Date(at).toISOString(),reviewedReceipt=ack?body.receipt:null;
      // Keep 0033's three-state delivery check. A reviewed receipt distinguishes
      // explicit acknowledgement from dismissal while both stop delivery.
      const [updated]=await db.batch([db.prepare(`UPDATE project_review_events
        SET disposition=?,reviewed_receipt=?,until_day=?,handled_at=?,version=version+1
        WHERE event_id=? AND version=? AND EXISTS(SELECT 1 ${query} AND ${stamp}=?)`)
        .bind(ack?'ignored':next,reviewedReceipt,until,handledAt,body.eventId,body.version,...args,r.stamp)]);
      return updated.meta.changes===1?send({eventId:body.eventId,version:r.version+1,disposition:next,until,
        ...(r.decisionMetric?{handledAt,reviewedReceipt}:{})}):stale();
    }
    const {draft,...frozen}=JSON.parse(r.evidence);
    let evidence=frozen;
    const state=disposition(r);
    if(evidence.type==='analysis_change'){
      const {schemaVersion,type,segment,demandVersion}=evidence;
      evidence={schemaVersion,type,segment,demandVersion,comparison:decisionComparison(r),newer:!!r.newer,
        ...(evidence.headSeq?{intermediate:true}:{})};
    }
    // Preserve old receipts and their dispositions, but never repeat a
    // historical claim that only the day count was sufficient.
    const rule=evidence.type==='analysis_change'?null:globalThis.ProjectFocus.waitRule(r.noteText);
    const trusted=evidence.verification?.state==='passed'&&r.currentVerification&&globalThis.ProjectFocus.canVerify(rule);
    const recheck=evidence.type!=='analysis_change'&&(!rule||globalThis.ProjectFocus.needsContext(r.decision)||!!rule.manual!==!!trusted||rule.days!==evidence.rule?.days||
      !!rule.postOnly!==!!evidence.rule?.postOnly);
    const decision=r.decision?{...evidence.decision,text:r.decision.slice(0,180)}:null;
    items.push({eventId:r.event_id,demand:r.demand,demandVersion:r.demandVersion,created:r.created,version:r.version,
      ...(recheck?{recheckRequired:true}:{}),...(draft?{hasDraft:true,draftKey:draft.overviewKey}:{}),disposition:state,until:state==='snoozed'?r.until_day:null,handledAt:r.handled_at,
      ...(r.reviewed_receipt?{reviewedReceipt:r.reviewed_receipt}:{}),
      note:{id:r.thread,version:r.revision,kind:r.kind,text:recheck?r.noteText:r.noteText.slice(0,180),mine:true,personal:false},
      evidence:{...evidence,decision}});
    if(draftId&&draft){
      const event=items[0];
      const read=await readReview(db,{company,id,scope,principal,env,apps,now:at,thread:r.thread,prepare:true});
      if(!read||!read.result.active||read.result.demandVersion!==event.demandVersion||r.draftStamp!==read.stamp)return stale();
      const check=read.result.checks.find(c=>c.note.id===r.thread&&c.note.version===r.revision);
      const ready=!!(check?.status==='ready'&&read.draft&&!recheck&&
        (!frozen.decision||decision)&&check.verification?.receipt===evidence.verification?.receipt);
      const same=ready&&read.draft.overviewKey===draft.overviewKey&&
        globalThis.ProjectDocs.stable(read.draft.leadBasis)===globalThis.ProjectDocs.stable(draft.leadBasis)&&
        globalThis.ProjectDocs.stable(read.result.coverage)===globalThis.ProjectDocs.stable(evidence.coverage)&&
        globalThis.ProjectDocs.stable(draft.comparisons)===globalThis.ProjectDocs.stable(read.draft.comparisons);
      // A current supplement can appear on the original only when both
      // the frozen observation AND the receipt binding match. Never borrow
      // today's lead quality for yesterday's experiment.
      const lead=ready&&read.draft.leadBasis?read.leadEvidence:null;
      const trigger=reviewDocument(event,evidence.coverage,draft,same?read.labels:null,false,same?lead:null);
      const updated=ready&&!same?reviewDocument(event,read.result.coverage,read.draft,read.labels,true,lead):null;
      // The endpoint is personal. Re-evaluate event disposition, authority,
      // source grant, date bounds, current watch and project after the reload.
      const {guard,checkFence}=read;
      const final=await db.prepare(`SELECT 1 ${query} AND e.version=? AND EXISTS(SELECT 1 ${guard.sql})${checkFence?.sql||''}`)
        .bind(...args,r.version,...guard.args,...(checkFence?.args||[])).all();
      if(!final.results.length)return stale();
      const state=same?'current':ready?'updated':'historical';
      return send({schemaVersion:1,eventId:draftId,version:r.version,demandId:id,demandVersion:event.demandVersion,
        state,trigger,updated,...(ready?{leadEvidence:read.leadEvidence}:{}),...(!ready?{reason:recheck?'复核前提或回执已变化，请重新核对。':
          frozen.decision&&!decision?'同次决定已变化，请核对当前记录。':
          check?.message||'目前不能确认复核条件。'}:{})});
    }
  }
  if(draftId)return fail(404,'未找到可读的分析草稿。');
  if(post)return stale();
  return send({enabled:true,...(summary?{pending}:{items}),...(grouped?{projects:[...counts.values()]}:{}),next:results.length>50?results[49].seq:null});
}
