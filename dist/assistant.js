'use strict';

const assistantView={owner:'',tab:'today',historyFilter:'all',notice:null,aiOpen:false,ownerKey:'',timer:null,timerAt:0,summary:null,request:0,cache:null};

function assistantOwnerKey(){
  return 'flowdesk-assistant-owner/'+(demoMode?'demo/':'')+companyId;
}
function assistantOwner(){
  const key=assistantOwnerKey();
  if(assistantView.ownerKey!==key){
    assistantView.ownerKey=key;
    try{assistantView.owner=localStorage.getItem(key)||'';}catch{assistantView.owner='';}
  }
  return assistantView.owner;
}
function assistantSetOwner(owner){
  assistantView.owner=owner;
  try{localStorage.setItem(assistantOwnerKey(),owner);}catch{}
  assistantView.tab='today';assistantView.summary=null;assistantView.notice=null;assistantView.historyFilter='all';
}
function assistantPairs(row){
  if(!row)return [];
  return configuredComparisons(activeSegment(row)).map(({control,treatment,placement})=>({
    key:JSON.stringify([control.sid,treatment.sid,placement]),sid:treatment.sid,controlSid:control.sid,placement,
    label:treatment.name+' · '+control.sid+' / '+treatment.sid+(placement?' · '+placement:'')
  }));
}
function assistantDayProgress(item,row){
  const stage=row&&allSegments(row).find(s=>s.number===item.segment);
  if(!stage)return {count:0,closed:true};
  const groups=scopedMetricGroups(stage).filter(g=>g.sid===item.sid&&g.controlSid===item.controlSid&&(!item.placement||g.placement===item.placement));
  const days=new Set(groups.flatMap(g=>groupDays(stage,g).map(d=>d.date)));
  const arms=knownArms(stage),singlePair=arms.length===2&&arms.some(a=>a.sid===item.controlSid&&a.role==='control')&&arms.some(a=>a.sid===item.sid&&a.role==='treatment');
  if(singlePair&&!item.placement){
    for(const d of completeSpendDays(stage))days.add(d.date);
  }
  return {count:days.size,closed:!!stage.closed||!!row.archived||row.state==='已结束'};
}
function assistantTime(iso){
  return new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,16).replace('T',' ');
}
function assistantRule(row,identity,title,reason,rank,group={}){
  const key=JSON.stringify([row.id,...identity]),label=title.trim().slice(0,200);
  return {key:'rule/'+key,kind:'rule',ruleKey:key,status:'open',title:label,reason:reason.slice(0,2000),owner:row.owner||'',demandId:row.id,segment:group.segment||0,
    sid:group.sid||'',controlSid:group.controlSid||'',placement:group.placement||'',minDays:0,dueAt:'',snoozeUntil:'',bucket:'today',rank};
}
function assistantAgendaAction(row,triggers){
  if(triggers.includes('collect')||triggers.includes('observeEnd'))return row.experimentDecisions?.length?'填写实际回收日期。':'核对完整日数据，再记录回收结论。';
  if(triggers.includes('queue'))return '与研发确认开始和结束日期，更新需求排期。';
  if(triggers.includes('late')||triggers.includes('devEnd'))return '与研发确认交付情况，更新需求进度或排期。';
  if(triggers.includes('paused'))return '核对暂停原因，并约定下次跟进时间。';
  if(triggers.includes('sid')||triggers.includes('launch'))return '核对生效的流量组和版位，从下一个完整自然日观察。';
  return '打开需求，确认当前进展。';
}
const assistantEvidenceActions={
  '零消耗':'核对该组的流量分配、投放及消耗回传。',
  '指标异动':'查看分组明细，核对流量占比及相关指标。',
  '待匹配':'检查需求的实验组、对照组和对应 SID。',
  '待出数':'查看分区日期与 SID 配对，确认数据是否到齐。',
  '待核对':'核对分流量、对照基数和指标分母。'
};
function assistantGroupEpisodes(row,stage,g,yesterday,profile,settings=defaultAssistantRules){
  const metric=profile.primary_metric,group={segment:stage.number,sid:g.sid,controlSid:g.controlSid,placement:g.placement||''};
  const identity=date=>['episode',stage.number,group.controlSid,group.sid,group.placement,metric,date,...(g.externalBasis?['external',row.monitorVersion]:[])];
  const closed=stage.closed||row.archived||row.state!=='实验中'||stage.expEnd&&stage.expEnd<yesterday;
  const rules=[];
  let current=null,lastChangeDay='',changeDays=0;
  for(const day of groupDays(stage,g,{start:stage.start||'',through:yesterday})){
    const period=periodMetrics(g,[day]),{metrics,traffic}=period;
    const observed=metrics[metric];
    if(!observed)continue;
    const {control,treatment,change,basis}=observed;
    const zero=metric==='cost'&&treatment===0&&control>0;
    if(!zero&&!Number.isFinite(change))continue;
    const cpaChange=metrics.cpa?.change;
    const adversePrimary=!zero&&conditionOn(settings,'metrics','change')&&(!settings.placement||settings.placement===g.placement)&&
      dailyChangeAtLeast(g,day,period,metric,metric==='cpa'?'up':'down',profile.threshold);
    if(adversePrimary&&settings.cpa!=null&&!Number.isFinite(cpaChange))continue;
    const matchesChange=adversePrimary&&(settings.cpa==null||dailyChangeAtLeast(g,day,period,'cpa','up',settings.cpa));
    changeDays=matchesChange?(lastChangeDay&&revDay(lastChangeDay,1)===day.date?changeDays+1:1):0;
    lastChangeDay=day.date;
    // A gap resets the entry streak, but another adverse day cannot prove recovery.
    const adverse=zero?conditionOn(settings,'metrics','zero'):matchesChange&&(current||changeDays>=(settings.streak||1));
    if(!adverse){
      if(current){
        const ep=current.episode;
        const next=revDay(ep.lastDate,1);
        if(next===day.date){
          ep.phase='recovered';ep.recoveredAt=day.date;ep.recoveryChange=change;
        }else{
          const until=revDay(day.date,-1);
          ep.phase=closed?'ended':'gap';ep.checkedAt=day.date;
          ep.gap=next===until?next:next+' 至 '+until;
        }
        current=null;
      }
      continue;
    }
    const state=zero?'零消耗':'指标异动';
    if(!current){
      current=assistantRule(row,identity(day.date),row.title,'',0,group);
      current.sourceLabel=g.externalBasis?'外部取数 · 分天监控':'实验监控';current.aliases=[];
      if(g.externalBasis)current.externalEvidence=true;
      current.episode={firstDate:day.date,lastDate:'',affectedDays:0,consecutiveDays:0,recoveredAt:'',phase:'active',metric:profile.metricLabel};
      rules.push(current);
    }
    const ep=current.episode;
    ep.consecutiveDays=ep.lastDate&&revDay(ep.lastDate,1)===day.date?ep.consecutiveDays+1:1;
    ep.lastDate=day.date;ep.affectedDays++;ep.state=state;ep.changeDays=changeDays;ep.cpaChange=cpaChange;ep.change=change;ep.basis=basis;
    ep.control=control;ep.treatment=treatment;
    const comparable=metric==='cost'&&traffic.every(n=>Number.isFinite(n)&&n>0);
    const gap=comparable?control*(traffic[1]/traffic[0])-treatment:null;
    ep.impactYuan=Number.isFinite(gap)&&gap>0?gap:null;
    ep.impactBasis=ep.impactYuan===null?'':basis+' · 对照消耗折算至实验组流量后减去实验组消耗';
    if(!g.externalBasis)current.aliases.push(JSON.stringify([row.id,'evidence',day.date,stage.number,g.controlSid,g.sid,group.placement,state]));
    if(day.date!==ep.firstDate)current.aliases.push(JSON.stringify([row.id,...identity(day.date)]));
  }
  if(current){
    current.episode.phase=closed?'ended':current.episode.lastDate===yesterday?'active':'awaiting-data';
  }
  for(const rule of rules){
    const ep=rule.episode;
    rule.title=row.title+' · '+ep.state;
    const signal=ep.state==='零消耗'?'实验组消耗 0 元，对照组 '+groupNumber(ep.control,' 元'):
      profile.metricLabel+' '+groupNumber(ep.change,'%',true)+'（'+ep.basis+'），达到 '+groupNumber(profile.threshold,'%')+' 的不利变动阈值';
    rule.evidenceDate=ep.checkedAt||ep.recoveredAt||ep.lastDate;
    rule.reason=ep.lastDate+' · '+(g.name||g.sid)+' · '+signal+'。';
    if(ep.state==='指标异动'&&(settings.streak>1||settings.cpa!=null)){
      rule.reason+=' 连续 '+ep.changeDays+' 个完整日命中'+(settings.cpa!=null?'，最近一日 CPA '+groupNumber(ep.cpaChange,'%',true):'')+'。';
    }
    rule.when=ep.firstDate+' 首次触发 · 最近连续 '+(ep.state==='指标异动'?ep.changeDays:ep.consecutiveDays)+' 个完整日';
    rule.statusLabel='待处理';rule.nextStep=assistantEvidenceActions[ep.state];
    if(ep.phase==='gap'){
      rule.statusLabel='恢复待核对';
      rule.reason+=ep.checkedAt+' 未越线，'+ep.gap+' 缺少可比数据，尚不能确认恢复。';
      rule.when=ep.checkedAt+' 未越线 · 中间有缺数';
      rule.nextStep='核对缺口日期的分区与指标分母，补齐后再判断。';
    }else if(ep.phase==='awaiting-data'){
      rule.reason+=yesterday+' 尚无可比的完整日结果。';
      rule.nextStep='核对最新分区和入组量，数据到齐后再判断。';
    }else if(ep.phase==='recovered'||ep.phase==='ended'){
      rule.bucket='handled';rule.nextStep='';
      rule.statusLabel=ep.phase==='recovered'?'已恢复':'阶段已结束';
      if(ep.phase==='recovered'){
        rule.when=ep.recoveredAt+' 已恢复';
        rule.reason+=ep.recoveredAt+' 完整日'+profile.metricLabel+'变化 '+groupNumber(ep.recoveryChange,'%',true)+'，已退出当前触发条件。';
      }else{
        rule.reason+='本段停止观测，未确认恢复。';
      }
    }
  }
  return rules;
}
const defaultAssistantRules=Object.freeze({id:'assistant-rule-settings',kind:'ruleSettings',agenda:true,metrics:true,quality:true,threshold:null});
function assistantSettings(saved){
  return saved.find(item=>item.kind==='ruleSettings'&&item.id===defaultAssistantRules.id)||defaultAssistantRules;
}
const assistantConditions={
  agenda:{queue:'待确认研发排期',late:'研发排期逾期',collect:'实验结束待回收',paused:'需求暂停待跟进',devStart:'研发今日开始',devEnd:'研发今日结束',sid:'实验分组今日生效',launch:'实验今日上线',observe:'实验观察今日开始',observeEnd:'实验观察今日结束'},
  metrics:{zero:'实验组零消耗',change:'主指标不利变动'},
  quality:{pair:'缺少 SID 配对',partition:'完整日数据未到',basis:'缺少可比数据'}
};
function conditionOn(settings,group,key){
  return settings[group]&&!settings.off?.includes(key);
}
function ruleDraft(form){
  const f=form.elements;
  function numeric(key,min,max,optional=false){
    const value=f[key].value;
    if(optional&&value==='')return null;
    const n=Number(value);
    if(value===''||!Number.isFinite(n)||n<min||n>max||(!optional&&!Number.isInteger(n)))throw Error('请检查阈值和天数的填写范围。');
    return n;
  }
  const settings={...defaultAssistantRules,off:[],threshold:numeric('threshold',0.01,10000,true),overdueDays:numeric('overdueDays',1,365),
    streak:numeric('streak',1,30),cpa:numeric('cpa',0.01,10000,true),placement:f.placement.value};
  for(const [group,options] of Object.entries(assistantConditions)){
    const keys=Object.keys(options);
    settings[group]=keys.some(key=>f[key].checked);
    settings.off.push(...keys.filter(key=>!f[key].checked));
  }
  return settings;
}
function previewAssistantRules(form){
  const box=form.querySelector('[data-rule-result]');
  try{
    const draft=ruleDraft(form);
    const matches=assistantRuleItems(typeof monitoredDemand==='function'?rows.map(monitoredDemand):rows,reportToday(),draft).filter(r=>r.bucket==='today');
    const grouped=new Map();
    for(const item of matches){
      if(!grouped.has(item.demandId))grouped.set(item.demandId,[]);
      grouped.get(item.demandId).push(item);
    }
    const titles=new Map(rows.map(row=>[row.id,row.title]));
    box.innerHTML='<strong>'+grouped.size+' 个需求命中 · '+matches.length+' 条自动提醒</strong>'+
      [...grouped].map(([id,items])=>'<details><summary>AD-'+esc(id)+' · '+esc(titles.get(id))+'</summary>'+
        items.map(i=>'<p>'+esc([i.placement,i.sid,i.reason].filter(Boolean).join(' · '))+'</p>').join('')+'</details>').join('');
  }catch(e){box.textContent=e.message;}
}
function openAssistantRules(){
  if(!canUseWorkAssistant())return;
  const current=assistantSettings(databaseRecords('assistantItems'));
  const places=new Set(rows.flatMap(r=>[...(r.placements||[]),...allSegments(r).flatMap(seg=>(seg.metricGroups||[]).map(g=>g.placement))]).filter(Boolean));
  if(current.placement)places.add(current.placement);
  const groups={agenda:'需求进度',metrics:'实验指标',quality:'实验数据核对'};
  const options=Object.entries(assistantConditions).map(([group,conditions])=>{
    const switches=Object.entries(conditions).map(([key,label])=>`<label><input type="checkbox" name="${key}" ${conditionOn(current,group,key)?'checked':''}>${label}</label>`).join('');
    const fields=group==='agenda'?`<label class="field">研发逾期几天后提醒<input type="number" required name="overdueDays" min="1" max="365" value="${esc(current.overdueDays??1)}"></label>`:
      group==='metrics'?`<p class="as-hint">以下条件共同用于主指标异动。零消耗单独判断。</p><div class="as-rule-inputs">
        <label class="field">主指标不利变动阈值（%）<input type="number" name="threshold" min="0.01" max="10000" step="0.01" value="${esc(current.threshold??'')}" placeholder="公司阈值 ${esc(companyProfile.threshold)}%"></label>
        <label class="field">连续完整自然日<input type="number" name="streak" required min="1" max="30" value="${esc(current.streak??1)}"></label>
        <label class="field">流量版位<select name="placement"><option value="">全部版位</option>${[...places].sort().map(v=>'<option value="'+esc(v)+'" '+(v===current.placement?'selected':'')+'>'+esc(v)+'</option>').join('')}</select></label>
        <label class="field">同日 CPA 上升至少（%）<input type="number" name="cpa" placeholder="不限" min="0.01" max="10000" step="0.01" value="${esc(current.cpa??'')}"></label></div>`:'';
    const enabled=Object.keys(conditions).filter(key=>conditionOn(current,group,key)).length;
    return '<details class="as-rule-group"><summary>'+groups[group]+' <span data-rule-count>'+enabled+' / '+Object.keys(conditions).length+' 项启用</span></summary><div class="as-condition-grid">'+switches+'</div>'+fields+'</details>';
  }).join('');
  openDialog(dhead('规则设置')+`<form id="as-rules-form"><div class="dbody"><p class="as-rule-scope">${demoMode?'本次演练保存在当前浏览器。':'设置对当前公司空间生效。'}公司默认主指标为${esc(companyProfile.metricLabel)}，需求可单独指定。外部数据按版位和分组检查最近 30 个完整日，不用合并结果推断单组。</p>
    <section class="as-rule-preview"><button class="outline" type="button" data-rule-preview>预览命中需求</button><div role="status" data-rule-result>预览按全部可见需求试算，待办列表另计处理状态和负责人。</div></section>${options}<p role="alert" class="exp-error"></p></div>
    <div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存规则</button></div></form>`);
  document.getElementById('as-rules-form').dataset.initial=JSON.stringify(current);
}
async function saveAssistantRules(form){
  if(!canUseWorkAssistant())return;
  const button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const saved=databaseRecords('assistantItems');
    if(JSON.stringify(assistantSettings(saved))!==form.dataset.initial)throw Error('规则已更新，请重新打开设置。');
    const next=ruleDraft(form);
    await writeCollections({assistantItems:[...saved.filter(item=>item.id!==next.id),next]});
    dialog.close();renderAssistant();assistantUpdateCount();toast('规则已保存，待办已更新');
  }catch(e){error.textContent=e.message;}
  finally{button.disabled=false;}
}
function assistantRuleItems(records,today,settings=defaultAssistantRules){
  const rules=[];
  const profile=settings.threshold===null?companyProfile:{...companyProfile,threshold:settings.threshold};
  const includeAgenda=(key,row)=>conditionOn(settings,'agenda',key)&&(key!=='late'||row.planEnd<=revDay(today,-(settings.overdueDays||1)));
  for(const {row,notes,allNotes,triggers,priority} of (settings.agenda?homeAgenda(records,today,includeAgenda):[])){
    const identity=['agenda',row.state,runNumber(row),row.expEnd||'',row.planStart||'',row.planEnd||'',allNotes||notes];
    const rule=assistantRule(row,identity,row.title,today+' · '+notes.join('；'),priority+1);
    rules.push({...rule,sourceLabel:'需求进度',when:today+' 检查',statusLabel:'待处理',nextStep:assistantAgendaAction(row,triggers)});
  }
  if(!settings.metrics&&!settings.quality)return rules;
  const yesterday=revDay(today,-1),byId=new Map(records.map(r=>[r.id,r]));
  const activeByPair=new Map();
  const pairKey=(id,stage,group)=>JSON.stringify([id,stage,group.controlSid,group.sid,group.placement||'']);
  for(const row of (settings.metrics?records:[])){
    // A delayed sibling can block an entire external day. Keep a confirmed
    // workspace zero-spend warning separate; never splice it into an external series.
    if(row.monitorOriginal&&conditionOn(settings,'metrics','zero')){
      const original=activeSegment(row.monitorOriginal);
      for(const group of scopedMetricGroups(original)){
        const paired=row.metricGroups.find(g=>g.sid===group.sid&&g.controlSid===group.controlSid&&g.placement===group.placement);
        if(!paired||paired.days.some(d=>d.date===yesterday)||paired.mergedDay===yesterday)continue;
        const signal=assistantGroupEpisodes(row,original,group,yesterday,demandProfile(original,profile),settings)
          .find(rule=>rule.bucket==='today'&&rule.episode.state==='零消耗'&&rule.episode.lastDate===yesterday);
        if(!signal)continue;
        signal.reason+=' 外部当天尚无分组结果，此提醒仅依据工作区。';
        rules.push(signal);activeByPair.set(pairKey(row.id,original.number,group),signal);
      }
    }
    if(!row.metricGroups?.length&&!row.sidDaily?.length&&!row.segmentHistory?.length)continue;
    for(const stage of allSegments(row)){
      if(!stage.metricGroups?.length&&!stage.sidDaily?.length)continue;
      const arms=knownArms(stage);
      const controls=new Set(arms.filter(a=>a.role==='control').map(a=>a.sid));
      const treatments=new Set(arms.filter(a=>a.role==='treatment').map(a=>a.sid));
      for(const group of scopedMetricGroups(stage,arms)){
        if(!controls.has(group.controlSid)||!treatments.has(group.sid))continue;
        const episodes=assistantGroupEpisodes(row,stage,group,yesterday,stage.analysisMetric?demandProfile(stage,profile):profile,settings);
        for(const rule of episodes){
          rules.push(rule);
          if(rule.bucket==='today')activeByPair.set(pairKey(row.id,stage.number,group),rule);
        }
      }
    }
  }
  for(const item of yesterdayEvidence(records,yesterday,profile,settings.cpa)){
    const row=byId.get(item.id);
    if(!row||row.archived||row.state!=='实验中'||item.segment!==runNumber(row)||['已核对','仅留档'].includes(item.state))continue;
    const isMetric=['指标异动','零消耗'].includes(item.state);
    const key={'指标异动':'change','零消耗':'zero','待核对':'basis','待匹配':'pair','待出数':'partition'}[item.state];
    if(!conditionOn(settings,isMetric?'metrics':'quality',key))continue;
    // A single yesterday observation cannot satisfy a multi-day rule.
    if(key==='change'&&(settings.streak>1||settings.placement&&settings.placement!==item.placement||
      settings.cpa!=null&&!item.cpaMet))continue;
    const episode=activeByPair.get(pairKey(item.id,item.segment,item));
    if(episode){
      if(!episode.externalEvidence&&['待核对','待出数'].includes(item.state))episode.aliases.push(JSON.stringify([row.id,'evidence',item.date,item.segment,item.controlSid||'',item.sid||'',item.placement||'',item.state]));
      continue;
    }
    const metric=item.metricLabel||profile.metricLabel;
    let reason=item.reason;
    if(item.state==='指标异动'){
      reason=metric+' '+groupNumber(item.change,'%',true)+'（'+item.basis+'），达到 '+groupNumber(profile.threshold,'%')+' 的不利变动阈值。';
    }else if(item.state==='零消耗'){
      reason='实验组消耗为 0 元'+(Number.isFinite(item.control)?'，对照组消耗 '+groupNumber(item.control,' 元'):'')+'。';
    }
    const identity=['evidence',item.date,item.segment,item.controlSid||'',item.sid||'',item.placement||'',item.state,...(row.monitorVersion?['external',row.monitorVersion]:[])];
    const rule=assistantRule(row,identity,row.title+' · '+item.state,item.date+' · '+(item.armName||'当前实验')+' · '+reason,
      item.state==='零消耗'?0:item.state==='指标异动'?1:6,item);
    rules.push({...rule,...(row.monitorVersion?{externalEvidence:true}:{}),sourceLabel:row.monitorVersion?'外部取数 · 分天监控':'实验监控',when:item.date+' 数据',nextStep:assistantEvidenceActions[item.state],statusLabel:'待处理'});
  }
  return rules;
}
function followupKey(entry){return JSON.stringify([entry.at,entry.note,entry.reviewAt]);}
function assistantInbox(records,saved,owner,today=reportToday(),now=Date.now(),precomputed=null){
  const byId=new Map(records.map(r=>[r.id,r]));
  const rules=new Map((precomputed||assistantRuleItems(records.filter(r=>!owner||(r.owners||[r.owner]).includes(owner)),today,assistantSettings(saved))).map(item=>[item.ruleKey,item]));
  const aliases=new Map();
  for(const rule of rules.values())for(const key of rule.aliases||[])aliases.set(key,rule);
  const plans=saved.filter(entry=>entry.kind==='rollout');
  for(const plan of plans){
    const row=byId.get(plan.demandId);
    if(!row||owner&&!(row.owners||[row.owner]).includes(owner))continue;
    const item=rolloutReminder(row,plan,today);
    if(item)rules.set(item.ruleKey,item);
  }
  const items=new Map([...rules.values()].map(item=>[item.key,item]));
  const newest=new Map(),related=new Map();
  for(const entry of saved){
    if(entry.kind==='rollout'||entry.kind==='ruleSettings')continue;
    const rule=entry.kind==='rule'&&(rules.get(entry.ruleKey)||aliases.get(entry.ruleKey));
    const key=rule?.key||entry.id||entry.ruleKey;
    if(!related.has(key))related.set(key,[]);
    related.get(key).push(entry);
    const prior=newest.get(key);
    if(!prior||(Date.parse(entry.updatedAt)||0)>=(Date.parse(prior.updatedAt)||0))newest.set(key,entry);
  }
  for(const entry of newest.values()){
    const row=byId.get(entry.demandId);
    const responsible=entry.kind==='rule'&&row?row.owner:entry.owner;
    const assignees=entry.kind==='rule'&&row?(row.owners||[row.owner]):[responsible];
    if(owner&&!assignees.includes(owner))continue;
    const rule=entry.kind==='rule'&&(rules.get(entry.ruleKey)||aliases.get(entry.ruleKey));
    const item=rule?{...entry,...rule,status:entry.status,snoozeUntil:entry.snoozeUntil}:{...entry,key:entry.kind==='rule'?'rule/'+entry.ruleKey:entry.id,rank:2};
    if(rule)item.id=entry.id;
    if(entry.kind==='rule'&&entry.ruleKey?.includes(',"external",'))item.externalEvidence=true;
    const siblings=rule&&related.get(rule.key);
    if(siblings?.length>1){
      // A late partition can join two formerly separate episodes. Keep notes from both.
      item.relatedIds=siblings.map(r=>r.id);
      const notes=new Map();
      for(const sibling of siblings)for(const note of sibling.followups||[])notes.set(followupKey(note),note);
      item.followups=[...notes.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
      if(siblings.some(r=>r.focusDate===today))item.focusDate=today;
    }
    item.owner=responsible;
    item.sourceLabel=rule?.sourceLabel||(item.externalEvidence?'外部取数 · 分天监控':'')||({date:'定时提醒',days:'完整日提醒'}[entry.kind])||(entry.segment?'实验监控':'需求进度');
    if(!item.nextStep&&entry.kind==='rule')item.nextStep=entry.segment?'打开该阶段的实验明细，核对原提醒。':'打开关联需求，核对进展。';
    if(entry.status==='done'||entry.status==='ignored'){
      item.bucket='handled';
      item.statusLabel=entry.status==='done'?'已完成':'已忽略';
      item.when=entry.updatedAt?assistantTime(entry.updatedAt)+' '+item.statusLabel:'';
      item.nextStep='';
    }else if(rule?.bucket==='handled'){
      item.nextStep='';
    }else if(entry.kind==='date'){
      const due=Date.parse(entry.dueAt);
      item.bucket=due<=now?'today':'waiting';
      item.statusLabel=due<=now?'待处理':'待触发';
      item.when=assistantTime(entry.dueAt)+(due<=now?' 已到提醒时间':' 提醒');
    }else if(entry.kind==='days'){
      const progress=assistantDayProgress(entry,row?.monitorOriginal||row),ready=progress.count>=entry.minDays;
      item.bucket=ready?'today':progress.closed?'handled':'waiting';
      item.statusLabel=ready?'待处理':progress.closed?'条件已结束':'待触发';
      item.when='第 '+entry.segment+' 段 · 已有 '+progress.count+' / '+entry.minDays+' 个完整日';
      if(progress.closed&&!ready)item.when+=row?' · 本段已结束':' · 关联需求已移除';
      if(ready)item.nextStep='打开该阶段的分组明细，复核实验结果。';
      else if(!progress.closed)item.nextStep='再积累 '+(entry.minDays-progress.count)+' 个完整日后提醒。';
    }else if(!rule){
      const deferred=!!(entry.snoozeUntil||entry.reviewAt);
      item.bucket=deferred?'today':'handled';
      item.statusLabel=deferred?'待处理':'条件已结束';
      item.when=deferred?assistantTime(entry.snoozeUntil||entry.reviewAt)+' 再次提醒':'当前数据已不再触发此规则';
      if(!deferred)item.nextStep='';
    }
    if(item.bucket!=='handled'){
      const review=Date.parse(entry.reviewAt)||0,snooze=Date.parse(entry.snoozeUntil)||0;
      const next=Math.max(review,snooze);
      if(next>now){
        item.bucket='waiting';item.statusLabel=review>=snooze?'待复查':'已推迟';
        item.when=assistantTime(new Date(next).toISOString())+(review>=snooze?' 复查':' 再次提醒');
      }else if(next&&item.bucket==='today'){
        item.when=assistantTime(new Date(next).toISOString())+(review>=snooze?' 到期复查':' 再次提醒')+(entry.kind==='days'?' · '+item.when:'');
      }
    }
    items.set(item.key,item);
  }
  const bucketOrder={today:0,waiting:1,handled:2};
  return [...items.values()].sort((a,b)=>{
    if(a.bucket!==b.bucket)return bucketOrder[a.bucket]-bucketOrder[b.bucket];
    if(a.bucket==='waiting'&&b.bucket==='waiting'){
      const due=item=>Math.max(Date.parse(item.snoozeUntil)||0,Date.parse(item.reviewAt)||0,Date.parse(item.dueAt)||0)||Infinity;
      const time=due(a)-due(b);
      if(time)return time;
    }
    if(a.bucket==='handled'&&b.bucket==='handled'){
      const time=(Date.parse(b.updatedAt||b.episode?.recoveredAt||b.episode?.lastDate)||0)-(Date.parse(a.updatedAt||a.episode?.recoveredAt||a.episode?.lastDate)||0);
      if(time)return time;
    }
    if(a.bucket==='today'){
      if(!!a.rollout!==!!b.rollout)return a.rollout?-1:1;
      const impact=(b.episode?.impactYuan||0)-(a.episode?.impactYuan||0);
      if(impact)return impact;
    }
    return a.rank-b.rank||(a.dueAt||'').localeCompare(b.dueAt||'')||a.title.localeCompare(b.title,'zh');
  });
}
function assistantCurrent(now=Date.now()){
  if(!canUseWorkAssistant())return [];
  const saved=databaseRecords('assistantItems'),owner=assistantOwner(),cached=assistantView.cache;
  const people=new Set(assignmentPeople().map(person=>person.id)),rosterKey=JSON.stringify([...people]);
  if(cached&&cached.rosterKey===rosterKey&&cached.rows===rows&&cached.saved===saved&&cached.owner===owner&&cached.profile===companyProfile&&
      cached.revision===workspaceState.revision&&now>=cached.from&&now<cached.until)return cached.items;
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const settings=assistantSettings(saved);
  const sameData=cached&&cached.settings===settings&&cached.rosterKey===rosterKey&&cached.rows===rows&&cached.profile===companyProfile&&cached.owner===owner&&cached.today===today;
  const linkedRows=sameData?cached.linkedRows:rows.map(row=>{
    const owners=storedDemandOwners(row).filter(id=>people.has(id));
    return {...(typeof monitoredDemand==='function'?monitoredDemand(row):row),owners,owner:owners.join('、')};
  });
  const rules=sameData?cached.rules:assistantRuleItems(linkedRows.filter(r=>!owner||(r.owners||[r.owner]).includes(owner)),today,settings);
  const items=assistantInbox(linkedRows,saved,owner,today,now,rules);
  let until=Date.parse(revDay(today,1)+'T00:00:00+08:00');
  for(const item of items){
    if(item.bucket!=='waiting')continue;
    for(const value of [item.snoozeUntil,item.reviewAt,item.dueAt]){
      const instant=Date.parse(value);
      if(instant>now&&instant<until)until=instant;
    }
  }
  assistantView.cache={rows,linkedRows,rosterKey,saved,owner,today,rules,settings,profile:companyProfile,revision:workspaceState.revision,from:now,until,items};
  return items;
}
function assistantIsFocus(item,today=reportToday()){
  return item.focusDate===today&&item.bucket!=='handled';
}
function assistantEpisode(item){
  const e=item.episode;
  if(!e)return '';
  const phase={active:'异常持续中','awaiting-data':'等待新完整日',gap:'恢复待核对',recovered:'指标已恢复',ended:'观测已结束'}[e.phase]||'';
  const dates=e.firstDate===e.lastDate?e.firstDate:e.firstDate+' 至 '+e.lastDate;
  const duration=e.consecutiveDays?'连续 '+e.consecutiveDays+' 个完整日':'';
  const coverage=[duration,e.affectedDays?'累计异常 '+e.affectedDays+' 天':'',e.recoveredAt?'恢复于 '+e.recoveredAt:''].filter(Boolean);
  const impact=Number.isFinite(e.impactYuan)?'<p>'+esc(e.lastDate)+' 估算消耗缺口 <b>'+esc(groupNumber(e.impactYuan,' 元'))+'</b><small>'+esc(e.impactBasis||'最近可比异常日，按实验组流量折算')+'</small></p>':'';
  return '<div class="as-episode"><p><b>'+esc(phase)+'</b> '+esc(coverage.join(' · '))+'</p><button type="button" data-as-evidence data-as-key="'+esc(item.key)+'" aria-label="查看这段完整日 '+esc(dates)+'">'+esc(dates)+' · 查看完整日</button>'+impact+'</div>';
}
function assistantFollowupHistory(item){
  const entries=item.followups||[];
  const note=entry=>'<time>'+esc(assistantTime(entry.at))+'</time><p>'+esc(entry.note)+'</p>';
  const latest=entries.at(-1);
  const older=entries.length>1?'<details><summary>以往跟进（'+(entries.length-1)+'）</summary><ol>'+entries.slice(0,-1).reverse().map(entry=>'<li>'+note(entry)+(entry.reviewAt?'<small>记录时约定复查　'+esc(assistantTime(entry.reviewAt))+'</small>':'')+'</li>').join('')+'</ol></details>':'';
  const review=item.reviewAt?'<p class="as-review-at">复查时间　'+esc(assistantTime(item.reviewAt))+'（北京时间）</p>':'';
  if(!latest&&!review)return '';
  return '<div class="as-followup-history">'+(latest?'<strong>最近跟进</strong> '+note(latest):'')+review+older+'</div>';
}
function openAssistantEvidence(item){
  if(!canUseWorkAssistant()||!item.episode)return;
  const origin=rows.find(r=>r.id===item.demandId),row=item.externalEvidence?monitoredDemand(origin):origin;
  const stage=row&&allSegments(row).find(s=>s.number===item.segment);
  const group=stage&&scopedMetricGroups(stage).find(g=>g.controlSid===item.controlSid&&g.sid===item.sid&&(g.placement||'')===(item.placement||''));
  const e=item.episode,range={start:e.firstDate,through:e.checkedAt||e.recoveredAt||e.lastDate};
  const days=group?groupDays(stage,group,range):[];
  const context=[item.externalEvidence?group?.externalBasis||'外部取数':'工作区',row?.title,'第 '+item.segment+' 段',item.placement,'对照 '+(item.controlSid||'—')+' / 实验 '+(item.sid||'—')].filter(Boolean).join(' · ');
  const measure=groupMetrics.find(([label])=>label===e.metric)||groupMetrics.find(([,key])=>key==='cost');
  const [label,key]=measure;
  const comparison=!item.externalEvidence&&['cost','click','imp','deep'].includes(key)?'等流量变化':'相对变化';
  const body=days.length?'<div class="tablewrap"><table><thead><tr><th>完整日</th><th>对照组'+esc(label)+'</th><th>实验组'+esc(label)+'</th><th>'+comparison+'</th></tr></thead><tbody>'+days.map(day=>{
    const entry=periodReading(stage,group,key,[day]);
    return '<tr><td>'+esc(day.date)+(day.date===e.recoveredAt?' · 恢复':'')+'</td><td>'+esc(groupNumber(entry.control,entry.unit))+'</td><td>'+esc(groupNumber(entry.treatment,entry.unit))+'</td><td>'+esc(groupNumber(entry.change,'%',true))+'</td></tr>';
  }).join('')+'</tbody></table></div>':'<p>该区间暂无这组 SID 与版位的可比完整日数据。</p>';
  const gap=e.gap?'<p>'+esc(e.gap)+' 缺少可比数据，尚不能确认恢复。</p>':'';
  openDialog(dhead('异常区间的完整日',item.title)+'<div class="dbody as-evidence"><p>'+esc(context)+'</p><h3>'+esc(range.start+' 至 '+range.through)+'</h3>'+gap+body+'</div>');
}
function assistantCanFinish(item){
  return item.bucket==='today'&&!item.rollout&&item.status==='open'&&
    !(Date.parse(item.reviewAt)>Date.now()||Date.parse(item.snoozeUntil)>Date.now());
}
function assistantDatePresets(label){
  const today=reportToday();
  const workday=typeof chinaNextWorkday==='function'&&chinaNextWorkday(today)!==revDay(today,1)?'<button type="button" data-as-review-days="workday">下个工作日 09:00</button>':'';
  return '<div class="followup-dates" role="group" aria-label="填入'+label+'"><button type="button" data-as-review-days="1">明天 09:00</button>'+workday+'<button type="button" data-as-review-days="7">一周后 09:00</button></div>';
}
function openAssistantFollowup(item){
  if(!canUseWorkAssistant()||item.rollout)return;
  const review=item.reviewAt?assistantTime(item.reviewAt).replace(' ','T'):'';
  const schedule=item.bucket==='handled'?'':'<label class="field">下次复查（北京时间，选填）<input type="datetime-local" name="review" value="'+esc(review)+'"></label>'+
    assistantDatePresets('下次复查时间')+
    '<p class="as-hint">'+(review?'保留当前时间会沿用已有安排，清空会取消复查。':'设定后可在「等待提醒」查看，到时回到「待处理」。')+'</p>';
  const finish=assistantCanFinish(item)?'<button type="submit" class="outline" data-as-finish>保存并完成提醒</button>':'';
  openDialog(dhead('记录跟进结果',item.title)+'<form id="as-followup-form" data-watch-draft data-key="'+esc(item.key)+'" data-original-review="'+esc(item.reviewAt||'')+'"><div class="dbody"><label class="field">这次跟进的结果<textarea name="note" rows="4" maxlength="2000" required placeholder="例如：已核对出价配置，维持当前流量，等次日消耗出数后复核。"></textarea></label>'+schedule+'<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存跟进</button>'+finish+'</div></form>');
  document.getElementById('as-followup-form')?.elements.note.focus();
}
async function submitAssistantFollowup(form,finish=false){
  const submit=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  if(!canUseWorkAssistant()||submit.disabled)return;
  error.textContent='';
  try{
    const item=assistantCurrent().find(i=>i.key===form.dataset.key);
    if(!item||item.rollout)throw Error('当前提醒已更新，请重新打开后核对。');
    const note=form.elements.note.value.trim();
    if(!note||note.length>2000)throw Error('请填写 1 至 2000 字的跟进结果。');
    const initial=form.dataset.originalReview||'',field=form.elements.review;
    let reviewAt=item.reviewAt||'';
    if(field&&field.value!==(initial?assistantTime(initial).replace(' ','T'):'')){
      if(item.bucket==='handled')throw Error('提醒已进入处理记录，请先恢复再安排复查。');
      if(initial!==reviewAt)throw Error('复查时间已更新，请重新打开后核对。');
      const time=Date.parse(field.value+'+08:00');
      if(field.value&&(!Number.isFinite(time)||time<=Date.now()))throw Error('复查时间须晚于当前时间。');
      reviewAt=field.value?new Date(time).toISOString():'';
      if(reviewAt&&assistantTime(reviewAt).replace(' ','T')!==field.value)throw Error('请检查复查日期和时间。');
    }
    if(finish){
      if(!assistantCanFinish(item)||initial!==(item.reviewAt||''))throw Error('提醒状态或复查时间已更新，请重新打开后核对。');
      if(reviewAt&&reviewAt!==initial)throw Error('已安排复查，请选择「保存跟进」。');
      reviewAt='';
    }
    submit.disabled=true;form.inert=true;form.dataset.editorSaving='';
    const followups=[...(item.followups||[]),{at:new Date().toISOString(),note,reviewAt}];
    await assistantSave({...item,followups,reviewAt,...(finish?{status:'done',snoozeUntil:''}:{})});
    const text=finish?'已保存跟进并完成提醒':'跟进结果已保存';
    const updated=assistantCurrent().find(i=>i.key===item.key);
    if(updated)assistantView.notice={text,key:item.key,tab:updated.bucket};
    if(form.isConnected)dialog.close();
    renderAssistant();assistantUpdateCount();toast(text);
  }catch(err){submit.disabled=false;error.textContent=err.message;}
  finally{form.inert=false;delete form.dataset.editorSaving;}
}
async function toggleAssistantFocus(button,item){
  if(!canUseWorkAssistant()||button.disabled||item.bucket==='handled')return;
  button.disabled=true;
  try{
    const focusDate=assistantIsFocus(item)?'':reportToday();
    await assistantSave({...item,focusDate});
    assistantView.notice={text:focusDate?'已加入今天跟进':'已取消今天跟进',tab:focusDate?'focus':item.bucket,key:item.key};
    renderAssistant();assistantUpdateCount();
  }catch(err){button.disabled=false;toast(err.message);}
}
function assistantRow(item){
  const row=rows.find(r=>r.id===item.demandId),handled=item.bucket==='handled',pending=item.bucket==='today';
  const destination=row&&(row.archived?{attrs:'data-id="'+row.id+'"',label:'查看已归档需求'}:homeInboxAction(item,row,reportToday()));
  const meta=[item.demandId?'AD-'+item.demandId:'',item.owner,item.segment?'第 '+item.segment+' 段':'',
    item.sid?'对照 '+item.controlSid+' / 实验 '+item.sid:'',item.placement].filter(Boolean);
  const action=(key,text)=>'<button type="button" data-as-action="'+key+'" data-as-key="'+esc(item.key)+'">'+text+'</button>';
  const link=destination?'<button type="button" class="as-link" '+destination.attrs+'>'+esc(destination.label)+'</button>':'';
  const actions=['<button type="button" class="as-track" data-as-followup data-as-key="'+esc(item.key)+'">记跟进</button>'];
  if(!handled)actions.push('<button type="button" data-as-focus data-as-key="'+esc(item.key)+'" aria-pressed="'+assistantIsFocus(item)+'">'+(assistantIsFocus(item)?'取消今天跟进':'加入今天跟进')+'</button>');
  if(pending)actions.push(action('done','标记完成'),action('snooze','明天 09:00 提醒'));
  if(!handled){
    if(!pending&&Date.parse(item.snoozeUntil)>Date.now())actions.push(action('unsnooze','取消推迟'));
    actions.push(action('ignored','忽略此条'));
  }else if(['done','ignored'].includes(item.status))actions.push(action('restore','恢复提醒'));
  const status=!pending?'<span class="as-status">'+esc(item.statusLabel||'')+'</span>':'';
  const reason=item.reason||'';
  const datePrefix=/^(\d{4}-\d{2}-\d{2}) · /.exec(reason);
  const explanation=datePrefix&&item.when?.startsWith(datePrefix[1])?reason.slice(datePrefix[0].length):reason;
  const context=meta.length?'<small class="as-context">'+esc(meta.join(' · '))+'</small>':'';
  return '<li class="as-item" tabindex="-1" data-assistant-item-key="'+esc(item.key)+'"><div class="as-item-body">'+
    '<div class="as-origin"><b>'+esc(item.sourceLabel==='实验监控'?'实验监控 · 工作区':item.sourceLabel||'提醒')+'</b>'+status+(typeof monitorState!=='undefined'&&monitorState.errors?.includes(String(item.demandId))?'<b class="monitor-stale">数据未更新</b>':'')+(item.when?'<span>'+esc(item.when)+'</span>':'')+'</div>'+
    '<h3>'+esc(item.title)+'</h3>'+context+
    (!handled&&item.nextStep?'<p class="as-next"><strong>下一步</strong>'+esc(item.nextStep)+'</p>':'')+
    assistantEpisode(item)+(explanation?'<p class="as-reason"><strong>'+(item.kind==='rule'?'触发原因':'备注')+'</strong>'+esc(explanation)+'</p>':'')+
    assistantFollowupHistory(item)+'</div><div class="as-item-actions">'+link+
    (item.rollout?'':actions.slice(0,2).join(''))+
    (item.rollout&&item.externalEvidence?'':'<details class="as-secondary"><summary>更多操作</summary>'+
      (item.rollout?'':actions.slice(2).join(''))+(item.externalEvidence||item.demandId&&!row?'':'<button type="button" data-im-reminder="'+esc(item.key)+'">'+(row?.visibility==='private'?'自填 IM 消息':'发送到 IM')+'</button>')+'</details>')+'</div></li>';
}
function assistantList(items){
  return '<ul class="as-items">'+items.map(assistantRow).join('')+'</ul>';
}
function aiBriefItems(items){
  const shareable=new Set(rows.filter(r=>r.visibility!=='private').map(r=>r.id));
  return items.filter(i=>!i.externalEvidence&&(!i.demandId||shareable.has(i.demandId))).slice(0,3);
}
function assistantSummaryKey(items){
  return JSON.stringify([companyId,assistantOwner(),reportToday(),items.slice(0,3).map(i=>[i.key,i.title,i.reason])]);
}
function assistantSchedule(at){
  if(assistantView.timerAt===at)return;
  clearTimeout(assistantView.timer);assistantView.timerAt=at;
  assistantView.timer=setTimeout(()=>{
    assistantView.timerAt=0;
    assistantRefresh();
  },Math.min(2147483000,Math.max(50,at-Date.now()+50)));
}
function renderAssistant(){
  if(!canUseWorkAssistant())return;
  const root=document.getElementById('assistant-space');
  if(!root)return;
  const owner=assistantOwner(),items=typeof workInboxItems==='function'?workInboxItems():assistantCurrent(),tab=assistantView.tab;
  const demandIds=new Set(rows.map(r=>r.id));
  const refs=typeof referenceTasks==='function'?referenceTasks(''):[];
  const owners=[...new Set([...rows.flatMap(demandOwners),...refs.map(t=>t.r.owner),...databaseRecords('assistantItems').filter(i=>i.kind!=='rule'||!demandIds.has(i.demandId)).map(i=>i.owner),owner].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
  const tabs=[['today','待处理'],['focus','今天跟进'],['waiting','等待提醒'],['handled','处理记录']];
  const today=reportToday();
  const inTab=(item,key)=>key==='focus'?assistantIsFocus(item,today):item.bucket===key;
  const counts=Object.fromEntries(tabs.map(([k])=>[k,items.filter(i=>inTab(i,k)).length]));
  const dueRefs=refs.filter(t=>!owner||t.r.owner===owner);

  const tabbar=tabs.map(([k,label])=>'<button type="button" data-as-tab="'+k+'" aria-pressed="'+(tab===k)+'">'+label+' <small>'+counts[k]+'</small></button>').join('');
  const history=tab==='handled',outcome=assistantView.historyFilter||'all';
  const tabRefs=dueRefs.filter(t=>referenceBucket(t.r,today)===tab&&(!history||outcome==='all'||outcome==='done'));
  const resultFor=item=>item.status==='open'&&item.episode?.phase==='recovered'?'recovered':item.status;
  const visible=items.filter(i=>i.kind!=='reference'&&inTab(i,tab)&&(!history||outcome==='all'||resultFor(i)===outcome));
  const outcomes=[['all','全部结果'],['done','已完成'],['ignored','已忽略'],['recovered','指标已恢复'],['open','条件已结束']];
  const filter=history&&counts.handled?'<label>处理结果 <select id="as-outcome">'+outcomes.map(([k,v])=>'<option value="'+k+'" '+(k===outcome?'selected':'')+'>'+v+'</option>').join('')+'</select></label>':'';
  const hint={focus:'由你选定的今日事项，按北京时间更新。',today:'已触发的事项，可直接进入对应需求或实验分组核对。',waiting:'达到指定时间或完整日数后，提醒会移入「待处理」。',handled:'查看处理结果，以及指标恢复或观测结束的提醒。'};
  const empty={focus:'尚未选择今天跟进的事项。可在提醒上点击「加入今天跟进」。',today:'当前范围没有待处理的提醒。',waiting:'当前范围没有等待时间或实验数据的提醒。',handled:outcome==='all'?'还没有处理记录。':'没有符合该结果的记录。'};
  const current=items.filter(i=>i.bucket==='today'),brief=aiBriefItems(current),ai=window.WorkAssistantAI;
  const key=assistantSummaryKey(brief),summary=assistantView.summary,aiText=summary?.key===key?summary.text:'';
  const notice=assistantView.notice;
  root.innerHTML='<div class="as-toolbar"><label>负责人 <select id="as-owner"><option value="">全部负责人</option>'+owners.map(n=>'<option value="'+esc(n)+'" '+(owner===n?'selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><small class="as-onsite">站内提醒 · 北京时间</small><button type="button" class="outline" data-rollout-plans>放量计划</button><button type="button" class="outline" data-as-rules>规则设置</button><button type="button" class="primary" data-as-new>新建提醒</button></div>'+
    (typeof monitorFailureNotice==='function'?monitorFailureNotice():'')+
    '<section class="pool as-inbox"><nav class="as-tabs" aria-label="提醒状态">'+tabbar+'</nav>'+
    '<div class="as-list-head"><p>'+hint[tab]+'</p>'+filter+'</div>'+
    (notice?'<div class="as-notice" role="status">'+esc(notice.text)+' <button type="button" data-as-destination>查看'+tabs.find(([k])=>k===notice.tab)[1]+'</button></div>':'')+
    (visible.length?assistantList(visible):tabRefs.length?'':'<p class="as-empty">'+empty[tab]+'</p>')+'</section>'+
    (typeof assistantReferenceList==='function'?assistantReferenceList(tab,tabRefs):'')+
    (tab==='today'?'<section class="pool as-brief"><button type="button" class="as-brief-toggle" data-as-ai-panel aria-expanded="'+assistantView.aiOpen+'">公司 AI 简报 '+(assistantView.aiOpen?'▴':'▾')+'</button>'+
    (assistantView.aiOpen?'<div class="as-brief-content"><p>'+ (brief.length?'可用公司模型整理前 '+brief.length+' 项可共享提醒。':'有可共享的待办时，可生成行动摘要。')+'</p><div class="as-brief-controls">'+(ai?.controls?.()||'')+
    (brief.length&&ai?'<button type="button" class="outline" data-as-brief data-assistant-ai-run '+(ai.ready?.()&&!summary?.pending?'':'disabled')+'>生成摘要</button>':'')+'</div>'+
    '<p class="as-summary" role="status" '+(aiText?'':'hidden')+'>'+esc(aiText)+'</p></div>':'')+'</section>':'');
  assistantSchedule(assistantView.cache.until);
}

function assistantPendingCount(now=Date.now()){
  if(!canUseWorkAssistant())return 0;
  if(!workspaceState||!companyProfile)return 0;
  const items=typeof workInboxItems==='function'?workInboxItems(Number(now)):assistantCurrent(Number(now));
  assistantSchedule(assistantView.cache.until);
  return items.filter(item=>item.bucket==='today').length;
}
function assistantUpdateCount(){
  if(typeof syncAssistantCount==='function')syncAssistantCount();
}
function assistantFormPreview(form){
  const f=form.elements,preview=form.querySelector('[data-as-preview]');
  const submit=form.querySelector('[type=submit]');
  const days=f.trigger.value==='days';
  let heading='',detail='',ready=false;
  if(!days){
    const due=Date.parse(f.due.value+'+08:00');
    if(Number.isFinite(due)){
      ready=true;
      const reached=due<=Date.now();
      heading=reached?'已到提醒时间，保存后进入待处理':'将于 '+assistantTime(f.due.value+'+08:00')+' 提醒';
      detail=reached?'指定时间为 '+assistantTime(f.due.value+'+08:00')+'（北京时间）。':'按北京时间计算。保存后可在「等待提醒」查看。';
    }else heading='选择提醒日期和时间';
  }else{
    const row=rows.find(r=>r.id===Number(f.demandId.value));
    const pairs=assistantPairs(row),pair=pairs.find(p=>p.key===f.pair.value);
    const target=Number(f.minDays.value);
    if(!row)heading='选择要跟进的需求';
    else if(!pairs.length)heading='该需求尚未配置实验组，可切换为指定时间提醒';
    else if(!pair)heading='选择该需求的对照组和实验组';
    else if(!Number.isInteger(target)||target<1||target>365)heading='完整日数可填 1 至 365';
    else{
      const segment=Number(form.dataset.segment);
      const progress=assistantDayProgress({...pair,segment},row);
      const remaining=target-progress.count;
      ready=remaining<=0||!progress.closed;
      heading=remaining<=0?'已达到 '+target+' 个完整日，保存后进入待处理':
        ready?'已有 '+progress.count+' 个完整日，再有 '+remaining+' 天出数时提醒':'实验段已结束，共有 '+progress.count+' 个完整日';
      detail=ready?'跟踪第 '+segment+' 段 · 对照 '+pair.controlSid+' / 实验 '+pair.sid+(pair.placement?' · '+pair.placement:'')+'。上线和切换当天跳过。':'可调整目标天数，或选择其他实验。';
    }
  }
  preview.querySelector('strong').textContent=heading;
  preview.querySelector('span').textContent=detail;
  submit.disabled=!ready;
}
function assistantUpdateForm(form,selectedPair){
  const f=form.elements,row=rows.find(r=>r.id===Number(f.demandId.value)),pairs=assistantPairs(row);
  const isDays=f.trigger.value==='days';
  const existing=f.pair.value;
  const matches=selectedPair?pairs.filter(p=>typeof selectedPair==='string'?p.sid===selectedPair:p.sid===selectedPair.sid&&(!selectedPair.controlSid||p.controlSid===selectedPair.controlSid)&&(!selectedPair.placement||p.placement===selectedPair.placement)):[];
  f.pair.innerHTML='<option value="">'+(!row?'先选择关联需求':!pairs.length?'该需求尚未配置实验分组':'选择对照 / 实验 SID 和版位')+'</option>'+
    pairs.map(p=>'<option value="'+esc(p.key)+'">'+esc(p.label)+'</option>').join('');
  if(matches.length===1)f.pair.value=matches[0].key;
  else if(!selectedPair&&pairs.some(p=>p.key===existing))f.pair.value=existing;
  else if(!selectedPair&&pairs.length===1)f.pair.value=pairs[0].key;
  f.demandId.required=isDays;
  f.pair.required=isDays;f.pair.disabled=!isDays||!pairs.length;
  f.minDays.required=isDays;f.minDays.disabled=!isDays;
  f.due.required=!isDays;f.due.disabled=isDays;
  form.querySelector('[data-as-date-fields]').hidden=isDays;
  form.querySelector('[data-as-days-fields]').hidden=!isDays;
  form.dataset.segment=row?String(runNumber(row)):'';
  assistantFormPreview(form);
}
function suggestedReminderOwner(row){
  const selected=assistantOwner(),people=row?.owners||(row?.owner?[row.owner]:[]);
  const ids=new Set(assignmentPeople().map(p=>p.id));
  return [people.includes(selected)?selected:'',...people,selected].find(id=>ids.has(id))||'';
}
function openAssistantReminder(row=null,groupOrSid=null){
  if(!canUseWorkAssistant())return;
  if(typeof row!=='object')row=rows.find(r=>String(r.id)===String(row));
  const choices=rows.filter(r=>!r.archived||r.id===row?.id);
  const option=r=>'<option value="'+esc(r.id)+'" '+(r.id===row?.id?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>';
  const days=groupOrSid&&assistantPairs(row).length;
  openDialog(dhead('新建站内提醒')+'<form id="as-reminder-form"><div class="dbody"><label class="field">要做的事<input name="title" required maxlength="200" placeholder="例如：核对推荐卡实验的消耗和 CPA"></label>'+
    '<fieldset class="as-trigger"><legend>什么时候提醒</legend><label><input type="radio" name="trigger" value="date" '+(!days?'checked':'')+'>指定时间</label><label><input type="radio" name="trigger" value="days" '+(days?'checked':'')+'>实验数据满完整日</label></fieldset>'+
    '<div class="formgrid"><label class="field">关联需求<select name="demandId"><option value="">不关联需求</option>'+choices.map(option).join('')+'</select></label>'+
    '<label class="field">负责人'+assignmentSelect(suggestedReminderOwner(row))+'</label></div>'+
    '<div data-as-date-fields><label class="field">提醒时间（北京时间）<input type="datetime-local" name="due" value="'+revDay(reportToday(),1)+'T09:00"></label>'+assistantDatePresets('提醒时间')+'</div>'+
    '<div data-as-days-fields><div class="formgrid"><label class="field">实验分组与版位<select name="pair"></select></label><label class="field">目标完整日数<input type="number" name="minDays" min="1" max="365" step="1" value="3"></label></div></div>'+
    '<label class="field">备注<textarea name="reason" rows="2" maxlength="2000" placeholder="选填，例如这次需要比较哪些指标"></textarea></label>'+
    '<div class="as-preview" data-as-preview role="status" aria-live="polite" aria-atomic="true"><strong></strong><span></span></div><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">创建提醒</button></div></form>');
  const form=document.getElementById('as-reminder-form');
  form.dataset.suggestedOwner=form.elements.owner.value;
  assistantUpdateForm(form,groupOrSid);
  watchFormDraft(form);
  form.elements.title.focus();
}
function assistantStoredItem(item){
  const now=new Date().toISOString();
  const id=item.id||(crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''));
  return {id,kind:item.kind,status:item.status||'open',title:item.title,owner:item.owner||'',
    demandId:item.demandId??null,segment:item.segment||0,sid:item.sid||'',controlSid:item.controlSid||'',placement:item.placement||'',
    dueAt:item.dueAt||'',minDays:item.minDays||0,snoozeUntil:item.snoozeUntil||'',ruleKey:item.ruleKey||'',reason:item.reason||'',
    ...(item.focusDate!==undefined?{focusDate:item.focusDate}:{}),
    ...(item.reviewAt!==undefined?{reviewAt:item.reviewAt}:{}),
    ...(item.followups!==undefined?{followups:item.followups}:{}),
    createdAt:item.createdAt||now,updatedAt:now};
}
async function assistantSave(item){
  if(!canUseWorkAssistant())throw Error('仅超级管理员可操作工作助理');
  const records=databaseRecords('assistantItems');
  const existing=records.find(r=>r.id===item.id)||records.find(r=>item.ruleKey&&r.ruleKey===item.ruleKey);
  const next=assistantStoredItem({...existing,...item,id:existing?.id||item.id});
  if(next.kind==='rule')next.owner=existing?.owner||''; // The linked demand supplies its current owners.
  const related=new Set(item.relatedIds||[]);
  if(related.size>1){
    // Each saved record owns its original note prefix; append new entries to the active record only.
    const known=new Set(records.filter(r=>related.has(r.id)).flatMap(r=>(r.followups||[]).map(followupKey)));
    next.followups=[...(existing?.followups||[]),...(item.followups||[]).filter(n=>!known.has(followupKey(n)))];
  }
  const updates=records.map(r=>{
    if(r.id===next.id)return next;
    if(related.has(r.id)&&next.focusDate===''&&r.focusDate)return {...r,focusDate:''};
    return r;
  });
  if(!existing)updates.push(next);
  await writeCollections({assistantItems:updates});
  return next;
}
async function assistantSubmit(form){
  const f=form.elements,submit=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  if(submit.disabled)return;
  error.textContent='';
  try{
    const title=f.title.value.trim(),owner=f.owner.value.trim(),reason=f.reason.value.trim(),kind=f.trigger.value;
    if(!title)throw Error('填写要提醒的事项。');
    const row=rows.find(r=>r.id===Number(f.demandId.value));
    let extra;
    if(kind==='days'){
      const pair=assistantPairs(row).find(p=>p.key===f.pair.value),minDays=Number(f.minDays.value);
      if(!row||!pair)throw Error('请选择已配置实验分组的需求和 SID 配对。');
      if(String(runNumber(row))!==form.dataset.segment)throw Error('实验分组已调整，请重新选择需求。');
      if(!Number.isInteger(minDays)||minDays<1||minDays>365)throw Error('完整日数请填写 1 到 365 的整数。');
      extra={segment:runNumber(row),sid:pair.sid,controlSid:pair.controlSid,placement:pair.placement,minDays};
      const progress=assistantDayProgress(extra,row);
      if(progress.closed&&progress.count<minDays)throw Error('该实验段已结束，请调整完整日数或选择其他实验。');
    }else{
      const due=Date.parse(f.due.value+'+08:00');
      if(!Number.isFinite(due))throw Error('选择有效的北京时间。');
      extra={dueAt:new Date(due).toISOString()};
    }
    submit.disabled=true;
    const stored=await assistantSave({title,owner,reason,kind,demandId:row?.id??null,...extra});
    const inAssistant=view.nav==='工作助理';
    if(inAssistant&&assistantOwner()&&assistantOwner()!==owner)assistantSetOwner(owner);
    const destination=kind==='days'?assistantDayProgress(extra,row).count>=extra.minDays:Date.parse(stored.dueAt)<=Date.now();
    if(inAssistant){
      assistantView.notice=null;assistantView.tab=destination?'today':'waiting';
      renderAssistant();
    }
    assistantUpdateCount();
    if(form.isConnected)dialog.close();
    toast('已创建，可在工作助理的「'+(destination?'待处理':'等待提醒')+'」查看。');
  }catch(err){error.textContent=err.message;submit.disabled=false;}
}
async function assistantAct(button){
  const action=button.dataset.asAction;
  const item=assistantCurrent().find(i=>i.key===button.dataset.asKey);
  if(!item||button.disabled)return;
  const allowed={restore:['done','ignored'].includes(item.status),done:item.bucket==='today',snooze:item.bucket==='today',
    ignored:item.bucket!=='handled',unsnooze:item.bucket==='waiting'&&Date.parse(item.snoozeUntil)>Date.now()};
  if(!allowed[action])return;
  button.disabled=true;
  try{
    if(action==='restore'||action==='unsnooze'){
      await assistantSave({...item,status:'open',snoozeUntil:item.kind==='rule'&&action==='restore'?new Date().toISOString():''});
    }else if(action==='snooze'){
      await assistantSave({...item,snoozeUntil:new Date(revDay(reportToday(),1)+'T09:00:00+08:00').toISOString()});
    }else{
      await assistantSave({...item,status:action,snoozeUntil:'',reviewAt:''});
    }
    const updated=assistantCurrent().find(i=>i.key===item.key);
    const text={restore:'已恢复提醒',unsnooze:'已取消推迟',snooze:'已推迟至明天 09:00（北京时间）',done:'已标记完成',ignored:'已忽略此条提醒'}[action];
    if(updated){
      if(action==='restore'){assistantView.tab=updated.bucket;assistantView.historyFilter='all';}
      assistantView.notice={text,tab:updated.bucket,key:item.key};
    }
    renderAssistant();assistantUpdateCount();toast(text);

  }catch(err){button.disabled=false;toast(err.message);}
}
async function assistantBrief(){
  if(!canUseWorkAssistant())return;
  const ai=window.WorkAssistantAI;
  if(!ai?.ready())return;
  const items=aiBriefItems((typeof workInboxItems==='function'?workInboxItems():assistantCurrent()).filter(i=>i.bucket==='today'));
  const key=assistantSummaryKey(items);
  if(!items.length||assistantView.summary?.key===key&&assistantView.summary.pending)return;
  const request=++assistantView.request;
  assistantView.summary={key,pending:true,text:'公司 AI 正在整理今日待办…'};renderAssistant();
  let text;
  try{text=await ai.summarize({items:items.map(({title,reason})=>({title,reason}))});}
  catch(err){text='简报生成失败。'+err.message;}
  if(assistantView.request===request&&assistantView.summary?.key===key){
    assistantView.summary={key,text};if(view.nav==='工作助理')renderAssistant();
  }
}
document.addEventListener('change',event=>{
  const el=event.target;
  if(el.id==='as-outcome'){
    assistantView.historyFilter=el.value;assistantView.notice=null;renderAssistant();
    document.getElementById('as-outcome')?.focus({preventScroll:true});
  }
  if(el.id==='as-owner'){
    assistantSetOwner(el.value);renderAssistant();assistantUpdateCount();
    document.getElementById('as-owner')?.focus({preventScroll:true});
  }
  if(el.form?.id==='as-reminder-form'&&['demandId','trigger'].includes(el.name)){
    if(el.name==='demandId'){
      const row=rows.find(r=>r.id===Number(el.value));
      const owner=el.form.elements.owner;
      if(!owner.value||owner.value===el.form.dataset.suggestedOwner)owner.value=suggestedReminderOwner(row);
      el.form.dataset.suggestedOwner=suggestedReminderOwner(row);
    }
    assistantUpdateForm(el.form);
  }else if(el.form?.id==='as-reminder-form'&&el.name==='pair')assistantFormPreview(el.form);
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.form?.id==='as-followup-form'&&el.name==='review'){
    const finish=el.form.querySelector('[data-as-finish]');
    if(finish)finish.hidden=!!el.value&&el.value!==el.defaultValue;
  }
  if(el.form?.id==='as-rules-form'){
    const group=el.closest('.as-rule-group');
    if(group&&el.type==='checkbox'){
      const checks=group.querySelectorAll('input[type=checkbox]');
      group.querySelector('[data-rule-count]').textContent=[...checks].filter(c=>c.checked).length+' / '+checks.length+' 项启用';
    }
    el.form.querySelector('[data-rule-result]').textContent='条件已修改，点击预览重新试算。';
  }
  if(el.form?.id==='as-reminder-form'&&['due','minDays'].includes(el.name))assistantFormPreview(el.form);
});
document.addEventListener('click',event=>{
  const preset=event.target.closest('[data-as-review-days]');
  if(preset){
    const form=preset.form;
    const field=form?.id==='as-followup-form'?form.elements.review:form?.id==='as-reminder-form'?form.elements.due:null;
    if(!canUseWorkAssistant()||!field||field.disabled||form.inert)return;
    const days=preset.dataset.asReviewDays;
    const date=days==='workday'?chinaNextWorkday(reportToday()):revDay(reportToday(),Number(days));
    field.value=date+'T09:00';
    field.dispatchEvent(new Event('input',{bubbles:true}));
    return;
  }
  if(event.target.closest('[data-rule-preview]')){
    if(canUseWorkAssistant())previewAssistantRules(document.getElementById('as-rules-form'));
    return;
  }
  const button=event.target.closest('[data-as-rules],[data-as-new],[data-as-tab],[data-as-action],[data-as-brief],[data-as-destination],[data-as-ai-panel],[data-as-evidence],[data-as-focus],[data-as-followup]');
  if(!button)return;
  if(['asEvidence','asFocus','asFollowup'].some(field=>field in button.dataset)){
    const item=assistantCurrent().find(i=>i.key===button.dataset.asKey);
    if(!item)return;
    if('asEvidence' in button.dataset)openAssistantEvidence(item);
    else if('asFocus' in button.dataset)return toggleAssistantFocus(button,item);
    else openAssistantFollowup(item);
    return;
  }
  if(button.hasAttribute('data-as-rules'))openAssistantRules();
  else if(button.hasAttribute('data-as-new'))openAssistantReminder();
  else if(button.hasAttribute('data-as-ai-panel')){
    assistantView.aiOpen=!assistantView.aiOpen;renderAssistant();
    document.querySelector('[data-as-ai-panel]')?.focus({preventScroll:true});
  }else if(button.hasAttribute('data-as-destination')&&assistantView.notice){
    const notice=assistantView.notice;
    assistantView.tab=notice.tab;assistantView.historyFilter='all';assistantView.notice=null;renderAssistant();
    [...document.querySelectorAll('[data-assistant-item-key]')].find(el=>el.dataset.assistantItemKey===notice.key)?.focus();
  }else if(button.dataset.asTab){
    assistantView.notice=null;
    assistantView.tab=button.dataset.asTab;renderAssistant();
    document.querySelector('[data-as-tab="'+assistantView.tab+'"]')?.focus({preventScroll:true});
  }else if(button.dataset.asAction)assistantAct(button);
  else assistantBrief();
});
document.addEventListener('submit',event=>{
  if(event.target.id==='as-rules-form'){event.preventDefault();saveAssistantRules(event.target);}
  if(event.target.id==='as-reminder-form'){event.preventDefault();assistantSubmit(event.target);}
  if(event.target.id==='as-followup-form'){event.preventDefault();submitAssistantFollowup(event.target,event.submitter?.hasAttribute('data-as-finish'));}
});
function assistantRefresh(){
  if(!canUseWorkAssistant())return;
  if(!workspaceState||workspaceState.access?.restricted||document.hidden)return;
  const before=assistantView.cache?.items,current=assistantCurrent();
  if(current!==before){
    if(view.nav==='工作助理')renderAssistant();
    if(view.nav==='首页')renderHome();
  }
  assistantUpdateCount();
}
window.addEventListener('focus',assistantRefresh);
document.addEventListener('visibilitychange',assistantRefresh);
