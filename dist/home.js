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
    return {row,items,priority,hasData:items.some(item=>item.metrics),needsAttention:priority<homeAttentionOrder.length};
  }).sort((a,b)=>a.priority-b.priority||Number(b.hasData)-Number(a.hasData)||byPoolRank(a.row,b.row));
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
function homeStatus(item){
  const rank=homeAttentionOrder.indexOf(item.state);
  const tone=rank===0||rank===1?'attention':rank>=0?'waiting':'neutral';
  return '<span class="home-status '+tone+'">'+esc(item.state==='已核对'?'正常观察':item.state)+'</span>';
}
function homeSid(item){
  return esc([item.sid&&'实验 '+item.sid,item.controlSid&&'对照 '+item.controlSid].filter(Boolean).join(' / '));
}
const homeUnits={cost:'元',imp:'次',click:'次',deep:'次',ctr:'%',cvr:'%',cpa:'元'};

function homeGroupPanel(item,profile,multiple=false){
  const sid=multiple?(item.controlSid?'对照 '+esc(item.controlSid):''):homeSid(item);
  const heading='<div class="home-group-meta"><span>'+esc(item.placement||'实验分组')+'</span><span>'+sid+'</span>'+(multiple?'':homeStatus(item))+'</div>';
  if(!item.metrics)return heading+'<p class="home-group-note">'+esc(item.reason)+'</p>';
  const key=profile.primary_metric,unit=homeUnits[key];
  const main='<div class="home-main-reading"><div><small>实验组'+esc(profile.metricLabel)+'</small><strong>'+groupNumber(item.treatment)+'<em>'+esc(unit)+'</em></strong></div>'+
    '<div><small>对照组</small><b>'+groupNumber(item.control,unit)+'</b></div><div><small>'+esc(item.basis)+'</small><b>'+groupNumber(item.change,'%',true)+'</b></div></div>';
  const tiles=groupMetrics.filter(([,k])=>k!==key).map(([label,k])=>{
    const value=item.metrics[k];
    return '<div><dt>'+esc(label)+'</dt><dd>'+groupNumber(value.treatment,homeUnits[k])+'</dd><small>'+groupNumber(value.change,'%',true)+'</small></div>';
  }).join('');
  const lines=groupMetrics.map(([label,k])=>{
    const m=item.metrics[k];
    return '<tr><th scope="row">'+esc(label)+'</th><td>'+groupNumber(m.control,homeUnits[k])+'</td><td>'+groupNumber(m.treatment,homeUnits[k])+'</td><td>'+groupNumber(m.change,'%',true)+'</td></tr>';
  }).join('');
  return heading+main+(item.state==='已核对'?'':'<p class="home-group-note">'+esc(item.reason)+'</p>')+
    '<dl class="home-measures" aria-label="辅助指标实验组数值及相对变化">'+tiles+'</dl>'+
    '<details class="home-pair-detail"><summary>对照组与实验组明细</summary><table aria-label="核心指标明细"><thead><tr><th scope="col">指标</th><th scope="col">对照组</th><th scope="col">实验组</th><th scope="col">相对变化</th></tr></thead><tbody>'+lines+'</tbody></table><p>规模指标'+esc(item.metrics.cost.basis)+'；点击率、CVR 和 CPA 比较组内比率。</p></details>';
}
function homeDemand(entry,profile){
  const {row,items}=entry;
  const multiple=items.length>1;
  const groupButtons=multiple?'<div class="home-arm-choices" role="group" aria-label="切换实验分组">'+items.map((item,i)=>
    '<button type="button" data-home-arm="'+i+'" aria-controls="home-arm-'+row.id+'-'+i+'" aria-pressed="'+(i===0)+'">'+esc(item.sid||'分组 '+(i+1))+' · '+esc(item.state==='已核对'?'正常':item.state)+'</button>').join('')+'</div>':'';
  const content=items.map((item,i)=>'<section id="home-arm-'+row.id+'-'+i+'" class="home-arm-panel" '+(i?'hidden':'')+'>'+homeGroupPanel(item,profile,multiple)+'</section>').join('')||'<p class="home-note">暂无昨日完整日观测。</p>';
  return '<article class="pool home-demand'+(multiple?' has-arms':'')+'"><header class="home-demand-title"><div><small>AD-'+esc(row.id)+'</small><button data-id="'+row.id+'">'+esc(row.title)+'</button></div><button class="glance-open" data-experiment-link="'+row.id+'" '+(items[0]?'data-run="'+esc(items[0].segment)+'"':'')+'>实验明细</button></header>'+groupButtons+content+'</article>';
}
function homeRevenue(records,date){
  const day=records.filter(r=>r.date===date);
  if(!day.length)return '<p class="home-quiet">暂无当日经营数据。</p>';
  const revenue=day.reduce((s,r)=>s+r.revenue,0),imp=day.reduce((s,r)=>s+r.impressions,0);
  return '<dl class="home-business-lines"><div><dt>收入</dt><dd>'+groupNumber(revenue,' 元')+'</dd></div><div><dt>广告展示</dt><dd>'+groupNumber(imp,' 次')+'</dd></div><div><dt>展示 eCPM</dt><dd>'+groupNumber(imp?revenue*1000/imp:null,' 元')+'</dd></div></dl>';
}
function renderHome(){
  const today=reportToday(),date=revDay(today,-1),profile=companyProfile;
  const experiments=homeExperiments(rows,date,profile),attention=experiments.filter(e=>e.needsAttention);
  const visible=homeAttentionOnly?attention:experiments,agenda=homeAgenda(rows,today);
  $('#subtitle').textContent=profile.company+' · '+today+'（北京时间）';
  const filter=(value,label,count)=>'<button type="button" data-home-filter="'+value+'" aria-pressed="'+(homeAttentionOnly===value)+'">'+label+' '+count+'</button>';
  const cards=list=>list.map(entry=>homeDemand(entry,profile)).join('');
  const more=visible.length>6?'<details class="home-more"><summary>其余 '+(visible.length-6)+' 项需求</summary><div class="home-card-grid">'+cards(visible.slice(6))+'</div></details>':'';
  const list=visible.length?'<div class="home-card-grid">'+cards(visible.slice(0,6))+'</div>'+more: '<p class="home-empty">'+(homeAttentionOnly?'当前没有需要跟进的实验需求。':'当前没有实验中的需求。')+'</p>';
  const tasks=agenda.map(({row,notes})=>'<li><button data-id="'+row.id+'">'+esc(row.title)+'</button><small>'+esc(notes.join(' · '))+'</small></li>').join('');
  $('#home-space').innerHTML='<div class="home-grid"><section class="home-experiments"><header class="home-section-head"><div><h2>实验中需求表现</h2><p>'+date+' · 完整自然日 · 主指标 '+esc(profile.metricLabel)+' · 辅助指标展示实验组数值及相对变化</p></div><div class="home-tools"><div class="home-filters" role="group" aria-label="按跟进状态筛选">'+filter(false,'全部',experiments.length)+filter(true,'待跟进',attention.length)+'</div><button class="outline" data-followup>昨日实验跟进</button>'+
    (agenda.length?'<button class="outline home-agenda-shortcut" data-home-agenda>今日事项 '+agenda.length+'</button>':'')+'</div></header><div class="home-list">'+list+'</div></section>'+
    '<div class="home-side"><section class="pool"><header class="home-section-head"><h2 id="home-agenda-title" tabindex="-1">今日排期与回收</h2><span>'+agenda.length+' 项</span></header>'+
    (tasks?'<ul class="home-agenda">'+tasks+'</ul>':'<p class="home-quiet">今天没有排期或待回收事项。</p>')+'</section>'+
    '<section class="pool"><header class="home-section-head"><div><h2>昨日广告收入</h2><p>'+date+' · 已入库场景合计</p></div><button class="glance-open" data-nav="经营监控">经营监控</button></header>'+homeRevenue(databaseRecords('revenue'),date)+'</section></div></div>';
}
document.addEventListener('click',event=>{
  const choice=event.target.closest('[data-home-arm]');
  if(choice){
    const card=choice.closest('.home-demand');
    for(const btn of card.querySelectorAll('[data-home-arm]'))btn.setAttribute('aria-pressed',String(btn===choice));
    for(const panel of card.querySelectorAll('.home-arm-panel'))panel.hidden=panel.id!==choice.getAttribute('aria-controls');
    return;
  }
  if(event.target.closest('[data-home-agenda]')){
    const title=document.querySelector('#home-agenda-title');
    title.focus({preventScroll:true});title.scrollIntoView({block:'center'});return;
  }
  const filter=event.target.closest('[data-home-filter]');
  if(!filter)return;
  homeAttentionOnly=filter.dataset.homeFilter==='true';renderHome();
  document.querySelector('[data-home-filter="'+homeAttentionOnly+'"]').focus({preventScroll:true});
});
