'use strict';

let homeAttentionOnly=false;
let homeAgendaOpen=false;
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
  return esc([item.sid&&['实验组 '+item.sid,item.strategy].filter(Boolean).join(' · '),item.controlSid&&['对照组 '+item.controlSid,item.controlStrategy].filter(Boolean).join(' · ')].filter(Boolean).join(' / '));
}
const homeUnits={cost:'元',imp:'次',click:'次',deep:'次',ctr:'%',cvr:'%',cpa:'元'};

function homeMetricOrder(profile){
  return [[profile.metricLabel,profile.primary_metric],...groupMetrics.filter(([,key])=>key!==profile.primary_metric)];
}
function homeGroupPanel(item,profile,panelId){
  const meta='<span class="home-context">'+[esc(item.placement),homeSid(item)].filter(Boolean).join(' · ')+'</span>';
  const note=item.reason&&item.state!=='已核对'?'<span class="home-note">'+esc(item.reason)+'</span>':'';
  const status=homeStatus(item);
  if(!item.metrics)return '<div class="home-pending">'+status+meta+note+'</div>';
  const metrics=homeMetricOrder(profile);
  const cells=metrics.map(([label,key])=>{
    const m=item.metrics[key],unit=homeUnits[key];
    return '<div><dt><span>实验组</span>'+esc(label)+'</dt><dd>'+groupNumber(m.treatment,unit)+'</dd><dd class="home-change" aria-label="相对变化">'+groupNumber(m.change,'%',true)+'</dd></div>';
  }).join('');
  const lines=metrics.map(([label,key])=>{
    const m=item.metrics[key],unit=homeUnits[key];
    return '<tr><th scope="row">'+esc(label)+'</th><td>'+groupNumber(m.control,unit)+'</td><td>'+groupNumber(m.treatment,unit)+'</td><td>'+groupNumber(m.change,'%',true)+'</td></tr>';
  }).join('');
  return '<dl class="home-measures" aria-label="实验组数值及相对变化">'+cells+'</dl>'+
    '<div class="home-meta">'+status+meta+note+'</div><button class="home-pair-toggle" type="button" aria-controls="'+panelId+'-comparison" aria-expanded="false" data-home-comparison>指标对照</button>'+
    '<div class="home-pair-detail" id="'+panelId+'-comparison" hidden><table aria-label="核心指标明细"><thead><tr><th scope="col">指标</th><th scope="col">对照组 '+esc(item.controlSid)+'</th><th scope="col">实验组 '+esc(item.sid)+'</th><th scope="col">相对变化</th></tr></thead><tbody>'+lines+'</tbody></table><p>规模指标'+esc(item.metrics.cost.basis)+'；点击率、CVR 和 CPA 比较组内比率。</p></div>';
}
function homeDemand(entry,profile){
  const {row,items}=entry,multiple=items.length>1;
  const panelId=i=>'home-arm-'+row.id+'-'+i;
  const choices=multiple?'<div class="home-arm-choices" role="group" aria-label="选择实验分组"><span>实验组</span>'+items.map((item,i)=>{
    const sameSid=items.some((other,j)=>i!==j&&other.sid===item.sid);
    const label=[item.sid||'分组 '+(i+1),item.strategy||item.armName];
    if(sameSid)label.push(item.placement,item.controlSid&&'对照 '+item.controlSid);
    const title=esc(label.filter(Boolean).join(' · '));
    return '<button type="button" data-home-arm="'+i+'" aria-controls="'+panelId(i)+'" aria-pressed="'+(i===0)+'" title="'+title+'">'+title+'</button>';
  }).join('')+'</div>':'';
  const panels=items.map((item,i)=>'<section id="'+panelId(i)+'" class="home-arm-panel" '+(i?'hidden':'')+'>'+homeGroupPanel(item,profile,panelId(i))+'</section>').join('')||'<p class="home-note">暂无昨日完整日观测。</p>';
  return '<article class="home-demand"><header class="home-demand-title"><button class="home-title-link" data-id="'+row.id+'">'+esc(row.title)+'</button><div class="home-row-links"><small>AD-'+esc(row.id)+'</small><button class="glance-open" data-experiment-link="'+row.id+'" '+(items[0]?'data-run="'+esc(items[0].segment)+'"':'')+'>查看完整实验</button></div>'+choices+'</header>'+panels+'</article>';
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
  const more=visible.length>12?'<details class="home-more"><summary>其余 '+(visible.length-12)+' 项需求</summary>'+cards(visible.slice(12))+'</details>':'';
  const labels='<div class="home-labels" aria-hidden="true"><span>需求 / 实验组</span><div>'+homeMetricOrder(profile).map(([label])=>'<span>'+esc(label)+'</span>').join('')+'</div></div>';
  const list=visible.length?labels+cards(visible.slice(0,12))+more:'<p class="home-empty">'+(homeAttentionOnly?'当前没有需要跟进的实验需求。':'当前没有实验中的需求。')+'</p>';
  const tasks=agenda.map(({row,notes})=>'<li><button data-id="'+row.id+'">'+esc(row.title)+'</button><small>'+esc(notes.join(' · '))+'</small></li>').join('');
  const agendaButton='<button type="button" class="outline home-agenda-toggle" aria-controls="home-agenda-panel" aria-expanded="'+homeAgendaOpen+'" data-home-agenda>今日事项 '+agenda.length+'</button>';
  $('#home-space').innerHTML='<section class="home-overview"><div class="home-summary"><button class="home-revenue-link" data-nav="经营监控">昨日经营</button>'+homeRevenue(databaseRecords('revenue'),date)+agendaButton+'</div>'+
    '<div id="home-agenda-panel" '+(homeAgendaOpen?'':'hidden')+'><h2>今日排期与回收</h2>'+(tasks?'<ul class="home-agenda">'+tasks+'</ul>':'<p>今天没有排期或待回收事项。</p>')+'</div></section>'+
    '<section class="home-experiments"><header class="home-section-head"><div><h2>实验中需求表现</h2><p>'+date+' 完整日 · 实验组数值 / 较对照组变化</p></div><div class="home-tools"><div class="home-filters" role="group" aria-label="按跟进状态筛选">'+filter(false,'全部',experiments.length)+filter(true,'待跟进',attention.length)+'</div><button class="outline" data-followup>昨日实验跟进</button></div></header><div class="home-list">'+list+'</div></section>';

}
document.addEventListener('click',event=>{
  const comparison=event.target.closest('[data-home-comparison]');
  if(comparison){
    const detail=document.getElementById(comparison.getAttribute('aria-controls'));
    detail.hidden=!detail.hidden;
    comparison.setAttribute('aria-expanded',String(!detail.hidden));
    return;
  }
  const choice=event.target.closest('[data-home-arm]');
  if(choice){
    const card=choice.closest('.home-demand');
    for(const btn of card.querySelectorAll('[data-home-arm]'))btn.setAttribute('aria-pressed',String(btn===choice));
    for(const panel of card.querySelectorAll('.home-arm-panel'))panel.hidden=panel.id!==choice.getAttribute('aria-controls');
    return;
  }
  const agenda=event.target.closest('[data-home-agenda]');
  if(agenda){
    homeAgendaOpen=!homeAgendaOpen;
    agenda.setAttribute('aria-expanded',String(homeAgendaOpen));
    $('#home-agenda-panel').hidden=!homeAgendaOpen;
    return;
  }
  const filter=event.target.closest('[data-home-filter]');
  if(!filter)return;
  homeAttentionOnly=filter.dataset.homeFilter==='true';renderHome();
  document.querySelector('[data-home-filter="'+homeAttentionOnly+'"]').focus({preventScroll:true});
});
