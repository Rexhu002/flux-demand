// One piece of work, up to four independently reviewed AI hypotheses.
// The existing inbox owns retention, revocation and the only approval path.
import {captureEntry,captureExcerpt,captureParts,captureRef,captureSlots} from '../adapters/project/capture-contract.mjs';
import {memorySegmentSQL} from './project-memory.mjs';

// Legacy observation keys are hex digests, disjoint from this namespace.
// Keep a short local reference on the approved edition even if its text changes.
const eventKey=(ref,slot)=>'capture-v1:'+ref+':'+slot;
export function captureOrigin(p){
  if(p.source_kind!=='agent'||p.kind!=='hypothesis')return null;
  const [prefix,ref,slot]=p.event_key.split(':');
  return prefix==='capture-v1'?captureEntry(ref,slot):null;
}

export async function projectCapture(ctx,params,body,tools){
  const {agentOnly,agentFail,agentMissing,agentConflict,agentReply,agentSourceGuard,agentDigest,
    agentId,readable,query,status,capacity,maxPending,admission}=tools;
  const {company,db,service:app}=ctx;
  const bad=()=>agentFail(422,'请核对项目、材料类型与待收录短句');
  if(!app?.actions.includes('memory.propose')||!app.actions.includes('project.context.read'))
    agentFail(403,'接续材料需要项目上下文与待收录授权');
  for(const k of params.keys())if(!(body?['company']:['company','demandId','ref']).includes(k)||params.getAll(k).length!==1)bad();
  const id=body?body.demandId:params.get('demandId'),ref=body?body.ref:params.get('ref');
  if(!agentId(id))bad();
  if(!app.demandIds.includes(id))agentMissing();
  if((body||ref!==null)&&!captureRef(ref))bad();
  const scope=readable(ctx,id),auth=agentSourceGuard(company,app);
  const where=scope.sql+auth.sql,args=[...scope.args,...auth.args];
  const identity={schemaVersion:1,company,demandId:id,requiresHumanDecision:true};
  const binding=(version,segment,at)=>agentDigest(['capture-v1',company,app.id,app.generation,app.fingerprint,id,version,segment,at]);
  if(ref===null){
    // A preview reads only the current project header, never the draft or notebook.
    const [row]=await query(db,`SELECT d.record_version demandVersion,d.payload->>'$.title' title,
      d.payload->>'$.state' projectState,${memorySegmentSQL} segment ${where}`,args);
    if(!row)agentMissing();
    const preparedAt=new Date().toISOString();
    return agentReply({...identity,...row,preparedAt,binding:await binding(row.demandVersion,row.segment,preparedAt)});
  }
  const keys=JSON.stringify(captureSlots.map(slot=>eventKey(ref,slot)));
  const keyQuery='company=? AND connector=? AND event_key IN (SELECT value FROM json_each(?))';
  const keyArgs=[company,app.id,keys];
  async function receipt(hash,code=200){
    const rows=await query(db,`SELECT id,event_key,input_hash,state,expires_at,decided_at,occurred_at,segment,demand_version
      FROM project_inbox WHERE ${keyQuery} AND generation=? AND demand_id=? AND state<>'detached'
      AND EXISTS (SELECT 1 ${where})`,[...keyArgs,app.generation,id,...args]);
    if(!rows.length)return null;
    if(hash&&rows.some(p=>p.input_hash!==hash))agentConflict();
    const first=rows[0],byKey=new Map(rows.map(p=>[p.event_key,p]));
    const items=captureSlots.flatMap(slot=>{
      const p=byKey.get(eventKey(ref,slot));
      return p?[{slot,id:p.id,status:status(p),expiresAt:p.expires_at,decidedAt:p.decided_at}]:[];
    });
    return agentReply({...identity,scope:'intake_only',ref,demandVersion:first.demand_version,segment:first.segment,
      preparedAt:first.occurred_at,items},code);
  }
  if(!body)return (await receipt())||agentMissing();
  agentOnly(body,['schemaVersion','demandId','demandVersion','segment','preparedAt','binding','ref','parts']);
  const {demandVersion,segment,preparedAt}=body,parts=captureParts(body.parts);
  if(body.schemaVersion!==1||!parts||typeof demandVersion!=='string'||!demandVersion||
    segment!==null&&(!Number.isSafeInteger(segment)||segment<1)||
    typeof preparedAt!=='string'||!Number.isFinite(Date.parse(preparedAt))||new Date(preparedAt).toISOString()!==preparedAt)bad();
  if(body.binding!==await binding(demandVersion,segment,preparedAt))agentConflict();
  // Preparation time is intentionally excluded. Retrying the same selected
  // material after a dropped response must also work after a review or edit.
  const hash=await agentDigest(['capture-v1',id,segment,ref,parts]);
  const prior=await receipt(hash);
  if(prior)return prior;
  const {received,expiry}=admission(Date.parse(preparedAt));
  const entries=Object.entries(parts).map(([slot,text])=>[
    crypto.randomUUID(),eventKey(ref,slot),captureExcerpt(ref,slot,text)]);
  // A single guarded INSERT admits the whole selection or none. No partial
  // submission on a race with a switch, revocation, retry or a full inbox.
  const [write]=await db.batch([db.prepare(`INSERT INTO project_inbox
    (company,id,connector,generation,label,event_key,source_key,input_hash,source_kind,occurred_at,
      received_at,expires_at,demand_id,demand_version,segment,kind,excerpt)
    SELECT ?,j.value->>0,?,?,?,j.value->>1,j.value->>1,?,'agent',?,?,?,?,?,?,'hypothesis',j.value->>2
    FROM json_each(?) j WHERE EXISTS(SELECT 1 ${where} AND d.record_version=? AND (${memorySegmentSQL}) IS ?)
      AND NOT EXISTS(SELECT 1 FROM project_inbox WHERE ${keyQuery})
      AND (${capacity})+?<=${maxPending} ORDER BY j.key`).bind(company,app.id,app.generation,app.label,hash,preparedAt,
    received,expiry,id,demandVersion,segment,JSON.stringify(entries),...args,demandVersion,
    segment,...keyArgs,company,id,entries.length)]);
  const confirmed=await receipt(hash,write.meta.changes?201:200);
  if(confirmed)return confirmed;
  if((await query(db,`SELECT 1 ${where} AND d.record_version=? AND (${capacity})+?>${maxPending}`,
    [...args,demandVersion,company,id,entries.length])).length)agentFail(429,'项目待收录空间不足，未提交本组材料');
  agentConflict();
}
