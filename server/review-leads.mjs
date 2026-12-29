// Optional secondary evidence. Use the company's existing reviewed check,
// never a label match or a convenient earlier attempt. A matching scope
// alone is insufficient: the common daily measurements must reconcile.
import {leadReview} from './lead-review.mjs';

const gaps={
  unconfigured:'未绑定可用的线索核查来源，无法核对有效 CPA。',
  unsupported_method:'DID 需同口径的两期线索证据，普通实验的有效 CPA 不参与净变化。',
  observations:'本段配对观测还不完整，暂不对照有效 CPA。',
  missing:'没有同一问题的去重核查回执。',
  expired:'线索回执已过期或时间无效，需重新核查。',
  different_scope:'线索定义、组别、版位或日期范围与复核口径不同。',
  incomplete:'线索回执覆盖不足或关联质量待核对。',
  unknown:'线索去重结果未知，需人工核对。',
  failed:'线索去重未通过，暂不引用有效 CPA。',
  missing_daily:'缺少同口径逐日去重线索，不能核对每日消耗与转化。',
  different_aggregation:'组均值或其他口径不能与合并总量混算。',
  different_groups:'无法逐一对应本段各对照组和实验组。',
  mismatch:'逐日消耗或转化与本段观测不一致，请核对上游修订与聚合口径。',
  unavailable:'线索核对暂不可用，保留主指标。'
};
const gap=(state,date)=>({state,message:gaps[state],...(date?{date}:{})});
export const sameAmount=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&
  (a===b||a>0&&b>0&&Math.abs(a-b)<=Math.min(0.000001,Number.EPSILON*128*Math.max(a,b)));
const same=(a,b)=>a&&b&&a.deep===b.deep&&sameAmount(a.spend,b.spend);

// Workspace pair IDs refer to SID sets in display order. The independent
// client and external source both use the stable, SID-sorted arm IDs.
export function armMap(run,experiment,source){
  const ids=new Map(),ordinals=new Map(),counts={control:0,treatment:0};
  for(const arm of run.arms){
    const match=source==='external'?a=>a.id===arm.id:
      a=>JSON.stringify(a.sids)===JSON.stringify(arm.id.split(/[,，、]/).map(s=>s.trim()).sort());
    const found=experiment.arms.find(a=>a.role===arm.role&&match(a));
    if(!found||ids.has(arm.id)||ordinals.has(found.id))return;
    ids.set(arm.id,found.id);
    ordinals.set(found.id,++counts[arm.role]);
  }
  if(ids.size!==experiment.arms.length)return;
  return {ids,ordinals};
}

async function externalRows(db,version,dates,guard){
  // At most 31 exact days. Excluded dates, sealed segments and unrelated
  // placements are never borrowed. A failed refresh is not a fresh value.
  const {results}=await db.prepare(`SELECT day,payload FROM experiment_days
    WHERE version=? AND day IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 ${guard.sql})`)
    .bind(version,JSON.stringify(dates),...guard.args).all();
  return new Map(results.map(r=>[r.day,JSON.parse(r.payload)]));
}

// A shared control can occur once per treatment. Count the same observation
// only once and fail closed if different comparisons disagree about it.
function workspaceRows(detail,ids,dates){
  const days=new Map(dates.map(d=>[d,new Map()]));
  for(const r of detail){
    const day=days.get(r.date);
    if(!day||r.shared===false)continue;
    if(!day.has(r.place))day.set(r.place,new Map());
    const block=day.get(r.place);
    for(const [id,value] of [[ids.get(r.control),r.a],[ids.get(r.treatment),r.b]]){
      if(!id||block.has(id)&&!same(block.get(id),value))block.set(id,null);
      else block.set(id,value);
    }
  }
  return days;
}

export async function reviewLeads(db,{checked,app,snapshot,guard,run,detail}){
  if(snapshot.method!=='ordinary')return gap('unsupported_method');
  if(!app)return gap('unconfigured');
  if(!snapshot.comparable||snapshot.failed||snapshot.incomplete)return gap('observations');
  if(!checked)return gap('unavailable');
  const {verification,analysis,experiment}=checked;
  if(verification.state!=='passed')return gap(verification.state);
  if(!analysis.leadDays?.length)return gap('missing_daily');
  const external=snapshot.source==='external';
  if((external?snapshot.aggregation!=='source_group_sum':snapshot.aggregation!=='workspace')||
    !['group_sum','pooled_weighted'].includes(analysis.scope.aggregation))return gap('different_aggregation');
  const mapping=armMap(run,experiment,snapshot.source);
  if(!mapping||!analysis.allLeadArms||snapshot.required>64||
    experiment.arms.some(a=>!analysis.arms.some(b=>b.id===a.id&&b.role===a.role&&b.plannedPercent===a.plannedPercent)))
    return gap('different_groups');
  const dates=analysis.leadDays.map(d=>d.date);
  const rows=external?await externalRows(db,run.configVersion,dates,guard):workspaceRows(detail,mapping.ids,dates);
  for(const {date,groups} of [...analysis.leadDays].sort((a,b)=>a.date.localeCompare(b.date))){
    const day=rows.get(date);
    for(const arm of experiment.arms){
      let spend=0,deep=0;
      for(const place of snapshot.places){
        let value;
        if(external){
          const block=day?.placements?day.placements[place]:day;
          if(block?.status==='ready'&&!block.refreshError)
            value=block.groups?.[arm.id]??(experiment.arms.length===2?block[arm.role]:null);
        }else value=day?.get(place)?.get(arm.id);
        if(!Number.isFinite(value?.spend)||!Number.isSafeInteger(value.deep))return gap('mismatch',date);
        spend+=value.spend;deep+=value.deep;
      }
      if(!same(groups[arm.id],{spend,deep}))return gap('mismatch',date);
    }
  }
  // No private rollout plan is applied or disclosed by this projection.
  const result=leadReview(analysis,{limit:64});
  if(!result||result.pairCount!==snapshot.required||result.pairs.length!==snapshot.required)return gap('different_groups');
  const pairs=result.pairs.map(({control,treatment,ordinary,effective,ratePoints,costConflict,rateConflict})=>({
    control,treatment,controlIndex:mapping.ordinals.get(control),treatmentIndex:mapping.ordinals.get(treatment),
    ordinary,effective,ratePoints,costConflict,rateConflict
  }));
  const missing=pairs.some(p=>p.ordinary==null||p.effective==null||p.ratePoints==null);
  return {state:missing?'missing_base':'matched',message:result.summary+(missing?'。部分组缺有效分母或对照基数，相关变化留空。':''),
    attention:result.attention||missing,receipt:verification.receipt,generatedAt:verification.generatedAt,
    expiresAt:verification.expiresAt,source:verification.source,skill:analysis.skill,
    dataThrough:analysis.provenance.dataThrough,days:dates.length,aggregation:analysis.scope.aggregation,pairs};
}
