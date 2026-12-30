// Read two current, separately submitted attempts from one authorized
// snapshot. Never publish corrections or choose the more favorable source.
import {agentDigest} from './project-revisions.mjs';
import {checkLeadPaths} from './lead-paths.mjs';
import {leadReview} from './lead-review.mjs';
import {sameAmount} from './review-leads.mjs';
import {leadMeasures} from '../adapters/project/contract.mjs';

const ordered=items=>[...items].sort();
const sameSet=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
const date=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
const receipt=id=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
const maxChoices=12;

function parse(params,bad){
  const question=params.get('question'),receipts=params.get('receipts')?.split(',');
  const start=params.get('start'),through=params.get('through'),excluded=params.get('exclude')?.split(',')||[];
  if(question!==null&&!/^[\w.:-]{1,100}$/.test(question)||
    receipts&&(receipts.length!==2||!receipts.every(receipt)||receipts[0]===receipts[1])||
    (start!==null||through!==null)&&(!date(start)||!date(through)||start>through)||
    excluded.length>31||excluded.length!==new Set(excluded).size||
    excluded.some(d=>!date(d)||start&&(d<start||d>through)))bad();
  return {question,receipts,start,through,excluded:ordered(excluded)};
}

function source({receipt,status,attempt:a}){
  const {provider,coverage,dataThrough}=a.provenance;
  const {startDate,endDate,excludedDates,placements,armIds,aggregation}=a.scope;
  return {receipt,status,question:a.question,sourceLabel:a.sourceLabel,skill:a.skill,provider,coverage,dataThrough,
    generatedAt:a.generatedAt,receivedAt:a.receivedAt,coveredDays:a.coveredDays,eligibleDays:a.eligibleDays,
    daily:!!a.leadDays,scope:{startDate,endDate,excludedDates,placements,armIds,aggregation}};
}

// Keep the original period as well as the local exploration. Never average
// daily CPAs, impute missing dates, normalize by impressions or reuse facts
// from a longer interval after removing days.
function aggregate(a,dates){
  const slice={...a,leadDays:dates.map(d=>a.byDate.get(d))};
  const totals=leadMeasures(slice).values;
  const groups=Object.fromEntries(a.scope.armIds.map(id=>{
    const {spend,deep,valid_leads:valid,validCpa}=totals[id];
    return [id,{spend,deep,valid,validCpa}];
  }));
  const pairs=leadReview(slice,{limit:64}).pairs;
  return {groups,pairs};
}

function dailyChanges(left,right,dates){
  const changes=[];
  for(const d of dates)for(const armId of ordered(left.scope.armIds)){
    const l=left.byDate.get(d).groups[armId],r=right.byDate.get(d).groups[armId];
    for(const field of ['spend','deep','valid']){
      if(field==='spend'?sameAmount(l[field],r[field]):l[field]===r[field])continue;
      changes.push({date:d,armId,field,left:l[field],right:r[field],delta:r[field]-l[field]});
    }
  }
  return changes;
}

function compareWindow(left,right,start,through,excluded){
  const dates=ordered([...left.byDate.keys()]).filter(d=>d>=start&&d<=through&&!excluded.includes(d));
  const a=aggregate(left,dates),b=aggregate(right,dates);
  const changes=dailyChanges(left,right,dates);
  // A sign flip either side of an exact tie can be entirely due to the
  // spend tolerance already used by dailyChanges. Deep conversions and
  // unrelated arms must not turn it into a valid-CPA direction alert.
  const changedCosts=new Set(changes.filter(c=>c.field!=='deep').map(c=>c.armId));
  const pairs=a.pairs.map(({control,treatment,effective})=>{
    const other=b.pairs.find(p=>p.control===control&&p.treatment===treatment).effective;
    const opposite=effective===null||other===null?null:effective<0&&other>0||effective>0&&other<0;
    const pair={control,treatment,leftPct:effective,rightPct:other,opposite};
    return opposite&&!changedCosts.has(control)&&!changedCosts.has(treatment)?
      {...pair,opposite:false,withinAmountTolerance:true}:pair;
  });
  const missingBase=pairs.some(p=>p.opposite===null);
  const state=changes.length?'different':missingBase?'missing_base':'matched';
  const message=(changes.length?changes.length+' 处逐日差异，请先核对 '+changes[0].date+'。':'逐日基础量一致。')+
    (pairs.some(p=>p.opposite)?'两路有效 CPA 变化方向相反。':'')+
    (pairs.some(p=>p.withinAmountTolerance)?'金额精度内的尾差未计入反向变化。':'')+
    (missingBase?'部分组缺有效线索或对照基数，相应涨幅留空。':'');
  return {state,message,startDate:start,endDate:through,excludedDates:excluded,pairedDays:dates.length,
    left:a.groups,right:b.groups,pairs,changes};
}

function evaluate(out,rows,places,selection,bad,apps){
  const [a,b]=rows.map(r=>r.attempt);
  const {startDate,endDate,excludedDates,armIds,placements,aggregation}=a.scope;
  const relation=a.provenance.provider===b.provenance.provider?
    a.provenance.jobRef===b.provenance.jobRef?'same_job':'same_provider':
    a.connector===b.connector?'same_connector':'unknown';
  out.lineage={relation,independence:'unknown',message:({
    same_job:'来源和作业标识相同，不能视作两次独立验证。',
    same_provider:'两份结果来自同一登记来源，可能共用上游。',
    same_connector:'两份结果由同一应用提交，可能共用上游。',
    unknown:'不同应用和来源标识不能证明上游独立。'
  })[relation]};
  const check=checkLeadPaths([a,b],apps,relation);
  if(check){
    out.lineage.check=check;
    if(check.state!=='unregistered'||relation==='unknown')out.lineage.message=check.message;
  }
  out.questionId=a.question.id;
  const gap=(state,reason,message)=>({...out,state,reason,message});
  if(rows.some(r=>r.attempt.provenance.coverage!=='complete'))
    return gap('waiting','coverage','最新回执尚未完整覆盖，保留两边的实际水位，不借用之前的成功值。');
  if(check?.state==='incompatible'){
    const mismatch=['definition','attribution'].filter(k=>check[k]==='different');
    return {...gap('not_comparable','lead_rules',check.message),mismatch};
  }
  if(check?.state==='changed'||check?.state==='invalid')
    return gap('needs_review','lead_registration',check.message);
  const mismatch=['startDate','endDate','aggregation'].filter(k=>a.scope[k]!==b.scope[k]);
  for(const key of ['excludedDates','placements','armIds'])if(!sameSet(a.scope[key],b.scope[key]))mismatch.push(key);
  if(a.primaryMetric!==b.primaryMetric)mismatch.push('primaryMetric');
  if(mismatch.length)return {...gap('not_comparable','scope','两份回执的分析范围或口径不同，请核对差异项。'),mismatch};
  if(!['group_sum','pooled_weighted'].includes(aggregation))
    return gap('not_comparable','aggregation','组均值或 SID 宏平均不参与逐日合计核对。');
  if(!a.leadDays||!b.leadDays)return gap('waiting','missing_daily','还缺逐日消耗、深转化和去重有效线索，区间指标无法定位日期。');
  if(rows.some(r=>r.status!=='ready'||r.attempt.limitations.length))
    return gap('needs_review','quality','关联质量、缺失指标或回执局限待核查。排除日期不能消除这些风险。');
  const controls=a.arms.filter(g=>g.role==='control').length;
  if(!a.allLeadArms||!b.allLeadArms||controls*(armIds.length-controls)>64||
    !a.arms.every(g=>b.arms.some(h=>g.id===h.id&&g.role===h.role&&g.plannedPercent===h.plannedPercent)))
    return gap('not_comparable','groups','本段实验臂或计划分流无法一一对应，或超过 64 对比较。');
  for(const x of [a,b])x.byDate=new Map(x.leadDays.map(day=>[day.date,day]));
  if(!sameSet(a.byDate.keys(),b.byDate.keys())||[a,b].some(x=>x.byDate.size!==x.eligibleDays||x.byDate.size!==x.leadDays.length))
    return gap('not_comparable','days','两路日期未逐日配对。');
  out.allPlacements=sameSet(placements,new Set(places.map(p=>p.trim()).filter(Boolean)));
  out.arms=a.arms.map(({id,role,plannedPercent})=>({id,role,plannedPercent}));
  const {excluded,start,through}=selection,from=start||startDate,to=through||endDate;
  if(from<startDate||to>endDate||excluded.some(d=>!a.byDate.has(d)&&!excludedDates.includes(d))||
    ![...a.byDate.keys()].some(d=>d>=from&&d<=to&&!excluded.includes(d)))bad();
  const original=compareWindow(a,b,startDate,endDate,ordered(excludedDates));
  // Reapplying the same exclusion from Workspace is idempotent. A report
  // may narrow an existing receipt but can never restore days it omitted.
  const omitted=ordered(new Set([...excludedDates.filter(d=>d>=from&&d<=to),...excluded]));
  const adjusted=from!==startDate||to!==endDate||omitted.length!==excludedDates.length;
  const exploration=adjusted?compareWindow(a,b,from,to,omitted):null;
  return {...out,state:original.state,message:original.message,original,exploration,
    limitations:['仅核对这两份已存回执，线索定义、归因规则与实际入组仍需核实。',
      ...(adjusted?['探索范围只用于敏感性分析，原范围差异和正式复核保持不变。']:[])]};
}

// Only a receipt that was once newest on arrival can be a predecessor.
// In descending generation order, a later-generated receipt with a lower
// sequence already existed when this one arrived. Such late arrivals can
// identify a lead topic but must never invent a change in its visible values.
function leadHeads(checks=false){
  const history=checks?`, effective AS (
    SELECT seq,receipt,pos,eligible,lead(seq) OVER (PARTITION BY topic ORDER BY pos) prior_seq
    FROM ranked WHERE earlier_arrival IS NULL OR seq<earlier_arrival
  )`:'';
  return `, ranked AS (
    SELECT seq,receipt,row_number() OVER timeline pos
      ${checks?`,topic,max(eligible) OVER (PARTITION BY topic) eligible,
        min(seq) OVER (timeline ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) earlier_arrival`:''}
    FROM allowed WINDOW timeline AS (PARTITION BY topic ORDER BY generated_at DESC,seq DESC)
  )${history}, heads AS MATERIALIZED (
    SELECT r.seq,r.receipt,${checks?'r.eligible,r.prior_seq,':''}p.payload->>'$.question.id' qid,
      json_type(p.payload,'$.leadDays')='array' daily,p.connector,p.payload->>'$.skill.id' skill
    FROM ${checks?'effective':'ranked'} r JOIN project_analysis p ON p.seq=r.seq
    WHERE r.pos=1 AND json_type(p.payload,'$.scope.did') IS NULL AND json_type(p.payload,'$.question.id')='text'
  )`;
}

export async function compareLeadSources(db,{company,apps=[],id,params,access,args,status,bad,conflict,missing}){
  const selection=parse(params,bad),{question,receipts}=selection;
  // Rank *before* looking for daily data. A pending correction invalidates
  // the old attempt. The list, its payloads and grants share one DB snapshot.
  const filter=receipts?'receipt IN (?,?)':question?'qid=?':
    'qid IN (SELECT qid FROM heads WHERE daily)';
  const {results}=await db.prepare(access+leadHeads()+`, choices AS (
    SELECT * FROM heads WHERE ${filter} ORDER BY qid,connector,skill LIMIT ${maxChoices+1}
  )
  SELECT v.record_version,v.segment,v.places,c.receipt,p.payload,${status} status
    FROM visible v LEFT JOIN choices c ON 1 LEFT JOIN project_analysis p ON p.seq=c.seq
    ORDER BY c.qid,c.connector,c.skill`)
    .bind(...args,...(receipts||(question?[question]:[]))).all();
  if(!results.length)missing();
  const rows=results.filter(r=>r.receipt).map(r=>({...r,attempt:JSON.parse(r.payload)}));
  if(receipts){
    if(rows.length!==2||question&&rows.some(r=>r.attempt.question.id!==question))conflict();
    if(rows[0].receipt!==receipts[0])rows.reverse();
    if(rows[0].attempt.question.id!==rows[1].attempt.question.id)bad();
  }
  const {record_version,segment,places}=results[0];
  const out={schemaVersion:1,view:'lead-comparison',company,demandId:id,demandVersion:record_version,
    timezone:'Asia/Shanghai',segment,method:'ordinary',requiresHumanDecision:true,
    sources:rows.slice(0,maxChoices).map(source),more:rows.length>maxChoices};
  if(!out.more&&new Set(rows.map(r=>r.attempt.question.id)).size===rows.length)
    return {...out,state:'waiting',reason:'sources',message:'需要两份当前分段、同一显式问题的普通实验逐日回执。'};
  if(rows.length>2)
    return {...out,state:'choose',message:'有多份候选，请指定同一问题下的两条当前回执。'};
  return evaluate(out,rows,JSON.parse(places),selection,bad,apps);
}

// Replay one preceding effective receipt per source in reverse arrival
// order. Never compare both predecessors together unless that exact pair
// was visible. A repeated publication of the same numbers may follow the
// other side's change. Stop at the first gap or scope boundary.
function recentChange(rows,places,bad,apps,original){
  const active=[...rows];
  let latest=original;
  for(let step=0;step<2;step++){
    const sourceIndex=active[0].seq>active[1].seq?0:1;
    const head=active[sourceIndex],now=head.attempt;
    if(!head.prior_payload)return;
    const prior={receipt:head.prior_receipt,seq:head.prior_seq,status:head.prior_status,attempt:JSON.parse(head.prior_payload)};
    const old=prior.attempt;
    const blocked=(reason,message,mismatch)=>({kind:'unavailable',sourceIndex,reason,message,mismatch});
    if(old.leadPathStamp!==now.leadPathStamp||old.skill.version!==now.skill.version||
      old.provenance.provider!==now.provenance.provider)
      return blocked('method','此路的取数来源、登记或方法版本已变，无法按同口径解释前后变化。');
    active[sourceIndex]=prior;
    const before=evaluate({},active,places,{excluded:[]},bad,apps);
    if(!before.original)return blocked(before.reason,before.state==='not_comparable'?
      '上次两路范围或口径不一致，不能判定数据被订正。':'上次两路缺少完整可信的逐日结果，无法比较前后变化。',before.mismatch);
    const edits=dailyChanges(old,now,ordered(now.byDate.keys()));
    if(!edits.length){
      if(latest.state!==before.original.state)return;
      latest=before.original;
      continue;
    }
    const {date,armId,field,left:from,right:to,delta}=edits[0];
    const pair=latest.pairs.find(p=>p.control===armId||p.treatment===armId);
    const previous=before.original.pairs.find(p=>p.control===pair.control&&p.treatment===pair.treatment);
    const key=sourceIndex===0?'leftPct':'rightPct';
    const previousState=before.original.state;
    const kind=previousState==='different'&&latest.state==='matched'?'aligned':
      previousState==='matched'&&latest.state==='different'?'diverged':'revised';
    return {kind,sourceIndex,previousState,currentState:latest.state,skippedRepeat:step===1,
      previousReceipt:prior.receipt,receipt:head.receipt,peerReceiptAtChange:active[1-sourceIndex].receipt,
      previousAt:old.receivedAt,at:now.receivedAt,changedValues:edits.length,
      firstChange:{date,armId,field,from,to,delta},
      examplePair:{control:pair.control,treatment:pair.treatment,beforePct:previous[key],afterPct:pair[key]},
      message:({aligned:'上次有差异，本次逐日基础量一致。请复核引用旧数值的判断。',
        diverged:'上次逐日基础量一致，本次出现差异。请先核对变化日期。',
        revised:'同一来源的逐日基础量有变化。请复核引用旧数值的判断。'})[kind]};
  }
}

const checksSize=8;

// Project the exact same comparison as the two-receipt view. Keep evidence
// pointers and a single example instead of returning every day for each arm.
function summarize(rows,places,bad,apps){
  const {n:sourceCount,question}=rows[0];
  const base={question:JSON.parse(question),sourceCount,sources:[]};
  if(sourceCount>2)return {...base,state:'choose',message:'有多份当前回执，请按问题查看来源后指定两份。'};
  const attempts=rows.map(r=>({...r,attempt:JSON.parse(r.payload)}));
  base.sources=attempts.map(r=>{
    const {receipt,status,daily,sourceLabel,skill,provider,coverage,dataThrough,generatedAt,coveredDays,eligibleDays}=source(r);
    return {receipt,status,daily,sourceLabel,skill,provider,coverage,dataThrough,generatedAt,coveredDays,eligibleDays};
  });
  if(sourceCount===1)return {...base,state:'waiting',reason:'sources',message:'当前只能看到一份回执，还缺另一条取数路径。'};
  const {state,reason,message,mismatch,lineage,allPlacements,original}=evaluate({},attempts,places,{excluded:[]},bad,apps);
  const item={...base,state,reason,message,mismatch,lineage};
  if(original){
    const change=recentChange(attempts,places,bad,apps,original);
    if(change)item.recentChange=change;
    const {startDate,endDate,excludedDates,pairedDays,changes,pairs}=original;
    const {aggregation,placements}=attempts[0].attempt.scope;
    const opposite=pairs.filter(p=>p.opposite);
    item.original={startDate,endDate,excludedDates,pairedDays,aggregation,placements,allPlacements,
      changeCount:changes.length,firstChange:changes[0]||null,pairCount:pairs.length,oppositePairs:opposite.length,
      missingPairs:pairs.filter(p=>p.opposite===null).length,examplePair:opposite[0]||pairs[0]};
  }
  return item;
}

export async function readLeadChecks(db,{company,apps,id,params,access,args,status,priorStatus,page,withIndex,expanded,audience,bad,conflict,missing}){
  // Read up to four normal pages for opt-in scans. Keep page numbers and
  // the reader-bound revision identical so any result can reopen in place.
  const span=expanded?4:1;
  const expected=params.get('revision');
  if(expected!==null&&!/^[0-9a-f]{64}$/.test(expected)||page>1&&!expected)bad();
  // An opt-in handoff binds all immutable receipts, even later pages and
  // unselected candidates. Keep the normal reader-bound cursor unchanged.
  const proof=withIndex?`CASE WHEN s.seq IS NULL OR s.seq=(SELECT max(latest) FROM batch) THEN
    (SELECT json_group_array(json_array(h.connector,h.receipt,old.receipt) ORDER BY h.seq)
      FROM heads h JOIN topics t ON t.qid=h.qid
      LEFT JOIN project_analysis old ON t.n=2 AND old.seq=h.prior_seq) END proof,`:'';
  // Group before paging. At most two current sources and one predecessor
  // each. Bind every page to both sets of visible evidence, in one read.
  const {results}=await db.prepare(access+leadHeads(true)+`, topics AS MATERIALIZED (
    SELECT qid,count(*) n,max(seq) latest FROM heads GROUP BY qid HAVING max(eligible)=1
  ), batch AS MATERIALIZED (
    SELECT * FROM topics ORDER BY latest DESC LIMIT ? OFFSET ?
  ), selected AS (
    SELECT b.latest,b.n,h.* FROM batch b JOIN heads h ON h.qid=b.qid AND (b.n<=2 OR h.seq=b.latest)
  )
  SELECT v.record_version,v.segment,v.places,(SELECT count(*) FROM topics) total,
    CASE WHEN s.seq IS NULL OR s.seq=(SELECT max(latest) FROM batch) THEN
      (SELECT json_group_array(json_array(seq,prior_seq)) FROM (
        SELECT h.seq,CASE WHEN t.n=2 THEN h.prior_seq END prior_seq
        FROM heads h JOIN topics t ON t.qid=h.qid ORDER BY h.seq
      )) END stamp,
    ${proof}
    s.qid,s.n,s.seq,s.receipt,p.payload->'$.question' question,
    CASE WHEN s.n<=2 THEN p.payload END payload,CASE WHEN s.n<=2 THEN ${status} END status,
    prior.seq prior_seq,prior.receipt prior_receipt,prior.payload prior_payload,
    CASE WHEN prior.seq IS NOT NULL THEN ${priorStatus} END prior_status
    FROM visible v LEFT JOIN selected s ON 1 LEFT JOIN project_analysis p ON p.seq=s.seq
    LEFT JOIN project_analysis prior ON s.n=2 AND prior.seq=s.prior_seq
    ORDER BY s.latest DESC,s.connector,s.skill`)
    .bind(...args,checksSize*span,(page-1)*checksSize).all();
  if(!results.length)missing();
  const {record_version:demandVersion,segment,places,total}=results[0];
  const profiles=apps.filter(a=>a.enabled&&a.actions.includes('analysis.submit')&&a.demandIds.includes(id))
    .map(a=>[a.id,a.generation,a.leadSource?.stamp||!!a.leadSource?.invalid]).sort(([a],[b])=>a.localeCompare(b));
  const revision=await agentDigest(['lead-checks-v1',company,id,demandVersion,segment,audience,
    results.find(r=>r.stamp).stamp,profiles]);
  if(expected&&expected!==revision)conflict();
  let index;
  if(withIndex){
    const heads=JSON.parse(results.find(r=>r.proof).proof);
    const visible=new Set(heads.map(([connector])=>connector));
    // Title edits belong to the project comparison. A producer with no
    // evidence for this project must not change its analysis comparison.
    index=await agentDigest(['lead-handoff-v1',company,id,segment,heads,profiles.filter(([key])=>visible.has(key))]);
  }
  const groups=Map.groupBy(results.filter(r=>r.receipt),r=>r.qid);
  const placements=JSON.parse(places);
  return {schemaVersion:1,view:'lead-checks',company,demandId:id,demandVersion,segment,timezone:'Asia/Shanghai',
    method:'ordinary',requiresHumanDecision:true,state:total?'available':'no_visible_evidence',
    page,revision,...(withIndex?{index}:{}),...(expanded?{span}:{}),total,
    next:total>(page+span-1)*checksSize?page+span:null,
    items:[...groups.values()].map(rows=>summarize(rows,placements,bad,apps))};
}
