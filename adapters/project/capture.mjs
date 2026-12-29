// Optional Node adapter. Select locally, send only the fixed projection, then
// query the writer's own receipt. Approval belongs to the human workspace.
import {createHmac} from 'node:crypto';
import {captureEntry,captureParts,captureRef,captureSlots,captureType} from './capture-contract.mjs';

const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const segment=v=>v===null||Number.isSafeInteger(v)&&v>0;
const version=v=>typeof v==='string'&&v.length>0&&v.length<=128;
const fail=()=>{throw Object.assign(Error('请选 1 至 4 条短句，每类一条。勿提交链接、代码或整段会话。'),{cliCode:'INVALID_CAPTURE'});};
const mismatch=()=>{throw Object.assign(Error('项目、预览内容或回执不匹配，请重新核对。'),{cliCode:'CAPTURE_MISMATCH'});};
const groups={要点:'summary',方案要点:'summary',观察:'summary',假设:'hypothesis',待验证:'hypothesis',风险:'risk',限制:'risk',
  下一步:'next',建议:'next'};

// Never turn an arbitrary paragraph, an instruction or a quoted code example
// into a candidate. Only accept explicit, single-line labels in the local note.
function select(input,only){
  if(!record(input)||!captureType(input.type)||Object.keys(input).some(k=>
    !['demandId','type','sourceId','version','basis','notes',...captureSlots].includes(k)))fail();
  if(input.sourceId!==undefined||input.version!==undefined){
    if(![input.sourceId,input.version].every(s=>typeof s==='string'&&s.trim()&&s.length<=512))fail();
  }
  if(only!==undefined&&(!Array.isArray(only)||!only.length||new Set(only).size!==only.length||only.some(k=>!captureSlots.includes(k))))fail();
  const wanted=slot=>!only||only.includes(slot),values={};
  if(input.notes!==undefined){
    if(typeof input.notes!=='string'||input.notes.length>16384||captureSlots.some(k=>Object.hasOwn(input,k)))fail();
    let fence='';
    for(const line of input.notes.split(/\r?\n/)){
      const marker=line.match(/^ *(~{3,}|\x60{3,})/)?.[1];
      if(marker){
        if(!fence)fence=marker;
        else if(marker.startsWith(fence))fence='';
        continue;
      }
      if(fence)continue;
      const match=line.match(/^(?:[-*] +)?([\u4e00-\u9fff]{2,4})[：:]\s*(.*)$/);
      if(!match||!Object.hasOwn(groups,match[1]))continue;
      const slot=groups[match[1]];
      if(!wanted(slot))continue;
      if(Object.hasOwn(values,slot))fail();
      values[slot]=match[2];
    }
  }else for(const k of captureSlots)if(wanted(k)&&Object.hasOwn(input,k))values[k]=input[k];
  if(only?.some(k=>!Object.hasOwn(values,k)))fail();
  return captureParts(values)||fail();
}

export function captureClient({api,company,origin,token}){
  const endpoint='observations/capture';
  const digest=value=>createHmac('sha256',token).update(JSON.stringify(['capture-v1',origin,company,value])).digest('hex');
  function scope(r,id){
    if(!record(r)||r.schemaVersion!==1||r.company!==company||r.demandId!==id||r.requiresHumanDecision!==true||
      !version(r.demandVersion)||!segment(r.segment)||!date(r.preparedAt))mismatch();
    return {schemaVersion:1,company,demandId:id,demandVersion:r.demandVersion,segment:r.segment,
      preparedAt:r.preparedAt,requiresHumanDecision:true};
  }
  async function prepare(id,input,{only}={}){
    if(input?.demandId!==id)fail();
    const parts=select(input,only);
    // A previous resume can be passed directly, including across separate
    // readers/writers. Only compare the project's identity, version and stage.
    const {basis}=input;
    if(basis!==undefined&&(!record(basis)||basis.company!==company||basis.demandId!==id||
      !version(basis.demandVersion)||!segment(basis.segment)))mismatch();
    const target=await api(endpoint,{demandId:id});
    const common=scope(target,id),{title,projectState,binding}=target;
    if(typeof title!=='string'||typeof projectState!=='string'||!/^[\da-f]{64}$/.test(binding))mismatch();
    if(basis&&(basis.demandVersion!==target.demandVersion||basis.segment!==target.segment))
      throw Object.assign(Error('项目或分段已变，请核对当前项目后再整理候选。'),{cliCode:'STALE_CAPTURE'});
    // Stable across re-preview, JSON key order and response loss. Explicit
    // source versions bind a fixed selection; a rewrite needs a new version.
    const key=input.sourceId?['source',input.sourceId,input.version]:['selection',parts];
    const type=input.type,ref=type+'-'+digest([id,target.segment,type,key]);
    const preview={...common,mode:'preview',title,projectState,type,ref,binding,parts};
    return {...preview,seal:digest(preview)};
  }
  function receipt(r,id,ref,slots){
    const common=scope(r,id);
    if(r.scope!=='intake_only'||r.ref!==ref||!Array.isArray(r.items)||!r.items.length||r.items.length>captureSlots.length)mismatch();
    const ids=new Set(),seen=new Set();
    const items=r.items.map(n=>{
      if(!record(n)||!captureSlots.includes(n.slot)||seen.has(n.slot)||ids.has(n.id)||
        typeof n.id!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(n.id)||
        !['pending','accepted','ignored','expired','revoked'].includes(n.status)||!date(n.expiresAt)||
        (['accepted','ignored'].includes(n.status)?!date(n.decidedAt):n.decidedAt!==null))mismatch();
      seen.add(n.slot);ids.add(n.id);
      return {slot:n.slot,id:n.id,status:n.status,expiresAt:n.expiresAt,decidedAt:n.decidedAt};
    });
    if(slots&&(slots.length!==items.length||slots.some(k=>!seen.has(k))))mismatch();
    const {type,tag}=captureEntry(ref,items[0].slot);
    return {...common,scope:'intake_only',ref,type,tag,items};
  }
  async function submit(id,draft){
    const common=scope(draft,id);
    const {mode,title,projectState,type,ref,binding,seal}=draft,parts=captureParts(draft.parts);
    const canonical={...common,mode,title,projectState,type,ref,binding,parts};
    if(!captureRef(ref)||ref.split('-')[0]!==type||mode!=='preview'||!parts||
      Object.keys(draft).some(k=>k!=='seal'&&!Object.hasOwn(canonical,k))||seal!==digest(canonical))mismatch();
    // No raw source ID, notes, PRD title or local chat identifier on the wire.
    const {schemaVersion,demandVersion,segment,preparedAt}=common;
    const saved=await api(endpoint,{},{schemaVersion,demandId:id,demandVersion,segment,preparedAt,binding,ref,parts});
    const result=receipt(saved,id,ref,Object.keys(parts));
    if(result.segment!==segment)mismatch();
    return result;
  }
  async function status(id,ref){
    if(!captureRef(ref))mismatch();
    return receipt(await api(endpoint,{demandId:id,ref}),id,ref);
  }
  return {prepare,submit,status};
}
