'use strict';
// A short follow-up is local to the immediately preceding answer. Store only
// edition pointers for replay. A reference never becomes an instruction.
globalThis.ProjectRecall=(()=>{
  const clean=t=>String(t||'').trim().replace(/[\s，,]/g,'').replace(/[。？！?!]+$/u,'');
  function parse(text){
    if(!text||text.length>48)return;
    let t=clean(text).replace(/^(?:请问|那么|那|所以|再问下|我想问|请再说说)/,'');
    const rank=/^第([1-9]\d?|[一二两三四五六七八九十])(?:个|条|项)/.exec(t);
    const order=rank&&(Number(rank[1])||(rank[1]==='两'?2:'零一二三四五六七八九十'.indexOf(rank[1])));
    if(rank)t=t.slice(rank[0].length).replace(/^的/,'');
    t=t.replace(/^(?:这(?:条|项|个)(?:记录|决定|决策|手记|假设|阻塞)?|它|刚才那条|上面那条)(?:的)?/,'')
      .replace(/(?:呢|呀|啊|吗)$/,'');
    if(!t&&order)return {order};
    const proof=/^(?:当时)?(?:复核时?)?(?:看(?:看|的|的是)?|查(?:看)?|用(?:的|了|的是)?|引用(?:的|了|的是)?)?(?:哪(?:一)?份|哪些|什么|的)?(?:数据|实验数据|实验报告|报告|复核数据|原引用|引用数据|数据口径|实验引用|报告引用|复核引用|数据依据|口径)$/.test(t)&&
      /当时|复核|引用|哪份|哪一份|数据依据|数据口径/.test(t);
    const action=proof?'proof':
      /^(?:被(?:哪(?:一|几)?篇|哪些|什么)(?:项目)?(?:文档|资料)(?:引用|用到)(?:过|了)?|(?:哪(?:一|几)?篇|哪些)(?:项目)?(?:文档|资料)(?:引用|用到)(?:了|过)?(?:这(?:条|个)(?:手记|决定|记录|阻塞|假设)?|它)?|在哪些文档里(?:用到|用过|引用)(?:了|过)?|引用去向|被引用在哪(?:里|些文档)?)$/.test(t)?'uses':
      /^(?:为什么|为啥|怎么回事|原因|(?:调整|改动|变化|改变|变更|复核|判断)?(?:原因|依据|理由)(?:是(?:什么|啥)|有哪些)?|为什么(?:这么|这样)(?:改|决定|调整|判断)|为什么(?:要)?改(?:了)?|怎么(?:验证|复核|解决|处理)的|有什么依据|凭什么)$/.test(t)?'why':
      /^(?:上(?:一个|个|一条)(?:的)?(?:决定|决策)(?:是什么|是啥)?|原(?:来|本)的决定|之前(?:的决定)?|更早的决定|原来|改之前|之前怎么定的|之前是怎么决定的)$/.test(t)?'before':
      /^(?:上(?:一|个)版(?:本)?|更正前|前一版|上一版写了什么)$/.test(t)?'revision':
      /^(?:来源|出处|原文|是谁记的|谁记的|谁记录的|哪来的|哪里来的|从哪里来(?:的)?|出自哪里|谁说的|什么时候记的|哪份文档|是哪份文档|(?:来源|出处)(?:是)?(?:什么|啥|在哪|哪里)|看看原文|看原文|原文是什么)$/.test(t)?'source':'';
    if(action)return {action,...(order?{order}:{})};
  }
  const labels={why:'为什么？',before:'上个决定呢？',revision:'上一版呢？',source:'来源呢？',proof:'看复核数据'};
  function refs(answer){
    if(!answer?.lines||answer.lessons||answer.focus)return [];
    return answer.lines.flatMap(({source:s,item,phase,historical},i)=>{
      if(s?.type!=='memory'||!FlowMemory.validId(s.id)||!Number.isSafeInteger(s.version)||s.version<1)return [];
      return [{id:s.id,version:s.version,order:i+1,old:!!(item?.replacedBy||phase==='issue'||phase==='former'||historical)}];
    });
  }
  function plan(row,text,answer){
    const lookup=row&&(globalThis.ProjectLibrary?.parse(text)||globalThis.ProjectLibrary?.move(text,answer?.library));
    if(lookup)return {demand:row.id,action:'library',lookup};
    const period=row&&answer?.period&&globalThis.ProjectPeriod?.move(text,answer);
    if(period)return {demand:row.id,action:'period',...period};
    if(row&&answer?.statusCheck&&!answer.transition&&
      /^(?:那|所以)?(?:上次|之前|当时)?(?:是)?(?:谁(?:改|调|调整|确认|更新)|(?:什么时候|哪天|几点)(?:改|调|确认|变|更新))(?:了|的)?(?:呢|呀)?$/.test(clean(text)))
      return {demand:row.id,action:'transition'};
    const parsed=parse(text);
    if(!row||!parsed)return;
    const {order}=parsed,action=parsed.action||answer?.picking?.action;
    if(!action)return;
    const pool=answer?.picking?.refs||refs(answer);
    const base={demand:row.id,action};
    if(order){
      const ref=pool.find(n=>n.order===order);
      return ref?{...base,ref}:{...base,missing:true};
    }
    if(!pool.length)return answer||action==='proof'||action==='uses'||/^(?:那|所以)?(?:为什么|为啥|来源|上个决定|上一版|出处|之前)(?:呢)?$/.test(clean(text))?{...base,missing:true}:undefined;
    if(pool.length===1&&(answer?.lines.length===1||answer?.followed))return {...base,ref:pool[0]};
    return {...base,refs:pool.slice(0,10)};
  }
  function prompt(answer){
    if(!answer||answer.picking||!refs(answer).length)return [];
    if(answer.lines.length!==1)return answer.lines.some(r=>r.item?.verificationRef)?[labels.proof]:[];
    const item=answer.lines[0].item;
    if(!item)return [];
    const list=[];
    if(item.verificationRef)list.push('proof');
    if(item.previousDecision)list.push('before');
    if(item.reason||item.result||item.verificationRef)list.push('why');
    if(item.origin||item.via||item.doc||item.verificationOrigin)list.push('source');
    return list.filter(action=>action!==answer.followed).map(key=>labels[key]).slice(0,2);
  }
  function controls(answer,reviewOnly=false){
    const buttons=reviewOnly?[]:answer?.choices?.map(c=>({key:'第'+c.order+'条',label:'第 '+c.order+' 条 · '+c.title}))||
      prompt(answer).map(label=>({key:label,label}));
    if(answer?.review)buttons.push(answer.review);
    if(answer?.library){
      if(answer.library.offset)buttons.push({key:'上页文档',label:'上页文档'});
      if(answer.library.more)buttons.push({key:'更多文档',label:'更多文档'});
    }
    if(answer?.period){
      if(answer.paging?.past.length)buttons.push({key:'上一页',label:'较新记录'});
      if(answer.paging?.more)buttons.push({key:'下一页',label:'更早记录'});
      const other=({今天:'昨天',昨天:'今天',前天:'昨天',本周:'上周',上周:'本周',本月:'上月',上月:'本月'})[answer.period]||'本周';
      buttons.push({key:other+'有什么进展？',label:'看'+other});
    }
    if(answer?.handoffShortcut)buttons.push({key:'整理项目交接',label:'展开交接清单'});
    return !buttons.length?'':'<div class="vm-follow-on'+(answer.choices?' vm-picks':'')+'" role="group" aria-label="'+(answer.library?'继续查找项目文档':'继续查阅原手记')+'">'+
      buttons.map(b=>'<button class="scene-link" type="button" data-vm-continue="'+esc(b.key)+'">'+esc(b.label)+'</button>').join('')+'</div>';
  }
  const join=xs=>xs.filter(Boolean).join(' · ');
  const stage=n=>n.segment?'第 '+n.segment+' 段':'';
  const format=v=>v?FlowStory.time(v).slice(0,16):'';
  function explain(n,action,old){
    const name=FlowMemory.stateName(n),origin=n.origin;
    const title=join([old&&'历史版本',name,stage(n),'v'+n.version]);
    const detail=FlowEvidence.clip(n.text,480);
    if(action==='why'){
      let why='';
      if(n.kind==='decision')why=n.reason?'记录的调整原因 · '+n.reason:'没有单独记录决定原因。';
      else if(n.kind==='blocker')why=n.state!=='resolved'?'这条阻塞尚未标为解决。':
        n.result?'处理记录 · '+n.result:'已标为解决，未填写处理方式。';
      else if(n.kind==='hypothesis')why=n.state==='open'?'这条假设尚未复核。':
        n.result?'复核记录 · '+n.result:'没有补充文字说明。';
      else why='这条进展没有单独记录原因。';
      const proof=n.verificationRef&&'复核时引用 · '+FlowProof.label(n.verificationRef);
      return {title,text:[FlowEvidence.clip(why,480),proof,'原记录 · '+detail].filter(Boolean).join('\n')};
    }
    if(action==='source'){
      const from=FlowMemory.sourceName(n)||'人工手记';
      const source=join([from,origin?.label,origin?.kind==='document'?'v'+n.doc.version+' 第 '+origin.line+' 行':'',format(origin?.at)]);
      const review=join([n.author,origin?'收录于':n.decisionAt?'更新决定于':'记录于',format(n.decisionAt||n.created),origin?.edited&&'收录时有调整']);
      const verify=n.verificationOrigin;
      const mark=verify?join(['解决消息',verify.label,format(verify.at)]):'';
      const revised=n.version>1&&n.op!=='supersede'?join([FlowMemory.operations[n.op],format(n.at)]):'';
      return {title,text:[source,review,revised,mark,'记录内容 · '+detail,
        origin?.quote&&origin.quote!==n.text?'原摘录 · '+FlowEvidence.clip(origin.quote,480):''].filter(Boolean).join('\n')};
    }
    return {title,text:detail+(n.reason?'\n调整原因 · '+FlowEvidence.clip(n.reason,360):'')};
  }
  const unavailable=notice=>({title:'需要重新核对',lines:[],notice});
  const missing=()=>unavailable('这句话还没有对应到一条手记。请先查本项目的决定、阻塞或假设，再追问。');
  async function read(row,request,prior){
    if(!request||request.demand!==row.id||request.missing)return missing();
    if(request.action==='library')return ProjectLibrary.read(row,request.lookup);
    if(request.action==='period')return ProjectPeriod.read(row,request.period,FlowMemoryStore.open(row),request.cursor);
    if(request.action==='transition')return ProjectContext.ask(row,'上次状态变更');
    if(request.refs){
      const choices=request.refs.map(ref=>{
        const line=prior?.lines?.[ref.order-1];
        const caption=line?.source?.id===ref.id&&line?.source?.version===ref.version?
          FlowEvidence.clip((line.phase==='resolution'?line.text:line.item?.text||line.text).split('\n')[0],38):'手记 v'+ref.version;
        return {order:ref.order,title:caption};
      });
      return {title:'想追问哪条手记？',lines:[],choices,picking:request,
        notice:'点选或回复序号。'};
    }
    const handle=FlowMemoryStore.open(row),{ref,action}=request;
    const stale=()=>unavailable('这条手记有更新、已撤回或当前不可见。请重新查阅项目记录。');
    async function exact(version,head){
      const page=await handle.load({history:ref.id,revision:version});
      const item=page.items[0],edition=page.edition;
      if(!handle.current()||page.version!==handle.expected||edition?.state==='withdrawn'||
         !edition?.latest||edition.revision!==version||head&&edition.latest!==head||
         item?.id!==ref.id||item.version!==version||item.state==='withdrawn')return;
      return {item,head:edition.latest};
    }
    const target=await exact(ref.version,ref.old?null:ref.version);
    if(!target)return stale();
    const before=action==='before',previous=before||action==='revision';
    let n=target.item;
    if(previous){
      const version=before?n.previousDecision?.version:n.version-1;
      if(!version)return unavailable(before?'这条手记没有关联上一个决定。其他独立记录可在项目脉络核对。':'这是该手记的第一个版本。');
      const found=await exact(version,target.head);
      if(!found||before&&found.item.kind!=='decision')return stale();
      n=found.item;
    }
    const old=n.version!==target.head;
    if(action==='uses'){
      const uses=ProjectCitations.index(row,ProjectWriter.docs(row));
      const docs=ProjectCitations.referring(uses,n,old);
      const lines=docs.slice(0,8).map(d=>({title:d.title+' · 文档 v'+d.version,at:d.at,
        text:ProjectCitations.label(d),source:{type:'docs',id:d.id,version:d.version}}));
      if(docs.length>8)lines.push({title:'查看全部 '+docs.length+' 篇',text:'在原手记下展开文档引用。',source:{type:'memory',id:n.id,version:n.version}});
      return {title:docs.length?'引用'+(old?'手记 v'+n.version:'这条手记')+'的文档 · '+docs.length+' 篇':'未找到文档引用',
        lines,privateOnly:true,followed:action,
        notice:'只查本项目已保存文档的当前正文和明确版本链接。'+(old?'只列该历史版本。':'不含草稿和外链。')};
    }
    if(action==='proof'){
      const sample=ProjectProof.recall(row,n);
      const line={group:'note',item:n,at:n.at,historical:old,headVersion:target.head,
        title:join([old&&'历史手记',FlowMemory.stateName(n),stage(n),'v'+n.version]),
        text:[FlowEvidence.clip(n.text,480),n.result&&'人工复核 · '+FlowEvidence.clip(n.result,480),sample.caption].filter(Boolean).join('\n'),
        source:{type:'memory',id:n.id,version:n.version},measurement:sample.lines};
      return {title:'复核时的实验数据',lines:[line],followed:action,privateOnly:!!n.personal&&row.visibility!=='private',
        notice:[old&&'原手记已到 v'+target.head+'。',sample.notice].filter(Boolean).join(' ')};
    }
    const line={...explain(n,action,old),group:'note',item:n,historical:old,headVersion:target.head,at:n.decisionAt||n.at,
      source:{type:'memory',id:n.id,version:n.version}};
    const lines=[line];
    if(action==='source'&&n.doc&&ProjectWriter.docs(row).some(doc=>doc.id===n.doc.id)){
      lines.push({title:'关联文档 v'+n.doc.version,text:'回到当时的文档版本核对原文。',source:{type:'docs',id:n.doc.id,version:n.doc.version}});
    }
    return {title:({why:'记录中的依据',before:'上个决定',revision:'上一版手记',source:'记录来源'})[action],
      lines,privateOnly:!!n.personal&&row.visibility!=='private',followed:action,
      notice:old?'此处为历史记录，当前已到 v'+target.head+'。':action==='why'?'只列出手记中已有的说明。':''};
  }
  return {parse,refs,plan,prompt,controls,explain,read};
})();
