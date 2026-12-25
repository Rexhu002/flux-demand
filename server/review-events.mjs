import {accountGrants,companyManager} from './team-access.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {agentReadable} from './agent.mjs';
import {memoryCurrent,memoryWatchFields,memoryWatch} from './project-memory.mjs';
import {readReview,reviewUnassigned,reviewFence} from './experiment-review.mjs';

export function reviewInterval(env){
  const interval=Number(env.FLOWDESK_REVIEW_INTERVAL_MS);
  if(env.FLOWDESK_REVIEW_INTERVAL_MS==='0')return 0;
  return Number.isSafeInteger(interval)&&interval>=1000&&interval<=86400000?interval:30000;
}

const reviewDate=ms=>new Date(ms+28800000).toISOString().slice(0,10);
const reviewOpen=`m.detached=0 AND m.private_to='' AND m.state='open' AND m.kind IN ('action','hypothesis')
  AND json_extract(m.payload,'$.watchKey') IS NOT NULL`;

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

// Bound each pass by number of watches, not by the first screenful of
// projects. Process one measurement per project and principal in a batch.
export async function tickProjectReviews(db,env,now=Date.now()){
  const stats={examined:0,created:0,errors:0};
  if(!reviewInterval(env))return stats;
  const limit=env.DB===db?4:16;
  const {results:[{after_seq:cursor}]}=await db.prepare('SELECT after_seq FROM project_review_cursor WHERE id=1').all();
  const {results}=await db.prepare(`SELECT m.seq,m.company,m.demand,m.actor,m.thread,m.revision,m.payload->>'$.segment' segment
    FROM project_memory m WHERE m.seq>? AND ${reviewOpen} AND ${memoryCurrent}
      AND NOT EXISTS(SELECT 1 FROM project_review_events e WHERE e.memory_seq=m.seq)
      AND COALESCE(m.payload->>'$.origin.kind','') NOT IN ('document','agent')
    ORDER BY m.seq LIMIT ?`).bind(cursor,limit+1).all();
  const groups=new Map();
  for(const candidate of results.slice(0,limit)){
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
      const read=await readReview(db,{company,id,scope,principal,env,now,sequences:batch.map(c=>c.seq)});
      if(!read?.result.active)continue;
      const {result:{coverage,checks,demandVersion,asOf},guard}=read,statements=[];
      for(const candidate of batch){
        const check=checks.find(c=>c.note.id===candidate.thread&&c.note.version===candidate.revision);
        if(check?.status!=='ready')continue;
        const evidence={schemaVersion:1,asOf,demandVersion,coverage,decision:check.decision,rule:check.rule};
        const unlinked=reviewUnassigned(company,id,candidate.thread);
        // The final fence is evaluated in the same DB statement as the
        // unique insert. No claim, side effects or read-modify-write lock.
        statements.push(db.prepare(`INSERT INTO project_review_events(memory_seq,event_id,created,evidence)
          SELECT m.seq,?,?,? FROM project_memory m
          WHERE m.seq=? AND m.actor=? AND ${reviewOpen} AND ${memoryCurrent}
            AND EXISTS(SELECT 1 ${guard.sql})
            AND ${unlinked.sql}
          ON CONFLICT(memory_seq) DO NOTHING`).bind(crypto.randomUUID(),new Date(now).toISOString(),
            JSON.stringify(evidence),candidate.seq,principal,...guard.args,...unlinked.args));
      }
      if(statements.length)for(const saved of await db.batch(statements))stats.created+=saved.meta.changes;
    }catch{
      // A bad record must not starve another company. Do not log project material.
      stats.errors++;
    }
  }
  const next=results.length>limit?results[limit-1].seq:0;
  if(cursor!==next)await db.batch([db.prepare('UPDATE project_review_cursor SET after_seq=? WHERE id=1 AND after_seq=?').bind(next,cursor)]);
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
  const summary=params.has('summary');
  const invalid=()=>fail(400,'请核对项目、分页位置与提醒操作');
  if([...params.keys()].some(k=>!['view','company','id','before','summary'].includes(k)||params.getAll(k).length!==1)||
    [id,before].some(v=>v!==null&&(!/^[1-9]\d{0,15}$/.test(v)||!Number.isSafeInteger(Number(v))))||post&&(id||before||summary)||
    summary&&params.get('summary')!=='1')return invalid();
  const enabled=!!reviewInterval(env)&&!!await reviewManager(db,env,company,principal);
  if(!enabled)return post?fail(403,'当前账号未启用后台复核'):send({enabled:false,items:[],next:null});
  const stale=()=>fail(409,'提醒或依据已变化，请重新核对');
  let body;
  if(post){
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return fail(415,'请从工作台操作');
    try{body=await request.json();}catch{return invalid();}
    if(typeof body?.eventId!=='string'||!/^[a-f0-9-]{36}$/.test(body.eventId)||!Number.isSafeInteger(body.version)||body.version<1||
      !['ignore','snooze','restore'].includes(body.op)||Object.keys(body).length!==3)return invalid();
  }

  const {stamp,segment}=reviewFence(company),scope=agentReadable({company,actor},id);
  const scoped=company!=='default';
  const query=` FROM project_review_events e JOIN project_memory m ON m.seq=e.memory_seq
    JOIN (SELECT d.record_id,d.record_version,d.payload${scoped?',d.company_id':''} ${scope.sql}
      AND d.payload->>'$.state'='实验中') d ON d.record_id=CAST(m.demand AS TEXT)
    WHERE m.company=? AND m.actor=? AND ${reviewOpen} AND ${memoryCurrent}
      AND m.payload->>'$.segment'=${segment}
      AND NOT EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} f
        WHERE ${scoped?'f.company_id=m.company AND ':''}f.collection='feedback'
          AND f.payload->>'$.demandId'=m.demand AND f.payload->>'$.sourceMemory.id'=m.thread)
      AND (e.evidence->>'$.coverage.source'='workspace' OR EXISTS(
        SELECT 1 FROM experiment_runs r JOIN experiment_sources s ON s.company=r.company AND s.source=r.source
          WHERE r.company=m.company AND r.demand=d.record_id AND r.segment=m.payload->>'$.segment'
            AND r.version=e.evidence->>'$.coverage.versions[0]'))
      ${summary?"AND (e.disposition='open' OR (e.disposition='snoozed' AND e.until_day<=date('now','+8 hours')))":''}
      ${post?'AND e.event_id=?':before?'AND e.seq<?':''}`;
  const args=[...scope.args,company,principal,...(post?[body.eventId]:before?[Number(before)]:[])];
  // The directory needs only a count. Do not fetch note text, decisions
  // or evidence for its badge. Apply the same access and definition checks.
  const detail=post?'e.event_id,e.version, '+stamp+' stamp,':summary?'':`e.event_id,e.version,e.evidence,e.disposition,e.until_day,e.created,e.handled_at,
      m.demand,m.thread,m.revision,m.kind,m.payload->>'$.text' noteText,d.record_version demandVersion,
      (SELECT x.payload->>'$.text' FROM project_memory x
        WHERE x.company=m.company AND x.demand=m.demand AND x.actor=m.actor AND x.detached=0
          AND x.private_to='' AND x.state='open' AND x.kind='decision'
          AND x.thread=e.evidence->>'$.decision.id' AND x.revision=e.evidence->>'$.decision.version'
          AND NOT EXISTS(SELECT 1 FROM project_memory newer WHERE newer.company=x.company AND newer.demand=x.demand
            AND newer.thread=x.thread AND newer.revision>x.revision)) decision,`;
  const {results}=await db.prepare(`SELECT ${detail} e.seq,
      m.payload->>'$.watchKey' watchKey,m.payload->>'$.watchMetric' watchMetric,m.payload->>'$.watchSource' watchSource
      ${memoryWatchFields(company)} ${query}
    ORDER BY e.seq DESC LIMIT 51`).bind(...args).all();
  const at=Date.now(),today=reviewDate(at);
  const disposition=r=>r.disposition==='snoozed'&&r.until_day<=today?'open':r.disposition;
  const items=[];
  let pending=0;
  for(const r of results.slice(0,50)){
    const binding=memoryWatch(r);
    if(globalThis.ProjectFocus.definitionChanged(r,{...binding,analysisMetric:binding.watchMetric}))continue;
    if(summary){pending++;continue;}
    if(post){
      if(r.version!==body.version)return stale();
      const next={ignore:'ignored',snooze:'snoozed',restore:'open'}[body.op];
      const until=next==='snoozed'?reviewDate(at+86400000):null;
      const [updated]=await db.batch([db.prepare(`UPDATE project_review_events
        SET disposition=?,until_day=?,handled_at=?,version=version+1
        WHERE event_id=? AND version=? AND EXISTS(SELECT 1 ${query} AND ${stamp}=?)`)
        .bind(next,until,new Date(at).toISOString(),body.eventId,body.version,...args,r.stamp)]);
      return updated.meta.changes===1?send({eventId:body.eventId,version:r.version+1,disposition:next,until}):stale();
    }
    const evidence=JSON.parse(r.evidence),state=disposition(r);
    const decision=r.decision?{...evidence.decision,text:r.decision.slice(0,180)}:null;
    items.push({eventId:r.event_id,demand:r.demand,demandVersion:r.demandVersion,created:r.created,version:r.version,
      disposition:state,until:state==='snoozed'?r.until_day:null,handledAt:r.handled_at,
      note:{id:r.thread,version:r.revision,kind:r.kind,text:r.noteText.slice(0,180),mine:true,personal:false},
      evidence:{...evidence,decision}});
  }
  if(post)return stale();
  return send({enabled:true,...(summary?{pending}:{items}),next:results.length>50?results[49].seq:null});
}
