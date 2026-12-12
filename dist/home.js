'use strict';

function homeAgenda(records,today,include=()=>true){
  const entries=[];
  for(const row of records){
    if(row.archived)continue;
    const notes=[],allNotes=[],triggers=[];
    let priority=3;
    function add(key,note,rank=3){
      allNotes.push(note);
      if(include(key,row)){triggers.push(key);notes.push(note);priority=Math.min(priority,rank);}
    }
    const decision=row.experimentDecisions?.at(-1);
    const followup=decision?'已记录'+decision.outcome+' · 待填实际回收日期':'待回收';
    if(row.state==='实验中'&&row.expEnd&&row.expEnd<today&&!row.collected){
      add('collect',row.expEnd.slice(5)+' 观察结束，'+followup,0);
    }else if(row.state==='开发中'&&row.planEnd&&row.planEnd<today){
      add('late',row.planEnd.slice(5)+' 研发排期已到，待确认进度',0);
    }else if(row.state==='待排期'&&!row.planStart){
      add('queue','待确认研发排期',1);
    }else if(row.state==='暂停'){
      add('paused','待确认恢复计划',2);
    }
    if(!['已结束','暂停'].includes(row.state)){
      if(row.planStart===today)add('devStart','今日研发开始',3);
      if(row.planEnd===today)add('devEnd','今日研发排期结束',3);
      if(row.sidStart===today)add('sid','今日实验分组生效',3);
      else if(row.launchDate===today)add('launch','今日实验上线',3);
      if(row.expStart===today&&![row.sidStart,row.launchDate].includes(today))add('observe','今日开始实验观察',3);
      if(row.expEnd===today&&!row.collected){add('observeEnd','今日观察结束，'+followup,1);}
    }
    if(row.collected===today&&!notes.length)continue;
    if(notes.length)entries.push({row,notes,allNotes,triggers,priority});
  }
  return entries.sort((a,b)=>a.priority-b.priority||byPoolRank(a.row,b.row));
}
function homeRevenue(records,date){
  const current=businessRange(records,date,1);
  if(!current.days)return '<p class="home-quiet">'+(records.length||demoMode?'暂无当日经营数据。':'尚未接入经营数据')+'</p>';
  const prior=businessRange(records,revDay(date,-7),1);
  const {revenue}=current.total;
  const label='周同比 · '+prior.end.slice(5);
  let change='<span class="home-muted">'+label+' 上周同日暂无数据</span>';
  const coverage=assessRevenueCoverage(current,prior,'');
  if(prior.days){
    if(coverage.complete){
      const base=prior.total.revenue,delta=revenue-base;
      const ratio=base?groupNumber(delta/base*100,'%',true):'上周同日收入为 0，无法计算变化率';
      change='<span class="home-muted">'+label+'</span><b class="home-delta '+(delta<0?'fall':delta>0?'rise':'')+'">'+groupNumber(delta,' 元',true)+'</b><span>'+ratio+'</span>';
    }else change='<span class="home-muted">'+label+' 两日场景覆盖不一致，请核对广告类型和业务线明细</span>';
  }
  return '<div class="desk-rev-cell"><small>'+date.slice(5)+' · 昨日'+(coverage.current.full?'':' · 已到明细')+'</small><strong class="home-amount">¥'+groupNumber(revenue)+'</strong></div>'+
    '<div class="desk-rev-cell"><small>'+prior.end.slice(5)+' · 上周同日'+(prior.days&&!coverage.prior.full?' · 已到明细':'')+'</small><strong>'+(prior.days?'¥'+groupNumber(prior.total.revenue):'—')+'</strong></div><div class="home-change-line">'+change+'</div>';
}
function demoCalendarEvents(today,now=Date.now()){
  const events=[];
  for(let offset=0;offset<7;offset++){
    const date=revDay(today,offset),day=chinaCalendarDay(date);
    if(day.kind==='weekend'||day.kind==='holiday')continue;
    const afternoon=day.weekday==='五'?'本周策略复盘':day.weekday==='一'?'本周需求排期':'策略方案评审';
    for(const [start,end,title] of [['10:00','10:15','策略产品站会'],['15:00','15:45',afternoon]]){
      if(Date.parse(date+'T'+start+':00+08:00')>=now)events.push({date,start,end,title});
    }
  }
  return events;
}
function homeInboxEntries(items=typeof workInboxItems==='function'?workInboxItems():assistantCurrent(),records=rows,date=reportToday()){
  const byId=new Map(records.map(row=>[row.id,row]));
  const entries=[];
  for(const item of items){
    const row=byId.get(item.demandId);
    if(item.demandId&&(!row||row.archived))continue;
    const focused=item.focusDate===date&&item.status==='open'&&item.bucket!=='handled';
    if(focused||item.bucket==='today')entries.push({item,row,focused});
  }
  return entries;
}
function homeStandupDemandIds(entries=homeInboxEntries()){
  const focused=entries.filter(e=>e.focused);
  const meeting=focused.length?focused:entries.slice(0,3);
  return [...new Set(meeting.filter(e=>e.row&&e.row.visibility!=='private').map(e=>e.row.id))];
}
function homeInboxAction(item,row,today){
  const assistantAction={label:'查看提醒',attrs:homeReminderLink(item)};
  if(!row)return assistantAction;
  if(item.kind==='reference')return {label:'查看复查',attrs:'data-edit-reference="'+esc(item.refId)+'" data-row="'+esc(row.id)+'"'};
  const id=esc(row.id);
  if(item.rollout)return {label:'查看放量依据',attrs:'data-rollout="'+id+'"'};
  if(row.archived)return {label:'查看需求',attrs:'data-id="'+id+'"'};
  if(item.segment){
    const stage=allSegments(row).find(s=>s.number===item.segment);
    if(stage){
      if(item.kind==='rule'&&!item.sid&&!stage.closed&&item.segment===runNumber(row)){
        return {label:'配置分组',attrs:'data-switch-sid="'+id+'"'};
      }
      const pair=item.sid?' data-control-sid="'+esc(item.controlSid)+'" data-sid="'+esc(item.sid)+'" data-placement="'+esc(item.placement)+'"'+(item.reason?' data-alert-reason="'+esc(item.reason)+'"':''):'';
      return {label:'核对数据',attrs:'data-experiment-link="'+id+'" data-run="'+esc(stage.number)+'"'+pair};
    }
  }
  if(item.kind==='rule'){
    if(row.state==='实验中'&&row.expEnd&&row.expEnd<=today&&!row.collected){
      return {label:row.experimentDecisions?.length?'更新回收':'回收决策',attrs:'data-recovery-action data-experiment-settings="'+id+'"'};
    }
    if(row.state==='待排期'&&!row.planStart){
      return {label:'安排排期',attrs:'data-home-schedule="'+id+'"'};
    }
    if(row.state==='开发中'&&row.planEnd&&row.planEnd<=today){
      return {label:'更新进度',attrs:'data-edit-demand="'+id+'"'};
    }
  }
  return {label:'查看需求',attrs:'data-id="'+id+'"'};
}
function homeReminderLink(item){
  return 'data-home-assistant data-nav="工作助理"'+(item.key?' data-home-as-key="'+esc(item.key)+'"':'');
}
function homeInboxList(entries,today){
  return '<ol class="home-inbox-list">'+entries.map(({item,row,focused})=>{
    const action=homeInboxAction(item,row,today);
    const subject=row&&item.key&&item.kind!=='reference'?'<button type="button" class="home-reminder-subject" '+homeReminderLink(item)+' aria-label="'+esc('查看提醒 · '+item.title)+'">'+esc(item.title)+'</button>':'<strong>'+esc(item.title)+'</strong>';
    const latest=focused&&item.followups?.at(-1);
    const timing=focused&&item.reviewAt?'复查 '+assistantTime(item.reviewAt):item.when;
    const reason=[...new Set([timing,latest?.note||item.reason].filter(Boolean))].join(' · ');
    const context=[item.sourceLabel||(item.kind==='rule'?'自动提醒':'手动提醒'),row&&item.title!==row.title&&!item.title.startsWith(row.title+' · ')?row.title:'',
      item.owner,item.segment?'第 '+item.segment+' 段':'',item.sid?'SID '+[item.controlSid,item.sid].filter(Boolean).join(' / '):'',item.placement].filter(Boolean).join(' · ');
    return '<li><div>'+subject+(reason?'<small class="home-reminder-trigger" title="'+esc(reason)+'">'+esc(reason)+'</small>':'')+
      '<small class="home-reminder-context" title="'+esc(context)+'">'+esc(context)+'</small></div>'+
      '<button type="button" '+action.attrs+' aria-label="'+esc(action.label+' · '+item.title)+'">'+action.label+'</button></li>';
  }).join('')+'</ol>';
}
function homeInboxCard(entries,today,owner){
  const focused=entries.filter(e=>e.focused),others=entries.filter(e=>!e.focused);
  const visible=focused.length?focused:others,more=visible.length-2;
  const overflow=(list,label)=>'<details class="home-inbox-more"><summary>'+label+' '+list.length+' 项</summary>'+homeInboxList(list,today)+'</details>';
  const body=visible.length?homeInboxList(visible.slice(0,2),today):'<p class="home-inbox-empty">当前暂无待处理事项。可在工作助理查看之后到期的提醒。</p>';
  return '<section class="desk-note home-inbox"><header><h2>'+(focused.length?'今天跟进':'今日待处理')+' <small>'+visible.length+' 项</small></h2>'+
    '<div class="home-follow-actions"><button type="button" data-home-assistant data-nav="工作助理">打开工作助理</button>'+
    '<button type="button" class="home-standup" data-standup-open>日会草稿</button></div></header>'+
    '<p class="home-inbox-owner">'+(owner?'关注 '+esc(owner):'全部负责人')+'</p>'+body+(more>0?overflow(visible.slice(2),'其余'):'')+
    (focused.length&&others.length?overflow(others,'其他待处理'):'')+'</section>';
}
function homeOpenReminder(key){
  const item=key&&assistantCurrent().find(entry=>entry.key===key);
  assistantView.tab=item?.bucket||'today';
  if(assistantView.tab==='handled')assistantView.historyFilter='all';
  if(!key)return;
  requestAnimationFrame(()=>{
    if(view.nav!=='工作助理')return;
    const target=Array.from(document.querySelectorAll('[data-assistant-item-key]')).find(node=>node.dataset.assistantItemKey===key);
    if(!target){toast('这条提醒的状态已变化，请查看最新提醒。');return;}
    for(let parent=target.parentElement;parent;parent=parent.parentElement){
      if(parent.tagName==='DETAILS')parent.open=true;
    }
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'});
  });
}
function calendarList(events,today,showEnd=false){
  if(showEnd){
    const dates=[...new Set(events.map(e=>e.date))];
    return dates.map(date=>'<section><h3>'+esc(date===today?'今天 · '+date:date)+'</h3><ol class="home-calendar-list">'+
      events.filter(e=>e.date===date).map(e=>'<li><time datetime="'+date+'T'+e.start+':00+08:00">'+e.start+'–'+e.end+'</time><span>'+esc(e.title)+'</span></li>').join('')+'</ol></section>').join('');
  }
  return '<ol class="home-calendar-list">'+events.map(e=>{
    const label=e.date===today?'今天':e.date===revDay(today,1)?'明天':e.date.slice(5);
    return '<li><time datetime="'+e.date+'T'+e.start+':00+08:00">'+label+' '+e.start+'</time><span>'+esc(e.title)+'</span></li>';
  }).join('')+'</ol>';
}
function homeRevenueHistory(records,end){
  const range=businessRange(records,end,14),days=range.daily;
  const missing=new Set(checkRevenueDays(range,observedRevenueSlices(range.selected)).missing.map(day=>day.date));
  const max=Math.max(1,...days.map(d=>d.total?.revenue||0));
  return '<figure class="desk-spark"><figcaption>近 14 天广告收入趋势<button type="button" data-home-trend data-home-revenue data-nav="经营监控">查看趋势</button></figcaption><div class="desk-bars" role="group" aria-label="每日广告收入，使用左右方向键选择日期">'+days.map(({date,total},index)=>{
    const label=date+' · '+(total?groupNumber(total.revenue,' 元')+(missing.has(date)?' · 仅含已到明细':''):'暂无数据');
    return '<button type="button" tabindex="'+(index===days.length-1?'0':'-1')+'" data-history-day="'+date+'" data-inspect="'+esc(label)+'" aria-label="'+esc(label)+'" class="'+(total?'':'missing')+'"><i style="height:'+Math.max(2,(total?.revenue||0)/max*100)+'%"></i></button>';
  }).join('')+'</div><small>'+days[0].date.slice(5)+'<span>'+end.slice(5)+'</span></small></figure>';
}
document.addEventListener('focusin',event=>{
  const bar=event.target.closest('[data-history-day]');
  if(bar)for(const day of bar.parentElement.children)day.tabIndex=day===bar?0:-1;
});
document.addEventListener('keydown',event=>{
  const bar=event.target.closest('[data-history-day]');
  if(!bar||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const bars=[...bar.parentElement.children],last=bars.length-1;
  const step=event.key==='ArrowLeft'?-1:1;
  const next=event.key==='Home'?0:event.key==='End'?last:Math.max(0,Math.min(last,bars.indexOf(bar)+step));
  event.preventDefault();bars[next].focus();
});
function renderHome(){
  const today=reportToday(),date=revDay(today,-1),entries=canUseWorkAssistant()?homeInboxEntries():[],events=demoCalendarEvents(today);
  const records=databaseRecords('revenue');
  $('#pagetitle').textContent='工作概览';
  $('#subtitle').textContent=companyProfile.company+' · '+today+'（北京时间）';
  $('#home-summary').innerHTML='<section class="desk-revenue"><div class="desk-income-label"><h2>广告收入</h2><button type="button" data-home-revenue data-nav="经营监控">经营监控 '+icon('right')+'</button></div>'+homeRevenue(records,date)+(records.length?homeRevenueHistory(records,date):'')+'</section>';
  $('#home-followups').innerHTML=(canUseWorkAssistant()?homeInboxCard(entries,today,assistantOwner()):'<section class="desk-note"><header><h2>日会</h2><button type="button" class="home-standup" data-standup-open>日会草稿</button></header></section>')+
    '<section class="desk-note"><header><h2>个人日历 <small>模拟</small></h2><button type="button" data-home-calendar>未来 7 天</button></header>'+
    (events.length?calendarList(events.slice(0,1),today):'<p>未来七天暂无模拟日程。</p>')+'</section>';
  renderDemandGlance();
}
document.addEventListener('click',event=>{
  const bar=event.target.closest('[data-history-day]');
  if(!bar)return;
  Object.assign(revenueView,{period:1,end:bar.dataset.historyDay,baseline:'',adType:'',scene:'',metric:'revenue',panel:'trend',expanded:false});
  document.querySelector('#mainnav [data-nav="经营监控"]').click();
});
document.addEventListener('click',event=>{
  const schedule=event.target.closest('[data-home-schedule]');
  if(schedule){
    const row=rows.find(r=>r.id===Number(schedule.dataset.homeSchedule)&&!r.archived);
    if(row){form(row);dialog.querySelector('[name="planStart"]')?.focus();}
  }else if(event.target.closest('[data-home-assistant]')){
    homeOpenReminder(event.target.closest('[data-home-assistant]').dataset.homeAsKey);
  }else if(event.target.closest('[data-home-calendar]')){
    const today=reportToday(),events=demoCalendarEvents(today);
    openDialog(dhead('个人日历 · 未来 7 天')+'<div class="dbody"><p class="home-muted">模拟日程 · 北京时间</p>'+
      (events.length?calendarList(events,today,true):'<p>未来七天暂无模拟日程。</p>')+'</div>');
  }
});
