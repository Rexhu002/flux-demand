'use strict';
// Pure, read-only signals. Derive them again from the visible revision instead
// of maintaining a shadow project status or sending any data to a model.
globalThis.ProjectFocus=(()=>{
  const label={state:'状态核对',blocker:'阻塞',proposal:'变更建议',intake:'待收录',reconcile:'跟进核对',due:'到期跟进',source:'出处变化',review:'假设复核',analysis:'实验分析'};
  const order=Object.keys(label);
  const stamp=value=>ProjectDocs.mark(value);
  const time=v=>Date.parse(v)||0;
  const date=v=>time(v)?new Date(time(v)+8*3600000).toISOString().slice(0,10):'';
  const clip=(s,max=86)=>String(s||'').length>max?String(s).slice(0,max)+'…':String(s||'');
  const current=(item,stage)=>!item.segment||item.segment===stage?.number;
  const parts=list=>list.filter(Boolean).join(' · ');
  // A cheap, deliberately broad prefilter shared with SQLite. The phrase
  // check below only chooses candidates. FlowMemory.statusHint is authoritative.
  const statusTerms=[...new Set(['暂停','开始实验','启动实验','进入实验阶段','开始开发','进入开发阶段',
    '开工','结束','恢复','重启',...(globalThis.FlowProjectStates||[])])];
  const statusLimit=32;
  function cleared(text){
    return /^(?:今天|目前|确认|决定)?(?:需求|项目|实验)(?:已经|已|正式)?(?:恢复(?:了|推进|运行|开发)?|重启(?:了)?|取消暂停|不再暂停)(?:$|[。，,； ])/u.test(text.trim())&&
      !/[?？]|计划|可能|假设|如果|待确认|听说|预计/.test(text);
  }
  const latest=list=>list.slice().sort((a,b)=>time(b.updated)-time(a.updated))[0];
  const waits=text=>!/(?:不用|无需|不必|不要)等/.test(text)&&
    /(?:等|等到|待|等候|等待)(?:当前段|本段|实验|完整日|配对|分天|各版位|所有版位|这批|当天的|的)*数据(?:都|全部|完全|都已)?(?:齐全|补齐|出齐|到齐|完整|齐了)/.test(text);
  function compare(a,b){
    return order.indexOf(a.kind)-order.indexOf(b.kind)||String(a.date||'').localeCompare(b.date||'')||a.row.id-b.row.id;
  }
  // The batch view and the single-project view deliberately use the same
  // compact projection. Send only brief excerpts, not author IDs or histories.
  function compact(n){
    return {id:n.id,kind:n.kind,version:n.version,seq:n.seq,state:n.state,segment:n.segment||null,at:n.at,
      mine:!!n.mine,personal:!!n.personal,doc:n.doc||null,source:FlowMemory.sourceName(n),
      ...(n.origin?.kind==='document'?{extract:FlowExtract.ref(n)}:{}),
      text:clip(n.text,120),hint:FlowMemory.statusHint(n,''),wait:waits(n.text)};
  }
  // A resolved note and an open task are two separate facts. Never match
  // them by similar wording, or nag again once someone updated the task.
  const reviewed=n=>!!n&&!n.personal&&(n.kind==='blocker'&&n.state==='resolved'||
    n.kind==='hypothesis'&&['supported','refuted'].includes(n.state));
  const awaiting=(n,f)=>!!f&&reviewed(n)&&f.sourceMemory?.id===n.id&&f.sourceMemory.version<n.version&&
    ['待跟进','跟进中'].includes(f.status)&&!!time(f.updatedAt)&&time(f.updatedAt)<=time(n.at);
  function projectNotes(notes,{segment,personal,pending=[],linkedOnly=false}={}){
    const filtered=notes.filter(n=>n.state==='open'&&(n.kind==='blocker'||n.mine)&&
      (personal===undefined||!!n.personal===personal)).sort((a,b)=>b.seq-a.seq);
    const items=[];
    let limited=false,recovery;
    // A recent unrelated progress entry must not evict a status check.
    // A clear recovery cancels older hints without guessing the new state.
    const candidates=filtered.filter(n=>(n.kind==='progress'||n.kind==='decision')&&!n.origin&&
      (!n.segment||segment===undefined||n.segment===segment)&&statusTerms.some(w=>n.text.includes(w)));
    for(const n of candidates.slice(0,statusLimit)){
      if(cleared(n.text)){recovery=compact(n);break;}
      const status=FlowMemory.statusHint(n,'');
      if(status){items.push(compact(n));break;}
    }
    if(candidates.length>statusLimit)limited=true;
    for(const kind of ['progress','decision','hypothesis','blocker']){
      const group=filtered.filter(n=>n.kind===kind&&(kind==='blocker'||kind==='hypothesis'||n.origin?.kind==='document'));
      const room=8-Number(items[0]?.kind===kind);
      if(group.length>room)limited=true;
      for(const n of group.slice(0,room))items.push(compact(n));
    }
    // For a task already in the workspace only the thread and review state
    // are needed here. Do not redistribute the resolution or hypothesis.
    if(!personal&&(linkedOnly||pending.length)){
      const closed=notes.filter(n=>reviewed(n)&&(linkedOnly||pending.some(f=>awaiting(n,f)))).sort((a,b)=>b.seq-a.seq);
      if(closed.length>8)limited=true;
      for(const {id,kind,state,version,at} of closed.slice(0,8))items.push({id,kind,state,version,at,personal:false});
    }
    return {items,limited,...(recovery?{recovery}:{})};
  }
  function statusLog(row){
    return (row.logs||[]).reduce((last,l)=>/(?:^|；)状态由「|^确认需求状态/.test(l.text)&&
      time(l.at)>time(last?.at)?l:last,null);
  }
  function statusChange(row,item,stage){
    if(!item||!current(item,stage)||!item.mine||item.personal!==(row.visibility==='private')||
      item.state!=='open'||!['progress','decision'].includes(item.kind))return '';
    const hint=item.hint??FlowMemory.statusHint(item,'');
    if(!hint||hint===row.state||!time(item.at))return '';
    return time(statusLog(row)?.at)>=time(item.at)?'':hint;
  }
  function statusMatches(row,stage,items,reference){
    const latest=items.find(n=>n.hint);
    return !!latest&&latest.id===reference.id&&latest.version===reference.version&&
      !!reference.status&&statusChange(row,latest,stage)===reference.status;
  }
  function detect({row,stage,work,notes=[],docs=[],snapshot,topic,canSuggest=false,today}){
    if(row.archived||row.state==='已结束')return [];
    const list=[];
    const push=(kind,revision,props)=>{
      const id=stamp([row.id,row.created,kind,revision]);
      list.push({id,kind,row,label:parts([label[kind],props.note?.source]),...props});
    };
    const open=notes.filter(n=>n.state==='open'&&n.personal===(row.visibility==='private')).sort((a,b)=>b.seq-a.seq);
    const newest=open.find(n=>['progress','decision'].includes(n.kind)&&current(n,stage)&&n.hint);
    const desired=canSuggest&&statusChange(row,newest,stage);
    if(desired&&!topic?.status)push('state',[newest.id,newest.version,row.state,desired],{note:newest,desired,
      title:'手记提到「'+desired+'」，项目仍为「'+row.state+'」',
      reason:'你的记录「'+clip(newest.text)+'」。确认建议后才更新工作台。',action:'核对状态'});
    if(topic&&row.visibility!=='private'){
      const incoming=topic.observations;
      if(incoming?.count)push('intake',[incoming.latest,incoming.count,incoming.changed],{
        title:incoming.count+' 条项目线索待核对',action:'核对线索',
        reason:parts([incoming.changed&&incoming.changed+' 条收到后项目有变更','尚未收录，不参与项目简报与结论。'])});
      const labels=[topic.status&&'需求状态',topic.groups&&'实验分组或流量',topic.schedule&&'研发排期'].filter(Boolean);
      const count=topic.status+topic.groups+topic.schedule;
      if(count)push('proposal',[topic.newest,topic.updates,topic.stale,topic.status,topic.groups,topic.schedule],{
        title:labels.join('、')+' · '+count+' 条待确认',action:'核对建议',
        reason:parts([topic.stale&&topic.stale+' 条对应的需求已更新，需重新核对','建议尚未生效。收起提醒不会忽略原建议。'])});
    }
    const followUps=work?.recorded||[];
    for(const note of open.filter(n=>n.kind==='blocker')){
      if(followUps.some(f=>f.feedback?.sourceMemory?.id===note.id))continue;
      const follow=!note.personal&&row.visibility!=='private';
      const done=follow&&(work?.completed||[]).filter(f=>f.demandId===row.id&&f.status==='已处理'&&f.sourceMemory?.id===note.id)
        .sort((a,b)=>time(b.updatedAt)-time(a.updatedAt))[0];
      if(done){
        const stale=done.sourceMemory.version!==note.version;
        push('blocker',[note.id,note.version,done.id,done.updatedAt],{note,done,stale,
          title:clip(note.text,52),brief:stale?'跟进后手记已更新':'跟进已处理，请核对阻塞',
          action:stale||!note.mine?'查看跟进':'核对解决情况',
          reason:parts([date(done.updatedAt),'关联跟进已处理',stale?'关联的是较早版本，请核对最新手记':'原阻塞仍未标记解决'])});
        continue;
      }
      push('blocker',[note.id,note.version],{note,title:clip(note.text,64),action:follow?'记录跟进':'查看记录',
        reason:parts([note.segment&&'第 '+note.segment+' 段',current(note,stage)?'':'记录时的分段已结束',date(note.at),'尚未标记解决'])});
    }
    const checks=new Set();
    if(row.visibility!=='private'){
      const closed=new Map(notes.filter(reviewed).map(n=>[n.id,n]));
      for(const item of followUps){
        const task=item.feedback,note=closed.get(task?.sourceMemory?.id);
        if(!note||task?.demandId!==row.id||checks.has(task.id)||!awaiting(note,task))continue;
        checks.add(task.id);
        const caption=note.kind==='blocker'?'阻塞已解决':'假设已复核';
        const stale=task.sourceMemory.version+1!==note.version;
        push('reconcile',[task.id,task.updatedAt,note.id,note.version],{note,work:item,stale,date:item.date,
          title:clip(task.text,60),brief:caption+'，跟进仍为「'+task.status+'」',action:'核对跟进',
          reason:parts([date(note.at),caption,task.dueDate&&'跟进日期 '+task.dueDate,
            stale?'跟进关联了早期版本，请先核对手记变化':'请核对这项工作是否也已完成'])});
        if(checks.size===8)break;
      }
    }
    if(work?.lead?.date&&work.lead.date<=today&&!checks.has(work.lead.feedback?.id)){
      const item=work.lead,record=item.feedback||item.ref;
      push('due',[item.label,item.date,item.text,record?.id,record?.updatedAt||record?.at],{work:item,date:item.date,
        title:clip(item.text||item.label,64),action:record?'更新跟进':'查看安排',
        reason:parts([item.label,item.date,item.date===today?'今天到期':'已逾期'])});
    }
    const segment=stage?.number;
    const changed=new Set();
    for(const note of open.filter(n=>n.mine&&n.kind!=='blocker'&&n.extract)){
      const source=FlowExtract.change(note,docs);
      if(!source?.reason)continue;
      changed.add(note.id);
      push('source',[note.id,note.version,note.doc.id,source.doc?'changed':'unavailable'],{
        note,doc:source.doc,title:clip(note.text,64),action:'核对原文',
        reason:parts(['摘录自 v'+note.doc.version,source.doc&&'「'+clip(source.doc.title,48)+'」',source.reason,
          '已保存内容不会自动修改。'])});
    }
    const analyses=docs.filter(d=>!d.archived&&d.kind==='实验分析'&&d.basis?.segment===segment);
    const observing=!!(row.state==='实验中'&&row.visibility!=='private'&&snapshot?.overviewKey&&
      snapshot.segment===segment&&snapshot.pairedThrough&&snapshot.lines?.length&&!snapshot.failed);
    const matching=observing&&latest(analyses.filter(d=>d.basis.scope==='overview'&&d.basis.key===snapshot.overviewKey));
    for(const note of open.filter(n=>n.kind==='hypothesis'&&n.mine)){
      if(changed.has(note.id))continue;
      if(note.wait??waits(note.text)){
        if(!observing||note.segment!==segment||snapshot.incomplete!==false)continue;
        push('review',[note.id,note.version,snapshot.overviewKey],{note,doc:matching||undefined,snapshot,
          title:clip(note.text,64),action:'复核假设',
          reason:'第 '+segment+' 段已到的完整自然日均有主指标配对数据。请核对实验，不代表假设已获支持。'});
        continue;
      }
      const linked=!note.extract&&note.doc&&docs.find(d=>d.id===note.doc.id&&!d.archived&&d.version>note.doc.version);
      const related=note.segment&&note.segment===segment&&matching&&time(matching.updated)>time(note.at)&&
        matching.id!==note.doc?.id&&matching;
      const doc=linked||related;
      if(!doc)continue;
      push('review',[note.id,note.version,doc.id,doc.version],{note,doc,title:clip(note.text,64),action:'复核假设',
        reason:(linked?'关联文档从 v'+note.doc.version+' 更新至 v'+doc.version:'第 '+segment+' 段有新分析'+(snapshot.incomplete?'（配对未齐）':''))+
          '「'+clip(doc.title,48)+'」。是否相关、能否支持该想法，需要你判断。'});
    }
    if(observing&&!matching&&!stage.conclusion?.trim()&&!stage.collected&&!stage.experimentDecisions?.length){
      const prior=latest(analyses.filter(d=>d.basis.scope==='overview'&&d.basis.source===snapshot.source&&
        d.basis.method===snapshot.method&&d.basis.metric===snapshot.analysisMetric));
      const cutoff=snapshot.pairedThrough;
      const title=prior?(cutoff>prior.basis.last?'实验有了新的配对日':'实验概览与上次分析有变化'):
        snapshot.incomplete?'已有部分配对数据，可先写分析':'本段已有配对数据，可写分析';
      const cover=[...new Set(snapshot.coverage.map(s=>s.split(' · ').slice(1).join(' · ')))];
      const source=snapshot.source==='external'?'外部取数':'工作区数据';
      const coverage=cover.length===1&&cover[0]?cover[0]:'最近配对日 '+cutoff;
      const method=snapshot.method==='did'?'DID':'普通实验';
      push('analysis',snapshot.overviewKey,{snapshot,doc:prior,title,action:prior?'按新数据起草':'写分析',
        brief:parts(['第 '+segment+' 段',method,coverage]),reason:parts([source,'第 '+segment+' 段',method,coverage,
          snapshot.incomplete?'配对覆盖不全，需核对缺口':'',prior?'原分析会保留':'尚未关联本次概览的分析文档'])});
    }
    return list.sort(compare);
  }
  // Acknowledgements are personal and tied to an exact item revision. Storage
  // contains opaque display keys and dates, never project text, SID or results.
  function dispositions(saved,today){
    const out=new Map();
    if(Array.isArray(saved))for(const item of saved.slice(-500)){
      if(item&&typeof item.id==='string'&&/^[a-z0-9-]{3,32}$/.test(item.id)&&
          (item.until==='skip'||/^\d{4}-\d\d-\d\d$/.test(item.until)&&item.until>today))out.set(item.id,item.until);
    }
    return out;
  }
  function reply(items,{single,muted,warning,limited}){
    const pending=items.filter(t=>!muted.has(t.id));
    const unique=new Set(),seenMetrics=new Set();
    const lines=[];
    for(const t of pending){
      if(!single&&unique.has(t.row.id))continue;
      unique.add(t.row.id);
      if(lines.length>=4)continue;
      const kind=t.kind;
      const source=!single?{type:'project',id:t.row.id}:t.note?{type:'memory',id:t.note.id,version:t.note.version}:kind==='intake'?{type:'intake'}:
        {type:kind==='proposal'?'inbox':kind==='analysis'?'experiments':'follow'};
      const title=single?t.label:'AD-'+t.row.id+' · '+clip(t.row.title,32)+' · '+t.label;
      const values=single&&!seenMetrics.has(t.snapshot?.overviewKey)&&t.snapshot?.readings?.slice(0,3).map(v=>v.group+' '+v.formatted);
      if(values?.length)seenMetrics.add(t.snapshot.overviewKey);
      const detail=kind==='proposal'?'待确认，尚未生效':t.reason;
      lines.push({title,source,pending:kind==='proposal',text:[t.title,single||kind==='due'?detail:t.brief,
        values?.length?parts([t.snapshot.metricLabel,t.snapshot.method==='did'?'DID':'普通实验',...values]):''].filter(Boolean).join('\n')});
    }
    const hidden=items.length-pending.length;
    const notice=parts([!lines.length&&(warning?'暂未找到其他提醒':'当前核对范围内没有待处理提醒'),
      pending.length>lines.length&&(single?'还有 '+(pending.length-lines.length)+' 条未展开':'每个项目先列一项，共 '+unique.size+' 个项目'),
      hidden&&hidden+' 条已收起',limited,warning,'仅供核对，不会改动项目']);
    return {title:single?'本项目需要关注':'共享项目需要关注',lines,notice,privateOnly:true,focus:true};
  }
  return {label,detect,compare,projectNotes,awaiting,statusChange,statusMatches,statusLog,statusTerms,statusLimit,dispositions,waits,reply};
})();
