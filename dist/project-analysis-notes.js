'use strict';
// Only words confirmed by a person enter the journal. A link to an immutable
// receipt is not permission to read it, and the weekly note gets only note IDs.
globalThis.ProjectAnalysisNotes=(()=>{
  const button=(op,label,cls='outline')=>'<button type="button" class="'+cls+'" data-va="'+op+'">'+esc(label)+'</button>';
  const link=(row,n)=>'<a class="v-link" href="'+esc(ProjectSpace.path(row,'memory',n.id,n.version))+'">'+
    (n.kind==='decision'?'决定':'下一步')+' · v'+n.version+'</a>';
  const eligible=row=>ProjectBrief.eligible(row)&&rows.includes(row);
  const writable=row=>eligible(row)&&row.state==='实验中';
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
    const ui=surface(row,'记决定与下一步',signal),{form,body,footer,error,store,at}=ui;
    const brief=ProjectBrief;
    let attempt=q.latestAttempt,question=brief.label(q),ticket=0,stale=false,recorded=false;
    body.innerHTML='<div class="va-context"></div>'+
      '<label>本次决定<textarea name="decision" maxlength="500" rows="2" placeholder="例如，先不放量，等线索口径核实"></textarea></label>'+
      '<label>下一步<textarea name="action" maxlength="500" rows="2" placeholder="例如，满三个完整日后复核"></textarea></label>'+
      '<small class="va-watch" hidden></small><small>任选一项或两项。'+
      (demoMode?'仅在本机演练。':'项目管理员可见。')+'记录不会改变需求状态、SID 或流量。</small>';
    footer.innerHTML=button('close','取消')+button('retry','核对最新分析')+'<button type="submit" class="primary">确认记下</button>';
    const retry=at('[data-va=retry]'),save=at('[type=submit]'),watch=at('.va-watch'),context=at('.va-context');
    const parts=()=>['decision','action'].map(kind=>({kind,text:form.elements[kind].value.trim()})).filter(p=>p.text);
    function update(){
      retry.hidden=!stale;save.disabled=stale||!parts().length;
      const rule=ProjectFocus.waitRule(form.elements.action.value.trim());
      watch.hidden=!rule;
      if(rule)watch.textContent=ProjectFocus.waitHint(rule)+(rule.manual?'':'。按实验观测判断，本次分析不计入天数。');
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
      try{
        const latest=await brief.linked(row,attempt.id,true);
        if(!ui.alive()||turn!==ticket)return;
        const changed=latest.id!==attempt.id;
        if(changed&&latest.segment!==attempt.segment)throw Error();
        attempt=latest;question=latest.question?.label||question;stale=false;
        error.textContent='';show(latest.status,changed);body.scrollTop=0;
      }catch{
        if(!ui.alive()||turn!==ticket)return;
        stale=true;context.replaceChildren();
        error.textContent='暂时无法核对此题。已保留文字，请重新核对项目与来源授权。';
      }finally{if(turn===ticket){retry.disabled=false;update();}}
    }
    retry.onclick=recheck;
    // The underlying question list reloads on tab resume. A modal, however,
    // must not silently replace the evidence the author had in view.
    ui.onResume(async()=>{
      if(recorded)return;
      const turn=++ticket,expanded=!!context.querySelector('details[open]');
      stale=true;retry.disabled=true;context.textContent='正在核对本次分析…';update();
      const current=await refresh();
      if(turn!==ticket||!ui.alive())return;
      retry.disabled=false;context.replaceChildren();
      if(current?.key===q.key&&current.latestAttempt.id===attempt.id){
        stale=false;error.textContent='';show(current.status,false);
        if(expanded)context.querySelector('details').open=true;
      }else error.textContent='分析或授权可能有变动，已保留文字。请核对最新分析后再确认。';
      update();
    });
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!ui.alive()||!writable(row)||form.inert||save.disabled||stale)return;
      ui.lock(true);error.textContent='';
      try{
        const items=await store.save({op:'capture',analysisReceipt:attempt.id,parts:parts()});
        if(!ui.alive())return;
        if(!items.length||items.some(n=>n.analysisReceipt!==attempt.id))throw Error('未收到完整回执，请重试。');
        recorded=true;form.oninput=null;form.onsubmit=e=>e.preventDefault();
        ui.title.textContent='已记入项目记忆';
        const action=items.find(n=>n.kind==='action');
        const followHint=action?.watchKey?'已关联复核条件。若另存为正式跟进，这条约定不再单独提醒。':
          '下一步已保存为线索。转为跟进后才会出现在任务列表。';
        body.innerHTML='<small>'+esc(row.title+' · '+question+' · '+brief.header(attempt))+'</small>'+
          items.map(n=>'<div class="va-entry">'+link(row,n)+'<p>'+esc(n.text)+'</p></div>').join('')+
          (action?'<small>'+followHint+'</small>':'');
        footer.innerHTML=button('close','完成')+button('week','加入周报',action?'outline':'primary')+
          (action?button('follow','转为跟进','primary'):'');
        at('[data-va=week]').onclick=()=>{ui.close();void week(row,items[0]);};
        if(action)at('[data-va=follow]').onclick=async()=>{
          ui.lock(true);
          try{
            const note=await ProjectMemoryFollow.verify(row,action);
            if(ui.alive()){ui.close();ProjectMemoryFollow.draft(row,note);}
          }catch(err){if(ui.alive())error.textContent=err.message;}
          finally{ui.lock(false);}
        };
        body.scrollTop=0;
        if(attempt.id!==q.latestAttempt.id)void refresh();
      }catch(err){
        if(!ui.alive())return;
        stale=err.status===409||err.status===403||err.status===404;
        if(stale)context.replaceChildren();
        error.textContent=err instanceof TypeError?'未收到回执，原样重试不会重复保存。':err.message;
        update();
      }finally{ui.lock(false);}
    };
    form.elements.decision.focus({preventScroll:true});
  }

  // Load the precise journal edition and the precise receipt. Never fall back
  // to the current question if the app has been revoked or this source is gone.
  async function inspect(row,ref){
    const ui=surface(row,'记录时的分析'),{store,body,footer,error}=ui;
    let turn=0,latest=false;
    async function load(){
      const ticket=++turn;
      ui.title.textContent=latest?'本题最新分析':'记录时的分析';
      footer.innerHTML=button('close','关闭');
      body.textContent='正在核对手记和分析来源…';error.textContent='';
      try{
        const page=await store.load({history:ref.id,revision:ref.version}),n=page.items[0];
        if(!ui.alive()||ticket!==turn)return;
        if(!n?.analysisReceipt||n.id!==ref.id||n.version!==ref.version||n.personal||n.state==='withdrawn'||
          page.personal||page.version!==store.expected)throw Error();
        const a=await ProjectBrief.linked(row,n.analysisReceipt,latest);
        if(!ui.alive()||ticket!==turn)return;
        if(n.segment!==a.segment)throw Error();
        const revised=page.edition?.latest!==n.version&&page.edition?.latest;
        if(!a.historical&&(latest||!a.currentAttempt)){
          footer.insertAdjacentHTML('afterbegin',button('alternate',latest?'回看记录时的分析':'查看本题最新分析'));
          ui.at('[data-va=alternate]').onclick=()=>{latest=!latest;void load();};
        }
        body.innerHTML=(revised?'<p class="vb-check">这条手记'+(page.edition.state==='withdrawn'?'已撤回':'已更新到 v'+revised)+'。以下仅供回看。</p>':'')+
          '<div class="va-entry"><b>'+esc((n.kind==='decision'?'决定':'下一步')+' · v'+n.version)+'</b>'+
          '<p>'+esc(n.text)+'</p></div><div class="vb-analysis"><h3>'+esc(a.question?.label||a.skill.id)+'</h3>'+
          (latest?'<p class="vb-check">正在核对同一问题的最新回传。日期和口径可能不同，原引用不变。</p>':
            !a.historical&&!a.currentAttempt?'<p class="vb-check">本题已有更新。此处保留记录时的结果。</p>':'')+
          ProjectBrief.details(a,a.status,true)+'</div>';
        body.scrollTop=0;
      }catch{
        if(ui.alive()&&turn===ticket){
          body.innerHTML='<p>'+(latest?'本题最新回传暂不可用。请核对当前分段与来源授权。':'原始回执暂不可用。请核对项目与来源授权，或刷新后重试。')+'</p>'+
            button('retry','重新读取')+(latest?button('original','回看记录时的分析'):'');
          ui.at('[data-va=retry]').onclick=load;
          if(latest)ui.at('[data-va=original]').onclick=()=>{latest=false;void load();};
        }
      }
    }
    ui.onResume(()=>void load());await load();
  }

  // The weekly report is shared and automatically archived. Preview the
  // exact user-authored wording first. Do not publish the adapter's payload.
  async function week(row,ref){
    if(!writable(row))return;
    const ui=surface(row,'加入本周周报'),{store,body,form,footer,error}=ui;
    const today=reportToday(),period=workPeriod('week',today),week=period.start,key=weekScratchKey(row.id,week);
    const go=()=>{ui.close();openWeekForDemand(row,today);};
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
      const format=n=>n.kind==='decision'?'本周判断':'下一步';
      const revised=n=>links.some(l=>l.id===n.id&&l.version!==n.version);
      const judgment=old?.judgment||'',nextStep=old?.nextStep||'';
      body.innerHTML='<small>'+esc(row.title+' · '+reportDateRange(week,period.end)+' · 第 '+anchor.segment+' 段')+'</small>'+
        ((judgment||nextStep)?'<div class="va-entry"><b>保留原有内容</b><p>'+esc([judgment,nextStep].filter(Boolean).join('\n'))+'</p></div>':'')+
        '<b>选择追加到周报的记录</b>'+fresh.map((n,i)=>'<label class="va-pick"><input type="checkbox" '+(revised(n)?'':'checked')+' value="'+i+'">'+
          '<span>'+format(n)+' · v'+n.version+(revised(n)?'<small>　已有旧版，勾选会追加新版，原文保留。</small>':'')+
          '<p>'+esc(n.text)+'</p></span></label>').join('')+
        '<small>周报和历史版本会保留勾选的文字与手记链接。原始分析仍需授权查看，不会自动复制数值或推断。'+
        (old?.hidden?'确认后该需求会恢复在本周周报中。':'')+'</small>';
      footer.innerHTML=button('close','取消')+'<button class="primary" type="submit">确认加入周报</button>';
      const selected=()=>[...body.querySelectorAll('input:checked')].map(el=>fresh[Number(el.value)]);
      const save=ui.at('[type=submit]');
      function preview(){
        const chosen=selected();
        const append=(field,kind)=>[field,...chosen.filter(n=>n.kind===kind&&
          !('\n'+field+'\n').includes('\n'+n.text+'\n')).map(n=>n.text)].filter(Boolean).join('\n');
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
          if(workPeriod('week',reportToday()).start!==week||readWeekScratch(key))throw Error('周报或日期已变化，请重新核对。');
          await persistWeekNote(row.id,week,base,note);
          if(!ui.d.open||store.key!==ProjectSpace.userKey())return;
          go();
        }catch(err){
          if(ui.d.open)error.textContent=err.message||'暂未保存，请重试。';
        }finally{ui.lock(false);}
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
    if(btn.dataset.va==='week')void week(row,ref);
  });
  return {capture,tools};
})();
