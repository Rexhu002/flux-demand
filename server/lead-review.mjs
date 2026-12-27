// A projection of one authorized analysis receipt. No implicit joins to SID,
// other analysis attempts, or the workspace's ordinary CPA observations.
import {leadMeasures} from '../adapters/project/contract.mjs';
import '../dist/experiment-core.js';

const day=86400000;
const change=(a,b)=>a>0&&b!=null&&Number.isFinite(b/a*100)?(b-a)/a*100:null;
const diff=(a,b)=>a!=null&&b!=null?b-a:null;
const opposite=(a,b)=>a!=null&&b!=null&&(a<0&&b>0||a>0&&b<0);
const same=(a,b)=>a!=null&&b!=null&&(a<0&&b<0||a>0&&b>0);

// Compare totals before division. The scale cancels between arms. Work with
// the decimal form of each observation, including scientific notation, so
// exact ties do not turn into a cost reversal through repeated rounding.
function spendUnits(days,ids){
  const units=new Map(ids.map(id=>[id,0n]));
  let scale=0;
  for(const {groups} of days)for(const id of ids){
    const [digits,power='0']=String(groups[id].spend).split('e');
    const [whole,fraction='']=digits.split('.');
    const exponent=Number(power)-fraction.length;
    if(exponent<scale){
      const factor=10n**BigInt(scale-exponent);
      for(const [key,value] of units)units.set(key,value*factor);
      scale=exponent;
    }
    units.set(id,units.get(id)+BigInt(whole+fraction)*10n**BigInt(exponent-scale));
  }
  return units;
}

function percentage(n,d){
  if(!d)return null;
  if(!n)return 0;
  // The inputs are finite, but the common scale can exceed Number's
  // range. Preserve the leading significant digits for the final division.
  const ratio=Number(n*100n)/Number(d);
  if(Number.isFinite(ratio)&&Number.isFinite(Number(d)))return ratio;
  const a=(n<0n?-n:n).toString(),b=d.toString();
  const mantissa=s=>Number(s[0]+'.'+s.slice(1,18));
  const result=Number((mantissa(a)/mantissa(b))+'e'+(a.length-b.length+2));
  return Number.isFinite(result)?(n<0n?-result:result):null;
}
const issue=row=>row.unlinked!==0||row.duplicates!==0||row.conflicts!==0;

// Rollout plans belong to the protected assistant. Only the authorized web
// reader can apply a current effective-CPA plan to a current analysis attempt.
export function leadPlanSQL(ctx){
  if(ctx.service||!ctx.actor?.workAssistant)return '';
  const base=ctx.company==='default'?'workspace_records a WHERE ':'company_records a WHERE a.company_id=p.company AND ';
  return `,(SELECT json_extract(a.payload,'$.guard') FROM ${base}
    a.collection='assistantItems' AND a.record_id='rollout-'||p.demand||'-'||p.segment
    AND json_extract(a.payload,'$.kind')='rollout' AND json_extract(a.payload,'$.guard.metric')='valid_cpa') lead_guard`;
}

function eligibility(a,guard,through){
  if(a.provenance.coverage!=='complete')return '仅有部分覆盖';
  if(!a.leadDays)return '仅有区间指标，缺逐日配对证据';
  if(a.leadDays.some(issue)||a.qualityChecks.some(c=>c.status!=='ok'))return '关联质量待核对';
  if(!a.allLeadArms)return '未覆盖本段全部实验臂';
  if(a.scope.placements.length!==1)return '多版位合计无法判断单版位';
  if(a.facts.some(f=>Object.values(f.values).includes(null)))return '部分指标缺失';
  if(guard?.metric!=='valid_cpa'||!Number.isInteger(guard.days)||guard.days<1||guard.days>14||
    !['up','down'].includes(guard.direction)||!(Number.isFinite(guard.threshold)&&guard.threshold>0&&guard.threshold<=10000)||
    guard.minDeep!=null&&!(Number.isInteger(guard.minDeep)&&guard.minDeep>=0))return '本次未应用有效 CPA 护栏';
  if(a.scope.endDate!==through||!a.provenance.dataThrough||a.provenance.dataThrough<through)return '水位或日期未覆盖昨天';
  const days=new Map(a.leadDays.map(d=>[d.date,d]));
  const window=Array.from({length:guard.days},(_,i)=>days.get(new Date(Date.parse(through)-day*i).toISOString().slice(0,10)));
  if(window.some(d=>!d))return '最近完整日不连续或包含排除日';
  return window.reverse();
}

function crossing(window,guard,control,treatment){
  for(const {groups} of window){
    const a=groups[control],b=groups[treatment];
    if(!a.valid||!b.valid||!a.spend||!b.spend||Math.min(a.deep,b.deep)<(guard.minDeep||0))return 'insufficient';
  }
  // Reuse the exact decimal spend / count comparison. Supply deduplicated
  // valid leads as the denominators, never deep conversions or rounded CPA.
  return window.every(({groups})=>{
    const a=groups[control],b=groups[treatment];
    return globalThis.FlowExperimentCore.ratioChangeAtLeast(a.spend,b.spend,a.valid,b.valid,guard.direction,guard.threshold);
  })?'crossed':'not_crossed';
}

export function leadReview(a,{guard,now=Date.now(),current=true,brief=false,limit=32}={}){
  if(a.scope.did)return;
  const measures=leadMeasures(a);
  if(!measures)return;
  if(!a.leadDays&&!a.facts.some(f=>['cpa','valid-cpa','valid_cpa'].includes(f.key)&&(!f.aggregation||f.aggregation===a.scope.aggregation)))return;
  const {values,ambiguous}=measures;
  const through=new Date(now+28800000-day).toISOString().slice(0,10);
  const window=!current?'历史回执，仅供回看':eligibility(a,guard,through);
  const spend=a.leadDays?spendUnits(a.leadDays,a.scope.armIds):null;
  const pairs=[];
  for(const {id:control} of a.arms.filter(x=>x.role==='control')){
    for(const {id:treatment} of a.arms.filter(x=>x.role==='treatment')){
      const c=values[control],t=values[treatment];
      const costChange=(key,count)=>{
        if(!spend)return change(c[key],t[key]);
        if(!c[count]||!t[count])return null;
        const initial=spend.get(control)*BigInt(t[count]);
        return percentage(spend.get(treatment)*BigInt(c[count])-initial,initial);
      };
      const ordinary=costChange('cpa','deep'),effective=costChange('validCpa','valid_leads');
      const ratePoints=spend?percentage(BigInt(t.valid_leads)*BigInt(c.deep)-BigInt(c.valid_leads)*BigInt(t.deep),
        BigInt(c.deep)*BigInt(t.deep)):diff(c.rate,t.rate);
      const costConflict=opposite(ordinary,effective),rateConflict=same(ordinary,ratePoints);
      const status=Array.isArray(window)?crossing(window,guard,control,treatment):'insufficient';
      pairs.push({control,treatment,ordinary,effective,ratePoints,costConflict,rateConflict,status});
    }
  }
  const crossed=pairs.filter(p=>p.status==='crossed').length;
  const cost=pairs.some(p=>p.costConflict),rate=pairs.some(p=>p.rateConflict);
  const quality=a.leadDays?.some(issue)||a.qualityChecks.some(c=>c.status!=='ok');
  const rank=p=>p.status==='crossed'?0:p.costConflict||p.rateConflict?1:p.status==='insufficient'?2:3;
  const reasons=[];
  if(crossed)reasons.push(crossed+' 组有效 CPA 连续 '+guard.days+' 日'+(guard.direction==='up'?'上涨':'下降')+' ≥ '+guard.threshold+'%');
  if(cost)reasons.push('普通 CPA 与有效 CPA 方向相反');
  if(rate)reasons.push('普通 CPA 与线索有效率同涨同跌');
  if(quality)reasons.push('关联质量待核对');
  if(ambiguous)reasons.push('指标别名或单位有冲突');
  const attention=!!current&&reasons.length>0;
  const scope=a.provenance.coverage==='complete'?'本次区间':'部分覆盖';
  const summary=scope+' · '+(reasons.length?reasons.join('，')+'，请人工复核':'线索质量对照');
  if(brief)return {attention,summary};
  const eligible=Array.isArray(window);
  const gap=eligible?(pairs.some(p=>p.status==='insufficient')?'部分组缺有效基数、消耗或深转化不足':''):window;
  return {attention,summary,pairCount:pairs.length,pairs:pairs.sort((a,b)=>rank(a)-rank(b)).slice(0,Math.min(64,limit)),gap,
    ...(eligible?{rule:{through,direction:guard.direction,threshold:guard.threshold,days:guard.days,minDeep:guard.minDeep||0}}:{})};
}
