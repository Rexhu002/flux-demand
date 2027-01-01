'use strict';
// A receipt belongs to the author of a confirmed watch. Never send it to
// another app or persist a second copy of its evidence in browser storage.
globalThis.ProjectReviews=(()=>{
  const visit=()=>typeof ProjectSpace.visitKey==='function'?ProjectSpace.visitKey():ProjectSpace.userKey();
  const available=r=>!demoMode&&!workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly&&
    !!workspaceState.access?.managementRole&&(!r||r.state==='实验中'&&!r.archived&&r.visibility!=='private');
  async function request(params,signal,body){
    const key=visit(),url=new URL('/api/project-memory',location.origin);
    url.search=new URLSearchParams({company:companyId,view:'reviews',...params});
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal,...(body?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data||signal?.aborted||key!==visit())
      throw Object.assign(Error(response.status===409?'提醒已经变化，请重新核对。':
        response.status===401||response.status===403?'当前账号没有查看复核提醒的权限。':
        '无法读取或保存复核提醒，请稍后重试。'),{status:response.ok?0:response.status,scopeChanged:key!==visit()});
    return data;
  }
  async function list(row,signal,summary=false){
    if(!available(row))return {enabled:false,items:[],pending:0};
    const key=visit(),params=summary?{summary:summary==='projects'?'projects':1}:row?{id:row.id}:{};
    const projects=[];
    let before,items=[],pending=0;
    do{
      const page=await request({...params,...(before?{before}:{})},signal);
      if(key!==visit()||!available(row)||!page.enabled)return {enabled:false,items:[],pending:0};
      if(summary){pending+=page.pending;projects.push(...(page.projects||[]));}
      else items.push(...page.items);
      if(page.next!==null&&(!Number.isSafeInteger(page.next)||page.next<=0||page.next>=before))throw Error('提醒分页已变化');
      before=page.next;
    }while(before);
    return {enabled:true,items,pending,complete:!summary,...(summary==='projects'?{projects}:{})};
  }
  async function inspect(row,signal){
    if(!available(row))return;
    const key=visit(),u=new URL('/api/agent/v1/projects/'+row.id+'/review',location.origin);
    u.searchParams.set('company',companyId);
    const response=await fetch(u,{credentials:'same-origin',cache:'no-store',signal});
    if(!response.ok)throw Error('复核依据暂不可用');
    const review=await response.json();
    if(signal?.aborted||!available(row)||key!==visit()||review.company!==companyId||
      review.demandVersion!==workspaceState.access?.demandVersions?.[row.id]||
      Number(review.demandId)!==row.id||review.coverage?.segment!==activeSegment(row).number)
      throw Error('项目或授权已变化');
    return review;
  }
  // One lazy read per confirmation dialog. Only the project ID is sent; the
  // person's draft and the choice stay local until they press Confirm.
  function plan(row,host,live,signal,onChange){
    host.classList.add('vr-plan');
    host.innerHTML='<strong></strong><small data-vr-scope></small><span data-vr-time></span>'+
      '<span class="vr-check" data-vr-check></span><small data-vr-hint></small>'+
      '<label><input type="checkbox" checked><span>启用站内提醒</span></label>';
    const choice=host.querySelector('label'),toggle=host.querySelector('input');
    const text=(selector,value)=>{
      const el=host.querySelector(selector);
      el.hidden=!value;
      el.textContent=value||'';
    };
    let reading=false,data,failed=false,items=[],pendingLoad=null,loadCtrl=null;
    const words=list=>list.filter(Boolean).join(' · ');
    const eligibleRow=()=>!demoMode&&available(row)&&row.visibility!=='private'&&row.state==='实验中'&&hasLinkedExperiment(row);
    const hasWatch=(entries=items)=>entries.some(p=>['action','hypothesis'].includes(p.kind)&&ProjectFocus.waits(p.text));
    function requiresCheck(entries=items){
      if(!eligibleRow()||!toggle.checked)return false;
      if(entries.some(p=>ProjectFocus.declines(p.text)||p.kind==='decision'&&ProjectFocus.needsContext(p.text)))return false;
      const rules=entries.filter(p=>['action','hypothesis'].includes(p.kind)).map(p=>ProjectFocus.waitRule(p.text)).filter(Boolean);
      return rules.length===1&&ProjectFocus.canVerify(rules[0]);
    }
    function startLoad(timeoutMs=5000){
      if(reading||data)return pendingLoad||Promise.resolve();
      reading=true;failed=false;
      const ctrl=new AbortController();
      loadCtrl=ctrl;
      const onParentAbort=()=>ctrl.abort();
      if(signal){
        if(signal.aborted)ctrl.abort();
        else signal.addEventListener('abort',onParentAbort,{once:true});
      }
      const timer=setTimeout(()=>ctrl.abort(),timeoutMs);
      const load=demoMode?ProjectWriter.readSnapshot(row).then(coverage=>({coverage})):inspect(row,ctrl.signal);
      pendingLoad=load.then(value=>{data=value;failed=!data;},()=>{failed=true;}).finally(()=>{
        clearTimeout(timer);
        if(signal)signal.removeEventListener('abort',onParentAbort);
        if(loadCtrl===ctrl)loadCtrl=null;
        reading=false;pendingLoad=null;
        show();onChange?.();
      });
      return pendingLoad;
    }
    function show(){
      if(!live())return;
      const rules=items.filter(p=>['action','hypothesis'].includes(p.kind)).map(p=>ProjectFocus.waitRule(p.text)).filter(Boolean);
      const declined=items.some(p=>ProjectFocus.declines(p.text));
      host.hidden=!rules.length||row.visibility==='private'||row.state!=='实验中'||!hasLinkedExperiment(row);
      if(host.hidden)return;
      if(!reading&&!data&&!failed)startLoad();
      const c=data?.coverage,rule=rules[0],offer=rules.length===1&&ProjectFocus.canVerify(rule)&&data?.availableCheck;
      const postOnly=rules.some(r=>r.postOnly);
      const mismatch=c&&postOnly&&c.method!=='did';
      const qualified=items.some(p=>p.kind==='decision'&&ProjectFocus.needsContext(p.text));
      const blocked=declined||qualified||mismatch||!offer&&rules.some(r=>r.manual);
      const enabled=!demoMode&&!blocked&&data?.reviewEnabled!==false;
      choice.hidden=!enabled;
      const recording=enabled&&!toggle.checked;
      host.classList.toggle('vr-manual',blocked&&!declined);
      const title=c?words(['第 '+c.segment+' 段',c.method==='did'?'DID':'普通实验',
        experimentMetricSpec(c).label,c.source==='external'?'外部取数':'工作区数据']):reading?'正在核对复核范围…':'本段复核';
      text('strong',title);
      const groups=role=>(row.experimentArms||[]).filter(a=>a.role===role).map(a=>a.name).filter(Boolean).join('、');
      const groupText=groups('control')&&groups('treatment')?groups('control')+' 对比 '+groups('treatment'):'';
      text('[data-vr-scope]',c&&words([c.places.join('、'),groupText,c.required+' 项比较']));
      const phase=c?.method==='did'?'干预后':'本段';
      const waiting=c&&!c.failed&&!mismatch?words([phase+'已配对 '+c.pairedDays+'/'+(rule.days||c.expected.post)+' 天',
        c.method==='did'&&'DID 基线 '+c.baselineDays+'/'+c.expected.pre+' 天',c.gaps?.[0]?.text]):'';
      text('[data-vr-time]',mismatch?'当前是普通实验，无法核对干预后的天数':waiting||c?.gaps?.[0]?.text);
      const check=offer?words(['核查来源 '+offer.source,'全部版位和实验臂',c?.method==='did'&&'仅核查干预后',
        '通过条件为残留重复线索 0 条',offer.maxAgeMinutes+' 分钟内有效']):'';
      text('[data-vr-check]',check);
      const hint=rules.map(r=>ProjectFocus.waitHint(r,!!offer)).join('。');
      text('[data-vr-hint]',declined||recording?'仅保留原话，不设提醒':qualified?'同次决定还有限定，请将复核前提写在同一条待办中。本次仅记录。':mismatch?'保留约定，需人工核对':
        data?.reviewEnabled===false?'当前账号未启用后台复核，仍可保存原文。':
        words([failed&&'未能核对最新范围',hint,demoMode&&'本机演练，无后台提醒']));
      if(enabled&&!recording&&offer)return {reviewPlan:offer.binding};
      return recording||declined||qualified?{reviewPlan:'note'}:undefined;
    }
    toggle.onchange=()=>{show();onChange?.();};
    return {
      update(entries){items=entries;return show();},
      hasWatch,
      requiresCheck,
      reading:()=>reading,
      loaded:()=>Boolean(data),
      failed:()=>failed,
      hasOffer:()=>Boolean(data?.availableCheck&&data?.reviewEnabled!==false),
      ready:()=>pendingLoad||Promise.resolve(),
      retry:()=>{
        if(reading||data)return pendingLoad||Promise.resolve();
        failed=false;
        const p=startLoad();
        show();
        return p;
      },
      abortLoad:()=>{if(loadCtrl)loadCtrl.abort();},
      setLocked:locked=>{toggle.disabled=Boolean(locked);},
      toggleChecked:()=>toggle.checked
    };
  }
  // Event bodies are fetched only when the author opens that exact draft.
  // The queue and directory never aggregate or cache private measurements.
  async function readDraft(row,id,signal){
    if(!available(row)||!rows.includes(row)||document.hidden)throw Error('请重新核对项目与复核权限。');
    const data=await request({id:row.id,draft:id},signal);
    if(!available(row)||!rows.includes(row)||document.hidden||data.demandId!==String(row.id)||data.eventId!==id||
      data.demandVersion!==workspaceState.access?.demandVersions?.[row.id])throw Error('项目已有更新，请刷新项目后重新查看草稿。');
    return data;
  }
  const candidate=d=>d.state==='current'?d.trigger:d.state==='updated'?d.updated:null;
  const stamp=d=>ProjectDocs.mark([d.eventId,d.version,d.state,candidate(d)]);
  async function verifyDraft(row,proof){
    if(!proof)return;
    const data=await readDraft(row,proof.id);
    if(!candidate(data)||proof.stamp!==stamp(data))throw Error('复核依据已变，未保存。请保留补充文字，从提醒重新打开草稿。');
  }
  async function preview(row,event,signal){
    const id=event.eventId,data=await readDraft(row,id,signal);
    if(signal.aborted||event.version!==data.version)throw Error('提醒已变化，请刷新后再核对。');
    const dialog=document.createElement('dialog'),ctrl=new AbortController();
    const opts={signal:ctrl.signal},changed=data.state==='updated';
    const close=()=>{ctrl.abort();dialog.close();dialog.remove();};
    let recent=changed;
    dialog.className='vm-dialog vr-draft';
    dialog.setAttribute('aria-label','复核分析草稿');
    dialog.innerHTML='<form><header><div><h2>复核分析草稿</h2><small>'+esc(row.title)+'</small></div>'+
      '<button type="button" class="v-link" data-close aria-label="关闭">'+icon('close')+'</button></header>'+
      (changed?'<div class="vr-versions"><strong>触发后数据有更新</strong><button type="button" data-when="before">触发时</button>'+
        '<button type="button" data-when="now">最新配对</button></div>':'')+
      '<div class="vm-scroll"><article class="vw-article"></article></div>'+
      '<footer><small role="status"></small><button type="submit" class="primary">带入项目文档</button></footer></form>';
    const hint=dialog.querySelector('footer small'),submit=dialog.querySelector('[type=submit]');
    function show(){
      const doc=recent?data.updated:data.trigger;
      const paper=dialog.querySelector('article');
      paper.innerHTML=ProjectDocs.markdown(doc.body);
      // Highlight the first list (all comparisons), never color questions
      // or free text. The editor receives the very same Markdown.
      const comparisons=paper.querySelector('ul');
      if(comparisons){
        comparisons.classList.add('vr-comparisons');
        for(const [i,li] of [...comparisons.children].entries()){
          const v=doc.facts.comparisons[i],delta=v?.relative??v?.effect;
          const split=li.textContent.lastIndexOf(' · ');
          if(split<0)continue;
          const detail=li.textContent.slice(0,split),value=li.textContent.slice(split+3);
          li.replaceChildren();
          const label=document.createElement('span'),amount=document.createElement('strong');
          label.textContent=detail;
          amount.textContent=value;
          if(Math.abs(delta)>=.005&&v?.relative!=null)amount.className=delta>0?'exp-delta-up':'exp-delta-down';
          li.append(label,amount);
        }
      }
      paper.querySelector('h3:last-child')?.remove();
      dialog.querySelector('.vm-scroll').scrollTop=0;
      for(const b of dialog.querySelectorAll('[data-when]'))b.setAttribute('aria-pressed',String((b.dataset.when==='now')===recent));
      submit.hidden=!candidate(data)||changed&&!recent;
      hint.textContent=submit.hidden?(data.reason||'触发时快照仅供回看，请选择最新配对。'):'仅在编辑器暂存，保存后项目成员才可见。';
    }
    show();
    dialog.onclick=e=>{
      const b=e.target.closest('button[data-when]');
      if(b){recent=b.dataset.when==='now';show();}
      if(e.target.closest('[data-close],a'))close();
    };
    dialog.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled||submit.hidden)return;
      submit.disabled=true;
      try{
        const proof={id,stamp:stamp(data)};
        await verifyDraft(row,proof);
        if(!dialog.open||ctrl.signal.aborted)return;
        ProjectWriter.reviewDraft(row,candidate(data),proof);
        close();
      }catch(err){hint.textContent=err.message;submit.disabled=false;}
    };
    document.body.append(dialog);
    dialog.addEventListener('close',close,opts);
    document.addEventListener('visibilitychange',close,opts);
    window.addEventListener('pagehide',close,opts);
    signal.addEventListener('abort',close,opts);
    ctrl.signal.addEventListener('abort',()=>signal.removeEventListener('abort',close),{once:true});
    dialog.showModal();
  }
  function update(receipt,action,signal,seen){
    const op={restore:'restore',skip:'ignore',snooze:'snooze',acknowledge:'acknowledge'}[action];
    return request({},signal,{op,eventId:receipt.eventId,version:receipt.version,...(seen?{receipt:seen}:{})});
  }
  function muted(items,local){
    for(const entry of items){
      const event=entry.receipt;
      if(!event)continue;
      local.delete(entry.id);
      if(event.disposition==='ignored')local.set(entry.id,'skip');
      if(event.disposition==='reviewed'||event.reviewedReceipt)local.set(entry.id,'reviewed');
      if(event.disposition==='snoozed'&&(!event.until||event.until>reportToday()))local.set(entry.id,event.until||'snoozed');
    }
    return local;
  }

  const pairText=c=>(c.method==='did'?'基线 '+c.baselineDays+'/'+c.expected.pre+' 天 · 干预后 ':'本段 ')+
    c.pairedDays+'/'+c.expected.post+' 天';
  const quality={ok:'核查通过',review:'需核对',unknown:'暂不能判断'};
  const gap={...quality,missing:'未回传',unit_changed:'单位已变',missing_values:'分组指标缺失'};
  const changeTitle=d=>d.type==='coverage'?'分析数据已补齐':d.type==='ordering'?
    d.label+' · '+d.treatment+' 由'+(d.before[1]>d.before[0]?'高于':'低于')+'转为'+
      (d.after[1]>d.after[0]?'高于':'低于')+d.control:
    d.label+' '+(d.before===null?'未知':ProjectBrief.number(d.before,d.unit))+' → '+ProjectBrief.number(d.after,d.unit)+' · '+quality[d.to];
  const pointText=p=>p.coveredDays+'/'+p.eligibleDays+' 天';
  function decisionCard(c,target='最新',withAnalysis=false,afterInterruption=false){
    const {original:a,latest:b}=c;
    const {methods,dimensionLabels,number,coverage}=ProjectBrief;
    const differences=c.differences.map(k=>dimensionLabels[k]||k).join('、');
    const labels={waiting:'同一问题暂未收到新分析',incomplete:'证据仍有缺口，暂不能确认变化',
      not_comparable:differences+'不同，两次分析不可直接比较',unchanged:afterInterruption?'最新结果与记录时相比，未再发现需提醒的变化':'未发现需要提醒的变化'};
    const cell=v=>Array.isArray(v)?esc(v[0])+'<span class="va-check-status"><span> · </span>'+esc(v[1])+'</span>':esc(v);
    const row=(title,x,y)=>'<div class="va-compare-row"><strong>'+esc(title)+'</strong><span>'+cell(x)+'</span><span>'+cell(y)+'</span></div>';
    const period=p=>p.startDate===p.endDate?p.startDate:p.startDate+' 至 '+p.endDate;
    const count=p=>pointText(p)+' · '+coverage[p.coverage];
    const value=(d,key)=>d.type==='quality'?[d[key]===null?'未知':number(d[key],d.unit),quality[key==='before'?d.from:d.to]]:
      d[key].map(v=>number(v,d.unit)).join(' / ');
    const changes=c.changes.filter(d=>d.type!=='coverage').map(d=>row(d.label+(d.type==='ordering'?' · '+d.control+' / '+d.treatment:''),
      value(d,'before'),value(d,'after'))).join('');
    const missing=c.gaps.map(g=>[g.label,gap[g.reason]].filter(Boolean).join(' '));
    const basis=['第 '+c.segment+' 段',!c.extended&&period(a),count(a)===count(b)&&'覆盖 '+pointText(b),methods[c.aggregation],c.placements.join('、'),
      c.excludedDates.length&&'排除 '+c.excludedDates.join('、'),c.source,c.provider,c.skill.id+' v'+c.skill.version].filter(Boolean);
    const fields=changes+(count(a)!==count(b)?row('数据覆盖',count(a),count(b)):'')+(c.extended?row('统计日期',period(a),period(b)):'');
    const caution=c.extended?'截止日已延长，仅核对覆盖和检查状态。':c.changes.some(d=>d.type==='ordering')?'组间高低变化不代表显著性。':'';
    return '<div class="va-compare">'+
      (labels[c.state]?'<strong>'+esc(labels[c.state])+'</strong>':'')+
      (c.state==='not_comparable'||c.state==='waiting'?'':(fields?row('核对项','记录时',target)+fields:'')+
        (withAnalysis?'':'<small>'+esc(basis.join(' · '))+'</small>'))+
      (c.moreChanges?'<small>另有 '+c.moreChanges+' 项变化，请核对完整分析。</small>':'')+
      (missing.length?'<small class="vb-check">'+esc('仍需核对 · '+missing.join('、'))+'</small>':'')+
      (c.state==='changed'?'<small>'+caution+'是否调整原决定，仍需你判断。</small>':'')+'</div>';
  }
  function fromEvent(row,receipt){
    if(receipt.evidence.type==='analysis_change'){
      const {comparison:c,newer,intermediate}=receipt.evidence;
      const title=c.changes.length?changeTitle(c.changes[0]):'请复核这条决定的原始依据';
      const brief=[c.question.label,'第 '+c.segment+' 段',c.extended?'截止日延长':pointText(c.latest),
        c.gaps.length&&'仍有核查项',intermediate?'另有最新回传':newer&&'触发后又有更新'].filter(Boolean).join(' · ');
      return {id:'receipt-'+receipt.eventId,row,kind:'decisionReview',label:'决定复核',title:(intermediate?'中间结果 · ':newer?'触发时 · ':'')+title,brief,receipt,
        note:receipt.note,action:'对比分析',reason:brief+'。当时的决定是「'+receipt.note.text+'」。请核对依据后再判断。'};
    }
    const {coverage:c,rule}=receipt.evidence;
    if(receipt.recheckRequired){
      const title='第 '+c.segment+' 段 · 需重核前提';
      const brief=receipt.evidence.verification?'核查回执已过期或更新，请按原约定重新核对':'旧提醒仅核对了配对日，请按原约定人工核对';
      return {id:'receipt-'+receipt.eventId,row,kind:'reviewReady',label:'历史提醒',title,brief,receipt,
        note:receipt.note,action:'查看约定',reason:brief+'。原始记录仅供追溯。'};
    }
    const metric=experimentMetricSpec(c).label;
    const title='第 '+c.segment+' 段 · '+(rule.days?(c.method==='did'?'干预后':'')+'已满 '+rule.days+' 个完整日':'主指标已配对齐全');
    const brief=[metric,pairText(c),c.required+' 项比较',receipt.evidence.verification&&'有效线索去重已通过',c.allocation==='suspect'&&'疑似分流异常'].filter(Boolean).join(' · ');
    return {id:'receipt-'+receipt.eventId,row,kind:'reviewReady',label:'实验复核',title,brief,receipt,
      note:receipt.note,action:receipt.note.kind==='hypothesis'?'复核假设':'核对实验',reason:brief+'。'+c.risk};
  }
  function merge(local,feed,accept){
    // The demo has no personal event store. In a deployed workspace a
    // disabled feed cannot tell us which reminders were already handled.
    if(!feed||typeof demoMode!=='undefined'&&demoMode)return local;
    const receipts=feed.enabled?feed.items:[];
    const projects=receipts.length?new Map(rows.filter(r=>available(r)&&accept(r)).map(r=>[r.id,r])):null;
    const seen=new Set(),prepared=new Set(),ready=[];
    for(const receipt of receipts){
      const row=projects.get(receipt.demand);
      if(!row)continue;
      seen.add(row.id+'/'+receipt.note.id);
      if(activeSegment(row).number!==(receipt.evidence.coverage?.segment??receipt.evidence.segment)||
          workspaceState.access.demandVersions?.[row.id]!==receipt.demandVersion){
        // The API has checked this event against a newer workspace. Show
        // only the existence of a receipt, never combine different versions.
        const kind=receipt.evidence.type==='analysis_change'?'decisionReview':'reviewReady';
        ready.push({id:'receipt-'+receipt.eventId,row,kind,label:ProjectFocus.label[kind],reload:true,
          receipt,title:'项目版本已更新',brief:'重新读取后可查看复核依据',reason:'请先重新读取项目，再核对实验。'});
      }else{
        if(receipt.draftKey&&receipt.disposition==='open'&&!receipt.recheckRequired)
          prepared.add(row.id+'/'+receipt.draftKey);
        ready.push(fromEvent(row,receipt));
      }
    }
    for(const t of local){
      // The same observation is already one click away. Never suppress a
      // later observation, another watch or its action after a dismissal.
      if(t.kind==='analysis'&&prepared.has(t.row.id+'/'+t.snapshot?.overviewKey))continue;
      if(!t.note?.wait||!t.snapshot||!['action','review'].includes(t.kind)){ready.push(t);continue;}
      // Legacy external previews lack a source identity. Offer a manual
      // check only once all receipts (including ignored ones) are known.
      if(seen.has(t.row.id+'/'+t.note.id))continue;
      const preview=feed.enabled&&feed.complete&&t.snapshot.source==='external'&&!t.snapshot.watchSource;
      if(t.note.watchKey&&!preview)continue;
      const reason=t.note.watchKey?'概览缺少数据源标识，请对照原约定人工核对。':'原约定未绑定实验口径，请对照原文人工核对。';
      ready.push({...t,title:'人工核对 · '+t.note.text,brief:reason,reason});
    }
    return ready;
  }
  function proof(event){
    const {coverage:c,decision,demandVersion}=event.evidence;
    const date=new Date(Date.parse(event.created)+28800000).toISOString().slice(0,16).replace('T',' ');
    if(event.evidence.type==='analysis_change'){
      return '<div class="va-receipt"><p><strong>当时决定</strong>'+esc(event.note.text)+'</p>'+
        decisionCard(event.evidence.comparison,event.evidence.intermediate?'中间结果':'触发时')+'</div><small>触发于 '+esc(date)+' 北京时间'+
        (event.reviewedReceipt?' · 已保留你核对的版本。':
          event.evidence.intermediate?' · 已有更新的回执，请在「对比分析」核对最新结果。':
          event.evidence.newer?' · 触发后又有更新，请在「对比分析」核对最新结果。':'')+'</small>';
    }
    const p=c.period,v=event.evidence.verification;
    const reason=v?'触发后回执已过期或更新，请核对最新结果。':'旧提醒仅核对了配对日，不能确认原约定已经满足。';
    const day=value=>'<time>'+esc(value)+'</time>';
    const range=c.method==='did'?'基线 '+day(p.start)+' 至 '+day(p.baselineEnd)+' · 干预 '+day(p.intervention)+' · 截至 '+day(p.through):
      day(p.start)+' 至 '+day(p.through);
    const source=c.source==='external'?'外部取数':'工作区';
    const basis=[source,c.method==='did'?'DID':'普通实验',experimentMetricSpec(c).label,...c.places].join(' · ');
    const changes=c.versions.length?' · 数据版本 '+c.versions[0]:'';
    return '<div class="va-receipt">'+
      (decision?'<p><strong>同次决定</strong>'+esc(decision.text)+'</p>':'')+
      '<p><strong>复核约定</strong>'+esc(event.note.text)+'</p>'+
      (event.recheckRequired?'<p class="va-risk"><strong>需重核前提</strong>'+reason+'</p>':'')+
      (v?'<p><strong>线索去重</strong><span>触发时通过 · '+esc(v.source)+' · 残留 0 条<br>'+
        day(v.startDate)+' 至 '+day(v.endDate)+' · 全部实验臂与版位<br>回执 '+esc(v.receipt)+'</span></p>':'')+
      '<p><strong>'+(event.recheckRequired?'原始记录':'到期依据')+'</strong><span>'+esc(basis)+'<br>'+range+'<br>'+esc(pairText(c)+' · '+c.required+' 项比较')+'</span></p>'+
      '<p class="va-risk"><strong>人工判断</strong>'+esc(c.risk)+'</p></div>'+
      '<small>'+esc('触发于 '+date+' 北京时间 · 项目版本 '+demandVersion+changes)+'</small>'+
      (event.demandVersion!==demandVersion?'<small>项目已有更新。上方保留触发时的依据，请核对最新实验。</small>':'');
  }
  return {available,list,inspect,plan,update,muted,merge,proof,decisionCard,preview,verifyDraft};
})();
