'use strict';

let homeAgendaOpen=false;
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
function homeRevenue(records,date){
  const day=records.filter(r=>r.date===date);
  if(!day.length)return '<p class="home-quiet">暂无当日经营数据。</p>';
  const revenue=day.reduce((s,r)=>s+r.revenue,0),imp=day.reduce((s,r)=>s+r.impressions,0);
  return '<dl class="home-business-lines"><div><dt>收入</dt><dd>'+groupNumber(revenue,' 元')+'</dd></div><div><dt>广告展示</dt><dd>'+groupNumber(imp,' 次')+'</dd></div><div><dt>展示 eCPM</dt><dd>'+groupNumber(imp?revenue*1000/imp:null,' 元')+'</dd></div></dl>';
}
function renderHome(){
  const today=reportToday(),date=revDay(today,-1),profile=companyProfile;
  const agenda=homeAgenda(rows,today);
  $('#subtitle').textContent=profile.company+' · '+today+'（北京时间）';
  const tasks=agenda.map(({row,notes})=>'<li><button data-id="'+row.id+'">'+esc(row.title)+'</button><small>'+esc(notes.join(' · '))+'</small></li>').join('');
  const agendaButton='<button type="button" class="outline home-agenda-toggle" aria-controls="home-agenda-panel" aria-expanded="'+homeAgendaOpen+'" data-home-agenda>今日事项 '+agenda.length+'</button>';
  $('#home-summary').innerHTML='<section class="home-overview"><div class="home-summary"><button class="home-revenue-link" data-nav="经营监控">昨日经营</button>'+homeRevenue(databaseRecords('revenue'),date)+agendaButton+'</div>'+
    '<div id="home-agenda-panel" '+(homeAgendaOpen?'':'hidden')+'><h2>今日排期与回收</h2>'+(tasks?'<ul class="home-agenda">'+tasks+'</ul>':'<p>今天没有排期或待回收事项。</p>')+'</div></section>';
  renderDemandGlance();
}
document.addEventListener('click',event=>{
  const agenda=event.target.closest('[data-home-agenda]');
  if(agenda){
    homeAgendaOpen=!homeAgendaOpen;
    agenda.setAttribute('aria-expanded',String(homeAgendaOpen));
    $('#home-agenda-panel').hidden=!homeAgendaOpen;
    return;
  }
});
