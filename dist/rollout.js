'use strict';

const rolloutMetrics={cpa:'普通 CPA',valid_cpa:'有效 CPA',cvr:'CVR',ctr:'CTR',deep:'深转化',cost:'消耗'};
const effectiveCpaGap='有效 CPA 待人工核对。本表缺少逐日去重有效线索，普通 CPA 不能替代。请在项目分析回执核对线索质量与连续日。';
const rolloutOutcomes=['按计划放量','延后复查','调整方案'];
function rolloutKey(row){return 'rollout-'+row.id+'-'+runNumber(row);}
function openRolloutPlans(){
  if(!canUseWorkAssistant())return;
  const owner=assistantOwner();
  const eligible=rows.filter(row=>row.state==='实验中'&&!row.archived&&(!owner||demandOwners(row).includes(owner)));
  const plans=new Map(databaseRecords('assistantItems').filter(item=>item.kind==='rollout').map(plan=>[plan.id,plan]));
  const configured=[],available=[];
  for(const row of eligible){
    const plan=plans.get(rolloutKey(row));
    const detail=plan?[plan.date||'日期待定',plan.target!=null?'目标流量 '+plan.target+'%':''].filter(Boolean).join(' · '):'';
    const item='<li><div><strong>'+esc(row.title)+'</strong><small>AD-'+row.id+' · 第 '+runNumber(row)+' 段'+(detail?' · '+esc(detail):'')+'</small></div>'+
      '<button type="button" class="outline" data-rollout="'+row.id+'">'+(plan?'查看计划':'设置计划')+'</button></li>';
    (plan?configured:available).push(item);
  }
  const section=(label,items)=>items.length?'<section><h3>'+label+'</h3><ul>'+items.join('')+'</ul></section>':'';
  openDialog(dhead('放量计划')+'<div class="dbody rollout-plans">'+(section('已有计划',configured)+section('可设置的实验',available)||
    '<p>当前负责人范围内没有实验中的需求。</p>')+'</div>');
}
function rolloutPlan(row){
  return databaseRecords('assistantItems').find(item=>item.id===rolloutKey(row));
}
function proposedGuard(row){
  const text=String(row.guardrail||''),effective=text.match(effectiveCpaRule);
  const rule=effective?'CPA'+text.slice(effective.index+effective[0].length).split(/[，,；;。\n]/,1)[0]:text;
  const match=rule.match(/(CPA|CVR|CTR|点击率|深转化|消耗).{0,12}?(上涨|上升|涨幅|下降|下跌|降幅).{0,12}?(\d+(?:\.\d+)?)\s*%/i);
  const metric=effective?'valid_cpa':match&&Object.keys(rolloutMetrics).find(k=>rolloutMetrics[k]===experimentMetricLabel(match[1])||k===match[1].toLowerCase());
  return {metric:metric||'cpa',direction:match&&/降|跌/.test(match[2])?'down':'up',threshold:match?Number(match[3]):Number(companyProfile.rollout_guard_pct||10),days:Number(companyProfile.rollout_guard_days||2),minDeep:effective?0:5};
}
function rolloutCheck(row,guard,today){
  if(typeof monitoredDemand==='function'&&!row.monitorVersion)row=monitoredDemand(row);
  // Group-day spend and deep conversions cannot establish valid lead cost.
  // Earlier versions could save an ordinary CPA plan from this same wording.
  const effectivePending=guard.metric==='valid_cpa'||effectiveCpaRule.test(row.guardrail);
  const stage=activeSegment(row),through=revDay(today,-1),start=revDay(through,1-guard.days);
  const expected=configuredComparisons(stage);
  const groups=expected.flatMap(p=>p.groups);
  const overlapping=new Set(expected.filter(p=>p.groups.length>1).flatMap(p=>p.groups));
  const absent=expected.filter(p=>!p.groups.length).map(({placement,control,treatment})=>({
    placement,control:control.sid,sid:treatment.sid,name:treatment.name
  }));
  const missing=absent.map(rolloutPairLabel);
  const pairs=groups.map(group=>{
    const days=new Map(groupDays(stage,group,{start,through}).map(day=>[day.date,day]));
    const observations=[];
    const duplicate=overlapping.has(group);
    let crossed=true;
    for(let i=0;i<guard.days;i++){
      const date=revDay(start,i),day=days.get(date);
      const period=day?periodMetrics(group,[day]):null,metrics=period?.metrics;
      const hit=dailyChangeAtLeast(group,day,period,guard.metric,guard.direction,guard.threshold);
      crossed=crossed&&hit;
      const signal=metrics?.[guard.metric];
      const small=day&&guard.metric==='cpa'&&guard.minDeep>0&&Math.min(day.values[6],day.values[7])<guard.minDeep;
      let detail='';
      if(!day){
        const calendar=experimentCalendar(stage,undefined,undefined,[group.controlSid,group.sid]);
        detail=group.mergedDay===date?'外部仅有合并组':calendar.delayed.has(date)?'分区延迟':date===stage.start||date===stage.launchDate?'上线或切换日，仅留档':'缺完整日对照';
      }else if(guard.metric==='valid_cpa')detail='缺少去重有效线索依据';
      else if(group.mean&&guard.metric==='cpa'&&guard.minDeep>0)detail='组均值无法核验转化总量';
      else if(small)detail='两组深转化量未达到下限';
      else if(!Number.isFinite(signal?.change))detail='缺少可比基数';
      const atDisplayLimit=!detail&&Number((guard.direction==='up'?signal.change:-signal.change).toFixed(2))===guard.threshold;
      observations.push({date,detail,...(atDisplayLimit?{limitNote:hit?'原值达到阈值':'原值未达到阈值'}:{}),
        control:signal?.control??null,treatment:signal?.treatment??null,change:signal?.change??null,
        spend:metrics?.cost.change??null,rawSpend:metrics?[metrics.cost.control,metrics.cost.treatment]:null,deep:metrics?.deep.change??null,
        basis:signal?.basis||'',deepCounts:day?[day.values[6],day.values[7]]:null});
    }
    const latest=observations.at(-1),zero=latest.rawSpend?.[0]>0&&latest.rawSpend[1]===0;
    const incomplete=observations.some(o=>o.detail||!Number.isFinite(o.change));
    const breach=!incomplete&&crossed;
    return {sid:group.sid,control:group.controlSid,placement:group.placement||'',name:group.name||group.sid,...(duplicate?{duplicate}:{}),
      status:zero?'零消耗':breach?'护栏越线':incomplete||duplicate?'证据不足':'未触发护栏',observations};
  });
  const order=['零消耗','护栏越线','证据不足','未触发护栏'];
  pairs.sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status));
  const status=(effectivePending||!pairs.length||missing.length)&&!pairs.some(p=>order.indexOf(p.status)<2)?'证据不足':pairs[0].status;
  return {...(row.monitorVersion?{externalVersion:row.monitorVersion}:{}),...(effectivePending?{effectivePending}:{}),
    through,run:stage.number,guard:{...guard},status,pairs,missing,absent};
}
function rolloutSignals(check){
  return check.pairs.filter(p=>p.status!=='未触发护栏').map(p=>JSON.stringify([p.placement,p.control,p.sid,p.status])).sort();
}
function rolloutPairLabel(pair){
  return [pair.placement,pair.name,'对照 SID '+pair.control,'实验 SID '+pair.sid,pair.duplicate?'重复报告':''].filter(Boolean).join(' · ');
}
const rolloutPairKey=p=>JSON.stringify([p.placement,p.control,p.sid]);
const rolloutPairGap=p=>p.duplicate||p.status==='证据不足'||p.observations.some(o=>o.detail);
function rolloutCoverage(check){
  const gaps=new Map(check.pairs.filter(rolloutPairGap).map(p=>[rolloutPairKey(p),rolloutPairLabel(p)]));
  const total=new Set(check.pairs.map(rolloutPairKey)).size+check.missing.length;
  const labels=[...gaps.values(),...check.missing];
  const scope=total?(labels.length||check.effectivePending?'证据覆盖 ':'证据完整 ')+(total-labels.length)+'/'+total+' 组'+(labels.length?'；待核对 '+labels.join('、'):''):'尚无分组对照';
  return check.effectivePending?effectiveCpaGap+' '+rolloutMetrics[check.guard.metric]+' · '+scope:scope;
}
function rolloutRecovered(previous,current){
  const wasIncomplete=new Set(previous.pairs.filter(rolloutPairGap).map(rolloutPairKey));
  return current.pairs.filter(p=>!rolloutPairGap(p)&&
    (wasIncomplete.has(rolloutPairKey(p))||(previous.absent||[]).some(a=>(!a.placement||a.placement===p.placement)&&a.sid===p.sid&&(!a.control||a.control===p.control))||
      previous.missing.includes('实验 SID '+p.sid)));
}
function rolloutReminder(row,plan,today){
  if(row.archived||row.state!=='实验中'||plan.segment!==runNumber(row))return null;
  const check=rolloutCheck(row,plan.guard,today),previous=plan.history.at(-1);
  const last=previous&&previous.at>=plan.configuredAt?previous:null;
  const recovered=last?rolloutRecovered(last.check,check):[];
  const changedRisk=last&&check.pairs.some(p=>['护栏越线','零消耗'].includes(p.status)&&!last.signals.includes(JSON.stringify([p.placement,p.control,p.sid,p.status])));
  const dataArrived=recovered.length>0;
  const reviewDue=!!last?.review&&last.review<=today;
  const active=last?reviewDue||changedRisk||dataArrived:
    (plan.date&&plan.date<=revDay(today,1))||['护栏越线','零消耗'].includes(check.status);
  if(!active)return null;
  const pair=check.pairs[0],metric=rolloutMetrics[plan.guard.metric];
  const reason=[reviewDue?'已到约定复查日':changedRisk?'出现新的风险':'',dataArrived?'数据已补齐：'+recovered.map(rolloutPairLabel).join('、'):'',plan.date?'计划 '+plan.date+' 放量':'',
    '截至 '+check.through,check.status,rolloutCoverage(check),pair?[pair.placement,pair.name,metric,groupNumber(pair.observations.at(-1).change,'%',true)].filter(Boolean).join(' · '):'尚无可配对的实验数据'].filter(Boolean).join(' · ');
  return {...assistantRule(row,['rollout',plan.segment],row.title+' · 放量前检查',reason,-1,{segment:plan.segment}),rollout:true,externalEvidence:!!check.externalVersion,sourceLabel:check.externalVersion?'放量前检查 · 外部取数':'放量前检查',when:plan.target?'目标流量 '+plan.target+'%':'',nextStep:'查看逐日对照，记录本次决定。'};
}
function rolloutPreviousDecision(plan){
  const last=plan.history.at(-1);
  if(!last)return null;
  const check=last.check;
  return {at:last.at,outcome:last.outcome,review:last.review,note:last.note,through:check.through,status:check.status,
    guard:check.guard,coverage:rolloutCoverage(check),groups:check.pairs.map(p=>({placement:p.placement,control:p.control,sid:p.sid,
      status:p.status,change:p.observations.at(-1)?.change??null}))};
}
function rolloutOptions(entries,value){return Object.entries(entries).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('');}
function rolloutConfig(row,plan){
  const g=plan?.guard||proposedGuard(row);
  return '<form id="rollout-config" class="rollout-form"><label class="field">计划放量日期<input type="date" name="date" value="'+esc(plan?.date||'')+'"></label><label class="field">目标流量（%，选填）<input type="number" min="0.01" max="100" step="0.01" name="target" value="'+esc(plan?.target??'')+'"></label>'+
    '<label class="field">护栏指标<select name="metric">'+rolloutOptions(rolloutMetrics,g.metric)+'</select></label><label class="field">不利方向<select name="direction">'+rolloutOptions({up:'上涨',down:'下降'},g.direction)+'</select></label>'+
    '<label class="field">相对变化阈值（%）<input required type="number" min="0.01" max="10000" step="0.01" name="threshold" value="'+g.threshold+'"></label><label class="field">连续完整日<input type="number" required min="1" max="14" name="days" value="'+g.days+'"></label>'+
    '<label class="field">普通 CPA 最低深转化数（每组每天）<input name="minDeep" type="number" min="0" max="1000000" step="1" required value="'+(g.minDeep??0)+'"></label>'+
    '<p class="rollout-wide muted">普通 CPA 按消耗与深转化计算。有效 CPA 需在独立分析中核对，计划仅记录复查条件。</p>'+
    (row.guardrail?'<p class="rollout-wide">需求原文 · '+esc(row.guardrail)+'</p>':'')+'<button type="submit" class="primary">保存并检查</button></form>';
}
function recordRolloutCheck(plan,check,at){
  const snapshots=plan.snapshots||[],previous=snapshots.at(-1);
  if(previous&&JSON.stringify(previous.check)===JSON.stringify(check)&&previous.date===plan.date&&previous.target===plan.target)return plan;
  return {...plan,updatedAt:at,snapshots:[...snapshots,{at,check,date:plan.date,target:plan.target}]};
}
function rolloutNeedsReview(check){
  return check.status!=='未触发护栏'||!check.pairs.length||!!check.missing.length||
    check.pairs.some(p=>p.status!=='未触发护栏'||p.observations.some(o=>o.detail));
}
function rolloutDecisionError(check,outcome,review,note,today){
  if((outcome==='延后复查'&&!review)||(review&&review<=today))return '请选择明天或之后的复查日期。';
  if(outcome==='按计划放量'&&rolloutNeedsReview(check)&&!note.trim()&&!review)
    return '当前存在风险或证据不足，请填写放量依据或选择下次复查日期。';
  return '';
}
function rolloutTable(check,current=false){
  const metric=rolloutMetrics[check.guard.metric]+'（'+({cpa:'元',valid_cpa:'元',cvr:'%',ctr:'%',deep:'次',cost:'元'})[check.guard.metric]+'）';
  const spend=check.externalVersion?'原始消耗变化':'等流量消耗变化';
  const note=d=>d.detail||(d.rawSpend?.[1]===0?'实验组零消耗，需复核':d.limitNote||'完整日');
  const lines=check.pairs.map(p=>'<section><h4>'+esc(rolloutPairLabel(p))+'　'+esc(p.status)+'</h4>'+
    '<div class="tablewrap"><table><thead><tr><th>完整日</th><th>对照组 '+esc(metric)+'</th><th>实验组 '+esc(metric)+'</th><th>'+esc(rolloutMetrics[check.guard.metric])+' 变化</th><th>'+spend+'</th><th>数据说明</th></tr></thead><tbody>'+
    p.observations.map(d=>'<tr><td>'+esc(d.date)+'</td><td>'+groupNumber(d.control)+'</td><td>'+groupNumber(d.treatment)+'</td><td>'+groupNumber(d.change,'%',true)+'</td><td>'+groupNumber(d.spend,'%',true)+'</td><td>'+esc(note(d))+'</td></tr>').join('')+'</tbody></table></div></section>');
  const pending=!current&&check.effectivePending?'<p>'+esc(effectiveCpaGap)+'</p>':'';
  return pending+'<p class="muted">'+(check.externalVersion?'外部取数 · 按版位逐日对比':'工作区记录')+'</p>'+lines.join('')+(check.missing.length?'<p>等待配对数据 · '+esc(check.missing.join('、'))+'</p>':'')+(!lines.length?'<p>当前版位没有可用的分组对照。</p>':'');
}
let rolloutSession=null;
function openRollout(row){
  if(!canUseWorkAssistant()||row.archived||row.state!=='实验中')return;
  const plan=rolloutPlan(row),today=reportToday(),check=plan&&rolloutCheck(row,plan.guard,today);
  rolloutSession={row,plan,run:runNumber(row),check};
  const latest=plan?.history.at(-1);
  const prior=databaseRecords('assistantItems').filter(p=>p.kind==='rollout'&&p.demandId===row.id);
  const history=prior.flatMap(p=>p.history.map(h=>({...h,run:p.segment}))).sort((a,b)=>b.at.localeCompare(a.at));
  const snapshots=prior.flatMap(p=>(p.snapshots||[]).map(s=>({...s,run:p.segment}))).sort((a,b)=>b.at.localeCompare(a.at));
  const ai=plan&&!check.externalVersion&&row.visibility!=='private'?(companyProfile.agent_path||experimentFollowupAgent?'<button type="button" class="outline" data-rollout-ai>分析本次证据</button>':window.WorkAssistantAI.controls()+'<button type="button" class="outline" data-rollout-ai data-assistant-ai-run '+(window.WorkAssistantAI.ready()?'':'disabled')+'>分析本次证据</button>'):'';
  openDialog(dhead('放量计划',row.title)+'<div class="dbody rollout-body"><p>AD-'+row.id+' · 第 '+runNumber(row)+' 段 · '+esc(trackPlacements(activeSegment(row)).join('、')||'全部版位')+'</p>'+
    '<details '+(!plan?'open':'')+'><summary>放量计划与护栏'+(plan?' · '+esc(plan.date||'未定日期')+(plan.target?' · '+plan.target+'%':''):'')+'</summary>'+rolloutConfig(row,plan)+'</details>'+
    (latest?'<p class="rollout-last">上次决定 · '+esc([assistantTime(latest.at),latest.outcome,latest.review&&latest.review+' 复查',latest.note].filter(Boolean).join(' · '))+'</p>':'')+
    (check?'<h3 class="rollout-result">'+esc(check.status)+'</h3><p>'+esc(rolloutCoverage(check))+'</p><p>截至 '+check.through+' · '+rolloutMetrics[plan.guard.metric]+' '+(plan.guard.direction==='up'?'上涨':'下降')+' ≥ '+plan.guard.threshold+'% · 连续 '+plan.guard.days+' 个完整日'+(plan.guard.metric==='cpa'&&plan.guard.minDeep?' · 每组每天至少 '+plan.guard.minDeep+' 个深转化':'')+'</p>'+rolloutTable(check,true)+ai+'<p data-rollout-analysis role="status"></p>'+
    (rolloutNeedsReview(check)?'<p class="review-warning">当前存在风险或证据不足。若仍按计划放量，请填写依据或安排复查。这里只记录决定，不调整流量。</p>':'')+
    '<form id="rollout-decision" class="rollout-form"><label class="field">本次决定<select name="outcome" required><option value="">选择决定…</option>'+rolloutOptions(Object.fromEntries(rolloutOutcomes.map(o=>[o,o])),'')+'</select></label><label class="field">下次复查<input type="date" name="review" min="'+revDay(today,1)+'"></label><label class="field rollout-wide">判断依据或下一步<input name="note" maxlength="800"></label><button class="primary">记录决定</button></form>':'')+
    (snapshots.length?'<details><summary>检查记录（'+snapshots.length+'）</summary>'+snapshots.map(s=>'<details><summary>'+esc(assistantTime(s.at)+' · 第 '+s.run+' 段 · '+s.check.status)+'</summary><p>计划 '+esc(s.date||'日期待定')+(s.target?' · '+esc(s.target)+'%':'')+'</p>'+rolloutTable(s.check)+'</details>').join('')+'</details>':'')+
    (history.length?'<details><summary>以往决定（'+history.length+'）</summary>'+history.map(h=>'<details><summary>'+esc(assistantTime(h.at)+' · 第 '+h.run+' 段 · '+h.outcome)+'</summary><p>'+esc([h.note,h.review&&'复查 '+h.review].filter(Boolean).join(' · '))+'</p>'+rolloutTable(h.check)+'</details>').join('')+'</details>':'')+'<p data-rollout-error role="alert"></p></div><div class="actions"><button type="button" class="outline" data-rollout-plans>全部放量计划</button></div>');
}
document.addEventListener('click',async event=>{
  if(event.target.closest('[data-rollout-plans]')){openRolloutPlans();return;}
  const open=event.target.closest('[data-rollout]');
  if(open){const row=rows.find(r=>r.id===Number(open.dataset.rollout));if(row)openRollout(row);return;}
  const button=event.target.closest('[data-rollout-ai]');
  if(!button||!canUseWorkAssistant())return;
  const {row,plan,check}=rolloutSession;
  if(check?.externalVersion||row.visibility==='private')return;
  const output=dialog.querySelector('[data-rollout-analysis]');
  button.disabled=true;output.textContent='正在核对本次放量证据…';
  try{
    const context={question:'这次放量前先核查什么？逐项说明版位、SID 和依据；缺少数据时指出缺口。',workspace:companyProfile,companyId,date:check.through,
      evidence:{demandId:row.id,title:row.title,planDate:plan.date,target:plan.target,check,previous:plan.history.at(-1)?.note||'',previousDecision:rolloutPreviousDecision(plan)}};
    const summary=companyProfile.agent_path||experimentFollowupAgent?(await callCompanyAgent({...context,task:'rollout',rollout:context.evidence,evidence:check.pairs.map(p=>({...p,state:p.status,title:row.title,segment:runNumber(row),reason:p.status}))})).summary:await window.WorkAssistantAI.rollout(context.evidence);
    if(typeof summary!=='string'||!summary.trim())throw Error('未返回分析结果');
    output.textContent=summary;
  }catch(error){output.textContent=error.message+'。可继续按上方数据核对。';}finally{button.disabled=false;}
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['rollout-config','rollout-decision'].includes(form.id))return;
  event.preventDefault();
  if(!canUseWorkAssistant()||!rolloutSession)return;
  const {row,plan,run,check}=rolloutSession;
  const errorBox=dialog.querySelector('[data-rollout-error]'),submit=form.querySelector('button');
  const data=new FormData(form),now=new Date().toISOString();
  submit.disabled=true;
  try{
    if(typeof monitorUnavailable==='function'&&(monitorUnavailable(row)||check&&JSON.stringify(check)!==JSON.stringify(rolloutCheck(row,plan.guard,reportToday()))))throw Error('实验依据正在更新或已变化，请重新打开检查。');
    if(row!==rows.find(r=>r.id===row.id)||plan!==rolloutPlan(row))throw Error('需求已更新，请重新打开检查。');
    let next={...plan,id:rolloutKey(row),kind:'rollout',demandId:row.id,segment:run,createdAt:plan?.createdAt||now,updatedAt:now,history:plan?.history||[]},log;
    if(form.id==='rollout-config'){
      next.date=data.get('date');next.target=data.get('target')?Number(data.get('target')):null;
      next.guard={metric:data.get('metric'),direction:data.get('direction'),threshold:Number(data.get('threshold')),days:Number(data.get('days')),minDeep:Number(data.get('minDeep'))};
      if(!plan||next.date!==plan.date||next.target!==plan.target||JSON.stringify(next.guard)!==JSON.stringify(plan.guard))next.configuredAt=now;
      log='更新放量计划 · '+(next.date||'待定')+' · '+rolloutMetrics[next.guard.metric]+' 护栏 '+next.guard.threshold+'%';
    }else{
      const outcome=data.get('outcome'),review=data.get('review'),note=data.get('note').trim();
      const problem=rolloutDecisionError(check,outcome,review,note,reportToday());
      if(problem){
        form.elements[review||outcome==='延后复查'?'review':'note'].focus();
        throw Error(problem);
      }
      const entry={at:now,outcome,note,review,signals:rolloutSignals(check),check,date:next.date,target:next.target};
      next.history=[...next.history,entry];log='放量检查 · '+outcome+(rolloutNeedsReview(check)?' · '+check.status+' · '+rolloutCoverage(check):'')+(review?' · 复查 '+review:'')+(note?' · '+note:'');
    }
    next=recordRolloutCheck(next,rolloutCheck(row,next.guard,reportToday()),now);
    const records=databaseRecords('assistantItems');
    await writeCollections({assistantItems:[...records.filter(p=>p.id!==next.id),next],demands:rows.map(r=>r.id===row.id?{...r,updated:now,logs:[...(r.logs||[]),{at:now,text:log}]}:r)});
    updateRowsFromDatabase();render();openRollout(rows.find(r=>r.id===row.id));
  }catch(error){errorBox.textContent=error.message;}finally{submit.disabled=false;}
});

// Recheck after the company's partition refresh while an authorized workspace is open.
let rolloutRefreshing=false,lastRolloutPoll=0;
async function pollRollouts(now=new Date()){
  if(rolloutRefreshing||!workspaceState||!canUseWorkAssistant()||!['首页','工作助理'].includes(view.nav)||
    document.hidden||dialog.open||databaseBusy||now.getTime()-lastRolloutPoll<300000)return;
  if(!databaseRecords('assistantItems').some(p=>p.kind==='rollout'))return;
  const china=new Date(now.getTime()+8*3600000).toISOString();
  if(china.slice(11,16)<(companyProfile.rollout_update_time||'09:00'))return;
  rolloutRefreshing=true;lastRolloutPoll=now.getTime();
  try{
    const current=workspaceState,page=view.nav,revision=current.revision;
    const fresh=demoMode?current:await workspaceRequest('GET',undefined,page==='首页'?'home':'work');
    if(current!==workspaceState||revision!==current.revision||databaseBusy||dialog.open||view.nav!==page||!fresh.access?.workAssistant)return;
    if(typeof loadMonitorEvidence==='function'){
      await loadMonitorEvidence();
      if(current!==workspaceState||revision!==current.revision||databaseBusy||dialog.open||view.nav!==page)return;
    }
    const byId=new Map(fresh.records.demands.map(row=>[row.id,row]));
    const changes=[];
    for(const plan of fresh.records.assistantItems||[]){
      if(plan.kind!=='rollout')continue;
      const row=byId.get(plan.demandId);
      if(!row||row.archived||row.state!=='实验中'||runNumber(row)!==plan.segment)continue;
      if(typeof monitorUnavailable==='function'&&(fresh.revision!==revision||monitorUnavailable(row)))continue;
      const next=recordRolloutCheck(plan,rolloutCheck(row,plan.guard,china.slice(0,10)),now.toISOString());
      if(next!==plan)changes.push({c:'assistantItems',k:plan.id,v:next});
    }
    if(demoMode&&changes.length){
      const updated=new Map(changes.map(c=>[c.k,c.v]));
      await writeCollections({assistantItems:fresh.records.assistantItems.map(r=>updated.get(r.id)||r)});
    }else if(!demoMode){
      if(changes.length)await workspaceRequest('POST',{revision:fresh.revision,changes});
      if(current!==workspaceState||view.nav!==page||dialog.open||current.revision!==revision)return;
      if(fresh.revision===revision&&!changes.length)return;
      const reloaded=changes.length?await workspaceRequest('GET',undefined,page==='首页'?'home':'work'):fresh;
      if(current!==workspaceState||view.nav!==page||dialog.open||databaseBusy||current.revision!==revision)return;
      workspaceState=reloaded;updateRowsFromDatabase();
    }
    render();
  }catch(error){if(view.nav==='工作助理')toast('自动复核暂未更新，将在下次检查时重试。');}
  finally{rolloutRefreshing=false;}
}
window.addEventListener('load',()=>{setTimeout(pollRollouts,2000);setInterval(pollRollouts,60000);});
window.addEventListener('focus',()=>pollRollouts());
