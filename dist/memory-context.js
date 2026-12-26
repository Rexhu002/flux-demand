'use strict';
// Assemble evidence at read time under the current account. No indexed copies
// of the IM inbox, PRD targets, drafts, or mutable experiment results.
globalThis.ProjectContext=(()=>{
  const evidence=FlowEvidence;
  const scope=page=>page.next?'只读取最近一页，可在项目记忆中搜索更早的记录。':'';
  function from(row,heads=[],items=[],messages=[],snapshot=null){
    const stages=hasLinkedExperiment(row)?allSegments(row):[];
    const info=projectProgress.one(row);
    const recorded=FlowMemory.latest([...heads,...items]);
    const refs=info.refs||[];
    const records=evidence.gather({row,stages,docs:ProjectWriter.docs(row),notes:recorded,messages,snapshot,refs,
      feedback:row.visibility==='private'?[]:feedbackRecords(),
      tasks:[...info.recorded.map(item=>({...item,owner:item.ref?item.owner:assignmentDisplay(item.owner)})),info.plan].filter(Boolean)});
    return {row,records,stages,owner:demandOwnerText(row)};
  }
  async function numbers(row){
    const ref=await ProjectWriter.readSnapshot(row);
    if(!ref)return;
    return {segment:ref.segment,at:ref.time,title:['第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',
      ref.method==='did'?'DID 相对净变化':'普通实验',ref.places?.join('、')].filter(Boolean).join(' · '),
      text:[referencePeriodText(ref.period),...ref.lines,...ref.coverage,ref.versions.length?'配置版本 '+ref.versions.join('、'):''].filter(Boolean).join('\n')};
  }
  // Read at most one page per gesture. A history lookup never asks the
  // experiment adapter for new numbers or includes unreviewed observations.
  async function story(row,older,lookup={}){
    const store=FlowMemoryStore.open(row);
    const scoped=!!(lookup.topic||lookup.origin);
    const [page,inbox]=await Promise.all([
      store.load({view:'story',limit:100,...lookup,...(older?.next?{before:older.next}:{})}).catch(error=>{
        if(older||[401,403,404].includes(error.status))throw error;
        return {items:[],failed:true};
      }),
      older?.inbox||(scoped?{messages:[]}:ProjectInbox.evidence(row,{historyOnly:true}).catch(()=>({messages:[],failed:true})))
    ]);
    if(!store.current())throw Error('项目已切换，请重新查看。');
    if(page.version&&store.expected&&store.expected!==page.version)throw Error('项目已更新，请刷新工作台后再回顾。');
    const items=[...(older?.items||[]),...page.items];
    const context=from(row,[],items.filter(n=>!n.replacedBy),inbox.messages);
    context.previous=items.filter(n=>n.replacedBy);
    const notice=[page.failed?'手记暂未读取':page.next?'部分手记尚未加载':null,
      inbox.failed?'已处理建议暂未读取':inbox.limited?'已处理建议仅查最近一页':null].filter(Boolean).join(' · ');
    return {events:FlowStory.build(context),next:page.next,items,inbox,notice,stages:context.stages,lookup,
      failed:!!(page.failed||inbox.failed),point:ProjectReading.read(row)};
  }
  function recap(data,filter,limit,diff){
    if(filter.since)diff??=ProjectReading.compare(data,data.point);
    const result=FlowStory.answer(filter.since?diff.events:data.events,filter,limit);
    const context=filter.since&&ProjectReading.describe(data.point,diff);
    result.notice=[data.notice,context,(!filter.since||data.point)&&result.notice].filter(Boolean).join(' · ');
    return result;
  }
  const canUpdate=row=>!!row&&projectProgress.canCopy(row)&&!row.archived&&(demoMode||!!workspaceState.access?.managementRole);
  const workMark=row=>FlowMemory.workMark(feedbackRecords().filter(f=>f.demandId===row.id));
  async function ask(row,question){
    const store=FlowMemoryStore.open(row);
    const lookup=globalThis.ProjectLibrary?.parse(question);
    if(lookup)return ProjectLibrary.read(row,lookup);
    const period=globalThis.ProjectPeriod?.forProject(question,row);
    if(period)return ProjectPeriod.read(row,period,store);
    if(evidence.briefQuestion(question)==='update'){
      if(!canUpdate(row)||!store.current())
        return {title:'暂不提供同步稿',lines:[],privateOnly:true,notice:'仅支持有管理权限的共享项目。'};
      const page=await store.load({limit:100,shared:1});
      if(!store.current()||!store.expected||page.version!==store.expected||page.archived||page.personal)
        throw Object.assign(Error('项目或权限已变化，请重新进入项目。'),{staleWorkspace:true});
      if(!Number.isSafeInteger(page.cutoff))throw Error('当前服务无法核对同步稿，请先升级工作台。');
      globalThis.MemoryPanel?.observe?.(row,page);
      const update=ProjectUpdate.build({...from(row,page.heads,[...page.items,...(page.decisionPair||[])]),feedback:feedbackRecords(),docs:ProjectWriter.docs(row),
        sample:demoMode,partial:!!page.next});
      return {...update,demandVersion:page.version,workMark:workMark(row),cutoff:page.cutoff,day:reportToday()};
    }
    if(globalThis.ProjectDocReview?.question(question))return ProjectDocReview.answer(row);
    const transition=globalThis.ProjectTransitions?.question(question);
    if(transition)return ProjectTransitions.read(row,transition,store,statusStamp(row));
    if(FlowMemory.statusQuestion(question)){
      if(!store.current())throw Error('项目已切换，请重新提问。');
      const queue=!!(!row.archived&&row.visibility!=='private'&&(demoMode||workspaceState.access?.managementRole));
      const [[projection],topic]=await Promise.all([
        row.archived?[]:FlowMemoryStore.attention([row]).catch(error=>{
          if([401,403,404].includes(error.status))throw error;
          return [{error:true}];
        }),
        queue?ProjectIntake.queue(row).catch(()=>null):null
      ]);
      if(!store.current())throw Error('项目已切换，请重新提问。');
      if(!row.archived&&!projection?.error&&(!projection||projection.demand!==row.id||!store.expected||projection.version!==store.expected))
        throw Object.assign(Error('项目或可见权限已变化。'),{staleWorkspace:true});
      const timing=/实验|上线/.test(question)&&hasLinkedExperiment(row);
      const result=evidence.statusReply(row,{owner:demandOwnerText(row),stage:!timing&&hasLinkedExperiment(row)?activeSegment(row).number:null,
        projection,queue,topic});
      if(timing)result.lines.splice(1,0,{group:'experiment',title:'本段实验配置',
        text:FlowProjectChat.experimentWindow(row),source:{type:'experiments'}});
      if(queue)result.queueMark=topic?ProjectIntake.queueMark(topic):null;
      result.registration=statusStamp(row);
      if(queue&&topic&&!topic.status&&ProjectInbox.canTalk(row)&&!workspaceState.access?.publicReadOnly){
        const note=projection?.items?.find(n=>n.hint);
        const hint=ProjectFocus.statusChange(row,note,activeSegment(row));
        if(hint)result.suggestion={id:note.id,version:note.version,hint};
      }
      return result;
    }
    const queue=evidence.queueQuestion(question);
    if(queue){
      if(!store.current()||row.visibility==='private'||row.archived||workspaceState.access?.restricted)
        return {queue:true,title:'待核对事项',lines:[],notice:'仅共享且未归档的项目可以查阅待核对事项。'};
      if(!demoMode&&!workspaceState.access?.managementRole)
        return {queue:true,title:'待核对事项',lines:[],notice:'仅公司管理员和超级管理员可查阅待核对事项汇总。'};
      const summary=await ProjectIntake.queue(row).catch(()=>null);
      if(!store.current())throw Error('项目已切换，请重新提问。');
      return {...evidence.queueReply(queue,summary),queueMark:summary?ProjectIntake.queueMark(summary):null};
    }
    if(FlowMemory.attentionQuestion(question))return ProjectAttention.reply(row,question);
    if(evidence.historyQuestion(question)){
      if(!store.current()||row.visibility==='private'||workspaceState.access?.restricted)return {
        title:'类似项目',lines:[],notice:'仅在可共享的项目内查找同空间历史项目。'};
      const projects=rows.filter(r=>r.id!==row.id&&r.visibility!=='private').map(r=>({row:r,stages:allSegments(r)}));
      let predecessors,unavailable=false;
      if(globalThis.ProjectLineage){
        try{predecessors=await ProjectLineage.read(row);}catch{unavailable=true;}
      }
      const selected=FlowLessons.select(row,projects,question,predecessors?.items);
      if(selected.explicit&&unavailable)throw Error('上期项目暂时无法核对，请重试。');
      const verified=await FlowMemoryStore.lessons(row,selected.list.map(c=>c.row));
      if(!store.current())throw Error('项目已切换，请重新提问。');
      if(predecessors?.items?.length){
        // Recheck every hop before returning a saved statement. Never use an
        // old graph if an intermediate project became private during the read.
        const now=await ProjectLineage.read(row);
        const signature=graph=>JSON.stringify(graph.items.map(n=>[n.id,n.version,n.edge,n.depth,n.notes]));
        if(!store.current()||signature(now)!==signature(predecessors))throw Error('上期依据已变化，请重新查阅。');
      }
      const reply=FlowLessons.recall(selected,verified,ProjectWriter.docs);
      if(unavailable)reply.notice+='承接关系暂未能核对。';
      if(predecessors?.next||predecessors?.truncated)reply.notice+='上期只查了首批，跟进与结论可继续翻页。';
      if(demoMode&&reply.lines.length)reply.notice='模拟材料 · '+reply.notice;
      return reply;
    }
    if(FlowStory.question(question)||FlowStory.incoming(question)){
      const filter=FlowStory.filters(question,hasLinkedExperiment(row)?allSegments(row):[]);
      const data=await story(row,null,FlowStory.lookup(filter));
      const answer=recap(data,filter);
      // A shortcut, never another line of evidence or part of a shared draft.
      if(filter.origin)answer.review=ProjectIntake.related(row,filter);
      return answer;
    }
    const request=evidence.briefQuestion(question);
    if(request==='owner')return {title:'项目负责人',lines:[{group:'status',title:'工作台登记',text:demandOwnerText(row),
      source:{type:'overview'}}],notice:'跟进事项可另行指派。'};
    // Never mix a mentioned action with an assigned task. Only request the
    // specific note kind, no experiment, inbox or model traffic for this lookup.
    const filter=request==='actions'?{kind:'action'}:evidence.noteFilter(question);
    const summary=!filter&&(request||/进展|简报|近况|进度|最近|汇总|复盘|回顾|怎么样|项目摘要/.test(question));
    const useData=summary||!filter&&/效果|数据|表现|涨幅|指标|消耗|转化|点击|CTR|CPA|CVR|结果|覆盖/i.test(question);
    const useInbox=request!=='actions'&&/消息|如流|群里|群聊|待确认|建议/.test(question);
    const [page,inbox,snapshot]=await Promise.all([
      store.load({limit:100,...filter}).catch(error=>{
        if([401,403,404].includes(error.status))throw error;
        return {items:[],heads:[],failed:true};
      }),
      useInbox?ProjectInbox.evidence(row).catch(()=>({messages:[],failed:true})):null,
      useData?numbers(row).catch(()=>({failed:true})):null
    ]);
    if(!store.current())throw Error('项目已切换，请重新提问。');
    if(page.version&&store.expected&&store.expected!==page.version)throw Error('需求有新版本，请刷新工作台后再提问。');
    const ctx=from(row,page.heads,[...page.items,...(page.decisionPair||[])],inbox?.messages||[],snapshot?.failed?null:snapshot);
    const result=evidence.answer(question,{...ctx,inboxFailed:inbox?.failed});
    if(filter&&filter.kind!=='action'&&page.failed&&!result.lines.length){
      const title={blocker:'阻塞记录',decision:'决定记录',hypothesis:'假设记录'}[filter.kind];
      return {title:title+'暂不可用',lines:[],notice:'这次未能读取手记，无法判断'+(filter.kind==='blocker'?'阻塞状态':'记录内容')+'。请稍后重试。'};
    }
    if(result.contextNote){
      const decision=result.lines[0]?.item;
      delete result.contextNote;
      try{
        const related=await store.companions(decision.id,decision.version);
        const evidenceLines=related.filter(n=>['blocker','progress'].includes(n.kind)&&!FlowMemory.generated(n))
          .sort((a,b)=>Number(b.kind==='blocker')-Number(a.kind==='blocker')).slice(0,2).map(n=>{
            const line=evidence.note(n);
            return {...line,title:'同次记录 · '+line.title,text:evidence.clip(line.text,240)};
          });
        if(evidenceLines.length){
          result.title='放量决定与同次记录';
          result.lines.splice(1,0,...evidenceLines);
          result.lines=result.lines.slice(0,4);
          result.notice='同次记录可供回看，具体原因待核对。';
        }
      }catch(error){
        if(!store.current()||[401,403,404,409].includes(error.status))throw error;
        result.notice+=' 同次记录未能核对。';
      }
    }
    result.notice=[result.notice,page.failed?'个人和团队记录读取失败。':scope(page),
      inbox?.limited?'消息仅取最近一页。':'',snapshot?.failed?'未能读取最新实验概览。':''].filter(Boolean).join(' ');
    if(result.lines.some(r=>r.item?.personal)&&row.visibility!=='private')result.privateOnly=true;
    return result;
  }
  const statusStamp=row=>row&&ProjectDocs.mark([row.id,row.state,demandOwnerText(row),activeSegment(row).number,
    FlowMemoryStore.open(row).expected,ProjectFocus.statusLog(row)?.at]);
  const reviewRequired=reply=>!!reply.paper?.reviewOnly||!!reply.queue||!!reply.statusCheck||reply.lines.some(r=>r.pending||r.group==='message'&&!r.approved||r.source.type==='intake');
  function draftText(reply,row){
    if(reviewRequired(reply))throw Error('请先核对待处理事项，已收录的手记可用于文档。');
    // A captured excerpt is quoted text. Only the link to the authorized
    // source below should become a clickable Markdown citation.
    const quote=s=>String(s||'').replace(/\[([^\]\n]+)\]\(/g,'［$1］(')
      .replace(/(^|\n)\s*([#>*-]+|\d+\.)\s+/g,'$1· ');
    const label=r=>({memory:'项目记忆',experiments:'实验与分析',follow:'跟进与结论',history:'变更记录',
      inbox:'项目建议',intake:'待收录线索',docs:'项目文档',overview:'概览'})[r.source.type];
    const parts=reply.lines.map(r=>{
      const {version}=r.source;
      const href=evidence.href(row,r.source);
      const info=['['+label(r)+(version?' v'+version:'')+']('+href+')',r.local?.slice(0,16)||r.at&&activityTime(r.at)];
      if(r.task?.type==='follow')info.push('[关联跟进]('+evidence.href(row,r.task)+')');
      const lines=r.measurement?.map(quote).join('\n');
      const sample=lines?'\n\n'+(lines.length<=18000?lines:'原引用明细较长，请从下方手记版本查看完整数据。'):'';
      return '## '+quote(r.title).replace(/[\r\n]+/g,' ')+'\n'+quote(r.text)+sample+'\n\n> 依据 · '+info.filter(Boolean).join(' · ');
    });
    return [...parts,reply.notice].filter(Boolean).join('\n\n');
  }
  const stale=(message,workspace=false)=>Object.assign(Error(message),{staleEvidence:true,staleWorkspace:workspace});
  // Local answers may remain open while another device withdraws or edits a
  // note. Recheck the latest visible revisions before creating a new draft.
  // Historical excerpts are pinned to their old version, but are allowed
  // only while the head observed at lookup time is still current.
  async function verify(row,reply,active,action='未创建草稿'){
    const store=FlowMemoryStore.open(row),outdated=ProjectSync.reading();
    const overview=reply.update||reply.period||reply.summary;
    const checkWork=overview||reply.paper?.workMark;
    if(reply.update&&!canUpdate(row)||overview&&store.expected!==reply.demandVersion)
      throw stale('项目或权限有变化，'+action+'。',true);
    if(reply.library&&!ProjectLibrary.current(row,reply))throw stale('文档已变化，'+action+'。',true);
    if(reply.paper&&!ProjectPaper.current(row,reply.paper))throw stale('原文已变化，'+action+'。',true);
    const notes=reply.lines.filter(r=>r.source.type==='memory');
    if(reply.update)for(const r of reply.lines)if(r.basis)notes.push({source:r.basis});
    const tasks=reply.lines.filter(r=>r.source.type==='follow'&&r.source.task==='feedback');
    const ids=lines=>[...new Set(lines.map(r=>r.source.id))].join(',');
    let data;
    try{
      data=await store.load({view:'versions',...(checkWork?{shared:1,work:1}:{}),...(notes.length?{threads:ids(notes)}:{}),
        ...(tasks.length?{feedback:ids(tasks)}:{})});
    }catch(error){
      if([401,403,404].includes(error.status))throw stale('已无法读取原项目，请刷新工作台核对权限。',true);
      throw Error('暂时无法核对依据，'+action+'。请稍后重试。');
    }
    if(!active())return false;
    if(!store.current()||!store.expected||data.version!==store.expected||(reply.summary?data.archived!==!!row.archived:data.archived)||
       data.personal!==(row.visibility==='private')||reply.update&&!canUpdate(row))throw stale('项目或权限有变化，'+action+'。',true);
    if(!Array.isArray(data.items)||!Array.isArray(data.feedback))
      throw Error('服务尚未提供依据版本，'+action+'。请核对工作台版本。');
    if(checkWork&&typeof data.workMark!=='string')throw Error('服务尚不能核对项目跟进，'+action+'。请核对工作台版本。');
    if(checkWork&&(data.workMark!==(reply.paper?.workMark||reply.workMark)||workMark(row)!==data.workMark))
      throw stale('跟进已更新，'+action+'。',true);
    if(overview&&(!Number.isSafeInteger(data.cutoff)||data.cutoff!==reply.cutoff||reply.day!==reportToday()))
      throw stale('项目手记或日期有变化，请重新整理。');
    if(reply.library&&!ProjectLibrary.current(row,reply))throw stale('文档已变化，'+action+'。',true);
    if(reply.paper&&!ProjectPaper.current(row,reply.paper))throw stale('原文已变化，'+action+'。',true);
    if(outdated(reply,row.id)||notes.some(r=>{
      const head=data.items.find(n=>n.id===r.source.id);
      const expected=r.headVersion||r.item?.headVersion||r.item?.version||r.source.version;
      return !head||head.state==='withdrawn'||head.version!==expected;
    }))throw stale('手记已更正、撤回或不再可见，请重新查阅。');
    if(tasks.some(({source:s})=>!data.feedback.some(f=>f.id===s.id&&f.updatedAt===s.updatedAt&&f.status===s.status)))
      throw stale('跟进已更新，'+action+'。',true);
    return true;
  }
  function verifyPaper(row,reply,active){
    return verify(row,reply,active,'未打开跟进');
  }
  function verifyUpdate(row,reply,active){
    if(!reply?.update||reply.privateOnly||reviewRequired(reply))throw stale('此内容不适合整理为同步稿。');
    return verify(row,reply,active,'未复制');
  }
  function verifySummary(row,record,active){
    if(!projectProgress.canCopy(row)||record.row!==row||!record.store.current())throw stale('当前项目已变化，未复制。',true);
    const lines=record.heads.map(n=>({source:{type:'memory',id:n.id,version:n.version}}));
    return verify(row,{summary:true,lines,cutoff:record.cutoff,day:reportToday(),
      demandVersion:record.store.expected,workMark:workMark(row)},active,'未复制');
  }
  function draft(row,reply,active=()=>true){
    if(reply.lessons)throw Error('历史项目仅供回查，请在原项目核对来源。');
    if(reply.privateOnly)throw Error('回答含仅自己可见的记录，不能写入共享文档。');
    if(reviewRequired(reply))throw Error('请先核对待处理事项，已收录的手记可用于文档。');
    return verify(row,reply,active).then(ok=>{
      if(!ok||!active())return false;
      ProjectWriter.assistantDraft(row,row.title+' · '+reply.title.replace(row.title+' · ',''),draftText(reply,row));
      return true;
    });
  }
  return {from,ask,draft,draftText,story,recap,reviewRequired,statusStamp,canUpdate,verifyUpdate,verifySummary,verifyPaper};
})();
