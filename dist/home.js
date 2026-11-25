'use strict';

let homeAttentionOnly=false;
const homeAttentionOrder=['零消耗','指标异动','待核对','待出数','待匹配'];
function homeExperiments(records,date,profile){
  const running=records.filter(r=>!r.archived&&r.state==='实验中');
  const groups=new Map(running.map(r=>[r.id,[]]));
  for(const item of yesterdayEvidence(running,date,profile))groups.get(item.id).push(item);
  const severity=item=>{
    const rank=homeAttentionOrder.indexOf(item.state);
    return rank<0?homeAttentionOrder.length:rank;
  };
  return running.map(row=>{
    const items=groups.get(row.id).sort((a,b)=>severity(a)-severity(b));
    const priority=items.length?severity(items[0]):homeAttentionOrder.length;
    return {row,items,priority,needsAttention:priority<homeAttentionOrder.length};
  }).sort((a,b)=>a.priority-b.priority||byPoolRank(a.row,b.row));
}
function homeAgenda(records,today){
  const entries=[];
  for(const r of [...records].filter(r=>!r.archived).sort(byPoolRank)){
    const notes=[];
    if(r.collected===today)notes.push('已回收实验数据');
    if(!['已结束','暂停'].includes(r.state)){
      if(r.planStart===today)notes.push('研发开始');
      if(r.planEnd===today)notes.push('研发排期结束');
      if(r.sidStart===today)notes.push('实验分组生效');
      else if(r.launchDate===today)notes.push('实验上线');
      if(r.expStart===today && ![r.launchDate,r.sidStart].includes(today))notes.push('开始实验观察');
      if(r.expEnd===today)notes.push('观察期结束');
      if(r.state==='实验中'&&r.expEnd&&r.expEnd<today&&!r.collected)notes.push(r.expEnd.slice(5)+' 观察结束，待回收');
    }
    if(notes.length)entries.push({row:r,notes});
  }
  return entries;
}
function homeGroup(item,profile){
  const label=item.state==='已核对'?'正常观察':item.state;
  const type=homeAttentionOrder.indexOf(item.state);
  const tone=type===0||type===1?'attention':type>=0?'waiting':'neutral';
  const unit={cost:'元',cpa:'元',ctr:'%',cvr:'%',imp:'次',click:'次',deep:'次'}[profile.primary_metric];
  const sid=[item.placement,item.sid&&'实验 '+item.sid,item.controlSid&&'对照 '+item.controlSid].filter(Boolean).join(' · ');
  const values='treatment' in item?'<div class="home-values"><div><small>实验组'+esc(profile.metricLabel)+'</small><b>'+groupNumber(item.treatment,unit)+'</b></div><div><small>对照组</small><b>'+groupNumber(item.control,unit)+'</b></div>'+
    '<div><small>'+esc(item.basis)+'</small><b>'+groupNumber(item.change,'%',true)+'</b></div></div>':'';
  return '<div class="home-group"><div class="home-group-head"><span class="home-status '+tone+'">'+esc(label)+'</span><span>'+esc(sid)+'</span></div>'+values+
    (item.state==='已核对'?'':'<p>'+esc(item.reason)+'</p>')+'</div>';
}
function homeDemand(entry,profile){
  const {row,items}=entry;
  const groupContent=items.length?items.map(item=>homeGroup(item,profile)).join(''):'<p class="home-quiet">暂无昨日完整日观测。</p>';
  return '<article class="home-demand"><div class="home-demand-title"><div><small>AD-'+esc(row.id)+'</small><button data-id="'+row.id+'">'+esc(row.title)+'</button></div><button class="glance-open" data-experiment-link="'+row.id+'" '+(items[0]?'data-run="'+esc(items[0].segment)+'"':'')+'>实验明细</button></div>'+groupContent+'</article>';
}
function homeRevenue(records,date){
  const day=records.filter(r=>r.date===date);
  if(!day.length)return '<p class="home-quiet">暂无当日经营数据。</p>';
  const revenue=day.reduce((s,r)=>s+r.revenue,0),imp=day.reduce((s,r)=>s+r.impressions,0);
  return '<p class="home-income">'+groupNumber(revenue)+' <small>元</small></p><dl class="home-business-lines"><div><dt>广告展示</dt><dd>'+groupNumber(imp,' 次')+'</dd></div><div><dt>展示 eCPM</dt><dd>'+groupNumber(imp?revenue*1000/imp:null,' 元')+'</dd></div></dl>';
}
function renderHome(){
  const today=reportToday(),date=revDay(today,-1),profile=companyProfile;
  const experiments=homeExperiments(rows,date,profile),attention=experiments.filter(e=>e.needsAttention);
  const visible=homeAttentionOnly?attention:experiments,agenda=homeAgenda(rows,today);
  $('#subtitle').textContent=profile.company+' · '+today+'（北京时间）';
  const filter=(value,label,count)=>'<button type="button" data-home-filter="'+value+'" aria-pressed="'+(homeAttentionOnly===value)+'">'+label+' '+count+'</button>';
  const cards=list=>list.map(entry=>homeDemand(entry,profile)).join('');
  const more=visible.length>5?'<details class="home-more"><summary>其余 '+(visible.length-5)+' 项需求</summary>'+cards(visible.slice(5))+'</details>':'';
  const list=cards(visible.slice(0,5))+more || '<p class="home-empty">'+(homeAttentionOnly?'当前没有需要跟进的实验需求。':'当前没有实验中的需求。')+'</p>';
  const tasks=agenda.map(({row,notes})=>'<li><button data-id="'+row.id+'">'+esc(row.title)+'</button><small>'+esc(notes.join(' · '))+'</small></li>').join('');
  $('#home-space').innerHTML='<div class="home-grid"><section class="pool home-experiments"><header class="home-section-head"><div><h2>实验中需求表现</h2><p>'+date+' · 完整自然日 · 主指标 '+esc(profile.metricLabel)+'</p></div><button class="outline" data-followup>昨日实验跟进</button></header>'+
    '<div class="home-filters" role="group" aria-label="按跟进状态筛选">'+filter(false,'全部',experiments.length)+filter(true,'待跟进',attention.length)+'</div><div class="home-list">'+list+'</div></section>'+
    '<div class="home-side"><section class="pool"><header class="home-section-head"><h2>今日排期与回收</h2><span>'+agenda.length+' 项</span></header>'+
    (tasks?'<ul class="home-agenda">'+tasks+'</ul>':'<p class="home-quiet">今天没有排期或待回收事项。</p>')+'</section>'+
    '<section class="pool"><header class="home-section-head"><div><h2>昨日广告收入</h2><p>'+date+' · 已入库场景合计</p></div><button class="glance-open" data-nav="经营监控">经营监控</button></header>'+homeRevenue(databaseRecords('revenue'),date)+'</section></div></div>';
}
document.addEventListener('click',event=>{
  const filter=event.target.closest('[data-home-filter]');
  if(!filter)return;
  homeAttentionOnly=filter.dataset.homeFilter==='true';renderHome();
  document.querySelector('[data-home-filter="'+homeAttentionOnly+'"]').focus({preventScroll:true});
});
