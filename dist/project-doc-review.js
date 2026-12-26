'use strict';
// Derive a project-wide reading list from its currently visible documents.
// The only external input is an authorized batch of revision numbers/states.
globalThis.ProjectDocReview=(()=>{
  function question(value){
    const q=String(value||'').trim().replace(/\s+/g,'').replace(/[。？?！!]+$/,'')
      .replace(/^(?:请问|请|帮我)?(?:查一下|看看|看一下|找一下|核对一下)?(?:这个项目|本项目|项目)?/,'');
    return /^(?:(?:有|还有)?(?:哪些|哪几篇|哪几份|有没有)(?:文档|资料|简报)(?:的)?(?:引用|依据)?(?:需要|需|该|要|值得|发生|已经|有|还在)?(?:核对|重看|复查|更新|变化|过期|复核|回看|引用旧版|引用旧决定)(?:了|呢|吗)?|(?:检查|核对|查看|复查)(?:文档|简报)(?:的)?(?:引用|依据)(?:变化)?|(?:文档|简报)(?:的)?(?:引用|依据)(?:有变化|变了吗|有变化吗|更新了吗|需要核对吗|哪些变了))$/.test(q);
  }
  function entries(row,docs){
    // Newest docs first. If a retrospective intentionally links both an old
    // edition and today's one, only the newest citation matters for triage.
    const visible=docs.filter(d=>!d.archived).sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated));
    return [...ProjectCitations.index(row,visible)].map(([id,refs])=>({type:'memory',id,refs}));
  }
  function changes(list,items,keys){
    const heads=new Map(items.map(n=>[n.id,n])),affected=new Map();
    let checked=0;
    for(const {id,refs} of list){
      if(!keys.has('memory/'+id))continue;
      checked++;
      const head=heads.get(id);
      for(const ref of refs){
        const version=ref.versions[0];
        const reason=!head||!Number.isSafeInteger(head.version)||head.version<version?'unavailable':
          head.state==='withdrawn'?'withdrawn':head.version>version?'updated':head.evidencePending?'pending':'';
        if(!reason)continue;
        if(!affected.has(ref.id))affected.set(ref.id,{id:ref.id,version:ref.version,title:ref.title,at:ref.at,
          withdrawn:0,updated:0,unavailable:0});
        const doc=affected.get(ref.id);
        doc[reason]=(doc[reason]||0)+1;
      }
    }
    const docs=[...affected.values()].sort((a,b)=>b.withdrawn-a.withdrawn||b.updated-a.updated||Date.parse(b.at)-Date.parse(a.at));
    return {docs,checked,total:list.length};
  }
  const reasons=d=>[d.pending&&d.pending+' 条手记的依据已变，待复核',d.withdrawn&&d.withdrawn+' 条手记已撤回',d.updated&&d.updated+' 条手记有新版',
    d.unavailable&&d.unavailable+' 条引用暂不可核对'].filter(Boolean).join(' · ');
  const coverage=({checked,total})=>checked<total?'已核对 '+checked+'/'+total+' 条手记，其他引用请打开文档检查。':'';
  const valid=(store,row,data)=>!!store.expected&&data.version===store.expected&&
    data.personal===(row.visibility==='private')&&data.archived===!!row.archived&&Array.isArray(data.items);
  async function inspect(row){
    const store=FlowMemoryStore.open(row);
    if(!store.current())throw Error('项目已切换，请重新查阅。');
    const list=entries(row,ProjectWriter.docs(row));
    if(!list.length)return {docs:[],total:0,checked:0};
    const {keys,params}=ProjectCitations.batch(list);
    const data=await store.load(params);
    if(!store.current()||!valid(store,row,data))throw Error('项目版本已变化，请刷新后核对文档引用。');
    return changes(list,data.items,keys);
  }
  async function answer(row){
    const {docs,checked,total}=await inspect(row);
    const title=docs.length?'文档引用需核对 · '+docs.length+' 篇':
      total?'已核对范围内未发现手记版本变化':'当前项目没有可核对的手记引用';
    const lines=docs.slice(0,6).map(d=>({title:d.title+' · v'+d.version,at:d.at,text:reasons(d),
      source:{type:'docs',id:d.id,version:d.version}}));
    if(docs.length>6)lines.push({title:'还有 '+(docs.length-6)+' 篇',text:'打开文档目录查看其余提示。',source:{type:'docs'}});
    const notice=[coverage({checked,total})||checked&&'已核对 '+checked+' 条手记。','只看未归档文档里的手记版本链接。',
      docs.length&&'依据有变化不代表原结论有误。'].filter(Boolean).join(' ');
    return {title,lines,notice,privateOnly:true,docReview:true};
  }
  function paint(host,result,error=''){
    if(!host)return;
    const flags=new Map([...host.querySelectorAll('[data-vw-doc]')].map(e=>[e.dataset.vwDoc,e]));
    for(const el of flags.values()){el.textContent='';el.hidden=true;}
    const slot=host.querySelector('[data-vw-review]');
    if(!slot)return;
    slot.replaceChildren();
    if(!result){slot.textContent=error;return;}
    const more=[];
    for(const d of result.docs){
      const tag=flags.get(d.id);
      if(tag){tag.textContent=reasons(d);tag.hidden=false;}
      else more.push(d);
    }
    if(more.length){
      const box=document.createElement('details'),summary=document.createElement('summary');
      summary.textContent='另有 '+more.length+' 篇文档的引用需核对';box.append(summary);
      for(const d of more){
        const link=document.createElement('a');
        link.href=ProjectSpace.path({id:host.dataset.vwProject},'docs',d.id,d.version);
        link.textContent=d.title+' · '+reasons(d);
        link.className='v-link';box.append(link);
      }
      slot.append(box);
    }
    if(coverage(result))slot.append(document.createTextNode(coverage(result)));
  }
  function mount(host,row){
    if(!host)return;
    let turn=0;
    const key=ProjectSpace.userKey(),visible=()=>host.isConnected&&!host.closest('[hidden]')&&!document.hidden&&
      key===ProjectSpace.userKey()&&rows.includes(row)&&!workspaceState.access?.restricted;
    async function update(){
      if(!visible())return;
      const token=++turn;
      try{
        const result=await inspect(row);
        if(visible()&&turn===token)paint(host,result);
      }catch{
        if(visible()&&turn===token)paint(host,null,'暂时无法核对文档的引用，请刷新项目后再试。');
      }
    }
    ProjectSync.watch(host,row,update);
    queueMicrotask(update);
  }
  return {question,entries,changes,reasons,coverage,valid,inspect,answer,paint,mount};
})();
