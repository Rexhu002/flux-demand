// A check is a deployment-approved interpretation of an existing, immutable
// analysis receipt. Neither free text nor a connector's own label grants it.
// v1 recognizes just one predicate: zero residual duplicate leads in the
// ordinary (DID: post-intervention) window. Paired days are always independent.
import {analysisGrants,analysisIsLatest,analysisSource,analysisShape} from './analysis-questions.mjs';
import {agentExperimentWindow} from './experiment-sources.mjs';

const reviewKey=s=>typeof s==='string'&&/^[\w.:-]{1,100}$/.test(s);
const reviewCheckFields=['type','connector','skill','version','question','provider','aggregation','check','unit','maxAgeMinutes','notBefore'];
export async function registerReviewCheck(env,company,apps,digest){
  let config=env.FLOWDESK_REVIEW_CHECKS;
  if(typeof config==='string')try{config=JSON.parse(config);}catch{return;}
  if(!config||typeof config!=='object'||Array.isArray(config))return;
  const d=config&&Object.hasOwn(config,company)&&config[company];
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!reviewCheckFields.includes(k))||
    d.type!=='lead_dedup'||![d.connector,d.skill,d.version,d.question,d.provider,d.check].every(reviewKey)||
    !['group_sum','group_mean','pooled_weighted','sid_macro_mean'].includes(d.aggregation)||
    !['条','个','count'].includes(d.unit)||!Number.isSafeInteger(d.maxAgeMinutes)||d.maxAgeMinutes<1||d.maxAgeMinutes>10080||
    typeof d.notBefore!=='string'||!Number.isFinite(Date.parse(d.notBefore))||
    new Date(d.notBefore).toISOString()!==d.notBefore.replace(/(T\d\d:\d\d:\d\d)Z$/,'$1.000Z'))return;
  const app=apps.find(a=>a.id===d.connector&&a.enabled&&a.actions.includes('analysis.submit'));
  if(!app)return;
  // Bind to this exact grant generation and approved definition. A connector
  // re-enabled with a fresh grant does not inherit its prior watches.
  const binding=await digest(['review-check-v1',company,app.generation,reviewCheckFields.map(k=>d[k])]);
  Object.defineProperty(app,'reviewCheck',{value:{...d,binding}});
}
export const reviewCheckFor=(apps,id)=>apps?.find(a=>a.reviewCheck&&a.demandIds.includes(String(id)));
export const offerCheck=app=>app&&({type:app.reviewCheck.type,binding:app.reviewCheck.binding,source:app.label,
  maxAgeMinutes:app.reviewCheck.maxAgeMinutes});

// Read the latest ordinary attempt first. Filtering out failed quality rows
// in WHERE would revive an earlier pass. The event fence and historic display
// must apply the same daily quality and missing-value rules as the questions.
const readyReceipt=`json_type(p.payload,'$.scope.did') IS NULL AND (${analysisShape('p').status})='ready'`;
const sameReviewSet=(a,b)=>Array.isArray(a)&&a.length===b.length&&b.every(v=>a.includes(v));
const nextReviewDate=date=>new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
export async function readReviewCheck(db,{app,company,id,row,snapshot,guard,now}){
  const {segment,analysisMetric,period,expected,places}=snapshot,d=app.reviewCheck;
  const grants=JSON.stringify(analysisGrants([app],[id]));
  const source=" FROM project_analysis p WHERE p.company=? AND p.demand=? AND p.segment=? AND p.connector=? "+
    "AND p.payload IS NOT NULL AND p.superseded=0 AND json_type(p.payload,'$.scope.did') IS NULL "+
    "AND p.payload->>'$.skill.id'=? AND p.payload->>'$.question.id'=? AND "+analysisSource;
  const args=[company,id,segment,app.id,d.skill,d.question,grants];
  const order=' ORDER BY p.generated_at DESC,p.seq DESC LIMIT 1';
  const {results:[r]}=await db.prepare('SELECT p.seq,p.payload,p.receipt,p.generated_at,('+readyReceipt+') ready'+source+
    ' AND EXISTS(SELECT 1 '+guard.sql+')'+order).bind(...args,...guard.args).all();
  const base={type:d.type,source:app.label};
  // A negative read is also time-sensitive: a first or corrected result can
  // arrive while the next project is read. Never use it as a passing proof.
  const result=(state,data)=>({verification:{...base,state,...data},
    ...(state==='passed'?{}:{observed:{sql:' AND (SELECT p.seq'+source+order+') IS ?',args:[...args,r?.seq??null]}})});
  if(!r)return result('missing');
  const a=JSON.parse(r.payload),s=a.scope,generated=Date.parse(r.generated_at);
  const expires=generated+d.maxAgeMinutes*60000;
  const origin={receipt:r.receipt,generatedAt:r.generated_at};
  if(!Number.isFinite(generated)||generated>now||generated<Date.parse(d.notBefore)||expires<=now)
    return result('expired',origin);
  const startDate=period?.intervention?nextReviewDate(period.intervention):period?.start,endDate=period?.through;
  const experiment=agentExperimentWindow(row,now);
  if(!period||!experiment||!expected.post||a.primaryMetric!==analysisMetric||
    a.skill.version!==d.version||a.provenance.provider!==d.provider||s.aggregation!==d.aggregation||
    s.startDate!==startDate||s.endDate!==endDate||!sameReviewSet(s.placements,places)||
    !sameReviewSet(s.armIds,experiment.arms.map(a=>a.id))||
    !sameReviewSet(s.excludedDates,period.excluded.filter(date=>date>=startDate&&date<=endDate)))
    return result('different_scope',origin);
  if(a.provenance.coverage!=='complete'||!a.provenance.dataThrough||a.provenance.dataThrough<endDate||
    a.coveredDays!==expected.post||a.eligibleDays!==expected.post)return result('incomplete',origin);
  const c=a.qualityChecks.find(c=>c.key===d.check);
  if(!c)return result('missing',origin);
  if(c.unit!==d.unit)return result('different_scope',origin);
  if(c.status==='unknown'||!Number.isFinite(c.value))return result('unknown',origin);
  if(c.status!=='ok'||c.value!==0)return result('failed',origin);
  if(!r.ready||a.limitations.length||a.facts.some(f=>Object.values(f.values).some(v=>!Number.isFinite(v))))
    return result('incomplete',origin);
  const expiresAt=new Date(expires).toISOString();
  // Re-test the latest receipt, its grant and its age inside the event INSERT.
  // A correction/revocation can arrive without a project version change.
  const fence={sql:" AND EXISTS(SELECT 1 FROM project_analysis p WHERE p.seq=? AND p.payload IS NOT NULL AND "+
    analysisIsLatest+' AND '+readyReceipt+' AND '+analysisSource+" AND strftime('%Y-%m-%dT%H:%M:%fZ','now')<?)",args:[r.seq,grants,expiresAt]};
  // The raw receipt and SID mapping stay inside the service. Callers may
  // expose verification or the authorized numeric projection only.
  return {...result('passed',{...origin,startDate,endDate,expiresAt}),fence,analysis:a,experiment};
}

// Every read and disposition requires the original source to remain accessible.
// A later attempt or expiry turns an older pass into a historical receipt.
export function reviewCheckEvents(apps){
  const app=apps.find(a=>a.reviewCheck);
  const plain="m.payload->>'$.watchCheck' IS NULL AND e.evidence->>'$.verification' IS NULL";
  if(!app)return {where:plain,fields:'',args:[]};
  const receipt="p.company=m.company AND p.demand=CAST(m.demand AS TEXT) AND p.segment=m.payload->>'$.segment' "+
    "AND p.receipt=e.evidence->>'$.verification.receipt' AND p.superseded=0 AND p.payload IS NOT NULL";
  return {
    where:'(('+plain+") OR (m.payload->>'$.watchCheck'=? AND EXISTS(SELECT 1 FROM project_analysis p WHERE "+
      receipt+' AND '+analysisSource+')))',
    args:[app.reviewCheck.binding,JSON.stringify(analysisGrants([app]))],
    fields:",CASE WHEN m.payload->>'$.watchCheck' IS NOT NULL THEN "+
      "e.evidence->>'$.verification.expiresAt'>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND "+
      'EXISTS(SELECT 1 FROM project_analysis p WHERE '+receipt+' AND '+analysisIsLatest+' AND '+readyReceipt+') END currentVerification'
  };
}
