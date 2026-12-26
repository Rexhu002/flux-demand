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
    async function load(before,pin){
      const turn=++sequence;
      box.hidden=false;
      box.setAttribute('aria-busy','true');
      try{
        if(pin){
          if(demoMode)simulate(row,doc,pin,'pinned');
          else await api.request('editions',{doc:doc.id},{revision:pin});
          if(!active()||sequence!==turn)return;
          toast('已固定 v'+pin+'，后续修改不会覆盖这一版。');
        }
        const data=demoMode?{enabled:true,items:simulation(localKey(row,doc.id),[])}:
          await api.request('editions',{doc:doc.id,...(before?{before}:{})});
        if(!active()||sequence!==turn)return;
        if(!data.enabled){box.textContent='公司设置未开启长期留存，当前和上一版仍可查看。';return;}
        items=before?[...items,...data.items]:data.items;page=data.next;
        render();
      }catch(e){
        if(active()&&sequence===turn)box.textContent=e.message||'没有覆盖原内容，请重试。';
      }finally{if(active()&&sequence===turn)box.removeAttribute('aria-busy');}
    }
    if(switcher){
      switcher.onclick=()=>{
        if(box.hidden){switcher.setAttribute('aria-expanded','true');void load();}
        else{box.hidden=true;sequence++;switcher.setAttribute('aria-expanded','false');}
      };
      box.onclick=e=>{
        if(box.hasAttribute('aria-busy'))return;
        if(e.target.closest('[data-more-editions]'))void load(page);
        const pin=e.target.closest('[data-pin-edition]')?.dataset.pinEdition;
        if(pin)void load(null,Number(pin));
      };
      return;
    }
    const revision=Number(box.dataset.editions);
    async function loadHistorical(){
      try{
        const data=demoMode?simulation(localKey(row,doc.id),[]).find(n=>n.revision===revision):
          await api.request('editions',{doc:doc.id,revision});
        if(!active())return;
        if(!data?.edition||data.edition.id!==doc.id||data.edition.version!==revision)throw Object.assign(Error(),{status:404});
        ProjectDocs.validate([data.edition]);
        box.innerHTML='<div class="vw-check"><span>留存于 '+esc(pretty(data.at))+' · 当时的正文</span>'+
          '<button type="button" class="v-link" data-edition-download>下载 v'+revision+'</button></div>'+article(data.edition);
        box.querySelector('[data-edition-download]').onclick=()=>{if(active())download(data.edition);};
        void citations();
      }catch(e){
        if(!active())return;
        box.innerHTML='<div class="v-empty"><strong>'+esc(e.status===404?'没有保留 v'+revision+' 的正文或已不可见':e.message||'无法核对该版本')+
          '</strong><p>已摘录的原句可到项目手记回查，当前版本不会替代原文。</p></div>';
      }
    }
    if(revision)void loadHistorical();
  }
  function download(d){
    const url=URL.createObjectURL(new Blob(['# '+d.title+'\n\n'+d.body],{type:'text/markdown;charset=utf-8'}));
    const link=document.createElement('a');link.href=url;link.download=d.title.replace(/[\\/:*?"<>|]/g,'-')+'-v'+d.version+'.md';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return {mount,localReferences,simulate,retained,download};
})();
