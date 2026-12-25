'use strict';
// Read-only projection over a visible project's audit entries and the user's
// authorized suggestion history. Never store message bodies in a transition.
globalThis.ProjectTransitions=(()=>{
  function receipt(item){
    if(item.status!=='approved'||item.action!=='demand.status'||!item.decidedBy||!item.decidedAt)return;
    const note=item.source?.kind==='workspace'&&item.source.memory;
    const original=item.history?.[0]?.values?.state;
    const transition={from:item.before?.state,to:item.values?.state,externalEnd:item.values?.externalEnd||'',
      at:item.decidedAt,actor:item.decidedBy,label:item.label};
    if(original&&original!==transition.to)transition.original=original;
    if(note&&FlowMemory.validId(note.id)&&Number.isSafeInteger(note.version)&&note.version>0)
      transition.memory={type:'memory',id:note.id,version:note.version};
    return transition;
  }
  const key=t=>t.actor&&t.label&&t.at&&JSON.stringify([t.at,t.actor,t.label,t.from,t.to,t.externalEnd]);
  function unique(index,k,value){
    if(k)index.set(k,index.has(k)?null:value);
  }
  // A command and an audit entry describe one event only on an exact,
  // one-to-one match. Message text, date proximity and titles are not keys.
  function collect(row,messages=[]){
    const logs=new Map(),linked=new Set(),byChange=new Map(),byReceipt=new Map();
    for(const log of row.logs||[]){
      const t=DemandTimeline.statusChange(log);
      if(t){logs.set(log,t);unique(byChange,key(t),t);}
    }
    for(const m of messages)if(m.status==='approved'&&m.transition&&String(m.demandId)===String(row.id))
      unique(byReceipt,key(m.transition),m);
    for(const [k,m] of byReceipt){
      const t=byChange.get(k);
      if(!m||!t)continue;
      linked.add(m);
      t.receipt=m.id;
      if(m.transition.original)t.original=m.transition.original;
      if(m.transition.memory)t.memory=m.transition.memory;
    }
    return {logs,linked};
  }
  const describe=t=>t.from+' → '+t.to+(t.externalEnd?' · 外部取数截至 '+t.externalEnd:'');
  function attribution(t){
    return [t.actor&&(t.receipt?t.actor+' 确认':'记录人 '+t.actor),t.label,
      t.original&&'原建议为「'+t.original+'」，确认前有调整'].filter(Boolean).join(' · ');
  }
  return {receipt,collect,describe,attribution};
})();
