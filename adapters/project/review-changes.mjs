// A local, replaceable checkpoint, never a permission or an event ledger.
// No filesystem access. The caller advances only after consuming the result.
import {createHmac,timingSafeEqual} from 'node:crypto';

const fields=['definition','agreements','conditions','coverage','figures','risk','leads'];
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const validEntry=v=>shape(v,['key','ready',...fields])&&digest(v.key)&&typeof v.ready==='boolean'&&fields.every(k=>digest(v[k]));
function invalid(){
  throw Object.assign(Error('检查点损坏或与实例、空间、应用授权不匹配。请核对后重新建立基线。'),{cliCode:'CHECKPOINT_INVALID'});
}

const labels={
  first_seen:'首次进入本次复核范围',
  became_ready:'已有约定满足条件，可核对草稿',
  no_longer_ready:'当前无法生成复核草稿，请重新核对依据',
  definition_changed:'分段、实验口径或数据来源有变',
  agreement_changed:'复核约定或关联决定有变',
  condition_changed:'复核条件或关联分析的核对结果有变',
  coverage_changed:'统计范围或配对覆盖有变',
  figures_changed:'同一范围的主指标比较值已更新',
  allocation_changed:'分流核对结果有变',
  leads_changed:'有效线索核对依据有变'
};
export const reviewReason=code=>({code,message:labels[code]});

function changes(prev,next){
  if(!prev)return [reviewReason('first_seen')];
  const reasons=[];
  const add=code=>reasons.push(reviewReason(code));
  if(prev.ready!==next.ready){
    if(next.ready)add('became_ready');
    else add('no_longer_ready');
  }
  if(prev.definition!==next.definition)add('definition_changed');
  if(prev.agreements!==next.agreements)add('agreement_changed');
  else if(prev.ready===next.ready&&prev.conditions!==next.conditions)add('condition_changed');
  if(prev.coverage!==next.coverage)add('coverage_changed');
  // Only call a change a correction to comparable numbers within one scope.
  if(prev.ready&&next.ready&&prev.definition===next.definition&&prev.coverage===next.coverage&&prev.figures!==next.figures)
    add('figures_changed');
  if(prev.risk!==next.risk)add('allocation_changed');
  // A newly available draft can surface a missing grant for the first time.
  // Do not call that a deterioration in the quality of leads.
  if(prev.ready&&next.ready&&prev.leads!==next.leads)add('leads_changed');
  return reasons;
}

export async function reviewChanges(client,origin,company,token,prior){
  return (await reviewSnapshot(client,origin,company,token,prior)).changes;
}

// One authorized scan for both the change list and the optional daily brief.
export async function reviewSnapshot(client,origin,company,token,prior){
  // Canonical field order allows JSON stores to reorder keys.
  const sign=parts=>createHmac('sha256',token).update(JSON.stringify(['flowdesk-review-changes-v1',origin,company,...parts])).digest('hex');
  const seal=({tracker,entries})=>sign(['checkpoint',tracker,entries.map(e=>[e.key,e.ready,...fields.map(k=>e[k])])]);
  const baseline=prior===undefined;
  if(!baseline){
    if(!shape(prior,['schemaVersion','tracker','entries','signature'])||prior.schemaVersion!==1||
       !digest(prior.tracker)||!digest(prior.signature)||!Array.isArray(prior.entries)||prior.entries.length>50||
       !prior.entries.every(validEntry)||!timingSafeEqual(Buffer.from(prior.signature),Buffer.from(seal(prior))))invalid();
  }
  const {tracker,items:all,...brief}=await client.reviewBriefAll({track:true});
  if(!baseline&&prior.tracker!==tracker)invalid();
  const previous=new Map(prior?.entries.map(e=>[e.key,e]));
  const entries=[],items=[],current=[];
  for(const {marks,...item} of all){
    const key=sign(['project',tracker,item.demandId]);
    const entry={key,ready:item.state==='ready',...marks};
    if(!shape(marks,fields)||!validEntry(entry))throw Error('复核标记不完整，请核对服务版本。');
    entries.push(entry);
    current.push(item);
    if(baseline)continue;
    const reasons=changes(previous.get(key),entry);
    if(reasons.length)items.push({...item,reasons});
  }
  // Silently forget absent agreements, including projects now private.
  const checkpoint={schemaVersion:1,tracker,entries};
  checkpoint.signature=seal(checkpoint);
  const changesOnly={...brief,view:'review-changes',mode:baseline?'baseline':'changes',
    currentCount:all.length,changedCount:items.length,items,checkpoint};
  return {current,changes:changesOnly};
}
