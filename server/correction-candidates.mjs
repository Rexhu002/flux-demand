// A temporary, signed proposal for a human. Only the original receipt identifies
// the source and metric. Never match by title, arm label, project or date alone.
import {agentSourceGuard} from './analysis-questions.mjs';
const dayMs=86400000;
const key=v=>typeof v==='string'&&/^[\w.:-]{1,100}$/.test(v);
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fields=(o,names)=>object(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
const time=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const nowDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const numeric=n=>Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER;
export const candidateAction='project.corrections.preview';

export function checkCandidateInput(b,id,invalid,fail){
  if(!fields(b,['schemaVersion','demandId','receipt','segment','provider','scope','coverage','dataThrough','generatedAt',
    'sourceVersion','key','unit','values'])||b.schemaVersion!==1||b.demandId!==id||!key(b.receipt)||!key(b.sourceVersion)||
    !key(b.provider)||!key(b.key)||typeof b.unit!=='string'||!b.unit||!Number.isSafeInteger(b.segment)||b.segment<1||
    !object(b.values)||!Object.values(b.values).every(numeric)||b.coverage!=='complete'||!time(b.generatedAt)||
    !day(b.dataThrough)||b.dataThrough>=nowDay(Date.parse(b.generatedAt))||
    !fields(b.scope,['startDate','endDate','excludedDates','placements','armIds','aggregation']))invalid();
  const age=Date.now()-Date.parse(b.generatedAt);
  if(age>dayMs||age< -300000)fail(410,'请重新核对数据。只接受最近 24 小时生成的订正建议。');
}

function sameScope(scope,saved){
  if(!fields(saved,Object.keys(scope)))return false;
  for(const field of ['startDate','endDate','aggregation'])if(scope[field]!==saved[field])return false;
  return ['excludedDates','placements','armIds'].every(k=>Array.isArray(scope[k])&&scope[k].length===saved[k].length&&
    new Set(scope[k]).size===saved[k].length&&scope[k].every(v=>saved[k].includes(v)));
}

function payload(c){
  const {application,company,demandId,demandVersion,thread,version,base,outcome,receipt,segment,provider,
    sourceVersion,generatedAt,dataThrough,key,unit,values}=c;
  return {application,company,demandId,demandVersion,thread,version,base,outcome,receipt,segment,provider,
    sourceVersion,generatedAt,dataThrough,key,unit,values:Object.fromEntries(Object.keys(values).sort().map(k=>[k,values[k]]))};
}

// Delimit the protocol and bind the current grant generation. Editing a draft
// cannot relabel it as a provider-verified data point or a decision.
async function signature(app,c,proof){
  const encode=v=>new TextEncoder().encode(v);
  const secret=await crypto.subtle.importKey('raw',encode(app.digest),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const bytes=encode(JSON.stringify(['flowdesk:correction-candidate:v1',app.generation,payload(c)]));
  if(proof!==undefined){
    if(typeof proof!=='string'||!/^([a-f0-9]{2}){32}$/.test(proof))return false;
    return crypto.subtle.verify('HMAC',secret,Uint8Array.from(proof.match(/../g),s=>parseInt(s,16)),bytes);
  }
  const signed=await crypto.subtle.sign('HMAC',secret,bytes);
  return Array.from(new Uint8Array(signed),b=>b.toString(16).padStart(2,'0')).join('');
}

export async function proposeCorrection(app,b,record,basis,current,fail){
  const {thread,version,revision:base,outcome,demandVersion}=record;
  const {demandId,receipt,segment,provider,sourceVersion,generatedAt,dataThrough,key,unit,values}=b;
  const fact=current.find(f=>f.key===key&&f.unit===unit);
  const ids=basis.arms.map(a=>a.id);
  if(basis.coverage!=='complete'||basis.segment!==segment||basis.provider!==provider||!sameScope(b.scope,basis.scope)||
     dataThrough<basis.scope.endDate||!fact||!fields(values,ids)||!ids.every(id=>numeric(fact.values[id]))||
     generatedAt<basis.generatedAt)fail(422,'请核对原回执、普通实验范围、基础指标及本批数据覆盖。');
  const pointer={thread,version};
  if(record.used)return {...pointer,status:'batch_used'};
  if(record.correctedAt&&generatedAt<record.correctedAt)return {...pointer,status:'stale'};
  if(ids.every(id=>values[id]===fact.values[id]))return {...pointer,status:'unchanged'};
  const c=payload({application:app.id,company:app.company,demandId,demandVersion,thread,version,base,outcome,
    receipt,segment,provider,sourceVersion,generatedAt,dataThrough,key,unit,values});
  return {...pointer,status:'candidate',candidate:{...c,proof:await signature(app,c)}};
}

// Verify once for display, again at confirmation. The final insert also tests
// the signing application's live grant and the expiry inside the transaction.
export async function verifyCandidate(ctx,apps,head,basis){
  const {input,invalid,conflict,fail,id,company}=ctx,c=input.candidate;
  if(!object(c)||!object(c.values)||!fields(c,[...Object.keys(payload(c)),'proof'])||!time(c.generatedAt))invalid();
  const app=apps.find(a=>a.company===company&&a.id===c.application&&a.enabled&&
    a.actions.includes(candidateAction)&&a.demandIds.includes(id));
  if(!app||c.company!==company||c.demandId!==id||c.demandVersion!==input.demandVersion||
    c.thread!==head.thread||c.version!==head.version||c.receipt!==head.receipt||c.base!==input.base||
    c.outcome!==head.outcome||c.segment!==head.segment||c.provider!==basis.provider||basis.scope.did||
    !await signature(app,c,c.proof))conflict();
  const expires=new Date(Date.parse(c.generatedAt)+dayMs).toISOString();
  if(ctx.at>=expires)fail(410,'订正候选已过期。请重新核对上游数据。');
  const origin={application:app.id,label:app.label,generatedAt:c.generatedAt,dataThrough:c.dataThrough};
  const guard=agentSourceGuard(company,app);
  return {origin,expires,guard:{sql:guard.sql+" AND strftime('%Y-%m-%dT%H:%M:%fZ','now')<?",args:[...guard.args,expires]}};
}
