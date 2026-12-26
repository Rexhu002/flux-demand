'use strict';
// Shared command rules for authenticated writes and the isolated public rehearsal.
// Only explicit user records are stored here. Assistant text and IM proposals are separate sources.
globalThis.FlowMemory=(()=>{
  const intakeKinds={progress:'进展',decision:'决定',hypothesis:'待验证',blocker:'阻塞'};
  const kinds={...intakeKinds,action:'待办线索'};
  const states={open:'',supported:'有证据支持',refuted:'未获支持',resolved:'已解决',withdrawn:'已撤回'};
  const operations={add:'记录',correct:'更正',verify:'复核',reopen:'重新打开',withdraw:'撤回',supersede:'更新决定'};
  const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(id);
  // Includes a task added since a draft was opened, even when none of its
  // originally quoted IDs changed. Compare only fields used in the recap.
  function workMark(items){
    const facts=items.map(f=>[f.id,f.status,f.updatedAt,f.owner,f.dueDate,f.text,
      ...(f.sourceDoc?[f.sourceDoc.id,f.sourceDoc.version,f.sourceDocMark]:[])]);
    return ProjectDocs.mark(facts.sort(([a],[b])=>a<b?-1:a>b?1:0));
  }
  // The journal stores canonical UTC instants. Date questions refer to when
  // an edition was saved, independently of a message or experiment's dates.
  function savedRange(from,through){
    const day=s=>typeof s==='string'&&/^[1-9]\d{3}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
      new Date(s).toISOString().slice(0,10)===s;
    if(!day(from)||!day(through)||from>through||Date.parse(through)-Date.parse(from)>30*86400000)return null;
    return {from,through,start:new Date(from+'T00:00:00+08:00').toISOString(),
      until:new Date(Date.parse(through+'T00:00:00+08:00')+86400000).toISOString()};
  }
  function fail(message,status=400){throw Object.assign(Error(message),{status});}
  function only(value,keys){
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('项目记录含有未知字段');
  }
  function body(value){
    if(typeof value!=='string'||!value.trim()||value.length>2000||value.includes('\u0000'))fail('请填写 1 至 2000 字的记录');
    return value.trim();
  }
  function command(input){
    const op=input?.op;
    if(op==='capture'){
      only(input,['op','eventId','demandVersion','via','parts','analysisReceipt','watchChanges','reviewPlan']);
      const {eventId,demandVersion,parts,via}=input;
      if(!validId(eventId)||typeof demandVersion!=='string'||!demandVersion||demandVersion.length>100||
        via!==undefined&&via!=='chat'||!Array.isArray(parts)||!parts.length||parts.length>6)
        fail('请核对项目版本并选择 1 至 6 条记录。');
      const entries=parts.map(part=>{
        only(part,['kind','text']);
        const text=body(part.text),kind=part.kind;
        if(typeof kind!=='string'||!Object.hasOwn(kinds,kind)||text.length>500)
          fail('请选择记录类型，每项最多 500 字。');
        return {kind,text};
      });
      if(new Set(entries.map(p=>JSON.stringify(p))).size!==entries.length)fail('有重复的分项，请只选择一次。');
      if(entries.reduce((n,p)=>n+p.text.length,0)>2000)fail('分项合计不能超过 2000 字。');
      const {analysisReceipt}=input;
      if(analysisReceipt!==undefined&&(via||typeof analysisReceipt!=='string'||
        !/^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|demo-\d{4}-\d\d-\d\d-(?:quality|spend|clicks))$/.test(analysisReceipt)||
        entries.some(e=>!['decision','action'].includes(e.kind))||new Set(entries.map(e=>e.kind)).size!==entries.length))
        fail('分析只可关联一条决定和一条下一步，请核对来源。');
      const {watchChanges,reviewPlan}=input;
      if(reviewPlan!==undefined){
        const review=entries.filter(p=>['action','hypothesis'].includes(p.kind)&&globalThis.ProjectFocus?.waits(p.text));
        if(!review.length||reviewPlan!=='note'&&(typeof reviewPlan!=='string'||!/^[a-f0-9]{64}$/.test(reviewPlan)||
          review.length!==1||!ProjectFocus.canVerify(ProjectFocus.waitRule(review[0].text))||
          entries.some(p=>ProjectFocus.declines(p.text)||p.kind==='decision'&&ProjectFocus.needsContext(p.text))))fail('请核对约定的条件与提醒方式。');
      }
      if(watchChanges!==undefined&&(typeof watchChanges!=='boolean'||!analysisReceipt||!entries.some(e=>e.kind==='decision')))
        fail('只有关联分析的决定可以选择依据变化提醒。');
      return {op,eventId,demandVersion,parts:entries,...(via?{via}:{}),...(analysisReceipt?{analysisReceipt}:{}),
        ...(watchChanges===undefined?{}:{watchChanges}),...(reviewPlan===undefined?{}:{reviewPlan})};
    }
    if(!Object.hasOwn(operations,op)||typeof op!=='string')fail('请选择记录操作');
    const edit=op==='add'||op==='correct',verify=op==='verify',replace=op==='supersede';
    only(input,['eventId','op','demandVersion',...(op!=='add'?['id','baseVersion']:[]),
      ...(edit?['kind','text']:[]),...(replace?['text','via']:[]),...(replace||op==='correct'?['reason']:[]),
      ...(verify?['state','result','reference','via']:[]),...(edit||verify||replace?['doc']:[]),...(op==='add'?['extractLine','via']:[])]);
    const {eventId,demandVersion,id,baseVersion,kind,state,doc,extractLine,reference,via}=input;
    if(via!==undefined&&(via!=='chat'||doc!==undefined||extractLine!==undefined))fail('请检查手记的记录方式');
    if(via&&verify&&(state!=='resolved'||!input.result))fail('请检查原阻塞和解决记录');
    if(!validId(eventId)||typeof demandVersion!=='string'||!demandVersion||demandVersion.length>100)fail('记录编号或项目版本无效');
    if(op!=='add'&&(!validId(id)||!Number.isSafeInteger(baseVersion)||baseVersion<1))fail('请选择要更新的记录');
    if(edit&&(typeof kind!=='string'||!Object.hasOwn(kinds,kind)))fail('请选择记录类型');
    if(verify&&!['supported','refuted','resolved'].includes(state))fail('请选择复核结果');
    if(reference!==undefined){
      only(reference,['id','at']);
      if(state==='resolved'||!FlowProof.valid(reference))fail('请核对实验引用和版本');
    }
    if(doc!==undefined){
      only(doc,['id','version']);
      if(!validId(doc.id)||!Number.isSafeInteger(doc.version)||doc.version<1)fail('关联文档无效');
    }
    if(extractLine!==undefined&&(!doc||!Number.isSafeInteger(extractLine)||extractLine<1||extractLine>30001))
      fail('请核对摘录所在的文档和行号');
    return {op,eventId,demandVersion,...(op==='add'?{}:{id,baseVersion}),...(edit?{kind,text:body(input.text)}:{}),
      ...(replace?{text:body(input.text)}:{}),
      ...(input.reason===undefined?{}:{reason:input.reason===''?'':body(input.reason)}),
      ...(verify?{state,result:input.result==null||input.result===''?'':body(input.result)}:{}),
      ...(doc?{doc:{id:doc.id,version:doc.version}}:{}),...(extractLine?{extractLine}:{}),
      ...(via?{via}:{}),...(reference?{reference:FlowProof.choice(reference)}:{})};
  }
  // Independent threads retain a common source and ordering. Never persist
  // an unchecked clause, an earlier draft, or a copy of its neighbours.
  function capture(c,context,makeId){
    const silent=c.analysisReceipt&&(c.watchChanges===false||globalThis.ProjectFocus?.analysisWatch(c.parts)===false);
    const reviewPlan=c.parts.some(p=>globalThis.ProjectFocus?.declines(p.text)||
      p.kind==='decision'&&globalThis.ProjectFocus?.needsContext(p.text))?'note':c.reviewPlan;
    return c.parts.map(({kind,text},i)=>({
      ...evolve(null,{op:'add',kind,text,via:c.via,reviewPlan,demandVersion:c.demandVersion,eventId:i?makeId():c.eventId},context),
      ...(c.analysisReceipt?{analysisReceipt:c.analysisReceipt}:{}),
      ...(silent&&kind==='decision'?{watchChanges:false}:{}),
      capture:{id:c.eventId,part:i+1,count:c.parts.length}
    }));
  }
  function evolve(before,c,{at,author,segment,docs,personal,watchKey,watchMetric,watchSource,refs=[]}){
    if(c.op!=='add'){
      if(!before||before.id!==c.id||before.version!==c.baseVersion||before.state==='withdrawn')
        fail('记录已变化，请查看最新版本后再操作。',409);
      if(!!before.personal!==!!personal)fail('项目可见范围已变化，请在原可见范围内更新记录。',409);
    }
    if(c.doc&&!docs?.some(d=>d.id===c.doc.id&&d.version===c.doc.version&&!d.archived))
      fail('关联文档已更新或归档，请重新核对版本。',409);
    const next={...before,id:before?.id||c.eventId,version:(before?.version||0)+1,op:c.op,
      created:before?.created||at,by:before?.by||author,at,author,personal:!!personal,
      segment:before?before.segment:segment,recordedSegment:segment,demandVersion:c.demandVersion};
    if(c.op==='withdraw')return {...next,state:'withdrawn'};
    if(c.op==='supersede'){
      if(before.kind!=='decision'||before.state!=='open'||generated(before))
        fail('只能更新当前有效的人工决定。',409);
      if(FlowMatches.text(c.text)===FlowMatches.text(before.text))fail('新决定与原决定相同。若只是勘误，请用「更正」。',422);
      // The new decision is made now. Do not transfer an old IM quotation,
      // document, experimental stage, model label or verification to it.
      return {id:next.id,version:next.version,op:c.op,created:next.created,by:next.by,author,at,
        personal:!!personal,segment,recordedSegment:segment,demandVersion:c.demandVersion,
        kind:'decision',text:c.text,doc:c.doc||null,state:'open',result:'',verificationDoc:null,
        decisionAt:at,reason:c.reason||'',...(c.via==='chat'?{via:'chat'}:{}),previousDecision:{version:before.version,segment:before.segment||null}};
    }
    if(c.reason!==undefined&&!before?.previousDecision)fail('只有更新后的决定可以更正调整原因。');
    delete next.verificationRef;
    delete next.verificationVia;
    delete next.verificationOrigin;
    if(c.op==='verify'){
      if(before.state!=='open'||!(before.kind==='hypothesis'&&['supported','refuted'].includes(c.state)||
         before.kind==='blocker'&&c.state==='resolved'))fail('这条记录当前不能这样复核。',409);
      if(c.reference)next.verificationRef=FlowProof.attach(refs,before,c.reference);
      if(c.via==='chat')next.verificationVia='chat';
      return {...next,state:c.state,result:c.result,verificationDoc:c.doc||null};
    }
    if(c.op==='reopen'&&before.state==='open')fail('记录仍在跟进中。',409);
    if(c.op==='correct'||c.op==='add'){
      if(before?.previousDecision){
        if(c.kind!=='decision')fail('已更新的决定不能改为其他类型。可撤回整条记录。',422);
        if(c.reason!==undefined)next.reason=c.reason;
      }
      if(generated(before)&&c.kind!=='hypothesis')
        fail('AI 推断需单独复核。可以更正原文，已有决定请另记一条。',422);
      // Edits to wording retain the original evidence. Changing the nature
      // of the statement or making a new decision does not inherit it.
      if(c.kind!==before?.kind){delete next.analysisReceipt;delete next.watchChanges;}
      if(next.analysisReceipt&&c.kind==='decision'&&globalThis.ProjectFocus?.analysisWatch([c])===false)next.watchChanges=false;
      next.kind=c.kind;next.text=c.text;next.doc=c.doc||null;
      delete next.watchKey;
      delete next.watchMetric;
      delete next.watchSource;
      delete next.watchCheck;
      // Explicitly keeping a note silent survives wording corrections.
      const rule=globalThis.ProjectFocus?.waitRule(c.text);
      if(segment&&next.segment===segment&&watchKey&&['action','hypothesis'].includes(c.kind)&&
        rule){
        // Bind even a manual wait to its original scope. The prefix prevents
        // an older, days-only server from firing it after a rollback.
        if(c.reviewPlan==='note')next.watchSilent=true;
        if(c.reviewPlan&&!next.watchSilent&&ProjectFocus.canVerify(rule))next.watchCheck=c.reviewPlan;
        next.watchKey=rule.manual||next.watchSilent?'check:'+watchKey:watchKey;
        if(watchMetric)next.watchMetric=watchMetric;
        if(watchSource)next.watchSource=watchSource;
      }
      if(c.op==='add'&&c.via==='chat')next.via='chat';
      if(before?.origin?.kind==='document'){
        if(c.doc&&(c.doc.id!==before.doc.id||c.doc.version!==before.doc.version))fail('文档摘录须保留原始来源。',409);
        next.doc=before.doc;
      }
      if(c.extractLine){
        const doc=docs.find(d=>d.id===c.doc.id);
        next.origin=FlowExtract.origin(doc,c);
        next.segment=doc.basis?.segment||null;
      }
    }
    return {...next,state:'open',result:'',verificationDoc:null};
  }
  function latest(events){
    const byId=new Map();
    for(const event of events)if((byId.get(event.id)?.version||0)<event.version)byId.set(event.id,event);
    return [...byId.values()].sort((a,b)=>b.seq-a.seq);
  }
  const origins={message:'群消息',agent:'AI 推断',system:'系统摘要',document:'文档摘录'};
  const generated=item=>item?.origin?.kind==='agent'||item?.origin?.kind==='document'&&!!item.origin.via;
  const sourceName=item=>item.origin?.kind==='document'&&item.origin.via?
    (item.origin.via==='company'?'公司 AI 文档':'助理文档')+' · 摘录':
    Object.hasOwn(origins,item.origin?.kind)?origins[item.origin.kind]:item.via==='chat'?'对话手记':'';
  const stateName=item=>item.state!=='open'?states[item.state]:kinds[item.kind];
  // The directory points to an edition. It does not need the author's name,
  // quoted message, document, text, or the database-wide event sequence.
  function pointer(note){
    if(!note||note.state==='withdrawn'||!validId(note.id)||!Number.isSafeInteger(note.version)||note.version<1||
      !Object.hasOwn(kinds,note.kind)||!Object.hasOwn(states,note.state)||!Object.hasOwn(operations,note.op)||
      typeof note.at!=='string'||!/^\d{4}-\d\d-\d\d(?:T[\d:.]+(?:Z|[+-]\d\d:\d\d))?$/.test(note.at))return null;
    const {id,version,at,op,kind,state}=note;
    const source=op==='verify'?note.verificationOrigin?.kind:op==='add'||op==='supersede'?
      (generated(note)?'agent':note.origin?.kind):null;
    return {id,version,at,op,kind,state,...(Object.hasOwn(origins,source)?{source}:{})};
  }
  // The multi-project draft links to confirmed editions. It cannot quote
  // decisions, personal notes or message bodies by selecting the project.
  function brief(demand,version,{note,decision,blocker},feedback){
    const visible=n=>n&&!n.personal&&n.state!=='withdrawn';
    const updates=[note,decision].filter((n,i)=>visible(n)&&(!i||n.id!==note?.id)).map(pointer).filter(Boolean);
    const n=visible(blocker)&&blocker.kind==='blocker'&&blocker.state==='open'&&!generated(blocker)&&blocker;
    const items=n?[{...pointer(n),segment:n.segment||null,text:n.text.length>120?n.text.slice(0,120)+'…':n.text}]:[];
    return {demand,version,items,updates,workMark:workMark(feedback)};
  }
  // Browser preview and the permissioned re-read must describe the same input.
  // No raw message, document body, previous version or editing reason is part
  // of a model attachment. Avoid splitting a surrogate pair at the boundary.
  function excerpt(n){
    const text=n.text.length>220?n.text.slice(0,220).replace(/[\uD800-\uDBFF]$/,'')+'…':n.text;
    const {id,version,kind,at,segment,state}=n;
    const origin=n.origin&&Object.hasOwn(origins,n.origin.kind)?{kind:n.origin.kind,
      ...(n.origin.kind==='document'&&n.origin.via?{via:n.origin.via==='company'?'company':'assistant'}:{})}:null;
    return {id,version,kind,state,at,segment:segment||null,text,...(origin?{origin}:{}),...(n.via==='chat'?{via:'chat'}:{})};
  }
  // An addressed IM decision is only a proposal. The reviewer must pick
  // one of their own current shared decisions and the exact edition. Do not
  // treat the order of delivery or the time of approval as the event order.
  function replacementAllowed(message,n,current){
    if(message?.origin!=='message'||message.kind!=='decision'||n?.kind!=='decision'||!n.mine||
      n.personal||n.state!=='open'||n.replacedBy||generated(n)||(message.segment??null)!==(current??null)||
      n.segment&&(!current||n.segment>current))return false;
    const prior=n.origin?.kind==='message'&&!n.origin.edited&&['add','supersede'].includes(n.op)?n.origin.at:n.at;
    return Date.parse(message.occurredAt)>Date.parse(prior)&&FlowMatches.text(message.text)!==FlowMatches.text(n.text);
  }
  const replacementCommand=(target,text)=>({op:'supersede',id:target.id,baseVersion:target.version,
    text,...(target.reason?.trim()?{reason:target.reason.trim()}:{})});
  // A cross-project lookup only needs shared decisions and explicitly reviewed
  // outcomes. Retain positive and negative reviews separately. Do not let the
  // most recent one hide all contradictory evidence.
  function lessons(notes){
    const items=[],counts=new Map();
    let limited=false;
    for(const n of notes.slice().sort((a,b)=>b.seq-a.seq)){
      if(n.personal||!(n.kind==='decision'&&n.state==='open'&&!generated(n)||
        n.kind==='blocker'&&n.state==='resolved'||n.kind==='hypothesis'&&['supported','refuted'].includes(n.state)))continue;
      const count=counts.get(n.state)||0;
      if(count>=2){limited=true;continue;}
      counts.set(n.state,count+1);
      const clip=s=>!s?'':s.length>180?s.slice(0,180)+'…':s;
      items.push({id:n.id,version:n.version,kind:n.kind,state:n.state,text:clip(n.text),result:clip(n.result),
        ...(n.reason?{reason:clip(n.reason)}:{}),...(n.evidencePending?{evidencePending:true}:{}),
        ...(n.evidenceUnavailable?{evidenceUnavailable:true}:{}),
        segment:n.segment||null,at:n.at,source:sourceName(n),doc:n.doc||null,verificationDoc:n.verificationDoc||null,
        ...(n.verificationRef?{basis:FlowProof.label(n.verificationRef)}:{}),
        ...(n.origin?.kind==='document'?{extract:FlowExtract.ref(n)}:{})});
    }
    return {items,limited};
  }
  // Explicit questions only. A statement such as “今天要关注点击率” stays a note.
  function reviewQuestion(text){
    return /^(?:请问|现在|这个项目|本段|实验|离|距离|的)*(?:复核(?:条件|进度)?(?:还差几天|到了吗|满足了吗|怎么样|如何)|还差几天(?:才)?(?:可以|能)?复核|还要等几天(?:才)?(?:可以|能)?复核|什么时候(?:可以|能)复核|复核条件|复核进度)(?:呢|啊)?$/.test(
      String(text||'').replace(/\s/g,'').replace(/[?？。！!]+$/,''));
  }
  function attentionQuestion(text){
    if(reviewQuestion(text))return true;
    const q=String(text||'').trim().replace(/[?？。！!]+$/,'').replace(/\s+/g,'');
    return !/为什么|为何|如何|怎么|上次|以前|已经|决定/.test(q)&&
      /(?:(?:关注|注意|留意|先做|先看|要做|要看|处理|复核)(?:什么|啥|哪些)(?:项目|需求|事情|事|内容|问题|提醒|变化|数据)?|(?:哪些|什么|啥|有没有|还有)(?:项目|事|事情|需求|变化|问题|内容)?(?:要|需要|值得|该|应该)?(?:我)?(?:先)?(?:关注|留意|处理|复核)的?|(?:有哪些|有没有|还有|有什么|哪些|什么|查看|看看)(?:项目|新的?|待处理的?)?提醒|(?:需要|要|值得)(?:我)?(?:关注|处理|留意)的(?:项目|需求|事|变化)?有哪些|今天的?提醒)(?:吗|么|呢|呀|啊)?$/.test(q);
  }
  // Keep a bare lookup such as 项目状态 out of the permanent journal.
  const statusTarget='(?:暂停|恢复|结束|开工|上线|开发中?|开发阶段|开始开发|开始实验|做实验|跑实验|实验中?|实验阶段|排期|待排期|方案设计)';
  const statusIntent=new RegExp('(?:是不是|是否|有没有|还在不在)(?:已经|已|还在|在|进入|开始|变成)?'+statusTarget+'了?$|'+statusTarget+'了?(?:吗|么|嘛|没|没有|呢)$');
  const statusEnd=new RegExp(statusTarget+'了?$');
  function statusQuestion(text){
    const raw=String(text||'').trim();
    if(!raw||raw.length>180||/[\r\n]|为什么|为何|几次|上次|以前|曾经|历史|何时|什么时候|哪天|怎么|计划|要不要|能否|是否要|待确认|建议|文档|数据|审批|取数|分组|流量|故障|放量|帮我改|请改/.test(raw))return false;
    const q=raw.replace(/\s+/g,'').replace(/[?？!！。]+$/,'');
    if(/^(?:请问|查看|看看|看下|查下|看一下|查一下|帮我看下|帮我查下|核对一下|这个|这条|当前|现在|目前|项目|需求|实验|的|AD-\d+)*(?:状态|阶段|现状)(?:呢|如何)?$/i.test(q))return true;
    if(/(?:(?:什么|啥|哪一?[个种])(?:状态|阶段|环节)|(?:到|在)(?:哪一?步|哪了|哪儿了|哪一?阶段))(?:了|啦|呀|啊|呢)?$/.test(q))
      return !/改为|改成|变成|切换|调整/.test(q);
    return statusIntent.test(q)||/[?？]$/.test(raw)&&statusEnd.test(q);
  }
  // Common conversational lookups also arrive without punctuation. Prefer a
  // read over a journal entry but keep explicitly labelled statements writable.
  function question(text){
    const q=String(text||'').trim().replace(/\s/g,'');
    if(/^(?:进展|决定|阻塞|待办|假设|记下|记一下)[：:]/.test(q))return false;
    return /^(?:(?:请问|现在|目前|这次|上次|今天|明天|我们|这边|这个|这个项目|这个需求|这项目|项目|需求|接下来|然后|到底|还|那|咋回事|所以)[，,]?){0,5}(?:为啥|咋(?:样|办|回事|了|还|没|看|处理)|啥(?:情况|时候|进度|原因|状态|问题)|怎么|什么时候|谁来|谁在|谁跟|谁负责|能否|能不能|可不可以|该不该|要不要|还要等多久|还差几天)/.test(q)||
      /(?:为啥(?:还没|没|不|要|要先|还要|无法|一直)|啥情况|咋样了|还要等多久|差几天|谁来跟(?:进)?|哪天能放量|有没有卡点|卡在哪儿?|进展咋样|什么时候可以放量)[^。；\n]{0,25}[。！!]*$/.test(q)&&
        !/确认|决定|讨论|等|安排|记录|解决|复核/.test(q);
  }
  function classify(text){
    const t=String(text||'').trim();
    if(question(t)||globalThis.ProjectLibrary?.parse(t)||globalThis.ProjectDocReview?.question(t)||attentionQuestion(t)||statusQuestion(t)||globalThis.ProjectTransitions?.question(t)||globalThis.FlowEvidence?.historyQuestion(t)||globalThis.FlowEvidence?.queueQuestion?.(t)||
      globalThis.FlowEvidence?.briefQuestion?.(t)||globalThis.FlowStory?.question(t))return 'ask';
    if(/(?:如何|怎么)(?:被)?(?:解决|处理|解除)的|解决了什么|有没有(?:被)?(?:解决|处理|恢复)|(?:解决|恢复|解除|处理)了?(?:吗|么|嘛|呢|没|没有)[。!！]*$/.test(t)&&globalThis.FlowEvidence?.blockers?.(t))return 'ask';
    if(/[?？]$|^(?:请问|帮我查|整理简报|整理项目简报|生成简报|有什么|还有哪些|还有什么|有类似|以前有|查一下|查下|看一下|看看|回顾一下|有哪些|有没有|有无|哪些|什么|谁|怎么|为什么|为何|给我总结|总结一下|最近.{0,8}(?:情况|进展|决定)|上次.{0,8}(?:决定|原因|为什么|为何|怎么|哪些|谁|什么)|(?:目前|现在|项目|我们|这个项目|这次).{0,8}(?:卡在哪里|有何|有什么|进展如何|有哪些|为何|为什么))|(?:什么时候|是啥|为什么|怎么样|多少|如何|哪些|了吗|了没|哪天|几天|什么原因|是什么|怎么办|是谁|是谁的|吗|呢|待办有哪些|还有什么|的原因|卡在哪里|在哪|怎么样了|怎么了|怎么说|进展如何|下一步做什么)$/.test(t))
      return 'ask';
    if(/(?:猜测|假设|怀疑|待验证|需要验证|可能|不确定|或许|我觉得|我认为|我在想|猜想|疑似)/.test(t))return 'hypothesis';
    if(/(?:已(?:经)?(?:解除|解决|恢复|排除|打通|修复)|不再阻塞|没有阻塞|不卡了|解除阻塞)/.test(t)||globalThis.FlowRecovery?.recovery(t))return 'progress';
    if(/(?:阻塞|被卡|卡在|卡住|受阻|缺少权限|无法继续|被阻|阻碍)/.test(t))return 'blocker';
    if(!/(拟定|尚未|还没|没[有做]|未决定|未确认|预计|打算|准备|计划|建议|等确认|待确认|考虑|如果|是否|暂未)/.test(t)&&
      /(?:决定|已确定|达成一致|敲定|确定先|已确认|拍板|暂不放量|先不放量)/.test(t))return 'decision';
    if(globalThis.ProjectSense?.nextStep(t))return 'action';
    return 'progress';
  }
  function review(item,docs,segment){
    const flags=[];
    if(item.evidencePending)flags.push(item.evidenceUnavailable?'原依据当前不可核验':'原依据已变');
    if(item.segment&&segment&&item.segment!==segment)flags.push('已切至第 '+segment+' 段');
    for(const ref of [item.doc,item.verificationDoc]){
      if(!ref)continue;
      if(ref===item.doc&&(item.origin?.kind==='document'||item.extract)){
        const check=FlowExtract.change(item,docs);
        if(check?.reason)flags.push(check.reason);
        continue;
      }
      const doc=docs.find(d=>d.id===ref.id);
      if(!doc||doc.archived)flags.push('原文档不可用');
      else if(doc.version!==ref.version)flags.push('文档 v'+ref.version+' 已更新至 v'+doc.version);
    }
    return [...new Set(flags)];
  }
  // These phrases only offer a preview. They do not infer delivery, an end
  // date, a traffic share or a SID from a discussion about a possible change.
  function statusHint(item,current){
    if(!item||item.origin||item.state!=='open'||!['progress','decision'].includes(item.kind))return '';
    const text=item.text.trim();
    if(statusQuestion(text)||/[?？]|是否|如果|考虑|不|未|计划|准备|可能|下周|预计|明天|打算|建议|之后|等到|假设|暂缓|取消|没有|恢复|重启|以为|听说|上周|去年|上次|曾经|历史|此前|过去|后来|已经重新|吗|呢|举例|示例|误报|误写|误传|说错|写错|旧记录|待核实|待确认|转述|模拟/.test(text))return '';
    // Match a complete, leading assertion about this project. A quote, the
    // end of a subtask or "研发已开工单" is not a project state transition.
    const lead=text.replace(/^(?:进展|确认|状态更新)\s*[：:]\s*/,'');
    const parts=lead.replace(/^(?:目前|现在|当前|今日|今天|刚刚|刚才)[，,\s]*/,'').split(/[，,。；;！!\n]/);
    const first=parts.shift().trim();
    const other=parts.join('');
    if(/暂停|开工|开发中|开始开发|进入开发|结束|开始实验|启动实验|实验中|进入实验|待排期|产品方案设计|技术\/设计方案产出/.test(other))return '';
    const subject=/^(?:本|该|这个|这条)?(?:项目|需求)/;
    const declared=subject.test(first);
    const clause=first.replace(subject,'').replace(/^(?:目前|当前|现在|现已|已经|已|正式|仍然|依然|仍)/,'');
    const literal=clause.replace(/^(?:状态\s*(?:是|为|[：:])\s*|进入|处于|转入)/,'');
    let state='';
    if((declared||/^状态/.test(first))&&globalThis.FlowProjectStates?.includes(literal))state=literal;
    else if(declared&&/^结束了?$/.test(clause))state='已结束';
    else if(declared&&/^(?:暂时|先)?暂停(?:了|推进)?$/.test(clause)||
      /^(?:实验(?:已|已经|先|暂时)?|(?:我|我们|大家|团队)?(?:已|已经)?(?:决定|确认)(?:暂时|先)?)暂停(?:实验|项目|需求|了|推进)?$/.test(first))state='暂停';
    else if(declared&&/^(?:进入实验阶段|开始实验|启动实验)了?$/.test(clause)||
      /^(?:已|已经|正式)(?:开始|启动)实验了?$/.test(first)||
      /^(?:今天|今日|刚刚|刚才)/.test(lead)&&/^(?:开始|启动)实验了?$/.test(first))state='实验中';
    else if((declared||/^研发/.test(first))&&/^(?:开始开发|进入开发阶段|开工)了?$/.test(
      declared?clause:first.replace(/^研发(?:已经|已|正式)?/,'')))state='开发中';
    return state!==current?state:'';
  }
  return {review,reviewQuestion,statusHint,statusQuestion,question,capture,intakeKinds,kinds,states,operations,stateName,sourceName,excerpt,generated,validId,command,evolve,latest,classify,attentionQuestion,lessons,
    pointer,brief,savedRange,workMark,replacementAllowed,replacementCommand};
})();
