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
  const stage=activeSegment(row),arms=knownArms(stage);
  const controls=arms.filter(a=>a.role==='control'),variants=arms.filter(a=>a.role==='treatment');
  const pairs=[];
  for(const arm of variants){
    const reports=(stage.metricGroups||[]).filter(g=>g.sid===arm.sid&&controls.some(c=>c.sid===g.controlSid));
    const available=reports.length?reports:controls.map(c=>({sid:arm.sid,controlSid:c.sid}));
    for(const pair of available){
      const key=JSON.stringify([pair.controlSid,pair.sid,pair.placement||'']);
      if(!pairs.some(p=>p.key===key))pairs.push({key,sid:pair.sid,controlSid:pair.controlSid,placement:pair.placement||'',
        label:arm.name+' · '+pair.controlSid+' / '+pair.sid+(pair.placement?' · '+pair.placement:'')});
    }
  }
  return pairs;
}
function assistantDayProgress(item,row){
  const stage=row&&allSegments(row).find(s=>s.number===item.segment);
  if(!stage)return {count:0,closed:true};
  const groups=(stage.metricGroups||[]).filter(g=>g.sid===item.sid&&g.controlSid===item.controlSid&&(!item.placement||g.placement===item.placement));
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
function assistantAgendaAction(row,today){
  if(row.state==='实验中'&&row.expEnd&&row.expEnd<=today&&!row.collected)return row.experimentDecisions?.length?'填写实际回收日期。':'核对完整日数据，再记录回收结论。';
  if(row.state==='待排期'&&!row.planStart)return '与研发确认开始和结束日期，更新需求排期。';
  if(row.state==='开发中'&&row.planEnd&&row.planEnd<=today)return '与研发确认交付情况，更新需求进度或排期。';
  if(row.state==='暂停')return '核对暂停原因，并约定下次跟进时间。';
  if(row.sidStart===today||row.launchDate===today)return '核对生效的流量组和版位，从下一个完整自然日观察。';
  return '打开需求，确认当前进展。';
}
const assistantEvidenceActions={
  '零消耗':'核对该组的流量分配、投放及消耗回传。',
  '指标异动':'查看分组明细，核对流量占比及相关指标。',
  '待匹配':'检查需求的实验组、对照组和对应 SID。',
  '待出数':'查看分区日期与 SID 配对，确认数据是否到齐。',
  '待核对':'核对分流量、对照基数和指标分母。'
};
function assistantRuleItems(records,today){
  const rules=[];
  for(const {row,notes,priority} of homeAgenda(records,today)){
    const identity=['agenda',row.state,runNumber(row),row.expEnd||'',row.planStart||'',row.planEnd||'',notes];
    const rule=assistantRule(row,identity,row.title,today+' · '+notes.join('；'),priority+1);
    rules.push({...rule,sourceLabel:'需求进度',when:today+' 检查',statusLabel:'待处理',nextStep:assistantAgendaAction(row,today)});
  }
  const yesterday=revDay(today,-1),byId=new Map(records.map(r=>[r.id,r]));
  for(const item of yesterdayEvidence(records,yesterday,companyProfile)){
    const row=byId.get(item.id);
    if(!row||row.archived||row.state!=='实验中'||item.segment!==runNumber(row)||['已核对','仅留档'].includes(item.state))continue;
    const metric=companyProfile.metricLabel;
    let reason=item.reason;
    if(item.state==='指标异动'){
      reason=metric+' '+groupNumber(item.change,'%',true)+'（'+item.basis+'），达到 '+groupNumber(companyProfile.threshold,'%')+' 的不利变动阈值。';
    }else if(item.state==='零消耗'){
      reason='实验组消耗为 0 元'+(Number.isFinite(item.control)?'，对照组消耗 '+groupNumber(item.control,' 元'):'')+'。';
    }
    const identity=['evidence',item.date,item.segment,item.controlSid||'',item.sid||'',item.placement||'',item.state];
    const rule=assistantRule(row,identity,row.title+' · '+item.state,item.date+' · '+(item.armName||'当前实验')+' · '+reason,
      item.state==='零消耗'?0:item.state==='指标异动'?1:6,item);
    rules.push({...rule,sourceLabel:'实验监控',when:item.date+' 数据',nextStep:assistantEvidenceActions[item.state],statusLabel:'待处理'});
  }
  return rules;
}
function assistantInbox(records,saved,owner,today=reportToday(),now=Date.now()){
  const followed=records.filter(r=>!owner||r.owner===owner);
  const byId=new Map(records.map(r=>[r.id,r]));
  const rules=new Map(assistantRuleItems(followed,today).map(item=>[item.ruleKey,item]));
  const items=new Map([...rules.values()].map(item=>[item.key,item]));
  for(const entry of saved){
    const row=byId.get(entry.demandId);
    const responsible=entry.kind==='rule'&&row?row.owner:entry.owner;
    if(owner&&responsible!==owner)continue;
    const rule=entry.kind==='rule'&&rules.get(entry.ruleKey);
    const item=rule?{...entry,...rule,status:entry.status,snoozeUntil:entry.snoozeUntil}:{...entry,key:entry.kind==='rule'?'rule/'+entry.ruleKey:entry.id,rank:2};
    if(rule)item.id=entry.id;
    item.owner=responsible;
    item.sourceLabel=rule?.sourceLabel||({date:'定时提醒',days:'完整日提醒'}[entry.kind])||(entry.segment?'实验监控':'需求进度');
    if(!item.nextStep&&entry.kind==='rule')item.nextStep=entry.segment?'打开该阶段的实验明细，核对原提醒。':'打开关联需求，核对进展。';
    if(entry.status==='done'||entry.status==='ignored'){
      item.bucket='handled';
      item.statusLabel=entry.status==='done'?'已完成':'已忽略';
      item.when=entry.updatedAt?assistantTime(entry.updatedAt)+' '+item.statusLabel:'';
      item.nextStep='';
    }else if(Date.parse(entry.snoozeUntil)>now){
      item.bucket='waiting';item.statusLabel='已推迟';
      item.when=assistantTime(entry.snoozeUntil)+' 再次提醒';
    }else if(entry.kind==='date'){
      const due=Date.parse(entry.dueAt);
      item.bucket=due<=now?'today':'waiting';
      item.statusLabel=due<=now?'待处理':'待触发';
      item.when=assistantTime(entry.dueAt)+(due<=now?' 已到提醒时间':' 提醒');
    }else if(entry.kind==='days'){
      const progress=assistantDayProgress(entry,row),ready=progress.count>=entry.minDays;
      item.bucket=ready?'today':progress.closed?'handled':'waiting';
      item.statusLabel=ready?'待处理':progress.closed?'条件已结束':'待触发';
      item.when='第 '+entry.segment+' 段 · 已有 '+progress.count+' / '+entry.minDays+' 个完整日';
      if(progress.closed&&!ready)item.when+=row?' · 本段已结束':' · 关联需求已移除';
      if(ready)item.nextStep='打开该阶段的分组明细，复核实验结果。';
      else if(!progress.closed)item.nextStep='再积累 '+(entry.minDays-progress.count)+' 个完整日后提醒。';
    }else if(!rule){
      const deferred=!!entry.snoozeUntil;
      item.bucket=deferred?'today':'handled';
      item.statusLabel=deferred?'待处理':'条件已结束';
      item.when=deferred?assistantTime(entry.snoozeUntil)+' 再次提醒':'当前数据已不再触发此规则';
      if(!deferred)item.nextStep='';
    }
    if(item.bucket==='today'&&entry.snoozeUntil&&Date.parse(entry.snoozeUntil)<=now){
      item.when=assistantTime(entry.snoozeUntil)+' 再次提醒'+(entry.kind==='days'?' · '+item.when:'');
    }
    items.set(item.key,item);
  }
  const bucketOrder={today:0,waiting:1,handled:2};
  return [...items.values()].sort((a,b)=>{
    if(a.bucket!==b.bucket)return bucketOrder[a.bucket]-bucketOrder[b.bucket];
    if(a.bucket==='waiting'&&b.bucket==='waiting'){
      const due=item=>Date.parse(item.snoozeUntil)>now?Date.parse(item.snoozeUntil):Date.parse(item.dueAt)||Infinity;
      const time=due(a)-due(b);
      if(time)return time;
    }
    if(a.bucket==='handled'&&b.bucket==='handled'){
      const time=(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0);
      if(time)return time;
    }
    return a.rank-b.rank||(a.dueAt||'').localeCompare(b.dueAt||'')||a.title.localeCompare(b.title,'zh');
  });
}
function assistantCurrent(now=Date.now()){
  if(!canUseWorkAssistant())return [];
  const saved=databaseRecords('assistantItems'),owner=assistantOwner(),cached=assistantView.cache;
  if(cached&&cached.rows===rows&&cached.saved===saved&&cached.owner===owner&&cached.profile===companyProfile&&
      cached.revision===workspaceState.revision&&now>=cached.from&&now<cached.until)return cached.items;
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const items=assistantInbox(rows,saved,owner,today,now);
  let until=Date.parse(revDay(today,1)+'T00:00:00+08:00');
  for(const item of items){
    if(item.bucket!=='waiting')continue;
    for(const value of [item.snoozeUntil,item.dueAt]){
      const instant=Date.parse(value);
      if(instant>now&&instant<until)until=instant;
    }
  }
  assistantView.cache={rows,saved,owner,profile:companyProfile,revision:workspaceState.revision,from:now,until,items};
  return items;
}
function assistantRow(item){
  const row=rows.find(r=>r.id===item.demandId),handled=item.bucket==='handled',pending=item.bucket==='today';
  const destination=row&&(row.archived?{attrs:'data-id="'+row.id+'"',label:'查看已归档需求'}:homeInboxAction(item,row,reportToday()));
  const meta=[item.demandId?'AD-'+item.demandId:'',item.owner,item.segment?'第 '+item.segment+' 段':'',
    item.sid?'对照 '+item.controlSid+' / 实验 '+item.sid:'',item.placement].filter(Boolean);
  const action=(key,text)=>'<button type="button" data-as-action="'+key+'" data-as-key="'+esc(item.key)+'">'+text+'</button>';
  const link=destination?'<button type="button" class="as-link" '+destination.attrs+'>'+esc(destination.label)+'</button>':'';
  const actions=[];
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
    '<div class="as-origin"><b>'+esc(item.sourceLabel||'提醒')+'</b>'+status+(item.when?'<span>'+esc(item.when)+'</span>':'')+'</div>'+
    '<h3>'+esc(item.title)+'</h3>'+context+
    (explanation?'<p class="as-reason"><strong>'+(item.kind==='rule'?'触发原因':'备注')+'</strong>'+esc(explanation)+'</p>':'')+
    (!handled&&item.nextStep?'<p class="as-next"><strong>下一步</strong>'+esc(item.nextStep)+'</p>':'')+
    '</div><div class="as-item-actions">'+link+actions.join('')+'</div></li>';
}
function assistantList(items){
  return '<ul class="as-items">'+items.map(assistantRow).join('')+'</ul>';
}
function aiBriefItems(items){
  const shareable=new Set(rows.filter(r=>r.visibility!=='private').map(r=>r.id));
  return items.filter(i=>!i.demandId||shareable.has(i.demandId)).slice(0,3);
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
  const owner=assistantOwner(),items=assistantCurrent(),tab=assistantView.tab;
  const owners=[...new Set([...rows.map(r=>r.owner),...databaseRecords('assistantItems').map(i=>i.owner),owner].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
  const tabs=[['today','待处理'],['waiting','等待提醒'],['handled','处理记录']];
  const counts=Object.fromEntries(tabs.map(([k])=>[k,items.filter(i=>i.bucket===k).length]));
  const tabbar=tabs.map(([k,label])=>'<button type="button" data-as-tab="'+k+'" aria-pressed="'+(tab===k)+'">'+label+' <small>'+counts[k]+'</small></button>').join('');
  const history=tab==='handled',outcome=assistantView.historyFilter||'all';
  const visible=items.filter(i=>i.bucket===tab&&(!history||outcome==='all'||i.status===outcome));
  const outcomes=[['all','全部结果'],['done','已完成'],['ignored','已忽略'],['open','条件已结束']];
  const filter=history&&counts.handled?'<label>处理结果 <select id="as-outcome">'+outcomes.map(([k,v])=>'<option value="'+k+'" '+(k===outcome?'selected':'')+'>'+v+'</option>').join('')+'</select></label>':'';
  const hint={today:'已触发的事项，可直接进入对应需求或实验分组核对。',waiting:'达到指定时间或完整日数后，提醒会移入「待处理」。',handled:'在这里查看已完成、已忽略或因条件结束而关闭的提醒。'};
  const empty={today:'当前范围没有待处理的提醒。',waiting:'当前范围没有等待时间或实验数据的提醒。',handled:outcome==='all'?'还没有处理记录。':'没有符合该结果的记录。'};
  const current=items.filter(i=>i.bucket==='today'),brief=aiBriefItems(current),ai=window.WorkAssistantAI;
  const key=assistantSummaryKey(brief),summary=assistantView.summary,aiText=summary?.key===key?summary.text:'';
  const notice=assistantView.notice;
  root.innerHTML='<div class="as-toolbar"><label>负责人 <select id="as-owner"><option value="">全部负责人</option>'+owners.map(n=>'<option value="'+esc(n)+'" '+(owner===n?'selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label><small class="as-onsite">站内提醒 · 北京时间</small><button type="button" class="primary" data-as-new>新建提醒</button></div>'+
    '<section class="pool as-inbox"><nav class="as-tabs" aria-label="提醒状态">'+tabbar+'</nav>'+
    '<div class="as-list-head"><p>'+hint[tab]+'</p>'+filter+'</div>'+
    (notice?'<div class="as-notice" role="status">'+esc(notice.text)+' <button type="button" data-as-destination>查看'+tabs.find(([k])=>k===notice.tab)[1]+'</button></div>':'')+
    (visible.length?assistantList(visible):'<p class="as-empty">'+empty[tab]+'</p>')+'</section>'+
    (tab==='today'?'<section class="pool as-brief"><button type="button" class="as-brief-toggle" data-as-ai-panel aria-expanded="'+assistantView.aiOpen+'">公司 AI 简报 '+(assistantView.aiOpen?'▴':'▾')+'</button>'+
    (assistantView.aiOpen?'<div class="as-brief-content"><p>'+ (brief.length?'可用公司模型整理前 '+brief.length+' 项可共享提醒。':'有可共享的待办时，可生成行动摘要。')+'</p><div class="as-brief-controls">'+(ai?.controls?.()||'')+
    (brief.length&&ai?'<button type="button" class="outline" data-as-brief data-assistant-ai-run '+(ai.ready?.()&&!summary?.pending?'':'disabled')+'>生成摘要</button>':'')+'</div>'+
    '<p class="as-summary" role="status" '+(aiText?'':'hidden')+'>'+esc(aiText)+'</p></div>':'')+'</section>':'');
  assistantSchedule(assistantView.cache.until);
}

function assistantPendingCount(now=Date.now()){
  if(!canUseWorkAssistant())return 0;
  if(!workspaceState||!companyProfile)return 0;
  const items=assistantCurrent(Number(now));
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
function openAssistantReminder(row=null,groupOrSid=null){
  if(!canUseWorkAssistant())return;
  if(typeof row!=='object')row=rows.find(r=>String(r.id)===String(row));
  const choices=rows.filter(r=>!r.archived||r.id===row?.id);
  const option=r=>'<option value="'+esc(r.id)+'" '+(r.id===row?.id?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>';
  const owners=[...new Set(choices.map(r=>r.owner).filter(Boolean))].sort();
  const days=groupOrSid&&assistantPairs(row).length;
  openDialog(dhead('新建站内提醒')+'<form id="as-reminder-form"><div class="dbody"><label class="field">要做的事<input name="title" required maxlength="200" placeholder="例如：核对推荐卡实验的消耗和 CPA"></label>'+
    '<fieldset class="as-trigger"><legend>什么时候提醒</legend><label><input type="radio" name="trigger" value="date" '+(!days?'checked':'')+'>指定时间</label><label><input type="radio" name="trigger" value="days" '+(days?'checked':'')+'>实验数据满完整日</label></fieldset>'+
    '<div class="formgrid"><label class="field">关联需求<select name="demandId"><option value="">不关联需求</option>'+choices.map(option).join('')+'</select></label>'+
    '<label class="field">负责人<input name="owner" list="as-owners" maxlength="120" placeholder="选填，可按此人筛选" value="'+esc(row?.owner||assistantOwner())+'"><datalist id="as-owners">'+owners.map(n=>'<option value="'+esc(n)+'"></option>').join('')+'</datalist></label></div>'+
    '<div data-as-date-fields><label class="field">提醒时间（北京时间）<input type="datetime-local" name="due" value="'+revDay(reportToday(),1)+'T09:00"></label></div>'+
    '<div data-as-days-fields><div class="formgrid"><label class="field">实验分组与版位<select name="pair"></select></label><label class="field">目标完整日数<input type="number" name="minDays" min="1" max="365" step="1" value="3"></label></div></div>'+
    '<label class="field">备注<textarea name="reason" rows="2" maxlength="2000" placeholder="选填，例如这次需要比较哪些指标"></textarea></label>'+
    '<div class="as-preview" data-as-preview role="status" aria-live="polite" aria-atomic="true"><strong></strong><span></span></div><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">创建提醒</button></div></form>');
  const form=document.getElementById('as-reminder-form');
  form.dataset.suggestedOwner=form.elements.owner.value;
  assistantUpdateForm(form,groupOrSid);
  form.elements.title.focus();
}
function assistantStoredItem(item){
  const now=new Date().toISOString();
  const id=item.id||(crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''));
  return {id,kind:item.kind,status:item.status||'open',title:item.title,owner:item.owner||'',
    demandId:item.demandId??null,segment:item.segment||0,sid:item.sid||'',controlSid:item.controlSid||'',placement:item.placement||'',
    dueAt:item.dueAt||'',minDays:item.minDays||0,snoozeUntil:item.snoozeUntil||'',ruleKey:item.ruleKey||'',reason:item.reason||'',
    createdAt:item.createdAt||now,updatedAt:now};
}
async function assistantSave(item){
  if(!canUseWorkAssistant())throw Error('仅超级管理员可操作工作助理');
  const records=databaseRecords('assistantItems');
  const existing=records.find(r=>r.id===item.id||item.ruleKey&&r.ruleKey===item.ruleKey);
  const next=assistantStoredItem({...existing,...item,id:existing?.id||item.id});
  await writeCollections({assistantItems:existing?records.map(r=>r.id===existing.id?next:r):[...records,next]});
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
      await assistantSave({...item,status:action,snoozeUntil:''});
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
  const items=aiBriefItems(assistantCurrent().filter(i=>i.bucket==='today'));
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
      if(!owner.value||owner.value===el.form.dataset.suggestedOwner)owner.value=row?.owner||assistantOwner();
      el.form.dataset.suggestedOwner=row?.owner||assistantOwner();
    }
    assistantUpdateForm(el.form);
  }else if(el.form?.id==='as-reminder-form'&&el.name==='pair')assistantFormPreview(el.form);
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.form?.id==='as-reminder-form'&&['due','minDays'].includes(el.name))assistantFormPreview(el.form);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-as-new],[data-as-tab],[data-as-action],[data-as-brief],[data-as-destination],[data-as-ai-panel]');
  if(!button)return;
  if(button.hasAttribute('data-as-new'))openAssistantReminder();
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
  if(event.target.id==='as-reminder-form'){event.preventDefault();assistantSubmit(event.target);}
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
