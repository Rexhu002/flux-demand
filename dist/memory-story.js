'use strict';
// Projection only. No read of the adapter, unreviewed observations or the audit log.
// Keep the event's own clock. The time we saved an excerpt is not the time a message was sent.
globalThis.FlowStory=(()=>{
  const labels={decision:'决定与结论',experiment:'实验分段',doc:'项目文档',note:'项目手记',
    follow:'跟进与引用',change:'项目变更'};
  const origins={message:'群消息',agent:'AI 推断',system:'系统摘要',document:'文档摘录',chat:'对话手记'};
  const join=parts=>parts.filter(Boolean).join(' · ');
  const validSegment=n=>Number.isSafeInteger(n)&&n>0?n:null;
  function time(at){
    if(!at)return '';
    const v=String(at);
    if(/^\d{4}-\d\d-\d\d$/.test(v))return Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v)?v:'';
    if(!/(Z|[+-]\d\d:\d\d)$/.test(v))return '';
    const ms=Date.parse(v);
    return Number.isFinite(ms)?new Date(ms+28800000).toISOString().slice(0,19).replace('T',' '):'';
  }
  function incoming(q){
    if(/待确认|待收录|(?:变更|修改|排期|状态)建议|接入管理|未处理|已忽略|消息建议|处理记录/.test(q))return '';
    if(/群里|群聊|群消息|如流/.test(q))return 'message';
    if(/(?:AI|Agent|模型)\s*(?:的)?(?:线索|推断|猜测|假设|待验证|推测|收录)/i.test(q))return 'agent';
    if(/系统摘要/.test(q))return 'system';
    if(/对话手记|对话(?:中|里).{0,6}(?:记了|记录|记下|收录)/.test(q))return 'chat';
    if(/文档摘录|摘自文档|从文档.{0,5}(?:收录|记下|摘录)/.test(q))return 'document';
    return '';
  }
  function question(q){
    const t=String(q||'').replace(/\s+/g,'');
    if(globalThis.ProjectReading?.question(t))return true;
    // Keep an ordinary statement such as “从立项到现在出现三次延迟” writable.
    if(!/(?:[?？]|吗|么|呢|哪些|多少|几次|几条|怎么|什么|如何|啥|^请|^帮我|^有没有|^看一?下|^查一?下|^回顾|^复盘|^梳理|^整理|^生成|到现在$|到今天$|前后$|回顾$|时间线$|脉络$|历程$)/.test(t))return false;
    if(incoming(t))return true;
    if(/第\d+段/.test(t)&&/决定|决策|结论/.test(t))return true;
    if(/(?:决定|决策).{0,12}(?:调整|更新|变化|改过|改了|变过|变了|演变|替代|变更|怎么[改变]的)|(?:改了|调整了|改变|更新了|替代).{0,7}(?:决定|决策)|(?:过去|旧的?|原来|历史|之前|以前|最初)的?(?:决定|决策)/.test(t))return true;
    return /(?:项目脉络|项目历程|项目时间线|怎么走到今天|从(?:最开始|开始|立项|上线|第一天).{0,7}(?:现在|今天|到哪)|一路.{0,4}经历了什么|[换切]组前后|切换(?:分段|组|SID)前后|按时间.{0,6}(?:整理|回顾|复盘|发生)|第\d+段.{0,4}(?:回顾|发生了什么|做了什么)|(?:整理|生成|梳理|回顾|复盘)(?:一下|这个|本|整个|这次)*项目(?:回顾|历程|过程|经过|时间线)|(?:都|曾经|已经|之前|过去|项目|我们).{0,5}(?:做过|有过|作出过|做了).{0,4}(?:哪些|什么)(?:决定|决策))/i.test(t);
  }
  function filters(q,stages){
    const number=Number(q.match(/第\s*(\d+)\s*段/)?.[1]);
    const options={...(incoming(q)?{origin:incoming(q)}:{}),...(/决定|决策|结论/.test(q)?{kind:'decision'}:{}),
      ...(globalThis.ProjectReading?.question(q)?{since:true}:{})};
    if(/(?:换组|切换(?:分段|组|SID))前后/i.test(q))return {...options,around:number||stages.at(-1)?.number||1};
    return {...options,segment:number||null};
  }
  function noteDate(note){
    const origin=note.origin;
    return origin?.kind==='message'?origin.at:note.decisionAt||(origin?.kind==='document'?note.created:origin?.at||note.created||note.at);
  }
  function entry(r){
    if(r.pending||['snapshot','next'].includes(r.group)||r.group==='message'&&(!r.approved||r.linked))return;
    let type='',tag='',at=r.at,segment=validSegment(r.source.segment),detail='',title=r.title;
    const note=r.item;
    if(r.group==='note'){
      if(!note||note.state==='withdrawn')return;
      type=note.kind==='decision'?'decision':'note';
      tag=FlowMemory.stateName(note);
      segment=validSegment(note.segment);
      const origin=note.origin;
      at=noteDate(note);
      title=join([FlowMemory.sourceName(note),origin?.label,note.previousDecision?'更新决定':tag]);
      detail=join([note.author&&note.author+(origin?' 收录':' 记录'),
        origin?.kind==='document'?'文档 v'+note.doc.version+' 第 '+origin.line+' 行':origin&&time(note.decisionAt||note.created)&&'收录于 '+time(note.decisionAt||note.created).slice(0,16),
        origin?.edited&&'收录时有调整',note.verificationVia==='chat'&&'在对话中确认解决',
        note.version>1&&note.op!=='supersede'&&FlowMemory.operations[note.op]+'于 '+time(note.at).slice(0,16),
        'v'+note.version,note.personal&&'仅自己可见',r.warning]);
    }else if(r.group==='experiment'){
      type=r.decision||r.conclusion?'decision':'experiment';
      tag=r.decision?'实验决策':r.conclusion?'人工结论':'切换分段';
      if(r.change&&r.effective)at=r.effective;
      if(r.change&&time(r.at)&&time(r.at).slice(0,10)!==time(at).slice(0,10))detail='登记于 '+time(r.at).slice(0,16);
    }else if(r.group==='doc'){
      type='doc';tag=r.generated?'助理整理':'文档';
      if(r.generated)detail='请核对原始依据';
    }else if(r.group==='follow'){
      type='follow';tag=r.reference?'实验引用':'跟进';
    }else if(r.group==='message'){
      type='change';tag='已确认建议';
    }else if(r.group==='log'){
      type='change';tag='变更';
      // Individual document saves have their own versioned cards. Keep all raw
      // log entries on the original changes page, including archive/restore.
      if(/^(?:保存|新建|更新|编辑)项目文档「/.test(r.text))return;
      if(r.transition){
        const t=r.transition;
        detail=ProjectTransitions.attribution(t);
        if(t.label){
          title='需求状态';
          tag=t.receipt?'已确认建议':'状态变更';
          r={...r,text:ProjectTransitions.describe(t)};
        }
      }
    }else return;
    const local=time(at);
    return {...r,at,local,day:local.slice(0,10),type,tag,title,detail,segment};
  }
  function build({row,records,stages=[],previous=[]}){
    const events=[];
    for(const n of previous){
      if(!n.replacedBy||n.kind!=='decision'||n.state!=='open')continue;
      const earlier=entry(FlowEvidence.note(n));
      if(earlier)events.push({...earlier,phase:'former',tag:'旧决定',title:earlier.title+'（已被 v'+n.replacedBy+' 替代）'});
    }
    for(const record of records){
      const e=entry(record);
      if(!e)continue;
      const n=e.item;
      if(e.group!=='note'||n?.op!=='verify'||n.kind!=='blocker'||n.state!=='resolved'||n.version<2){
        events.push(e);continue;
      }
      // A verification cannot edit the issue text. The preceding revision
      // is the precise open issue, even when it had already been corrected.
      const v=n.version-1,origin=n.verificationOrigin,at=origin?.at||n.at,local=time(at);
      const old={...e,phase:'issue',tag:'阻塞',title:join([FlowMemory.sourceName(n),n.origin?.label,'原阻塞（后续已解决）']),
        source:{...e.source,version:v},text:n.text,
        detail:join([n.author&&n.author+(n.origin?' 收录':' 记录'),n.origin?.edited&&'收录时有调整',
          n.origin&&time(n.created)&&'收录于 '+time(n.created).slice(0,16),'解决前 v'+v,n.personal&&'仅自己可见',e.warning])};
      const closing={...e,phase:'resolution',at,local,day:local.slice(0,10),tag:'已解决',
        title:join([origin?.kind==='message'?'群消息':n.verificationVia==='chat'?'对话手记':'',origin?.label,'已解决阻塞']),
        text:n.result||'已确认解决，未补充说明。',detail:join(['对应「'+FlowEvidence.clip(n.text,56)+'」',
          n.author&&n.author+' 确认',origin?.edited&&'收录时有调整',origin&&'确认于 '+time(n.at).slice(0,16),
          'v'+n.version,n.personal&&'仅自己可见',e.warning])};
      events.push(old,closing);
    }
    if(row.created&&time(row.created))events.push({title:'创建项目',tag:'创建',text:row.title,source:{type:'overview'},
      group:'created',type:'change',segment:null,at:row.created,local:time(row.created),day:time(row.created).slice(0,10)});
    if(stages.length&&time(stages[0].start)){
      const start=stages[0].start;
      events.push({title:'第 1 段 · SID 切换',tag:'首段切换',text:'以实验配置中的切换日期为准，统计窗口见分段记录。',
        type:'experiment',segment:1,at:start,day:time(start).slice(0,10),local:time(start),group:'start',source:{type:'experiments',segment:1}});
    }
    return events.sort((a,b)=>Number(!a.local)-Number(!b.local)||a.day.localeCompare(b.day)||
      Number(b.group==='created')-Number(a.group==='created')||a.local.localeCompare(b.local)||
      Number(a.item?.seq||0)-Number(b.item?.seq||0));
  }
  function fromOrigin(e,origin){
    const n=e.item;
    if(!origin)return true;
    if(!n)return false;
    if(e.phase==='resolution')return n.verificationOrigin?.kind===origin||origin==='chat'&&n.verificationVia==='chat';
    if(e.phase!=='issue'&&(n.verificationOrigin?.kind===origin||origin==='chat'&&n.verificationVia==='chat'))return true;
    return n.origin?.kind===origin||origin==='agent'&&FlowMemory.generated(n)||origin==='chat'&&n.via==='chat';
  }
  // Restrict the note candidates before the page boundary. The rendered
  // events are still filtered separately (e.g. a blocker and its resolution
  // can have different sources). Reading markers always use a full page.
  function lookup({kind,origin,segment,around,since}={}){
    if(since)return {};
    const stage=around>1?'around'+around:segment;
    return {...(['decision','note'].includes(kind)?{topic:kind}:{}),
      ...(Object.hasOwn(origins,origin)?{origin}:{}),...(stage?{stage:String(stage)}:{})};
  }
  function candidate(n,{topic,origin,stage}){
    if(topic&&(n.kind==='decision')!==(topic==='decision'))return false;
    if(stage?.startsWith('around')){
      const number=Number(stage.slice(6));
      if(![number-1,number].includes(n.segment))return false;
    }else if(stage&&(stage==='none'?!!n.segment:n.segment!==Number(stage)))return false;
    return fromOrigin({item:n},origin);
  }
  function select(events,{kind='',segment=null,query='',around=null,origin=''}={}){
    if(around&&!events.some(e=>e.change&&e.segment===around))return [];
    const term=query.trim().toLowerCase();
    return events.filter(e=>fromOrigin(e,origin)&&(!kind||kind===e.type)&&(!segment||(segment==='none'?!e.segment:e.segment===Number(segment)))&&
      (!around||(around>1&&[around-1,around].includes(e.segment)))&&
      (!term||[e.title,e.text,e.tag,e.detail,e.day].join(' ').toLowerCase().includes(term)));
  }
  function scope({kind,segment,query,around,origin,since}={}){
    return join([since&&'上次阅读后',around?(around>1?'第 '+(around-1)+' → '+around+' 段':'切换前后'):
      segment==='none'?'未关联分段':segment?'第 '+segment+' 段':'',origins[origin],labels[kind],query&&'包含「'+query.trim()+'」']);
  }
  // A short response is an excerpt. Use the same scope and ordering in the
  // page, chat and document. No automatic extrapolation from a missing event.
  function answer(events,filter={},limit=10){
    const filtered=select(events,filter);
    const selected=filtered.slice(-limit);
    const lines=selected.map(r=>{
      const stage=r.segment&&!r.title.includes('第 '+r.segment+' 段')?'第 '+r.segment+' 段':'';
      return {...r,title:join([r.delta,r.title,stage]),text:join([FlowEvidence.clip(r.text,290),r.detail])};
    });
    const title=join(['项目回顾',scope(filter)]);
    const notice=join([!lines.length&&(filter.around?'未找到对应的分段切换与前后记录。':'此范围没有可供回顾的记录。'),
      filtered.length>limit&&'节选最近 '+limit+' 条，共 '+filtered.length+' 条',
      filter.origin==='message'?'仅查人工收录的摘要，未读取群聊全文。':'按发生时间排列，使用当前可见版本。待验证内容不能作为结论。']);
    return {title,lines,notice,story:true,filter,privateOnly:lines.some(r=>r.item?.personal)};
  }
  return {time,noteDate,question,incoming,origins,labels,build,select,answer,scope,filters,lookup,candidate};
})();
