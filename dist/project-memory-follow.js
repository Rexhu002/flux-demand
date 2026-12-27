'use strict';
// A receipt points to what the user reviewed. Resolve it again on click before
// copying any text to a draft. Only the regular feedback form can save a task.
globalThis.ProjectMemoryFollow=(()=>{
  const eligible=row=>row&&rows.includes(row)&&!row.archived&&row.state!=='已结束'&&row.visibility!=='private'&&
    !workspaceState.access?.publicReadOnly&&!workspaceState.access?.restricted;
  function linked(row,n){
    if(!n||n.personal||row.visibility==='private')return;
    let best;
    for(const f of feedbackRecords()){
      const source=f.sourceMemory;
      if(f.demandId!==row.id||source?.id!==n.id||n.previousDecision&&source.version<=n.previousDecision.version)continue;
      // An outstanding task still needs attention even if a different one was closed later.
      if(!best||((best.status==='已处理')!==(f.status==='已处理')?best.status==='已处理':best.updatedAt<f.updatedAt))best=f;
    }
    return best;
  }
  const path=(row,task)=>ProjectSpace.path(row,'follow','f-'+task.id);
  // A receipt can outlive the task it points at. Check the original thread
  // again before opening an editor; the editor reads the latest review.
  const key=(row,id)=>row.id+'/'+id;
  function reviewButton(row,n,task=linked(row,n),cls='v-link'){
    if(!eligible(row)||!ProjectFocus.awaiting(n,task))return '';
    return '<button type="button" class="'+cls+'" data-feedback-id="'+esc(task.id)+'" data-feedback-check="'+
      esc(key(row,n.id))+'">核对跟进</button>';
  }
  function openReview(id,expected,close){
    const task=feedbackRecords().find(f=>f.id===id);
    const row=task&&rows.find(r=>r.id===task.demandId);
    if(!eligible(row)||!projectFeedback()||!task.sourceMemory||key(row,task.sourceMemory.id)!==expected||
        task.status==='已处理')return false;
    close?.();
    feedbackForm(task,null,null,{review:true});
    return true;
  }
  const label=n=>n.kind==='hypothesis'?'安排复核':'转为跟进';
  const changed=()=>Object.assign(Error('关联手记已变化或不可用。请先核对最新手记。'),{code:'MEMORY_SOURCE_CHANGED'});
  async function head(row,ref){
    if(!eligible(row)||!ref||!FlowMemory.validId(ref.id)||!Number.isSafeInteger(ref.version))throw changed();
    const store=FlowMemoryStore.open(row);
    // Fetch only the current record. Do not copy an obsolete edition, including
    // when the original was withdrawn while the receipt remained on screen.
    const page=await store.load({history:ref.id,limit:1}),note=page.items[0];
    if(!store.current()||!eligible(row)||!store.expected||page.version!==store.expected||page.archived||page.personal||
      !note||note.id!==ref.id||note.personal||!Number.isSafeInteger(note.version)||note.version<ref.version)throw changed();
    return note;
  }
  async function verify(row,ref){
    const note=await head(row,ref);
    if(note.version!==ref.version||note.state!=='open')throw changed();
    return note;
  }
  function wording(n){
    const prefix=n.kind==='hypothesis'?'核对假设：':'';
    return prefix.length+n.text.length<=2000?prefix+n.text:n.text;
  }
  function draft(row,n,afterSave){
    if(!eligible(row)||!n||n.state!=='open'||n.personal||!projectFeedback())throw changed();
    const existing=linked(row,n);
    if(existing){
      const dest=path(row,existing);
      if(location.hash===dest)ProjectSpace.render();else location.hash=dest;
      return;
    }
    const defaults=n.kind==='action'?ProjectSense.followDefaults(n,assignmentPeople(),reportToday()):{};
    feedbackForm(null,row.id,row.id,{text:wording(n),...defaults,
      sourceMemory:{id:n.id,version:n.version},memoryKind:n.kind,afterSave});
  }
  const isSaving=form=>Boolean(form&&(form.inert||form.hasAttribute('data-editor-saving')));
  const isNetworkError=err=>{
    if(!err||typeof err!=='object'||Number(err.status)>0||err.code==='MEMORY_SOURCE_CHANGED')return false;
    const name=String(err.name||'');
    const msg=String(err.message||'').trim();
    const code=String(err.code||'').trim().toUpperCase().replace(/-/g,'_');
    const kind=String(err.kind||err.type||err.category||err.errorType||'').trim().toLowerCase().replace(/-/g,'_');
    if(err.isNetworkError===true||err.networkError===true||err.network===true||err.offline===true||name==='NetworkError')return true;
    if(kind==='network'||kind==='network_error'||kind==='network_offline'||kind==='offline')return true;
    if(/^(NETWORK(_ERROR|_OFFLINE)?|ERR_NETWORK(_CHANGED)?|OFFLINE|FETCH_ERROR|FETCH_FAILED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_(REFUSED|RESET|CLOSED|ABORTED)|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|ECONNRESET|ENOTFOUND|ENETUNREACH|EHOSTUNREACH)$/.test(code))return true;
    return Boolean((err instanceof TypeError||name==='TypeError')&&/failed to fetch|fetch failed|networkerror|network\s*(request\s*)?(error|failed)|^load failed\.?$|internet connection appears to be offline|network connection was lost|net::err_/i.test(msg));
  };
  const isFocusable=el=>Boolean(el&&el.isConnected&&!el.disabled&&!el.hidden&&
    !el.closest('[hidden],[inert]')&&el.getClientRects().length);
  function ensureVisible(el,container){
    if(!el||!el.isConnected)return;
    el.scrollIntoView?.({block:'nearest',inline:'nearest'});
    const r=el.getBoundingClientRect?.();
    if(!r||!r.width||!r.height)return;
    const cr=container&&container.contains(el)&&container.clientHeight>0?container.getBoundingClientRect():null;
    const top=cr?Math.max(cr.top,0):0,bottom=cr?Math.min(cr.bottom,innerHeight):innerHeight;
    if(r.top<top+1||r.bottom>bottom-1){
      el.scrollIntoView?.({block:bottom-top<=0||r.height>bottom-top?'start':'center',inline:'nearest'});
    }
  }
  function recheckUi(form,host,read,alert){
    const dbody=form.querySelector('.dbody'),dialogEl=form.closest('dialog');
    const saving=()=>isSaving(form);
    const primarySubmit=()=>form.querySelector('button.primary[type="submit"], [type="submit"]');
    const setSubmitDisabled=disabled=>{
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=Boolean(disabled);
    };
    const isStatusFocus=el=>{
      const st=el?.closest?.('[data-feedback-status]');
      return Boolean(st&&st!==dialogEl&&st!==form&&st!==dbody&&!st.contains(form));
    };
    const isFocusLost=ae=>!ae||ae===document.body||ae===document.documentElement||ae===dialogEl||
      !(dialogEl||form).contains(ae)||!isFocusable(ae);
    const isUserInput=el=>Boolean(el&&form.contains(el)&&el!==host&&!host?.contains(el)&&
      el!==read&&!read?.contains(el)&&el!==alert&&!alert?.contains(el)&&
      !isStatusFocus(el)&&el.matches?.('textarea,input,select'));
    const canMoveFocus=(_allowSteal=false)=>{
      const ae=document.activeElement;
      if(isFocusLost(ae))return true;
      if(host&&(ae===host||host.contains(ae)))return true;
      if(read&&(ae===read||read.contains(ae)))return true;
      if(alert&&(ae===alert||alert.contains(ae)))return true;
      if(isStatusFocus(ae))return true;
      return false;
    };
    const keepActiveVisible=()=>{
      const ae=document.activeElement;
      if(!ae||!dbody||!dbody.contains(ae)||!isFocusable(ae))return;
      if(ae===host||host?.contains(ae)||ae===read||read?.contains(ae)||ae===alert||alert?.contains(ae)||isStatusFocus(ae))return;
      const r=ae.getBoundingClientRect?.(),cr=dbody.getBoundingClientRect?.();
      if(!r||!r.width||!r.height||!cr||dbody.clientHeight<=0)return;
      const ct=dbody.clientTop||0;
      const top=Math.max(cr.top+ct,0),bottom=Math.min(cr.top+ct+dbody.clientHeight,innerHeight);
      if(bottom<=top)return;
      const out=r.height>bottom-top
        ?(r.bottom<=top+1||r.top>=bottom-1||(r.top>top&&r.bottom>bottom))
        :(r.top<top||r.bottom>bottom);
      if(out)ensureVisible(ae,dbody);
    };
    const revealInDialog=el=>{
      const ae=document.activeElement;
      if(!canMoveFocus()&&!(el&&ae&&(ae===el||el.contains(ae)))){
        keepActiveVisible();
        return;
      }
      if(host&&!host.hidden&&host.isConnected&&(!el||el===host||host.contains(el))){
        ensureVisible(host,dbody);
      }
      if(el&&el!==host&&el.isConnected){
        ensureVisible(el,dbody);
      }
    };
    const focusAction=(target,allowSteal=false)=>{
      if(!canMoveFocus(allowSteal)){
        keepActiveVisible();
        return false;
      }
      if(!isFocusable(target))return false;
      target.focus({preventScroll:true});
      revealInDialog(target);
      return document.activeElement===target;
    };
    const snapshotFocus=()=>{
      const ae=document.activeElement;
      return {
        wasInHost:Boolean(host&&ae&&(ae===host||host.contains(ae))),
        lostBefore:isFocusLost(ae),
        fromStatus:Boolean(ae&&((alert&&(ae===alert||alert.contains(ae)))||isStatusFocus(ae)))
      };
    };
    const parkHost=(shouldPark,snap)=>{
      if(!host||host.hidden)return;
      if(shouldPark&&canMoveFocus()&&(snap.lostBefore||snap.wasInHost||snap.fromStatus)){
        host.setAttribute('tabindex','-1');
        host.focus({preventScroll:true});
      }else if(!canMoveFocus()){
        keepActiveVisible();
      }
    };
    return {dialogEl,saving,primarySubmit,setSubmitDisabled,isUserInput,revealInDialog,focusAction,snapshotFocus,parkHost};
  }
  // A correction is not consent to change a draft. Preview the latest shared
  // version and let the reviewer explicitly change the reference. Never
  // re-link a task that has already been saved.
  function attach(form,row,ref,kind,afterSave){
    const host=form.querySelector('[data-recheck-source]'),alert=form.querySelector('[role=alert]');
    const title=form.querySelector('[data-source-title]'),text=form.elements.namedItem('text');
    const read=form.querySelector('[data-source-read]');
    const ui=recheckUi(form,host,read,alert);
    const {dialogEl,saving,primarySubmit,setSubmitDisabled,isUserInput,revealInDialog,focusAction,snapshotFocus,parkHost}=ui;
    const account=ProjectSpace.userKey();
    let turn=0,conflictPending=false;
    if(afterSave)form.afterMemoryFollowSave=afterSave;
    form.memoryActive=()=>form.isConnected&&form.closest('dialog')?.open&&projectFeedback()&&
      eligible(row)&&ProjectSpace.userKey()===account&&form.elements.demandId.value===String(row.id);
    function show(source,hint){
      form.sourceMemory={id:source.id,version:source.version};
      if(Object.hasOwn(source,'analysisReceipt'))afterSave?.syncReceipt?.(source.analysisReceipt);
      if(title)title.textContent='项目记忆 · v'+source.version+' · '+(source.kind==='hypothesis'?'待验证，保存跟进不会确认假设':hint);
    }
    show({...ref,kind},kind==='action'?'请核对人名和日期，未确认项已留空':'已带入原文，可改为行动项');
    const initial={owner:form.elements.owner?.value,dueDate:form.elements.dueDate?.value};
    const inspect=form.inspectMemory=async(conflict=false,fromRetry=false)=>{
      const ticket=++turn,current=()=>ticket===turn&&form.memoryActive();
      if(!current())return;
      if(conflict){conflictPending=true;setSubmitDisabled(true);}
      else if(conflictPending)setSubmitDisabled(true);
      const snap=snapshotFocus();
      host.hidden=false;
      host.dataset.recheckState='loading';
      host.setAttribute('aria-busy','true');
      parkHost(conflict||fromRetry||snap.wasInHost,snap);
      host.textContent=conflict?'保存前来源手记已变化，本次尚未保存，已保留你的文字。正在核对最新手记…':'正在核对最新手记…';
      revealInDialog(host);
      try{
        const n=await head(row,form.sourceMemory);
        if(ticket!==turn)return;
        host.removeAttribute('aria-busy');
        if(!form.memoryActive()){
          if(form.isConnected&&dialogEl?.open){
            setSubmitDisabled(true);
            host.dataset.recheckState='error';
            host.textContent='当前项目或账号已变化，已保留你的文字，请关闭后重新进入项目。';
          }
          return;
        }
        if(n.state!=='open'){
          conflictPending=true;
          setSubmitDisabled(true);
          host.dataset.recheckState='error';
          const reason=n.state==='withdrawn'?'手记已撤回':n.state==='resolved'?'阻塞已解决':'假设已复核';
          host.innerHTML='<b>'+esc(reason+' · 最新 v'+n.version+(n.at?' · '+activityTime(n.at):''))+'</b>'+
            '<p>'+esc('无法再从这条手记创建跟进，已保留你填写的文字（可复制或关闭）。')+'</p>'+
            '<div class="v-recheck-actions"><button type="button" class="outline" data-source-retry>重新核对手记</button></div>';
          if(alert)alert.textContent=reason+'，无法再从这条手记创建跟进。已保留你的文字。';
          const retryBtn=host.querySelector('[data-source-retry]');
          if(retryBtn)retryBtn.onclick=()=>{
            if(!current()||saving()||retryBtn.disabled)return;
            void inspect(true,true);
          };
          if(!focusAction(retryBtn,conflict||fromRetry)&&!isUserInput(document.activeElement))revealInDialog(host);
          return;
        }
        const newer=n.version!==form.sourceMemory.version;
        if(newer){
          conflictPending=true;
          setSubmitDisabled(true);
          host.dataset.recheckState='conflict';
          if(alert)alert.textContent='';
          host.innerHTML='<b>'+esc('来源手记已更新，'+(conflict?'本次尚未保存，':'')+'已保留你的文字。最新 v'+n.version+' · '+(FlowMemory.kinds[n.kind]||'')+' · '+activityTime(n.at))+'</b>'+
            '<p>'+esc(n.text)+'</p>'+
            '<div class="v-recheck-actions"><button type="button" class="outline" data-source-use="keep">保留我的文字，关联 v'+n.version+'</button>'+
            '<button type="button" class="outline" data-source-use="replace">用 v'+n.version+' 原文重填</button></div>';
          for(const b of host.querySelectorAll('button[data-source-use]'))b.onclick=async()=>{
            if(!current()||saving()||b.disabled)return;
            const before=text.value;
            const controls=[...host.querySelectorAll('button')];
            parkHost(true,snapshotFocus());
            for(const action of controls)action.disabled=true;
            host.setAttribute('aria-busy','true');
            let refocusBtn=false;
            try{
              // A second correction can arrive during comparison.
              const checked=await verify(row,n);
              if(ticket!==turn)return;
              if(!form.memoryActive()){
                if(form.isConnected&&dialogEl?.open){
                  setSubmitDisabled(true);
                  host.dataset.recheckState='error';
                  host.textContent='当前项目或账号已变化，已保留你的文字，请关闭后重新进入项目。';
                }
                return;
              }
              if(saving())return;
              if(b.dataset.sourceUse==='replace'){
                if(before!==text.value){
                  if(alert)alert.textContent='跟进文字刚有编辑，已保留你的文字。若仍需替换请再点击一次。';
                  refocusBtn=true;return;
                }
                text.value=wording(checked);
                if(kind==='action'||checked.kind==='action'){
                  const defaults=ProjectSense.followDefaults(checked,assignmentPeople(),reportToday());
                  for(const k of ['owner','dueDate'])if(form.elements[k]?.value===initial[k]){
                    form.elements[k].value=defaults[k];initial[k]=defaults[k];
                  }
                }
              }
              show(checked,b.dataset.sourceUse==='replace'?'已带入最新原文':'已保留跟进文字，请核对后保存');
              conflictPending=false;
              setSubmitDisabled(false);
              form.resetSubmitLabel?.();
              if(alert)alert.textContent='';
              host.hidden=true;
              delete host.dataset.recheckState;
              host.removeAttribute('aria-busy');
              host.removeAttribute('tabindex');
              host.replaceChildren();
              const nextTarget=b.dataset.sourceUse==='replace'?text:(isFocusable(primarySubmit())?primarySubmit():text);
              focusAction(nextTarget,false);
              turn++;
            }catch(e){
              if(ticket!==turn)return;
              if(!form.memoryActive()){
                if(form.isConnected&&dialogEl?.open){
                  setSubmitDisabled(true);
                  host.dataset.recheckState='error';
                  host.textContent='当前项目或账号已变化，已保留你的文字，请关闭后重新进入项目。';
                }
                return;
              }
              if(e?.code==='MEMORY_SOURCE_CHANGED'){
                if(alert)alert.textContent='核对期间手记又有新版本，已保留你的文字，正在重新核对…';
                void inspect(true,true);
                return;
              }
              if(isNetworkError(e)){
                if(alert)alert.textContent='网络连接异常，未能完成核对。已保留你的文字，未自动重发，请恢复连接后重试。';
              }else{
                if(alert)alert.textContent=(e?.message||'核对失败')+'（已保留你的文字）';
              }
              refocusBtn=true;
            }finally{
              if(ticket===turn){
                host.removeAttribute('aria-busy');
                for(const action of controls)action.disabled=false;
                if(refocusBtn&&current()&&b.isConnected&&!host.hidden){
                  focusAction(b,false);
                }
              }
            }
          };
          const keepBtn=host.querySelector('[data-source-use="keep"]');
          if(!focusAction(keepBtn,false))revealInDialog(host);
          return;
        }
        conflictPending=false;
        setSubmitDisabled(false);
        form.resetSubmitLabel?.();
        host.dataset.recheckState='ok';
        host.innerHTML='<b>'+esc('已是当前最新 v'+n.version+' · '+(FlowMemory.kinds[n.kind]||'')+' · '+activityTime(n.at))+'</b>'+
          '<p>'+esc(n.text)+'</p>';
        if(conflict){
          if(alert)alert.textContent='';
          const target=isFocusable(primarySubmit())?primarySubmit():text;
          if(!focusAction(target,true)&&!isUserInput(document.activeElement))revealInDialog(host);
        }else{
          revealInDialog(host);
          if((snap.wasInHost||!form.contains(document.activeElement)||!isFocusable(document.activeElement))&&isFocusable(read)){
            read.focus({preventScroll:true});
            revealInDialog(host);
          }
        }
      }catch(e){
        if(ticket!==turn)return;
        host.removeAttribute('aria-busy');
        if(!form.memoryActive()){
          setSubmitDisabled(true);
          if(form.isConnected&&dialogEl?.open){
            host.dataset.recheckState='error';
            host.textContent='当前项目或账号已变化，已保留你的文字，请关闭后重新进入项目。';
          }
          return;
        }
        const network=isNetworkError(e);
        const sourceInvalid=!network&&(e?.code==='MEMORY_SOURCE_CHANGED'||e?.status===401||e?.status===403||e?.status===404||e?.status===409);
        if(sourceInvalid)conflictPending=true;
        if(conflictPending||e?.code==='MEMORY_SOURCE_CHANGED')setSubmitDisabled(true);
        host.dataset.recheckState='error';
        const heading=network?'网络连接异常':sourceInvalid?'来源手记暂不可核对':'暂时无法核对手记';
        const detail=network?'网络连接异常，暂时无法核对最新手记。已保留你的文字，未自动重发，请检查网络后手动重验。':
          sourceInvalid?'暂时无法核对来源手记（可能已撤回、项目或权限已变化）。已保留你的文字，尚未保存。':
          '暂时无法核对手记。已保留你的文字，请稍后手动重验。';
        host.innerHTML='<b>'+esc(heading)+'</b><p>'+esc(detail)+'</p>'+
          '<div class="v-recheck-actions"><button type="button" class="outline" data-source-retry>重新核对手记</button></div>';
        if(alert)alert.textContent='';
        const retryBtn=host.querySelector('[data-source-retry]');
        if(retryBtn)retryBtn.onclick=()=>{
          if(!current()||saving()||retryBtn.disabled)return;
          void inspect(conflictPending,true);
        };
        if(!focusAction(retryBtn,conflict||fromRetry)&&!isUserInput(document.activeElement))revealInDialog(host);
      }
    };
    if(read)read.onclick=()=>{
      if(saving()||read.disabled)return;
      void inspect(conflictPending,true);
    };
  }
  // Reconcile the action separately from the original note. A result can
  // inform the reviewer, but its text never silently enters task history.
  function review(form,row,task,immediate){
    const read=form.querySelector('[data-check-review]'),host=form.querySelector('[data-recheck-source]');
    const account=ProjectSpace.userKey(),status=form.elements.namedItem('status');
    const alert=form.querySelector('[role=alert]');
    const ui=recheckUi(form,host,read,alert);
    const {dialogEl,saving,setSubmitDisabled,isUserInput,revealInDialog,focusAction,snapshotFocus,parkHost}=ui;
    let ticket=0,before=task.status;
    const live=form.memoryActive=()=>form.isConnected&&form.closest('dialog')?.open&&projectFeedback()&&
      eligible(row)&&account===ProjectSpace.userKey()&&form.elements.demandId.value===String(row.id)&&
      feedbackRecords().some(f=>f.id===task.id&&f.demandId===row.id&&f.updatedAt===task.updatedAt);
    const reset=()=>{
      if(!form.feedbackReview)return;
      delete form.feedbackReview;
      if(read)read.disabled=false;
      if(status.value==='已处理')status.value=before;
    };
    form.checkReview=async()=>{
      const expected=form.feedbackReview,n=await head(row,task.sourceMemory);
      if(!live()||!expected||n.version!==expected.version||n.state!==expected.state||
          !ProjectFocus.awaiting(n,task))throw changed();
    };
    const inspect=form.inspectMemory=async(conflict=false,fromRetry=false)=>{
      const turn=++ticket;
      if(!form.isConnected||!dialogEl?.open)return;
      reset();
      const snap=snapshotFocus();
      host.hidden=false;
      host.dataset.recheckState='loading';
      host.setAttribute('aria-busy','true');
      if(read)read.textContent='重新读取';
      const hint=conflict?'<div class="v-recheck-warning">保存前手记有变化，跟进尚未保存。已保留你的文字。</div>':'';
      parkHost(conflict||fromRetry||snap.wasInHost,snap);
      host.innerHTML=hint+'正在核对最新手记…';
      revealInDialog(host);
      try{
        const n=await head(row,task.sourceMemory);
        if(turn!==ticket)return;
        host.removeAttribute('aria-busy');
        if(!live()){
          setSubmitDisabled(true);
          if(form.isConnected&&dialogEl?.open){
            host.dataset.recheckState='error';
            host.textContent='项目已变化，请重新进入项目。';
            if(conflict||fromRetry)focusAction(form.querySelector('[data-close]')||host,true);
          }
          return;
        }
        setSubmitDisabled(false);
        form.resetSubmitLabel?.();
        if(n.state==='withdrawn'){
          host.dataset.recheckState='error';
          host.innerHTML=hint+'<p>原手记已撤回。跟进记录保留，可独立更新。</p>';
          if(conflict){
            if(alert)alert.textContent='';
            revealInDialog(host);
            if(!focusAction(read||host,true)&&!isUserInput(document.activeElement))revealInDialog(host);
          }else{
            revealInDialog(host);
            if((snap.wasInHost||!form.contains(document.activeElement)||!isFocusable(document.activeElement))&&isFocusable(read)){
              read.focus({preventScroll:true});
              revealInDialog(host);
            }
          }
          return;
        }
        const ready=ProjectFocus.awaiting(n,task);
        const mismatch=n.version>task.sourceMemory.version+1;
        const caption=n.state==='resolved'?'阻塞已解决':n.state==='supported'?'假设有证据支持':
          n.state==='refuted'?'假设未获支持':FlowMemory.stateName(n);
        const evidence='<b>'+esc('最新 v'+n.version+' · '+caption+' · '+activityTime(n.at))+'</b>'+
          '<p>'+esc(n.text+(n.result?'\n复核说明：'+n.result:''))+'</p>';
        function paint(){
          const chosen=!!form.feedbackReview;
          const message=chosen?'已选为「已处理」，保存后记录核对版本。':
            !ready?(n.state==='open'?'手记仍在跟进。':'跟进已有后续更新。'):(mismatch?'中间有其他版本。':'')+
            '手记有了结果，请核对跟进是否完成。';
          if(read)read.disabled=chosen;
          host.dataset.recheckState=chosen?'ok':conflict?'conflict':'ok';
          host.innerHTML=(chosen?'':hint)+evidence+'<div class="v-recheck-actions"><span>'+message+'</span>'+
            (ready&&(chosen||status.value!=='已处理')?'<button class="outline" type="button" data-use-review>'+
              (chosen?'撤销选择':'选为已处理')+'</button>':'')+'</div>';
          const use=host.querySelector('[data-use-review]');
          if(use)use.onclick=()=>{
            if(!live()||turn!==ticket||saving()||!use.isConnected)return;
            if(chosen)reset();
            else{
              before=status.value;
              form.feedbackReview={version:n.version,state:n.state};
              status.value='已处理';
            }
            status.dispatchEvent(new Event('input',{bubbles:true}));
            if(alert)alert.textContent='';
            paint();
            const nextBtn=host.querySelector('[data-use-review]');
            if(nextBtn){nextBtn.focus({preventScroll:true});revealInDialog(nextBtn);}
            else if(isFocusable(read)){read.focus({preventScroll:true});revealInDialog(host);}
          };
        }
        status.onchange=()=>{
          if(turn!==ticket||!live()||saving())return;
          reset();paint();
        };
        paint();
        const useBtn=host.querySelector('[data-use-review]');
        if(conflict){
          if(alert)alert.textContent='';
          revealInDialog(host);
          const target=useBtn||read;
          if(!focusAction(target,true)&&!isUserInput(document.activeElement))revealInDialog(host);
        }else{
          revealInDialog(host);
          if(useBtn&&(fromRetry||snap.wasInHost)){
            focusAction(useBtn,fromRetry);
          }else if(snap.wasInHost||!form.contains(document.activeElement)||!isFocusable(document.activeElement)){
            focusAction(useBtn||read,false);
          }
        }
      }catch(e){
        if(turn!==ticket)return;
        host.removeAttribute('aria-busy');
        host.dataset.recheckState='error';
        if(!live()){
          setSubmitDisabled(true);
          if(form.isConnected&&dialogEl?.open){
            host.textContent='项目已变化，已保留你的文字，请关闭后重新进入项目。';
            if(conflict||fromRetry)focusAction(form.querySelector('[data-close]')||host,true);
          }
          return;
        }
        setSubmitDisabled(false);
        form.resetSubmitLabel?.();
        const network=isNetworkError(e);
        const sourceInvalid=!network&&(e?.code==='MEMORY_SOURCE_CHANGED'||e?.status===401||e?.status===403||e?.status===404||e?.status===409);
        const detail=network?'网络连接异常，暂时无法核对最新手记。已保留你的文字，未自动重发，请检查网络后手动重验，或单独填写进展。':
          sourceInvalid?'暂时无法核对来源手记（可能已撤回、项目或权限已变化）。已保留你的文字，可重试核对或单独填写进展。':
          '手记暂不可用，已保留你的文字，未自动重发，可重试核对或单独填写进展。';
        host.innerHTML=hint+'<p>'+esc(detail)+'</p>'+
          '<div class="v-recheck-actions"><button type="button" class="outline" data-source-retry>重新核对手记</button></div>';
        if(conflict&&alert)alert.textContent='';
        const retryBtn=host.querySelector('[data-source-retry]');
        if(retryBtn)retryBtn.onclick=()=>{
          if(!live()||turn!==ticket||saving()||retryBtn.disabled)return;
          void inspect(conflict,true);
        };
        if(conflict||fromRetry||snap.wasInHost){
          if(!focusAction(retryBtn,conflict||fromRetry)&&!isUserInput(document.activeElement))revealInDialog(host);
        }else{
          revealInDialog(retryBtn||host);
          if(!form.contains(document.activeElement)||!isFocusable(document.activeElement))focusAction(retryBtn,false);
        }
      }
    };
    if(read)read.onclick=()=>{
      if(saving()||read.disabled)return;
      void inspect(false,true);
    };
    if(immediate){read?.focus({preventScroll:true});void inspect(false,false);}
  }
  return {eligible,linked,path,label,verify,draft,attach,review,reviewButton,openReview,key};
})();
