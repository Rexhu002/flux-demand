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
  // A closed set of phrases avoids treating a paused job, a campaign or
  // another project's history as the selected project's status transition.
  const stateWords=/产品方案设计|技术\/设计方案产出|待排期|开发中|实验中|暂停|已结束/g;
  function question(raw){
    if(typeof raw!=='string'||raw.length>150||/[\r\n]|(?:历史|之前|以前|上个|过去)(?:的)?(?:项目|需求)/.test(raw))return;
    const q=raw.replace(/[\s，,]/g,'').replace(/^AD-\d+/i,'').replace(/[?？。!！]+$/,'')
      .replace(/^(?:请问|请|帮我|帮忙|我想|麻烦|能否|看看|看一下|查看|查一下|回顾|整理|列出|了解|一下)*/,'');
    const states=q.match(stateWords)||[];
    const bare=q.replace(stateWords,'').replace(/(?:这个|这条|当前|该|本)?(?:项目|需求)的?/g,'');
    const words=bare.replace(/上一次|最近一次|最后一次|上次|最近|最后|之前|历史|当时|曾经|总共|一共|共计|发生|记录|明细|过程|路径|时间线|情况|状态|阶段|哪一?次|哪一?个|几次|多少次|哪些|什么|谁|何时|哪天|几号|几点|为啥|为什么|为何|怎么|如何|原因|依据|时候|确认|转入|进入|调整|修改|更新|变更|更改|变化|变动|改变|流转|切换|恢复|重新|改|调|变|切|转|前|后|成|为|至|到|从|由|有|是|把|的|了|呢|啊|呀|啥/g,'');
    if(words||states.length>2)return;
    const history=/状态(?:变更|变化|变动|调整|流转|更新|修改|改变)(?:记录|明细|历史|过程|路径|时间线|情况)?(?:呢|有哪些|是什么|了几次)?$/.test(q);
    const asking=/谁|何时|什么时候|哪天|几号|几点|为什么|为啥|为何|原因|依据|怎么|如何|几次|多少次|从哪|之前是|前是|有哪些/.test(q);
    if(!history&&!asking)return;
    const list=/几次|多少次|记录|明细|历史|过程|路径|时间线|有哪些/.test(q)||history&&!asking&&!/上一?次|最近一次|最后一次/.test(q);
    if(states.length===2){
      if(!/从|由|改成|转为|调整到|变成/.test(q))return;
      return {from:states[0],to:states[1],list};
    }
    if(/恢复/.test(q))return {from:'暂停',list};
    const to=states[0];
    if(to&&to!=='暂停'&&!/调整|进入|变为|改为|转为|切到|改成|状态/.test(q))return;
    if(!to&&!history&&!(/(?:状态|阶段)/.test(q)&&/改|调|变|转|更|之前/.test(q)))return;
    return {to,list};
  }
  const invalid=()=>Object.assign(Error('项目或可见权限已变化。'),{staleWorkspace:true});
  // Excerpts are displayed only for an exact active revision. An older,
  // corrected or withdrawn source stays accessible through its history link.
  function citation(t,page){
    const s=t.memory,edition=page?.edition,n=page?.items?.find(n=>n.id===s.id&&n.version===s.version);
    if(!n||n.personal||n.origin||edition?.revision!==s.version||!Number.isSafeInteger(edition.latest)||edition.latest<s.version)return;
    const withdrawn=edition.state==='withdrawn',changed=edition.latest!==s.version;
    const safe=!changed&&!withdrawn&&edition.state==='open'&&n.state==='open'&&
      FlowMemory.statusHint(n)===(t.original||t.to);
    return {group:'note',title:'当时的手记 · v'+s.version,source:s,at:n.at,historical:!safe,
      text:withdrawn?'原手记已撤回，请按需回查历史版本。':changed?'此后已有 v'+edition.latest+'，请核对当时与最新说法。':
        safe?FlowEvidence.clip(n.text,320):'仅保留原版本入口，请回到手记核对。'};
  }
  function select(row,query,messages){
    const {logs}=collect(row,messages);
    const changes=[...logs.values()].filter(t=>(!query.to||query.to===t.to)&&(!query.from||query.from===t.from))
      .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    return {changes,pick:changes.slice(query.list?-8:-1)};
  }
  // At most one additional page for the story. A direct question selects
  // its own time range first, even if the matching audit event is very old.
  function times(row,query,messages){
    const {changes,pick}=select(row,query||{},messages);
    return [...new Set((query?pick:changes).filter(t=>t.label&&!t.receipt&&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t.at)).map(t=>t.at))].slice(-20);
  }
  function result(row,query,inbox,registration){
    const {changes,pick}=select(row,query,inbox?.messages);
    const title=query.list?(query.to?'进入「'+query.to+'」':query.from?'离开「'+query.from+'」':'状态变更记录')+' · '+changes.length+' 次':'最近一次状态变更';
    const lines=pick.map(t=>({group:'change',title:describe(t),at:t.at,local:FlowStory.time(t.at),
      text:attribution(t)||'记录中没有操作人',source:t.receipt?{type:'inbox',id:t.receipt,status:'approved',receipt:true}:{type:'history'}}));
    const missing=(!lines.length?'没有找到'+(query.from?'从「'+query.from+'」':'')+(query.to?'进入「'+query.to+'」':'')+'的状态变更记录。':'');
    const notices=[missing,changes.length>pick.length&&query.list?'展示最近 '+pick.length+' 次。':'',
      inbox?.failed?'未读取到处理记录，只展示操作记录。':inbox?.limited?'建议来源仅核对了最近一页。':''];
    return {reply:{title,lines,registration,statusCheck:true,transition:true,story:true,filter:{kind:'change'}},
      selected:pick.length===1?pick[0]:null,notices};
  }
  async function read(row,query,store,registration){
    // Revalidate the current workspace even when there is no associated
    // message or the project has no recorded status change.
    const current=()=>{if(!store.current())throw invalid();};
    current();
    const stamps=!row.archived&&row.visibility!=='private'&&ProjectInbox.canTalk(row)?times(row,query):[];
    const [[version],inbox]=await Promise.all([
      row.archived?store.load({limit:1}).then(page=>[page]):FlowMemoryStore.attention([row]),
      stamps.length?ProjectInbox.evidence(row,{historyOnly:true,statusAt:stamps}).catch(error=>{
        if([401,403,404].includes(error.status))throw invalid();
        return {messages:[],failed:true};
      }):null
    ]);
    current();
    if(!version||!store.expected||version.version!==store.expected||!row.archived&&version.demand!==row.id)throw invalid();
    const {reply,selected,notices}=result(row,query,inbox,registration);
    if(selected?.memory){
      const ref=selected.memory;
      const page=await store.load({history:ref.id,revision:ref.version}).catch(error=>{
        if([401,403].includes(error.status))throw invalid();
        return null;
      });
      current();
      if(page&&page.version!==store.expected)throw invalid();
      const linked=citation(selected,page);
      if(linked)reply.lines.push(linked);
      else notices.push('对应版本暂时无法读取。');
    }
    if(selected)notices.push(selected.memory?'手记记录的是当时的说法，不能推断未写明的原因。':
      selected.label&&!selected.receipt?'没有核对到这次变更的唯一确认记录。':'没有关联的原因记录。');
    notices.push('仅统计工作台的状态变更。');
    reply.notice=notices.filter(Boolean).join('');
    return reply;
  }
  return {receipt,collect,describe,attribution,question,citation,times,result,read};
})();
