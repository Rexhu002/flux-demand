'use strict';
globalThis.ProjectLineage=(()=>{
  const {shared,open,simulation}=ProjectHistory;
  const key=row=>String(row.id);
  const href=(id,page,doc,version)=>esc(ProjectSpace.path({id},page,doc,version));
  const go=(id,page,text,doc,version)=>'<a href="'+href(id,page,doc,version)+'" class="v-link">'+esc(text)+'</a>';
  const action=(name,text,bg='v-link')=>'<button type="button" class="'+bg+'" data-lineage-action="'+name+'">'+text+'</button>';
  const locate=id=>rows.find(r=>key(r)===String(id)&&shared(r));
  const title=row=>'AD-'+row.id+' · '+row.title;
  const labels={decision:'决定',action:'待办',blocker:'阻塞',hypothesis:'假设'};
  const kind=n=>n.pending?'依据待复核':n.state==='open'?labels[n.kind]:FlowMemory.states[n.state];
  const excerpt=n=>kind(n)+' · '+n.text+(n.result?' → '+n.result:'');
  const status={current:'当时引用',withdrawn:'原记录已撤回，请核对',changed:'原记录有更新，请核对',
    unavailable:'原分析来源当前不可核验',pending:'依据已变，待复核',reviewed:'依据已订正，已人工维持'};
  const validEdge=e=>locate(e.parent)?.created===e.parentCreated&&locate(e.child)?.created===e.childCreated;
  const demoLinks=()=>simulation('links',[]).filter(validEdge);
  function ancestors(list,id,incoming=true){
    const seen=new Map([[id,0]]),from=incoming?'child':'parent',to=incoming?'parent':'child';
    for(const [subject,depth] of seen)for(const edge of list){
      if(edge[from]===subject&&!seen.has(edge[to]))seen.set(edge[to],depth+1);
    }
    seen.delete(id);
    return seen;
  }
  async function demoGraph(row,direction,page){
    const edges=demoLinks(),incoming=direction==='parents';
    const path=direction==='origin'?new Map([[key(row),0]]):ancestors(edges,key(row),incoming);
    const all=[...path].sort(([a,d],[b,e])=>d-e||Number(a)-Number(b));
    const items=await Promise.all(all.slice((page-1)*16,page*16).map(async([id,depth])=>{
      const p=locate(id);
      const link=depth===1&&edges.find(e=>incoming?e.parent===id&&e.child===key(row):e.child===id&&e.parent===key(row));
      const store=FlowMemoryStore.open(p);
      const notes=(await store.load({view:'lessons'})).items.map(n=>({...n,eligible:true}));
      const pending=await Promise.all(['action','blocker'].map(kind=>store.load({kind,state:'open',limit:2})));
      for(const batch of pending)notes.push(...batch.items.filter(n=>!n.personal).map(n=>({...n,eligible:false})));
      return {id,title:p.title,edge:link?.edge,state:p.state,archived:p.archived,depth,notes,noteCount:notes.length,version:'demo'};
    }));
    return {enabled:true,documents:true,items,total:all.length,page,next:all.length>page*16?page+1:null};
  }
  function read(row,direction='parents',page=1){
    return demoMode?demoGraph(row,direction,page):open(row).request('lineage',{direction,page});
  }
  async function associate(row,parent,version){
    if(!shared(row)||!shared(parent)||row===parent||row.archived)throw Error('请选择可见的共享项目。');
    if(!demoMode)return open(row).request('lineage',{},{op:'link',parent:key(parent),parentVersion:version});
    if(ancestors(demoLinks(),key(parent)).has(key(row)))throw Error('上下期会形成循环，请选择其他上期项目。');
    const active=demoLinks();
    if(active.some(e=>e.parent===key(parent)&&e.child===key(row)))return;
    simulation('links',[],()=>[...active,{edge:activityUuid(),parent:key(parent),child:key(row),parentCreated:parent.created,childCreated:row.created}]);
  }
  async function remove(row,edge){
    if(demoMode)simulation('links',[],()=>demoLinks().filter(e=>e.edge!==edge||e.child!==key(row)));
    else await open(row).request('lineage',{},{op:'unlink',edge});
  }
  async function cite(row,item,note,doc){
    if(!demoMode)return open(row).request('citations',{},{op:'cite',edge:item.edge,parentVersion:item.version,
      doc:doc.id,edition:doc.version,thread:note.id,version:note.version});
    if(!demoLinks().some(e=>e.edge===item.edge&&e.child===key(row)))throw Error('上期关联已变化。');
    const saved=(await FlowMemoryStore.open(locate(item.id)).load({view:'lessons'})).items.find(n=>n.id===note.id&&n.version===note.version);
    if(!saved)throw Error('依据已变化，请重新选择。');
    ProjectEditions.simulate(row,doc,doc.version);
    const pointer={edge:item.edge,document:doc.id,edition:doc.version,thread:note.id,version:note.version};
    simulation('citations',[],list=>list.some(c=>Object.entries(pointer).every(([k,v])=>c[k]===v))?list:
      [{citation:activityUuid(),...pointer},...list]);
  }
  async function demoCitations(row,params){
    const items=[],edges=demoLinks(),page=params.page||1;
    for(const c of simulation('citations',[])){
      if(params.thread&&(c.thread!==params.thread||c.version!==Number(params.version)))continue;
      const ln=edges.find(e=>e.edge===c.edge&&e[params.direction==='out'?'parent':'child']===key(row));
      if(!ln||params.doc&&params.doc!==c.document||params.edition&&params.edition!==c.edition)continue;
      const parent=locate(ln.parent),child=locate(ln.child);
      const head=(await FlowMemoryStore.open(parent).load({history:c.thread,limit:1})).items[0];
      const edition=simulation('editions/'+ln.child+'/'+c.document,[]).find(d=>d.revision===c.edition);
      if(!edition||!head||head.personal)continue;
      items.push({...c,child:ln.child,parent:ln.parent,parentTitle:parent.title,documentTitle:edition.edition.title,
        childTitle:child.title,original:head.version===c.version?head.text:null,currentVersion:head.version,
        state:head.state==='withdrawn'?'withdrawn':head.version===c.version?'current':'changed'});
    }
    return {items:items.slice(16*(page-1),16*page),total:items.length,page,next:items.length>page*16?page+1:null};
  }
  const citations=(row,params)=>demoMode?demoCitations(row,params):open(row).request('citations',params);
  const renderCitation=c=>'<div class="vh-ref"><div class="vh-line"><span>'+
    go(c.child,'docs',c.documentTitle+' v'+c.edition,c.document,c.edition)+' ← '+
    go(c.parent,'memory',c.parentTitle+' · 手记 v'+c.version,c.thread,c.version)+'</span>'+
    '<b class="'+(c.state==='current'?'':'vh-changed')+'">'+esc(status[c.state]||'请回查来源')+'</b></div>'+
    ProjectImpact.upstream(c.upstream)+(c.original?'<p>'+esc(c.original)+'</p>':'')+'</div>';
  function citationSlot(row,d,version){
    return d&&shared(row)?'<section data-project-citations data-doc="'+esc(d.id)+'" data-edition="'+(version||d.version)+'" class="vh-doc-refs" hidden></section>':'';
  }
  // A workspace revision for this project cannot vouch for the other end
  // of an edge. Share a single visibility check across the graph and both
  // citation lists before painting any excerpt. Include earlier dependencies.
  function sourceCheck(row,active,signal,watched){
    let frame;
    return function check(request){
      if(demoMode)return request;
      if(!frame){
        const pending=[],stale=ProjectSync.reading();
        let deadline;
        const verified=Promise.resolve().then(async()=>{
          frame=null;
          const responses=await Promise.allSettled(pending);
          const changed=()=>{throw Error('项目或权限已变化，请刷新后重新核对。');};
          if(!deadline||!active())changed();
          const ids=new Set([row.id]);
          for(const {value} of responses)for(const n of value?.items||[]){
            if(n.upstream){
              if(n.upstream.version!==workspaceState.access?.demandVersions?.[n.upstream.id])changed();
              ids.add(+n.upstream.id);
            }
            if(n.id){
              if(n.version!==workspaceState.access?.demandVersions?.[n.id])changed();
              ids.add(+n.id);
            }
            else{ids.add(+n.child);ids.add(+n.parent);}
          }
          // An impact page can point only to artifacts within this
          // project. Check it too, even without a cross-project edge.
          if(ids.size===1&&!responses.some(r=>r.value?.source||r.value?.items?.length))return;
          const projects=rows.filter(p=>ids.has(p.id)&&shared(p));
          if(projects.length!==ids.size)changed();
          const activity=[];
          for(let i=0;i<projects.length;i+=50){
            if(!active())changed();
            activity.push(...(await FlowMemoryStore.signals(projects.slice(i,i+50),signal)).activity);
          }
          if(!active())changed();
          const visible=new Map(activity.map(v=>[v.demand,v]));
          for(const p of projects){
            const now=visible.get(p.id);
            if(!now||now.personal||now.version!==open(p).expected||stale(null,p.id))changed();
            watched?.add(p.id);
          }
        });
        const timeout=new Promise((_,reject)=>{
          deadline=setTimeout(()=>reject(Error('授权核对超时，请重试。')),15000);
        });
        frame={pending,verified:Promise.race([verified,timeout]).finally(()=>{clearTimeout(deadline);deadline=null;})};
      }
      frame.pending.push(request);
      return Promise.all([request,frame.verified]).then(([value])=>value);
    };
  }
  // Independent callers (e.g. a single corrected decision) own the lifetime
  // of their view. Reuse its grants without mounting a second refresh loop.
  async function checkedCitations(row,params){
    const api=open(row),active=()=>api.current()&&!document.hidden;
    if(!active())throw Error('项目或权限已变化，请刷新后重新核对。');
    return sourceCheck(row,active)(citations(row,params));
  }
  async function checkedImpact(row,params,check){
    const api=open(row),active=()=>api.current()&&!document.hidden;
    if(!active())throw Error('项目或权限已变化，请刷新后重新核对。');
    return (check||sourceCheck(row,active))(api.request('impact',params));
  }
  function audience(host,row,listening=()=>true){
    const views=[],account=ProjectSpace.userKey(),api=open(row),watched=new Set([row.id]);
    const controller=new AbortController(),opts={signal:controller.signal};
    let timer;
    const active=()=>!controller.signal.aborted&&host.isConnected&&api.current()&&!document.hidden;
    const check=sourceCheck(row,active,controller.signal,watched);
    function refresh(){
      clearTimeout(timer);
      if(!active()){invalidate();return;}
      for(const view of views)view.load();
      if(!demoMode)timer=setTimeout(refresh,60000);
    }
    function invalidate(){
      clearTimeout(timer);
      for(const view of views)view.clear();
    }
    function resume(){
      invalidate();
      if(active())timer=setTimeout(refresh,85);
    }
    // ProjectSync events cover other tabs of this account. A periodic read
    // covers other users and revoked grants even if the tab stays in front.
    document.addEventListener('project-memory-changed',e=>{
      if(listening()&&e.detail?.key===account&&watched.has(e.detail.id))resume();
    },opts);
    document.addEventListener('visibilitychange',resume,opts);
    window.addEventListener('pagehide',invalidate,opts);
    window.addEventListener('pageshow',e=>{if(e.persisted)resume();},opts);
    function stop(){observer.disconnect();controller.abort();invalidate();}
    const observer=new MutationObserver(()=>{if(!host.isConnected)stop();});
    const modal=host.closest('dialog');
    if(modal)modal.addEventListener('close',stop,{...opts,once:true});
    observer.observe(modal||host.closest('#project-space'),{childList:true});
    const paper=host.closest('[data-paper]');
    if(paper)observer.observe(paper,{childList:true});
    if(host.parentElement)observer.observe(host.parentElement,{childList:true});
    function watch(load,clear){
      views.push({load,clear});
      if(active())load();
      if(active()&&!demoMode&&!timer)timer=setTimeout(refresh,60000);
    }
    return {check,watch,active,stop};
  }
  function inspect(host,row,n){
    if(!host||!shared(row)||demoMode||!n||n.personal||n.state==='withdrawn')return;
    const holder=document.createElement('div');
    holder.className='vm-impact';
    holder.innerHTML='<button class="v-link" type="button" aria-expanded="false">核对跨期引用与存档</button><div hidden></div>';
    host.append(holder);
    const trigger=holder.firstElementChild;
    let guard;
    trigger.onclick=()=>{
      if(guard){
        guard.stop();guard=null;
        trigger.textContent='核对跨期引用与存档';trigger.setAttribute('aria-expanded','false');
        return;
      }
      guard=audience(holder,row);
      trigger.textContent='收起引用影响';trigger.setAttribute('aria-expanded','true');
      const clear=()=>{
        const slot=document.createElement('div');slot.hidden=true;
        holder.lastElementChild.replaceWith(slot);
      };
      guard.watch(()=>{
        const box=holder.lastElementChild;box.hidden=false;
        if(box.refreshImpact)void box.refreshImpact();
        else ProjectImpact.mount(box,row,{thread:n.id,version:n.version},guard.check);
      },clear);
    };
  }
  function mountReferences(host,row,group,initial){
    const box=host?.querySelector('[data-project-citations]');
    if(!box||!shared(row))return;
    // An empty document has no cross-project excerpts to invalidate when
    // somebody edits a local note. On resume or the next periodic refresh
    // we still look for newly created links, even if the list was empty.
    const api=open(row),doc=box.dataset.doc,direction=box.dataset.direction||'in',scope=group||audience(host,row,()=>!box.hidden);
    const active=()=>box.isConnected&&scope.active();
    let turn=0,currentPage=1,shown='';
    function clear(){turn++;shown='';box.hidden=true;box.replaceChildren();box.onclick=null;}
    async function load(page=1){
      if(!active())return;
      const request=++turn;
      try{
        if(initial){
          const hint=initial;initial=null;
          // Missing/failed metadata falls back to the full authorized check.
          // Never reuse a negative hint on resume or a later refresh.
          if(await hint===false||!active()||request!==turn)return;
        }
        const data=await scope.check(citations(row,{page,direction,...(doc?{doc,edition:Number(box.dataset.edition)}:{})}));
        if(!active()||request!==turn)return;
        if(!group&&data.enabled===false){scope.stop();return;}
        if(!data.items?.length){clear();if(page>1)void load(1);return;}
        currentPage=page;
        const result=JSON.stringify(data);
        if(shown===result){
          for(const slot of box.querySelectorAll('[data-impact-slot]:not([hidden])'))void slot.refreshImpact?.();
          return;
        }
        shown=result;
        box.hidden=false;
        box.innerHTML='<div class="vh-line"><strong>'+(direction==='in'?'引用上期依据':'引用本期的项目')+' · '+data.total+'</strong>'+
          (doc?go(row.id,'follow','管理引用'):'<small>随时回看当时版本，独立核对后续变化</small>')+'</div>'+
          data.items.map(n=>'<div data-citation="'+esc(n.citation)+'">'+
            (direction==='out'?'<small>'+esc(n.childTitle)+'</small>':'')+renderCitation(n)+
            (!demoMode?'<button type="button" data-trace-button class="v-link" aria-expanded="false">查看引用影响</button>':'')+
            (!doc&&!row.archived&&direction==='in'?action('remove-citation','取消引用'):'')+
            '<div data-impact-slot hidden></div></div>').join('')+
          pager(page,data.next);
        box.onclick=async event=>{
          const next=event.target.closest('[data-history-page]');
          if(next){void load(+next.dataset.historyPage);return;}
          const trace=event.target.closest('[data-trace-button]');
          if(trace&&active()){
            const block=trace.closest('[data-citation]'),slot=block.querySelector('[data-impact-slot]');
            const n=data.items.find(v=>v.citation===block.dataset.citation),origin=locate(n?.parent);
            if(!origin)return toast('请刷新后核对原项目');
            slot.hidden=!slot.hidden;
            trace.setAttribute('aria-expanded',String(!slot.hidden));
            trace.textContent=slot.hidden?'查看引用影响':'收起引用影响';
            if(slot.hidden)slot.replaceWith(slot.cloneNode(false));
            else ProjectImpact.mount(slot,origin,n);
            return;
          }
          const button=event.target.closest('[data-lineage-action="remove-citation"]');
          if(!button||!active()||!confirm('取消这一条引用？文档和原手记都会保留。'))return;
          const citation=button.closest('[data-citation]').dataset.citation;
          button.disabled=true;
          try{
            if(demoMode)simulation('citations',[],list=>list.filter(n=>n.citation!==citation));
            else await api.request('citations',{},{op:'remove',citation});
            if(active())void load();
          }catch(e){if(active()){button.disabled=false;toast(e.message);}}
        };
      }catch{
        if(!active()||request!==turn)return;
        shown='';
        box.hidden=false;box.innerHTML=action('retry-refs','引用暂时无法核对，重试');box.onclick=()=>void load(page);
      }
    }
    scope.watch(()=>void load(currentPage),clear);
    return load;
  }
  function pager(page,next){
    return page>1||next?'<div class="vh-line">'+(page>1?'<button type="button" class="v-link" data-history-page="'+(page-1)+'">上一页</button>':'')+
      '<small>第 '+page+' 页</small>'+(next?'<button type="button" class="v-link" data-history-page="'+next+'">下一页</button>':'')+'</div>':'';
  }
  function handover(editor,row,insert){
    const target=editor.querySelector('[data-handover]');
    if(!target||!shared(row))return;
    const path=()=>ancestors(demoLinks(),key(row));
    ProjectHandover.mount(target,row,editor,{audience,path,locate,insert,pager});
  }
  function orderedNotes(item){
    const priority=n=>n.pending||n.state==='refuted'?0:n.kind==='blocker'&&n.state==='open'?1:
      n.kind==='decision'?2:n.state==='open'?3:4;
    // A formal follow-up owns its own lifecycle. Do not surface a note as
    // still pending once that task has taken over (including completion).
    const transferred=new Set(feedbackRecords().filter(f=>String(f.demandId)===item.id&&f.sourceMemory).map(f=>f.sourceMemory.id));
    return item.notes.filter(n=>n.kind!=='action'||!transferred.has(n.id)).sort((a,b)=>priority(a)-priority(b));
  }
  // Keep only the originating project identity and the existing editor.
  // No field of the previous experiment is copied into the new demand.
  const drafts=new WeakMap();
  function nextProject(row){
    form();
    const editor=dialog.querySelector('#reqform');
    if(!editor?.dataset.creating)return;
    drafts.set(editor,{origin:ProjectSpace.userKey(),id:row.id,created:row.created,version:open(row).expected});
    editor.querySelector('.dbody').insertAdjacentHTML('afterbegin','<section class="vh-new"><label><input type="checkbox" name="inheritProject" checked> 关联上期「'+
      esc(row.title)+'」</label><div data-handover role="status" hidden></div>'+
      '<small>仅建立关联。上期记录、实验配置和人员不会复制。私密项目不关联。</small></section>');
    handover(editor,row);
    editor.dataset.initial=demandEditSignature(editor);
  }
  async function created(editor,id){
    const draft=drafts.get(editor);
    if(!draft||!editor.elements.inheritProject?.checked)return;
    drafts.delete(editor);
    try{
      const row=locate(id),parent=locate(draft.id);
      if(!row)return '已创建私密项目，未关联上期。';
      if(!parent||draft.created!==parent.created||draft.origin!==ProjectSpace.userKey())throw Error('上期或当前账号已变化。');
      // A refresh while the editor is open must not silently relink an
      // identically named or recreated predecessor at a different version.
      if(draft.version!==open(parent).expected)throw Error('上期项目已更新，请重新核对。');
      await associate(row,parent,draft.version);
      return '已创建项目并关联上期。';
    }catch(e){return '项目已创建，上期未关联。请在跟进与结论重试。'+e.message;}
  }


  function slot(row){
    return !shared(row)?'':'<section class="v-card vh-chain" data-lineage aria-label="项目承接">'+
      '<div class="v-line"><h2>项目承接</h2><div class="v-tools" data-chain-buttons></div></div>'+
      '<div data-chain-edit hidden></div><div data-chain-list role="status">正在核对项目关系…</div>'+
      '<section data-use-list><div data-project-citations hidden></div></section>'+
      '<section data-used-list><div data-project-citations data-direction="out" hidden></div></section></section>';
  }
  function card(item,allowCite,upward,canEdit){
    const authorizable=allowCite&&item.notes.some(n=>n.eligible);
    const group=orderedNotes(item);
    return '<div class="vh-chain-item" data-lineage-project="'+item.id+'"><div class="vh-line"><div>'+
      '<small>'+(item.depth===1?(upward?'上期':'下期'):(upward?'上溯 ':'下接 ')+item.depth+' 期')+'</small> '+
      go(item.id,'follow',item.title)+' <small>'+esc(item.state)+(item.archived?' · 已归档':'')+'</small></div>'+
      (upward&&item.edge&&canEdit?'<div class="v-tools">'+
        (authorizable?action('cite','引用到文档'):'')+action('unlink','解除关联')+'</div>':'')+'</div>'+
      (group.length?'<div class="vh-notes">'+group.map((n,i)=>
        (i===2?'<details><summary>其他 '+(group.length-2)+' 条</summary>':'')+
        '<a class="'+(n.pending||n.state==='refuted'?'vh-changed':'')+'" href="'+href(item.id,'memory',n.id,n.version)+'">'+
          '<b>'+esc(kind(n))+'</b> '+esc(n.pending?'请回到原项目核对后再使用':n.text)+(!n.pending&&n.result?' → '+esc(n.result):'')+'</a>').join('')+
          (group.length>2?'</details>':'')+'</div>':'')+
      (item.noteCount>group.length?go(item.id,'memory','仅列各类近两条，查看全部记录'):'')+'</div>';
  }
  function mount(root,row){
    const host=root.querySelector('[data-lineage]');
    if(!host||!shared(row))return;
    const scope=audience(host,row),active=scope.active,list=host.querySelector('[data-chain-list]');
    const box=host.querySelector('[data-chain-edit]'),buttons=host.querySelector('[data-chain-buttons]');
    const refreshRefs=mountReferences(host.querySelector('[data-use-list]'),row,scope);
    mountReferences(host.querySelector('[data-used-list]'),row,scope);
    let page=1,direction='parents',sequence=0,data,locked=false;
    function close(){
      box.replaceChildren();box.hidden=true;box.onclick=null;
    }
    function clear(){sequence++;data=null;close();buttons.replaceChildren();list.replaceChildren();}
    function update(text,commit){
      box.hidden=false;
      box.innerHTML=text+'<p role="alert"></p>';
      box.querySelector('input,select')?.focus();
      box.onclick=async e=>{
        const b=e.target.closest('[data-lineage-action]'),op=b?.dataset.lineageAction;
        if(!b||locked)return;
        e.stopPropagation();
        if(op==='cancel'){close();return;}
        locked=true;b.disabled=true;
        try{
          await commit();
          if(!active())return;
          close();void load();void refreshRefs?.();
        }catch(error){if(active()&&!box.hidden)box.querySelector('[role=alert]').textContent=error.message;}
        finally{b.disabled=false;locked=false;}
      };
    }
    function choose(){
      const items=rows.filter(p=>p!==row&&shared(p));
      update('<label>选择上期项目<input type="search" placeholder="按标题或编号查找" aria-label="查找上期项目"></label>'+
        '<select aria-label="上期项目" data-parent-choice></select><small>只建立项目关系。将具体决定作为文档依据时可逐条选择。</small>'+
        '<div class="v-tools">'+action('save-link','确认关联','primary')+action('cancel','取消')+'</div>',async()=>{
          const p=locate(select.value);
          if(!p)throw Error('请选择可关联的上期项目。');
          await associate(row,p,open(p).expected);direction='parents';page=1;toast('已建立项目关联。');
        });
      const search=box.querySelector('input'),select=box.querySelector('select');
      search.oninput=()=>{
        const matches=items.filter(p=>title(p).toLowerCase().includes(search.value.trim().toLowerCase()));
        select.innerHTML='<option value="">'+(matches.length?'请选择项目':'没有匹配的项目')+'</option>'+
          matches.map(p=>'<option value="'+p.id+'">'+esc(title(p))+'</option>').join('');
        if(search.value.trim()&&matches.length===1)select.value=key(matches[0]);
      };
      search.oninput();
    }
    function selectCitation(item){
      const docs=ProjectWriter.docs(row).filter(d=>!d.archived),notes=item.notes.filter(n=>n.eligible);
      if(!docs.length){
        update('<p>请先保存本期文档，再选择要引用的上期依据。</p><div class="v-tools">'+
          go(row.id,'docs','去项目文档')+action('cancel','取消')+'</div>',()=>{});
        return;
      }
      update('<strong>引用「'+esc(item.title)+'」的记录</strong><label>当时的依据<select data-cite-note>'+
        notes.map((n,i)=>'<option value="'+i+'">'+esc(excerpt(n))+' · v'+n.version+'</option>').join('')+
        '</select></label><p data-note-preview></p><label>本期文档<select data-cite-doc>'+
        docs.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.title)+' · v'+d.version+'</option>').join('')+
        '</select></label><small>固定所选版本。引用与正文分开，来源变化时提示核对。旧项目的结果只供参考。</small>'+
        '<div class="v-tools">'+action('save-cite','确认引用','primary')+action('cancel','取消')+'</div>',async()=>{
          const note=notes[Number(choice.value)],doc=docs.find(d=>d.id===box.querySelector('[data-cite-doc]').value);
          await cite(row,item,note,doc);
          toast('引用已保存，可从文档回查当时依据。');
        });
      const choice=box.querySelector('[data-cite-note]');
      choice.onchange=()=>{box.querySelector('[data-note-preview]').textContent=excerpt(notes[Number(choice.value)]);};
      choice.onchange();
    }
    async function load(){
      if(!active())return;
      const turn=++sequence;
      try{
        const result=await scope.check(read(row,direction,page));
        if(turn!==sequence||!active())return;
        if(!result.enabled){scope.stop();host.hidden=true;return;}
        if(!result.items?.length&&page>1){page=1;void load();return;}
        if(data&&JSON.stringify(result)===JSON.stringify(data)&&buttons.dataset.direction===direction)return;
        close();host.hidden=false;buttons.dataset.direction=direction;
        data=result;
        buttons.innerHTML=action('direction',direction==='parents'?'查看下期':'查看上期')+
          (row.archived?'':action('link','关联上期'))+(ProjectSpace.canCreate()?action('next','基于本期新建','outline'):'');
        const upward=direction==='parents';
        list.innerHTML=data.items.length?'<small>已列出 '+data.items.length+' / '+data.total+' 个'+(upward?'上期':'后续')+
          '项目。历史经验只作参考，实验数据分开统计。'+(data.truncated?'最多回查 32 层，可进入早期项目继续查看。':'')+'</small>'+
          data.items.map(n=>card(n,data.documents,upward,!row.archived)).join('')+pager(page,data.next):
          '<small>'+(upward?'还没有关联上期。关联后可回查当时的决定、反例与未解决事项。':'当前没有后续项目。')+'</small>';
      }catch(e){
        if(turn!==sequence||!active())return;
        clear();
        list.innerHTML='<small>'+esc(e.message)+'</small> '+action('retry','重试');
      }
    }
    host.addEventListener('click',async e=>{
      const btn=e.target.closest('[data-lineage-action],[data-history-page]');
      if(!btn||locked||btn.closest('[data-project-citations],[data-chain-edit]'))return;
      const op=btn.dataset.lineageAction;
      if(!active()){toast('项目已更新，请刷新后重试。');return;}
      close();
      if(btn.dataset.historyPage){page=+btn.dataset.historyPage;void load();return;}
      if(op==='direction'){direction=direction==='parents'?'children':'parents';page=1;void load();return;}
      if(op==='retry'){void load();return;}
      if(op==='link'){choose();return;}
      if(op==='next'){if(ProjectSpace.canCreate())nextProject(row);return;}
      const item=data.items.find(n=>n.id===btn.closest('[data-lineage-project]')?.dataset.lineageProject);
      if(!item?.edge)return;
      if(op==='cite'){selectCitation(item);box.scrollIntoView({block:'nearest'});return;}
      if(op==='unlink'&&confirm('解除与「'+item.title+'」的承接关系？这条关系下的引用将不再显示，原项目和文档保留。')){
        btn.disabled=true;locked=true;
        try{await remove(row,item.edge);if(active()){page=1;void load();void refreshRefs?.();}}
        catch(error){if(active())toast(error.message);}
        finally{btn.disabled=false;locked=false;}
      }
    });
    scope.watch(()=>void load(),clear);
  }
  return {slot,read,ancestors,created,handover,mount,mountReferences,citationSlot,checkedCitations,checkedImpact,inspect};
})();
