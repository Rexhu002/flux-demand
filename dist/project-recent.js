'use strict';
// Intentionally rank the time a change was saved, never an experiment window,
// task due date or the original posting time of a subsequently accepted message.
// Use the authorized directory projection and saved metadata only.
globalThis.ProjectRecent=(()=>{
  function action(n){
    if(n.op==='verify')return n.kind==='blocker'?'阻塞已解决':'假设复核';
    if(n.op==='reopen')return n.kind==='blocker'?'阻塞重开':'假设待重审';
    if(n.op==='correct')return '手记更正';
    if(n.op==='supersede')return '决定调整';
    if(n.source==='message')return '群消息收录';
    if(n.source==='agent')return 'AI 假设';
    if(n.source==='document')return '文档摘录';
    if(n.source==='system')return '系统摘要';
    return {progress:'进展手记',blocker:'阻塞记录',decision:'项目决定',hypothesis:'待验证假设'}[n.kind];
  }
  function collect(row,{docs=[],feedback=[],refs=[],note,notes=[]},emit){
    function consider(at,label,type,meta={},preview='',origin=''){
      const stamp=FlowStory.time(at);
      if(!stamp)return;
      const ms=Date.parse(stamp.length===10?stamp+'T00:00:00+08:00':at);
      emit({ms,stamp,label,source:{type,...meta}},preview,origin);
    }
    consider(row.created,'项目创建','history');
    if(row.updated!==row.created)consider(row.updated,'项目更新','history');
    for(const log of row.logs||[])if(log.text){
      const change=globalThis.DemandTimeline?.statusChange(log);
      consider(log.at,change?'状态变更':'项目更新','history',{},change?change.from+' → '+change.to:log.text);
    }
    for(const stage of [...(row.segmentHistory||[]),row]){
      const number=stage===row?(row.segmentHistory?.length||0)+1:stage.number;
      const segment=number?'第 '+number+' 段':'';
      if(stage.closedAt)consider(stage.closedAt,'分段切换','experiments',{},segment+' 已封存');
      if(stage.conclusion)consider(stage.conclusionChangeAt,'实验结论','follow',{},stage.conclusion,segment);
      for(const decision of stage.experimentDecisions||[])if(decision.outcome)
        consider(decision.at,'实验决策','follow',{},decision.outcome,segment);
    }
    if(row.visibility!=='private'){
      for(const r of refs)if(r.id)consider(r.at,r.lines?.length?'实验引用':'实验跟进','follow',{task:'review',id:r.id},
        r.action||'第 '+r.segment+' 段 · '+(r.method==='did'?'DID':'普通实验')+' · 保存的快照');
      for(const f of feedback)if(f.demandId===row.id&&f.id)consider(f.updatedAt||f.createdAt,
        f.status==='已处理'?'跟进已完成':'跟进记录','follow',{task:'feedback',id:f.id},f.text);
    }
    for(const d of docs)if(!d.archived&&FlowMemory.validId(d.id)&&Number.isSafeInteger(d.version)&&d.version>0)
      consider(d.updated,d.assistant?'助理文档':d.kind==='实验分析'?'实验分析':'文档更新','docs',{id:d.id,version:d.version},d.title);
    // The directory already has the single pointer without the note body.
    if(FlowMemory.pointer(note))consider(note.at,action(note),'memory',{id:note.id,version:note.version});
    if(notes.length)for(const n of FlowMemory.latest(notes).reverse()){
      const p=FlowMemory.pointer(n);
      if(!p||!!n.personal!==(row.visibility==='private'))continue;
      const origin=n.op==='verify'?n.verificationOrigin:n.origin;
      const when=origin?.kind==='message'&&FlowStory.time(origin.at);
      const extra=[n.segment?'第 '+n.segment+' 段':'',when?'原消息 '+when.slice(0,16):'',
        p.source!=='agent'&&FlowMemory.generated(n)?'AI 假设':''].filter(Boolean).join(' · ');
      consider(p.at,action(p),'memory',{id:p.id,version:p.version},n.op==='verify'&&n.result||n.text,extra);
    }
  }
  function latest(row,data={}){
    let best;
    collect(row,data,event=>{if(!best||event.ms>=best.ms)best=event;});
    return best;
  }
  function feed(row,data={}){
    const events=[];
    collect(row,data,(event,preview,origin)=>events.push({...event,
      preview:String(preview||'').replace(/\s+/g,' ').trim(),origin}));
    const stamps=new Set(),saves=new Set();
    // A document save also writes row.updated and a legacy log at the
    // same instant. Keep specific entries and distinct same-time notes.
    return events.reverse().sort((a,b)=>b.ms-a.ms).filter(e=>{
      if(e.source.type==='docs')saves.add(e.ms+'「'+e.preview+'」');
      if(e.label==='项目更新'&&(!e.preview&&stamps.has(e.ms)||
          /^(新建|更新)项目文档「/.test(e.preview)&&saves.has(e.ms+e.preview.slice(6))))return false;
      // Handwritten notes have an independent save transaction. They must
      // not hide a same-millisecond project change as notes are paged.
      if(e.source.type!=='memory')stamps.add(e.ms);
      return true;
    });
  }
  function display(stamp,today){
    const day=stamp.slice(0,10),sameYear=today.slice(0,4)===stamp.slice(0,4);
    if(day===today)return stamp.length===10?'今天':'今天 '+stamp.slice(11,16);
    return sameYear?day.slice(5).replace('-','/'):day.replaceAll('-','/');
  }
  function recentList(row,notes,today){
    const events=feed(row,{notes,docs:ProjectWriter.docs(row),feedback:feedbackRecords(),refs:demandReferences(row)});
    return events.slice(0,3).map(e=>{
      const {label,stamp,source,origin}=e;
      const version=source.version?' · v'+source.version:'';
      return '<a class="v-feed-entry" href="'+esc(FlowEvidence.href(row,source))+'">'+
        '<span><b>'+esc(label+version)+'</b><time title="'+esc(stamp)+'">'+esc(display(stamp,today))+'</time></span>'+
        (e.preview?'<span>'+esc(FlowEvidence.clip(e.preview,86))+'</span>':'')+
        (origin?'<small>'+esc(origin)+'</small>':'')+'</a>';
    }).join('')||'<small>暂无可查看的记录</small>';
  }
  return {latest,feed,display,recentList};
})();
