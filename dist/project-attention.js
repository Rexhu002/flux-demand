'use strict';
// The attention page combines local cues and durable review receipts. Only
// the originating account can change a receipt. No project or rollout write.
globalThis.ProjectAttention=(()=>{
  const reviews=ProjectReviews,engine=ProjectFocus,limit=40,suffix='/attention/v1';
  const coverage='状态核对最多检查最近 '+engine.statusLimit+' 条相关表述，每类最多返回 8 条提醒依据。可在项目记忆中回看原记录。';
  const allowed=()=>!workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly&&
    (demoMode||!!workspaceState.access?.managementRole);
  const authKey=()=>[
    typeof ProjectSpace.visitKey==='function'?ProjectSpace.visitKey():ProjectSpace.userKey(),
    workspaceState.projection||'',
    Boolean(workspaceState.access?.restricted),
    Boolean(workspaceState.access?.publicReadOnly),
    workspaceState.access?.managementRole||'',
    reportToday()
  ].join('/');
  const eligible=row=>allowed()&&projectProgress.active(row);
  const linked=work=>work.recorded.map(item=>item.feedback).filter(f=>f?.sourceMemory);
  const link=()=>allowed()?'<a class="outline" href="#projects/attention">'+icon('bell')+' 需要关注<span data-va-pending hidden></span><span data-vc-count hidden></span></a>':'';
  // Reuse the existing counters and fences. No notes or evidence bodies.
  function directory(root){
    const badge=root.querySelector('[data-va-pending]');
    if(!badge||!allowed())return;
    const ctrl=new AbortController(),key=ProjectSpace.userKey();
    const active=()=>!ctrl.signal.aborted&&badge.isConnected&&key===ProjectSpace.userKey()&&allowed();
    const panel=globalThis.ProjectToday?.mount(root,ctrl.signal,active);
    globalThis.ProjectCorrections?.inbox(root,true,panel?.corrections);
    let pendingRead;
    function clear(){
      pendingRead?.abort();pendingRead=null;badge.hidden=true;badge.textContent='';
    }
    async function update(){
      if(!active()||pendingRead||document.hidden||!reviews.available()||!rows.some(reviews.available))return;
      const read=pendingRead=new AbortController();
      try{
        const result=await reviews.list(null,read.signal,panel?'projects':true);
        if(!active()||read.signal.aborted||document.hidden)return;
        badge.hidden=!result.pending;
        badge.textContent=result.pending?result.pending+' 条复核':'';
        panel?.reviews(result);
      }catch{
        if(active()&&!read.signal.aborted){badge.hidden=true;panel?.reviews({error:true});}
      }finally{if(pendingRead===read)pendingRead=null;}
    }
    const timer=setInterval(update,30000);
    current={stop(){clearInterval(timer);clear();ctrl.abort();}};
    document.addEventListener('visibilitychange',()=>document.hidden?clear():update(),{signal:ctrl.signal});
    window.addEventListener('pagehide',clear,{signal:ctrl.signal});
    window.addEventListener('pageshow',e=>{if(e.persisted)void update();},{signal:ctrl.signal});
    void update();
  }
  const slot=row=>eligible(row)?'<div data-va-inline hidden></div>':'';
  const btn=(key,text,cls='v-link')=>'<button type="button" class="'+cls+'" data-va="'+key+'">'+text+'</button>';
  const go=(row,type,doc,text,version)=>'<a class="v-link" href="'+esc(ProjectSpace.path(row,type,doc,version))+'">'+esc(text)+'</a>';
  const settings=()=>engine.dispositions(ProjectSpace.read(suffix,[]),reportToday());
  const saveSetting=(id,value)=>{
    const values=settings();
    values.delete(id);
    if(value)values.set(id,value);
    try{
      localStorage.setItem(ProjectSpace.userKey()+suffix,JSON.stringify([...values].slice(-500).map(([id,until])=>({id,until}))));
    }catch{throw Error('没有保存成功，请检查浏览器存储空间。');}
  };
  function signals(row,work,notes,snapshot,today){
    return engine.detect({row,stage:activeSegment(row),work,notes,docs:ProjectWriter.docs(row),snapshot,today,
      canSuggest:ProjectInbox.canTalk(row),topic:ProjectIntake.topic(row)});
  }
  // An unchanged note can be superseded by a separate thread. Read the
  // latest authorized status evidence, not just the version we displayed.
  async function verifyStatus(row,expected,desired,signal){
    const store=FlowMemoryStore.open(row),stale=ProjectSync.reading();
    const allowedNow=()=>store.current()&&allowed()&&ProjectInbox.canTalk(row);
    if(!allowedNow()||!store.expected||!desired)throw Error('请重新选择可核对的项目。');
    const [batch]=await FlowMemoryStore.attention([row],signal);
    if(!allowedNow()||batch?.demand!==row.id||batch.version!==store.expected||!Array.isArray(batch.items))
      throw Error('项目有变化，请刷新后核对。');
    const reference={demandId:String(row.id),id:expected.id,version:expected.version,status:desired};
    const pending=ProjectIntake.topic(row)?.status;
    if(pending||stale(null,row.id)||!engine.statusMatches(row,activeSegment(row),batch.items,reference)){
      if(!pending)ProjectSync.invalidate(store.key,row.id);
      throw Object.assign(Error(pending?'已有待确认的状态建议，请先核对。':'状态依据已变化，未带入旧建议。'),{staleStatus:true});
    }
    return reference;
  }
  const statusText=until=>until==='skip'?'已忽略本次':until==='reviewed'?'已核对':'明天再看';
  function numbers(ref,all=false){
    if(!ref?.readings?.length)return '';
    const list=all?ref.readings:ref.readings.slice(0,2),rest=ref.readings.length-list.length;
    return '<div class="va-measures"><span>'+esc(ref.metricLabel)+' · '+(ref.method==='did'?'DID':'原值涨幅')+'</span>'+
      list.map(r=>'<span>'+esc(r.group)+(r.absolute?' 净变化':'')+
        ' <b class="exp-delta-'+r.direction+'">'+esc(r.formatted)+'</b></span>').join('')+
      (rest?'<small>另 '+rest+' 组</small>':'')+'</div>';
  }
  function why(item){
    const {row,note,doc,snapshot,done}=item;
    if(item.receipt){
      const decision=item.receipt.evidence.decision;
      return '<div class="va-proof">'+reviews.proof(item.receipt)+'<div class="v-tools">'+
        go(row,'memory',note.id,(note.kind==='decision'?'查看决定':'查看约定')+' · v'+note.version,note.version)+
        (decision?go(row,'memory',decision.id,'查看决定 · v'+decision.version,decision.version):'')+
        (note.kind==='hypothesis'?go(row,'experiments','','核对实验'):'')+'</div></div>';
    }
    return '<div class="va-proof"><p>'+esc(item.reason)+'</p>'+
      (done?'<p>'+esc(done.updates?.at(-1)?.note||done.text)+'</p>':'')+
      numbers(snapshot,true)+(snapshot?'<p>'+esc([...snapshot.coverage,'统计范围 '+referencePeriodText(snapshot.period)].join('\n'))+'</p>':'')+
      '<div class="v-tools">'+(note?go(row,'memory',note.id,'查看手记 · v'+note.version,note.version):'')+
      (item.other?go(row,'memory',item.other.id,'对照另一条决定',item.other.version):'')+
      (doc?go(row,'docs',doc.id,(item.kind==='analysis'?'上次分析':'查看文档')+' · v'+doc.version,doc.version):'')+
      (item.kind==='reconcile'?go(row,'follow','f-'+item.work.feedback.id,'查看原跟进'):'')+
      (item.kind==='due'||done?go(row,item.work?.label==='排期'?'history':'follow',item.work?.label==='排期'?'changes':'',item.work?.label==='排期'?'查看时间线':'跟进记录'):'')+
      (snapshot&&item.kind!=='action'?go(row,'experiments','','核对实验'):'')+
      (item.kind==='state'?go(row,'history','changes','查看变更'):'')+'</div></div>';
  }
  function action(item){
    const {row,kind}=item;
    if(kind==='reconcile')return ProjectMemoryFollow.reviewButton(row,item.note,item.work.feedback,'va-act');
    if(kind==='due'&&item.work.ref)return projectProgress.follow(item.work,row)||go(row,'follow','r-'+item.work.ref.id,'查看跟进');
    if(kind==='due'&&item.work.feedback)return '<button class="va-act" data-feedback-id="'+esc(item.work.feedback.id)+'">'+esc(item.action)+'</button>';
    if(kind==='due'||item.done&&(item.stale||!item.note.mine))return go(row,'follow','',item.work?.label==='排期'?'查看安排':'查看跟进');
    if(kind==='conflict')return '<a class="v-link" href="'+esc(ProjectSpace.listPath(row,{kind:'decision'}))+'">核对决定</a>';
    if(item.receipt?.recheckRequired)return go(row,'memory',item.note.id,item.action,item.note.version);
    if(item.note?.kind==='action'&&(item.receipt||item.snapshot)){
      const task=ProjectMemoryFollow.linked(row,item.note);
      const linked=task?go(row,'follow','f-'+task.id,'查看原跟进'):
        ProjectMemoryFollow.eligible(row)&&!item.note.personal?btn('follow','转为跟进'):'';
      return go(row,'experiments','',item.action)+linked;
    }
    if(kind==='action'&&item.note.personal)return go(row,'memory',item.note.id,'查看记录');
    if(kind==='source')return go(row,'memory',item.note.id,'核对原文');
    if(kind==='blocker'&&item.note.personal)return go(row,'memory',item.note.id,'查看手记');
    return btn('act',esc(item.action),'va-act');
  }
  function line(item,full,until,details,highlight=false){
    const {row,id,kind}=item;
    const targetAttr=highlight?' class="va-entry-target" tabindex="-1"':'';
    const side=full?'<div class="va-project">'+go(row,'','',row.title)+'<small>AD-'+row.id+' · '+esc(demandOwnerText(row))+'</small></div>':'';
    if(item.reload)return '<article data-va-id="'+id+'" data-kind="'+kind+'"'+targetAttr+'>'+side+
      '<div class="va-body"><div class="va-main"><span class="va-label">'+esc(item.label)+'</span><strong>'+esc(item.title)+'</strong></div></div>'+
      '<div class="va-ops"><button class="v-link" type="button" data-v-recheck="'+row.id+'">重新读取项目</button></div></article>';
    const toggle='<button type="button" class="v-link va-expand" data-va="evidence" aria-expanded="'+details+'">'+
      (details?'收起依据':'看依据')+icon('down')+'</button>';
    const inlineContext=!full&&!details&&item.receipt?(()=>{
      const dec=item.receipt.evidence?.decision?.text,watch=item.note?.text;
      const parts=[dec&&'同次决定「'+dec+'」',watch&&watch!==dec&&'复核约定「'+watch+'」'].filter(Boolean);
      return parts.length?'<small class="va-inline-context">'+esc(parts.join(' · '))+'</small>':'';
    })():'';
    return '<article data-va-id="'+id+'" data-kind="'+kind+'"'+targetAttr+'>'+side+
      '<div class="va-body"><div class="va-main"><span class="va-label">'+esc(item.label)+'</span><strong>'+esc(item.title)+'</strong>'+
      (item.brief?'<span class="va-brief">'+esc(item.brief)+'</span>':'')+'</div>'+inlineContext+
      (full&&!details?'<small>'+esc(item.brief||item.reason)+'</small>'+numbers(item.snapshot):'')+(details?why(item):'')+'</div>'+
      '<div class="va-ops">'+(until?'<small>'+statusText(until)+'</small>'+btn('restore','恢复提醒','va-act')+
        (kind==='decisionReview'?btn('act',until==='reviewed'?'回看核对版本':'对比分析'):''):
        (item.receipt?.hasDraft?btn('draft',item.receipt.recheckRequired?'回看草稿':'分析草稿','va-act'):'')+action(item))+toggle+(!until&&details?btn('snooze','明天再看')+btn('skip','忽略本次'):'')+'</div></article>';
  }
  // One-shot same-tab hint when entering personal review evidence from Today.
  // Never persist eventId/receipt or let stop() wipe an unconsumed entry before board().
  let current=null,previous,todayEntry=null;
  function clearTodayEntry(){todayEntry=null;}
  function stop(){current?.stop();current=null;}
  globalThis.addEventListener?.('pagehide',clearTodayEntry);
  globalThis.addEventListener?.('hashchange',()=>{if(location.hash!=='#projects/attention')clearTodayEntry();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTodayEntry();});
  function validTodayTarget(demandId){
    if(!allowed()||demoMode||!reviews.available()||!Number.isSafeInteger(demandId))return null;
    const row=rows.find(r=>r.id===demandId);
    if(!row||!eligible(row)||!reviews.available(row))return null;
    return row;
  }
  function classifyTodayReviews(targetRow,mergedItems,mutedMap){
    const today=reportToday(),now=Date.now();
    const stageNum=activeSegment(targetRow).number;
    const expectedVersion=workspaceState.access?.demandVersions?.[targetRow.id];
    const allForRow=mergedItems.filter(item=>item.receipt&&item.row===targetRow&&item.receipt.demand===targetRow.id);
    const actionable=[],reloadItems=[],excluded=[];
    for(const item of allForRow){
      const r=item.receipt;
      const evSeg=r.evidence?.coverage?.segment??r.evidence?.segment;
      if(item.reload||evSeg!==stageNum||expectedVersion==null||expectedVersion!==r.demandVersion){
        reloadItems.push(item);
        continue;
      }
      const verExp=r.evidence?.verification?.expiresAt;
      const verificationExpired=Boolean(verExp&&Number.isFinite(Date.parse(verExp))&&Date.parse(verExp)<=now);
      const isActionable=
        ['reviewReady','decisionReview'].includes(item.kind)&&
        r.disposition==='open'&&
        !r.reviewedReceipt&&
        !(r.until&&r.until>today)&&
        !r.recheckRequired&&
        !verificationExpired&&
        !mutedMap.has(item.id);
      if(isActionable)actionable.push(item);
      else excluded.push(item);
    }
    return {actionable,reloadItems,excluded};
  }
  function receive(row,data){if(current?.row===row)current.receive(data);}
  // A direct question also needs the original capture. Older clients could
  // leave a prerequisite in the decision and only the days in the action.
  function verifiedChecks(pending,review,includeReady=false){
    return pending.flatMap(c=>{
      if(demoMode||!includeReady&&!c.note.watchCheck)return [c];
      const live=review?.checks?.find(r=>r.note.id===c.note.id&&r.note.version===c.note.version);
      if(!live)return includeReady?[{...c,message:'未能核对当前约定，请按原文人工核对。'}]:[c];
      if(!includeReady&&live.status==='ready')return [];
      return [{...c,status:live.status,message:live.message}];
    });
  }
  function scope(root,host,row=null,onReview,opts={}){
    const key=ProjectSpace.userKey(),scopeAuth=authKey(),ctrl=new AbortController(),options={signal:ctrl.signal};
    const active=()=>!ctrl.signal.aborted&&host.isConnected&&key===ProjectSpace.userKey()&&scopeAuth===authKey()&&allowed();
    let items=[],view='active',details=new Set(),gathered=false,filter='',expanded=false,warning='';
    const full=!row;
    let cues=[],feed=reviews.available(row)?{enabled:true,items:[]}:null,feedError='';
    let matches=r=>!row||row===r,reading=false,again=false,revision=0,watching=full,verify=false;
    let feedSettled=!reviews.available(row);
    const personal=()=>reviews.muted(items,settings());
    const reviewTarget=()=>opts.reviewTarget?opts.reviewTarget():{scoped:Boolean(row),row};
    async function refresh(force=false){
      if(!watching||!active()||document.hidden)return;
      if(force)revision++;
      const target=reviewTarget();
      if(target.scoped&&!target.row||!reviews.available(target.row)){
        const ticket=revision;
        queueMicrotask(()=>{
          if(!active()||ticket!==revision)return;
          feed=reviews.available()?{enabled:true,items:[]}:{enabled:false,items:[]};
          feedError='';feedSettled=true;
          opts.onFeed?.({status:target.scoped?'unavailable':'ok',feed,settled:true});
          paint();
        });
        return;
      }
      if(reading){again=true;return;}
      reading=true;
      const ticket=revision;
      try{
        const [batch,review]=await Promise.all([reviews.list(target.row,ctrl.signal),
          verify?reviews.inspect(target.row,ctrl.signal).catch(()=>null):null]);
        if(!active()||ticket!==revision)return;
        feed=batch;feedError=verify&&!review?'核查回执暂不可用，请稍后核对。':'';
        feedSettled=true;
        if(verify)onReview(review);
        opts.onFeed?.({status:'ok',feed:batch,settled:true});
      }catch(err){
        if(!active()||ticket!==revision)return;
        feed={enabled:true,items:[]};feedSettled=true;
        const denied=err?.status===401||err?.status===403;
        feedError=denied?'当前账号没有查看复核提醒的权限。':'后台复核暂时无法读取，请稍后重新核对。';
        opts.onFeed?.({status:denied?'denied':'error',error:err,settled:true});
      }finally{
        reading=false;
        if(active()&&ticket===revision)paint();
        if(again){again=false;void refresh();}
      }
    }
    if(reviews.available(row)){
      const timer=setInterval(refresh,30000);
      ctrl.signal.addEventListener('abort',()=>clearInterval(timer),{once:true});
      document.addEventListener('visibilitychange',refresh,options);
      document.addEventListener('project-memory-changed',e=>{
        if(full&&e.detail?.key===key)void refresh();
      },options);
      void refresh();
    }
    // A project with no open watch keeps its single overview request.
    // Unseen older notes must still be considered when the overview is paged.
    function watch(value,withCheck=false){
      if(!reviews.available(row))return;
      watching=value;verify=withCheck;
      revision++;
      if(value)void refresh();
      else{feed={enabled:true,items:[]};feedError='';feedSettled=true;}
    }
    function paint(){
      if(!active())return;
      items=reviews.merge(cues,feed,matches);
      const muted=personal(),notice=[warning,feedError].filter(Boolean).join('。');
      const match=items.filter(t=>!filter||t.kind===filter);
      let open=match.filter(t=>!muted.has(t.id)),later=match.filter(t=>muted.has(t.id));
      let highlightId=null,todayWaiting=false,emptyText='';
      if(opts.beforePaint){
        const adjusted=opts.beforePaint({items,muted,open,later,details,feed,feedSettled,view});
        if(adjusted){
          if(adjusted.waiting)todayWaiting=true;
          if(adjusted.open)open=adjusted.open;
          if(adjusted.later)later=adjusted.later;
          if(adjusted.highlightId)highlightId=adjusted.highlightId;
          if(adjusted.emptyText)emptyText=adjusted.emptyText;
        }
      }
      if(!full){
        if(!match.length){
          host.hidden=!notice;host._view='';host.replaceChildren();
          if(notice){
            const p=document.createElement('p');p.className='va-warning';p.setAttribute('role','status');
            p.textContent=notice;host.append(p);
          }
          return;
        }
        if(!open.length&&!later.length)return;
        if(!expanded)view=open.length?'active':'later';
      }
      const visible=view==='active'?open:later;
      const count=full?'<div class="va-modes"><button type="button" data-va="active" aria-pressed="'+(view==='active')+'">待处理 '+open.length+
        '</button><button type="button" data-va="later" aria-pressed="'+(view==='later')+'">已收起 '+later.length+'</button></div>':
        btn('expand',icon('bell')+(expanded?'收起':open.length?open.length+' 条提醒':later.length+' 条已收起'),'va-toggle');
      const selected=full||expanded?visible:open.slice(0,1);
      const options=!full&&expanded?'<div class="va-modes">'+
        btn('active','待处理 '+open.length,view==='active'?'va-on':'')+btn('later','已收起 '+later.length,view==='later'?'va-on':'')+
        '<a href="#projects/attention" class="v-link">所有项目 →</a></div>':'';
      const empty=full||expanded?'<div class="v-empty">'+(todayWaiting?'正在核对个人复核提醒…':view==='later'?'没有收起的提醒':emptyText||(!gathered?'正在核对项目…':
        notice?'暂未找到其他提醒，请核对下方提示。':'当前范围没有待处理提醒。'))+'</div>':'';
      const body=selected.map(t=>line(t,full,muted.get(t.id),details.has(t.id),t.id===highlightId)).join('')||empty;
      const hint=notice?'<p class="va-warning" role="status">'+esc(notice)+'</p>':'';
      const explanation=(full||expanded||details.size)?'<small class="va-foot">明天按北京时间计算。'+(feed?.enabled?'实验复核和决定复核随账号保存，其他提醒仅保存在当前浏览器。':'忽略只对本次依据生效，仅保存在当前浏览器。')+'</small>':'';
      const html='<div class="va-bar">'+count+options+'</div><div class="va-lines">'+body+'</div>'+hint+explanation;
      if(host._view===html&&!host.hidden){opts.afterPaint?.();return;}
      const focused=host.contains(document.activeElement)?document.activeElement:null;
      const act=focused?.dataset.va,id=focused?.closest('[data-va-id]')?.dataset.vaId;
      host.hidden=false;host.className='va-host '+(full?'va-board':expanded?'va-open':'va-inline')+(!open.length?' va-idle':'');
      host._view=html;host.innerHTML=html;
      if(act){
        const area=id&&[...host.querySelectorAll('[data-va-id]')].find(el=>el.dataset.vaId===id);
        (area?.querySelector('[data-va="'+act+'"]')||host.querySelector('[data-va="'+act+'"]')||
          host.querySelector('button'))?.focus({preventScroll:true});
      }
      opts.afterPaint?.();
    }
    function update(next,message=''){
      if(!active())return;
      cues=next.sort(engine.compare);gathered=true;warning=message;
      items=reviews.merge(cues,feed,matches);
      details=new Set([...details].filter(id=>items.some(i=>i.id===id)));
      paint();
    }
    async function pause(item,act,seen){
      const {id}=item;
      const until=act==='snooze'?revDay(reportToday(),1):act==='skip'?'skip':act==='acknowledge'?'reviewed':null;
      if(item.receipt){
        revision++;
        const updated=await reviews.update(item.receipt,act,ctrl.signal,seen);
        if(!active())return;
        revision++;
        const current=feed.items.find(r=>r.eventId===updated.eventId);
        if(!current||current.version>updated.version)return;
        Object.assign(current,updated);
      }else saveSetting(id,until);
      details.delete(id);
      if(until){
        const muted=personal();
        if(!full&&!items.some(t=>!muted.has(t.id))){view='later';expanded=true;}
        toast(seen?'已标为核对过，原决定保持不变':act==='skip'?'已忽略本次提醒，可在「已收起」恢复':'明天再提醒，可在「已收起」恢复');
      }else view='active';
      paint();
    }
    async function act(item){
      const {row:r,kind,note,doc,snapshot}=item;
      if(!rows.includes(r)||!eligible(r))throw Error('项目已变更，请刷新后再试。');
      if(kind==='proposal'){ProjectInbox.show(r);return;}
      if(kind==='intake'){await ProjectIntake.open(r);return;}
      if(kind==='analysis'){
        if(!full&&ProjectWriter.cardSnapshot(r,activeSegment(r))?.overviewKey!==snapshot.overviewKey){
          throw Error('实验结果已变化，请核对最新概览。');
        }
        ProjectWriter.analyze(r,snapshot);return;
      }
      if(!note)return;
      if(kind==='decisionReview'){
        const {evidence,reviewedReceipt,handledAt}=item.receipt;
        const acknowledge=personal().has(item.id)?null:seen=>pause(item,'acknowledge',seen);
        await ProjectAnalysisNotes.inspect(r,note,{...evidence,reviewedReceipt,handledAt},ctrl.signal,acknowledge);
        return;
      }
      if(kind==='state'){
        const evidence=await verifyStatus(r,note,item.desired,ctrl.signal);
        if(active()&&items.some(n=>n.id===item.id))ProjectInbox.compose(r,evidence);
        return;
      }
      const store=FlowMemoryStore.open(r),page=await store.load({history:note.id,limit:1});
      if(!active())return;
      const latest=page.items[0];
      if(page.version!==store.expected||!latest||latest.version!==note.version||latest.state!=='open'||
          latest.personal!==(r.visibility==='private'))throw Error('记录已变更，请刷新后核对。');
      if(kind==='blocker'&&item.done&&latest.mine&&!item.stale&&!latest.personal){
        MemoryPanel.review(r,latest,null,item.done);
      }else if((kind==='blocker'||kind==='action')&&!item.done&&!latest.personal){
        ProjectMemoryFollow.draft(r,latest);
      }else if((kind==='review'||kind==='reviewReady')&&latest.mine&&(!doc||ProjectWriter.docs(r).some(d=>d.id===doc.id&&!d.archived&&d.version===doc.version))){
        MemoryPanel.review(r,latest,doc);
      }else throw Error('依据或权限已变化，请刷新后核对。');
    }
    host.addEventListener('click',async e=>{
      const b=e.target.closest('[data-va]');
      if(!b)return;
      if(!active()){
        if(!ctrl.signal.aborted&&host.isConnected&&(scopeAuth!==authKey()||!allowed()))opts.onAuthLost?.();
        return;
      }
      const op=b.dataset.va,id=b.closest('[data-va-id]')?.dataset.vaId;
      if(op==='expand'){expanded=!expanded;if(!expanded)details.clear();paint();return;}
      if(op==='active'||op==='later'){view=op;opts.onViewChange?.(op);paint();return;}
      const item=items.find(i=>i.id===id);
      if(!item)return;
      if(op==='evidence'){
        const opening=!details.has(id);
        if(opening&&opts.onEvidenceOpen?.(item,b,view))return;
        if(opening)details.add(id);else details.delete(id);
        opts.onEvidenceToggle?.(id,opening);
        paint();return;
      }
      b.disabled=true;
      try{
        if(op==='draft'&&item.receipt?.hasDraft)await reviews.preview(item.row,item.receipt,ctrl.signal);
        else if(['skip','snooze','restore'].includes(op))await pause(item,op);
        else if(op==='follow'&&item.note?.kind==='action'){
          const latest=await ProjectMemoryFollow.verify(item.row,item.note);
          if(active()&&items.some(t=>t.id===id))ProjectMemoryFollow.draft(item.row,latest);
        }else if(op==='act')await act(item);
      }catch(error){if(active()){toast(error.message);if(item.receipt)void refresh();}}
      finally{b.disabled=false;}
    },options);
    window.addEventListener('storage',e=>{if(e.key===key+suffix)paint();},options);
    return {row,active,watch,update,options,key,signal:ctrl.signal,stop:()=>ctrl.abort(),refresh,paint,
      revision:()=>revision,
      bumpRevision(){again=false;return ++revision;},
      applyFeed({feed:nextFeed,error='',openId=null,clearDetails=false,resetView=false}){
        if(!active())return;
        again=false;revision++;
        feed=nextFeed;feedError=error;feedSettled=true;
        if(clearDetails||openId)details.clear();
        if(openId||resetView)view='active';
        if(openId)details.add(openId);
        paint();
      },
      clearDetails(){details.clear();},
      showEvidence(id){view='active';details.clear();if(id)details.add(id);paint();},
      reset(accept){if(accept)matches=accept;cues=[];items=[];details.clear();warning='';gathered=false;view='active';paint();},
      filter(value){filter=value;view='active';paint();}};
  }
  function mount(root,row){
    const host=root.querySelector('[data-va-inline]');if(!host)return;
    let report;
    const ctx=current=scope(root,host,row,review=>{report=review;update();});
    function showChecks(checks){
      const waiting=root.querySelector('[data-va-waiting]');
      if(!waiting)return;
      waiting.hidden=!checks.length;
      waiting.innerHTML=checks.slice(0,2).map(c=>'<div class="va-watch"><span>'+
        (c.status==='paused'?'已暂停':c.note.rule?.manual&&!c.note.watchCheck?'人工核对':'等待复核')+'</span>'+
        '<span>'+esc(c.message)+'</span>'+go(row,'memory',c.note.id,'看原文')+'</div>').join('')+
        (checks.length>2?go(row,'memory','','另有 '+(checks.length-2)+' 条等待复核'):'');
    }
    let data,ticket=0;
    function update(){
      if(!ctx.active()||!data)return;
      let snapshot;
      try{snapshot=ProjectWriter.cardSnapshot(row,activeSegment(row));}catch{/* Fall back to non-data reminders. */}
      const work=projectProgress.one(row),items=signals(row,work,data.items,snapshot,reportToday());
      showChecks(verifiedChecks(engine.pendingChecks(row,activeSegment(row).number,data.items,snapshot,work),report));
      // The due item is already the first line of this project's brief.
      ctx.update(items.filter(t=>!['due','proposal'].includes(t.kind)),data.warning||(data.limited?coverage:''));
    }
    ctx.receive=async page=>{
      const turn=++ticket;
      data=null;report=null;showChecks([]);
      if(!page){ctx.watch(false);return ctx.update([]);}
      const visible=ProjectSense.currentNotes(page);
      const pending=linked(projectProgress.one(row));
      const local=engine.projectNotes(visible,{segment:hasLinkedExperiment(row)?activeSegment(row).number:null,personal:row.visibility==='private',pending});
      // A complete overview page needs no extra read. An older linked
      // thread might be reviewed even when all open heads are visible.
      const more=page.next&&(page.heads.some(h=>h.count>visible.filter(n=>n.kind===h.kind&&n.state==='open').length)||
        pending.some(f=>!visible.some(n=>n.id===f.sourceMemory.id)));
      const watch=()=>ctx.watch(visible.some(n=>n.mine&&n.state==='open'&&(
        n.watchKey&&(!n.watchKey.startsWith('check:')||n.watchCheck)||
        n.kind==='decision'&&n.analysisReceipt&&n.watchChanges!==false))||
        !!page.next&&page.heads.some(h=>h.count&&['action','hypothesis','decision'].includes(h.kind)),
        data.items.some(n=>n.mine&&n.watchCheck));
      if(!more){data=local;watch();return update();}
      ctx.update([]);
      const valid=()=>turn===ticket&&ctx.active()&&rows.includes(row);
      try{
        const [batch]=await FlowMemoryStore.attention([row],ctx.signal,pending);
        if(!valid())return;
        if(!batch||batch.error||batch.demand!==row.id||batch.version!==page.version||!Array.isArray(batch.items))
          return ctx.update([],'项目记录有变化，请刷新后核对提醒。');
        data=batch;
      }catch{
        if(!valid())return;
        data={...local,warning:'较早的记录未能核对，暂时只显示本页提醒。'};
      }
      watch();update();
    };
    root.addEventListener('project-summary-read',update,ctx.options);
    document.addEventListener('project-topics-changed',update,ctx.options);
  }
  // The question and the queue both read one authorized batch. Only the
  // summary already on screen can be reused for a single-project question.
  async function read(work,signal,reuse=false,allChecks=false){
    const key=ProjectSpace.userKey(),records=work.map(w=>w.row);
    const tracked=records.filter(r=>r.state==='实验中'&&r.visibility!=='private'&&hasLinkedExperiment(r));
    const visible=reuse&&tracked.length===1&&ProjectWriter.cardSnapshot(tracked[0],activeSegment(tracked[0]));
    const [notes,results]=await Promise.allSettled([
      FlowMemoryStore.attention(records,signal,work.flatMap(linked)),
      visible||demoMode||!tracked.length?[]:
        externalRequest(companyId,{view:'summaries',overview:'1',ids:tracked.map(r=>r.id).join(',')}).then(body=>body.runs||[])
    ]);
    if(signal?.aborted||key!==ProjectSpace.userKey()||!allowed())throw Error('当前空间已变更，请重新核对。');
    const briefs=new Map((notes.value||[]).map(p=>[String(p.demand),p]));
    const runs=new Map((results.value||[]).map(r=>[String(r.demand),r]));
    const warnings=new Set(),checks=[],waiting=[],today=reportToday();
    if(notes.status==='rejected')warnings.add('项目记录读取失败');
    if(results.status==='rejected')warnings.add('实验概览读取失败，暂不判断实验变化');
    for(const w of work){
      const r=w.row,data=briefs.get(String(r.id));
      if(!rows.includes(r)||!eligible(r)||!demoMode&&data&&data.version!==workspaceState.access.demandVersions?.[r.id]){
        warnings.add('部分项目已更新，请刷新工作台');continue;
      }
      if(!data||data.error){
        if(notes.status==='fulfilled')warnings.add('有项目记录不可用，请刷新工作台');
        continue;
      }
      if(data.limited)warnings.add(coverage);
      try{
        let result;
        if(tracked.includes(r)&&results.status==='fulfilled'){
          const run=visible?null:demoMode?demoExperimentSummary(r):runs.get(String(r.id));
          result=visible||ProjectWriter.fromRun(r,run);
          if(run&&Number(run.segment)!==activeSegment(r).number)warnings.add('部分实验已换段，请刷新工作台');
          if(result?.failed||run?.placements?.some(p=>p.failed))warnings.add('有版位刷新失败，已暂停对应的实验提醒');
        }
        if(reuse)waiting.push(...engine.pendingChecks(r,activeSegment(r).number,data.items,result,w,allChecks));
        checks.push(()=>signals(r,w,data.items,result,today));
      }catch{warnings.add('部分项目暂时无法核对');}
    }
    return ()=>{
      const issues=[...warnings];
      if(ProjectInbox.topicsUnavailable())issues.push('待确认建议读取失败');
      return {waiting,items:checks.flatMap(check=>check()).sort(engine.compare),warning:issues.join('。')};
    };
  }
  async function reply(row,question=''){
    if(!allowed()||row&&(!rows.includes(row)||!eligible(row)))return {
      title:'需要关注',lines:[],notice:'仅能核对当前可见的在办项目。'};
    const work=row?[projectProgress.one(row)]:projectProgress.list(rows,feedbackRecords(),reportToday()).filter(w=>w.row.visibility!=='private');
    const key=ProjectSpace.userKey(),progress=FlowMemory.reviewQuestion(question);
    if(progress&&!row)return {title:'复核进度',lines:[],notice:'选择一个项目，核对当时约定的复核条件。',focus:true,privateOnly:true};
    const [inspect,feed]=await Promise.all([read(work.slice(0,limit),null,!!row,progress),
      progress?null:reviews.list(row).catch(()=>({enabled:true,items:[],error:true}))]);
    if(key!==ProjectSpace.userKey()||!allowed()||row&&!rows.includes(row))throw Error('当前空间已变更，请重新核对。');
    const {items,warning,waiting:local}=inspect();
    const verification=row&&!demoMode&&local.some(c=>progress||c.note.watchCheck)?await reviews.inspect(row).catch(()=>null):null;
    if(key!==ProjectSpace.userKey()||!allowed()||row&&!rows.includes(row))throw Error('当前空间已变更，请重新核对。');
    const waiting=verifiedChecks(local,verification,progress);
    if(progress)return {title:'本段复核进度',focus:true,privateOnly:true,
      lines:waiting.slice(0,4).map(({note,message})=>({title:message,text:note.text,
        source:{type:'memory',id:note.id,version:note.version}})),
      notice:[!waiting.length&&!warning&&'本段没有可核对的个人复核约定。',waiting.length>4&&'先列最近 4 项。',warning,
        verification?.reviewEnabled===false&&'当前账号未启用后台复核，此处仅显示进度。',
        '按当前段主指标配对日核对。DID 只计干预后，满足条件仍需人工复核。'].filter(Boolean).join(' ')};
    const limited=work.length>limit?'仅核对前 '+limit+' 个在办项目，可到提醒列表翻页。':'';
    const combined=reviews.merge(items,feed,r=>!row||r===row);
    const answer=engine.reply(combined,{single:!!row,muted:reviews.muted(combined,settings()),
      warning:feed?.error?'后台复核暂时无法读取':warning,limited});
    if(waiting.length)answer.notice='等待复核 · '+waiting[0].message+'。'+answer.notice;
    return answer;
  }
  function goTo(row,opts){
    clearTodayEntry();
    if(!allowed())return;
    const key=ProjectSpace.userKey();
    const fromToday=Boolean(opts?.fromToday===true&&row&&!demoMode&&Number.isSafeInteger(row.id)&&rows.includes(row));
    if(!fromToday&&row&&(!rows.includes(row)||!eligible(row)))return;
    if(fromToday){
      todayEntry={auth:authKey(),demandId:row.id};
    }else{
      previous={key,q:row?'AD-'+row.id:'',page:0,kind:'',shared:!row};
    }
    if(location.hash==='#projects/attention')ProjectSpace.render();
    else location.hash='#projects/attention';
  }
  function board(root){
    const entry=todayEntry;
    clearTodayEntry();
    const back='<a class="v-link" href="#projects">'+icon('left')+' 项目空间</a>';
    if(!allowed()){root.innerHTML=back+'<p>当前账号没有项目提醒权限。</p>';return;}
    const list=projectProgress.list(rows,feedbackRecords(),reportToday());
    const key=ProjectSpace.userKey(),boardAuth=authKey();
    const fromTodayActive=Boolean(entry&&entry.auth===boardAuth&&!demoMode&&reviews.available()&&Number.isSafeInteger(entry.demandId));
    const focusDemandId=fromTodayActive?entry.demandId:null;
    const initialTarget=fromTodayActive?rows.find(r=>r.id===focusDemandId):null;
    if(previous?.key!==key)previous={key,q:'',page:0,kind:''};
    const set=fromTodayActive?{key,q:initialTarget?'AD-'+initialTarget.id:'',page:0,kind:'',shared:false}:previous;
    root.innerHTML='<div class="v-crumb">'+back+'</div><div class="v-line v-lead"><div><h1>需要关注</h1>'+
      '<p>按在办项目核对已记录的变化。提醒不会改动项目或投放。</p></div>'+
      '<div class="v-tools">'+btn('refresh','重新核对','outline')+'</div></div>'+
      '<div data-va-today-host hidden></div>'+
      (globalThis.ProjectCorrections?.slot()||'')+
      '<section class="v-card va-container"><div class="v-line va-filters"><div class="v-tools">'+
      '<select aria-label="提醒类型"><option value="">全部提醒类型</option>'+
      Object.entries(engine.label).map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('')+
      '</select><label class="v-search">'+icon('search')+
      '<input type="search" maxlength="100" aria-label="搜索提醒项目" placeholder="项目、编号、负责人"></label>'+
      (list.some(w=>w.row.visibility==='private')?'<label class="va-shared"><input type="checkbox" data-va-shared> 仅共享项目</label>':'')+'</div>'+
      '<div class="v-tools">'+btn('prev','上一批')+'<small data-va-page role="status"></small>'+btn('next','下一批')+
      '</div></div><div data-va-board aria-live="polite"></div></section>';
    globalThis.ProjectCorrections?.inbox(root);
    const host=root.querySelector('[data-va-board]'),todayHost=root.querySelector('[data-va-today-host]');
    const query=root.querySelector('.v-search input');
    const select=root.querySelector('.va-filters select'),pager=root.querySelector('[data-va-page]');
    const prev=root.querySelector('[data-va=prev]'),next=root.querySelector('[data-va=next]');
    let selected=[],timer,seq=0,visibleIds=new Set(),watcher,busy=false,pending=false,requested=false,repaint;
    let userInteracted=false,lastBannerHtml='',verifySeq=0,verifyCtrl=null;
    const todayMode={
      active:fromTodayActive,
      settled:!fromTodayActive,
      canAutoExpand:fromTodayActive,
      verifying:false,
      error:'',
      disabled:false,
      actionable:[],
      reloadItems:[],
      excludedCount:0,
      pickedId:null,
      pickedVersion:null,
      autoExpandedId:null,
      singleExpanded:false,
      initialFocused:false,
      pendingFocus:null
    };
    const syncBusy=()=>{
      if(busy||(todayMode.active&&(!todayMode.settled||todayMode.verifying)))host.setAttribute('aria-busy','true');
      else host.removeAttribute('aria-busy');
    };
    function cancelVerify(){
      verifySeq++;
      verifyCtrl?.abort();
      verifyCtrl=null;
      if(todayMode.verifying){todayMode.verifying=false;syncBusy();}
    }
    const revealTarget=el=>{
      if(!el||!el.isConnected)return;
      requestAnimationFrame(()=>{
        if(!ctx.active()||!el.isConnected)return;
        if(typeof ProjectSpace.revealFocused==='function')ProjectSpace.revealFocused(el);
        else el.scrollIntoView({block:'nearest',behavior:'instant'});
      });
    };
    function returnToToday(){
      cancelVerify();
      clearTodayEntry();
      if(typeof ProjectSpace.returnToToday==='function')ProjectSpace.returnToToday();
      else location.hash='#projects';
    }
    function targetHeading(row){
      return row?row.title+' · AD-'+row.id:'AD-'+focusDemandId;
    }
    function renderTodayBanner(){
      if(!todayMode.active){
        if(!todayHost.hidden||lastBannerHtml){
          todayHost.hidden=true;todayHost.replaceChildren();lastBannerHtml='';
        }
        return;
      }
      const targetRow=validTodayTarget(focusDemandId);
      const displayRow=targetRow||rows.find(r=>r.id===focusDemandId)||null;
      const heading=targetHeading(displayRow);
      const backBtn='<button type="button" class="outline va-back-today" data-va="back-today">'+icon('left')+' 返回今日工作台</button>';
      const allBtn=btn('show-all','查看全部提醒','v-link');
      let html='';
      if(!todayMode.settled){
        html='<section class="va-today-banner" role="region" aria-label="来自今日工作台的个人复核">'+
          '<div class="va-today-meta"><strong>'+esc(heading)+' · 个人复核</strong>'+
          '<small role="status">正在核对最新提醒…</small></div>'+
          '<div class="va-today-actions">'+backBtn+'</div></section>';
      }else if(todayMode.actionable.length===1){
        const singleNote=todayMode.singleExpanded?'已展开依据，查看不会自动确认。':
          '当前有 1 条可操作个人复核提醒，可点击下方「看依据」重新展开原约定与触发时依据。仅只读核查，不会自动确认或写入。';
        html='<section class="va-today-banner" role="region" aria-label="来自今日工作台的个人复核">'+
          '<div class="va-today-meta"><strong>'+esc(heading)+' · 1 条个人复核</strong>'+
          '<small role="status">'+singleNote+'</small></div>'+
          '<div class="va-today-actions">'+allBtn+backBtn+'</div></section>';
      }else if(todayMode.actionable.length>1){
        const itemsHtml=todayMode.actionable.map((item,i)=>{
          const chosen=todayMode.pickedId===item.id;
          return '<div class="va-picker-item" data-selected="'+chosen+'" data-kind="'+esc(item.kind)+'">'+
            '<div><div class="va-main"><span class="va-label">'+esc(item.label)+'</span><strong>'+esc(item.title)+'</strong></div>'+
            (item.brief?'<small>'+esc(item.brief)+'</small>':'')+'</div>'+
            '<button type="button" class="outline" data-va-pick-idx="'+i+'" aria-pressed="'+chosen+'">'+
            (chosen?'已展开依据':'查看依据')+'</button></div>';
        }).join('');
        html='<section class="va-today-banner" role="region" aria-label="来自今日工作台的个人复核">'+
          '<div class="va-today-meta"><strong>'+esc(heading)+' · '+todayMode.actionable.length+' 条个人复核</strong>'+
          '<small role="status">仅显示可操作项，查看不会自动确认。</small></div>'+
          '<div class="va-today-actions">'+allBtn+backBtn+'</div></section>'+
          '<section class="va-picker" role="region" aria-label="选择要查看依据的个人复核提醒">'+
          '<strong>选择一条展开依据</strong>'+
          '<div class="va-picker-list">'+itemsHtml+'</div></section>';
      }else{
        let titleText=heading+' · 暂无可操作复核';
        let reason='可能已处理、暂缓或过期，未展示旧依据。';
        let extraOp=targetRow?btn('today-retry','重新核对','outline'):'';
        if(todayMode.reloadItems.length){
          titleText=heading+' · 项目版本已更新';
          reason='请先重新读取项目，再核对最新依据。';
          extraOp=targetRow?'<button type="button" class="outline" data-v-recheck="'+targetRow.id+'">重新读取项目</button>':'';
        }else if(todayMode.error==='failed'){
          titleText=heading+' · 复核读取失败';
          reason='未展示旧依据，请稍后重新核对。';
          extraOp=btn('today-retry','重新核对','outline');
        }else if(todayMode.disabled){
          titleText=heading+' · 未启用后台复核';
          reason='当前账号未开启此功能，未展示旧依据。';
          extraOp='';
        }else if(!targetRow){
          titleText=heading+' · 状态或权限已变更';
          reason='可能已退出实验中、归档或转为私密，未展示旧依据。';
          extraOp='';
        }
        html='<section class="va-today-banner va-today-empty" role="status">'+
          '<div class="va-today-meta"><strong>'+esc(titleText)+'</strong><small>'+esc(reason)+'</small></div>'+
          '<div class="va-today-actions">'+extraOp+allBtn+backBtn+'</div></section>';
      }
      if(html===lastBannerHtml&&!todayHost.hidden)return;
      const focused=todayHost.contains(document.activeElement)?document.activeElement:null;
      const focusKey=focused?.dataset.va,focusIdx=focused?.dataset.vaPickIdx;
      todayHost.hidden=false;
      todayHost.innerHTML=lastBannerHtml=html;
      if(focusKey)todayHost.querySelector('[data-va="'+focusKey+'"]')?.focus({preventScroll:true});
      else if(focusIdx!=null)todayHost.querySelector('[data-va-pick-idx="'+focusIdx+'"]')?.focus({preventScroll:true});
    }
    function exitTodayMode(dropDetails=false,reloadAll=false){
      cancelVerify();
      if(!todayMode.active)return;
      todayMode.active=false;
      todayMode.settled=true;
      todayMode.canAutoExpand=false;
      todayMode.verifying=false;
      todayMode.actionable=[];
      todayMode.reloadItems=[];
      todayMode.pickedId=null;
      todayMode.pickedVersion=null;
      todayMode.autoExpandedId=null;
      todayMode.singleExpanded=false;
      todayMode.pendingFocus=null;
      renderTodayBanner();
      syncBusy();
      if(dropDetails)ctx.clearDetails();
      else previous=set;
      if(reloadAll)void ctx.refresh(true);
    }
    async function verifyAndShowEvidence(expectedItem,source){
      if(!todayMode.active||ctx.signal.aborted||!host.isConnected)return;
      if(boardAuth!==authKey()||!allowed()){exitTodayMode(true,false);ProjectSpace.render();return;}
      if(!ctx.active())return;
      userInteracted=true;
      todayMode.canAutoExpand=false;
      cancelVerify();
      const seq=verifySeq;
      const expectedRow=validTodayTarget(focusDemandId);
      const resetView=source==='picker';
      if(!expectedRow){
        todayMode.settled=true;
        todayMode.pickedId=null;todayMode.pickedVersion=null;
        todayMode.error='';todayMode.disabled=false;
        ctx.applyFeed({feed:{enabled:true,items:[]},error:'',clearDetails:true,resetView});
        toast('项目状态或权限已变化，未展示旧依据。');
        return;
      }
      const expectedId=expectedItem?.id;
      const expectedKind=expectedItem?.kind;
      const expectedReceipt=expectedItem?.receipt;
      const expectedEventId=expectedReceipt?.eventId;
      const expectedVersion=expectedReceipt?.version;
      const expectedDemandVersion=workspaceState.access?.demandVersions?.[expectedRow.id];
      const expectedStageNum=activeSegment(expectedRow).number;
      const ctrl=verifyCtrl=new AbortController();
      const onAbort=()=>ctrl.abort();
      ctx.signal.addEventListener('abort',onAbort,{once:true});
      const rev=ctx.bumpRevision();
      todayMode.verifying=true;
      syncBusy();
      try{
        const batch=await reviews.list(expectedRow,ctrl.signal);
        if(seq!==verifySeq||ctrl.signal.aborted||!todayMode.active||ctx.revision()!==rev)return;
        if(boardAuth!==authKey()||!allowed()){exitTodayMode(true,false);ProjectSpace.render();return;}
        if(!ctx.active())return;
        todayMode.settled=true;
        const freshRow=validTodayTarget(focusDemandId);
        if(!freshRow){
          todayMode.pickedId=null;todayMode.pickedVersion=null;
          todayMode.error='';todayMode.disabled=false;
          ctx.applyFeed({feed:{enabled:true,items:[]},error:'',clearDetails:true,resetView});
          toast('项目状态或权限已变化，未展示旧依据。');
          return;
        }
        if(!batch||batch.enabled===false){
          todayMode.pickedId=null;todayMode.pickedVersion=null;
          todayMode.error='';todayMode.disabled=true;
          ctx.applyFeed({feed:{enabled:false,items:[]},error:'',clearDetails:true,resetView});
          toast('当前账号未启用后台复核，未展示旧依据。');
          return;
        }
        const freshItems=reviews.merge([],batch,r=>r.id===freshRow.id);
        const freshMuted=reviews.muted(freshItems,settings());
        const classified=classifyTodayReviews(freshRow,freshItems,freshMuted);
        const currentDemandVersion=workspaceState.access?.demandVersions?.[freshRow.id];
        const currentStageNum=activeSegment(freshRow).number;
        const matched=expectedReceipt&&!expectedItem.reload&&
          expectedDemandVersion!=null&&currentDemandVersion===expectedDemandVersion&&
          currentStageNum===expectedStageNum?
          classified.actionable.find(item=>
            item.id===expectedId&&
            item.kind===expectedKind&&
            item.receipt.eventId===expectedEventId&&
            item.receipt.version===expectedVersion&&
            item.receipt.demand===freshRow.id&&
            item.receipt.demandVersion===expectedDemandVersion&&
            (item.receipt.evidence?.coverage?.segment??item.receipt.evidence?.segment)===expectedStageNum
          ):null;
        todayMode.error='';
        todayMode.disabled=false;
        if(matched){
          todayMode.pickedId=matched.id;
          todayMode.pickedVersion=matched.receipt.version;
          ctx.applyFeed({feed:batch,error:'',openId:matched.id,resetView:true});
          const article=[...host.querySelectorAll('article[data-va-id]')].find(el=>el.dataset.vaId===matched.id);
          if(article){
            if(source==='picker')article.focus({preventScroll:true});
            else if(!host.contains(document.activeElement))(article.querySelector('[data-va="evidence"]')||article).focus({preventScroll:true});
            revealTarget(article);
          }
          return;
        }
        todayMode.pickedId=null;
        todayMode.pickedVersion=null;
        const notice=classified.reloadItems.length?'':
          classified.actionable.length?'原选中的个人复核提醒已变更或失效，未展示旧依据，请重新核对。':'';
        ctx.applyFeed({feed:batch,error:notice,clearDetails:true,resetView});
        toast(classified.reloadItems.length?'项目版本或实验分段已更新，请重新读取项目后再核对。':
          classified.actionable.length?'原选中的提醒已变更或失效，未展示旧依据，请重新选择或核对。':
          '原个人复核提醒已变更或失效，未展示旧依据。');
        if(!host.contains(document.activeElement)&&!todayHost.contains(document.activeElement)){
          (todayHost.querySelector('[data-va-pick-idx="0"],[data-v-recheck],[data-va="today-retry"],[data-va="back-today"]')||
            host.querySelector('[data-va="evidence"]'))?.focus({preventScroll:true});
        }
      }catch(err){
        if(seq!==verifySeq||ctrl.signal.aborted||!todayMode.active||ctx.revision()!==rev)return;
        if(err?.scopeChanged||boardAuth!==authKey()||!allowed()){
          exitTodayMode(true,false);ProjectSpace.render();return;
        }
        if(!ctx.active())return;
        todayMode.settled=true;
        const denied=err?.status===401||err?.status===403;
        if(denied){
          todayMode.error='denied';
          exitTodayMode(true,false);
          ctx.applyFeed({feed:{enabled:true,items:[]},error:'当前账号没有查看复核提醒的权限。',clearDetails:true});
          toast('当前账号没有查看复核提醒的权限。');
          return;
        }
        todayMode.pickedId=null;
        todayMode.pickedVersion=null;
        todayMode.error='failed';
        todayMode.disabled=false;
        ctx.applyFeed({feed:{enabled:true,items:[]},error:'后台复核暂时无法读取，请稍后重新核对。',clearDetails:true,resetView});
        toast('后台复核暂时无法读取，未展示旧依据，请稍后重新核对。');
      }finally{
        ctx.signal.removeEventListener('abort',onAbort);
        if(seq===verifySeq){verifyCtrl=null;todayMode.verifying=false;syncBusy();}
      }
    }
    const ctx=current=scope(root,host,null,undefined,fromTodayActive?{
      reviewTarget:()=>todayMode.active?{scoped:true,row:validTodayTarget(focusDemandId)}:{scoped:false,row:null},
      onAuthLost(){exitTodayMode(true,false);ProjectSpace.render();},
      onFeed(info){
        if(!todayMode.active)return;
        todayMode.settled=true;
        if(info.status==='denied'){
          todayMode.error='denied';
          exitTodayMode(true,false);
          return;
        }
        todayMode.error=info.status==='error'?'failed':'';
        todayMode.disabled=Boolean(info.feed&&info.feed.enabled===false);
        syncBusy();
      },
      onViewChange(){
        if(todayMode.active)cancelVerify();
      },
      onEvidenceOpen(item){
        if(!todayMode.active)return false;
        void verifyAndShowEvidence(item,'evidence');
        return true;
      },
      onEvidenceToggle(id,opening){
        if(!todayMode.active)return;
        if(!opening){
          cancelVerify();
          if(todayMode.pickedId===id){todayMode.pickedId=null;todayMode.pickedVersion=null;}
        }
      },
      beforePaint({items,muted,details,feedSettled}){
        if(!todayMode.active)return null;
        if(boardAuth!==authKey()||!allowed()){
          exitTodayMode(true,false);
          return null;
        }
        if(!todayMode.settled||!feedSettled){
          renderTodayBanner();
          syncBusy();
          return {waiting:true,open:[],later:[]};
        }
        const targetRow=validTodayTarget(focusDemandId);
        const classified=targetRow?classifyTodayReviews(targetRow,items,muted):{actionable:[],reloadItems:[],excluded:[]};
        todayMode.actionable=classified.actionable;
        todayMode.reloadItems=classified.reloadItems;
        todayMode.excludedCount=classified.excluded.length;
        const rowLater=targetRow?items.filter(t=>t.receipt&&t.row===targetRow&&muted.has(t.id)):[];
        const allowAutoExpand=todayMode.canAutoExpand;
        todayMode.canAutoExpand=false;
        const matchPicked=item=>item.id===todayMode.pickedId&&
          (todayMode.pickedVersion==null||item.receipt.version===todayMode.pickedVersion);
        let highlightId=null;
        if(classified.actionable.length===1){
          const sole=classified.actionable[0];
          if(allowAutoExpand&&todayMode.autoExpandedId!==sole.id){
            details.clear();
            details.add(sole.id);
            todayMode.autoExpandedId=sole.id;
            todayMode.pickedVersion=sole.receipt.version;
          }else{
            if(details.has(sole.id)&&todayMode.pickedId===sole.id&&
              todayMode.pickedVersion!=null&&sole.receipt.version!==todayMode.pickedVersion){
              details.delete(sole.id);
              todayMode.pickedVersion=null;
            }
            for(const id of [...details])if(id!==sole.id)details.delete(id);
          }
          todayMode.singleExpanded=details.has(sole.id);
          todayMode.pickedId=todayMode.singleExpanded?sole.id:null;
          if(!todayMode.singleExpanded)todayMode.pickedVersion=null;
          highlightId=sole.id;
          if(!todayMode.initialFocused&&!userInteracted)todayMode.pendingFocus='single';
        }else if(classified.actionable.length>1){
          todayMode.autoExpandedId=null;
          todayMode.singleExpanded=false;
          const livePicked=todayMode.pickedId?classified.actionable.find(matchPicked):null;
          if(!livePicked){
            todayMode.pickedId=null;
            todayMode.pickedVersion=null;
            details.clear();
          }else{
            for(const id of [...details])if(id!==livePicked.id)details.delete(id);
            if(!details.has(livePicked.id)){
              todayMode.pickedId=null;
              todayMode.pickedVersion=null;
            }
          }
          highlightId=todayMode.pickedId;
          if(!todayMode.initialFocused&&!userInteracted)todayMode.pendingFocus='picker';
        }else{
          todayMode.autoExpandedId=null;
          todayMode.singleExpanded=false;
          todayMode.pickedId=null;
          todayMode.pickedVersion=null;
          details.clear();
          if(!todayMode.initialFocused&&!userInteracted)todayMode.pendingFocus='empty';
        }
        renderTodayBanner();
        syncBusy();
        return {
          open:classified.actionable.length?classified.actionable:classified.reloadItems,
          later:rowLater,
          highlightId,
          emptyText:!classified.actionable.length&&!classified.reloadItems.length?'当前没有可操作的个人复核提醒。':''
        };
      },
      afterPaint(){
        if(!todayMode.active||!todayMode.pendingFocus)return;
        const mode=todayMode.pendingFocus;
        todayMode.pendingFocus=null;
        if(todayMode.initialFocused||userInteracted)return;
        const activeEl=document.activeElement;
        if(activeEl&&activeEl!==document.body&&root.contains(activeEl)&&!todayHost.contains(activeEl))return;
        let target=null;
        if(mode==='single')target=host.querySelector('.va-entry-target');
        else if(mode==='picker')target=todayHost.querySelector('.va-picker-item button');
        else if(mode==='empty')target=todayHost.querySelector('.va-back-today');
        if(!target)return;
        todayMode.initialFocused=true;
        target.focus({preventScroll:true});
        revealTarget(target);
      }
    }:{});
    query.value=set.q;select.value=set.kind;
    const shared=root.querySelector('[data-va-shared]');
    if(shared){
      shared.checked=!!set.shared;
      shared.onchange=()=>{exitTodayMode(false,true);set.shared=shared.checked;set.page=0;reset();};
    }
    function page(){
      const q=set.q.trim().toLowerCase();
      const scope=set.shared?list.filter(w=>w.row.visibility!=='private'):list;
      const matched=/^ad-\d+$/.test(q)?scope.filter(w=>q==='ad-'+w.row.id):q?scope.filter(({row:r})=>[r.title,'AD-'+r.id,demandOwnerText(r)].join(' ').toLowerCase().includes(q)):scope;
      const pages=Math.ceil(matched.length/limit);
      set.page=Math.max(0,Math.min(set.page,pages-1));
      const start=set.page*limit;
      selected=matched.slice(start,start+limit);
      visibleIds=new Set(selected.map(w=>String(w.row.id)));
      pager.textContent=pages>1?'项目 '+(start+1)+'–'+(start+selected.length)+' / '+matched.length:'核对 '+matched.length+' 个在办项目';
      prev.hidden=next.hidden=pages<=1;
      prev.disabled=set.page===0;next.disabled=set.page+1>=pages;
      repaint=null;
      const matchIds=new Set(matched.map(w=>w.row.id));
      ctx.reset(r=>matchIds.has(r.id));
    }
    async function load(){
      if(!ctx.active()||document.hidden)return;
      if(busy){pending=true;return;}
      busy=true;requested=true;pending=false;
      const ticket=++seq;
      syncBusy();
      try{
        const inspect=await read(selected,ctx.signal);
        if(ticket!==seq||!ctx.active()||document.hidden)return;
        repaint=()=>{
          const {items,warning}=inspect();
          ctx.update(items,warning);
        };
        repaint();
      }catch{if(ctx.active()&&ticket===seq)ctx.update([],'核对失败，请稍后重试。');}
      finally{
        busy=false;
        if(ctx.active()){
          syncBusy();
          if(pending)schedule(80);
        }
      }
    }
    function schedule(delay=150){
      if(!ctx.active())return;
      clearTimeout(timer);
      if(busy){seq++;pending=true;return;}
      timer=setTimeout(load,delay);
    }
    function reset(){
      page();schedule();
    }
    function recheckNow(){
      cancelVerify();
      if(boardAuth!==authKey()||!allowed()){exitTodayMode(true,false);ProjectSpace.render();return;}
      if(todayMode.active){
        todayMode.settled=false;todayMode.error='';todayMode.disabled=false;
        renderTodayBanner();syncBusy();
      }
      void ProjectInbox.refreshCounts();
      void ctx.refresh(todayMode.active);
      globalThis.ProjectCorrections?.refresh();
      schedule(0);
    }
    if(fromTodayActive){
      for(const type of ['pointerdown','keydown'])
        root.addEventListener(type,()=>{userInteracted=true;},{signal:ctx.signal,capture:true,passive:true});
      todayHost.addEventListener('click',e=>{
        const b=e.target.closest('button');
        if(!b||ctx.signal.aborted||!todayHost.isConnected)return;
        if(boardAuth!==authKey()||!allowed()){exitTodayMode(true,false);ProjectSpace.render();return;}
        if(!ctx.active())return;
        if(b.dataset.vRecheck){previous=set;return;}
        if(b.dataset.va==='back-today'){returnToToday();return;}
        if(b.dataset.va==='today-retry'){recheckNow();return;}
        if(b.dataset.va==='show-all'){
          exitTodayMode(false,false);
          set.q='';set.kind='';set.page=0;set.shared=false;
          query.value='';select.value='';
          if(shared)shared.checked=false;
          ctx.filter('');reset();void ctx.refresh(true);
          query.focus({preventScroll:true});
          return;
        }
        if(b.dataset.vaPickIdx!=null){
          const item=todayMode.actionable[Number(b.dataset.vaPickIdx)];
          if(!item)return;
          void verifyAndShowEvidence(item,'picker');
        }
      },ctx.options);
      document.addEventListener('keydown',e=>{
        if(!todayMode.active||!ctx.active())return;
        if(e.key!=='Escape'||e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
        if(document.querySelector('dialog[open]')||document.body.classList.contains('navopen')||
            document.querySelector('.navopen'))return;
        const t=e.target instanceof Element?e.target:null;
        if(t?.isContentEditable||t?.closest('input,select,textarea,[contenteditable],[contenteditable="true"]'))return;
        e.preventDefault();
        returnToToday();
      },ctx.options);
      document.addEventListener('visibilitychange',()=>{
        if(document.hidden){cancelVerify();return;}
        if(boardAuth!==authKey()||!allowed()){exitTodayMode(true,false);ProjectSpace.render();}
      },ctx.options);
      renderTodayBanner();
    }
    query.oninput=()=>{exitTodayMode(false,true);set.q=query.value;set.page=0;reset();};
    select.onchange=()=>{exitTodayMode(false,true);set.kind=select.value;ctx.filter(set.kind);};
    prev.onclick=()=>{exitTodayMode(false,true);set.page--;reset();};
    next.onclick=()=>{exitTodayMode(false,true);set.page++;reset();};
    root.querySelector('[data-va=refresh]').onclick=recheckNow;
    const memoryChanged=e=>{if(e.detail?.key===key&&visibleIds.has(String(e.detail.id)))schedule();};
    const localChanged=e=>{if(demoMode&&e.key?.startsWith(key+'/documents/')&&visibleIds.has(e.key.split('/').at(-1)))schedule();};
    document.addEventListener('project-memory-changed',memoryChanged,ctx.options);
    document.addEventListener('project-topics-changed',()=>{if(ctx.active())repaint?.();},ctx.options);
    window.addEventListener('storage',localChanged,ctx.options);
    ctx.filter(set.kind);page();
    watcher=watchExperimentReads(host,{company:companyId,anchor:root,
      accept:d=>!d.demandId||visibleIds.has(String(d.demandId)),read:()=>schedule(requested?100:0)});
    const stop=ctx.stop;
    ctx.stop=()=>{cancelVerify();stop();clearTimeout(timer);watcher.close();};
  }
  return {board,link,directory,slot,mount,receive,stop,reply,goTo,clearTodayEntry,verifyStatus};
})();
