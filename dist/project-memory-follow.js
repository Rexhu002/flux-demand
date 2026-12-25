'use strict';
// A receipt points to what the user reviewed. Resolve it again on click before
// copying any text to a draft. Only the regular feedback form can save a task.
globalThis.ProjectMemoryFollow=(()=>{
  const eligible=row=>row&&rows.includes(row)&&!row.archived&&row.state!=='已结束'&&row.visibility!=='private'&&
    !workspaceState.access?.publicReadOnly&&!workspaceState.access?.restricted;
  function linked(row,n){
    if(!n||n.personal||row.visibility==='private')return;
    let best;
    for(const f of feedbackRecords()){
      const source=f.sourceMemory;
      if(f.demandId!==row.id||source?.id!==n.id||n.previousDecision&&source.version<=n.previousDecision.version)continue;
      // An outstanding task still needs attention even if a different one was closed later.
      if(!best||((best.status==='已处理')!==(f.status==='已处理')?best.status==='已处理':best.updatedAt<f.updatedAt))best=f;
    }
    return best;
  }
  const path=(row,task)=>ProjectSpace.path(row,'follow','f-'+task.id);
  const label=n=>n.kind==='hypothesis'?'安排复核':'转为跟进';
  const changed=()=>Object.assign(Error('关联手记已变化或不可用。请先核对最新手记。'),{code:'MEMORY_SOURCE_CHANGED'});
  async function verify(row,ref){
    if(!eligible(row)||!ref||!FlowMemory.validId(ref.id)||!Number.isSafeInteger(ref.version))throw changed();
    const store=FlowMemoryStore.open(row);
    // Fetch only the current record. Do not copy an obsolete edition, including
    // when the original was withdrawn while the receipt remained on screen.
    const page=await store.load({history:ref.id,limit:1}),note=page.items[0];
    if(!store.current()||!eligible(row)||!store.expected||page.version!==store.expected||page.archived||page.personal||
      !note||note.id!==ref.id||note.version!==ref.version||note.state!=='open'||note.personal)throw changed();
    return note;
  }
  function draft(row,n){
    if(!eligible(row)||!n||n.state!=='open'||n.personal||!projectFeedback())throw changed();
    const existing=linked(row,n);
    if(existing){
      const dest=path(row,existing);
      if(location.hash===dest)ProjectSpace.render();else location.hash=dest;
      return;
    }
    const prefix=n.kind==='hypothesis'?'核对假设：':'';
    feedbackForm(null,row.id,row.id,{text:prefix.length+n.text.length<=2000?prefix+n.text:n.text,
      sourceMemory:{id:n.id,version:n.version},memoryKind:n.kind});
  }
  return {eligible,linked,path,label,verify,draft};
})();
