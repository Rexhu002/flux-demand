'use strict';

const assistantView={owner:'',tab:'today',ownerKey:'',timer:null,timerAt:0,summary:null,request:0,cache:null};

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
  assistantView.tab='today';assistantView.summary=null;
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
function assistantRuleItems(records,today){
  const rules=[];
  for(const {row,notes,priority} of homeAgenda(records,today)){
    const identity=['agenda',row.state,runNumber(row),row.expEnd||'',row.planStart||'',row.planEnd||'',notes];
    rules.push(assistantRule(row,identity,row.title,notes.join('；'),priority+1));
  }
  const yesterday=revDay(today,-1),byId=new Map(records.map(r=>[r.id,r]));
  for(const item of yesterdayEvidence(records,yesterday,companyProfile)){
    const row=byId.get(item.id);
    if(!row||row.archived||row.state!=='实验中'||item.segment!==runNumber(row)||['已核对','仅留档'].includes(item.state))continue;
    const change=Number.isFinite(item.change)?' · '+companyProfile.metricLabel+' '+groupNumber(item.change,'%',true):'';
    const identity=['evidence',item.date,item.segment,item.controlSid||'',item.sid||'',item.placement||'',item.state];
    rules.push(assistantRule(row,identity,row.title+' · '+item.state,item.date+' · '+(item.armName||'当前实验')+change+'。'+item.reason,
      item.state==='零消耗'?0:item.state==='指标异动'?1:6,item));
  }
  return rules;
}
function assistantInbox(records,saved,owner,today=reportToday(),now=Date.now()){
  const followed=records.filter(r=>!owner||r.owner===owner);
  const byId=new Map(records.map(r=>[r.id,r]));
  const rules=new Map(assistantRuleItems(followed,today).map(item=>[item.ruleKey,item]));
  const items=new Map([...rules.values()].map(item=>[item.key,item]));
  for(const entry of saved){
    if(entry.kind!=='rule'&&owner&&entry.owner!==owner)continue;
    const rule=entry.kind==='rule'&&rules.get(entry.ruleKey);
    if(entry.kind==='rule'&&!rule&&owner&&entry.owner!==owner)continue;
    const item=rule?{...entry,...rule,status:entry.status,snoozeUntil:entry.snoozeUntil}:{...entry,key:entry.kind==='rule'?'rule/'+entry.ruleKey:entry.id,rank:2};
    if(rule)item.id=entry.id;
    const row=byId.get(item.demandId);
    if(entry.status!=='open')item.bucket='handled';
    else if(Date.parse(entry.snoozeUntil)>now){item.bucket='waiting';item.when='稍后提醒 · '+assistantTime(entry.snoozeUntil);}
    else if(entry.kind==='date'){
      item.bucket=Date.parse(entry.dueAt)<=now?'today':'waiting';
      item.when=assistantTime(entry.dueAt);
    }else if(entry.kind==='days'){
      const progress=assistantDayProgress(entry,row),ready=progress.count>=entry.minDays;
      item.bucket=ready?'today':progress.closed?'handled':'waiting';
      item.when='第 '+entry.segment+' 段 · 已有 '+progress.count+' / '+entry.minDays+' 个完整日';
      if(progress.closed&&!ready)item.when+=' · 本段已结束';
    }else if(!rule){
      // A deferred observation remains actionable at its requested time even after the source day rolls over.
      item.bucket=entry.snoozeUntil?'today':'handled';
    }
    items.set(item.key,item);
  }
  return [...items.values()].sort((a,b)=>a.rank-b.rank||(a.dueAt||'').localeCompare(b.dueAt||'')||a.title.localeCompare(b.title,'zh'));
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
  const row=rows.find(r=>r.id===item.demandId);
  const state=item.status==='done'?'已完成':item.status==='ignored'?'已忽略':'';
  const meta=[item.owner||'未指定负责人',item.demandId?'AD-'+item.demandId:'',item.segment?'第 '+item.segment+' 段':'',
    item.sid?'SID '+[item.controlSid,item.sid].filter(Boolean).join(' / '):'',item.placement,item.when&&!item.when.startsWith('第 ')?item.when:'',state].filter(Boolean).join(' · ');
  const reason=[item.reason,item.when?.startsWith('第 ')?item.when:''].filter(Boolean).join(' · ');
  const link=row?item.segment&&!row.archived?'<button class="as-link" data-experiment-link="'+row.id+'" data-run="'+item.segment+'">查看实验</button>':'<button class="as-link" data-id="'+row.id+'">查看需求</button>':'';
  const action=(key,text)=>'<button type="button" data-as-action="'+key+'" data-as-key="'+esc(item.key)+'">'+text+'</button>';
  const actions=item.bucket==='handled'?(item.status==='ignored'?action('restore','恢复提醒'):''):(item.bucket==='today'?action('done','完成')+action('snooze','明天提醒'):'')+action('ignored','忽略');
  return '<li class="as-item"><div class="as-item-body"><small>'+esc(meta)+'</small><h3>'+esc(item.title)+'</h3><p>'+esc(reason)+'</p></div><div class="as-item-actions">'+link+actions+'</div></li>';
}
function assistantList(items){
  return '<ul class="as-items">'+items.map(assistantRow).join('')+'</ul>';
}
function aiBriefItems(items){
  const privateIds=new Set(rows.filter(r=>r.visibility==='private').map(r=>r.id));
  return items.filter(i=>!privateIds.has(i.demandId)).slice(0,3);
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
  const saved=databaseRecords('assistantItems'),owner=assistantOwner(),items=assistantCurrent(),visible=items.filter(i=>i.bucket===assistantView.tab);
  const current=items.filter(i=>i.bucket==='today'),owners=[...new Set([...rows.map(r=>r.owner),...saved.map(r=>r.owner),owner].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
  const tabs=[['today','今日待办'],['waiting','待触发'],['handled','已处理']];
  const tabbar=tabs.map(([k,label])=>'<button type="button" data-as-tab="'+k+'" aria-pressed="'+(assistantView.tab===k)+'">'+label+' <small>'+items.filter(i=>i.bucket===k).length+'</small></button>').join('');
  const empty={today:'今天没有需要处理的事项。',waiting:'暂无等待时间或数据到齐的提醒。',handled:'还没有已处理的事项。'};
  let body=visible.length?assistantList(visible):'<p class="as-empty">'+empty[assistantView.tab]+'</p>';
  if(assistantView.tab==='today'&&current.length>3)body=assistantList(current.slice(0,3))+'<details class="as-more"><summary>其余 '+(current.length-3)+' 项</summary>'+assistantList(current.slice(3))+'</details>';
  const brief=aiBriefItems(current),ai=window.WorkAssistantAI,key=assistantSummaryKey(brief),summary=assistantView.summary;
  const aiText=summary&&summary.key===key?summary.text:'';
  root.innerHTML='<div class="as-toolbar"><label>关注范围 <select id="as-owner"><option value="">全部负责人</option>'+owners.map(n=>'<option value="'+esc(n)+'" '+(owner===n?'selected':'')+'>'+esc(n)+'</option>').join('')+'</select></label>'+
    '<span class="as-onsite">站内提醒 · 北京时间</span><button type="button" class="primary" data-as-new>新建提醒</button></div><section class="pool as-inbox"><header class="as-tabs" aria-label="提醒状态">'+tabbar+'</header>'+
    body+'</section><section class="pool as-brief"><div><h2>AI 简报</h2><p>'+(brief.length?'按优先级整理今日前 '+brief.length+' 项。':'有今日待办时可生成行动摘要。')+'</p></div><div class="as-brief-controls">'+(ai?.controls?.()||'')+
    (brief.length&&ai?'<button type="button" class="outline" data-as-brief data-assistant-ai-run '+(ai.ready?.()&&!summary?.pending?'':'disabled')+'>AI 整理</button>':'')+'</div>'+
    '<p class="as-summary" role="status" '+(aiText?'':'hidden')+'>'+esc(aiText)+'</p></section>';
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
function assistantUpdateForm(form,selectedPair){
  const f=form.elements,row=rows.find(r=>r.id===Number(f.demandId.value)),pairs=assistantPairs(row);
  const isDays=f.trigger.value==='days';
  const existing=f.pair.value;
  f.pair.innerHTML=pairs.map(p=>'<option value="'+esc(p.key)+'">'+esc(p.label)+'</option>').join('')||'<option value="">当前需求尚未配置实验组和对照组</option>';
  const match=selectedPair&&pairs.find(p=>typeof selectedPair==='string'?p.sid===selectedPair:p.sid===selectedPair.sid&&(!selectedPair.controlSid||p.controlSid===selectedPair.controlSid)&&(!selectedPair.placement||p.placement===selectedPair.placement));
  if(match)f.pair.value=match.key;
  else if(pairs.some(p=>p.key===existing))f.pair.value=existing;
  f.demandId.required=isDays;
  f.pair.required=isDays;f.pair.disabled=!isDays;
  f.minDays.required=isDays;f.minDays.disabled=!isDays;
  f.due.required=!isDays;f.due.disabled=isDays;
  form.querySelector('[data-as-date-fields]').hidden=isDays;
  form.querySelector('[data-as-days-fields]').hidden=!isDays;
  const text=row?'第 '+runNumber(row)+' 段 · '+(pairs.length?'按对照 / 实验 SID 统计':'请先在需求中维护实验分组'):'先选择关联需求';
  form.querySelector('[data-as-stage]').textContent=text;
  form.dataset.segment=row?String(runNumber(row)):'';
}
function openAssistantReminder(row=null,groupOrSid=null){
  if(!canUseWorkAssistant())return;
  if(typeof row!=='object')row=rows.find(r=>String(r.id)===String(row));
  const choices=rows.filter(r=>!r.archived||r.id===row?.id);
  const option=(r)=>'<option value="'+esc(r.id)+'" '+(r.id===row?.id?'selected':'')+'>AD-'+esc(r.id)+' · '+esc(r.title)+'</option>';
  const owners=[...new Set(choices.map(r=>r.owner).filter(Boolean))].sort();
  const kind=groupOrSid&&assistantPairs(row).length?'days':'date';
  openDialog(dhead('新建站内提醒')+'<form id="as-reminder-form"><div class="dbody"><label class="field">提醒事项<input name="title" required maxlength="200" placeholder="例如：复核实验消耗变化"></label>'+
    '<div class="formgrid"><label class="field">关联需求<select name="demandId"><option value="">独立事项</option>'+choices.map(option).join('')+'</select></label>'+
    '<label class="field">负责人<input name="owner" list="as-owners" maxlength="120" placeholder="选填" value="'+esc(row?.owner||assistantOwner())+'"><datalist id="as-owners">'+owners.map(n=>'<option value="'+esc(n)+'"></option>').join('')+'</datalist></label></div>'+
    '<label class="field">提醒条件<select name="trigger"><option value="date">到指定时间</option><option value="days" '+(kind==='days'?'selected':'')+'>实验数据满指定完整日</option></select></label>'+
    '<div data-as-date-fields><label class="field">提醒时间（北京时间）<input type="datetime-local" name="due" value="'+revDay(reportToday(),1)+'T09:00"></label></div>'+
    '<div data-as-days-fields><div class="formgrid"><label class="field">实验分组<select name="pair"></select></label><label class="field">完整日数<input type="number" name="minDays" min="1" max="365" step="1" value="3"></label></div>'+
    '<p class="as-hint" data-as-stage></p><p class="as-hint">仅统计本实验段中已出数的完整自然日，上线和切组当天不计入。</p></div>'+
    '<label class="field">备注<textarea name="reason" rows="2" maxlength="2000" placeholder="选填，例如复核哪个指标"></textarea></label><p class="as-hint">条件满足后会显示在工作助理的「今日待办」。</p><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary">保存提醒</button></div></form>');
  const form=document.getElementById('as-reminder-form');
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
    }else{
      const due=Date.parse(f.due.value+'+08:00');
      if(!Number.isFinite(due))throw Error('选择有效的北京时间。');
      extra={dueAt:new Date(due).toISOString()};
    }
    submit.disabled=true;
    const stored=await assistantSave({title,owner,reason,kind,demandId:row?.id??null,...extra});
    if(view.nav==='工作助理'){
      if(assistantOwner()&&assistantOwner()!==owner)assistantSetOwner(owner);
      assistantView.tab=assistantCurrent().find(item=>item.id===stored.id)?.bucket||'today';
      renderAssistant();
    }
    assistantUpdateCount();
    if(form.isConnected)dialog.close();
    toast('已保存站内提醒');
  }catch(err){error.textContent=err.message;submit.disabled=false;}
}
async function assistantAct(button){
  const action=button.dataset.asAction;
  const item=assistantCurrent().find(i=>i.key===button.dataset.asKey);
  if(!item||button.disabled||(action==='restore'?item.status!=='ignored':item.bucket==='handled'))return;
  button.disabled=true;
  try{
    if(action==='restore'){
      await assistantSave({...item,status:'open',snoozeUntil:item.kind==='rule'?new Date().toISOString():''});
      const restored=assistantCurrent().find(i=>i.key===item.key);
      if(restored)assistantView.tab=restored.bucket;
    }else if(action==='snooze'){
      await assistantSave({...item,snoozeUntil:new Date(revDay(reportToday(),1)+'T09:00:00+08:00').toISOString()});
    }else if(action==='done'||action==='ignored'){
      await assistantSave({...item,status:action,snoozeUntil:''});
    }else return;
    renderAssistant();assistantUpdateCount();
    toast(action==='restore'?'已恢复提醒':action==='snooze'?'已推迟至明天 09:00（北京时间）':action==='done'?'已标记完成':'已忽略此项');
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
  if(el.id==='as-owner'){
    assistantSetOwner(el.value);renderAssistant();assistantUpdateCount();
    document.getElementById('as-owner')?.focus({preventScroll:true});
  }
  if(el.form?.id==='as-reminder-form'&&['demandId','trigger'].includes(el.name)){
    if(el.name==='demandId'){
      const row=rows.find(r=>r.id===Number(el.value));
      if(row?.owner)el.form.elements.owner.value=row.owner;
    }
    assistantUpdateForm(el.form);
  }
});
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-as-new],[data-as-tab],[data-as-action],[data-as-brief]');
  if(!button)return;
  if(button.hasAttribute('data-as-new'))openAssistantReminder();
  else if(button.dataset.asTab){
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
  if(view.nav==='工作助理')renderAssistant();
  assistantUpdateCount();
}
window.addEventListener('focus',assistantRefresh);
document.addEventListener('visibilitychange',assistantRefresh);
