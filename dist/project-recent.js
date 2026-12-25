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
  function latest(row,{docs=[],feedback=[],refs=[],note}={}){
    let best;
    function consider(at,label,type,meta={}){
      const stamp=FlowStory.time(at);
      if(!stamp)return;
      const ms=Date.parse(stamp.length===10?stamp+'T00:00:00+08:00':at);
      if(best&&best.ms>ms)return;
      best={ms,stamp,label,source:{type,...meta}};
    }
    consider(row.created,'项目创建','history');
    if(row.updated!==row.created)consider(row.updated,'项目更新','history');
    for(const log of row.logs||[])if(log.text)consider(log.at,
      globalThis.DemandTimeline?.statusChange(log)?'状态变更':'项目更新','history');
    for(const stage of [...(row.segmentHistory||[]),row]){
      if(stage.closedAt)consider(stage.closedAt,'分段切换','experiments');
      if(stage.conclusion)consider(stage.conclusionChangeAt,'实验结论','follow');
      for(const decision of stage.experimentDecisions||[])if(decision.outcome)consider(decision.at,'实验决策','follow');
    }
    if(row.visibility!=='private'){
      for(const r of refs)if(r.id)consider(r.at,r.lines?.length?'实验引用':'实验跟进','follow',{task:'review',id:r.id});
      for(const f of feedback)if(f.demandId===row.id&&f.id)consider(f.updatedAt||f.createdAt,
        f.status==='已处理'?'跟进已完成':'跟进记录','follow',{task:'feedback',id:f.id});
    }
    for(const d of docs)if(!d.archived&&FlowMemory.validId(d.id)&&Number.isSafeInteger(d.version)&&d.version>0)
      consider(d.updated,d.assistant?'助理文档':d.kind==='实验分析'?'实验分析':'文档更新','docs',{id:d.id,version:d.version});
    if(FlowMemory.pointer(note))consider(note.at,action(note),'memory',{id:note.id,version:note.version});
    return best;
  }
  function display(stamp,today){
    const day=stamp.slice(0,10),sameYear=today.slice(0,4)===stamp.slice(0,4);
    if(day===today)return stamp.length===10?'今天':'今天 '+stamp.slice(11,16);
    return sameYear?day.slice(5).replace('-','/'):day.replaceAll('-','/');
  }
  return {latest,display};
})();
