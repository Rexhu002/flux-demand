'use strict';
// Read-only badges on already rendered internal links. Never follow a URL,
// read another project, pull note bodies or rewrite the stored Markdown.
globalThis.ProjectCitations=(()=>{
  function reference(project,route){
    if(!route||route[1]!==String(project)||!route[3])return;
    const [,,type,id,rev]=route;
    if(type==='follow'&&/^f-[a-zA-Z0-9_-]{1,78}$/.test(id)&&!rev)
      return {type,id:id.slice(2)};
    if(!['memory','docs'].includes(type)||!FlowMemory.validId(id)||type==='docs'&&id.length>64||
       !Number.isSafeInteger(+rev)||+rev<1||String(+rev)!==rev)return;
    return {type,id,version:+rev};
  }
  function batch(links){
    const keys=new Set(),threads=new Set(),feedback=new Set();
    let skipped=false;
    for(const {type,id} of links){
      if(type==='docs')continue;
      const key=type+'/'+id;
      if(keys.has(key))continue;
      if(keys.size===30){skipped=true;continue;}
      keys.add(key);
      (type==='memory'?threads:feedback).add(id);
    }
    return {keys,skipped,params:{view:'versions',...(threads.size?{threads:[...threads].join(',')}:{}),
      ...(feedback.size?{feedback:[...feedback].join(',')}:{})}};
  }
  function describe(link,head,retained=false){
    if(!head)return {text:'来源不可见或已移除'};
    if(link.type==='follow'){
      // A follow-up is a live link, not an immutable task snapshot.
      return ['待跟进','跟进中','已处理'].includes(head.status)?{text:'当前 · '+head.status,live:true}:{text:'状态暂不可查'};
    }
    if(link.type==='memory'&&head.state==='withdrawn')return {text:'手记已撤回'};
    if(!Number.isSafeInteger(head.version)||head.version<link.version)return {text:'未找到所引版本'};
    const doc=link.type==='docs',archived=doc&&head.archived;
    if(!doc&&head.evidencePending&&head.version===link.version)return {text:'依据已变，待复核',issue:true};
    if(head.version===link.version)return archived?{text:'文档已归档'}:null;
    const lost=doc&&head.previous?.version!==link.version&&!retained;
    const review=!doc&&['refuted','supported','resolved'].includes(head.state)?FlowMemory.states[head.state]:'';
    return {text:[retained&&'所引版本已留存',lost&&'旧版未保留',archived&&'已归档',review,'查看新版 v'+head.version].filter(Boolean).join(' · '),
      latest:head.version,issue:!!(lost||archived)};
  }
  // Reverse links are derived once per rendered list, within the currently
  // visible project. Use the same Markdown tokenizer as the document reader.
  // Do not index the body, previous editions, unsaved text or external URLs.
  function index(row,docs){
    const uses=new Map(),prefix='#projects/'+row.id+'/memory/';
    for(const doc of docs){
      if(!doc.body?.includes(prefix))continue;
      const entries=new Map();
      for(const href of ProjectDocs.localLinks(doc.body)){
        if(!href.startsWith(prefix))continue;
        const ref=reference(row.id,ProjectSpace.route(href));
        if(!ref||ref.type!=='memory')continue;
        if(!entries.has(ref.id))entries.set(ref.id,new Set());
        entries.get(ref.id).add(ref.version);
      }
      for(const [id,versions] of entries){
        if(!uses.has(id))uses.set(id,[]);
        uses.get(id).push({id:doc.id,title:doc.title,version:doc.version,archived:!!doc.archived,at:doc.updated,
          versions:[...versions].sort((a,b)=>b-a)});
      }
    }
    return uses;
  }
  function referring(uses,n,exact=false){
    const refs=uses?.get(n.id)||[];
    return refs.flatMap(ref=>{
      const versions=ref.versions.filter(v=>exact?v===n.version:v<=n.version);
      return versions.length?[{...ref,versions}]:[];
    }).sort((a,b)=>Number(a.archived)-Number(b.archived)||Date.parse(b.at)-Date.parse(a.at));
  }
  function label(ref){
    const versions=ref.versions;
    return '引用手记 '+versions.slice(0,3).map(v=>'v'+v).join('、')+
      (versions.length>3?' 等 '+versions.length+' 版':'')+(ref.archived?' · 文档已归档':'');
  }
  function mount(host,row){
    let turn=0;
    const directory=host.closest('.vw-grid')?.querySelector('.vw-index');
    const article=()=>host.querySelector('.vw-article:not([hidden])');
    const clear=()=>host.querySelectorAll('[data-vw-citation]').forEach(el=>el.remove());
    const active=node=>node===article()&&host.isConnected&&!host.closest('[hidden]')&&!document.hidden;
    function banner(node,text,button,action){
      const bar=document.createElement('div'),info=document.createElement('span');
      bar.className='vw-check';bar.dataset.vwCitation='';bar.setAttribute('role','status');
      info.textContent=text;bar.append(info);
      if(action){
        const next=document.createElement('button');
        next.type='button';next.className='v-link';next.textContent=button;
        next.onclick=action;bar.append(next);
      }
      node.before(bar);
    }
    async function read(closing=false,initial=false){
      const sequence=++turn,node=article();
      if(closing===true||!active(node)){clear();return;}
      const links=[];
      for(const anchor of node?.querySelectorAll('a.vw-local-ref')||[]){
        const link=reference(row.id,ProjectSpace.route(anchor.getAttribute('href')));
        if(link)links.push({...link,anchor});
      }
      const docs=ProjectWriter.docs(row);
      const list=directory?ProjectDocReview.entries(row,docs):[];
      if(!links.length)clear();
      if(!links.length&&!list.length){ProjectDocReview.paint(directory,null);return;}
      const store=FlowMemoryStore.open(row);
      const valid=()=>turn===sequence&&active(node)&&store.current();
      if(!valid())return;
      // Give the visible document priority. Reuse one bounded metadata read
      // across this edition, the sidebar and explicit preview.
      const {keys,params}=batch([...links,...list]);
      // First render already checks this document's local sources. Ask for
      // one presence bit here, never for a cross-project excerpt or URL.
      const target=initial&&!demoMode&&host.querySelector('[data-project-citations][data-doc]');
      if(target)Object.assign(params,{citationDoc:target.dataset.doc,citationRevision:target.dataset.edition});
      const skipped=links.some(n=>n.type!=='docs'&&!keys.has(n.type+'/'+n.id));
      let data;
      try{
        data=await store.load(params);
        if(!valid())return;
        if(!Array.isArray(data.items)||!Array.isArray(data.feedback))throw Error('unavailable');
      }catch{
        if(!valid())return;
        clear();
        ProjectDocReview.paint(directory,null,links.length?'':'暂时无法核对引用。');
        if(links.length)banner(node,'暂时无法核对引用，文档保留原内容。','重试',read);
        return;
      }
      clear();
      if(!ProjectDocReview.valid(store,row,data)){
        ProjectDocReview.paint(directory,null,links.length?'':'项目版本已变化，请刷新后核对。');
        if(!links.length)return;
        const editor=!!host.querySelector('form');
        banner(node,editor?'项目已变化，请先保留草稿，刷新后再核对引用。':'项目版本已变化，刷新后再核对引用。','刷新项目',
          editor?null:async e=>{
            const button=e.currentTarget;button.disabled=true;
            try{await ProjectSpace.reload(row,valid);}
            catch(error){if(valid())toast(error.message);}
            finally{if(button.isConnected)button.disabled=false;}
          });
        return;
      }
      ProjectDocReview.paint(directory,ProjectDocReview.changes(list,data.items,keys));
      if(!links.length)return data.hasCitations;
      const older=links.filter(n=>n.type==='docs'&&docs.some(d=>d.id===n.id&&d.version>n.version&&d.previous?.version!==n.version));
      let retained;
      if(older.length&&globalThis.ProjectEditions){
        try{retained=await ProjectEditions.retained(row,older);}catch{}
        if(!valid())return;
      }
      const known=new Set(older.map(n=>n.id+'.'+n.version).slice(0,30));
      const marks=[],included=new Set(links.map(n=>n.type+'/'+n.id+'/'+n.version));
      let updated=0;
      for(const link of links){
        const {type,id,anchor}=link;
        if(type!=='docs'&&!keys.has(type+'/'+id))continue;
        const pool=type==='docs'?docs:type==='follow'?data.feedback:data.items;
        const key=id+'.'+link.version;
        const state=describe(link,pool.find(n=>n.id===id),type==='docs'&&retained?.has(key));
        if(older.includes(link)&&(!retained||!known.has(key)))state.text=state.text.replace('旧版未保留','留存情况待核对');
        if(!state)continue;
        const both=state.latest&&!state.issue&&included.has(type+'/'+id+'/'+state.latest);
        const label=document.createElement(state.latest&&!both?'a':'span');
        label.dataset.vwCitation='';label.className=state.live||both?'vw-ref-live':'vw-ref-check';
        label.textContent=both?'文内也引用了 v'+state.latest:state.text;
        if(state.latest&&!both){
          label.href=ProjectSpace.path(row,type,id,state.latest);
          label.setAttribute('aria-label',(type==='docs'?'文档':'手记')+' · '+state.text);
          if(!state.issue)updated++;
        }
        if(!state.live&&!both)marks.push(anchor);
        anchor.after(label);
      }
      if(marks.length||skipped){
        let index=0;
        const issues=marks.length-updated;
        const text=[updated&&updated+' 处引用已有新版',issues&&issues+' 处需核对',
          skipped&&'仅核对前 30 项手记和跟进','原文保持不变'].filter(Boolean).join(' · ');
        banner(node,text,marks.length>1?'逐条定位':'定位引用',marks.length?()=>{
          const target=marks[index++%marks.length];
          target.focus({preventScroll:true});target.scrollIntoView({block:'center'});
        }:null);
      }
      return data.hasCitations;
    }
    ProjectSync.watch(host,row,read);
    // A direct link renders under #app[hidden]. Startup reveals the root at
    // the end of this same turn. A hidden tab will refresh on visibility.
    read.initial=Promise.resolve().then(()=>read(false,true));
    return read;
  }
  return {reference,batch,describe,index,referring,label,mount};
})();
