// Private, read-only preparation for a domain agent. Never deliver a message
// or advance the caller's checkpoint here. Reuse the server's exact figures.
const previewLimit=3;
const labels={cost:'消耗',click:'点击数',deep:'转化数',imp:'曝光',ctr:'CTR',cvr:'CVR',cpa:'CPA'};
const order=['risk','recheck','manual','ready','wait'];
const captions={risk:'先查风险',recheck:'重新核对',manual:'待人工确认',ready:'可复核',wait:'等数据'};
const changed=(item,...codes)=>item.reasons?.some(r=>codes.includes(r.code));
const clean=value=>String(value??'').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim();
const name=value=>Array.from(clean(value)).slice(0,56).join('');
const percent=x=>Number.isFinite(x)?(x>=0.005?'+':'')+x.toFixed(2)+'%':'无有效比较基数';
const stale=()=>{throw Object.assign(Error('复核材料已变化，请从上次检查点重新读取。'),{status:409});};

const leadGap=item=>['failed','mismatch','expired','incomplete','unavailable','different_scope',
  'different_groups','different_aggregation'].includes(item.leadState);

const sourceGap=item=>item.progress?.gaps.some(code=>['READ_FAILED','STALE_SCOPE','MIXED_GROUPS'].includes(code));
const decisionRisk=item=>item.decisionReview?.signals.some(v=>v==='quality'||v==='ordering');
const decisionLabels={
  quality:'质量核查项转为需核对',ordering:'同一口径下组间高低次序反转',
  pending:'最新分析待产出',no_data:'最新分析已产出无数据',incomplete:'最新分析仍有证据缺口',
  not_comparable:'口径有变，无法直接比较',updated:'核查或覆盖情况已有更新',
  history:'期间曾出现风险，请与最新结果分开看'
};

function priority(item){
  if(item.allocation==='suspect'||item.leadAttention||decisionRisk(item))return 'risk';
  if(item.decisionReview||sourceGap(item)||item.state==='unavailable'||item.counts.paused||leadGap(item)||changed(item,'definition_changed','no_longer_ready',
    'figures_changed','leads_changed','allocation_changed'))return 'recheck';
  if(item.counts.manual)return 'manual';
  return item.state==='ready'?'ready':'wait';
}

function actions(item){
  const todo=[];
  if(item.allocation==='suspect')todo.push('核对实际入组和计划分流');
  if(item.leadAttention||leadGap(item))todo.push('核对有效线索和获客成本');
  if(item.decisionReview)todo.push('查看对应约定，核对原决定的分析依据');
  else if(changed(item,'condition_changed'))todo.push('核对当前约定和仍可读取的依据');
  if(sourceGap(item))todo.push('核对取数状态、分段和组别口径');
  if(item.counts.paused||changed(item,'definition_changed'))todo.push('重新确认分段和复核口径');
  if(changed(item,'figures_changed','leads_changed','no_longer_ready'))todo.push('核对最新数字和可能受影响的引用');
  if(item.state==='unavailable')todo.push('核对比较组和数据完整性');
  if(item.counts.manual)todo.push('确认人工前提');
  if(item.state==='ready')todo.push('查看已满足约定的草稿');
  if(item.counts.waiting)todo.push('等待配对数据或核查结果');
  return todo;
}

// Preserve every pair or withhold the numeric preview. No ranking by uplift,
// raw SID, upstream receipt, group name or new calculation of treatment effect.
function evidence(item,packet){
  const {coverage:c,draft,state}=packet;
  const facts=draft?.facts,lead=facts?.leadEvidence;
  if(state!=='ready'||!facts||c.segment!==item.segment||c.method!==item.method||c.source!==item.source||
    c.analysisMetric!==item.analysisMetric||c.pairedDays!==item.pairedDays||c.baselineDays!==item.baselineDays||
    c.allocation!==item.allocation||JSON.stringify(c.period)!==JSON.stringify(item.period)||
    lead?.state!==item.leadState||(lead?.attention??null)!==item.leadAttention)stale();
  const pairs=lead?.pairs??[];
  const expected=lead?.state==='matched'||lead?.state==='missing_base';
  if(!Array.isArray(pairs)||pairs.length!==(expected?facts.comparisons.length:0)||
    pairs.length&&item.method!=='ordinary')stale();
  const comparisons=facts.comparisons.map(({control,treatment,relative,reference,effect,controlValue,treatmentValue})=>{
    const values=c.method==='did'?{reference,effect}:{controlValue,treatmentValue};
    if(!pairs.length)return {control,treatment,relative,...values};
    const match=pairs.find(p=>p.controlIndex===control&&p.treatmentIndex===treatment);
    if(!match||![match.ordinary,match.effective].every(x=>x===null||Number.isFinite(x)))stale();
    return {control,treatment,relative,...values,ordinaryCPAChange:match.ordinary,effectiveCPAChange:match.effective};
  });
  return {comparisons,plan:facts.plan,places:c.places,aggregation:c.aggregation,limitations:draft.limitations};
}

function lines(item,notes){
  const {evidence:e,analysisMetric:metric,period:p,method,examples,counts}=item;
  const did=method==='did',parts=[];
  const id='AD-'+item.demandId,source=item.source==='external'?'外部取数':'工作区数据';
  const note=text=>{
    if(!text)return;
    const key=clean(text);
    if(!notes.has(key))notes.set(key,new Set());
    notes.get(key).add(id);
  };
  parts.push([captions[item.priority],name(item.title),id,...item.reasons.map(r=>r.message)].join(' · '));
  if(item.allocation==='suspect')parts.push(clean(item.risk));
  else note(item.risk);
  if(item.leadAttention||leadGap(item))parts.push(clean(item.leadMessage));
  else note(item.leadMessage);
  if(item.decisionReview){
    const {affected,signals}=item.decisionReview;
    parts.push('原决定关联的普通实验分析 · 涉及 '+affected+' 条约定 · '+signals.map(s=>decisionLabels[s]).join('，')+'。'+
      (did?'关联分析与当前 DID 的口径不同，不能代入本次比较。':''));
  }
  const days=did?'DID 基线 '+item.baselineDays+' 天，干预后配对 '+item.pairedDays+' 天':'普通实验配对 '+item.pairedDays+' 天';
  const period=p?p.start+' 至 '+p.through+(did?'（'+p.intervention+' 干预）':''):'';
  const aggregate={source_group_mean:'组均值',source_group_sum:'组总量'}[e?.aggregation];
  const excluded=p?.excluded?.filter(day=>day!==p.intervention)??[];
  parts.push(['第 '+item.segment+' 段',source,aggregate,period,days,
    excluded.length?'另排除 '+excluded.length+' 天':''].filter(Boolean).join(' · '));
  const progress=examples.map(x=>x.status==='ready'?(x.days?x.days+' 天约定已满足':'已满足复核约定'):clean(x.message));
  const next=item.progress?.nextDays;
  if(next&&!examples.some(x=>x.status==='waiting'&&x.days===next))
    progress.unshift('最近的天数约定 '+item.pairedDays+'/'+next+' 天，仍需核对全部前提');
  if(item.omitted)progress.push('另有 '+item.omitted+' 条约定未展开');
  parts.push(progress.join(' / '));
  if(e){
    if(e.comparisons.length<=2){
      for(const pair of e.comparisons){
        const hasLead='ordinaryCPAChange' in pair;
        const result=[labels[metric]||'主指标','实验组 '+pair.treatment+' 对比对照组 '+pair.control,
          metric==='cpa'&&hasLead?'':(did?'相对净变化 ':'相对变化 ')+percent(pair.relative),
          hasLead?'普通 CPA '+percent(pair.ordinaryCPAChange)+' · 有效 CPA '+percent(pair.effectiveCPAChange):''];
        parts.push(result.filter(Boolean).join(' · '));
      }
    }else parts.push('共 '+e.comparisons.length+' 对比较，数值见全部分组明细');
    for(const limit of e.limitations)if(limit!==item.risk)note(limit);
  }else if(counts.ready&&item.state==='unavailable')parts.push('暂时无法生成完整数字草稿');
  parts.push('下一步 · '+item.actions[0]);
  return parts.join('\n');
}

// An inbox may keep older unread projects. Selection and delivery are
// separate from reading, checking and formatting the current materials.
export async function prepareBrief(client,{current,changes},rows,caption,summary){
  const items=rows.map(item=>({...item,reasons:item.reasons??[],priority:priority(item),actions:actions(item),evidence:null}));
  items.sort((a,b)=>Number(!!b.fresh)-Number(!!a.fresh)||
    order.indexOf(a.priority)-order.indexOf(b.priority)||Number(a.demandId)-Number(b.demandId));
  const preview=items.slice(0,previewLimit);
  const details=preview.filter(i=>i.state==='ready');
  for(const item of details){
    const packet=await client.reviewMaterials(item.demandId,item.revision);
    item.evidence=evidence(item,packet);
  }
  // A later drill-down must not cause an earlier withdrawn project to be
  // returned. One fresh directory check fences membership and input versions.
  if(details.length||changes.pages>1){
    const page=await client.reviewBrief({track:true,revision:changes.revision});
    if(page.tracker!==changes.checkpoint.tracker||page.asOf!==changes.asOf)stale();
  }
  const now=Date.now();
  if(new Date(now+28800000).toISOString().slice(0,10)!==changes.asOf||
    current.some(item=>item.validUntil&&Date.parse(item.validUntil)<=now))stale();
  const risks=current.filter(item=>priority(item)==='risk').length;
  const omitted=items.length-preview.length;
  const title='实验复核 · '+changes.asOf+' 北京时间 · '+caption;
  const flags=[risks&&risks+' 个有风险提示',changes.counts.waiting&&changes.counts.waiting+' 个仍在等待',
    changes.counts.needsHuman&&changes.counts.needsHuman+' 个需人工确认或核对口径'].filter(Boolean);
  const scope=['可见 '+changes.activeProjects+' 个在跑项目',changes.currentCount+' 个有共享约定',...flags].join('，')+
    (flags.length>1?'。各项可能重叠。':'。');
  const notes=new Map(),blocks=preview.map(item=>lines(item,notes));
  const limits=Array.from(notes,([note,ids])=>(ids.size===preview.length?'':Array.from(ids).join('、')+' · ')+note);
  const text=[title,[summary,scope].filter(Boolean).join('\n'),...blocks,omitted?'其余 '+omitted+' 个项目见结构化清单。':'',
    limits.length?'以上项目的判断边界\n'+limits.join('\n'):'','仅供复核，放量须人工决定。'].filter(Boolean).join('\n\n');
  return {currentRisks:risks,items,previewCount:preview.length,text};
}

export async function dailyBrief(client,snapshot){
  const {changes,current}=snapshot,initial=changes.mode==='baseline';
  const rows=initial?current:changes.items;
  const summary=initial?'':rows.length?'本次有 '+rows.length+' 个项目变化。':'本次未发现变化，仍需留意已有风险与约定。';
  const result=await prepareBrief(client,snapshot,rows,initial?'首次核对':'与上次相比',summary);
  return {...changes,view:'review-daily',...result,quiet:!rows.length};
}
