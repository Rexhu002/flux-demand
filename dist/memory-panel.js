'use strict';
globalThis.MemoryPanel=(()=>{
  const model=FlowMemory,clip=FlowEvidence.clip;
  const prompts=['现在卡在哪里？','上次为什么换组？','还有哪些待验证？','这段效果怎么样？','今天要关注什么？','有哪些待确认？'];
  const groups={note:'人工记录',doc:'项目文档',experiment:'实验分段',follow:'跟进与引用',message:'消息建议',log:'需求变更'};
  const pending=new Map();
  const path=(row,id,version)=>ProjectSpace.path(row,'memory',id,version);
  const date=stamp=>stamp?activityTime(stamp).slice(5):'';
  const opt=(key,name,selected)=>'<option value="'+esc(key)+'" '+(selected?'selected':'')+'>'+esc(name)+'</option>';
  const kinds=selected=>Object.entries(model.kinds).map(([k,name])=>opt(k,name,k===selected)).join('');
  const noteOptions=()=>opt('','全部类型')+opt('progress','进展')+opt('decision','决定')+opt('action','待办线索')+
    '<optgroup label="阻塞">'+opt('blocker','全部阻塞')+opt('blocker/open','未解决的阻塞')+opt('blocker/resolved','已解决的阻塞')+'</optgroup>'+
    '<optgroup label="假设">'+opt('hypothesis','全部假设')+opt('hypothesis/open','待验证')+opt('hypothesis/reviewed','已复核')+opt('hypothesis/supported','有证据支持')+
    opt('hypothesis/refuted','未获支持')+'</optgroup>'+opt('withdrawn','已撤回');
  const button=(action,label,cls='v-link')=>'<button type="button" class="'+cls+'" data-memory="'+action+'">'+esc(label)+'</button>';
  const propose=(n,status)=>'<button type="button" class="v-link" data-memory="propose" data-status="'+esc(status)+
    '" data-version="'+Number(n.version)+'">核对状态 → '+esc(status)+'</button>';
  const link=(href,text)=>'<a class="v-link" href="'+esc(href)+'">'+esc(text)+'</a>';
  function match(row,n){
    if(!n||!model.validId(n.id)||!Number.isSafeInteger(n.version))return '';
    const label=['有相同表述',n.source,n.state!=='open'&&model.stateName(n),n.segment?'第 '+n.segment+' 段':'未关联实验段',
      n.at&&activityTime(n.at).slice(0,10)].filter(Boolean).join(' · ');
    return '<div class="vm-match"><span>'+esc(label)+'</span>'+
      '<a class="v-link" href="'+esc(path(row,n.id,n.version))+'" target="_blank" rel="noopener noreferrer" '+
      'aria-label="新标签页查看相同表述的原记录 v'+n.version+'">查看 v'+n.version+' ↗</a></div>';
  }
  const matched=new WeakMap();
  function showMatch(form,row,n){
    const host=form.querySelector('[data-vm-match]');
    if((matched.get(host)||null)===(n||null))return !host.hidden;
    const html=match(row,n);
    host.hidden=!html;host.innerHTML=html;matched.set(host,n);
    return !!html;
  }
  const readonly=row=>!!row.archived||!!workspaceState.access?.publicReadOnly;
  const empty=text=>'<div class="vm-empty">'+esc(text)+'</div>';
  const badge=n=>'<span class="vm-badge" data-kind="'+esc(n.state==='open'?n.kind:n.state)+'">'+esc(model.stateName(n))+'</span>';
  function docOptions(row,selected){
    const list=ProjectWriter.docs(row).filter(d=>!d.archived);
    if(!list.length&&!selected)return '';
    const saved=selected&&list.find(d=>d.id===selected.id&&d.version===selected.version);
    return '<label class="vm-doc-pick"><span>关联文档</span><select name="doc" aria-label="关联项目文档">'+
      opt('','不关联',!selected)+(selected&&!saved?opt('old','原版本已更新或归档，重新选择',true):'')+
      list.map(d=>opt(d.id,d.title+' · v'+d.version,d===saved)).join('')+'</select></label>';
  }
  function getDoc(row,form){
    const id=form.elements.doc?.value;
    if(!id)return {};
    const doc=ProjectWriter.docs(row).find(d=>d.id===id&&!d.archived);
    if(!doc)throw Error('请重新选择关联文档，或选择不关联。');
    return {doc:{id,version:doc.version}};
  }
  function docLink(row,citation){
    if(!citation)return '';
    const d=ProjectWriter.docs(row).find(d=>d.id===citation.id);
    if(!d)return '<span>原文档 v'+Number(citation.version)+' 已不可用</span>';
    return link(ProjectSpace.path(row,'docs',d.id,citation.version),d.title+' · v'+citation.version+
      (d.version===citation.version?'':'（当前 v'+d.version+'）')+(d.archived?' · 已归档':''));
  }
  function compose(row,full=false){
    const locked=readonly(row);
    return '<section class="v-card vm-capture"><div class="v-line"><h2>'+(locked?'问项目':'随手记 / 问项目')+'</h2>'+
      (full?button('summary','整理简报'):'<div class="v-tools">'+ProjectIntake.button(row)+link(path(row),'全部记忆 →')+'</div>')+'</div>'+
      '<form class="vm-form"><textarea rows="3" aria-label="记录项目想法或提问" placeholder="'+
      (locked?'问问已有决定或历史进展…':'记下讨论，或问「为什么先不放量？」')+'"></textarea>'+
      '<div data-vm-match role="status" hidden></div><div data-resolution hidden></div><div data-decision hidden></div>'+
      '<div class="vm-form-bar">'+(locked?'<small>项目只读</small>':'<select name="mode" aria-label="选择输入用途">'+
        opt('','自动识别')+opt('ask','提问')+kinds()+opt('minutes','会议纪要')+'</select>')+
        '<button class="primary" type="submit" disabled>'+(locked?'提问':'记下')+'</button></div></form>'+
      '<div class="vm-hint" role="status" hidden></div><div class="vm-prompts">'+(full?prompts:[prompts[4],prompts[1],
        ...(row.visibility==='private'?[]:['类似项目怎么做的？'])]).map(p=>
        '<button type="button" data-memory="question" data-question="'+esc(p)+'">'+esc(p.slice(0,-1))+'</button>').join('')+
        (!full&&!locked&&ProjectContext.canUpdate(row)?button('sync','写同步稿'):'')+'</div>'+
      '<div class="vm-output" aria-live="polite"></div></section>';
  }
  function page(row){
    return '<div class="v-columns vm-layout"><div class="v-card vm-library">'+
      '<div class="vm-narrow-context"><span>'+esc(row.title)+'</span>'+button('compose','回到随手记 ↑')+'</div>'+
      '<div class="v-line"><h2>项目记忆</h2>'+
      '<div class="v-tools">'+ProjectIntake.button(row)+button('refresh','刷新')+button('export','导出记录')+'</div></div>'+
      '<div class="vm-tabs" role="group" aria-label="记录来源">'+button('notes','手记','vm-tab')+button('sources','关联依据','vm-tab')+'</div>'+
      '<div class="vm-filter"><label>'+icon('search')+'<input type="search" maxlength="100" placeholder="搜索记录与复核内容" aria-label="搜索项目记忆"></label>'+
      '<select aria-label="筛选项目记忆" data-memory-filter></select>'+
      '<select aria-label="筛选实验分段" data-memory-segment hidden></select></div><div class="vm-subline"></div>'+
      '<div class="vm-list" aria-live="polite"></div><div class="vm-tail"></div></div>'+
      '<div class="v-stack vm-side">'+compose(row,true)+
      '<section class="v-card vm-evidence"><div class="v-line"><h2>相关依据</h2>'+button('sources','查看全部')+'</div>'+
      '<div data-memory-evidence></div>'+(row.visibility==='private'?'':button('related','查找类似历史项目 →'))+'</section></div></div>';
  }
  function brief(row,heads,disputed){
    return ['blocker','decision','action','hypothesis','progress'].flatMap(k=>{
      const n=heads.find(h=>h.kind===k);
      if(k==='decision'&&disputed)return ['<a class="vm-line" href="'+esc(ProjectSpace.listPath(row,{kind:'decision'}))+'"><b>决定</b><span>放量决定有分歧，待核对</span>'+icon('right')+'</a>'];
      if(!n||k==='action'&&(ProjectMemoryFollow.linked(row,n)||n.segment&&n.segment!==activeSegment(row).number))return [];
      return ['<a class="vm-line" href="'+esc(path(row,n.id))+'"><b>'+model.kinds[k]+
        (n.count>1&&['blocker','hypothesis'].includes(k)?' '+n.count:'')+'</b><span>'+(n.segment&&hasLinkedExperiment(row)&&n.segment!==activeSegment(row).number?'<small>第 '+Number(n.segment)+' 段</small>':'')+ (n.origin?'<small>'+esc(model.sourceName(n))+'</small>':'')+esc(clip(n.text,100))+'</span>'+icon('right')+'</a>'];
    }).slice(0,3).join('');
  }
  function citation(row,item,label){
    const s=item.source;
    if(s.type==='docs'&&s.line)return '<a class="v-link" href="'+esc(FlowEvidence.href(row,s))+'" data-vm-doc-line="'+s.line+'">定位原文</a>';
    if(s.type==='project')return link(FlowLessons.path(s),s.memory?'回查手记 · v'+s.version:s.segment?'回查分段':'打开原项目');
    if(s.type==='inbox'&&s.receipt&&model.validId(s.id))return button('receipt-'+s.id,'处理记录');
    if(s.type==='inbox')return button(item.pending?'pending':'handled',label||'查看建议');
    if(s.type==='memory')return link(path(row,s.id,s.version),label||'查看原文');
    if(s.type==='intake')return button('review-'+(s.origin||'all'),'核对线索');
    const name={docs:'打开文档',experiments:'查看实验',history:'查看变更',follow:'查看跟进',overview:'概览'}[s.type];
    return link(FlowEvidence.href(row,s),label||name);
  }
  function response(row,answer,panel){
    if(answer.lessons)return '<section class="vm-answer vm-lessons"><div class="v-line"><strong>'+esc(answer.title)+'</strong>'+
      button('dismiss','收起')+'</div>'+FlowLessons.display(answer,(s,name)=>link(FlowLessons.path(s),name+' →'))+
      '<small>'+esc(answer.notice)+'</small></section>';
    const label=answer.browse?.kind==='decision'?'查看决定手记':'查看全部匹配';
    const suggested=answer.suggestion;
    const browse=answer.browse?(panel?button('browse',label):link(ProjectSpace.listPath(row,answer.browse),label)):'';
    return '<section class="vm-answer"><div class="v-line"><strong>'+esc(answer.title)+'</strong>'+button('dismiss','收起')+'</div>'+
      answer.lines.map(r=>'<div><div class="vm-ref">'+esc(r.title)+(r.at&&!answer.update?' · '+esc(r.local?.slice(0,16)||date(r.at)):'')+
        ' '+citation(row,r)+'</div><p>'+esc(r.text)+'</p>'+ProjectProof.measurement(r)+'</div>').join('')+
      (answer.notice?'<small>'+esc(answer.notice)+'</small>':'')+browse+
      (answer.statusCheck?'<footer>'+button('recheck','重新核对')+
        (answer.hasTransition?'<button type="button" class="scene-link" data-vm-continue="上次状态变更">查上次变更</button>':'')+
        (suggested?'<span class="vm-suggest" data-record="'+esc(suggested.id)+'">'+propose(suggested,suggested.hint)+'</span>':'')+
        '</footer>':ProjectRecall.controls(answer))+(answer.focus?button('attention','查看本项目提醒 →'):'')+
      (answer.story?link(ProjectStory.path(row,answer.filter),'查看项目脉络 →'):'')+
      (answer.lines.length&&!ProjectContext.reviewRequired(answer)?'<footer>'+(answer.update?button('share','编辑并复制'):'本地查阅 · 未保存')+
        (!readonly(row)&&!answer.privateOnly?button('draft','转为文档草稿'):'')+'</footer>':'')+'</section>';
  }
  function sourceCard(row,item,mini=false){
    const title=esc(clip(item.title,88));
    return '<article class="vm-source" data-source="'+item.group+'"><div class="v-line"><strong>'+title+
      '</strong>'+citation(row,item)+'</div><p>'+esc(clip(item.text,mini?84:320))+'</p>'+
      (mini?'':'<small>'+esc([groups[item.group],date(item.at)].filter(Boolean).join(' · '))+'</small>')+'</article>';
  }
  function originText(n){
    if(!n.origin)return '';
    if(n.origin.kind==='document')return [model.sourceName(n),n.origin.label,'v'+n.doc.version+' 第 '+n.origin.line+' 行',
      '文档更新于 '+activityTime(n.origin.at)].join(' · ');
    return [model.sourceName(n),n.origin.label,activityTime(n.origin.at),n.origin.edited?'收录时有调整':'人工收录',
      n.version===1&&n.recordedSegment&&n.recordedSegment!==n.segment?'第 '+n.recordedSegment+' 段收录':''].filter(Boolean).join(' · ');
  }
  function usedBy(row,n,uses,history){
    const docs=ProjectCitations.referring(uses,n,history);
    if(!docs.length)return '';
    const older=history?0:docs.filter(d=>d.versions[0]<n.version).length;
    return '<details class="vm-used"><summary>'+docs.length+' 篇文档引用'+(history?'了此版':'了这条手记')+
      (older?' · '+older+' 篇仅引用旧版':'')+'</summary>'+
      docs.map(d=>'<div class="vm-ref">'+link(ProjectSpace.path(row,'docs',d.id,d.version),d.title+' · v'+d.version)+
        '<span>'+esc(ProjectCitations.label(d))+'</span></div>').join('')+'</details>';
  }
  function noteCard(row,n,history=false,uses,suggested){
    const same=n.personal===(row.visibility==='private');
    const editable=n.mine&&same&&!history&&!readonly(row)&&n.state!=='withdrawn';
    const open=n.state==='open',actionable=open&&['blocker','hypothesis'].includes(n.kind);
    const feedback=!history&&ProjectMemoryFollow.linked(row,n);
    const status=editable&&suggested?.id===n.id&&suggested.version===n.version&&
      ProjectInbox.canTalk(row)&&ProjectFocus.statusChange(row,n,activeSegment(row));
    const follow=feedback?ProjectMemoryFollow.reviewButton(row,n,feedback)||link(ProjectMemoryFollow.path(row,feedback),'跟进 · '+feedback.status):
      open&&same&&ProjectMemoryFollow.eligible(row)?button('follow',ProjectMemoryFollow.label(n)):'';
    const actions=editable?((actionable?button('verify',n.kind==='blocker'?'标记解决':'复核假设'):
      !open?button('reopen','重新打开'):'')+(ProjectIntake.canReply(row,n)?button('reply',n.kind==='decision'?'模拟群决定':'模拟群回复'):'')+
      (open&&n.kind==='decision'&&!model.generated(n)?button('supersede','更新决定'):'')+
      button('correct','更正')+button('withdraw','撤回')):'';
    const resolution=FlowRecovery.label(n);
    const meta=[n.author,n.capture&&'分项 '+n.capture.part+'/'+n.capture.count,n.via==='chat'&&model.sourceName(n),activityTime(n.at),n.segment&&'第 '+n.segment+' 段',n.personal&&'仅自己可见'].filter(Boolean).join(' · ');
    const rootDoc=docLink(row,n.doc),checkDoc=docLink(row,n.verificationDoc);
    const old=n.previousDecision;
    const prior=old?'<div class="vm-turn">'+
      (n.reason?'<p><b>调整原因</b> '+esc(n.reason)+'</p>':'')+
      '<div class="vm-ref">'+link(path(row,n.id,old.version),'上个决定 v'+old.version+(old.segment?' · 第 '+old.segment+' 段':''))+
      (n.op==='correct'?' · 决定更新于 '+esc(activityTime(n.decisionAt)):'')+'</div></div>':'';
    const flags=history?[]:model.review(n,ProjectWriter.docs(row),hasLinkedExperiment(row)?activeSegment(row).number:null);
    return '<article class="vm-note" data-record="'+esc(n.id)+'" data-memory-version="'+Number(n.version)+'"><div class="vm-meta">'+badge(n)+
      '<span>'+esc(meta)+'</span>'+(!history&&same&&n.state!=='withdrawn'&&n.capture?.count>1?
        '<button type="button" data-memory="peers" class="v-link" aria-expanded="false">同次记录</button>':'')+(history?'<small>'+esc(model.operations[n.op])+' · v'+n.version+'</small>':'')+'</div>'+
      (flags.length?'<small class="vm-review">'+esc(flags.join(' · '))+'，引用前请复核</small>':'')+
      '<p>'+esc(n.text)+'</p>'+prior+(n.origin?'<small class="vm-ref">'+esc(originText(n))+'</small>':'')+
      (n.origin?.kind==='document'&&n.text!==n.origin.quote?'<details class="ve-original"><summary>收录时的原文</summary><p>'+esc(n.origin.quote)+'</p></details>':'')+
      (n.analysisReceipt&&same&&!n.personal?(globalThis.ProjectCorrections?.source(row,n)||
        (n.state!=='withdrawn'?ProjectAnalysisNotes.tools(row,n,history):'')):'')+
      (rootDoc?'<div class="vm-ref">关联 '+rootDoc+'</div>':'')+
      (status?'<div class="vm-suggest">记录与项目状态不一致 '+propose(n,status)+'</div>':'')+
      (!history&&n.mine&&open&&['hypothesis','action'].includes(n.kind)&&n.segment&&row.visibility!=='private'&&ProjectFocus.waits(n.text)?
        '<small class="vm-review">第 '+n.segment+' 段 · '+esc(n.watchSilent?'仅保留原话，不设提醒':ProjectFocus.waitHint(ProjectFocus.waitRule(n.text),n.watchCheck))+'。</small>':'')+
      (n.result||checkDoc||n.verificationRef?'<div class="vm-result">'+(resolution?'<small>'+esc(resolution)+'</small>':'')+
        (n.result?'<p>'+esc(n.result)+'</p>':'')+checkDoc+ProjectProof.saved(row,n,history)+'</div>':'')+
      usedBy(row,n,uses,history)+
      (history?'':'<footer><div>'+actions+follow+'</div>'+button('versions','版本记录 · '+n.version)+'</footer>')+'</article>';
  }
  let cleanup,summary,pendingReview;
  // A dated search can see a change from a different device before a local
  // notification arrives. Re-read only this overview. Replaying a change
  // notification here would also discard the answer that just saw it.
  function observe(row,page){
    const record=summary;
    if(record?.row!==row||!record.store.current()||document.hidden||
       page.version!==record.store.expected||page.personal!==(row.visibility==='private')||
       !Number.isSafeInteger(page.cutoff)||!(page.cutoff>(record.observed??record.cutoff)))return;
    record.observed=page.cutoff;
    void record.refresh();
  }
  function sharedSummary(row,record){
    return record.heads.filter(n=>!n.personal&&!(n.kind==='action'&&ProjectMemoryFollow.linked(row,n))).map(n=>{
      if(n.kind==='decision'&&record.disputed)return '决定 · 放量决定有分歧，待核对';
      const reasons=model.review(n,ProjectWriter.docs(row),hasLinkedExperiment(row)?activeSegment(row).number:null);
      return [model.kinds[n.kind],model.sourceName(n)||'人工手记',n.segment&&'第 '+n.segment+' 段',activityTime(n.at),'v'+n.version,
        clip(n.text,300),n.reason&&'调整原因 '+clip(n.reason,160),...reasons].filter(Boolean).join(' · ');
    }).join('\n');
  }
  // Verify the brief the user actually saw. Never substitute newly fetched
  // text into a clipboard operation initiated on a different version.
  async function copySummary(row,button){
    const record=summary,status=button.closest('.v-priority')?.querySelector('[data-v-copy-status]');
    if(!status||button.disabled||!projectProgress.canCopy(row))return;
    const active=()=>button.isConnected&&status.isConnected&&record?.store.current()&&projectProgress.canCopy(row);
    function notice(text,reload=false){
      status.hidden=false;
      status.toggleAttribute('data-refresh',reload);
      status.innerHTML=esc(text)+(reload?' <button type="button" class="v-link" data-v-recheck="'+row.id+'">刷新项目</button>':'');
    }
    if(!record||record.row!==row||!active())return notice('简报尚未就绪，请在记录加载后再复制。');
    button.disabled=true;button.setAttribute('aria-busy','true');status.hidden=true;
    try{
      const text=projectProgress.copyText(row),notes=sharedSummary(row,record);
      if(!await ProjectContext.verifySummary(row,record,active)||!active())return;
      if(!text||text!==projectProgress.copyText(row))return notice('项目刚有变化，未复制。请重新核对。',true);
      if(!summary||summary.row!==row||summary.cutoff!==record.cutoff||record.observed)
        return notice('手记有更新，未复制。请核对简报后再试。');
      const value=text+(notes?'\n\n近期项目手记（各类最近一条，按记录来源和版本列出）\n'+notes:'');
      const current=()=>active()&&summary?.cutoff===record.cutoff&&!record.observed;
      if(await copyReportText(value,current)&&current())toast('已复制项目摘要');
    }catch(error){
      if(!active())return;
      if(error.staleWorkspace)return notice(error.message,true);
      if(!error.staleEvidence)return notice(error.message||'暂时无法核对简报，未复制。请稍后重试。');
      notice('手记有更新，未复制。请核对简报后再试。');
      await record.refresh();
    }finally{
      button.disabled=status.hasAttribute('data-refresh');button.removeAttribute('aria-busy');
    }
  }
  function unmount(){cleanup?.();cleanup=null;summary=null;globalThis.ProjectSync?.stop();globalThis.ProjectAttention?.stop();globalThis.ProjectBrief?.stop();globalThis.ProjectStory?.stop();}
  function review(row,n,doc,done,reference){
    pendingReview={key:ProjectSpace.userKey(),row:row.id,id:n.id,version:n.version,reference,doc:doc&&{id:doc.id,version:doc.version},
      done:done&&{id:done.id,updatedAt:done.updatedAt}};
    window.location.hash=path(row,n.id);
  }
  function directory(root,selected,onRecord,pinMatch=false){
    // The directory search and status controls replace rows only. Full page
    // teardown belongs to renderPage, not to this local list refresh.
    cleanup?.();cleanup=null;summary=null;
    if(!selected.length)return;
    const key=ProjectSpace.userKey(),byId=new Map(selected.map(r=>[String(r.id),r]));
    const queue=new Set(),selector='[data-memory-row]',visible=new Set();
    let timer,busy=false,done=false,request;
    const current=()=>!done&&root.isConnected&&!workspaceState.access?.restricted&&key===ProjectSpace.userKey();
    const show=(node,records,note,issue)=>{
      const block=records.find(r=>r.kind==='blocker'),ideas=records.find(r=>r.kind==='hypothesis');
      node.textContent=[block&&'阻塞 '+block.count+' · '+block.sample,ideas&&'待验证 '+ideas.count].filter(Boolean).join('　');
      node.title=node.textContent;
      node.classList.toggle('vm-blocked',!!block);
      onRecord?.(node,byId.get(node.dataset.memoryRow),note,issue);
    };
    const flush=async()=>{
      timer=null;
      if(!current()||busy||document.hidden)return;
      busy=true;
      try{
        while(queue.size&&current()&&!document.hidden){
          const batch=[...queue].slice(0,50);
          batch.forEach(n=>queue.delete(n));
          request=new AbortController();
          const {signal}=request;
          let data;
          try{data=await FlowMemoryStore.signals(batch.map(n=>byId.get(n.dataset.memoryRow)),signal);}
          catch{/* Keep saved project links, clear stale supplemental badges. */}
          if(!current())return;
          if(signal.aborted||document.hidden)continue;
          const activity=new Map((data?.activity||[]).map(v=>[v.demand,v]));
          for(const n of batch)if(!queue.has(n)&&visible.has(n)){
            const row=byId.get(n.dataset.memoryRow),v=activity.get(row.id);
            const issue=!data?.activity?'offline':!v||v.personal!==(row.visibility==='private')||
              v.version!==(demoMode?'demo':workspaceState.access?.demandVersions?.[row.id])?'changed':'';
            if(issue)show(n,[],null,issue);
            else show(n,data.items.filter(r=>r.demand===row.id),v.note);
          }
        }
      }finally{busy=false;request=null;}
    };
    const enqueue=n=>{queue.add(n);if(!timer&&!busy)timer=setTimeout(flush,65);};
    const observer=typeof IntersectionObserver==='function'&&new IntersectionObserver(changes=>{
      for(const {isIntersecting,target} of changes){
        if(isIntersecting){visible.add(target);enqueue(target);}
        else{visible.delete(target);queue.delete(target);}
      }
    },{rootMargin:'120px'});
    const nodes=[...root.querySelectorAll(selector)];
    const badges=new Map(nodes.map(n=>[Number(n.dataset.memoryRow),n]));
    // An explicit single search result remains the user's target on return
    // from an edit, even when today's queue pushes it below a phone viewport.
    // Keep regular directories lazy and batch all other matches as before.
    for(const n of nodes)if(observer&&!(pinMatch&&nodes.length===1))observer.observe(n);else{visible.add(n);enqueue(n);}
    const updated=e=>{
      if(!current()||e.detail?.key!==key)return;
      const n=badges.get(e.detail.id);
      if(!n)return;
      show(n,[]);
      if(visible.has(n)&&!document.hidden)enqueue(n);
    };
    const resume=()=>{
      if(!current())return;
      if(document.hidden){request?.abort();queue.clear();return;}
      for(const n of visible)enqueue(n);
    };
    const retry=e=>{
      const button=e.target.closest('[data-v-retry]'),n=button&&badges.get(Number(button.dataset.vRetry));
      if(!n||!current()||document.hidden)return;
      button.disabled=true;
      show(n,[]);enqueue(n);
    };
    root.addEventListener('click',retry);
    document.addEventListener('visibilitychange',resume);
    document.addEventListener('project-memory-changed',updated);
    cleanup=()=>{done=true;clearTimeout(timer);request?.abort();observer?.disconnect();root.removeEventListener('click',retry);document.removeEventListener('visibilitychange',resume);
      document.removeEventListener('project-memory-changed',updated);};
  }
  function mount(root,row,section,focus,revision,initial,retry){
    const capture=root.querySelector('.vm-capture');
    if(!capture)return;
    const store=FlowMemoryStore.open(row),form=capture.querySelector('form'),input=form.querySelector('textarea');
    const mode=form.elements.mode,submit=form.querySelector('[type=submit]'),output=capture.querySelector('.vm-output');
    const list=root.querySelector('.vm-list'),hint=capture.querySelector('.vm-hint'),briefHost=root.querySelector('[data-memory-brief]');
    const feed=root.querySelector('[data-v-feed]'),visit=root.querySelector('[data-v-visit]');
    function recentNotes(data,warning){
      if(!feed)return;
      if(visit)visit.hidden=true;
      feed.innerHTML=warning?'<small>'+esc(warning)+'</small>':
        ProjectRecent.recentList(row,ProjectVisit.receive(row,data,visit),reportToday());
      feed.removeAttribute('aria-busy');
    }
    const panel=section==='memory',search=panel&&root.querySelector('.vm-filter input'),filter=panel&&root.querySelector('[data-memory-filter]');
    const downloadButton=panel&&root.querySelector('[data-memory=export]');
    const segment=panel&&root.querySelector('[data-memory-segment]');
    const stages=panel&&hasLinkedExperiment(row)?allSegments(row).map(s=>s.number):[];
    const scope=store.storageKey,abort=new AbortController(),options={signal:abort.signal};
    const active=()=>!abort.signal.aborted&&capture.isConnected&&store.current();
    const reading=root.querySelector('[data-v-reading]');
    if(reading)window.addEventListener('storage',e=>{
      if(active()&&e.key===ProjectReading.key(row))reading.hidden=!ProjectReading.read(row);
    },options);
    let retrySuggestion,lastQuestion='',lastRecall,findMatch;
    const matchSegment=hasLinkedExperiment(row)?activeSegment(row).number:null;
    let tab='notes',records=[],messages=[],next=null,loading=0,sending=false,answer,delay,modal,restricted=false,sourceWarning='',ticket=0;
    let locate=!!(initial||focus);
    const showError=(host,error)=>{if(active())host.innerHTML='<p role="alert" class="vm-error">'+
      esc(error.status?error.message:error instanceof TypeError?'读取失败，请检查网络后重试。':error.message)+'</p>';};
    const rowDoc=()=>pending.get(scope)||{};
    const resolver=ProjectResolution.chooser({row,store,form,active,changed:identify});
    const decision=ProjectDecision.chooser(form,row,()=>{identify();remember();},rowDoc().decision);
    function remember(){
      if(!input.value.trim())pending.delete(scope);
      else pending.set(scope,{text:input.value,mode:mode?.value||'',decision:decision.selected()});
    }
    function identify(){
      const t=input.value.trim();
      const transfer=FlowExtract.capture(input.value,{mode:mode?.value,write:!!mode&&!restricted});
      form.toggleAttribute('data-minutes',!!transfer);
      if(transfer){
        const {kind,clips,hint:info}=transfer;
        resolver.update('',kind);decision.update(kind,'');showMatch(form,row,null);
        if(mode)mode.options[0].textContent=mode.value||kind==='limit'?'自动识别':'自动 · '+(kind==='minutes'?'会议纪要':'项目笔记');
        submit.disabled=sending||!t||kind==='limit';
        submit.textContent=kind==='minutes'?'整理纪要':kind==='document'?'转为文档':'请精简';
        hint.hidden=false;
        hint.textContent=info||(clips.length?ProjectExtract.caption(clips)+'。':'')+'先带入纪要草稿，保存后逐条确认。';
        return kind;
      }
      let kind=!mode?'ask':mode.value||model.classify(t);
      if(!mode?.value&&(ProjectRecall.parse(t)||globalThis.ProjectPeriod?.forProject(t,row)||
        (answer?.statusCheck||answer?.period||answer?.library)&&['transition','period','library'].includes(ProjectRecall.plan(row,t,answer)?.action)))kind='ask';
      if(t&&mode&&!mode.value&&kind!=='ask'&&ProjectInbox.canTalk(row)&&
        FlowProjectChat.resolve(t,[row],String(row.id),reportToday()).intent)kind='intent';
      if(mode&&!mode.value&&!restricted&&kind!=='ask'&&kind!=='intent'){
        const parts=ProjectSense.split(t);
        if(parts.length){
          resolver.update('','capture');decision.update('capture','');showMatch(form,row,null);
          mode.options[0].textContent='自动 · '+parts.length+' 项';
          submit.disabled=sending;submit.textContent=sending?'核对中…':'分项记下';
          hint.hidden=false;hint.textContent='识别到'+[...new Set(parts.map(p=>model.kinds[p.kind]))].join('、')+'。先核对再保存，也可改选单一类型。';
          return 'capture';
        }
      }
      if(mode)mode.options[0].textContent=t&&!mode.value?'自动 · '+(model.kinds[kind]|| (kind==='ask'?'提问':'变更建议')):'自动识别';
      resolver.update(t,kind);
      decision.update(kind,t);
      const changing=!!decision.selected();
      const same=showMatch(form,row,!restricted&&!resolver.selected()&&!changing&&findMatch?.(kind,t,matchSegment));
      submit.disabled=sending||!t||decision.missing()||restricted&&kind!=='ask';
      submit.textContent=sending?'处理中…':kind==='ask'?'提问':kind==='intent'?'生成建议':resolver.selected()?'确认解决':
        changing?'确认更新决定':same?'另记一条':'记下';
      hint.hidden=!t;
      hint.textContent=kind==='ask'?'查阅已有依据，不保存问题。':kind==='intent'?'只生成待确认建议。确认后更新工作台，不改实际投放。':
        (row.visibility==='private'?'仅自己可见':demoMode?'仅保存在当前浏览器':'项目管理员可见')+
        (resolver.selected()||changing?' · 仅更新所选手记':' · 只记原文，不改需求');
      if(['hypothesis','action'].includes(kind)&&row.state==='实验中'&&matchSegment&&row.visibility!=='private'&&ProjectFocus.waits(t))
        hint.textContent+=' · '+ProjectFocus.waitHint(ProjectFocus.waitRule(t));
      return kind;
    }
    input.value=rowDoc().text||'';
    if(mode)mode.value=rowDoc().mode||'';
    input.oninput=event=>{identify();remember();ProjectExtract.keepEnd(input,event);};
    input.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();form.requestSubmit();}};
    if(mode)mode.onchange=input.oninput;
    identify();
    async function send(prompt,retry=false){
      if(sending)return;
      const text=prompt||input.value.trim(),kind=prompt?'ask':identify();
      if(!text||kind==='limit'||kind!=='ask'&&(decision.missing()||restricted))return;
      if(kind==='minutes'||kind==='document'){
        try{
          if(!active())return;
          ProjectWriter.inputDraft(row,input.value,kind);
          pending.delete(scope);input.value='';mode.value='';identify();
        }catch(error){showError(output,error);}
        return;
      }
      if(kind==='intent'&&text.length>1000){showError(output,Error('变更说明最多 1000 字，请精简后再试。'));return;}
      const prior=answer;
      const follow=kind==='ask'&&(retry?lastRecall:ProjectRecall.plan(row,text,prior));
      sending=true;identify();answer=null;
      if(kind!=='capture')output.textContent=kind==='ask'?'正在查阅项目依据…':'正在保存…';
      const original=input.value,selected=mode?.value;
      try{
        if(kind==='capture'){
          const items=await ProjectCapture.review({row,store,parts:ProjectSense.split(text),active,signal:abort.signal});
          if(!active())return;
          if(!items){answer=prior;input.focus();return;}
          output.innerHTML='<section class="vm-saved vc-saved"><div class="v-line"><strong>已记录 '+items.length+' 项</strong>'+
            button('dismiss','收起')+'</div>'+items.map(n=>'<div class="vc-saved-item" data-record="'+esc(n.id)+'" data-memory-version="'+n.version+'">'+
              '<span>'+esc(model.kinds[n.kind])+'</span>'+link(path(row,n.id,n.version),clip(n.text,46))+
              (n.kind==='action'&&ProjectMemoryFollow.eligible(row)?button('follow','转为跟进'):'')+'</div>').join('')+'</section>';
          if(panel)choose('notes');
        }else if(kind==='intent'){
          if(retrySuggestion?.text!==text)retrySuggestion={text,id:activityUuid()};
          await ProjectInbox.suggest(row,text,retrySuggestion.id);
          if(!active())return;
          retrySuggestion=null;output.textContent='';
        }else if(kind==='ask'){
          lastQuestion=text;lastRecall=follow;
          const outdated=ProjectSync.reading();
          const result=follow?await ProjectRecall.read(row,follow,prior):await ProjectContext.ask(row,text);
          if(!active())return;
          if(outdated(result,row.id)){invalidateAnswer();return;}
          answer=result;
          output.innerHTML=response(row,result,panel);
          requestAnimationFrame(()=>{
            if(!active()||answer!==result||input.value&&input.value!==original)return;
            const r=output.getBoundingClientRect();
            if(r.top<0||r.top+Math.min(r.height,220)>innerHeight)
              output.scrollIntoView({block:'start',behavior:'instant'});
          });
        }else{
          const resolution=resolver.selected(),previous=decision.selected();
          const n=await store.save(resolution?ProjectResolution.command(resolution,text):
            previous?decision.save(text):{op:'add',text,kind});
          if(!active())return;
          if(previous)decision.reset();
          const proposed=ProjectInbox.canTalk(row)&&!ProjectIntake.topic(row)?.status&&ProjectFocus.statusChange(row,n,activeSegment(row));
          output.innerHTML=resolution||previous?'<div class="vm-saved" data-record="'+esc(n.id)+'"><div class="v-line"><strong>'+
            (previous?'决定已更新':'阻塞已解决')+'</strong>'+
            '<div class="v-tools">'+link(path(row,n.id,n.version),'查看记录 · v'+n.version)+
            (resolution?ProjectMemoryFollow.reviewButton(row,n):'')+'</div></div><p>'+esc(clip(previous?n.text:n.result))+'</p></div>':
            '<div class="vm-saved" data-record="'+esc(n.id)+'" data-memory-version="'+Number(n.version)+'"><div class="v-line"><strong>已记录 · '+model.kinds[n.kind]+
            '</strong>'+button('correct','更正')+'</div><p>'+esc(clip(n.text))+'</p><div class="v-tools">'+link(path(row,n.id,n.version),'查看原文')+
            (!n.personal&&ProjectMemoryFollow.eligible(row)?button('follow',ProjectMemoryFollow.label(n)):'')+'</div>'+
            (proposed?'<div class="vm-suggest">当前仍为「'+esc(row.state)+'」 '+propose(n,proposed)+'</div>':'')+'</div>';
          if(panel)choose('notes');
        }
        if(!prompt&&input.value===original&&mode?.value===selected){
          input.value='';if(mode)mode.value='';remember();
        }
      }catch(error){
        if(!active())return;
        if(kind==='ask'&&error.staleWorkspace)invalidateAnswer(error.message,true);
        else showError(output,error);
      }finally{sending=false;if(active())identify();}
    }
    form.onsubmit=e=>{e.preventDefault();void send();};

    const related=()=>ProjectContext.from(row,[],[],messages).records.filter(r=>!['next','note'].includes(r.group));
    function renderSources(){
      const all=related();
      const pending=FlowEvidence.queueReply({proposals:true},ProjectInbox.topic(row)).lines[0];
      const mini=[pending,all.find(r=>r.change),all.find(r=>r.group==='doc'),all.find(r=>r.reference)]
        .filter(Boolean).slice(0,3);
      root.querySelector('[data-memory-evidence]').innerHTML=(mini.map(r=>sourceCard(row,r,true)).join('')||
        empty('已有的文档、分段与项目建议会在这里出现。'))+(sourceWarning?'<small>'+esc(sourceWarning)+'</small>':'');
      if(tab!=='sources')return;
      const query=search.value.trim().toLowerCase();
      // Explicit source search can locate a saved document by its body. The
      // matching historical text stays in its reader, outside recall context.
      const indexed=new Map(query?ProjectWriter.docs(row).filter(d=>!d.archived).map(d=>[d.id,d.body]):[]);
      const visible=all.filter(r=>(!filter.value||r.group===filter.value)&&
        ((r.pointer?indexed.get(r.source.id)||'':r.text)+' '+r.title).toLowerCase().includes(query));
      root.querySelector('.vm-subline').textContent='按更新时间排列 · 文档仅查已保存的内容'+
        (row.prdUrl?' · 外链 PRD 未读取':'')+(sourceWarning?' · '+sourceWarning:'');
      root.querySelector('.vm-tail').innerHTML='';
      list.innerHTML=visible.map(r=>sourceCard(row,r)).join('')||empty('暂无匹配依据');
    }
    async function reloadSources(){
      if(!panel||tab!=='sources')return;
      const n=++ticket;
      try{
        const data=await ProjectInbox.evidence(row);
        if(!active()||ticket!==n)return;
        messages=data.messages;sourceWarning=data.limited?'建议仅显示最近一页':'';
      }catch{
        if(!active()||ticket!==n)return;
        messages=[];sourceWarning='项目建议暂未读取';
      }
      renderSources();
    }
    function unpin(id){
      if(!panel||!active()||!focus&&!revision)return;
      focus=id||null;revision=null;
      // Local filtering changes the view without remounting the editor.
      history.replaceState(history.state,'',path(row,id));
      ProjectSpace.recent(row,'memory',id);
    }
    function applyScope(){
      unpin();
      const notes=tab==='notes'&&filter.value!=='withdrawn';
      if(!notes)segment.value='';
      segment.hidden=!notes||(!stages.length&&!segment.value);
      const url=notes?ProjectSpace.listPath(row,listScope()):path(row);
      if(location.hash!==url)history.replaceState(history.state,'',url);
      refresh();
    }
    function choose(name,selection){
      clearTimeout(delay);
      tab=name;search.value='';loading++;ticket++;
      messages=[];sourceWarning=tab==='sources'?'正在读取项目建议':'';
      for(const b of root.querySelectorAll('.vm-tab'))b.setAttribute('aria-pressed',String(name===b.dataset.memory));
      filter.innerHTML=name==='notes'?noteOptions():
        opt('','全部来源')+Object.entries(groups).filter(([k])=>k!=='note').map(([k,label])=>opt(k,label)).join('');
      if(selection)filter.value=[selection.kind,selection.state].filter(Boolean).join('/');
      const choices=selection?.segment&&!stages.includes(selection.segment)?[...stages,selection.segment]:stages;
      segment.innerHTML=opt('','全部分段')+choices.map(i=>opt(String(i),'第 '+i+' 段',i===selection?.segment)).join('');
      search.placeholder=name==='notes'?'搜索记录与复核内容':'搜索文档、分段、建议…';
      applyScope();
      if(tab==='sources')void reloadSources();
      else renderSources();
    }
    function listScope(){
      const params={};
      if(filter.value==='withdrawn')params.withdrawn='1';
      else if(filter.value){
        const [type,state]=filter.value.split('/');
        params.kind=type;if(state)params.state=state;
      }
      if(search.value.trim())params.q=search.value.trim();
      if(segment.value&&filter.value!=='withdrawn')params.segment=Number(segment.value);
      return params;
    }
    function resetDownload(){
      downloadButton.hidden=tab!=='notes'||!!focus||filter.value==='withdrawn';
      downloadButton.disabled=true;
      downloadButton.textContent=filter.value||segment.value||search.value.trim()?'导出筛选结果':'导出记录';
      root.querySelector('.vm-tail').innerHTML='';
    }
    async function refresh(more=false){
      if(!active())return;
      clearTimeout(delay);
      if(panel)resetDownload();
      if(tab==='sources'){list.removeAttribute('aria-busy');renderSources();return;}
      const generation=++loading,params=panel?{limit:30}:{limit:40,view:'overview'};
      if(panel){
        if(focus){
          params.history=focus;
          params.limit=1;
          if(revision)params.revision=revision;
        }
        else Object.assign(params,listScope());
        if(more&&next)params.before=next;
        list.setAttribute('aria-busy','true');
      }
      try{
        const data=await store.load(params);
        if(!active()||generation!==loading)return;
        restricted=!demoMode&&(!store.expected||data.version!==store.expected);
        if(briefHost){
          const personal=row.visibility==='private';
          restricted||=data.personal!==personal;
          // Ignore the other audience even during a front/back rolling update.
          data.items=data.items.filter(n=>!!n.personal===personal);
          data.heads=data.heads.filter(n=>!!n.personal===personal);
        }
        // Reuse the current read. No request or logging as the user types.
        const visible=more?[...records,...data.items]:data.items;
        findMatch=restricted||revision||params.withdrawn?null:
          FlowMatches.index([...visible,...data.heads],row.visibility==='private');
        decision.receive(restricted||revision||params.withdrawn?[]:[...visible,...data.heads,...(data.decisionPair||[])]);
        identify();
        const warn=restricted?'<span class="vm-stale">项目有更新，请核对后再记。 '+
          '<button type="button" data-v-recheck="'+row.id+'" class="v-link">刷新项目</button></span>':'';
        if(briefHost){
          const disputed=ProjectSense.conflicts(ProjectSense.currentNotes(data),matchSegment,row.visibility==='private',ProjectWriter.docs(row)).length>0;
          summary=restricted?null:{row,store,heads:data.heads,cutoff:data.cutoff,refresh,disputed};
          briefHost.innerHTML=warn||brief(row,data.heads,disputed);
          recentNotes(data,restricted?'项目已更新，请刷新后再查看。':'');
          ProjectAttention.receive(row,restricted?null:data);
        }
        if(!panel)return;
        // Never substitute the current text for the cited text, including
        // while an older API is still serving an upgraded client.
        const exact=revision&&data.edition?.revision===revision;
        records=revision?(exact?data.items.filter(n=>n.id===focus&&n.version===revision):[]):
          focus?data.items.slice(0,1):more?FlowMemory.latest([...records,...data.items]):data.items;
        const prior=revision&&records.length&&data.edition.latest!==revision;
        const pinned=!prior?'':'<div class="vm-edition"><span>引用版本 v'+revision+' · 只读'+
          (data.edition.state==='withdrawn'?' · 此记录已撤回':' · 此后有更新')+'</span>'+
          link(path(row,focus),'查看最新版本 v'+Number(data.edition.latest)+' →')+'</div>';
        next=focus?null:data.next;
        downloadButton.disabled=restricted||!records.length||!!downloadButton.dataset.pending;
        const filtered=filter.value||search.value.trim()||segment.value;
        root.querySelector('.vm-subline').innerHTML=warn+(focus?button('notes','← 返回全部记忆'):
          (demoMode?'模拟项目 · 仅保存在当前浏览器':data.personal?'仅自己可见':'项目管理员可见')+
          (filtered?' · '+(next?'已显示 ':'共 ')+records.length+' 条 '+button('notes','清空筛选'):' · 按最近更新排列'));
        const uses=!restricted&&records.length?ProjectCitations.index(row,ProjectWriter.docs(row)):null;
        // A filtered or pinned historical result cannot establish the most
        // recent status. Only the current full list can offer a shortcut.
        const suggested=!focus&&!filtered&&!restricted&&ProjectInbox.canTalk(row)&&!ProjectIntake.topic(row)?.status&&
          ProjectFocus.projectNotes(records,{segment:matchSegment,personal:false}).items.find(n=>n.hint);
        list.innerHTML=pinned+records.map(n=>noteCard(row,n,!!prior,uses,suggested)).join('')||empty(revision?'引用的手记版本 v'+revision+' 不可用。':focus?'这条记录已不可见。':
          filtered?'没有符合条件的记录。':'写下第一条想法、决定或阻塞，随后可以提问、复核或转为跟进。');
        if(focus&&!restricted&&records.length===1)globalThis.ProjectLineage?.inspect?.(list,row,records[0]);
        const intent=pendingReview;
        pendingReview=null;
        if(intent?.key===store.key&&intent.row===row.id&&intent.id===focus){
          const n=records[0];
          const done=intent.done&&feedbackRecords().find(f=>f.id===intent.done.id&&f.updatedAt===intent.done.updatedAt&&
            f.demandId===row.id&&f.status==='已处理'&&f.sourceMemory?.id===n?.id&&f.sourceMemory?.version===n?.version);
          const check=n?.kind==='hypothesis'&&!intent.done||n?.kind==='blocker'&&done&&!n.personal;
          if(!prior&&!restricted&&check&&n.version===intent.version&&n.state==='open'&&n.mine&&
             n.personal===(row.visibility==='private')&&!readonly(row))revise(n,'verify',intent.doc,done,intent.reference);
          else toast('这条记录已更新，请核对后再复核。');
        }
        root.querySelector('.vm-tail').innerHTML=next?button('more','加载更早记录'):'';
        // Wait for the first result page. The initial, short shell cannot
        // scroll far enough when the mobile composer precedes the results.
        if(locate){
          locate=false;
          requestAnimationFrame(()=>{
            const library=list.closest('.vm-library');
            if(active()&&library&&window.scrollY<80&&!capture.contains(document.activeElement)&&
               library.getBoundingClientRect().top>innerHeight*.45)library.scrollIntoView({block:'start',behavior:'instant'});
          });
        }
      }catch(error){
        if(generation!==loading||!active())return;
        restricted=true;summary=null;findMatch=null;decision.receive([]);identify();
        if(panel)downloadButton.hidden=true;
        if(briefHost){
          recentNotes([],'记录暂不可用，请在项目简报重新读取。');
          ProjectAttention.receive(row,null);
        }
        if(panel)pendingReview=null;
        const target=panel?list:briefHost;
        if(target)target.innerHTML='<div class="vm-retry">项目记忆暂不可用 '+button('refresh','重新读取')+'</div>';
      }finally{if(panel&&active()&&generation===loading)list.removeAttribute('aria-busy');}
    }
    function dialog(title,body,confirmText){
      modal?.close();
      const d=document.createElement('dialog');
      d.className='vm-dialog';d.setAttribute('aria-labelledby','vm-dialog-title');
      d.innerHTML='<form><header><h2 id="vm-dialog-title">'+esc(title)+'</h2>'+
        '<button type="button" class="iconbtn" aria-label="关闭项目记录">'+icon('close')+'</button></header>'+
        '<div class="vm-scroll">'+body+'</div><div class="vm-issue" role="alert"></div>'+
        (confirmText?'<footer><button type="button" class="outline">取消</button>'+
          '<button type="submit" class="primary">'+esc(confirmText)+'</button></footer>':'')+'</form>';
      document.body.append(d);modal=d;
      for(const close of d.querySelectorAll('button[type=button]'))close.addEventListener('click',()=>d.close());
      d.addEventListener('close',()=>{d.remove();if(modal===d)modal=null;},{once:true});
      d.showModal();return d;
    }
    function revise(n,op,suggestedDoc,done,reference){
      const names={correct:'更正记录',withdraw:'撤回记录',reopen:'重新打开',verify:n.kind==='blocker'?'解决阻塞':'复核假设',supersede:'更新决定'};
      const prompt=op==='withdraw'?'撤回后不再用于项目简报与回答。可在「已撤回」和版本记录中查看原文。':
        op==='reopen'?'这条记录将重新出现在待处理事项中，原复核结果保留在版本记录里。':'';
      const source=n.origin?'<small class="vm-ref">'+esc(originText(n))+'</small>':'';
      const context=source+'<p class="vm-original">'+esc(n.text)+'</p>'+(done?
        '<p>关联跟进已处理 · '+esc(date(done.updatedAt))+'</p><p class="vm-original">'+
        esc(clip(done.updates?.at(-1)?.note||done.text,400))+'</p><small>请核对原阻塞是否已解决。关闭窗口可保留当前状态。</small>':'');
      const reason=value=>'<label>调整原因（选填）<textarea name="reason" rows="2" maxlength="2000" placeholder="什么新信息让你改变了决定？">'+esc(value||'')+'</textarea></label>';
      const stageLabel=s=>s?'第 '+Number(s)+' 段':'不关联实验段';
      const body=op==='supersede'?'<small>上个决定 v'+n.version+' · '+stageLabel(n.segment)+'</small>'+context+
        '<label>新决定<textarea name="text" rows="3" maxlength="2000" required placeholder="现在决定怎么做？"></textarea></label>'+
        reason()+docOptions(row)+'<small>按本次记录时间保存 · '+stageLabel(matchSegment)+'。简报与答复将采用新决定，旧版留在项目脉络。不会改变项目状态、实验或跟进。</small>':
        op==='correct'?source+(n.previousDecision?'<input type="hidden" name="kind" value="decision">':model.generated(n)?
        '<input type="hidden" name="kind" value="hypothesis"><small>AI 推断保留为待验证，已有决定请另记一条。</small>':
        '<label>记录类型<select name="kind">'+kinds(n.kind)+'</select></label>')+
        '<label>原文<textarea name="text" rows="5" maxlength="2000" required>'+esc(n.text)+'</textarea></label>'+
        (n.previousDecision?reason(n.reason):'')+(n.origin?.kind==='document'?'':docOptions(row,n.doc))+
        (n.kind==='decision'?'<small>更正保留原决定的时间和分段。若方向有变化，请使用「更新决定」。</small>':
          '<small>更正会生成新版本，原文和复核结果仍可回查。更正后的假设需重新复核。</small>'):
        op==='verify'?context+ProjectProof.picker(row,n,reference)+(n.kind==='hypothesis'?'<label>复核结果<select name="state" required>'+
          '<option value="">请选择</option>'+opt('supported','有证据支持')+opt('refuted','未获支持')+'</select>'+
          '<small>还无法判断时，可取消并保留待验证。</small></label>':'')+
          '<label>补充说明（选填）<textarea rows="3" maxlength="2000" name="result" placeholder="可以写下依据或处理方式"></textarea></label>'+
          (suggestedDoc?'<small>已带入待核对的文档。可更换或选择不关联，复核结果由你决定。</small>':'')+
          docOptions(row,suggestedDoc):context+'<p>'+esc(prompt)+'</p>';
      const docs=ProjectCitations.referring(ProjectCitations.index(row,ProjectWriter.docs(row)),n);
      const impact=docs.length?'<small class="vm-impact">'+docs.length+' 篇文档引用了这条手记，含「'+esc(clip(docs[0].title,36))+'」。'+
        (op==='withdraw'?'撤回不会删除已写进文档的内容。':'保存后文档仍保留引用时的内容。')+'</small>':'';
      const d=dialog(names[op],impact+body,op==='withdraw'?'确认撤回':op==='correct'?'保存更正':op==='supersede'?'确认更新决定':done?'确认已解决':'确认');
      const editor=d.querySelector('form'),fields=editor.elements;
      const proof=ProjectProof.attach(editor,row,n,reference);
      editor.onsubmit=async e=>{
        e.preventDefault();if(editor.inert||!active())return;
        editor.inert=true;
        try{
          const changes=op==='correct'||op==='supersede'?{...(op==='correct'?{kind:fields.kind.value}:{}),text:fields.text.value,
            ...(fields.reason?{reason:fields.reason.value.trim()}:{}),...getDoc(row,editor)}:
            op==='verify'?{state:fields.state?.value||'resolved',result:fields.result.value.trim(),...getDoc(row,editor),...proof()}:{};
          await store.save({op,id:n.id,baseVersion:n.version,...changes});
          d.close();if(!active())return;
          output.innerHTML='';answer=null;
          if(op==='withdraw'&&focus)choose('notes');
          else if(focus===n.id&&revision){unpin(n.id);refresh();}
          toast('已'+model.operations[op]+' · 历史版本已保留');
        }catch(error){showError(d.querySelector('.vm-issue'),error);}
        finally{editor.inert=false;}
      };
    }
    async function versions(id){
      const d=dialog('版本记录','正在读取…');
      const box=d.querySelector('.vm-scroll');
      const load=async before=>{
        try{
          const data=await store.load({history:id,limit:30,...(before?{before}:{})});
          if(!active()||!d.open)return;
          if(!before)box.textContent='';
          box.querySelector('[data-memory="older"]')?.remove();
          const uses=data.version===store.expected?ProjectCitations.index(row,ProjectWriter.docs(row)):null;
          box.insertAdjacentHTML('afterbegin',data.items.reverse().map(n=>noteCard(row,n,true,uses)).join(''));
          if(data.next){
            box.insertAdjacentHTML('afterbegin',button('older','更早的版本'));
            box.firstElementChild.onclick=()=>load(data.next);
          }
        }catch(error){showError(box,error);}
      };
      await load();
    }
    async function download(){
      if(!panel||focus||restricted||tab!=='notes'||downloadButton.hidden||filter.value==='withdrawn')return;
      const selected=listScope();
      const label=[filter.selectedOptions[0].textContent,selected.segment&&'第 '+selected.segment+' 段',selected.q&&'已按关键词筛选'].filter(Boolean).join(' · ');
      const buffer=[];
      let before,cutoff;
      do{
        const data=await store.load({...selected,limit:100,export:1,...(before?{before}:{})});
        if(!active())return;
        if(tab!=='notes'||focus||downloadButton.hidden||JSON.stringify(selected)!==JSON.stringify(listScope()))
          throw Error('列表已变化，请核对筛选后重新导出。');
        if(!Number.isSafeInteger(data.cutoff))throw Error('当前服务还不支持按筛选导出，请更新后再试。');
        if(data.version!==store.expected||cutoff!=null&&cutoff!==data.cutoff||before&&data.next&&data.next>=before)
          throw Error('导出期间项目或手记已更新，请重新导出。');
        cutoff=data.cutoff;before=data.next;
        for(const n of data.items)buffer.push(['',model.stateName(n)+' · '+n.author+' · '+activityTime(n.at)+' · v'+n.version+
          (n.segment?' · 第 '+n.segment+' 段':'')+(n.personal?' · 仅自己可见':''),originText(n),n.text,
          n.previousDecision&&'替代 v'+n.previousDecision.version+' · 决定更新于 '+activityTime(n.decisionAt),
          n.reason&&'调整原因 · '+n.reason,n.result&&(FlowRecovery.label(n)||'复核')+' · '+n.result,ProjectProof.text(row,n),
          ...[n.doc,n.verificationDoc].filter(Boolean).map(d=>'关联文档 · '+d.id+' · v'+d.version),'记录编号 '+n.id].filter(Boolean).join('\n'));
      }while(before);
      if(!buffer.length){toast('还没有可导出的记录');return;}
      buffer.unshift('AD-'+row.id+' · '+row.title+' · 项目记忆',label+' · 共 '+buffer.length+' 条',
        activityTime(new Date())+' 北京时间 · 仅当前可见的有效手记，不含已撤回、临时提问和草稿。');
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([buffer.join('\n\n')],{type:'text/plain;charset=utf-8'}));
      a.download='AD-'+row.id+'-项目记忆-'+(selected.kind||selected.q||selected.segment?'筛选-':'')+reportToday()+'.txt';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    }
    async function click(b){
      const op=b.dataset.memory;
      if(!active())return;
      if(op==='question')return send(b.dataset.question);
      if(op==='recheck'&&lastQuestion)return send(lastQuestion,true);
      if(op==='reread'&&lastQuestion)return ProjectSpace.reload(row,()=>active()&&b.isConnected&&!sending,
        {question:lastQuestion,recall:lastRecall});
      if(b.hasAttribute('data-vm-continue')&&answer)return send(b.dataset.vmContinue);
      if(op==='summary')return send('整理项目简报');
      if(op==='sync')return ProjectShare.open(row);
      if(op==='share'&&answer?.update)return ProjectShare.open(row,answer);
      if(op==='attention')return ProjectAttention.goTo(row);
      if(op==='related'){capture.scrollIntoView({block:'nearest'});return send('以前有哪些类似项目？');}
      if(op==='dismiss'){
        answer=null;output.innerHTML='';
        if(capture.getBoundingClientRect().top<0)capture.scrollIntoView({block:'start'});
        input.focus({preventScroll:true});return;
      }
      if(op==='draft'&&answer){
        const current=answer,valid=()=>active()&&current===answer&&b.isConnected;
        try{await ProjectContext.draft(row,current,valid);}
        catch(error){
          if(!valid())return;
          if(error.staleEvidence){invalidateAnswer(error.message,error.staleWorkspace);refresh();}
          else throw error;
        }
        return;
      }
      if(op==='compose'){
        input.focus({preventScroll:true});
        capture.scrollIntoView({block:'start',behavior:'instant'});
        return;
      }
      if(op==='browse'&&answer?.browse&&panel){
        choose('notes',answer.browse);
        filter.focus({preventScroll:true});
        filter.closest('.vm-library').scrollIntoView({block:'start',behavior:'instant'});
        return;
      }
      if(op==='refresh'){refresh();return reloadSources();}
      if(op==='notes'||op==='sources'){choose(op);return;}
      if(op==='more')return refresh(true);
      if(op==='export')return download();
      if(op==='pending'||op==='handled')return ProjectInbox.show(row,op==='handled');
      if(op?.startsWith('receipt-'))return ProjectInbox.show(row,true,op.slice(8));
      if(op?.startsWith('review-'))return ProjectIntake.open(row,op.slice(7));
      const id=b.closest('[data-record]')?.dataset.record;
      if(!id)return;
      if(op==='peers'){
        const card=b.closest('[data-record]'),box=card.querySelector('.vc-peers');
        if(box){box.remove();b.setAttribute('aria-expanded','false');b.textContent='同次记录';return;}
        const items=await store.companions(id,Number(card.dataset.memoryVersion));
        if(!active()||!b.isConnected)return;
        const list=items.filter(n=>n.id!==id);
        const part=document.createElement('div');part.className='vc-peers';
        part.innerHTML='<small>同次确认的其他记录 · 仅显示当前仍可查看的版本</small>'+
          (list.map(n=>'<div><span>'+esc(model.stateName(n))+' · v'+n.version+'</span>'+
            link(path(row,n.id,n.version),clip(n.text,120))+'</div>').join('')||'<div>其他记录已撤回或被替代。</div>');
        card.querySelector('p').after(part);
        b.setAttribute('aria-expanded','true');b.textContent='收起同次记录';return;
      }
      if(op==='versions')return versions(id);
      if(op==='propose'){
        const {status,version}=b.dataset;
        let evidence;
        try{evidence=await ProjectAttention.verifyStatus(row,{id,version:Number(version)},status,abort.signal);}
        catch(error){
          if(error.staleStatus)b.closest('.vm-suggest')?.remove();
          throw error;
        }
        if(active()&&b.isConnected)ProjectInbox.compose(row,evidence);
        return;
      }
      if(op==='follow'){
        const version=Number(b.closest('[data-record]').dataset.memoryVersion);
        const latest=await ProjectMemoryFollow.verify(row,{id,version});
        if(active()&&b.isConnected)ProjectMemoryFollow.draft(row,latest);
        return;
      }
      const n=records.find(n=>n.id===id)||(await store.load({history:id,limit:1})).items[0];
      if(!n||!active()||n.state==='withdrawn'||readonly(row))return;
      if(op==='reply')return ProjectIntake.reply(row,n);
      if(n.mine&&['verify','correct','reopen','withdraw','supersede'].includes(op))revise(n,op);
    }
    root.addEventListener('click',e=>{
      const ref=e.target.closest('[data-vm-doc-line]');
      if(ref&&!e.defaultPrevented&&e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){
        const r=answer?.lines.find(({source:s})=>s.type==='docs'&&s.line===+ref.dataset.vmDocLine&&
          FlowEvidence.href(row,s)===ref.getAttribute('href'));
        if(r&&active()){e.preventDefault();ProjectLibrary.go(row,r.source);}
        return;
      }
      const b=e.target.closest('button[data-memory],button[data-vm-continue]');
      if(!b||b.disabled)return;
      b.disabled=true;
      if(b===downloadButton)b.dataset.pending='1';
      click(b).catch(error=>{if(active())toast(error.message);}).finally(()=>{
        if(b===downloadButton)delete b.dataset.pending;
        b.disabled=b===downloadButton&&(restricted||!records.length||list.hasAttribute('aria-busy'));
      });
    },options);
    function invalidateAnswer(message,workspace){
      const queue=answer?.queue;
      answer=null;
      output.innerHTML='<div class="vm-retry">'+(message?esc(message):queue?'待核对事项有变化 ':'项目手记有更新 ')+
        (workspace?button('reread','刷新项目并重查'):button('recheck',queue?'重新核对':'按原问题重查'))+button('dismiss','收起')+'</div>';
    }
    function changed(){
      if(!active())return;
      findMatch=null;
      identify();
      refresh();
    }
    document.addEventListener('project-memory-changed',e=>{
      if(answer&&active()&&store.key===e.detail?.key&&ProjectSync.relevant(answer,row.id,e.detail.id))invalidateAnswer();
    },options);
    document.addEventListener('project-topics-changed',()=>{
      if(active()&&answer?.queue&&ProjectIntake.outdated(row,answer))invalidateAnswer();
      if(active()&&panel&&tab==='notes')renderSources();
    },options);
    ProjectSync.watch(capture,row,reason=>{
      resolver.invalidate();
      if(reason==='resume'){if(active()){refresh();reloadSources();}}
      else changed();
    });
    document.addEventListener('project-suggestions-closed',()=>{if(active())reloadSources();},options);
    if(panel){
      filter.onchange=segment.onchange=applyScope;
      search.oninput=()=>{
        clearTimeout(delay);unpin();loading++;resetDownload();list.setAttribute('aria-busy','true');
        delay=setTimeout(()=>refresh(),150);
      };
      if(focus){
        filter.innerHTML=noteOptions();
        segment.innerHTML=opt('','全部分段')+stages.map(i=>opt(String(i),'第 '+i+' 段')).join('');
        segment.hidden=!stages.length;
        for(const b of root.querySelectorAll('.vm-tab'))b.setAttribute('aria-pressed',String(b.dataset.memory==='notes'));
        refresh();renderSources();
      }else choose('notes',initial);
    }else refresh();
    cleanup=()=>{abort.abort();resolver.reset();modal?.close();clearTimeout(delay);};
    if(retry?.question){lastRecall=retry.recall;void send(retry.question,true);}
  }
  return {compose,page,mount,unmount,copySummary,observe,directory,review,match,showMatch};
})();
