'use strict';

// The finder indexes only the current company's visible requirements.
const finder = document.getElementById('workspace-finder');
const findInput = document.getElementById('find-query');
const findResults = document.getElementById('find-results');
function drawFinder(){
  const term=findInput.value.trim().toLocaleLowerCase();
  const pages=Object.values(workspaceRoutes).filter(name=>name.toLocaleLowerCase().includes(term));
  const demands=rows.filter(r=>!r.archived&&[r.title,'AD-'+r.id,r.owner].some(v=>String(v||'').toLocaleLowerCase().includes(term))).sort(byPoolRank);
  const group=(label,items)=>items.length?'<section><h3>'+label+'</h3>'+items.join('')+'</section>':'';
  findResults.innerHTML=group('页面',pages.map(n=>'<button type="button" data-find-page="'+esc(n)+'"><span>'+esc(n)+'</span>'+icon('right')+'</button>'))+
    group(term?'需求':'优先需求',demands.slice(0,term?50:5).map(r=>'<button type="button" data-find-row="'+esc(r.id)+'"><span>'+esc(r.title)+'<small>AD-'+esc(r.id)+' · '+esc(r.owner||'待认领')+' · '+esc(r.state)+'</small></span>'+icon('right')+'</button>'))||
    '<p role="status">没有匹配的页面或需求。</p>';
}
function openFinder(){
  if(dialog.open||finder.open||!workspaceState)return;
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
  if(event.target===finder||event.target.closest('[data-find-close]')){finder.close();return;}
  const item=event.target.closest('[data-find-page],[data-find-row]');if(!item)return;
  finder.close();
  if(item.dataset.findPage){
    document.querySelector('#mainnav [data-nav="'+CSS.escape(item.dataset.findPage)+'"]').click();
    document.getElementById('pagetitle').focus();
  }else details(Number(item.dataset.findRow));
});
document.getElementById('find-launch').addEventListener('click',openFinder);
const railToggle=document.getElementById('rail-toggle');
// Desktop navigation opens over the workspace, keeping the table columns stationary.
let railPinned=false,railHover=false,railFocus=false;
function syncRail(){
  const opened=!mobileNav.matches&&(railPinned||railHover||railFocus);
  document.body.classList.toggle('compact-rail',true);
  document.body.classList.toggle('rail-open',opened);
  railToggle.setAttribute('aria-expanded',String(opened));
  railToggle.setAttribute('aria-controls','sidebar');
  const label=opened?'收起导航文字':'展开导航文字';
  railToggle.setAttribute('aria-label',label);railToggle.title=label;
}
function closeRail(){
  railPinned=railHover=railFocus=false;syncRail();
}
railToggle.addEventListener('click',()=>{
  if(railPinned||railHover||railFocus)closeRail();else{railPinned=true;syncRail();}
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
side.addEventListener('pointerenter',e=>{if(!mobileNav.matches&&e.pointerType==='mouse'){railHover=true;syncRail();}});
side.addEventListener('pointerleave',()=>{railHover=false;syncRail();});
side.addEventListener('focusin',()=>{railFocus=true;syncRail();});
side.addEventListener('focusout',e=>{if(!side.contains(e.relatedTarget)){railFocus=false;syncRail();}});
document.addEventListener('click',e=>{
  if(mobileNav.matches||e.target.closest('#rail-toggle'))return;
  if(!side.contains(e.target)||e.target.closest('[data-nav]'))closeRail();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!mobileNav.matches&&document.body.classList.contains('rail-open')){
    closeRail();railToggle.focus();
  }
});
mobileNav.addEventListener('change',closeRail);
