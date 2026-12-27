'use strict';
// Only words confirmed by a person enter the journal. A link to an immutable
// receipt is not permission to read it, and the weekly note gets only note IDs.
globalThis.ProjectAnalysisNotes=(()=>{
  const button=(op,label,cls='outline')=>'<button type="button" class="'+cls+'" data-va="'+op+'">'+esc(label)+'</button>';
  const link=(row,n)=>'<a class="v-link" href="'+esc(ProjectSpace.path(row,'memory',n.id,n.version))+'">'+
    (n.kind==='decision'?'决定':'下一步')+' · v'+n.version+'</a>';
  const eligible=row=>ProjectBrief.eligible(row)&&rows.includes(row);
  const writable=row=>eligible(row)&&row.state==='实验中';
  const isFocusable=el=>Boolean(el&&el.isConnected&&!el.disabled&&!el.hidden&&
    !el.closest('[hidden],[inert]')&&el.getClientRects().length);
  function isUnoccluded(el,container){
    const r=el.getBoundingClientRect();
    if(!r.width||!r.height)return false;
    const cr=container&&container.contains(el)&&container.clientHeight>0?container.getBoundingClientRect():null;
    const top=cr?Math.max(cr.top,0):0,bottom=cr?Math.min(cr.bottom,innerHeight):innerHeight;
    const left=cr?Math.max(cr.left,0):0,right=cr?Math.min(cr.right,innerWidth):innerWidth;
    if(r.top<top+1||r.bottom>bottom-1||r.left<left||r.right>right)return false;
    const cx=Math.min(Math.max((r.left+r.right)/2,left+1),right-1);
    const cy=Math.min(Math.max((r.top+r.bottom)/2,top+1),bottom-1);
    const hit=document.elementFromPoint(cx,cy);
    return Boolean(hit&&(hit===el||el.contains(hit)));
  }
  function reveal(el,container){
    if(!el||!el.isConnected)return;
    if(isUnoccluded(el,container))return;
    const r=el.getBoundingClientRect();
    const cr=container&&container.contains(el)&&container.clientHeight>0?container.getBoundingClientRect():null;
    const top=cr?Math.max(cr.top,0):0,bottom=cr?Math.min(cr.bottom,innerHeight):innerHeight;
    el.scrollIntoView({block:bottom-top<=0||r.height>bottom-top?'start':'center',inline:'nearest'});
  }
  function focusEl(el,container){
    if(!isFocusable(el))return false;
    el.focus({preventScroll:true});
    reveal(el,container);
    return document.activeElement===el;
  }
  function slotHasReceipt(slot,receipt){
    if(!receipt||!slot?.querySelectorAll)return false;
    for(const span of slot.querySelectorAll('.vb-current-section .vb-provenance .vb-line span')){
      if(span.textContent.trim()===receipt)return true;
    }
    return false;
  }
  function focusVisibleInProject(el){
    if(!isFocusable(el))return false;
    el.focus({preventScroll:true});
    if(globalThis.ProjectSpace?.revealFocused)ProjectSpace.revealFocused(el);
    else reveal(el);
    const toastRect=()=>{
      const toast=document.querySelector('#toast.show');
      const tr=toast?.getBoundingClientRect();
      return tr&&tr.width>0&&tr.height>0?tr:null;
    };
    let tr=toastRect(),r=el.getBoundingClientRect();
    const nearToast=Boolean(tr&&r.bottom>tr.top-8&&r.top<tr.bottom+8);
    if(nearToast||!isUnoccluded(el)){
      el.scrollIntoView({block:r.height>innerHeight-120?'start':'center',inline:'nearest'});
      tr=toastRect();r=el.getBoundingClientRect();
      if(tr&&r.bottom>tr.top-8){
        window.scrollBy({top:r.bottom-(tr.top-12),behavior:'instant'});
      }
      if(globalThis.ProjectSpace?.revealFocused)ProjectSpace.revealFocused(el);
      else reveal(el);
    }
    return document.activeElement===el;
  }
  function followReturn({rowId,originKey,receipt:initialReceipt,startHash,startUser,startVisit,hadBackToday}){
    let receipt=typeof initialReceipt==='string'?initialReceipt:'';
    const sameIdentity=()=>!document.hidden&&typeof projectFeedback==='function'&&projectFeedback()&&
      ProjectSpace.userKey()===startUser&&ProjectSpace.visitKey()===startVisit&&
      !document.querySelector('dialog[open]');
    const sameContext=entry=>{
      const liveRow=rows.find(r=>r.id===rowId);
      return sameIdentity()&&location.hash===startHash&&
        (!entry||entry.demandId===rowId&&Boolean(entry.sourceMemory))&&
        eligible(liveRow);
    };
    const restoreQuestionSlot=(root,slot,entry)=>{
      const allowedAutoFocus=el=>el===slot||(slot.contains(el)&&Boolean(el.matches?.('.vb-selection-bar,.vb-stale-notice')));
      const focusFree=switched=>{
        const ae=document.activeElement;
        return !ae||ae===document.body||ae===document.documentElement||allowedAutoFocus(ae)||
          (switched&&slot.contains(ae)&&Boolean(ae.matches?.('[data-vb-question][aria-pressed="true"]')));
      };
      if(!focusFree(false))return;
      const ctrl=new AbortController(),ws=ctrl.signal;
      let done=false,sawBusy=slot.getAttribute('aria-busy')==='true',switched=false,switching=false;
      let observer=null;
      const cleanup=()=>{
        if(done)return;
        done=true;
        observer?.disconnect();
        ctrl.abort();
      };
      const check=()=>{
        if(done)return;
        if(!slot.isConnected||root.hidden||!sameContext(entry)){cleanup();return;}
        if(slot.getAttribute('aria-busy')==='true'){sawBusy=true;return;}
        if(!sawBusy&&!slot.hidden&&!slot.childElementCount)return;
        if(slot.hidden){cleanup();return;}
        const notice=[...slot.querySelectorAll('.vb-stale-notice[tabindex="-1"]')].find(isFocusable)||null;
        if(notice){
          const canFocus=focusFree(switched);
          cleanup();
          if(canFocus)focusVisibleInProject(notice);
          return;
        }
        if(receipt&&!slotHasReceipt(slot,receipt)&&!switched&&originKey){
          const choice=[...slot.querySelectorAll('[data-vb-question]')].find(b=>
            b.dataset.vbQuestion===originKey&&b.getAttribute('aria-pressed')!=='true'&&isFocusable(b));
          if(choice&&focusFree(false)){
            switched=true;switching=true;
            try{choice.click();}finally{switching=false;}
          }
        }
        if(!receipt||!slotHasReceipt(slot,receipt)){cleanup();return;}
        const canFocus=focusFree(switched);
        cleanup();
        if(!canFocus)return;
        const records=[...slot.querySelectorAll('[data-vb=record]')].filter(isFocusable);
        const target=(records.length===1?records[0]:null)||
          [slot.querySelector('.vb-selection-bar[tabindex="-1"]'),
            slot.querySelector('[data-vb-question][aria-pressed="true"]'),
            slot.querySelector('[data-vb=back-today]'),
            slot.querySelector('h2[tabindex="-1"]')].find(isFocusable)||null;
        if(target)focusVisibleInProject(target);
      };
      check();
      if(done)return;
      observer=new MutationObserver(check);
      observer.observe(slot,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-busy','hidden']});
      observer.observe(root,{childList:true,attributes:true,attributeFilter:['hidden']});
      document.addEventListener('pointerdown',cleanup,{capture:true,signal:ws});
      document.addEventListener('keydown',cleanup,{capture:true,signal:ws});
      document.addEventListener('focusin',e=>{if(!switching&&!allowedAutoFocus(e.target))cleanup();},{capture:true,signal:ws});
      window.addEventListener('hashchange',cleanup,{signal:ws});
      window.addEventListener('pagehide',cleanup,{signal:ws});
      document.addEventListener('visibilitychange',()=>{if(document.hidden)cleanup();},{signal:ws});
    };
    return {
      syncReceipt(next){receipt=typeof next==='string'?next:'';},
      beforeRender(entry){
        if(receipt&&sameContext(entry)){
          const expectedHash=originKey?ProjectSpace.path({id:rowId},'experiments','q-'+originKey):'';
          let pinned=false;
          if(hadBackToday&&expectedHash&&location.hash===expectedHash&&globalThis.ProjectToday?.hasReturn?.()){
            pinned=Boolean(globalThis.ProjectBrief?.pinQuestion?.({demandId:rowId,key:originKey,receipt,fromToday:true}));
          }
          return ()=>{
            const root=document.querySelector('#project-space');
            const slot=root&&!root.hidden?root.querySelector('[data-vb-slot]'):null;
            if(!slot||!sameContext(entry)){
              if(pinned)globalThis.ProjectBrief?.clearPin?.();
              return;
            }
            restoreQuestionSlot(root,slot,entry);
          };
        }
        if(location.hash!==startHash&&ProjectSpace.isListRoute?.(location.hash)&&sameIdentity()){
          return ()=>ProjectSpace.focusListReturn?.({rowId,startUser,startVisit,preferToday:hadBackToday});
        }
        return null;
      },
      onCancel(){
        if(!sameIdentity())return;
        const ae=document.activeElement;
        if(ae&&ae!==document.body&&ae!==document.documentElement&&ae.isConnected)return;
        if(location.hash===startHash){
          if(!sameContext(null))return;
          const root=document.querySelector('#project-space');
          const slot=root&&!root.hidden?root.querySelector('[data-vb-slot]'):null;
          if(!slot)return;
          restoreQuestionSlot(root,slot,null);
          return;
        }
        if(ProjectSpace.isListRoute?.(location.hash)){
          ProjectSpace.focusListReturn?.({rowId,startUser,startVisit,preferToday:hadBackToday});
        }
      }
    };
  }
  const hasOtherDialog=(closingDialog,host)=>[...document.querySelectorAll('dialog[open]')]
    .some(dlg=>dlg!==closingDialog&&dlg!==host);
  function returnToSource(btn,row,ref,op){
    const startHash=location.hash,store=FlowMemoryStore.open(row),host=btn?.closest?.('dialog')||null;
    return closingDialog=>{
      if(location.hash!==startHash||!store.current()||!eligible(row)||document.hidden||
        (host&&!host.open)||hasOtherDialog(closingDialog,host))return;
      const ae=document.activeElement;
      if(ae&&ae!==document.body&&ae!==document.documentElement&&ae!==host&&
        !(closingDialog&&closingDialog.contains(ae))&&ae!==btn)return;
      const target=isFocusable(btn)?btn:
        [...document.querySelectorAll('[data-record][data-memory-version] .va-source [data-va="'+op+'"]')].find(b=>{
          const card=b.closest('[data-record]');
          return card?.dataset.record===ref.id&&Number(card?.dataset.memoryVersion)===ref.version&&isFocusable(b);
        });
      if(target)focusEl(target,host?.querySelector('.vm-scroll')||null);
    };
  }
  function surface(row,title,signal){
    const d=document.createElement('dialog'),heading='va-'+activityUuid();
    const store=FlowMemoryStore.open(row),hash=location.hash,controller=new AbortController();
    const close=()=>d.close(),alive=()=>d.open&&hash===location.hash&&store.current()&&eligible(row);
    d.className='vm-dialog va-note';
    d.setAttribute('aria-labelledby',heading);
    d.innerHTML='<form><header><h2 id="'+heading+'">'+esc(title)+'</h2>'+
      '<button type="button" class="iconbtn" data-va="close" aria-label="关闭">'+icon('close')+'</button></header>'+
      '<div class="vm-scroll"></div><div class="vm-issue" role="alert"></div><footer></footer></form>';
    const at=s=>d.querySelector(s),form=at('form'),body=at('.vm-scroll'),footer=at('footer'),error=at('[role=alert]');
    let busy=false;
    const lock=v=>{busy=v;form.inert=v;form.setAttribute('aria-busy',String(v));};
    d.oncancel=e=>{if(busy)e.preventDefault();};
    d.addEventListener('click',e=>{if(e.target.closest('[data-va=close]')&&!busy)close();});
    d.addEventListener('close',()=>{
      window.removeEventListener('hashchange',close);
      signal?.removeEventListener('abort',close);
      controller.abort();d.remove();
    },{once:true});
    const onResume=fn=>document.addEventListener('visibilitychange',()=>{
      if(!document.hidden){if(!alive())close();else if(!busy)fn();}
    },{signal:controller.signal});
    window.addEventListener('hashchange',close);
    signal?.addEventListener('abort',close,{once:true});
    form.onsubmit=e=>e.preventDefault();
    document.body.append(d);d.showModal();
    return {d,body,footer,error,at,form,lock,alive,store,close,onResume,title:at('h2')};
  }

  function capture(row,q,signal,refresh){
    if(!writable(row)||!q||signal.aborted)return;
    const rawOpener=document.activeElement instanceof HTMLElement&&
      document.activeElement!==document.body&&document.activeElement!==document.documentElement?document.activeElement:null;
    const activeBtn=rawOpener?.closest?.('[data-vb=record]')||null;
    const slot=activeBtn?.closest?.('[data-vb-slot]')||rawOpener?.closest?.('[data-vb-slot]')||(()=>{
      const all=document.querySelectorAll('[data-vb-slot]');
      return all.length===1?all[0]:null;
    })();
    const soleRecord=()=>{
      if(!slot?.isConnected)return null;
      const hit=[...slot.querySelectorAll('[data-vb=record]')].filter(isFocusable);
      return hit.length===1?hit[0]:null;
    };
    const entry=activeBtn&&(!slot||slot.contains(activeBtn))?activeBtn:(slot?soleRecord():rawOpener);
    const host=(entry||slot)?.closest?.('dialog')||null;
    const originKey=q.key==null?'':String(q.key),startHash=location.hash;
    const hadBackToday=Boolean(slot?.querySelector('[data-vb=back-today]'));
    const startUser=ProjectSpace.userKey(),startVisit=ProjectSpace.visitKey();
    const ui=surface(row,'记决定与下一步',signal),{form,body,footer,error,store,at}=ui;
    const brief=ProjectBrief;
    let attempt=q.latestAttempt,question=brief.label(q),ticket=0,stale=false,recorded=false,handoff=false;
    let refreshSeq=0,refreshState='idle',inflight=null;
    function trackRefresh(){
      if(typeof refresh!=='function')return Promise.resolve(undefined);
      const seq=++refreshSeq;
      refreshState='pending';
      let p;
      try{p=Promise.resolve(refresh());}
      catch(err){p=Promise.reject(err);}
      const tracked=p.then(
        current=>{
          if(seq===refreshSeq){
            const key=current?.key==null?'':String(current.key);
            refreshState=originKey&&key===originKey?'same':'other';
          }
          return current;
        },
        err=>{
          if(seq===refreshSeq)refreshState='failed';
          throw err;
        }
      );
      inflight=tracked;
      tracked.catch(()=>{}).finally(()=>{if(inflight===tracked)inflight=null;});
      return tracked;
    }
    const stillHere=closingDialog=>location.hash===startHash&&!signal?.aborted&&store.current()&&eligible(row)&&
      !document.hidden&&(!host||host.open)&&!hasOtherDialog(closingDialog,host);
    const focusFree=closingDialog=>{
      const ae=document.activeElement;
      return !ae||ae===document.body||ae===document.documentElement||ae===host||
        (closingDialog&&closingDialog.contains(ae))||(entry&&ae===entry);
    };
    const findNotice=()=>slot?.isConnected?
      [...slot.querySelectorAll('.vb-stale-notice[tabindex="-1"]')].find(isFocusable)||null:null;
    function findTarget(){
      if(slot&&!slot.isConnected)return null;
      if(stale){
        const notice=findNotice();
        if(notice)return notice;
      }
      if(refreshState==='idle'){
        if(entry&&(!slot||slot.contains(entry))&&isFocusable(entry))return entry;
        return findNotice();
      }
      if(refreshState==='same')return soleRecord()||findNotice();
      return findNotice();
    }
    function applyReturn(){
      const target=findTarget();
      if(!target)return false;
      return focusEl(target,host?.querySelector('.vm-scroll')||null);
    }
    function restoreFocus(closingDialog){
      if(!stillHere(closingDialog)||!focusFree(closingDialog))return;
      const pending=inflight;
      if(!pending){
        applyReturn();
        return;
      }
      let moved=false;
      const watchCtrl=new AbortController(),ws=watchCtrl.signal;
      const cancel=()=>{moved=true;watchCtrl.abort();};
      document.addEventListener('focusin',cancel,{capture:true,signal:ws});
      document.addEventListener('pointerdown',cancel,{capture:true,signal:ws});
      window.addEventListener('hashchange',cancel,{signal:ws});
      signal?.addEventListener('abort',cancel,{once:true,signal:ws});
      const finish=p=>{
        p.catch(()=>{}).finally(()=>Promise.resolve().then(()=>{
          if(moved){watchCtrl.abort();return;}
          if(inflight&&inflight!==p){finish(inflight);return;}
          watchCtrl.abort();
          if(!stillHere(null)||!focusFree(null))return;
          applyReturn();
        }));
      };
      finish(pending);
    }
    ui.d.addEventListener('close',()=>{if(!handoff)restoreFocus(ui.d);},{once:true});
    body.innerHTML='<div class="va-context"></div>'+
      '<label>本次决定<textarea name="decision" maxlength="500" rows="2" placeholder="例如，先不放量，等线索口径核实"></textarea></label>'+
      '<div class="va-split" hidden><small></small>'+button('split','拆到下一步','v-link')+'</div>'+
      '<label>下一步<textarea name="action" maxlength="500" rows="2" placeholder="例如，满三个完整日后复核"></textarea></label>'+
      '<label class="va-notify" hidden><input type="checkbox" name="notify" checked><span>本题依据变化时提醒我一次'+
      '<small>数据补齐、核查状态变化或同一时段的组间高低反转时，在「需要关注」提醒。</small></span></label>'+
      '<section class="va-watch" hidden></section><small data-va-warning hidden></small><small>任选一项或两项。'+
      (demoMode?'仅在本机演练。':'项目管理员可见。')+'记录不会改变需求状态、SID 或流量。</small>';
    footer.innerHTML=button('close','取消')+button('retry','核对最新分析')+'<button type="submit" class="primary">确认记下</button>';
    const retry=at('[data-va=retry]'),save=at('[type=submit]'),watch=at('.va-watch'),context=at('.va-context');
    const decision=form.elements.decision,action=form.elements.action,split=at('.va-split'),move=at('[data-va=split]');
    const plan=ProjectReviews.plan(row,watch,()=>ui.alive()&&!recorded,signal);
    const warning=at('[data-va-warning]');
    let undo;
    const parts=()=>['decision','action'].map(kind=>({kind,text:form.elements[kind].value.trim()})).filter(p=>p.text);
    const proposal=()=>ProjectSense.reviewParts(decision.value,action.value);
    move.onclick=()=>{
      if(undo){
        decision.value=undo.originalDecision;action.value=undo.originalAction;undo=null;
      }else{
        const draft=proposal();
        if(!draft)return;
        undo={...draft,originalDecision:decision.value,originalAction:action.value};
        decision.value=draft.decision;action.value=draft.action;
      }
      update();
      if(split.hidden&&(!ui.d.contains(document.activeElement)||document.activeElement===ui.d))focusEl(decision,body);
    };
    function update(){
      const entries=parts();
      retry.hidden=!stale;save.disabled=stale||!entries.length;
      const rule=ProjectFocus.waitRule(action.value.trim());
      if(undo&&(decision.value!==undo.decision||action.value!==undo.action))undo=null;
      split.hidden=!undo&&(!q.reviewEnabled||!proposal());
      if(!split.hidden){
        split.querySelector('small').textContent=undo?'已拆分，确认后生效。':
          ProjectFocus.waitRule(proposal().action)?.manual?'发现多项条件。移到「下一步」可逐项核对，保留原句。':'发现复核约定。移到「下一步」才会按天提醒。';
        move.textContent=undo?'撤销拆分':'拆到下一步';
      }
      at('.va-notify').hidden=!q.reviewEnabled||!ProjectFocus.analysisWatch(entries);
      const disabled=!demoMode&&!q.reviewEnabled&&entries.length;
      const misplaced=q.reviewEnabled&&split.hidden&&!rule&&ProjectFocus.waits(decision.value);
      plan.update(disabled?[]:entries);
      warning.hidden=!disabled&&!misplaced&&!rule;
      warning.textContent=disabled?'当前账号未启用后台复核，仍可保存手记与分析依据。':
        misplaced?'目前仅保存文字。需要按天提醒时，请将复核条件单独写在「下一步」。':'按实验观测判断，本次分析不计入天数。';
    }
    function show(status,changed){
      const {measurement,checks}=brief.resultLine({question:{label:question},latestAttempt:attempt,status});
      const warning=checks.join('、')||attempt.limitations[0];
      context.innerHTML='<div class="vb-caption"><strong>'+esc(question)+'</strong>'+brief.tag(attempt,status)+'</div>'+
        '<small class="va-scope">'+esc(row.title+' · '+brief.header(attempt)+' · '+brief.summary(attempt))+'</small>'+
        (measurement?'<span class="va-number">'+esc(measurement)+'</span>':'')+
        (warning?'<small class="vb-check">'+esc(warning)+'</small>':'')+
        (changed?'<p class="vb-check">分析已更新，请核对新数据和保留的文字，再确认。</p>':'')+
        '<details class="vb-analysis" '+(changed?'open':'')+'><summary>核对本次分析</summary>'+brief.details(attempt,status,false)+'</details>';
    }
    show(q.status,false);update();
    form.oninput=update;
    async function recheck(){
      const turn=++ticket;
      retry.disabled=true;save.disabled=true;
      let ok=false;
      try{
        const latest=await brief.linked(row,attempt.id,true);
        if(!ui.alive()||turn!==ticket)return;
        const changed=latest.id!==attempt.id;
        if(changed&&latest.segment!==attempt.segment)throw Error();
        attempt=latest;question=latest.question?.label||question;stale=false;ok=true;
        error.textContent='';show(latest.status,changed);body.scrollTop=0;
      }catch{
        if(!ui.alive()||turn!==ticket)return;
        stale=true;context.replaceChildren();
        error.textContent='暂时无法核对此题。已保留文字，请重新核对项目与来源授权。';
      }finally{
        if(turn===ticket&&ui.alive()){
          retry.disabled=false;update();
          if(ok)focusEl(context.querySelector('summary')||(!save.disabled?save:decision),body);
          else if(!ui.d.contains(document.activeElement)||document.activeElement===ui.d)focusEl(retry,body);
        }
      }
    }
    retry.onclick=recheck;
    // The underlying question list reloads on tab resume. A modal, however,
    // must not silently replace the evidence the author had in view.
    ui.onResume(async()=>{
      if(recorded){void trackRefresh();return;}
      const turn=++ticket,expanded=!!context.querySelector('details[open]');
      const prev=document.activeElement,wasContext=context.contains(prev),wasSave=prev===save;
      stale=true;retry.disabled=true;context.textContent='正在核对本次分析…';update();
      const current=await trackRefresh();
      if(turn!==ticket||!ui.alive())return;
      retry.disabled=false;context.replaceChildren();
      if(current?.key===q.key&&current.latestAttempt.id===attempt.id){
        q=current;
        stale=false;error.textContent='';show(current.status,false);
        if(expanded)context.querySelector('details').open=true;
      }else error.textContent='分析或授权可能有变动，已保留文字。请核对最新分析后再确认。';
      update();
      const ae=document.activeElement;
      if(ae&&ui.d.contains(ae)&&ae!==ui.d&&!ae.disabled&&!ae.hidden){
        if(body.contains(ae))reveal(ae,body);
      }else if(stale){
        focusEl(retry,body);
      }else if(wasContext){
        focusEl(context.querySelector('summary')||decision,body);
      }else if(wasSave&&!save.disabled){
        focusEl(save,body);
      }else{
        focusEl(decision,body);
      }
    });
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!ui.alive()||!writable(row)||form.inert||save.disabled||stale)return;
      ui.lock(true);error.textContent='';
      try{
        const notify=!at('.va-notify').hidden,silent=notify&&!form.elements.notify.checked||
          !demoMode&&!q.reviewEnabled&&form.elements.decision.value.trim();
        const items=await store.save({op:'capture',analysisReceipt:attempt.id,parts:parts(),...plan.update(q.reviewEnabled?parts():[]),
          ...(silent?{watchChanges:false}:{})});
        if(!ui.alive())return;
        if(!items.length||items.some(n=>n.analysisReceipt!==attempt.id))throw Error('未收到完整回执，请重试。');
        recorded=true;form.oninput=null;form.onsubmit=e=>e.preventDefault();
        ui.title.textContent='已记入项目记忆';
        const action=items.find(n=>n.kind==='action');
        const rule=action&&ProjectFocus.waitRule(action.text);
        const followHint=action?.watchSilent?'仅保留原话，不设提醒':rule?.manual?esc(ProjectFocus.waitHint(rule,action.watchCheck)):action?.watchKey?'已关联复核条件。若另存为正式跟进，这条约定不再单独提醒。':
          '下一步已保存为线索。转为跟进后才会出现在任务列表。';
        body.innerHTML='<small>'+esc(row.title+' · '+question+' · '+brief.header(attempt))+'</small>'+
          items.map(n=>'<div class="va-entry">'+link(row,n)+'<p>'+esc(n.text)+'</p></div>').join('')+
          (action?'<small>'+followHint+'</small>':'')+
          (notify&&items.some(n=>n.kind==='decision'&&n.watchChanges!==false)?
            '<small>已关注这条决定的分析依据。'+(action?'转为正式跟进后不再单独提醒。':'')+'</small>':'');
        footer.innerHTML=button('close','完成')+button('week','加入周报',action?'outline':'primary')+
          (action?button('follow','转为跟进','primary'):'');
        at('[data-va=week]').onclick=()=>{handoff=true;ui.close();void week(row,items[0],restoreFocus);};
        if(action)at('[data-va=follow]').onclick=async()=>{
          ui.lock(true);
          let handed=false;
          try{
            const note=await ProjectMemoryFollow.verify(row,action);
            if(ui.alive()){
              handed=true;handoff=true;ui.close();
              ProjectMemoryFollow.draft(row,note,followReturn({
                rowId:row.id,originKey,receipt:note.analysisReceipt,
                startHash,startUser,startVisit,hadBackToday
              }));
            }
          }catch(err){if(ui.alive())error.textContent=err.message;}
          finally{
            ui.lock(false);
            if(!handed&&ui.alive())focusEl(footer.querySelector('[data-va=follow]')||footer.querySelector('[data-va=close]'),body);
          }
        };
        body.scrollTop=0;
        if(attempt.id!==q.latestAttempt.id)void trackRefresh();
      }catch(err){
        if(!ui.alive())return;
        stale=err.status===409||err.status===403||err.status===404;
        if(stale)context.replaceChildren();
        error.textContent=err instanceof TypeError?'未收到回执，原样重试不会重复保存。':err.message;
        update();
      }finally{
        ui.lock(false);
        if(ui.alive()){
          if(recorded)focusEl(footer.querySelector('[data-va=close]')||footer.querySelector('button'),body);
          else if(stale)focusEl(retry,body);
          else focusEl(!save.disabled?save:decision,body);
        }
      }
    };
    focusEl(decision,body);
  }

  // Load the precise journal edition and the precise receipt. Never fall back
  // to the current question if the app has been revoked or this source is gone.
  async function inspect(row,ref,pin,signal,acknowledge){
    const opener=document.activeElement instanceof HTMLElement?document.activeElement:null,startHash=location.hash;
    const host=opener?.closest?.('dialog')||null;
    const ui=surface(row,'记录时的分析',signal),{store,body,footer,error}=ui;
    ui.d.addEventListener('close',()=>{
      if(location.hash!==startHash||signal?.aborted||!store.current()||!eligible(row)||
        document.hidden||(host&&!host.open)||hasOtherDialog(ui.d,host))return;
      const ae=document.activeElement;
      if(ae&&ae!==document.body&&ae!==document.documentElement&&ae!==host&&!ui.d.contains(ae)&&ae!==opener)return;
      const target=isFocusable(opener)?opener:!pin?
        [...document.querySelectorAll('[data-record][data-memory-version] .va-source [data-va=proof]')].find(b=>{
          const card=b.closest('[data-record]');
          return card?.dataset.record===ref.id&&Number(card?.dataset.memoryVersion)===ref.version&&isFocusable(b);
        }):null;
      if(target)focusEl(target,host?.querySelector('.vm-scroll')||null);
    },{once:true});
    // A later receipt must not acquire the “reviewed” label. Open the exact
    // receipt that was read, and collapse duplicate tabs when it is the trigger.
    const seen=pin?.reviewedReceipt,separate=seen&&seen!==pin.comparison.latest.id;
    const intermediate=!!pin?.intermediate,source=intermediate?'中间结果':'触发时';
    let turn=0,newer=!seen&&pin?.newer,mode=separate?'reviewed':pin?(newer&&!intermediate?'latest':'trigger'):'original';
    function switchTo(target,prefer){mode=target;void load(prefer||target);}
    async function load(prefer=''){
      const ticket=++turn,latest=mode==='latest',trigger=mode==='trigger',reviewed=mode==='reviewed';
      const inContent=body.contains(document.activeElement)||footer.contains(document.activeElement);
      const lostBefore=!ui.d.contains(document.activeElement)||ui.d===document.activeElement;
      const shouldFocus=Boolean(prefer)||inContent||lostBefore;
      ui.title.textContent=reviewed?'核对时的分析':trigger?(intermediate?'同一范围的中间结果':'提醒触发时的分析'):latest?'本题最新分析':'记录时的分析';
      footer.innerHTML=button('close','关闭');
      body.textContent='正在核对手记和分析来源…';error.textContent='';
      const restoreInspect=failed=>{
        if(!shouldFocus)return;
        const ae=document.activeElement;
        if(ae&&ui.d.contains(ae)&&ae!==ui.d)return;
        let target=null;
        if(failed){
          target=(prefer==='original'&&ui.at('[data-va=original]'))||ui.at('[data-va=retry]')||
            footer.querySelector('[data-va=close]')||ui.at('[data-va=close]');
        }else{
          if(prefer==='alternate')target=ui.at('[data-va=alternate]');
          else if(prefer==='ack')target=ui.at('[data-va=ack]')||body.querySelector('.va-versions [data-va="'+mode+'"]');
          else if(prefer)target=body.querySelector('.va-versions [data-va="'+prefer+'"]')||ui.at('[data-va=alternate]');
          target=target||ui.at('[data-va=alternate]')||body.querySelector('.va-versions [data-va="'+mode+'"]')||
            ui.at('[data-va=ack]')||footer.querySelector('[data-va=close]')||ui.at('[data-va=close]');
        }
        focusEl(target,body);
      };
      try{
        const page=await store.load({history:ref.id,revision:ref.version}),n=page.items[0];
        if(!ui.alive()||ticket!==turn)return;
        if(!n?.analysisReceipt||n.id!==ref.id||n.version!==ref.version||n.personal||n.state==='withdrawn'||
          page.personal||page.version!==store.expected)throw Error();
        if(pin&&(pin.comparison.original.id!==n.analysisReceipt||n.kind!=='decision'||page.edition?.latest!==n.version))throw Error();
        const a=await ProjectBrief.linked(row,reviewed?seen:trigger?pin.comparison.latest.id:n.analysisReceipt,latest);
        if(!ui.alive()||ticket!==turn)return;
        if(n.segment!==a.segment||pin&&a.historical)throw Error();
        const revised=page.edition?.latest!==n.version&&page.edition?.latest;
        let comparison=trigger?pin.comparison:null;
        if(latest&&!demoMode&&!revised&&n.kind==='decision'){
          comparison=await ProjectBrief.compareDecision(row,n).catch(()=>null);
          if(!ui.alive()||ticket!==turn)return;
          if(comparison&&comparison.latest.id!==a.id)throw Error();
        }
        const acknowledged=!!seen&&seen===a.id;
        if(acknowledged||trigger&&!seen)newer=!a.currentAttempt;
        if(!pin&&!a.historical&&(latest||!a.currentAttempt)){
          footer.insertAdjacentHTML('afterbegin',button('alternate',latest?'回看记录时的分析':'查看本题最新分析'));
          ui.at('[data-va=alternate]').onclick=()=>switchTo(latest?'original':'latest','alternate');
        }
        body.innerHTML=(revised?'<p class="vb-check">这条手记'+(page.edition.state==='withdrawn'?'已撤回':'已更新到 v'+revised)+'。以下仅供回看。</p>':'')+
          '<div class="va-entry"><b>'+esc((n.kind==='decision'?'决定':'下一步')+' · v'+n.version)+'</b>'+
          '<p>'+esc(n.text)+'</p></div><div class="vb-analysis"><h3>'+esc(a.question?.label||a.skill.id)+'</h3>'+
          (acknowledged?'<p class="va-checked">你于 '+esc(new Date(Date.parse(pin.handledAt)+28800000).toISOString().slice(0,16).replace('T',' '))+
            '（北京时间）核对了这一版。'+(a.currentAttempt?'':'此后又有更新。')+'</p>':
            trigger&&intermediate?'<p class="vb-check">同一范围曾出现变化。请切换到「最新分析」核对当前结果。</p>':
            latest&&intermediate?'<p class="vb-check">以下为最新结果。期间的变化可在「中间结果」回看。</p>':
            trigger?(!a.currentAttempt?'<p class="vb-check">触发后又有更新，请核对最新分析。</p>':''):
            latest?'<p class="vb-check">'+(pin?'触发后又有更新，以下为最新分析。':'当前显示最新分析，原引用不变。')+'</p>':
            !a.historical&&!a.currentAttempt?'<p class="vb-check">本题已有更新。此处保留记录时的结果。</p>':'')+
          (comparison?ProjectReviews.decisionCard(comparison,trigger?source:'最新',true,latest&&intermediate):
            latest&&!demoMode&&!revised&&n.kind==='decision'?'<p class="vb-check">暂时无法核对两次分析的口径，请查阅原记录。</p>':'')+
          ProjectBrief.details(a,a.status,true)+'</div>';
        if(pin){
          const nav=document.createElement('div');
          nav.className='va-versions';nav.setAttribute('role','group');nav.setAttribute('aria-label','切换分析版本');
          for(const [value,label] of Object.entries({original:'记录时',trigger:source,reviewed:'核对时',latest:'最新分析'})){
            if(value==='latest'&&!newer||value==='reviewed'&&!separate)continue;
            nav.insertAdjacentHTML('beforeend',button(value,label));
            const b=nav.lastElementChild;
            b.setAttribute('aria-pressed',String(value===mode));
            b.onclick=()=>{if(value!==mode)switchTo(value,value);};
          }
          body.prepend(nav);
          if(a.currentAttempt&&comparison&&acknowledge){
            footer.insertAdjacentHTML('afterbegin','<small>仅更新我的提醒，保留原决定。</small>');
            footer.insertAdjacentHTML('beforeend',button('ack','标为已核对','primary'));
            ui.at('[data-va=ack]').onclick=async()=>{
              if(!ui.alive()||ticket!==turn)return;
              ui.lock(true);
              try{await acknowledge(a.id);ui.close();}
              catch{
                ui.lock(false);
                if(ui.alive()){
                  newer=true;mode='latest';await load('ack');
                  if(ui.alive())error.textContent='未标记为已核对。提醒或依据可能已更新，请确认最新状态。';
                }
              }
            };
          }
        }
        body.scrollTop=0;
        restoreInspect(false);
      }catch{
        if(ui.alive()&&turn===ticket){
          body.innerHTML='<p>'+(latest?'本题最新回传暂不可用。请核对当前分段与来源授权。':'原始回执暂不可用。请核对项目与来源授权，或刷新后重试。')+'</p>'+
            button('retry','重新读取')+(latest?button('original','回看记录时的分析'):'');
          ui.at('[data-va=retry]').onclick=()=>void load('retry');
          if(latest)ui.at('[data-va=original]').onclick=()=>switchTo('original','alternate');
          restoreInspect(true);
        }
      }
    }
    ui.onResume(()=>void load());await load();
  }

  // The weekly report is shared and automatically archived. Preview the
  // exact user-authored wording first. Do not publish the adapter's payload.
  async function week(row,ref,onCancel){
    if(!writable(row))return;
    const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const fallback=onCancel||returnToSource(opener,row,ref,'week');
    const ui=surface(row,'加入本周周报'),{store,body,form,footer,error}=ui;
    let navigated=false;
    ui.d.addEventListener('close',()=>{if(!navigated)fallback(ui.d);},{once:true});
    const today=reportToday(),period=workPeriod('week',today),week=period.start,key=weekScratchKey(row.id,week);
    const go=()=>{navigated=true;ui.close();openWeekForDemand(row,today);};
    function visit(message){
      body.innerHTML='<p>'+esc(message)+'</p>';
      footer.innerHTML=button('close','关闭')+button('visit','查看周报','primary');
      ui.at('[data-va=visit]').onclick=go;
    }
    body.textContent='正在核对记录和周报…';
    try{
      const notes=await store.companions(ref.id,ref.version);
      if(!ui.alive())return;
      const anchor=notes.find(n=>n.id===ref.id&&n.version===ref.version);
      if(!anchor?.analysisReceipt||anchor.segment!==activeSegment(row).number)throw Error('记录属于其他实验段，请在项目记忆核对原段。');
      const old=readWeekNote(row,week),base=JSON.stringify(old);
      if(readWeekScratch(key))return visit('这条需求还有未保存的周报草稿。请先在周报里保存或撤销草稿，再添加记录。');
      const links=old?.analysisLinks||[];
      const fresh=notes.filter(n=>n.state==='open'&&!n.personal&&n.analysisReceipt===anchor.analysisReceipt&&
        ['action','decision'].includes(n.kind)&&!links.some(l=>l.id===n.id&&l.version===n.version));
      if(!fresh.length)return visit('这次确认的记录已纳入本周周报。');
      // Only the exact version that created the task can inherit its status.
      // A newer version of the action may still require work. Never publish
      // the task's (possibly private) update text or revive a completed task.
      function completion(n){
        if(n.kind!=='action')return '';
        const task=ProjectMemoryFollow.linked(row,n);
        return task?.status==='已处理'&&task.sourceMemory.version===n.version?task.id:'';
      }
      const completed=new Map(fresh.map(n=>[n,completion(n)]));
      const section=n=>completed.get(n)?'decision':n.kind;
      const format=n=>section(n)==='decision'?'本周判断':'下一步';
      const wording=n=>completed.get(n)?'跟进已处理 · 原待办「'+n.text+'」':n.text;
      const revised=n=>links.some(l=>l.id===n.id&&l.version!==n.version);
      const judgment=old?.judgment||'',nextStep=old?.nextStep||'';
      body.innerHTML='<small>'+esc(row.title+' · '+reportDateRange(week,period.end)+' · 第 '+anchor.segment+' 段')+'</small>'+
        ((judgment||nextStep)?'<div class="va-entry"><b>保留原有内容</b><p>'+esc([judgment,nextStep].filter(Boolean).join('\n'))+'</p></div>':'')+
        '<b>选择追加到周报的记录</b>'+fresh.map((n,i)=>'<label class="va-pick"><input type="checkbox" '+(revised(n)?'':'checked')+' value="'+i+'">'+
          '<span>'+format(n)+' · v'+n.version+(revised(n)?'<small>　已有旧版，勾选会追加新版，原文保留。</small>':'')+
          '<p>'+esc(wording(n))+'</p></span></label>').join('')+
        '<small>周报和历史版本会保留勾选的文字与手记链接。原始分析仍需授权查看，不会自动复制数值或推断。'+
        (old?.hidden?'确认后该需求会恢复在本周周报中。':'')+'</small>';
      footer.innerHTML=button('close','取消')+'<button class="primary" type="submit">确认加入周报</button>';
      const selected=()=>[...body.querySelectorAll('input:checked')].map(el=>fresh[Number(el.value)]);
      const save=ui.at('[type=submit]');
      function preview(){
        const chosen=selected();
        const append=(field,kind)=>[field,...chosen.filter(n=>section(n)===kind&&
          !('\n'+field+'\n').includes('\n'+wording(n)+'\n')).map(wording)].filter(Boolean).join('\n');
        const note={judgment:append(judgment,'decision'),nextStep:append(nextStep,'action'),hidden:false,pinned:!!old?.pinned,
          analysisLinks:[...links,...chosen.map(({id,version,kind})=>({id,version,kind}))]};
        error.textContent=note.analysisLinks.length>12?'每个需求每周最多关联 12 条分析手记。':
          note.judgment.length>2000||note.nextStep.length>2000?'追加后超过 2000 字，请先精简周报或减少勾选项。':'';
        save.disabled=!chosen.length||!!error.textContent;
        return note;
      }
      form.onchange=preview;preview();
      form.onsubmit=async e=>{
        e.preventDefault();
        if(form.inert||save.disabled||!ui.alive())return;
        const note=preview(),picked=selected();
        if(save.disabled)return;
        ui.lock(true);
        try{
          const current=await store.companions(ref.id,ref.version);
          if(!ui.alive())return;
          if(!picked.every(n=>current.some(c=>c.id===n.id&&c.version===n.version&&c.analysisReceipt===n.analysisReceipt&&c.text===n.text)))
            throw Error('手记已变化，请重新选择。');
          if(picked.some(n=>completion(n)!==completed.get(n)))throw Error('跟进状态已变化，请重新选择。');
          if(workPeriod('week',reportToday()).start!==week||readWeekScratch(key))throw Error('周报或日期已变化，请重新核对。');
          await persistWeekNote(row.id,week,base,note);
          if(!ui.d.open||store.key!==ProjectSpace.userKey())return;
          go();
        }catch(err){
          if(ui.d.open)error.textContent=err.message||'暂未保存，请重试。';
        }finally{
          ui.lock(false);
          if(ui.d.open)focusEl(!save.disabled?save:footer.querySelector('[data-va=close]')||ui.at('[data-va=close]'),body);
        }
      };
    }catch(err){if(ui.alive())error.textContent=err.message;}
  }
  const tools=(row,n,history)=>!eligible(row)?'':'<div class="va-source" data-va-row="'+row.id+'">'+
    button('proof','查看当时分析','v-link')+
    (!history&&row.state==='实验中'&&n.segment===activeSegment(row).number?button('week','加入周报','v-link'):'')+'</div>';
  document.addEventListener('click',e=>{
    const btn=e.target.closest?.('.va-source [data-va]');
    if(!btn||!projectFeedback()||document.hidden)return;
    const row=rows.find(r=>r.id===Number(btn.closest('[data-va-row]').dataset.vaRow));
    const card=btn.closest('[data-record]'),ref={id:card?.dataset.record,version:Number(card?.dataset.memoryVersion)};
    if(!eligible(row)||!FlowMemory.validId(ref.id)||!Number.isSafeInteger(ref.version))return;
    if(btn.dataset.va==='proof')void inspect(row,ref);
    if(btn.dataset.va==='week')void week(row,ref,returnToSource(btn,row,ref,'week'));
  });
  return {capture,tools,inspect};
})();
