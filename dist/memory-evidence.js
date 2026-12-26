'use strict';
// Deterministic project recall. A saved note is a person's statement, an IM
// proposal is only a proposal, and a generated document never verifies itself.
globalThis.FlowEvidence=(()=>{
  const join=xs=>xs.filter(Boolean).join(' · ');
  const day=s=>globalThis.FlowStory?.time(s).slice(0,10)||String(s||'').slice(0,10);
  const clip=(text,size=220)=>String(text||'').length>size?text.slice(0,size)+'…':String(text||'');
  const plain=s=>String(s||'').replace(/(^|\n)\s*(?:#+|[-*>])\s*/g,'$1').replace(/\s+/g,' ').trim();
  const source=(type,extra={})=>({type,...extra});
  // Project links in the panel, chat and a saved Markdown draft must agree.
  // Task IDs (never their text, owner or a mutable list position) fit the
  // bounded internal-link grammar accepted by the project document reader.
  function href(row,s){
    const page=['intake','inbox'].includes(s.type)?'memory':s.type;
    const pinned=s.type==='memory'||s.type==='docs';
    const task=s.type==='follow'&&typeof s.id==='string'&&/^[a-zA-Z0-9_-]{1,78}$/.test(s.id)&&
      (s.task==='feedback'?'f-'+s.id:s.task==='review'?'r-'+s.id:'');
    return ProjectSpace.path(row,page,pinned?s.id:page==='history'?'changes':task||'',pinned?s.version:undefined);
  }
  const dateOrder=(a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0);
  function note(item){
    const tag=FlowMemory.stateName(item);
    return {group:'note',title:join([tag,FlowMemory.sourceName(item),item.author,'v'+item.version]),text:item.text+
      (item.previousDecision?'\n替代 v'+item.previousDecision.version+(item.reason?' · 调整原因 · '+item.reason:' · 未补充调整原因'):'')+
      (item.result?'\n'+(globalThis.FlowRecovery?.label(item)||'复核记录')+' · '+item.result:'')+
      (item.verificationRef?'\n复核引用 · '+FlowProof.label(item.verificationRef):''),
      at:item.at,source:source('memory',{id:item.id,version:item.version}),item};
  }
  function changes(stages){
    return stages.slice(1).map((stage,index)=>{
      const old=stages[index],date=stage.start||old.closed;
      const reason=old.switchReason||stage.sidChangeReason;
      return {group:'experiment',title:'第 '+old.number+' 段 → 第 '+stage.number+' 段',
        text:join([date,reason?'切换原因 · '+reason:'分段记录中没有填写切换原因']),at:old.closedAt||date,
        source:source('experiments',{segment:stage.number}),effective:date,change:true};
    });
  }
  function gather({row,notes=[],docs=[],feedback=[],refs=[],stages=[],messages=[],snapshot,lead,tasks}){
    const linkedActions=new Set(feedback.filter(f=>f.demandId===row.id&&f.sourceMemory).map(f=>f.sourceMemory.id));
    const records=notes.filter(n=>n.state!=='withdrawn').map(n=>{
      const entry=note(n),review=FlowMemory.review(n,docs,stages.at(-1)?.number);
      if(n.kind==='action')entry.linkedAction=linkedActions.has(n.id);
      if(n.segment)entry.title+=' · 第 '+n.segment+' 段';
      if(review.length){entry.warning=review.join(' · ')+'，请复核';entry.title+=' · '+entry.warning;}
      return entry;
    });
    for(const d of docs){
      if(d.archived)continue;
      // A saved answer may still quote an earlier decision or a withdrawn
      // note. Keep the document discoverable without feeding the quotation
      // back into another answer, timeline or assistant draft as new evidence.
      const generated=!!ProjectDocs.generated(d),pointer=generated||ProjectDocs.citesNotes(d.body);
      records.push({group:'doc',title:join([d.title,'v'+d.version,generated?'含助理整理内容':d.kind]),
        text:pointer?'打开保存的文档核对当时的依据。':plain(d.body),pointer,
        at:d.updated,generated,source:source('docs',{id:d.id,version:d.version,...(d.basis?{segment:d.basis.segment}:{})})});
    }
    for(const f of feedback)if(f.demandId===row.id){
      records.push({group:'follow',title:join(['跟进',f.status,f.dueDate&&'截止 '+f.dueDate]),
        text:[f.text,f.updates?.at(-1)?.note&&'最新跟进 · '+f.updates.at(-1).note].filter(Boolean).join('\n'),
        at:f.updatedAt||f.createdAt,source:source('follow',{id:f.id,task:'feedback',updatedAt:f.updatedAt,status:f.status})});
    }
    for(const r of refs)if(r.lines?.length)records.push({group:'follow',title:join(['第 '+r.segment+' 段',r.method==='did'?'DID':'普通实验','引用快照']),
      text:join([r.date,r.lines.join('\n')]),at:r.at,source:source('follow',{id:r.id,segment:r.segment,task:'review'}),reference:true});
    for(const s of stages){
      for(const decision of s.experimentDecisions||[])if(decision.outcome){
        records.push({group:'experiment',title:'第 '+s.number+' 段 · 实验决策',text:join([decision.outcome,decision.reason]),
          at:decision.at,source:source('experiments',{segment:s.number}),decision:true});
      }
      if(s.conclusion)records.push({group:'experiment',title:'第 '+s.number+' 段 · 人工结论',text:s.conclusion,
        at:s.conclusionChangeAt||s.collected||s.closedAt,source:source('experiments',{segment:s.number}),conclusion:true});
    }
    records.push(...changes(stages));
    const transitions=globalThis.ProjectTransitions?.collect(row,messages);
    for(const m of messages)if(String(m.demandId)===String(row.id))records.push({
      group:'message',title:join([m.label,m.statusText]),text:m.text,at:m.at,
      linked:transitions?.linked.has(m),
      pending:m.status==='pending'||m.status==='stale',approved:m.status==='approved',
      source:source('inbox',{id:m.id,status:m.status})});
    for(const l of row.logs||[])if(l.text)records.push({group:'log',title:'变更记录',text:l.text,at:l.at,
      transition:transitions?.logs.get(l),source:source('history')});
    if(snapshot)records.push({group:'snapshot',...snapshot,source:source('experiments',{segment:snapshot.segment})});
    // Keep the order of the same dated tasks shown under Follow. A schedule
    // reminder is not a manually assigned task, even when both are due today.
    for(const item of tasks||(lead?[lead]:[])){
      const plan=item.label==='排期',feedback=item.feedback,ref=item.ref;
      const target=feedback?{task:'feedback',id:feedback.id,updatedAt:feedback.updatedAt,status:feedback.status}:
        ref?{task:'review',id:ref.id,segment:ref.segment}:plan?{task:'plan'}:{};
      records.push({group:'next',plan,title:plan?'排期提醒':join(['待跟进',ref&&'第 '+ref.segment+' 段复查',
        feedback?.status==='跟进中'&&'跟进中']),text:join([item.date||(!plan&&'日期未定'),item.owner,item.text]),
        source:source('follow',target)});
    }
    return records.sort(dateOrder);
  }
  function fragments(q){
    const terms=String(q).toLowerCase().replace(/(?:为什么|请问|这个项目|能不能|能否|帮我|查看|查一下|根据|当时|哪些|是什么|有无|什么|目前|多少|哪里|怎么|文档|方案里|提到|说了|关于|情况|记录|具体|之前|最近|上次|如何|有没有|的|是|了|吗|呢|在|和|有|还|里|说过|查找|一下)/g,' ');
    return [...new Set((terms.match(/[a-z0-9][a-z0-9_.-]*|[\u3400-\u9fff]{2,}/g)||[])
      .flatMap(t=>/^[a-z0-9]/.test(t)||t.length<=2?[t]:[t,...Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2))]))].slice(0,32);
  }
  // Only return matching excerpts. Never invent the intent behind an observation.
  function matches(q,records){
    const terms=fragments(q);
    return records.map(item=>{
      const body=(item.title+' '+item.text).toLowerCase();
      const hits=terms.filter(t=>body.includes(t));
      const pos=hits.length?item.text.toLowerCase().indexOf(hits[0]):-1;
      return {item:pos>55?{...item,text:'…'+item.text.slice(pos-40)}:item,
        score:hits.reduce((s,t)=>s+Math.min(t.length,10),0)};
    }).filter(x=>x.score).sort((a,b)=>b.score-a.score).map(x=>x.item);
  }
  function historyQuestion(input){
    const q=String(input||'').replace(/\s+/g,'');
    if(!/(?:上期|上一期|历期|承接|前几期)|(?:相似|类似|同类|别的|其他|以往|历史|之前的|过去的)(?:的)?(?:项目|需求|实验)|(?:以前|过去|历史上|之前).{0,32}(?:做过|试过|遇到过|复核过|踩过|有过|验证过|解决过|如何处理|怎么处理)|历史经验/.test(q))return false;
    return /[？?]|^(?:请|帮我|找|搜|查|比较|对照|看看|看一下|回顾|有没有|有无)|(?:什么|哪些|哪里|哪个|吗|如何|为什么|怎么|谁|有没有|有无|哪次|了吗|怎样|还有没|有过没)|^(?:类似|同类|相似|历史)(?:项目|实验|需求|经验)$/.test(q);
  }
  // Only compare known attributes of visible projects. The cited conclusion
  // remains attached to its original segment; no numerical results are pooled.
  const metricKey=row=>{
    const name=String(row.analysisMetric||row.primaryMetric||row.metric||'').trim().toLowerCase();
    const mapping={消耗:'cost',展现:'imp',展现量:'imp',点击:'click',点击数:'click',深转化:'deep',深转化数:'deep',点击率:'ctr',转化率:'cvr'};
    return Object.hasOwn(mapping,name)?mapping[name]:name;
  };
  function analogous(row,candidates,{includeActive=false,limit=4}={}){
    if(row.visibility==='private')return [];
    const slots=new Set((row.placements||[]).filter(Boolean));
    const topic=String(row.cat||'').trim(),metric=metricKey(row);
    return candidates.flatMap(({row:other,stages})=>{
      if(other.visibility==='private'||other.id===row.id)return [];
      const common=[...new Set((other.placements||[]).filter(p=>slots.has(p)))];
      const sameTopic=topic&&topic===String(other.cat||'').trim();
      const sameMetric=metric&&metric===metricKey(other);
      if(!common.length&&!(sameTopic&&sameMetric))return [];
      const s=stages.findLast(stage=>!stage.deleted&&String(stage.conclusion||'').trim());
      if(!includeActive&&!s&&other.state!=='已结束'&&!other.archived&&!stages.some(stage=>stage.closed))return [];
      const why=join([common.length&&'相同版位 '+common.join('、'),sameTopic&&'同类 '+topic,sameMetric&&'主指标相同']);
      return [{group:'history',why,title:'AD-'+other.id+' · '+other.title,at:s?.conclusionChangeAt||other.updated,
        text:why+'\n'+(s?'第 '+s.number+' 段 · 原结论「'+clip(s.conclusion,180)+'」':'暂无已填实验结论'),
        source:source('project',{id:other.id,segment:s?.number}),weight:4*!!s+2*!!common.length+Number(!!sameTopic)+Number(!!sameMetric)}];
    }).sort((a,b)=>b.weight-a.weight||dateOrder(a,b)).slice(0,limit);
  }
  // Keep negative phrases intact. “未解决” contains “解决”, while
  // “解决了吗” can only be answered after consulting both states.
  function blockers(input){
    const q=String(input||'').replace(/\s+/g,'');
    const named=q.match(/^(?:请问|帮我看看|查一下|之前的?|上次的?|关于|第\d+段的?)*([^?？。]{2,40}?)(?:的|这个|的这个)?(?:阻塞|卡点|问题|故障)?(?:是否|有没有)?(?:已(?:经)?)?(?:解决|解除|处理|恢复)(?:好|完)?了?(?:吗|没|么|嘛|呢|没有|了没)[?？。]*$/);
    if(!(named||/阻塞|被卡|卡在|卡点|卡住|卡哪|卡了|风险|阻碍/.test(q))||
       /如流|群聊|群里|待确认|项目脉络|建议|文档|假设|待验证|收录|上次阅读/.test(q))return;
    const segment=Number(q.match(/第(\d+)段/)?.[1])||null;
    const negative=/(?:尚未|还未|未|还没|没有|没|待|需要|怎么|如何|要)(?:被)?(?:解决|解除|处理|恢复)|仍有|还存在|还剩/;
    const mixed=/(?:解决|解除|处理|恢复)(?:好|完)?了?(?:吗|没|么|嘛)|是否|有没有(?:被)?(?:解决|解除|处理)|哪些已解决.*哪些|已解决和未解决|未解决和已解决|所有阻塞|全部阻塞|阻塞历史/;
    const past=/(?:如何|怎么)(?:被)?(?:解决|处理|解除)的/;
    const state=mixed.test(q)?'':past.test(q)?'resolved':negative.test(q)?'open':/解决|解除|已处理|已恢复/.test(q)?'resolved':'open';
    const subject=named?.[1]?.replace(/^(?:这个项目|项目|这个需求|这个|本|之前|那个|刚才|上次|当前|现在|目前|最早|当时|今天|昨天|第\d+段)的?/,'');
    const topic=q.match(/[「“"]([^」”"]{1,80})[」”"]/)?.[1]||
      (subject?.length>=2&&!/^(?:这些|那些|所有|全部|卡点|阻塞|问题|故障|项目|风险|需求|我们|哪里|哪些|怎么|什么|所有的|现在的)$/.test(subject)?subject:'');
    return {state,segment,topic:topic.toLowerCase()};
  }
  // Keep a single interpretation for the read filter and the answer. A
  // refuted hypothesis is a human review, distinct from an unreviewed one.
  function hypotheses(text){
    const q=String(text||'').replace(/\s+/g,'');
    if(!/假设|怀疑|待验证|验证过|已验证|复核过|已复核|复核结果|复核依据|复核引用|未获支持|证伪|待复核|验证的想法|(?:未|没|没有)(?:被)?(?:复核|验证)/.test(q))return;
    const segment=Number(q.match(/第(\d+)段/)?.[1])||null;
    const unanswered=/(?:待|仍待|有待|暂未|尚未|还未|未|还没|没有|没)(?:被)?(?:验证|复核)/.test(q);
    // A yes/no prompt alone does not specify a particular outcome.
    const mixed=/(?:是否|有没有|有无)(?:被|得到|获得|有证据|获)?支持|(?:未|没有|没)(?:被)?(?:证伪|证实)|(?:被|得到|获得|获)?支持(?:了)?[吗么嘛]/.test(q);
    const negative=/(?:没有|没|尚未|未|不)(?:被|得到|获得|有证据|获)?支持|证伪/g;
    const rest=q.replace(negative,'');
    const against=rest!==q;
    const favor=/有证据支持|得到支持|获得支持|获支持|被支持|哪些支持|证实/.test(rest);
    const reviewed=mixed||against||favor||/验证过|已验证|复核过|已复核|复核结果|复核依据|复核引用|支持/.test(q);
    const state=unanswered||!reviewed?'open':mixed||against===favor?'reviewed':against?'refuted':'supported';
    return {state,segment};
  }
  function noteFilter(question){
    if(/如流|群里|群聊|消息|待确认|建议/.test(question))return;
    const review=hypotheses(question),block=!review&&blockers(question);
    const scope=review||block;
    if(scope)return {kind:review?'hypothesis':'blocker',...(scope.state?{state:scope.state}:{}),
      ...(scope.segment?{segment:scope.segment}:{})};
    if(/决定|决策|放量|拍板|达成一致/.test(question))return {kind:'decision'};
  }
  // Separate a review queue from an account of what has already happened.
  // A statement such as “排期待确认” is still a note, not a queue request.
  function queueQuestion(input){
    const q=String(input||'').trim().replace(/\s+/g,'');
    if(!/(?:[?？]|哪些|多少|几条|还有没|有没有|有无|什么|哪里|哪儿|吗|呢|^(?:打开|查看|看一?下|查一?下|请列|列出|待收录$|待确认$))/.test(q))return;
    if(/如何|怎么|为什么|为何|已忽略|处理记录|已收录的|我记过/.test(q))return;
    const unreviewed=/(?:待|等待?|还?没(?:有)?|尚?未|还?需|需要)(?:我|人工)?(?:核对|处理|确认|收录|采纳)/.test(q);
    const material=/消息|线索|摘要|群里|如流|群聊|AI|Agent|模型|机器人|收录/i.test(q);
    const proposals=/建议|变更|改动|审批|申请|状态|排期|SID|流量|分组/i.test(q);
    if(!unreviewed||!material&&!proposals&&!/待我?确认|未确认|需要我确认|等我确认/.test(q))return;
    if(!/待收录|未收录|没收录|消息|线索|摘要|建议|变更/.test(q)&&/假设|决定|阻塞|验证|跟进|文档|实验数据/.test(q))return;
    const origin=/AI|Agent|模型/i.test(q)?'agent':/群消息|群里|如流|群聊/.test(q)?'message':/系统/.test(q)?'system':null;
    const intake=/待收录|没收录|未收录|线索|摘要|收录/.test(q);
    return {intake:intake||!proposals,proposals:!intake&&(proposals||!material),origin};
  }
  function queueReply(scope,topic){
    const lines=[],notices=[],group=topic?.observations;
    const missing=(msg)=>({queue:true,title:'待核对事项',lines:[],notice:msg});
    if(!topic)return missing('暂时没有读到待处理数量。请稍后重新核对。');
    if(scope.intake){
      const names={message:'群消息',agent:'AI 待验证',system:'系统摘要'};
      const src=scope.origin,kinds=group?.origins;
      if(group?.count&&!kinds&&src)return missing('当前服务未提供来源分类，请在「待收录」中逐条核对。');
      const subset=src?kinds?.[src]:group;
      const title=src?names[src]:'项目线索';
      const counts=kinds&&!src?Object.entries(names).map(([k,n])=>kinds[k]?.count&&n+' '+kinds[k].count).filter(Boolean):[];
      if(subset?.count)lines.push({group:'queue',title:title+' · '+subset.count+' 条待收录',pending:true,
        text:join([...counts,subset.changed&&subset.changed+' 条对应的项目已有变化'])||'核对后才会记入项目。',
        source:{type:'intake',origin:src||'all'}});
      else notices.push('没有待收录的'+title+'。');
    }
    if(scope.proposals){
      const {status=0,groups=0,schedule=0,stale=0}=topic;
      const count=status+groups+schedule;
      if(count)lines.push({group:'queue',title:'变更建议 · '+count+' 条待确认',pending:true,
        text:join([status&&'状态 '+status,groups&&'SID 与流量 '+groups,schedule&&'排期 '+schedule,stale&&stale+' 条需要重新核对']),
        source:{type:'inbox'}});
      else notices.push('没有待确认的变更建议。');
    }
    if(lines.length)notices.push('只统计本项目收到的内容。待处理项尚未生效。');
    if(scope.intake&&scope.origin==='message')notices.push('含各接入渠道的消息摘要，未读取群聊全文。');
    return {queue:true,title:'待核对事项',lines,notice:notices.join('')};
  }
  // Short commands in the same composer as handwritten notes. Anchor the
  // whole request so “已整理项目交接” and “下一步核对流量” stay writable.
  function briefQuestion(input){
    if(globalThis.ProjectUpdate?.request(input))return 'update';
    if(globalThis.ProjectPeriod?.request(input))return 'period';
    const q=String(input||'').replace(/\s+/g,'').replace(/[?？。!！]+$/,'')
      .replace(/^(?:请)?(?:帮我|给我|麻烦)?(?:整理|生成|起草|汇总|看看|查看|查找|列出|列一下|看一下|查一下|做|写)?(?:一下|一份|一版|个)?/,'')
      .replace(/^(?:当前|这个|本|该)(?:项目|需求)的?/,'');
    if(/^(?:项目|需求)?交接(?:清单|说明|文档|材料|摘要|简报|情况|要点)?$/.test(q))return 'handoff';
    if(/^(?:项目|需求)?(?:简报|摘要|进度|近况|进展|概况)$/.test(q))return 'brief';
    if(/^(?:项目|需求|这个项目|这个需求|现在)?(?:是|由)?(?:谁(?:在)?负责(?:这个项目|这个需求)?|负责人(?:是|有)?谁)(?:呢|啊)?$/.test(q))return 'owner';
    if(/^(?:接下来|下一步|这件事|现在|这个项目|项目)?(?:由)?谁(?:来|在|负责)?(?:跟进?|处理|复核|负责)(?:这个|这件事|呢|啊)?$/.test(q))return 'actions';
    if(/^(?:项目|需求)?(?:所有|全部|还有哪些|还有什么|有哪些|哪些|剩下的|未完成的?)?(?:待办(?:事项)?|待跟进(?:事项)?|跟进清单|行动项|下一步|接下来)(?:有哪些|是什么|还有什么|该做什么|要做什么|做什么|有什么|有几条|有多少|呢)?$/.test(q))
      return 'actions';
  }
  const looksRelevant=q=>globalThis.FlowMemory?.statusQuestion?.(q)||!!briefQuestion(q)||historyQuestion(q)||globalThis.FlowStory?.question(q)||!!globalThis.FlowStory?.incoming(q)||!!blockers(q)||!!hypotheses(q)||/变化|决定|决策|放量|阻塞|卡在|卡点|卡住|风险|假设|待验证|验证|为什么|原因|资料|纪要|文档|方案|结论|回顾|简报|进展|进度|跟进|下一步|上次|换组|切换|结果|效果|数据|表现|消耗|涨幅|待办|近况|复盘|记忆|记了|记录|如流|群里|建议/.test(q);
  // Answer a question about the present without promoting a person's words,
  // an unreviewed message or a planned change into a project fact.
  function statusReply(row,{owner,stage,projection,topic,queue=false}={}){
    const log=ProjectFocus.statusLog(row),statements=projection?.items;
    const lines=[{group:'status',title:row.archived?'已归档 · 工作台记录':statements?'工作台登记':'当前页面记录',
      text:join([row.state,owner&&'负责人 '+owner,stage&&'第 '+stage+' 段']),at:log?.at,
      source:source(log?'history':'overview')}];
    const notices=[];
    const note=projection?.recovery||statements?.find(n=>n.hint);
    if(note&&Date.parse(note.at)>(Date.parse(log?.at)||0)){
      const recovery=!!projection.recovery,disagrees=!recovery&&note.hint!==row.state;
      lines.push({group:'note',title:'你的手记 · '+(recovery?'提到恢复':disagrees?'与登记不同':'与登记一致'),
        at:note.at,text:note.text,source:source('memory',{id:note.id,version:note.version})});
      if(recovery)notices.push('手记未指定恢复到哪个阶段。');
      else if(disagrees&&!topic?.status)notices.push('手记不会自动修改状态。');
    }else if(!row.archived&&!statements)notices.push('手记暂时无法读取，未核对最新项目版本。');
    else if(!note&&projection?.limited)notices.push('未在近期记录中找到明确状态。');
    if(topic?.status)lines.push({group:'queue',pending:true,title:'待确认 · 状态建议 '+topic.status+' 条',
      text:'尚未生效，请在项目建议中核对。',source:source('inbox',{status:'pending'})});
    else if(queue&&!topic)notices.push('状态建议暂时无法读取。');
    notices.push('仅核对工作台，未查询投放平台。');
    return {title:'项目状态核对',lines,notice:notices.join(''),statusCheck:true,queue,hasTransition:!!log};
  }
  function answer(q,{row,records,stages=[],partial=false,inboxFailed=false,owner}){
    const find=fn=>records.filter(fn),current=stages.at(-1),open=kind=>find(r=>r.item?.kind===kind&&r.item.state==='open');
    const docs=find(r=>r.group==='doc'),snapshot=find(r=>r.group==='snapshot');
    const requested=briefQuestion(q);
    const tasks=find(r=>r.group==='next'&&!r.plan),plan=find(r=>r.group==='next'&&r.plan)[0];
    const suggestions=open('action').filter(r=>!r.linkedAction&&!!r.item.personal===(row.visibility==='private')&&
      (!r.item.segment||r.item.segment===current?.number));
    const suggestionNotice=suggestions.length?'待办线索来自手记，尚未指派，请核对人名和日期后转为跟进。':'';
    const tensions=globalThis.ProjectSense?.conflicts(open('decision').filter(r=>!r.warning).map(r=>r.item),current?.number,row.visibility==='private')||[];
    const caution=tensions.length?ProjectSense.conflictLabel:'';
    const taskNotice=limit=>tasks.length>limit?'共 '+tasks.length+' 项跟进，列出前 '+limit+' 项。其余在「跟进与结论」查看。':'';
    const result=(title,lines,empty='',note='',max=4)=>{
      const selected=lines.slice(0,max).map(r=>({...r,text:clip(r.text,r.group==='snapshot'?1000:240)}));
      const warning=join([partial&&'只检索了已加载的项目记录',inboxFailed&&'消息建议暂未读取']);
      return {title,lines:selected,notice:join([!selected.length&&empty,note,warning])};
    };
    if(/(切换|换|调整|更换|改动|改).{0,7}(分组|SID|流量组|段|组|流量)|分段.{0,8}(原因|变化)|(?:SID|分组|流量).{0,12}(变化|切换|调整|原因|变更|换|改)/i.test(q)){
      const number=Number(q.match(/第\s*(\d+)\s*段/)?.[1]);
      const entries=find(r=>r.change&&(!number||r.source.segment===number)).sort((a,b)=>b.source.segment-a.source.segment);
      return result('已发生的分段切换',entries,'当前分段没有可核对的切换记录。','待确认建议不计入切换记录。',/上次|最近一次/.test(q)?1:4);
    }
    if(/如流|群里|群聊|消息|待确认|建议/.test(q)){
      return result('项目建议',find(r=>r.group==='message'&&(!/待确认/.test(q)||r.pending)),
        '没有匹配的建议。','仅含工作台已收到的建议。待确认内容还未生效。');
    }
    const review=hypotheses(q);
    if(review){
      const {state,segment}=review;
      const title={open:'仍待验证的想法',supported:'有证据支持的假设',refuted:'未获支持的假设',reviewed:'已复核的假设'}[state];
      const picked=find(({item:n})=>n?.kind==='hypothesis'&&(state==='reviewed'?['supported','refuted'].includes(n.state):n.state===state)&&
        (!segment||(n.segment||n.verificationRef?.segment)===segment));
      const reply=result(join([segment&&'第 '+segment+' 段',title]),picked,
        state==='open'?'还没有匹配的待验证想法。':'没有匹配的人工复核记录。',
        picked.length>4?'本页匹配 '+picked.length+' 条，先列最近 4 条。':'');
      if(picked.length>4)reply.browse={kind:'hypothesis',state,segment};
      return reply;
    }
    const block=blockers(q);
    if(block){
      const {state,segment,topic}=block;
      const title=state==='open'?'尚未解决的阻塞':state==='resolved'?'已解决的阻塞':'阻塞处理记录';
      const all=find(r=>r.item?.kind==='blocker'&&['open','resolved'].includes(r.item.state)&&
        (!state||r.item.state===state)&&(!segment||r.item.segment===segment));
      // Explicitly quoted subjects are strict. Do not answer a query about
      // one issue with another one just because both are marked resolved.
      const picked=topic?all.filter(r=>(r.item.text+' '+r.item.result).replace(/\s+/g,'').toLowerCase().includes(topic)):all;
      const missing=state==='open'&&!topic&&!segment?'已读取的手记中，没有人记录未解决的阻塞。实际进展请与负责人核对。':
        '已读取的手记中没有匹配的'+title+'。';
      const reply=result(join([segment&&'第 '+segment+' 段',topic&&'「'+topic+'」',title]),picked,
        missing,picked.length?'仅反映手记标记的状态。'+
        (picked.length>4?'本页匹配 '+picked.length+' 条，先列最近 4 条。':''):'');
      if(picked.length>4&&!topic)reply.browse={kind:'blocker',state,segment};
      return reply;
    }
    if(/决定|决策|放量|拍板|达成一致/.test(q)){
      const reason=/为啥|为什么|原因|为何/.test(q),decisions=[...open('decision'),...find(r=>r.decision)].sort(dateOrder);
      const pick=/放量/.test(q)?decisions.filter(r=>/放量/.test(r.text)):reason?matches(q,decisions):decisions;
      const conflict=tensions[0]?.map(n=>pick.find(r=>r.item===n)).filter(Boolean)||[];
      const ordered=conflict.length===2?[...conflict,...pick.filter(r=>!conflict.includes(r))]:pick;
      const reply=result(caution?'放量决定有分歧 · 待核对':'已记录的决定',ordered,'没有找到对应的决定记录。',join([
        caution,
        reason&&pick.length&&'仅引用记录原文，未补推原因。',pick.length>4&&'本页匹配 '+pick.length+' 条，先列 4 条。']));
      if(reason&&!caution&&/放量/.test(q)&&pick[0]?.item?.capture&&!pick[0].warning&&
        (pick[0].item.segment||null)===(current?.number||null))reply.contextNote=pick[0].item.id;
      if(!reason&&!/放量/.test(q)&&pick.slice(4).some(r=>r.item))reply.browse={kind:'decision'};
      return reply;
    }
    if(requested==='actions'||/下一步|待办|接下来|要做|待跟进/.test(q)){
      return result(join(['下一步',tasks.length&&tasks.length+' 项待跟进']),[...tasks.slice(0,12),...suggestions.slice(0,4),plan].filter(Boolean),
        '还没有排期提醒或未完成跟进。',join([taskNotice(12),suggestionNotice,suggestions.length>4&&'待办线索仅列最近 4 条。']),17);
    }
    if(!requested&&/文档|方案|资料|会议纪要|PRD/i.test(q)){
      const found=matches(q,docs.map(d=>d.pointer?{...d,text:''}:d));
      const selected=/方案|文档|PRD/i.test(q)&&/(具体|什么|内容|怎么|要点)/.test(q)&&!found.length?
        docs.filter(d=>!d.pointer).slice(0,3):found;
      const listed=(selected.length?selected:docs).map(d=>d.pointer||!selected.length?{...d,text:'打开查看已保存的正文'}:d);
      return result(selected.some(d=>!d.pointer)?'项目文档摘录':'可查阅的项目文档',listed,'项目内没有可查阅的文档。',
        join([docs.some(d=>d.pointer)&&'助理稿和含手记引用的文档仅列出处，不复述旧内容。',row.prdUrl&&'外链 PRD 仅保存了链接，未读取正文。']));
    }
    if(/结论|总结了什么/.test(q))return result('已记录的实验结论',find(r=>r.conclusion||r.decision),'没有人工填写的实验结论或决策。');
    if(/效果|数据|表现|指标|涨幅|消耗|转化|点击|CTR|CPA|CVR|结果|覆盖/i.test(q)){
      const fallback=find(r=>r.reference&&r.source.type==='follow'&&r.title.startsWith('第 '+current?.number+' 段'));
      return snapshot.length?result('当前实验概览',snapshot):
        result('当前段的实验依据',fallback,'还没有可读取的当前段结果。',fallback.length?'仅找到历史引用，最新数据请看实验报告。':'可到实验与分析核对数据源和完整日。',1);
    }
    if(requested||/进展|近况|简报|进度|跟进|复盘|汇总|回顾|最近|什么情况|啥情况|咋样|怎么样|项目摘要/.test(q)){
      const handoff=requested==='handoff',limit=handoff?12:3;
      const status={group:'status',title:'需求状态',text:join([row.state,owner&&'负责人 '+owner,
        current&&'第 '+current.number+' 段',row.planEnd&&'计划研发至 '+row.planEnd,
        tasks.length&&tasks.length+' 项待跟进']),source:source('overview')};
      const background=handoff&&row.demandSummary&&{group:'status',title:'需求概述',text:row.demandSummary,source:source('overview')};
      const decision=find(r=>r.decision||r.item?.kind==='decision'&&r.item.state==='open');
      const relevant=r=>!current||(r.item?.segment||r.source.segment)===current.number;
      const choose=list=>list.find(relevant)||list[0];
      const progress=choose(open('progress'))||find(r=>r.group==='log'&&!/^加载模拟分区/.test(r.text))[0];
      const linked=handoff?docs.slice(0,3).map(d=>({...d,text:'按保存版本打开文档'})):[];
      const blockers=open('blocker'),count=handoff?4:1;
      const items=[status,background,...blockers.slice(0,count),...tasks.slice(0,limit),...suggestions.slice(0,count),plan,!caution&&choose(decision),
        progress,choose(open('hypothesis')),find(r=>r.conclusion&&relevant(r))[0],snapshot[0],...linked].filter(Boolean);
      const notice=join([taskNotice(limit),suggestionNotice,caution,blockers.length>count&&'另有 '+(blockers.length-count)+' 条阻塞，可在项目记忆核对。',
        handoff&&docs.length>3&&'文档只列最近 3 份。',handoff&&row.prdUrl&&'外链 PRD 仅保存链接，未读取正文。',
        current&&!snapshot.length&&'本段没有读到最新实验概览，请在实验与分析核对。']);
      const answer=result(row.title+(handoff?' · 项目交接':' · 项目简报'),items,'',notice,items.length);
      if(!handoff)answer.handoffShortcut=true;
      return answer;
    }
    const relevant=matches(q,records.filter(r=>!r.pending&&!r.pointer&&!r.generated&&r.group!=='message'));
    return result('项目内检索',relevant,'在可查看的记录、文档与项目变更中没有找到依据。',relevant.length?'按关键词匹配，请核对原文。':'');
  }
  function text(answer){
    return [answer.title,...answer.lines.map(r=>join([r.title,day(r.at)])+'\n'+r.text),answer.notice].filter(Boolean).join('\n\n');
  }
  return {historyQuestion,blockers,noteFilter,queueQuestion,queueReply,statusReply,briefQuestion,href,analogous,gather,note,answer,text,looksRelevant,clip,fragments,matches};
})();
