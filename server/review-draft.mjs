// Deterministic first draft. No message content, user names, group names,
// raw SIDs or connector details are retained in the personal event. Group
// ordinals refer to the arms present when the comparison was measured.
const leadCaveat='转化量不代表去重有效线索，请另核对线索质量和有效 CPA。';
const metricLabels={cost:'消耗',click:'点击数',deep:'转化数',imp:'曝光',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
const units={cost:' 元',cpa:' 元',ctr:'%',cvr:'%'};
const decimal=n=>Number.isFinite(n)?Number(n.toFixed(2)).toFixed(2):'—';
const signed=n=>(n>=0.005?'+':'')+decimal(n);
const plain=value=>String(value??'').replace(/[\r\n\t\[\]<>*`]/g,' ').trim();
const dateAfter=day=>new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
const relative=(diff,base)=>base>0&&Number.isFinite(diff/base*100)?diff/base*100:null;
const time=iso=>new Date(Date.parse(iso)+28800000).toISOString().slice(0,16).replace('T',' ');

export function prepareReviewDraft(stage,run,coverage){
  if(!coverage.comparable||coverage.failed||coverage.incomplete||!coverage.period)return;
  const {method,analysisMetric:metric,source}=coverage,did=method==='did';
  const pairs=did?run.overview.didPairs:run.overview.pairs;
  // All comparisons or none. Never quietly quote just the best arm.
  if(!pairs?.length||pairs.length!==coverage.required||pairs.length>64||!Object.hasOwn(metricLabels,metric))return;
  const core=globalThis.FlowExperimentCore,bounds=core.limits(stage,method);
  const group=(role,id)=>{
    const byRole=(run.arms||[]).filter(a=>a.role===role);
    const index=byRole.findIndex(a=>a.id===id);
    return index<0?1:index+1;
  };
  const comparisons=[];
  for(const pair of pairs){
    const control=group('control',pair.control),treatment=group('treatment',pair.treatment);
    if(did){
      const {reference,effect}=pair.values[metric];
      if(![reference,effect].every(Number.isFinite))return;
      comparisons.push({control,treatment,reference,effect,relative:relative(effect,reference)});
    }else{
      const a=core.metric(pair.a,metric),b=core.metric(pair.b,metric);
      if(![a,b].every(Number.isFinite))return;
      comparisons.push({control,treatment,controlValue:a,treatmentValue:b,relative:relative(b-a,a)});
    }
  }
  const shares=core.knownArms(stage).map(a=>a.share);
  const allocation=shares.length<2||!shares.every(n=>Number.isFinite(+n)&&+n>0)?'unknown':
    new Set(shares.map(Number)).size>1?'unequal':'equal';
  const rate=['ctr','cvr','cpa'].includes(metric);
  const caveats=[coverage.risk];
  if(did)caveats.push('DID 未核实平行趋势和同期干预，净变化不能单独证明因果。');
  if(!rate&&allocation!=='equal')caveats.push((allocation==='unequal'?'计划分流不等':'计划分流信息不足')+'，规模差异可能受流量影响，本稿未按流量折算。');
  if(stage.expStartMode==='inherit')caveats.push('沿用上段起点，重叠期按本段分组计算，不能与上段相加。');
  if(metric==='cpa'||metric==='deep')caveats.push(leadCaveat);
  return {schemaVersion:1,overviewKey:globalThis.ProjectDocs.overviewKey(stage,run,method,source,metric,bounds),
    comparisons,allocation,caveats,questions:[did?'空转期走势是否可比，干预后还有其他变化吗？':'各组流量结构和观察期是否可比？',
      '主指标和护栏是否同向，还需要哪些证据？']};
}

function dataLines(c,d,labels){
  const did=c.method==='did',k=c.analysisMetric,unit=units[k]||'',rate=k==='ctr'||k==='cvr';
  const label=(role,i)=>plain(labels?.[role]?.[i-1])||((role==='control'?'对照组':'实验组')+' '+i);
  return d.comparisons.map(r=>{
    const control=label('control',r.control),treatment=label('treatment',r.treatment);
    const who=treatment+' 对比 '+control;
    if(did)return who+' · 推算日均 '+decimal(r.reference)+unit+' · 净变化 '+signed(r.effect)+(rate?' 个百分点':unit)+
      (r.relative==null?' · 推算值非正或超出范围，不算相对变化':' · 相对净变化 '+signed(r.relative)+'%');
    return who+' · 对照 '+decimal(r.controlValue)+unit+' → 实验 '+decimal(r.treatmentValue)+unit+
      (rate?' · 相差 '+signed(r.treatmentValue-r.controlValue)+' 个百分点':'')+
      (r.relative==null?' · 对照值为零或超出范围，不算涨幅':' · 相对变化 '+signed(r.relative)+'%');
  });
}

function leadLines(lead,labels,compact=false){
  if(!lead?.pairs)return lead?[lead.date&&plain(lead.date),lead.message].filter(Boolean).join(' · '):'';
  const change=(n,unit)=>n==null?'暂不可比':signed(n)+unit;
  const name=(role,index)=>plain(labels?.[role]?.[index-1])||((role==='control'?'对照组':'实验组')+' '+index);
  const pairs=lead.pairs.map(p=>'- '+name('treatment',p.treatmentIndex)+' 对比 '+name('control',p.controlIndex)+
    ' · 普通 CPA '+change(p.ordinary,'%')+' · 有效 CPA '+change(p.effective,'%')+
    ' · 线索有效率变化 '+change(p.ratePoints,' 个百分点')+(p.costConflict?' · 成本反向，请核对':''));
  const range='同范围逐日核对 '+lead.days+' 天 · '+(lead.aggregation==='group_sum'?'组总量':'合并加权');
  if(compact)return [lead.message,range+' · 数据截至 '+lead.dataThrough,...pairs].join('\n');
  return [lead.message,range+' · '+plain(lead.source)+' · '+plain(lead.skill.id)+' v'+plain(lead.skill.version),
    '生成于 '+time(lead.generatedAt)+' 北京时间 · 数据截至 '+lead.dataThrough+' · 回执 '+lead.receipt,
    ...pairs,'按区间累计消耗分别除以深转化数和去重有效线索数。仅作对照，不能代替放量判断。'].join('\n');
}

// One presentation of the same figures for a multi-project discussion.
// No receipt, upstream labels or raw group names in the copyable text.
export function discussionFigures(coverage,draft){
  const {facts,armRefs,limitations}=draft,lead=facts.leadEvidence;
  const plan=armRefs?.length&&armRefs.every(a=>Number.isFinite(a.plannedPercent)&&a.plannedPercent>0)?
    armRefs.map(({role,index,plannedPercent})=>({role,index,plannedPercent}))
      .sort((a,b)=>a.role===b.role?a.index-b.index:a.role==='control'?-1:1):null;
  const groups=plan?.map(a=>(a.role==='control'?'对照组 ':'实验组 ')+a.index+' '+a.plannedPercent+'%');
  const {state,message,attention,days,aggregation,dataThrough,date,pairs}=lead;
  return {
    figures:{comparisons:facts.comparisons,plan:facts.plan,groups:plan,limitations,
    leads:{state,message,attention,days,aggregation,dataThrough,date,
      pairs:pairs?.map(({controlIndex,treatmentIndex,ordinary,effective,ratePoints,costConflict,rateConflict})=>
        ({controlIndex,treatmentIndex,ordinary,effective,ratePoints,costConflict,rateConflict}))}},
    lines:[groups?'计划流量 · '+groups.join('、'):'未取得可逐组对应的计划流量',
      ...dataLines(coverage,facts),...(pairs?[leadLines(lead,null,true)]:[])]
  };
}

export function reviewMeasurementPeriod(coverage){
  const {method,analysisMetric:metric,period:p}=coverage,did=method==='did';
  const span=did?'空转期 '+p.start+' 至 '+p.baselineEnd+'（'+coverage.baselineDays+' 天）\n干预后 '+dateAfter(p.intervention)+' 至 '+p.through:
    p.start+' 至 '+p.through;
  const rule=did?'按日计算后取均值，排除干预日 '+p.intervention:
    ['ctr','cvr','cpa'].includes(metric)?'本段按配对数据汇总计算，未做分流折算':'配对日累计原值，未做分流折算';
  return {span,rule,label:metricLabels[metric]};
}

// The current service read and the personal editor share all numeric
// calculations and wording. Only a personal event has a frozen trigger.
function sections(id,coverage,draft,labels,lead,verified){
  const {segment,method,source,places,period:p,analysisMetric:metric,versions}=coverage;
  const did=method==='did',{span,rule,label}=reviewMeasurementPeriod(coverage);
  const sourceLabel=source==='external'?'外部取数':'工作区数据';
  const aggregate={source_group_mean:'源端组均值',source_group_sum:'源端组总量',workspace:'工作区观测'}[coverage.aggregation];
  const meta=['AD-'+id,'第 '+segment+' 段',sourceLabel,aggregate&&source==='external'&&aggregate,
    did?'DID':'普通实验',label].filter(Boolean).join(' · ');
  const lines=dataLines(coverage,draft,labels);
  const block=[meta,span+'（'+coverage.pairedDays+' 个完整配对日）',
    '版位 '+(places.map(plain).join('、')||'全部')+' · '+rule,verified,
    p.excluded.some(v=>v!==p.intervention)&&'不计入 '+p.excluded.filter(v=>v!==p.intervention).join('、'),
    versions.length&&'数据版本 '+plain(versions[0]),...lines.map(v=>'- '+v),
    lead&&'\n## 有效线索核对\n'+leadLines(lead,labels)].filter(Boolean).join('\n');
  const caveats=lead?.pairs?draft.caveats.filter(s=>s!==leadCaveat):draft.caveats;
  const body=['## 实验数据\n'+block,'## 判断边界\n'+caveats.map(x=>'- '+plain(x)).join('\n'),
    '## 待核对\n'+draft.questions.map(x=>'- '+x).join('\n'),'## 我的结论与下一步\n'].join('\n\n');
  const facts={method,metric,pairedDays:coverage.pairedDays,baselineDays:coverage.baselineDays,period:p,
    comparisons:draft.comparisons,allocation:coverage.allocation,plan:draft.allocation,...(lead?{leadEvidence:lead}:{})};
  return {body,facts,caveats,block,lines};
}

// Assemble Markdown only for a subsequent authorized read. Links point to
// exact shared revisions. A person has to explicitly take it into the editor.
export function reviewDocument(event,coverage,draft,labels,updated=false,lead=null){
  const {segment,method,source,period:p,analysisMetric:metric,pairedThrough}=coverage;
  const verified=event.evidence.verification?.state==='passed'?'触发时另核对了有效线索去重，是否仍适用请回查原约定。':'';
  const {block,lines,body:content,facts}=sections(event.demand,coverage,draft,labels,lead,verified);
  const reference={segment,source,method,analysisMetric:metric,period:p,pairedThrough,overviewKey:draft.overviewKey,lines};
  const basis=globalThis.ProjectDocs.basis(reference,block);
  const link=(name,n)=>'['+name+' v'+n.version+'](#projects/'+event.demand+'/memory/'+n.id+'/v'+n.version+')';
  const references=[link('复核约定',event.note)];
  if(event.evidence.decision)references.push(link('同次决定',event.evidence.decision));
  const body=['> 助理整理 · '+(updated?'按最新数据重算':'触发时快照')+' · 提醒于 '+time(event.created)+' 北京时间 · 待人工确认',
    references.join(' · '),content].join('\n\n');
  return {kind:'实验分析',assistant:'local',basis,body,facts};
}

// No event, personal disposition, SID, private text, or opaque UI basis.
export function currentReviewMaterials(read){
  const {result,draft,armRefs}=read;
  const {demandId,active,coverage,checks,leadEvidence,...scope}=result;
  const ready=checks.filter(c=>c.status==='ready');
  const state=!active?'inactive':!checks.length?'no_rule':ready.length?draft?'ready':'unavailable':
    checks.some(c=>c.status==='waiting')?'waiting':'needs_human';
  const out={...scope,demandId,view:'materials',state,active,coverage,checks,
    requiresHumanDecision:true,scope:'current_shared',draft:null};
  if(state!=='ready')return out;
  const lead=leadEvidence??{state:'missing_grant',message:'未授权读取线索证据，不能判断有效 CPA。'};
  const {body,facts,caveats}=sections(demandId,coverage,draft,null,lead,'');
  const basis=ready.map(c=>({note:c.note,decision:c.decision,verification:c.verification}));
  out.draft={basis,facts,armRefs,limitations:caveats,questions:draft.questions,
    body:'> 当前分段复核草稿 · 按最新可用数据核对 · 仅限已满足的约定 · 待人工判断\n\n'+body};
  return out;
}
