'use strict';

// The finder indexes only the current company's visible requirements.
const finder = document.getElementById('workspace-finder');
const findInput = document.getElementById('find-query');
const findResults = document.getElementById('find-results');
function drawFinder(){
  const term=findInput.value.trim().toLocaleLowerCase();
  const pages=Object.values(workspaceRoutes).filter(name=>(name!=='工作助理'||canUseWorkAssistant())&&(name!=='数据管理'||canViewSchedules())&&(name+navName(name)).toLocaleLowerCase().includes(term));
  const matches=new Map();
  const demands=rows.filter(r=>{
    if(r.archived)return false;
    const result=demandMatch(r,term);
    if(result)matches.set(r,result);
    return !!result;
  });
  const exact=r=>term===String(r.id)||term==='ad-'+r.id||term===r.title.toLocaleLowerCase();
  demands.sort((a,b)=>(term?Number(exact(b))-Number(exact(a)):0)||byPoolRank(a,b));
  const limit=term?50:5;
  document.getElementById('find-count').textContent=term?'找到 '+pages.length+' 个页面、'+demands.length+' 条需求'+(demands.length>limit?'，显示前 '+limit+' 条':''):'';
  const entry=row=>{
    const {label,segment}=matches.get(row);
    const report=segment&&hasLinkedExperiment(row);
    const title=esc(row.title),number=esc(row.id);
    const detail='<button type="button" data-find-row="'+number+'"><span>'+title+'<small>AD-'+number+
      ' · '+esc(demandOwnerText(row))+' · '+esc(row.state)+(label?' · '+esc(label):'')+'</small></span></button>';
    if(!report)return detail;
    return '<div class="find-match">'+detail+'<button type="button" data-experiment-link="'+number+'" data-run="'+esc(segment)+
      '" aria-label="查看'+title+'第 '+esc(segment)+' 段实验">第 '+esc(segment)+' 段实验</button></div>';
  };
  const group=(label,items)=>items.length?'<section><h3>'+label+'</h3>'+items.join('')+'</section>':'';
  findResults.innerHTML=group('页面',pages.map(n=>'<button type="button" data-find-page="'+esc(n)+'"><span>'+esc(navName(n))+'</span>'+icon('right')+'</button>'))+
    group(term?'需求':'优先需求',demands.slice(0,limit).map(entry))||
    '<p role="status">没有匹配的页面或需求。</p>';
}
function openFinder(){
  if(document.querySelector('dialog[open]')||!workspaceState||workspaceState.access?.restricted)return;
  if(document.body.classList.contains('navopen'))dismissNav();
  findInput.value='';drawFinder();finder.showModal();findInput.focus();
}
findInput.addEventListener('input',drawFinder);
document.addEventListener('keydown',event=>{
  if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'&&!event.isComposing&&!dialog.open&&!document.getElementById('app').hidden){
    event.preventDefault();if(finder.open)finder.close();else openFinder();return;
  }
  if(!finder.open||event.isComposing)return;
  if(event.key==='Escape'){event.preventDefault();finder.close();return;}
  const items=Array.from(findResults.querySelectorAll('button')),index=items.indexOf(document.activeElement);
  if((event.key==='ArrowDown'||event.key==='ArrowUp')&&items.length){
    event.preventDefault();items[event.key==='ArrowDown'?(index+1)%items.length:(index<1?items.length-1:index-1)].focus();
  }else if(event.key==='Enter'&&document.activeElement===findInput&&items.length){
    event.preventDefault();items[0].click();
  }
});
finder.addEventListener('click',event=>{
  // A click from the home projection can be replayed after a newer workspace loads.
  const link=event.target.closest('[data-experiment-link]');
  if(link){
    const row=rows.find(r=>!r.archived&&r.id===Number(link.dataset.experimentLink));
    const match=row&&demandMatch(row,findInput.value.trim().toLocaleLowerCase());
    if(!match||!hasLinkedExperiment(row)||match.segment!==Number(link.dataset.run)){
      event.stopPropagation();drawFinder();findInput.focus();document.getElementById('find-count').textContent='实验分段已更新，请重新选择';return;
    }
    finder.close();return;
  }
  if(event.target===finder||event.target.closest('[data-find-close]')){finder.close();return;}
  const item=event.target.closest('[data-find-page],[data-find-row]');if(!item)return;
  if(item.dataset.findRow&&!rows.some(row=>!row.archived&&row.id===Number(item.dataset.findRow))){
    drawFinder();findInput.focus();document.getElementById('find-count').textContent='需求列表已更新，请重新选择';return;
  }
  finder.close();
  if(item.dataset.findPage){
    document.querySelector('#mainnav [data-nav="'+CSS.escape(item.dataset.findPage)+'"]').click();
    document.getElementById('pagetitle').focus();
  }else if(projectEdition)window.location.hash=ProjectSpace.path({id:Number(item.dataset.findRow)});
  else details(Number(item.dataset.findRow));
});
document.getElementById('find-launch').addEventListener('click',openFinder);
const railToggle=document.getElementById('rail-toggle');
const railPreference='flowdesk-nav-compact';
let compactRail=false;
try{compactRail=localStorage.getItem(railPreference)==='1';}catch{}
function syncRail(){
  document.body.classList.toggle('compact-rail',compactRail);
  railToggle.setAttribute('aria-expanded',String(!compactRail));
  const label=compactRail?'展开目录':'收起目录';
  railToggle.title=label;
  railToggle.setAttribute('aria-label',label);
}
railToggle.addEventListener('click',()=>{
  compactRail=!compactRail;
  syncRail();
  try{localStorage.setItem(railPreference,compactRail?'1':'0');}catch{}
});
const mobileNav=window.matchMedia('(max-width:720px)');
const side=document.getElementById('sidebar'),menuToggle=document.getElementById('menu');
function syncMobileNav(){
  const open=mobileNav.matches&&document.body.classList.contains('navopen');
  if(!mobileNav.matches)document.body.classList.remove('navopen');
  side.inert=mobileNav.matches&&!open;
  document.querySelector('.work').inert=open;
  menuToggle.setAttribute('aria-expanded',String(open));
}
function dismissNav(){
  document.body.classList.remove('navopen');syncMobileNav();menuToggle.focus();
}
syncMobileNav();mobileNav.addEventListener('change',syncMobileNav);
window.addEventListener('hashchange',syncMobileNav);
document.addEventListener('click',event=>{
  if(event.target.closest('[data-dismiss-nav]')){dismissNav();return;}
  if(!event.target.closest('#menu,#scrim,[data-nav]'))return;
  syncMobileNav();
  if(mobileNav.matches){
    if(document.body.classList.contains('navopen'))side.querySelector('[aria-current="page"]').focus();
    else if(event.target.closest('#scrim'))menuToggle.focus();
    else if(event.target.closest('[data-nav]'))document.getElementById('pagetitle').focus({preventScroll:true});
  }
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&mobileNav.matches&&document.body.classList.contains('navopen')&&!finder.open){event.preventDefault();dismissNav();}
});

syncRail();
