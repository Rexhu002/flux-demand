'use strict';
// A change only invalidates a local projection. Never broadcast a title,
// record, document, message or service token. Readers keep their own grants.
globalThis.ProjectSync=(()=>{
  let transport,views,sequence=0;
  const modified=new Map();
  const live=key=>key===ProjectSpace.userKey()&&!workspaceState.access?.restricted;
  const event='project-memory-changed';
  function notify(key,id,remote){
    if(!live(key)||!Number.isSafeInteger(id)||id<1)return;
    modified.set(id,++sequence);
    document.dispatchEvent(new CustomEvent(event,{detail:{key,id,remote}}));
  }
  function disconnect(){
    transport?.controller.abort();transport?.channel?.close();transport=null;modified.clear();
  }
  function relevant(answer,projectId,id){
    return !projectId||Number(projectId)===id||answer?.lines?.some(r=>r.source?.type==='project'&&Number(r.source.id)===id);
  }
  function reading(){
    connect();
    const version=sequence,key=ProjectSpace.userKey();
    return (answer,id)=>{
      if(!live(key))return true;
      if(version!==sequence)for(const [project,seq] of modified)if(seq>version&&relevant(answer,id,project))return true;
      return false;
    };
  }
  function connect(){
    const key=ProjectSpace.userKey();
    if(transport?.key===key)return;
    disconnect();
    if(!live(key))return;
    const controller=new AbortController();
    const incoming=id=>{
      if(controller.signal.aborted||!live(key))return;
      notify(key,id,true);
    };
    transport={key,controller};
    if(demoMode){
      // The rehearsal already persists its events in this browser. Do not
      // send a second signal or carry the stored value over the event bus.
      const prefix=key+'/memory/',documents=key+'/documents/';
      window.addEventListener('storage',e=>{
        if(e.key?.startsWith(prefix))incoming(Number(e.key.slice(prefix.length)));
        if(e.key?.startsWith(documents))incoming(Number(e.key.slice(documents.length)));
      },{signal:controller.signal});
    }else if(workspaceState.access?.preferenceOwner&&typeof BroadcastChannel==='function'){
      try{
        const channel=new BroadcastChannel('flowdesk.memory.v1/'+key);
        channel.onmessage=e=>incoming(e.data);
        transport.channel=channel;
      }catch{} // Current-document events and foreground reads still work.
    }
  }
  function announce(key,id){
    if(!live(key))return;
    connect();
    notify(key,id,false);
    try{if(transport?.key===key)transport.channel?.postMessage(id);}catch{}
  }
  function watch(node,row,refresh,{resume=true}={}){
    connect();
    const key=ProjectSpace.userKey();
    const ctrl=views??=new AbortController(),opts={signal:ctrl.signal};
    let timer;
    const valid=()=>!ctrl.signal.aborted&&live(key)&&node.isConnected&&!document.hidden&&!node.closest('[hidden]');
    function schedule(reason){
      clearTimeout(timer);
      if(!valid())return;
      if(reason==='local')refresh(reason);
      else timer=setTimeout(()=>{if(valid())refresh(reason);},85);
    }
    document.addEventListener(event,e=>{
      if(e.detail?.key===key&&e.detail.id===row.id)schedule(e.detail.remote?'peer':'local');
    },opts);
    if(resume)document.addEventListener('visibilitychange',()=>schedule('resume'),opts);
    ctrl.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  }
  function stop(){views?.abort();views=null;}
  if(typeof window!=='undefined'&&window.addEventListener){
    window.addEventListener('pagehide',disconnect);
    window.addEventListener('pageshow',e=>{if(e.persisted&&globalThis.ProjectSpace&&typeof projectEdition!=='undefined'&&projectEdition)connect();});
  }
  // A guarded read can discover an update from another device without a
  // broadcast. Invalidate this document only. Never echo a read to peers.
  return {announce,invalidate:(key,id)=>notify(key,id,true),connect,watch,stop,relevant,reading};
})();
