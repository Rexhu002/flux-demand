'use strict';
// One route per project and section, using the original demand and its authorized data.
globalThis.ProjectSpace=(()=>{
  const sections={overview:'概览',memory:'项目记忆',docs:'项目文档',experiments:'实验与分析',follow:'跟进与结论',history:'项目脉络'};
  const compact={overview:'概览',memory:'记忆',docs:'文档',experiments:'实验',follow:'跟进',history:'脉络'};
  function route(hash){
    if(hash==='#projects/morning')return [hash,null,'morning'];
    if(hash==='#projects/attention')return [hash,null,'attention'];
    // A scoped list is a navigation target, distinct from a pinned ID/version.
    // Keywords and question text never go into a URL or recent-project entry.
    const list=/^#projects\/([1-9]\d*)\/memory\/list\/(all|decision|progress|blocker(?:-open|-resolved)?|hypothesis(?:-open|-reviewed|-supported|-refuted)?)(?:\/s([1-9]\d{0,15}))?$/.exec(hash||'');
    if(list){
      if(!Number.isSafeInteger(+list[1])||list[3]&&!Number.isSafeInteger(+list[3]))return null;
      const [kind,state]=list[2].split('-');
      return [hash,list[1],'memory',null,null,{kind:kind==='all'?'':kind,state,segment:list[3]?+list[3]:null}];
    }
    const match=/^#projects(?:\/([1-9]\d*)(?:\/(overview|memory|docs|experiments|follow|history)(?:\/([a-zA-Z0-9_-]+)(?:\/v([1-9]\d{0,15}))?)?)?)?$/.exec(hash||'');
    if(match?.[4]&&(!['docs','memory'].includes(match[2])||!Number.isSafeInteger(+match[4])))return null;
    return match;
  }
  function isListRoute(hash=window.location.hash){
    const m=route(hash||'#projects');
    return Boolean(m&&!m[1]&&!m[2]);
  }
  const path=(r,page='',doc='',version)=>'#projects/'+r.id+(page?'/'+page:'')+(doc?'/'+doc:'')+
    (doc&&['docs','memory'].includes(page)&&Number.isSafeInteger(version)&&version>0?'/v'+version:'');
  const listPath=(row,{kind,state,segment})=>path(row,'memory')+(!kind&&!segment?'':
    '/list/'+(kind||'all')+(state?'-'+state:'')+(segment?'/s'+segment:''));
  const link=(href,text,cls='v-link')=>'<a class="'+cls+'" href="'+esc(href)+'">'+text+'</a>';
  const btn=(key,text,cls='outline')=>'<button type="button" class="'+cls+'" data-v2="'+key+'">'+text+'</button>';
  const stamp=iso=>iso?new Date(iso).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'}):'';
  const status=r=>r.archived?'<span class="v-badge">已归档</span>':pill(r.state,states,stateColors);
  const readOnly=r=>r.archived||workspaceState.access?.publicReadOnly;
  const canCreate=()=>!workspaceState.access?.publicReadOnly&&!workspaceState.access?.restricted&&
    (!personnelReadOnly()||!!workspaceState.access?.selfAssignSubject);
  const empty=(title,note='')=>'<div class="v-empty"><strong>'+esc(title)+'</strong>'+(note?'<p>'+esc(note)+'</p>':'')+'</div>';
  const heading=(title,more='')=>'<div class="v-line"><h2>'+title+'</h2>'+more+'</div>';
  const userKey=()=>['flowdesk/v2',demoMode?'demo':'db',companyId,workspaceState?.access?.preferenceOwner||''].map(encodeURIComponent).join('/');
  function read(key,fallback){try{return JSON.parse(localStorage.getItem(userKey()+key))??fallback;}catch{return fallback;}}
  const uuidPattern=/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
  // Never store an analysis receipt UUID or personal reminder eventId in recent links.
  function safeRecentDoc(page,doc){
    if(typeof doc!=='string'||!doc||!/^[a-zA-Z0-9_-]+$/.test(doc))return null;
    if(page==='experiments'){
      if(doc==='all')return 'all';
      return /^q-[a-zA-Z0-9_-]+$/.test(doc)&&!uuidPattern.test(doc)?doc:null;
    }
    if(/^(?:receipt|event)-/i.test(doc))return null;
    return doc;
  }
  function recent(row,page,doc,version){
    if(!ProjectReading.available())return [];
    const saved=read('/recent',[]);
    const list=Array.isArray(saved)?saved.filter(r=>r&&Number.isSafeInteger(r.id)&&
      Object.hasOwn(sections,r.page)&&(!r.doc||safeRecentDoc(r.page,r.doc)===r.doc))
      .map(r=>({id:r.id,page:r.page,doc:r.doc||null,
        version:r.doc&&['docs','memory'].includes(r.page)&&Number.isSafeInteger(r.version)&&r.version>0?r.version:null})):[];
    if(!row)return list;
    if(!Number.isSafeInteger(row.id)||!Object.hasOwn(sections,page))return;
    const cleanDoc=safeRecentDoc(page,doc);
    const cleanVersion=cleanDoc&&['docs','memory'].includes(page)&&Number.isSafeInteger(version)&&version>0?version:null;
    const updated=[{id:row.id,page,doc:cleanDoc,version:cleanVersion},...list.filter(r=>r.id!==row.id)].slice(0,12);
    try{localStorage.setItem(userKey()+'/recent',JSON.stringify(updated));}catch{}
  }
  let scope='进行中',q='',active=null,directoryKey,directoryReturn,directoryRestoreActive=null,activeListReturnCancel=null,directoryNavAbort=null,syncDirectorySticky=null,syncRecentRail=null;
  let lastVisitKey=null,workspaceObserver=null,observedRoot=null;
  let expandedKey,expandedDir=new Set(),expandedRecent=new Set();
  const demoPartition=()=>demoMode?((typeof hiveFixture!=='undefined'?hiveFixture:globalThis.hiveFixture)?.asOf||''):'';
  const visitKey=()=>[userKey(),reportToday(),workspaceState?.access?.managementRole||'',
    Boolean(workspaceState?.access?.publicReadOnly),Boolean(workspaceState?.access?.restricted),
    workspaceState?.projection||'',demoPartition()].map(encodeURIComponent).join('/');
  function cancelDirectoryRestore(){
    const current=directoryRestoreActive;
    directoryRestoreActive=null;
    current?.cancel?.();
  }
  function clearTransient({keepToday=false,keepPin=false,keepAttention=false,stopModules=false}={}){
    if(!keepToday){
      cancelDirectoryRestore();
      activeListReturnCancel?.();
      directoryReturn=null;
      globalThis.ProjectToday?.reset?.();
    }
    if(!keepPin)globalThis.ProjectBrief?.clearPin?.();
    if(!keepAttention)globalThis.ProjectAttention?.clearTodayEntry?.();
    globalThis.ProjectWriter?.resetWorkspace?.();
    if(stopModules){
      cancelDirectoryRestore();
      activeListReturnCancel?.();
      directoryNavAbort?.abort();directoryNavAbort=null;
      globalThis.ProjectMaterials?.unmount?.();
      globalThis.ProjectCorrections?.stop?.();
      globalThis.MemoryPanel?.unmount?.();
      globalThis.ProjectAttention?.stop?.();
      globalThis.ProjectBrief?.stop?.();
    }
  }
  function watchWorkspace(root){
    if(!root||observedRoot===root||typeof MutationObserver!=='function')return;
    workspaceObserver?.disconnect();
    observedRoot=root;
    workspaceObserver=new MutationObserver(()=>{
      if(!root.isConnected||root.hidden){
        active=null;
        expandedKey=null;expandedDir.clear();expandedRecent.clear();
        clearTransient({stopModules:true});
      }
    });
    workspaceObserver.observe(root,{attributes:true,attributeFilter:['hidden']});
  }
  function ensureExpandedScope(){
    const key=visitKey();
    if(expandedKey!==key){expandedKey=key;expandedDir.clear();expandedRecent.clear();}
  }
  function titleToggle(titleId,code,expanded,extraClass=''){
    const text=expanded?'收起':'展开全称';
    const label=(expanded?'收起全称':'展开全称')+' · '+code;
    return '<button type="button" class="v-title-toggle'+(extraClass?' '+extraClass:'')+'" data-v-title-toggle aria-expanded="'+Boolean(expanded)+
      '" aria-controls="'+esc(titleId)+'" aria-label="'+esc(label)+'" data-v-code="'+esc(code)+'" hidden>'+
      '<span data-v-toggle-text>'+text+'</span><span class="v-title-caret" aria-hidden="true">▾</span></button>';
  }
  function setTitleExpanded(item,btn,expanded){
    item.classList.toggle('v-title-expanded',expanded);
    btn.setAttribute('aria-expanded',String(expanded));
    const code=btn.dataset.vCode||'';
    const labelText=btn.querySelector('[data-v-toggle-text]');
    if(labelText)labelText.textContent=expanded?'收起':'展开全称';
    btn.setAttribute('aria-label',(expanded?'收起全称':'展开全称')+(code?' · '+code:''));
  }
  function pruneExpandedId(item){
    const zone=item.dataset.vTitleZone;
    if(zone==='dir')expandedDir.delete(item.dataset.vDirId);
    else if(zone==='recent-bar')expandedRecent.delete(item.dataset.vRecentId);
  }
  function syncTitleToggles(container){
    if(!container||!container.isConnected)return;
    const nodes=container.querySelectorAll('.v-name-cell,.v-recent-item');
    if(!nodes.length)return;
    const items=[];
    for(const item of nodes){
      const strong=item.querySelector('strong'),btn=item.querySelector('[data-v-title-toggle]');
      if(!strong||!btn)continue;
      const wasExpanded=item.classList.contains('v-title-expanded');
      if(wasExpanded)item.classList.remove('v-title-expanded');
      items.push({item,strong,btn,wasExpanded,skip:false,truncated:false});
    }
    for(const entry of items){
      const {strong}=entry;
      if(strong.clientWidth<=0&&strong.clientHeight<=0){entry.skip=true;continue;}
      entry.truncated=strong.scrollHeight-strong.clientHeight>2||strong.scrollWidth-strong.clientWidth>1;
    }
    const activeEl=document.activeElement;
    for(const {item,btn,wasExpanded,skip,truncated} of items){
      if(skip){
        if(wasExpanded)item.classList.add('v-title-expanded');
        continue;
      }
      if(wasExpanded&&truncated){
        item.classList.add('v-title-expanded');
      }else if(wasExpanded&&!truncated){
        setTitleExpanded(item,btn,false);
        pruneExpandedId(item);
      }
      if(!truncated&&activeEl===btn)item.querySelector('a')?.focus({preventScroll:true});
      if(btn.hidden===truncated)btn.hidden=!truncated;
    }
  }
  function toggleTitle(btn){
    const item=btn.closest('.v-name-cell,.v-recent-item');
    if(!item)return;
    ensureExpandedScope();
    const expanded=!item.classList.contains('v-title-expanded');
    setTitleExpanded(item,btn,expanded);
    const zone=item.dataset.vTitleZone;
    if(zone==='dir'){
      if(expanded)expandedDir.add(item.dataset.vDirId);
      else expandedDir.delete(item.dataset.vDirId);
    }else if(zone==='recent-bar'){
      if(expanded)expandedRecent.add(item.dataset.vRecentId);
      else expandedRecent.delete(item.dataset.vRecentId);
    }
    if(btn.closest('dialog.v-recent-dialog')){
      if(expanded)btn.scrollIntoView({block:'nearest',behavior:'instant'});
      return;
    }
    const root=$('#project-space');
    if(zone==='recent-bar')syncRecentRail?.({allowShrink:true,revealItem:item});
    syncDirectorySticky?.();
    if(expanded)revealFocused(root,btn);
    syncDirectorySticky?.();
  }
  function rememberRecent(anchor,refEl=anchor){
    const id=anchor.closest('[data-v-recent-id]')?.dataset.vRecentId;
    if(id&&route(anchor.hash)?.[1]===id){
      directoryReturn={key:visitKey(),id,kind:'recent',top:refEl.getBoundingClientRect().top};
    }
  }
  function shortcuts(max,zone='bar'){
    const byId=new Map(rows.map(r=>[r.id,r]));
    return recent().filter(entry=>byId.has(entry.id)).slice(0,max).map(({id,page,doc,version})=>{
      const r=byId.get(id),rid=String(r.id),code='AD-'+rid;
      const expanded=zone==='bar'&&expandedRecent.has(rid);
      const titleId='v-rec-'+zone+'-title-'+rid;
      return '<div class="v-recent-item'+(expanded?' v-title-expanded':'')+'" data-v-recent-id="'+esc(rid)+'" data-v-title-zone="recent-'+zone+'">'+
        link(path(r,page,doc,version),'<span><strong id="'+esc(titleId)+'">'+esc(r.title)+'</strong><small>'+code+' · '+sections[page]+
          (doc&&version&&['docs','memory'].includes(page)?' · v'+Number(version):'')+'</small></span><span aria-hidden="true">›</span>','v-recent')+
        titleToggle(titleId,code,expanded,'v-recent-toggle')+'</div>';
    }).join('');
  }
  function openRecent(button){
    const key=userKey(),d=document.createElement('dialog');
    d.className='vm-dialog v-recent-dialog';d.setAttribute('aria-labelledby','v-recent-title');
    d.innerHTML='<form method="dialog"><header><h2 id="v-recent-title">最近打开</h2>'+
      '<button type="submit" class="icon-btn" aria-label="关闭">'+icon('close')+'</button></header>'+
      '<div class="vm-scroll"><small>回到上次查看的页面。本机最多保留 12 个项目。</small>'+
      shortcuts(12,'dlg')+'</div><footer><button type="button" class="scene-link" data-clear>清除本机访问记录</button>'+
      '<div data-confirm hidden><p>清除当前账号在这个空间的最近打开记录和概览对照？手记、文档和阅读标记都会保留。</p>'+
      '<button type="button" class="outline" data-back>取消</button>'+
      '<button type="button" class="primary" data-forget>确认清除</button></div><small role="alert"></small></footer></form>';
    button.closest('.v-resume').append(d);
    const confirm=d.querySelector('[data-confirm]'),clear=d.querySelector('[data-clear]');
    const scrollBox=d.querySelector('.vm-scroll');
    const dialogAbort=new AbortController();
    let dialogRaf=0,lastW=0,lastFont='';
    const scheduleSync=(force=false)=>{
      if(dialogAbort.signal.aborted||!d.open)return;
      if(force)lastW=-1;
      if(!dialogRaf)dialogRaf=requestAnimationFrame(()=>{
        dialogRaf=0;
        if(dialogAbort.signal.aborted||!d.open)return;
        const w=scrollBox?.clientWidth||0,f=getComputedStyle(document.documentElement).fontSize;
        if(w!==lastW||f!==lastFont){lastW=w;lastFont=f;syncTitleToggles(d);}
      });
    };
    const ro=typeof ResizeObserver==='function'?new ResizeObserver(()=>scheduleSync()):null;
    if(ro&&scrollBox){
      ro.observe(scrollBox);
      const firstItem=scrollBox.querySelector('.v-recent-item');
      if(firstItem)ro.observe(firstItem);
    }
    window.addEventListener('resize',()=>scheduleSync(),{signal:dialogAbort.signal,passive:true});
    d.addEventListener('close',()=>{
      dialogAbort.abort();
      ro?.disconnect();
      if(dialogRaf)cancelAnimationFrame(dialogRaf);
      d.remove();
    },{once:true});
    d.addEventListener('click',e=>{
      if(!button.isConnected||key!==userKey()||!ProjectReading.available()){
        e.preventDefault();d.close();return;
      }
      const anchor=e.target.closest('a');
      if(anchor){
        if(!e.defaultPrevented&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey)rememberRecent(anchor,button);
        d.close();return;
      }
      if(e.target.closest('[data-forget]')){
        try{ProjectVisit.clear();localStorage.removeItem(key+'/recent');}
        catch{d.querySelector('[role=alert]').textContent='浏览器未能清除访问记录，请重试。';return;}
        expandedRecent.clear();
        d.close();button.closest('.v-resume')?.remove();$('.v-search input')?.focus({preventScroll:true});
        toast('已清除本机访问记录');return;
      }
      if(e.target===clear||e.target.closest('[data-back]')){
        clear.hidden=!clear.hidden;confirm.hidden=!clear.hidden;
        (confirm.hidden?clear:d.querySelector('[data-back]')).focus();
      }
    });
    d.showModal();
    lastW=scrollBox?.clientWidth||0;
    lastFont=getComputedStyle(document.documentElement).fontSize;
    syncTitleToggles(d);
    document.fonts?.ready?.then(()=>{if(!dialogAbort.signal.aborted&&d.open&&d.isConnected)scheduleSync(true);});
  }
  const reducedMotion=()=>globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function updateTopOffset(root){
    const bar=document.querySelector('.work>.top');
    const topOffset=bar?Math.max(0,Math.round(bar.getBoundingClientRect().bottom)):0;
    root.style.setProperty('--vd-top-offset',topOffset+'px');
    return topOffset;
  }
  function visibleBounds(root){
    const topOffset=updateTopOffset(root);
    const bar=root.querySelector('[data-vd-sticky-bar]');
    let safeTop=topOffset+8;
    if(bar&&!bar.hidden){
      const br=bar.getBoundingClientRect();
      if(br.height>0&&br.bottom>safeTop)safeTop=Math.ceil(br.bottom)+8;
    }
    const vh=Math.min(window.innerHeight,globalThis.visualViewport?.height||window.innerHeight);
    return {topOffset,safeTop,safeBottom:Math.max(safeTop+40,Math.floor(vh)-8)};
  }
  function activeToastRect(){
    const toast=document.querySelector('#toast.show');
    if(!toast)return null;
    const r=toast.getBoundingClientRect();
    return r.width>0&&r.height>0?r:null;
  }
  function rectsOverlap(a,b,pad=0){
    return Boolean(a&&b&&a.left<b.right+pad&&b.left-pad<a.right&&a.top<b.bottom+pad&&b.top-pad<a.bottom);
  }
  function centerHitsTarget(el){
    const r=el.getBoundingClientRect();
    if(r.width<=0||r.height<=0)return false;
    const vh=Math.min(window.innerHeight,globalThis.visualViewport?.height||window.innerHeight);
    const vw=Math.min(window.innerWidth,globalThis.visualViewport?.width||window.innerWidth);
    const cx=r.left+r.width/2,cy=r.top+r.height/2;
    if(cx<0||cx>vw||cy<0||cy>vh)return false;
    const hit=document.elementFromPoint(cx,cy);
    return Boolean(hit&&(hit===el||el.contains(hit)));
  }
  function safeBounds(root){
    const bounds=visibleBounds(root);
    const toastRect=activeToastRect();
    const safeBottom=toastRect?Math.max(bounds.safeTop+24,Math.min(bounds.safeBottom,Math.floor(toastRect.top)-10)):bounds.safeBottom;
    return {...bounds,safeBottom,toastRect};
  }
  function ensureRecentItemVisible(target){
    const recentItem=target.closest?.('.v-recent-item');
    if(!recentItem)return;
    recentItem.classList.remove('v-recent-offscreen');
    syncRecentRail?.({allowShrink:false,revealItem:recentItem});
    const grid=recentItem.closest('.v-recent-grid');
    if(grid){
      const gr=grid.getBoundingClientRect(),cr=target.getBoundingClientRect();
      if(cr.width>0){
        if(cr.left<gr.left+2)grid.scrollLeft+=cr.left-gr.left-4;
        else if(cr.right>gr.right-2)grid.scrollLeft+=cr.right-gr.right+4;
      }
    }
    syncRecentRail?.({allowShrink:true,revealItem:recentItem});
  }
  function revealFocused(root,target){
    if(!root||!(target instanceof Element)||!target.isConnected)return;
    ensureRecentItemVisible(target);
    const rect=target.getBoundingClientRect();
    if(rect.width<=0&&rect.height<=0)return;
    syncDirectorySticky?.();
    let bounds=safeBounds(root);
    if(rect.top<bounds.safeTop){
      window.scrollBy({top:rect.top-bounds.safeTop,behavior:'instant'});
    }else if(rect.bottom>bounds.safeBottom&&rect.height<=bounds.safeBottom-bounds.safeTop){
      window.scrollBy({top:rect.bottom-bounds.safeBottom,behavior:'instant'});
    }else if(rect.top>bounds.safeBottom){
      window.scrollBy({top:rect.top-bounds.safeTop,behavior:'instant'});
    }
    syncDirectorySticky?.();
    bounds=safeBounds(root);
    let settled=target.getBoundingClientRect();
    const toastHit=Boolean(bounds.toastRect&&(rectsOverlap(settled,bounds.toastRect,4)||settled.bottom>bounds.safeBottom+1));
    const outOfSafe=settled.top<bounds.safeTop-1||(settled.bottom>bounds.safeBottom+1&&settled.height<=bounds.safeBottom-bounds.safeTop);
    if(toastHit||outOfSafe||!centerHitsTarget(target)){
      target.scrollIntoView({block:settled.height>bounds.safeBottom-bounds.safeTop?'start':'center',inline:'nearest'});
      syncDirectorySticky?.();
      bounds=safeBounds(root);
      settled=target.getBoundingClientRect();
      if(settled.top<bounds.safeTop){
        window.scrollBy({top:settled.top-bounds.safeTop,behavior:'instant'});
        syncDirectorySticky?.();
        bounds=safeBounds(root);
        settled=target.getBoundingClientRect();
      }
      if(bounds.toastRect&&(rectsOverlap(settled,bounds.toastRect,4)||settled.bottom>bounds.safeBottom)){
        const maxUp=Math.max(0,settled.top-bounds.safeTop);
        const need=settled.bottom-bounds.safeBottom;
        if(need>0&&maxUp>0){
          window.scrollBy({top:Math.min(need,maxUp),behavior:'instant'});
          syncDirectorySticky?.();
        }
      }else if(settled.bottom>bounds.safeBottom&&settled.height<=bounds.safeBottom-bounds.safeTop){
        window.scrollBy({top:settled.bottom-bounds.safeBottom,behavior:'instant'});
        syncDirectorySticky?.();
      }
    }
  }
  function revealElement(targetOrRoot,maybeTarget){
    const target=maybeTarget instanceof Element?maybeTarget:targetOrRoot;
    const root=maybeTarget instanceof Element?targetOrRoot:$('#project-space');
    if(!root||!(target instanceof Element)||!target.isConnected)return;
    if(target.matches?.('.vb-selection-bar,.vb-stale-notice')){
      const rect=target.getBoundingClientRect();
      if(rect.width<=0&&rect.height<=0)return;
      const {safeTop,safeBottom}=safeBounds(root);
      const card=target.closest?.('.vb-analysis');
      const cardRect=card?.getBoundingClientRect();
      const useCard=Boolean(cardRect&&(cardRect.width>0||cardRect.height>0)&&rect.top-cardRect.top<=safeBottom-safeTop-40);
      const anchor=useCard?card:target;
      const top=(useCard?cardRect:rect).top;
      if(Math.abs(top-safeTop)>=1){
        window.scrollBy({top:top-safeTop,behavior:'instant'});
        const nextSafeTop=visibleBounds(root).safeTop;
        if(nextSafeTop!==safeTop){
          const settled=anchor.getBoundingClientRect();
          if(Math.abs(settled.top-nextSafeTop)>=1)window.scrollBy({top:settled.top-nextSafeTop,behavior:'instant'});
        }
      }
      const bounds=safeBounds(root);
      const finalRect=target.getBoundingClientRect();
      if(rectsOverlap(finalRect,bounds.toastRect,4)||!centerHitsTarget(target))revealFocused(root,target);
      return;
    }
    revealFocused(root,target);
  }
  function returnToToday(){
    directoryReturn=null;
    clearTransient({keepToday:true});
    if(window.location.hash==='#projects')renderPage();
    else window.location.hash='#projects';
  }
  function setupDirectoryJump(root){
    directoryNavAbort?.abort();
    const ctrl=new AbortController();
    directoryNavAbort=ctrl;
    const {signal}=ctrl;
    const stickyBar=root.querySelector('[data-vd-sticky-bar]');
    const todayBtn=stickyBar?.querySelector('[data-vd-jump="today"]');
    const searchBtn=stickyBar?.querySelector('[data-vd-jump="search"]');
    const dirTodayBtn=root.querySelector('.vd-dir-today');
    const dir=root.querySelector('#project-directory');
    const recGrid=root.querySelector('.v-recent-grid');
    let raf=0,titleRaf=0,railRaf=0,railTimer=0,keyboardNav=false,lastDirW=0,lastRecW=0,lastFont='';
    let railTouching=false,railDirty=false,railPendingShrink=false,railPendingFromScroll=false,railLastH='';
    const railSettleMs='onscrollend' in window?350:140;
    const alive=()=>!signal.aborted&&root.isConnected&&!root.hidden&&(!dir||dir.isConnected)&&(!stickyBar||stickyBar.isConnected);
    const stopIfGone=()=>{if(!alive()&&!signal.aborted)ctrl.abort();};
    const observer=typeof MutationObserver==='function'?new MutationObserver(stopIfGone):null;
    observer?.observe(root,{childList:true,attributes:true,attributeFilter:['hidden']});
    const clearRailTimers=()=>{
      if(railRaf){cancelAnimationFrame(railRaf);railRaf=0;}
      if(railTimer){clearTimeout(railTimer);railTimer=0;}
      railPendingShrink=false;
      railPendingFromScroll=false;
    };
    const resetRail=()=>{
      railDirty=false;
      if(!recGrid)return false;
      let changed=false;
      for(const item of recGrid.querySelectorAll('.v-recent-item.v-recent-offscreen')){
        item.classList.remove('v-recent-offscreen');
        changed=true;
      }
      if(railLastH){
        recGrid.style.removeProperty('--v-recent-visible-h');
        railLastH='';
        changed=true;
      }
      return changed;
    };
    function updateRecentRail({allowShrink=false,revealItem=null,fromScroll=false}={}){
      if(!alive()||!recGrid||!recGrid.isConnected||document.hidden)return;
      const items=[...recGrid.querySelectorAll(':scope>.v-recent-item')];
      const overflowX=getComputedStyle(recGrid).overflowX;
      if(items.length<2||recGrid.clientWidth<=0||(overflowX!=='auto'&&overflowX!=='scroll')||
          recGrid.scrollWidth<=recGrid.clientWidth+1){
        if(resetRail())syncSticky();
        return;
      }
      const gr=recGrid.getBoundingClientRect();
      if(gr.width<=0)return;
      const viewLeft=gr.left+recGrid.clientLeft,viewRight=viewLeft+recGrid.clientWidth;
      const beforeTop=fromScroll?gr.top:0,beforeBottom=fromScroll?gr.bottom:0,beforeH=gr.height;
      const visible=[],offscreen=[];
      for(const item of items){
        const ir=item.getBoundingClientRect();
        const inView=(ir.width>0&&ir.right>viewLeft+1&&ir.left<viewRight-1)||item===revealItem;
        if(inView)visible.push(item);
        else offscreen.push(item);
      }
      if(!visible.length){
        if(resetRail())syncSticky();
        return;
      }
      let changed=false;
      for(const item of visible){
        if(item.classList.contains('v-recent-offscreen')){
          item.classList.remove('v-recent-offscreen');
          changed=true;
        }
      }
      if(allowShrink){
        railDirty=false;
        if(!offscreen.length){
          if(railLastH){
            recGrid.style.removeProperty('--v-recent-visible-h');
            railLastH='';
            changed=true;
          }
        }else{
          let maxVisibleH=0;
          for(const item of visible){
            const h=item.getBoundingClientRect().height;
            if(h>maxVisibleH)maxVisibleH=h;
          }
          if(maxVisibleH>=1){
            const nextH=Math.floor(maxVisibleH)+'px';
            if(nextH!==railLastH){
              recGrid.style.setProperty('--v-recent-visible-h',nextH);
              railLastH=nextH;
              changed=true;
            }
            for(const item of offscreen){
              if(!item.classList.contains('v-recent-offscreen')){
                item.classList.add('v-recent-offscreen');
                changed=true;
              }
            }
          }
        }
      }
      if(!changed)return;
      syncSticky();
      if(fromScroll&&allowShrink){
        const afterRect=recGrid.getBoundingClientRect();
        if(afterRect.height<beforeH-1){
          const {topOffset,safeTop}=visibleBounds(root);
          const wasOnScreen=beforeBottom>topOffset+4&&beforeTop<innerHeight;
          if(wasOnScreen&&afterRect.top<safeTop&&
              (afterRect.top<topOffset-2||afterRect.bottom<safeTop+Math.min(afterRect.height,44))){
            window.scrollBy({top:afterRect.top-safeTop,behavior:'instant'});
            syncSticky();
          }
        }
      }
    }
    syncRecentRail=updateRecentRail;
    const scheduleRail=(allowShrink=false,fromScroll=false)=>{
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(!recGrid||!recGrid.isConnected)return;
      if(allowShrink)railPendingShrink=true;
      if(fromScroll)railPendingFromScroll=true;
      if(!railRaf)railRaf=requestAnimationFrame(()=>{
        const shrink=railPendingShrink,scrolled=railPendingFromScroll;
        railRaf=0;railPendingShrink=false;railPendingFromScroll=false;
        updateRecentRail({allowShrink:shrink,fromScroll:scrolled});
      });
    };
    const armRailSettle=()=>{
      if(railTimer)clearTimeout(railTimer);
      railTimer=setTimeout(()=>{
        railTimer=0;
        if(!railTouching)updateRecentRail({allowShrink:true,fromScroll:true});
      },railSettleMs);
    };
    const syncTitles=(force=false)=>{
      titleRaf=0;
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(document.hidden)return;
      const dirW=dir?.clientWidth||0,recW=recGrid?.isConnected?recGrid.clientWidth:0;
      const font=getComputedStyle(document.documentElement).fontSize;
      if(!force&&dirW===lastDirW&&recW===lastRecW&&font===lastFont)return;
      lastDirW=dirW;lastRecW=recW;lastFont=font;
      syncTitleToggles(root);
      updateRecentRail({allowShrink:true});
      syncSticky();
    };
    const scheduleTitles=(force=false)=>{
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(force)lastDirW=-1;
      if(!titleRaf)titleRaf=requestAnimationFrame(()=>syncTitles(false));
    };
    const titleRo=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
      scheduleTitles();
      if(recGrid?.isConnected&&!railTimer&&!railTouching&&entries.some(e=>
          e.target.classList?.contains('v-recent-item')&&!e.target.classList.contains('v-recent-offscreen'))){
        scheduleRail(true);
      }
    }):null;
    if(titleRo){
      titleRo.observe(root);
      if(dir)titleRo.observe(dir);
      if(recGrid){
        titleRo.observe(recGrid);
        for(const item of recGrid.querySelectorAll(':scope>.v-recent-item'))titleRo.observe(item);
      }
    }
    document.fonts?.ready?.then(()=>{if(alive())scheduleTitles(true);});
    function syncSelection(detail){
      const selecting=Boolean(detail?.selecting),count=Number(detail?.count)||0;
      for(const badge of root.querySelectorAll('[data-vd-sel-badge]')){
        badge.hidden=!selecting;
        badge.textContent=selecting?'已选 '+count:'';
        const btn=badge.closest('[data-vd-jump="today"]');
        if(btn)btn.setAttribute('aria-label',selecting?'回今日，已选 '+count+'，返回今日工作台':'回今日，返回今日工作台');
      }
    }
    function syncSticky(){
      raf=0;
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(document.hidden)return;
      const topOffset=updateTopOffset(root);
      if(!stickyBar)return;
      const todayEl=root.querySelector('#today-workbench');
      const dirBar=root.querySelector('#project-directory .vd-dir-bar');
      const searchEl=root.querySelector('#project-directory .v-search input[type=search]');
      const todayOut=Boolean(todayEl&&!todayEl.hidden&&todayEl.getBoundingClientRect().bottom<=topOffset+4);
      const dirRect=dirTodayBtn?.getBoundingClientRect();
      const dirTodayVisible=Boolean(dirRect&&dirRect.width>0&&dirRect.height>0&&dirRect.top>=topOffset-2&&dirRect.bottom<=innerHeight);
      const searchRect=searchEl?.getBoundingClientRect();
      const searchOut=Boolean(searchRect&&searchRect.height>0&&searchRect.bottom<=topOffset+4);
      const dirBarRect=dirBar?.getBoundingClientRect();
      const stickyH=stickyBar.hidden?36:(stickyBar.getBoundingClientRect().height||36);
      const overlapsDirBar=Boolean(dirBarRect&&dirBarRect.height>0&&dirBarRect.top<topOffset+stickyH+12&&dirBarRect.bottom>topOffset+2);
      const showToday=Boolean(todayBtn&&todayOut&&!dirTodayVisible&&!overlapsDirBar);
      const showSearch=Boolean(searchBtn&&searchOut&&!overlapsDirBar);
      if(todayBtn)todayBtn.hidden=!showToday;
      if(searchBtn)searchBtn.hidden=!showSearch;
      const wasFocused=stickyBar.contains(document.activeElement);
      stickyBar.hidden=!(showToday||showSearch);
      if(stickyBar.hidden&&wasFocused){
        (todayOut?searchEl:root.querySelector('#today-workbench-title')||root.querySelector('#project-directory'))?.focus({preventScroll:true});
      }
    }
    syncDirectorySticky=syncSticky;
    const schedule=()=>{
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(!raf)raf=requestAnimationFrame(syncSticky);
    };
    const clearKeyNav=()=>{keyboardNav=false;};
    window.addEventListener('keydown',e=>{
      keyboardNav=e.key==='Tab'&&!e.ctrlKey&&!e.metaKey&&!e.altKey;
    },{signal,capture:true});
    for(const type of ['pointerdown','wheel','touchstart','touchmove','popstate','hashchange'])
      window.addEventListener(type,clearKeyNav,{signal,capture:true,passive:true});
    document.addEventListener('focusin',e=>{
      if(!keyboardNav)return;
      keyboardNav=false;
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      const target=e.target;
      if(!(target instanceof Element)||!root.contains(target)||stickyBar?.contains(target))return;
      syncSticky();
      revealFocused(root,target);
      syncSticky();
    },{signal});
    root.addEventListener('vt-selection-state',e=>{
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      syncSelection(e.detail);
    },{signal});
    root.addEventListener('vt-unmount',()=>{ctrl.abort();},{signal,once:true});
    if(recGrid){
      recGrid.addEventListener('touchstart',()=>{
        railTouching=true;
        if(railTimer){clearTimeout(railTimer);railTimer=0;}
      },{signal,passive:true});
      recGrid.addEventListener('touchend',e=>{
        if(e.touches.length)return;
        railTouching=false;
        if(railDirty)armRailSettle();
      },{signal,passive:true});
      recGrid.addEventListener('touchcancel',()=>{
        railTouching=false;
        if(railDirty)armRailSettle();
      },{signal,passive:true});
      recGrid.addEventListener('scroll',()=>{
        if(!alive())return;
        railDirty=true;
        scheduleRail(false,true);
        if(!railTouching)armRailSettle();
      },{signal,passive:true});
      recGrid.addEventListener('scrollend',()=>{
        railTouching=false;
        clearRailTimers();
        updateRecentRail({allowShrink:true,fromScroll:true});
      },{signal,passive:true});
      recGrid.addEventListener('focusin',e=>{
        if(!alive())return;
        const item=e.target instanceof Element?e.target.closest('.v-recent-item'):null;
        if(!item||!recGrid.contains(item))return;
        clearRailTimers();
        updateRecentRail({allowShrink:true,revealItem:item});
      },{signal});
    }
    window.addEventListener('scroll',schedule,{signal,passive:true});
    window.addEventListener('resize',()=>{schedule();scheduleTitles();if(!railTimer&&!railTouching)scheduleRail(true);},{signal,passive:true});
    globalThis.visualViewport?.addEventListener('resize',()=>{schedule();scheduleTitles();if(!railTimer&&!railTouching)scheduleRail(true);},{signal,passive:true});
    document.addEventListener('visibilitychange',()=>{
      if(!alive()){if(!signal.aborted)ctrl.abort();return;}
      if(!document.hidden){schedule();scheduleTitles();if(!railTimer&&!railTouching)scheduleRail(true);}
    },{signal});
    signal.addEventListener('abort',()=>{
      observer?.disconnect();
      titleRo?.disconnect();
      if(raf)cancelAnimationFrame(raf);
      if(titleRaf)cancelAnimationFrame(titleRaf);
      clearRailTimers();
      if(syncDirectorySticky===syncSticky)syncDirectorySticky=null;
      if(syncRecentRail===updateRecentRail)syncRecentRail=null;
      if(directoryNavAbort===ctrl)directoryNavAbort=null;
    },{once:true});
    schedule();
  }
  function jumpDirectory(root,target){
    if(!root)return;
    updateTopOffset(root);
    const behavior=reducedMotion()?'instant':'smooth';
    if(target==='today'){
      const todayEl=root.querySelector('#today-workbench');
      if(!todayEl||todayEl.hidden)return;
      todayEl.scrollIntoView({block:'start',behavior});
      const heading=todayEl.querySelector('#today-workbench-title')||todayEl;
      if(!heading.hasAttribute('tabindex'))heading.tabIndex=-1;
      heading.focus({preventScroll:true});
      return;
    }
    const dir=root.querySelector('#project-directory');
    if(!dir)return;
    dir.scrollIntoView({block:'start',behavior});
    const input=dir.querySelector('.v-search input[type=search]');
    if(input)input.focus({preventScroll:true});
    else dir.focus({preventScroll:true});
  }
  // A same-tab return carries a project and a position, never a saved row or
  // record. Recent projects and the live work list can both shift the table.
  function restoreDirectory(target){
    cancelDirectoryRestore();
    if(document.querySelector('dialog[open]')){
      if(directoryReturn){
        if(directoryReturn.key===visitKey())directoryReturn.deferred=true;
        else directoryReturn=null;
      }
      return;
    }
    const hint=directoryReturn;
    directoryReturn=null;
    if(!hint||hint.key!==visitKey())return;
    const root=target.closest('#project-space');
    if(!root)return;
    let cell=null,title=null;
    if(hint.kind==='recent'){
      title=root.querySelector('.v-resume .v-recent-grid [data-v-recent-id="'+hint.id+'"] .v-recent')||
        root.querySelector('.v-resume [data-v2="recent"]');
    }else{
      cell=target.querySelector('[data-v-record="'+hint.id+'"]');
      title=cell?.closest('.v-table-row')?.querySelector('.v-name');
    }
    if(!title)return;
    // The rows above this one and today's panel can finish in either order.
    // Stop as soon as both settle or the reader takes control.
    const panel=root.querySelector('[data-vt]');
    const busy=node=>node?.getAttribute('aria-busy')==='true';
    const observer=new MutationObserver(()=>requestAnimationFrame(locate));
    const stop=new AbortController();
    const entry={hint,cancel:()=>{
      if(directoryRestoreActive===entry)directoryRestoreActive=null;
      stop.abort();
      observer.disconnect();
    }};
    const cancel=entry.cancel;
    directoryRestoreActive=entry;
    directoryNavAbort?.signal.addEventListener('abort',cancel,{once:true,signal:stop.signal});
    let restored;
    for(const type of ['pointerdown','keydown','wheel','touchstart','resize','pagehide','hashchange','visibilitychange'])
      window.addEventListener(type,cancel,{signal:stop.signal,capture:true,passive:true});
    const locate=()=>{
      if(stop.signal.aborted)return;
      if(!title.isConnected||document.hidden||workspaceState.access?.restricted||hint.key!==visitKey()||
          document.querySelector('dialog[open]')||
          (document.activeElement!==document.body&&document.activeElement!==restored))return cancel();
      // The cell is read lazily. Bring it into view before resolving the
      // original version, and fall back to the title if the record changed.
      const record=cell?.querySelector('.v-record-link');
      const source=record&&record.hash===hint.record&&record.dataset.vStamp===hint.stamp?record:title;
      const recentItem=source.closest('.v-recent-item');
      if(recentItem?.classList.contains('v-recent-offscreen'))
        syncRecentRail?.({allowShrink:false,revealItem:recentItem});
      const box=(busy(cell)&&hint.record?cell:source).getBoundingClientRect();
      const vh=Math.min(innerHeight,globalThis.visualViewport?.height||innerHeight);
      const y=Math.max(60,Math.min(hint.top,vh-box.height-8));
      window.scrollBy({top:box.top-y,behavior:'instant'});
      syncDirectorySticky?.();
      const {safeTop,safeBottom}=safeBounds(root);
      const settled=(busy(cell)&&hint.record?cell:source).getBoundingClientRect();
      if(settled.top<safeTop){
        window.scrollBy({top:settled.top-safeTop,behavior:'instant'});
        syncDirectorySticky?.();
      }else if(settled.bottom>safeBottom){
        const delta=settled.height<=safeBottom-safeTop?settled.bottom-safeBottom:settled.top-safeTop;
        if(delta){window.scrollBy({top:delta,behavior:'instant'});syncDirectorySticky?.();}
      }
      const grid=source.closest('.v-recent-grid');
      if(grid){
        const gr=grid.getBoundingClientRect(),cr=source.getBoundingClientRect();
        if(cr.left<gr.left)grid.scrollLeft+=cr.left-gr.left;
        else if(cr.right>gr.right)grid.scrollLeft+=cr.right-gr.right;
        syncRecentRail?.({allowShrink:true,revealItem:recentItem});
      }
      if(source!==restored)source.focus({preventScroll:true});
      restored=source;
      if(!busy(cell)&&!busy(panel))cancel();
    };
    // The hash router resets the viewport immediately after rendering.
    requestAnimationFrame(locate);
    for(const node of [cell,panel])if(node)observer.observe(node,{attributeFilter:['aria-busy']});
  }
  function focusListReturn({rowId,startUser,startVisit,preferToday=false}={}){
    activeListReturnCancel?.();
    const root=$('#project-space');
    const valid=()=>!document.hidden&&typeof projectFeedback==='function'&&projectFeedback()&&
      isListRoute(window.location.hash)&&
      (!startUser||userKey()===startUser)&&(!startVisit||visitKey()===startVisit)&&
      !workspaceState?.access?.restricted&&!document.querySelector('dialog[open]')&&
      Boolean(root&&root.isConnected&&!root.hidden);
    if(!valid())return false;
    const savedHint=directoryReturn||directoryRestoreActive?.hint||null;
    const rid=rowId==null||rowId===''?'':String(rowId);
    const isRecentReturn=Boolean(!preferToday&&savedHint&&savedHint.key===visitKey()&&
      savedHint.kind==='recent'&&(!rid||savedHint.id===rid));
    let autoFocused=null,autoFocusedInToday=false,focusing=false,done=false,rafId=0,observing=false;
    const focusFree=()=>{
      const ae=document.activeElement;
      return !ae||ae===document.body||ae===document.documentElement||!ae.isConnected||
        (Boolean(autoFocused)&&ae===autoFocused);
    };
    if(!focusFree())return false;
    cancelDirectoryRestore();
    directoryReturn=null;
    const usable=el=>Boolean(el&&el.isConnected&&!el.disabled&&!el.hidden&&
      !el.closest('[hidden],[inert]')&&el.getClientRects().length>0);
    const firstUsable=list=>list.find(usable)||null;
    const todayPanel=()=>root.querySelector('[data-vt]:not([hidden])');
    const todayRow=()=>{
      if(!rid)return null;
      const panel=todayPanel();
      if(!panel)return null;
      const art=[...panel.querySelectorAll('article[data-vt-row]')].find(a=>a.dataset.vtRow===rid);
      if(!art)return null;
      return firstUsable([
        art.querySelector('.vt-primary'),
        art.querySelector('.vt-title'),
        ...art.querySelectorAll('a[href],button')
      ]);
    };
    const dirRow=()=>{
      if(!rid)return null;
      const dir=root.querySelector('#project-directory');
      if(!dir)return null;
      const rec=[...dir.querySelectorAll('[data-v-record]')].find(n=>n.dataset.vRecord===rid);
      const rowEl=rec?.closest('.v-table-row');
      if(!rowEl)return null;
      return firstUsable([
        rowEl.querySelector('.v-name'),
        ...rowEl.querySelectorAll('a[href],button')
      ]);
    };
    const recentRow=()=>{
      if(!rid)return null;
      const item=[...root.querySelectorAll('.v-resume .v-recent-grid [data-v-recent-id]')].find(n=>n.dataset.vRecentId===rid);
      if(!item)return null;
      return firstUsable([item.querySelector('.v-recent')]);
    };
    const todayFallback=()=>{
      const panel=todayPanel();
      if(!panel)return null;
      return firstUsable([
        ...panel.querySelectorAll('.vt-item .vt-primary'),
        ...panel.querySelectorAll('.vt-item .vt-title'),
        panel.querySelector('[data-vt-act^="tab-"][aria-pressed="true"]'),
        panel.querySelector('#today-workbench-title')
      ]);
    };
    const dirItemsFallback=()=>{
      const dir=root.querySelector('#project-directory');
      if(!dir)return null;
      return firstUsable([
        ...dir.querySelectorAll('.v-table-row .v-name'),
        dir.querySelector('.v-search input[type=search]'),
        dir.querySelector('[data-v-scope][aria-pressed="true"]')
      ]);
    };
    const headToolsFallback=()=>firstUsable([
      ...root.querySelectorAll('.vd-tools button, .vd-tools a'),
      root.querySelector('#project-directory')
    ]);
    const recentFallback=()=>firstUsable([
      ...root.querySelectorAll('.v-resume .v-recent-grid .v-recent'),
      root.querySelector('.v-resume [data-v2="recent"]')
    ]);
    const fallback=()=>preferToday?
      (todayFallback()||dirItemsFallback()||headToolsFallback()):
      isRecentReturn?
      (recentFallback()||dirItemsFallback()||todayFallback()||headToolsFallback()):
      (dirItemsFallback()||todayFallback()||headToolsFallback());
    const priorityTarget=()=>preferToday?todayRow():
      isRecentReturn?(recentRow()||dirRow()||todayRow()):
      (dirRow()||todayRow()||recentRow());
    const finalTarget=()=>preferToday?(todayRow()||dirRow()||recentRow()||fallback()):
      isRecentReturn?(recentRow()||dirRow()||todayRow()||fallback()):
      (dirRow()||todayRow()||recentRow()||fallback());
    const interimTarget=()=>{
      const panel=todayPanel();
      if(preferToday&&panel){
        const hit=firstUsable([
          panel.querySelector('[data-vt-act^="tab-"][aria-pressed="true"]'),
          panel.querySelector('#today-workbench-title'),
          ...panel.querySelectorAll('.vt-item .vt-primary'),
          ...panel.querySelectorAll('.vt-item .vt-title')
        ]);
        if(hit)return hit;
      }
      return (isRecentReturn?recentRow():null)||dirRow()||recentRow()||fallback();
    };
    const ctrl=new AbortController(),ws=ctrl.signal;
    let observer=null;
    const cleanup=()=>{
      if(done)return;
      done=true;
      observing=false;
      if(rafId){cancelAnimationFrame(rafId);rafId=0;}
      observer?.disconnect();observer=null;
      ctrl.abort();
      if(activeListReturnCancel===cleanup)activeListReturnCancel=null;
    };
    activeListReturnCancel=cleanup;
    const scheduleVerify=chosen=>{
      if(rafId)cancelAnimationFrame(rafId);
      rafId=requestAnimationFrame(()=>{
        rafId=0;
        if(done)return;
        if(valid()&&document.activeElement===chosen)revealFocused(root,chosen);
        if(!observing)cleanup();
      });
    };
    const applyFocus=el=>{
      if(!usable(el))return false;
      focusing=true;
      try{el.focus({preventScroll:true});}
      finally{focusing=false;}
      if(document.activeElement!==el)return false;
      autoFocused=el;
      const todayEl=root.querySelector('[data-vt]');
      autoFocusedInToday=Boolean(todayEl&&todayEl.contains(el));
      revealFocused(root,el);
      return true;
    };
    document.addEventListener('pointerdown',cleanup,{capture:true,signal:ws});
    document.addEventListener('keydown',cleanup,{capture:true,signal:ws});
    document.addEventListener('focusin',e=>{
      if(focusing||e.target===autoFocused)return;
      const todayEl=root.querySelector('[data-vt]');
      if(observing&&autoFocusedInToday&&autoFocused&&!autoFocused.isConnected&&
          todayEl&&e.target instanceof Node&&todayEl.contains(e.target)){
        autoFocused=e.target;
        return;
      }
      cleanup();
    },{capture:true,signal:ws});
    window.addEventListener('hashchange',cleanup,{signal:ws});
    window.addEventListener('pagehide',cleanup,{signal:ws});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)cleanup();},{signal:ws});
    directoryNavAbort?.signal.addEventListener('abort',cleanup,{once:true,signal:ws});

    const today=root.querySelector('[data-vt]');
    const todayBusy=Boolean(today&&today.getAttribute('aria-busy')==='true');
    const direct=priorityTarget();
    if(direct&&!todayBusy){
      if(applyFocus(direct))scheduleVerify(direct);
      else cleanup();
      return document.activeElement===direct;
    }
    if(todayBusy){
      const initial=direct||interimTarget();
      const lockedExternal=Boolean(direct&&!preferToday&&!(today&&today.contains(direct)));
      if(initial)applyFocus(initial);
      observing=true;
      const onMutate=()=>{
        if(done)return;
        if(!valid()){cleanup();return;}
        const stillBusy=Boolean(today.isConnected&&today.getAttribute('aria-busy')==='true');
        if(lockedExternal){
          if(!stillBusy){
            observing=false;
            observer?.disconnect();observer=null;
            if(document.activeElement===autoFocused&&usable(autoFocused)){
              revealFocused(root,autoFocused);
              scheduleVerify(autoFocused);
            }else if(focusFree()){
              const chosen=finalTarget();
              if(chosen&&applyFocus(chosen))scheduleVerify(chosen);
              else cleanup();
            }else cleanup();
          }
          return;
        }
        if(!focusFree()){cleanup();return;}
        const foundToday=todayRow();
        if(!stillBusy){
          observing=false;
          observer?.disconnect();observer=null;
          const chosen=finalTarget();
          if(chosen&&chosen===document.activeElement){
            revealFocused(root,chosen);
            scheduleVerify(chosen);
          }else if(chosen&&applyFocus(chosen)){
            scheduleVerify(chosen);
          }else cleanup();
          return;
        }
        if(foundToday&&foundToday!==document.activeElement){
          applyFocus(foundToday);
          return;
        }
        if(!document.activeElement||document.activeElement===document.body||document.activeElement===document.documentElement||
            (autoFocused&&!autoFocused.isConnected)){
          const keep=foundToday||interimTarget();
          if(keep)applyFocus(keep);
        }
      };
      observer=new MutationObserver(onMutate);
      observer.observe(today,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-busy','hidden']});
      observer.observe(root,{attributes:true,attributeFilter:['hidden']});
      if(autoFocused)scheduleVerify(autoFocused);
      return Boolean(autoFocused&&document.activeElement===autoFocused);
    }
    const chosen=finalTarget();
    if(chosen&&applyFocus(chosen)){
      scheduleVerify(chosen);
      return true;
    }
    cleanup();
    return false;
  }
  const itemsOf=r=>projectProgress.one(r);
  function next(item,full=false){
    if(!item)return '<span class="v-dim">暂无后续安排</span>';
    const today=reportToday(),when=item.date===today?'今天':item.date;
    const memory=full&&item.feedback?.sourceMemory;
    const origin=item.feedback?.sourceDoc,doc=full&&origin&&ProjectWriter.docs(active).find(d=>d.id===origin.id);
    const raw=item.text||item.label||'',text=item.label==='排期'&&when==='今天'?raw.replace(/^今日/,''):raw;
    return '<span class="v-next">'+(when?'<time class="'+(item.date<=today?'v-due':'')+'">'+esc(item.date<today?'逾期 · '+when:when)+'</time>':'')+
      '<span>'+esc([assignmentDisplay(item.owner)||item.owner,text].filter(Boolean).join(' · '))+
      (memory?'<br>'+link(path(active,'memory',memory.id,memory.version),'项目记忆 · v'+Number(memory.version)):'')+
      (doc?'<br>'+link(path(active,'docs',doc.id,origin.version),esc(doc.title)+' · v'+Number(origin.version)+(doc.version!==origin.version?'（已更新）':'')):'')+'</span></span>'+(full?projectProgress.follow(item,active):'');
  }
  function directory(){
    if(directoryKey!==userKey()){directoryKey=userKey();scope='进行中';q='';}
    ensureExpandedScope();
    const current=projectProgress.list(rows,feedbackRecords(),reportToday());

    const cards=shortcuts(3,'bar');
    const filters=['进行中','待处理','已结束','已归档','全部'];
    const writable=canCreate();
    const hasToday=!workspaceState.access?.publicReadOnly&&!workspaceState.access?.restricted&&Boolean(globalThis.ProjectToday);
    const briefLink=globalThis.ProjectBrief?.link()||'',attentionLink=ProjectAttention.link();
    const secondaryTools=briefLink+attentionLink+btn('pool',icon('calendar')+' 需求池与排期');
    const singleTool=!writable&&!briefLink&&!attentionLink;
    const summary=workspaceState.access?.publicReadOnly?'<span class="v-badge">只读</span>':
      '<div class="vd-sub-row"><p>在办 '+current.length+' 项 · 今日及逾期 '+current.filter(c=>c.due).length+' 项</p>'+
      (hasToday?'<button type="button" class="vd-jump-dir" data-vd-jump="dir" aria-label="查目录，跳转到项目目录">查目录 <span aria-hidden="true">↓</span></button>':'')+'</div>';
    const header='<div class="v-line v-lead vd-lead'+(singleTool?' vd-lead-compact':'')+'"><div class="vd-head-main"><h1>项目空间</h1>'+summary+'</div>'+
      '<div class="v-tools vd-tools"><div class="vd-nav-tools">'+secondaryTools+'</div>'+(writable?btn('create',icon('plus')+' 新建项目','primary'):'')+'</div></div>';
    const sticky='<div class="vd-sticky-slot" data-vd-sticky-slot><div class="vd-sticky-bar" data-vd-sticky-bar role="region" aria-label="快速跳转" hidden>'+
      (hasToday?'<button type="button" class="vd-jump-btn vd-jump-today" data-vd-jump="today" aria-label="回今日，返回今日工作台" hidden><span aria-hidden="true">↑</span> 回今日<span class="vd-jump-badge" data-vd-sel-badge hidden></span></button>':'')+
      '<button type="button" class="vd-jump-btn vd-jump-search" data-vd-jump="search" aria-label="搜目录，跳转到目录搜索" hidden><span aria-hidden="true">↑</span> 搜目录</button></div></div>';
    return header+(globalThis.ProjectToday?.slot()||'')+sticky+(cards?'<nav class="v-resume vd-resume" aria-label="最近打开"><button type="button" aria-haspopup="dialog" class="v-link" data-v2="recent">最近打开'+
      icon('down')+'</button><div class="v-recent-grid">'+cards+'</div></nav>':'')+
      '<section id="project-directory" class="v-card v-list vd-directory" aria-label="项目目录" tabindex="-1"><div class="v-line vd-dir-bar"><div class="vd-dir-left"><div class="vd-dir-head"><h2>项目目录</h2>'+
      (hasToday?'<button type="button" class="vd-jump-btn vd-dir-today" data-vd-jump="today" aria-label="回今日，返回今日工作台"><span aria-hidden="true">↑</span> 回今日<span class="vd-jump-badge" data-vd-sel-badge hidden></span></button>':'')+
      '</div><div class="v-scopes" role="group" aria-label="项目状态范围">'+filters.map(s=>'<button type="button" data-v-scope="'+esc(s)+'" aria-pressed="'+(scope===s)+'">'+esc(s)+'</button>').join('')+
      '</div></div><label class="v-search">'+icon('search')+'<input type="search" placeholder="项目、编号、负责人" aria-label="搜索项目" value="'+esc(q)+'"></label></div><div data-v-results></div></section>';
  }
  function recordCell(row,note,issue,feedback){
    if(issue)return '<button class="v-link" '+(issue==='changed'?'data-v-recheck':'data-v-retry')+'="'+row.id+'" type="button">'+
      (issue==='changed'?'重新核对':'读取失败 · 重试')+'</button>';
    const record=ProjectRecent.latest(row,{note,feedback,docs:ProjectWriter.docs(row),refs:demandReferences(row)});
    if(!record)return '<small>暂无记录</small>';
    const {label,stamp,source}=record,version=source.version?' · v'+source.version:'';
    const title=['查看'+label+version,stamp.slice(0,16)+(stamp.length>10?' 北京时间':''),'AD-'+row.id].join(' · ');
    // Several project updates can point to the same history route.
    return '<a class="v-record-link" href="'+esc(FlowEvidence.href(row,source))+'" data-v-stamp="'+Number(record.ms)+'" title="'+esc(title)+'" aria-label="'+esc(title)+'">'+
      '<span>'+esc(label)+' <span aria-hidden="true">›</span></span><time>'+esc(ProjectRecent.display(stamp,reportToday()))+'</time></a>';
  }
  function results(){
    const target=$('#project-space [data-v-results]');if(!target)return;
    const feedback=feedbackRecords(),byRow=new Map();
    for(const f of feedback){
      if(!byRow.has(f.demandId))byRow.set(f.demandId,[]);
      byRow.get(f.demandId).push(f);
    }
    const current=projectProgress.list(rows,feedback,reportToday()),map=new Map(current.map(c=>[c.row.id,c]));
    const data=scope==='待处理'?current.filter(c=>c.due).map(c=>c.row):scope==='进行中'?current.map(c=>c.row):
      rows.filter(r=>scope==='全部'||(scope==='已归档'?r.archived:!r.archived&&r.state==='已结束'));
    const keyword=q.trim().toLowerCase();
    const matches=r=>['AD-'+r.id,r.title,demandOwnerText(r)].join(' ').toLowerCase().includes(keyword);
    const selected=keyword?data.filter(matches):data;
    // Only search the authorized rows that are already loaded. Keep the
    // selected scope until the reader explicitly widens the search.
    const elsewhere=keyword&&!selected.length&&scope!=='全部'?rows.filter(matches).length:0;
    ensureExpandedScope();
    target.innerHTML=selected.length?'<div class="v-table-head"><span>项目 / 优先级</span><span>状态</span><span>负责人</span><span>下一步</span><span title="按保存或收录时间，点击查看原记录">最近记录</span></div>'+
      selected.map(r=>{
        const rid=String(r.id),code='AD-'+rid,expanded=expandedDir.has(rid),titleId='v-dir-title-'+rid;
        return '<div class="v-table-row"><div class="v-name-cell'+(expanded?' v-title-expanded':'')+'" data-v-title-zone="dir" data-v-dir-id="'+esc(rid)+'">'+
          link(path(r),'<strong id="'+esc(titleId)+'">'+esc(r.title)+'</strong><small><span class="vd-code">'+code+'</span> · '+esc(r.priority)+' · '+esc(r.cat)+'</small>','v-name')+
          titleToggle(titleId,code,expanded)+'</div>'+
          '<div>'+status(r)+'</div><span class="v-owner">'+esc(demandOwnerText(r))+'</span><div class="v-step">'+next(map.get(r.id)?.lead)+
          '<span data-memory-row="'+r.id+'"></span></div><div class="v-record" data-v-record="'+r.id+'" aria-busy="true"></div></div>';
      }).join(''):
      elsewhere?'<div class="v-empty vd-empty"><span class="vd-empty-icon" aria-hidden="true">'+icon('search')+'</span><strong>「'+esc(scope)+'」中没有匹配的项目</strong><p role="status">其他范围有 '+elsewhere+' 项匹配</p><div class="vd-empty-actions">'+
        btn('all-matches','查看全部匹配')+btn('clear-search','清空搜索')+'</div></div>':
      keyword?'<div class="v-empty vd-empty"><span class="vd-empty-icon" aria-hidden="true">'+icon('search')+'</span><strong>当前没有匹配的项目</strong><p role="status">换个关键词试试</p><div class="vd-empty-actions">'+
        btn('clear-search','清空搜索')+'</div></div>':
      empty('当前没有匹配的项目',scope==='待处理'?'今天没有到期的跟进或排期。':'可以切换范围查看其他项目。');
    syncTitleToggles(target.closest('#project-space')||target);
    syncRecentRail?.({allowShrink:true});
    restoreDirectory(target);
    const rendered=new WeakMap();
    MemoryPanel.directory(target,selected,(node,row,note,issue)=>{
      const cell=node.closest('.v-table-row').querySelector('.v-record');
      const pending=note===undefined&&!issue;
      const html=pending?'':recordCell(row,note,issue,byRow.get(row.id));
      if(rendered.get(cell)!==html){cell.innerHTML=html;rendered.set(cell,html);}
      cell.setAttribute('aria-busy',String(pending));
    },Boolean(keyword)&&selected.length===1);
  }
  function projectHeader(row,page){
    const tools=globalThis.ProjectInbox?.launch(row)||'';
    const origin=globalThis.__flowOriginReturn;
    const originBtn=origin&&origin.rowId===row.id&&origin.userKey===userKey()?
      '<span>·</span><button type="button" class="v-link v-origin-back" data-v2="origin-back">返回'+(origin.nav==='首页'?'全局概览':'需求池')+'</button>':'';
    const crumb='<div class="v-crumb">'+link('#projects',icon('left')+' 项目空间')+'<span>/</span><label>AD-'+row.id+icon('down')+
      '<select data-v-switch aria-label="切换项目">'+rows.map(r=>'<option value="'+r.id+'" '+(r.id===row.id?'selected':'')+'>'+esc('AD-'+r.id+' · '+r.title)+'</option>').join('')+'</select></label>'+originBtn+'</div>';
    const scheduleText=[row.planStart,row.planEnd].filter(Boolean).join(' 至 '),expWindow=[row.expStart,row.expEnd].filter(Boolean).join(' 至 ');
    const scheduleChip=scheduleText?'<span>排期 '+esc(scheduleText)+'</span>':expWindow?'<span>观察期 '+esc(expWindow)+'</span>':'';
    return '<div class="v-heading">'+crumb+'<div class="v-line"><div class="v-title"><h1>'+esc(row.title)+'</h1>'+status(row)+'</div>'+
      '<div class="v-tools">'+tools+(!readOnly(row)?btn('edit',icon('pencil')+' 编辑需求'):'')+'</div></div>'+
      '<div class="v-meta"><span>'+esc(row.priority)+'</span><span>'+esc(row.cat)+'</span><span>负责人 '+esc(demandOwnerText(row))+'</span><span>研发 '+esc((row.engineers||[]).map(assignmentDisplay).join('、')||'待分配')+'</span>'+
      scheduleChip+(row.visibility==='private'?'<span>仅自己可见</span>':'')+'</div></div>'+
      '<nav class="v-tabs" aria-label="项目导航">'+Object.entries(sections).map(([key,name])=>
        '<a href="'+path(row,key)+'" aria-label="'+name+'" '+(key===page?'aria-current="page"':'')+'><span>'+name+'</span>'+
        '<span class="v-compact">'+compact[key]+'</span></a>').join('')+'</nav>';
  }
  function latest(row,refs){
    const stage=activeSegment(row),ref=refs.filter(r=>r.lines?.length).sort((a,b)=>b.at.localeCompare(a.at))[0];
    const decision=stage.experimentDecisions?.at(-1);
    const text=stage.conclusion||decision?.outcome;
    if(text)return '<p>'+esc(text)+'</p><small>第 '+stage.number+' 段 · 人工记录</small>';
    if(ref)return '<small>已引用快照 · 第 '+ref.segment+' 段 · '+esc(ref.date)+'</small><p class="v-trim">'+esc(referenceText(ref))+'</p>'+
      '<a class="v-link" data-open-reference href="'+esc(referenceLink(row,ref))+'">核对原始口径</a>';
    return '<p class="v-dim">还没有人工结论或报告引用。</p>';
  }
  function experiment(row,analysis=false){
    const linked=hasLinkedExperiment(row),stage=activeSegment(row);
    const report=linked&&!row.archived?'<button class="v-link" data-experiment-link="'+row.id+'" data-run="'+stage.number+'">查看完整报告</button>':'';
    const exploreShortcut=analysis&&linked&&Boolean(globalThis.ProjectWriter?.explorerSlot?.(row))?btn('open-explorer','联动筛选与周报'):'';
    const write=analysis&&linked&&!readOnly(row)?btn('analysis',icon('pencil')+' 写实验分析'):'';
    const contextBar=analysis&&linked?(()=>{
      const armList=typeof knownArms==='function'?knownArms(stage):(stage.experimentArms||[]);
      const shares=armList.map(a=>a.share!==null&&a.share!==undefined&&a.share!==''&&Number.isFinite(Number(a.share))?Number(a.share):null);
      const arms=armList.map((a,idx)=>{
        const s=shares[idx];
        const roleLabel=a.role==='control'?'对照 ':'实验 ';
        const name=a.name||(a.role==='control'?'对照组':'实验组');
        const sid=a.sid||'待分配';
        const shareText=s!==null?'计划 '+s+'%':'计划未填';
        return roleLabel+name+'（'+sid+' · '+shareText+'）';
      }).join(' / ');
      const splitNote=!armList.length?'':
        shares.some(s=>s===null)?' · 计划分流未知（不代表实际入组）':
        (new Set(shares).size>1||shares.some(s=>s<=0))?' · 不等分流（计划比例不代表实际入组）':
        ' · 计划分流不代表实际入组';
      const activeDocs=(globalThis.ProjectWriter?.docs?.(row)||[]).filter(d=>!d.archived);
      const planDoc=activeDocs.find(d=>d.kind==='方案')||activeDocs[0];
      const extPrd=typeof safeHttpUrl==='function'?safeHttpUrl(row.prdUrl):'';
      const docLinks=[
        planDoc?link(path(row,'docs',planDoc.id),'查看方案 · '+esc(planDoc.title)+' v'+planDoc.version):'',
        extPrd?'<a class="v-link" href="'+esc(extPrd)+'" target="_blank" rel="noopener noreferrer">外部 PRD ↗</a>':''
      ].filter(Boolean).join('');
      return (arms||docLinks)?'<div class="v-exp-context">'+(arms?'<small class="v-exp-arms">分组配置：'+esc(arms+splitNote)+'</small>':'')+(docLinks?'<div class="v-tools">'+docLinks+'</div>':'')+'</div>':'';
    })():'';
    return '<section class="v-card v-data" data-v-result-for="'+row.id+'">'+heading('实验表现','<div class="v-tools">'+report+exploreShortcut+write+'</div>')+
      (linked?'<div class="v-meta"><span>第 '+stage.number+' 段</span>'+(stage.start?'<span>SID 切换 '+esc(stage.start)+'</span>':'')+'<span>主指标 '+esc(demandProfile(row).metricLabel)+'</span><span>'+esc(demandPlacementLabel(row))+'</span></div>'+
        contextBar+poolExperimentResult(row,currentExperimentReadouts(row),companyId,true)+(!analysis?'<div data-va-waiting hidden></div>':'')+(demoMode?demoRefillButton(row,stage):''):
        empty('尚未关联实验','可以先写方案或记录跟进，准备好后再配置实验。'))+'</section>';
  }
  function overview(row,info){
    const copy=projectProgress.canCopy(row)?'<button class="v-link" aria-label="复制项目摘要" data-copy-project="'+row.id+'">复制<span>项目</span>摘要</button>':'';
    const feedback=!readOnly(row)&&row.visibility!=='private'&&row.state!=='已结束'?
      '<button class="v-link" data-feedback-new="'+row.id+'">记录跟进</button>':'';
    const actions='<div class="v-tools"><a class="v-link" data-v-reading href="'+path(row,'history','since')+'"'+
      (ProjectReading.read(row)?'':' hidden')+'>上次阅读后</a>'+feedback+copy+'</div>';
    const upcoming='<section class="v-card v-priority">'+heading(icon('flag')+' 项目简报',actions)+
      (copy?'<div data-v-copy-status hidden role="status"></div>':'')+
      '<div class="vm-next"><b>下一步</b>'+next(info.lead,true)+'</div>'+
      (info.recorded.length>1?link(path(row,'follow'),'查看全部 '+info.recorded.length+' 项跟进'):'')+
      '<div data-memory-brief></div>'+
      '<button hidden class="v-visit" data-v-visit data-memory="question" data-question="上次打开后有哪些变化？">'+
        '<b>上次打开后</b><span></span>'+icon('right')+'</button></section>';
    return ProjectAttention.slot(row)+'<div class="v-columns"><div class="v-stack">'+upcoming+
      experiment(row)+'<section class="v-card">'+heading('结论与引用',link(path(row,'follow'),'查看记录'))+latest(row,info.refs)+'</section>'+
      '<section class="v-card v-saves">'+heading('最近记录 <small>按保存时间</small>',
        '<div class="v-tools"><button class="v-link" data-memory="question" data-question="本周有哪些进展？">本周回顾</button>'+
        link(path(row,'history'),'项目脉络')+'</div>')+
      '<div data-v-feed aria-busy="true"><small>正在核对最近记录…</small></div></section></div>'+
      '<div class="v-stack vm-side">'+MemoryPanel.compose(row)+
      '<section class="v-card" data-vw-project="'+row.id+'">'+heading('项目文档',link(path(row,'docs'),'全部文档'))+
      ProjectWriter.recent(row,true)+'<div data-vw-review></div></section>'+
      '<section class="v-card">'+heading('项目概述')+
      '<p class="v-copy">'+esc(row.demandSummary||row.desc||'暂无需求概述')+'</p><dl class="v-facts">'+
      [['目标',row.metric||'未填写'],['研发排期',[row.planStart,row.planEnd].filter(Boolean).join(' 至 ')||'待排期'],['更新于',stamp(row.updated)]].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl></section></div></div>';
  }
  function body(row,page,id,version){
    if(page==='memory')return MemoryPanel.page(row);
    if(page==='docs')return ProjectWriter.render(row,id,readOnly(row),version);
    if(page==='history')return ProjectStory.view(row,id);
    const info=itemsOf(row);
    if(page==='follow')return '<div class="v-stack"><section class="v-card">'+heading('跟进与安排')+
      ([...info.recorded,info.plan].filter(Boolean).map(t=>{
        const key=t.feedback?'f-'+t.feedback.id:t.ref?'r-'+t.ref.id:'';
        return '<div class="v-task" data-v-task="'+esc(key)+'">'+next(t,true)+'</div>';
      }).join('')||empty('暂无待跟进事项'))+
      '</section><section class="v-card">'+heading('实验结论与引用')+(projectProgress.evidence(row,info.refs,ProjectProof.slot).replace('<details ','<details open ')||latest(row,info.refs))+
      '</section>'+(globalThis.ProjectCorrections?.slot(row)||'')+(globalThis.ProjectLineage?.slot(row)||'')+'<section class="v-card">'+feedbackLinked(row,info.recorded)+'</section></div>';
    if(page==='experiments')return '<div class="v-stack">'+experiment(row,true)+(globalThis.ProjectWriter?.explorerSlot?.(row)||'')+(globalThis.ProjectBrief?.slot(row)||'')+'<div class="request-detail">'+demandExperimentSummary(row,true)+'</div>'+
      (hasLinkedExperiment(row)?'<section class="v-card">'+heading('分段记录')+allSegments(row).map(stage=>'<div class="v-stage"><div><strong>第 '+stage.number+' 段 · '+(stage.closed?'已封存':'当前')+'</strong>'+
        '<p>'+esc([stage.start&&'切换日 '+stage.start,stage.closed&&'封存日 '+stage.closed,stage.switchReason||stage.sidChangeReason].filter(Boolean).join(' · '))+'</p>'+
        '<small>'+esc((stage.experimentArms||[]).map(a=>a.name+' · '+a.sid).join(' / '))+'</small></div>'+
        (row.archived||!stage.closed?'':'<button class="outline" data-experiment-link="'+row.id+'" data-run="'+stage.number+'">分析本段</button>')+'</div>').join('')+'</section>':'')+'</div>';
    return overview(row,info);
  }
  function locateTask(root,key){
    if(!/^[fr]-[a-zA-Z0-9_-]{1,78}$/.test(key))return;
    const id=key.slice(2);
    // Restrict fallback lookup to records already rendered for this project.
    // A completed task can still be opened from the original brief.
    const target=root.querySelector('[data-v-task="'+key+'"]')||(key[0]==='f'?
      root.querySelector('.feedback-linked [data-feedback-id="'+id+'"]'):
      root.querySelector('.pp-evidence [data-v-review="'+id+'"]'));
    if(!target){toast('这条跟进已移除或当前不可见。');return;}
    target.classList.add('v-matched');
    if(!target.matches('button'))target.tabIndex=-1;
    requestAnimationFrame(()=>{
      if(!target.isConnected)return;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'center',behavior:'instant'});
    });
  }
  // Only used after an explicit "refresh and recheck" on a stale answer.
  // Keep the original project open. Don't swap data under a different page,
  // an editor, an in-flight save or a different account.
  async function reload(row,active,retry){
    const start=workspaceState,revision=start.revision,key=userKey(),hash=location.hash;
    const project=route(hash||'#projects');
    const editing=()=>!!document.querySelector('.vw-editor,.vm-dialog[open],#detail[open]');
    if(!project||editing())throw Error('请先保存编辑，再从项目空间重新查阅。');
    if(!active()||!rows.includes(row))return false;
    const fresh=demoMode?null:await workspaceRequest('GET',undefined,start.projection==='reporting'?'reporting':'work');
    if(!active()||hash!==location.hash||key!==userKey())return false;
    if(start!==workspaceState||revision!==start.revision||databaseBusy||editing())
      throw Error('工作台刚有修改，请稍后重试。');
    if(fresh){
      if(fresh.access?.restricted||fresh.access?.publicReadOnly!==start.access?.publicReadOnly||
          fresh.access?.preferenceOwner!==start.access?.preferenceOwner||
          fresh.access?.managementRole!==start.access?.managementRole){
        clearTransient();
        throw Error('登录身份或权限有变化，请刷新工作台。');
      }
      workspaceState=fresh;
      if(browserReportStorage())restoreBrowserReportSnapshots();
      updateRowsFromDatabase();
    }
    renderPage(String(row.id)===project[1]?retry:null);
    return true;
  }
  function renderPage(retry){
    const match=route(window.location.hash||'#projects'),root=$('#project-space');
    cancelDirectoryRestore();
    activeListReturnCancel?.();
    directoryNavAbort?.abort();directoryNavAbort=null;
    const key=visitKey(),scopeChanged=lastVisitKey!==null&&lastVisitKey!==key;
    lastVisitKey=key;
    if(workspaceState?.access?.restricted){
      active=null;
      expandedKey=null;expandedDir.clear();expandedRecent.clear();
      clearTransient({stopModules:true});
      root?.replaceChildren();
      return;
    }
    if(scopeChanged||workspaceState?.access?.publicReadOnly){
      expandedKey=null;expandedDir.clear();expandedRecent.clear();
      clearTransient();
    }
    if(!match||!root){
      active=null;
      clearTransient();
      return;
    }
    watchWorkspace(root);
    updateTopOffset(root);
    const [,id,page='overview',docId,version,selection]=match;
    if(page==='morning'||page==='attention')directoryReturn=null;
    else if(directoryReturn&&(directoryReturn.key!==key||
        (id?id!==directoryReturn.id:(!root.querySelector('.v-crumb')&&!directoryReturn.deferred))))directoryReturn=null;
    active=id?rows.find(r=>r.id===+id):null;
    const isQuestionTarget=Boolean(active&&page==='experiments'&&safeRecentDoc('experiments',docId)?.startsWith('q-'));
    if(!isQuestionTarget)globalThis.ProjectBrief?.clearPin?.();
    if(page!=='attention')globalThis.ProjectAttention?.clearTodayEntry?.();
    globalThis.ProjectMaterials?.unmount();globalThis.ProjectCorrections?.stop();
    MemoryPanel.unmount();ProjectSync.connect();
    ProjectVisit.enter(active);
    if(page==='morning')return ProjectBrief.board(root);
    if(page==='attention')return ProjectAttention.board(root);
    if(active)recent(active,page,docId,Number(version)||null);
    root.innerHTML=!id?directory():!active?empty('项目不存在或不可见')+link('#projects','返回项目空间'):
      projectHeader(active,page)+body(active,page,docId,Number(version)||null);
    if(active&&['docs','overview'].includes(page))globalThis.ProjectMaterials?.mount(root,active);
    if(!id){setupDirectoryJump(root);results();ProjectAttention.directory(root);}
    else if(active&&page==='follow'){globalThis.ProjectLineage?.mount(root,active);globalThis.ProjectCorrections?.mount(root,active,docId);void ProjectProof.mount(root,active);if(docId)locateTask(root,docId);}
    else if(active&&page==='experiments'){globalThis.ProjectBrief?.mount(root,active,docId);globalThis.ProjectWriter?.mountExplorer?.(root,active);}
    else if(active&&page==='history')ProjectStory.mount(root,active,docId,retry?.search);
    else if(active&&page==='docs')ProjectWriter.mount(root,active,docId);
    else if(active&&['overview','memory'].includes(page)){
      if(page==='overview'){
        ProjectAttention.mount(root,active);
        ProjectDocReview.mount(root.querySelector('[data-vw-project]'),active);
      }
      MemoryPanel.mount(root,active,page,docId,Number(version)||null,selection,retry);
    }
  }
  document.addEventListener('click',e=>{
    const source=e.target.closest?.('#project-space [data-v-results] a');
    if(source&&!e.defaultPrevented&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){
      const id=source.closest('.v-table-row')?.querySelector('[data-v-record]')?.dataset.vRecord;
      if(id&&route(source.hash)?.[1]===id)directoryReturn={key:visitKey(),id,kind:'dir',
        record:source.matches('.v-record-link')?source.hash:null,stamp:source.dataset.vStamp,top:source.getBoundingClientRect().top};
      return;
    }
    const recentLink=e.target.closest?.('#project-space .v-resume .v-recent-grid a.v-recent');
    if(recentLink&&!e.defaultPrevented&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){
      rememberRecent(recentLink);
      return;
    }
    const b=e.target.closest?.('#project-space button');
    if(!b||e.defaultPrevented)return;
    if(b.hasAttribute('data-v-title-toggle')){
      toggleTitle(b);
      return;
    }
    if(b.dataset.vdJump){
      jumpDirectory($('#project-space'),b.dataset.vdJump);
      return;
    }
    if(b.dataset.vRecheck){
      const row=rows.find(r=>r.id===Number(b.dataset.vRecheck));
      if(!row)return;
      b.disabled=true;
      void reload(row,()=>b.isConnected).catch(error=>toast(error.message)).finally(()=>{b.disabled=false;});
      return;
    }
    if(b.dataset.v2==='clear-search'){
      q='';
      const input=$('#project-space .v-list .v-search input[type=search]');
      if(input)input.value='';
      results();
      input?.focus({preventScroll:true});
      return;
    }
    if(b.dataset.vScope||b.dataset.v2==='all-matches'){
      scope=b.dataset.vScope||'全部';
      for(const button of $('#project-space').querySelectorAll('[data-v-scope]'))button.setAttribute('aria-pressed',String(button.dataset.vScope===scope));
      results();
      if(b.dataset.v2==='all-matches')$('#project-space .v-table-row .v-name')?.focus();
    }
    if(b.dataset.v2==='origin-back'&&globalThis.__flowOriginReturn){
      window.location.hash=globalThis.__flowOriginReturn.hash;
      return;
    }
    if(b.dataset.v2==='open-explorer'){
      const box=$('#project-space [data-ws-explorer]');
      if(box){
        box.open=true;
        (globalThis.requestAnimationFrame||queueMicrotask)(()=>{
          box.scrollIntoView?.({block:'start',behavior:'instant'});
          box.querySelector('[data-we-chat-input]')?.focus({preventScroll:true});
        });
      }
      return;
    }
    if(b.dataset.v2==='recent')return openRecent(b);
    if(b.dataset.v2==='pool')window.location.hash='#demands';
    if(b.dataset.v2==='refill'&&active&&demoMode&&toggleDemoRefill(active,activeSegment(active))){
      const card=b.closest('[data-v-result-for]'),parent=card.parentElement;
      card.outerHTML=experiment(active,!!card.querySelector('[data-v2="analysis"]'));
      parent.dispatchEvent(new CustomEvent('project-summary-read',{bubbles:true}));
      parent.querySelector('[data-v2="refill"]')?.focus({preventScroll:true});
      toast(demoRefill?'已模拟外部数据补齐，已保存的分析不变':'已还原外部数据演练');
    }
    if(b.dataset.v2==='analysis'&&active&&!readOnly(active)){
      try{ProjectWriter.analyze(active);}catch(error){toast(error.message);}
    }
    if(b.dataset.v2==='create'&&canCreate())form();
    if(b.dataset.v2==='edit'&&active&&!readOnly(active))form(active);
  });
  document.addEventListener('input',e=>{
    if(e.target.matches?.('#project-space .v-list .v-search input[type=search]')){q=e.target.value;results();}
  });
  document.addEventListener('change',e=>{
    if(e.target.matches?.('[data-v-switch]')){
      globalThis.__flowOriginReturn=null;
      const [,,page]=route(window.location.hash);
      window.location.hash=path({id:e.target.value},page||'overview');
    }
  });
  globalThis.addEventListener?.('pagehide',()=>{
    globalThis.__flowOriginReturn=null;
    expandedKey=null;expandedDir.clear();expandedRecent.clear();
    clearTransient();
  });
  globalThis.addEventListener?.('hashchange',()=>{
    const hash=window.location.hash;
    if(hash&&!route(hash))clearTransient();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)clearTransient({keepToday:true});
  });
  return {route,isListRoute,render:renderPage,reload,path,listPath,userKey,visitKey,read,recent,canCreate,returnToToday,revealFocused:revealElement,focusListReturn};
})();
