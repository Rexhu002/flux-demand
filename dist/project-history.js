'use strict';
// No cross-account response cache. A response sent before a project switch or
// a change in the version of the workspace cannot be rendered in the new view.
globalThis.ProjectHistory=(()=>{
  const shared=row=>!!row&&row.visibility!=='private'&&!workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly;
  function open(row){
    const store=FlowMemoryStore.open(row),expected=store.expected;
    const current=()=>shared(row)&&store.current()&&expected===FlowMemoryStore.open(row).expected;
    const changed=()=>Object.assign(Error('项目或权限已变化，请刷新后重试。'),{status:409});
    async function request(view,params={},values){
      if(!current()||!expected||demoMode||values&&row.archived)throw changed();
      const url=new URL('/api/project-memory',location.origin);
      url.search=new URLSearchParams({...params,id:row.id,company:companyId,view});
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...(values?{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...values,demandVersion:expected})}:{})});
      const result=await response.json().catch(()=>null);
      if(!current())throw changed();
      if(!response.ok||!result)throw Object.assign(Error(result?.error||'项目依据暂时无法读取，请重试。'),{status:response.status});
      if(result.version!==expected||!!result.archived!==!!row.archived)throw changed();
      return result;
    }
    return {current,request,expected};
  }
  function simulation(key,initial,edit){
    // Used by the offline walkthrough only. Never shadow a server response.
    if(!demoMode)throw Error('不是模拟空间');
    const name=ProjectSpace.userKey()+'/history/'+key;
    const current=JSON.parse(localStorage.getItem(name)??'null')??initial;
    if(edit)localStorage.setItem(name,JSON.stringify(edit(current)));
    return current;
  }
  const pretty=at=>new Date(Date.parse(at)+8*3600000).toISOString().slice(0,16).replace('T',' ');
  return {open,shared,simulation,pretty};
})();

globalThis.ProjectEditions=(()=>{
  const {open,shared,simulation,pretty}=ProjectHistory;
  const localKey=(row,id)=>'editions/'+row.id+'/'+id;
  function simulate(row,doc,revision,reason='reference'){
    if(!demoMode||!shared(row)||!doc)return;
    const edition=doc.version===revision?doc:doc.previous?.version===revision?doc.previous:null;
    if(!edition)return;
    const {previous,archived,...data}=edition;
    simulation(localKey(row,doc.id),[],list=>list.some(n=>n.revision===revision)?list:
      [{revision,reason,at:new Date().toISOString(),edition:{...data,id:doc.id}},...list].sort((a,b)=>b.revision-a.revision));
  }
  function localReferences(row,docs){
    if(!demoMode||!shared(row))return;
    for(const doc of docs)for(const href of ProjectDocs.localLinks(doc.body)){
      const match=ProjectCitations.reference(row.id,ProjectSpace.route(href));
      if(match?.type==='docs')simulate(row,docs.find(d=>d.id===match.id),match.version);
    }
  }
  async function retained(row,links){
    const missing=[...new Set(links.filter(l=>l.type==='docs').map(l=>l.id+'.'+l.version))].slice(0,30);
    if(!shared(row)||!missing.length)return new Set();
    if(demoMode)return new Set(missing.filter(key=>{
      const [id,revision]=key.split('.');
      return simulation(localKey(row,id),[]).some(n=>n.revision===Number(revision));
    }));
    const {items}=await open(row).request('editions',{match:missing.join(',')});
    return new Set(items);
  }
  function mount(host,row,doc,article,citations){
    if(!doc||!shared(row))return;
    const api=open(row),box=host.querySelector('[data-editions]'),switcher=host.querySelector('[data-open-editions]');
    const active=()=>box?.isConnected&&api.current()&&host.contains(box);
    if(!box||!active())return;
    let page,items=[],sequence=0;
    function render(){
      const href=n=>esc(ProjectSpace.path(row,'docs',doc.id,n));
      const locked=row.archived||doc.archived;
      const current=items.some(n=>n.revision===doc.version);
      const pin=n=>locked?'':'<button type="button" class="v-link" data-pin-edition="'+n+'">固定 v'+n+'</button>';
      box.innerHTML='<div class="vh-line"><strong>留存版本</strong><div class="v-tools">'+
        (current?'<span>当前版已固定</span>':pin(doc.version))+
        (doc.previous&&!items.some(n=>n.revision===doc.previous.version)?pin(doc.previous.version):'')+'</div></div>'+
        '<small>固定或被引用的版本可以长期回查。其余只保留当前和上一版。'+(demoMode?'模拟内容保存在本机。':'')+'</small>'+
        items.map(n=>'<div class="vh-line"><a class="v-link" href="'+href(n.revision)+'">v'+n.revision+
          (n.revision===doc.version?' · 当前版':'')+'</a><small>'+(n.reason==='reference'?'已引用':'已固定')+' · '+esc(pretty(n.at))+'</small></div>').join('')+
        (page?'<button type="button" class="v-link" data-more-editions>更早版本</button>':'');
    }
    // A retained edition is loaded separately from the workspace. Recheck
    // that exact grant without reloading the workspace or replacing an editor.
    const revision=Number(box.dataset.editions);
    const visible=()=>active()&&!document.hidden&&!box.closest('[hidden]');
    let edition,timer,deadline,watching=false;
    function clear(){
      sequence++;clearTimeout(timer);clearTimeout(deadline);
      edition=null;page=null;items=[];box.replaceChildren();box.removeAttribute('aria-busy');
    }
    function unavailable(error){
      clear();
      if(!visible())return;
      const message=error?.disabled?'当前公司已停用版本留存，暂不能查看或下载。':
        error?.status===409?'项目或权限已变化，请刷新后核对。':
        [401,403,404].includes(error?.status)?(revision?'没有保留 v'+revision+' 的正文或已不可见。':'版本留存未开启或已不可见。'):
        '暂时无法核对留存版本。';
      box.innerHTML='<div class="v-empty"><strong>'+esc(message)+'</strong>'+
        (revision?'<p>已摘录的原句可到项目手记回查，当前版本不会替代原文。</p>':'')+
        (error?.status===409?'':'<button type="button" class="v-link">重试</button>')+'</div>';
      const retry=box.querySelector('button');
      if(retry)retry.onclick=()=>void load();
    }
    async function check(n){
      if(demoMode)return;
      const match=doc.id+'.'+n;
      const data=await api.request('editions',{match});
      if(data.enabled!==true||!Array.isArray(data.items)||!data.items.includes(match))
        throw Object.assign(Error(),{status:404,disabled:data.enabled===false});
    }
    async function load({before,pin,mode='open'}={}){
      if(!visible()){clear();return;}
      const turn=++sequence;
      const live=()=>turn===sequence&&visible();
      clearTimeout(timer);clearTimeout(deadline);
      deadline=setTimeout(()=>{if(turn===sequence)unavailable();},12000);
      box.setAttribute('aria-busy','true');
      try{
        if(mode!=='open'){
          await check(edition?.version||items[0].revision);
          if(mode==='download'&&live()&&edition)download(edition);
          return;
        }
        if(revision){
          const data=demoMode?simulation(localKey(row,doc.id),[]).find(n=>n.revision===revision):
            await api.request('editions',{doc:doc.id,revision});
          if(!live())return;
          if(!data?.edition||data.edition.id!==doc.id||data.edition.version!==revision)throw Object.assign(Error(),{status:404});
          ProjectDocs.validate([data.edition]);
          // The body may already have been in transit when the grant changed.
          await check(revision);
          if(!live())return;
          edition=data.edition;
          box.innerHTML='<div class="vw-check"><span>留存于 '+esc(pretty(data.at))+' · 当时的正文</span>'+
            '<button type="button" class="v-link" data-edition-download>下载 v'+revision+'</button></div>'+article(edition);
          const downloadButton=box.querySelector('[data-edition-download]');
          downloadButton.onclick=async()=>{
            downloadButton.disabled=true;downloadButton.textContent='核对权限…';
            await load({mode:'download'});
            downloadButton.disabled=false;downloadButton.textContent='下载 v'+revision;
          };
          void citations();
          return;
        }
        if(pin){
          if(demoMode)simulate(row,doc,pin,'pinned');
          else await api.request('editions',{doc:doc.id},{revision:pin});
          if(!live())return;
          toast('已固定 v'+pin+'，后续修改不会覆盖这一版。');
        }
        const data=demoMode?{enabled:true,items:simulation(localKey(row,doc.id),[])}:
          await api.request('editions',{doc:doc.id,...(before?{before}:{})});
        if(!live())return;
        if(!data.enabled){clear();box.textContent='公司设置未开启长期留存，当前和上一版仍可查看。';return;}
        items=before?[...items,...data.items]:data.items;page=data.next;
        render();
      }catch(e){
        if(turn===sequence)unavailable(e);
      }finally{
        if(turn===sequence){
          clearTimeout(deadline);box.removeAttribute('aria-busy');
          if(!visible())clear();
          else if(!demoMode&&(edition||items.length))timer=setTimeout(()=>void load({mode:'verify'}),60000);
        }
      }
    }
    function start(){
      if(!watching){
        watching=true;
        const ctrl=new AbortController(),opts={signal:ctrl.signal};
        const resume=()=>{
          // A closed drawer or a list with no retained editions carries no
          // version data. Do not retry it on every tab switch.
          if(!revision&&!items.length&&!box.hasAttribute('aria-busy')&&box.hasChildNodes())return;
          clear();if(visible())void load();
        };
        document.addEventListener('visibilitychange',resume,opts);
        window.addEventListener('pagehide',clear,opts);
        window.addEventListener('pageshow',e=>{if(e.persisted)resume();},opts);
        ProjectSync.watch(box,row,()=>{
          if(!visible())clear();
          else if(!demoMode&&(edition||items.length)&&!box.hasAttribute('aria-busy'))void load({mode:'verify'});
        },{resume:false});
        const observer=new MutationObserver(()=>{
          if(!box.isConnected||!host.contains(box)||host.closest('[hidden]')){
            observer.disconnect();ctrl.abort();clear();
          }
        });
        observer.observe(host,{childList:true});
        observer.observe(host.closest('#project-space'),{childList:true,attributes:true,attributeFilter:['hidden']});
      }
      void load();
    }
    if(switcher){
      switcher.onclick=()=>{
        box.hidden=!box.hidden;
        switcher.setAttribute('aria-expanded',String(!box.hidden));
        if(box.hidden)clear();else start();
      };
      box.onclick=e=>{
        if(box.hasAttribute('aria-busy'))return;
        if(e.target.closest('[data-more-editions]'))void load({before:page});
        const pin=e.target.closest('[data-pin-edition]')?.dataset.pinEdition;
        if(pin)void load({pin:Number(pin)});
      };
    }else if(Number.isSafeInteger(revision)&&revision>0)queueMicrotask(()=>{if(active())start();});
  }
  function download(d){
    const url=URL.createObjectURL(new Blob(['# '+d.title+'\n\n'+d.body],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=d.title.replace(/[\\/:*?"<>|]/g,'-')+'-v'+d.version+'.md';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return {mount,localReferences,simulate,retained,download};
})();

// A PRD hyperlink and a short, version-bound read receipt are distinct. No
// browser or model request is made to a document provider on this screen.
globalThis.ProjectMaterials=(()=>{
  let dispose;
  function label(n){
    if(n.status==='summary')return '已读摘要 · '+n.readVersion;
    if(n.status==='expired')return '摘要授权已过期'+(n.readVersion?' · '+n.readVersion:'');
    if(n.status==='stale')return '摘要已过期 · 曾读 '+n.readVersion+'，来源已到 '+n.sourceVersion;
    if(n.status==='unavailable')return '来源暂不可访问';
    return '仅核对版本 · '+n.sourceVersion;
  }
  function metadata(items){
    return items.map(n=>({source:n.source,status:n.status,revision:n.revision,observedAt:n.observedAt,sourceVersion:n.sourceVersion,
      readVersion:n.readVersion,scope:n.scope,generated:n.generated,expiresAt:n.expiresAt}));
  }
  function mount(root,row){
    dispose?.();
    const host=root.querySelector('[data-material-receipts]');
    if(!host||demoMode||!ProjectHistory.shared(row))return;
    // Only links that can receive a receipt from the project API need polling.
    try{
      const url=new URL(row.prdUrl);
      if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return;
    }catch{return;}
    const api=ProjectHistory.open(row);
    let timer,expiry,turn=0,shown='',view=0,items=[],clock=0;
    function clear(){
      clearTimeout(timer);clearTimeout(expiry);turn++;shown='';items=[];host.replaceChildren();host.hidden=true;
    }
    // The app shell stays hidden until its initial render finishes.
    function active(){return host.isConnected&&api.current()&&!document.hidden&&!root.hidden;}
    function schedule(){timer=setTimeout(()=>void read(),60000);}
    // An outstanding refresh or download can stall. The expiration timer
    // must stay armed and remove the excerpt locally without waiting on it.
    function paint(){
      clearTimeout(expiry);
      if(!active()){clear();return;}
      const now=Math.max(Date.now(),clock+performance.now());
      let next=Infinity;
      items=items.map(n=>{
        if(n.status!=='summary')return n;
        const until=Date.parse(n.expiresAt);
        if(until>now){next=Math.min(next,until);return n;}
        const {summary,scope,generated,...receipt}=n;
        return {...receipt,status:'expired'};
      });
      if(Number.isFinite(next))expiry=setTimeout(paint,Math.ceil(next-now));
      const result=JSON.stringify(items);
      if(shown===result)return;
      shown=result;view++;host.hidden=false;
      const several=items.length>1,different=new Set(items.map(n=>n.sourceVersion).filter(Boolean)).size>1;
      host.innerHTML=(different?'<small>各来源报告的版本不同，请按来源核对。</small>':'')+
        items.map(n=>'<details><summary>'+(several?esc(n.source)+' · ':'')+esc(label(n))+'</summary>'+
        '<small>'+(several?'':esc(n.source)+' · ')+esc(ProjectHistory.pretty(n.observedAt))+' 北京时间</small>'+
        (n.status==='summary'?'<p>'+esc(n.summary)+'</p><small>'+esc(n.scope)+' · '+(n.generated?'AI 摘要，待核对':'来源摘录')+
          ' · 授权至 '+esc(ProjectHistory.pretty(n.expiresAt))+'</small>':'<small>未使用旧版内容，请核对来源。</small>')+
        '</details>').join('')+'<button type="button" class="v-link">下载阅读回执（不含正文）</button>';
      host.querySelector('button').onclick=()=>void read(true);
    }
    async function read(download=false){
      if(!active()){clear();return;}
      const id=++turn,seen=view,started=performance.now();
      clearTimeout(timer);
      try{
        const data=await api.request('materials');
        if(turn!==id)return;
        if(!active()||!data.enabled){clear();return;}
        if(!data.items?.length){
          clear();
          if(data.watch&&!row.archived&&!['已结束','已完成','已回收'].includes(row.state))schedule();
          return;
        }
        // Count transit time against the grant, including on slow client clocks.
        clock=(Date.parse(data.checkedAt)||Date.now())-started;
        items=data.items;
        paint();
        if(turn!==id)return;
        if(download&&view!==seen)toast('阅读回执已变化，核对后再下载。');
        if(download&&view===seen){
          const body=JSON.stringify({schemaVersion:1,project:row.id,exportedAt:new Date().toISOString(),
            contentRead:false,includesSummary:false,receipts:metadata(items)},null,2);
          const blob=URL.createObjectURL(new Blob([body],{type:'application/json'}));
          const link=document.createElement('a');link.href=blob;link.download='AD-'+row.id+'-prd-sources.json';link.click();
          setTimeout(()=>URL.revokeObjectURL(blob),1000);
        }
        schedule();
      }catch{
        if(id!==turn)return;
        clear();
        if(!active())return;
        host.hidden=false;host.innerHTML='<button class="v-link" type="button">阅读状态暂不可查，重试</button>';
        host.querySelector('button').onclick=()=>void read();
      }
    }
    const visible=()=>{clear();if(active())void read();};
    document.addEventListener('visibilitychange',visible);
    dispose=()=>{clear();document.removeEventListener('visibilitychange',visible);dispose=null;};
    void read();
  }
  return {mount,unmount:()=>dispose?.(),label,metadata};
})();
