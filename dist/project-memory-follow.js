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
  // A correction is not consent to change a draft. Preview the latest shared
  // version and let the reviewer explicitly change the reference. Never
  // re-link a task that has already been saved.
  function attach(form,row,ref,kind,afterSave){
    const host=form.querySelector('[data-recheck-source]'),alert=form.querySelector('[role=alert]');
    const title=form.querySelector('[data-source-title]'),text=form.elements.namedItem('text');
    const submit=form.querySelector('[type=submit]');
    const account=ProjectSpace.userKey();
    let turn=0;
    if(afterSave)form.afterMemoryFollowSave=afterSave;
    form.memoryActive=()=>form.isConnected&&form.closest('dialog')?.open&&projectFeedback()&&
      eligible(row)&&ProjectSpace.userKey()===account&&form.elements.demandId.value===String(row.id);
    function show(source,hint){
      form.sourceMemory={id:source.id,version:source.version};
      if(Object.hasOwn(source,'analysisReceipt'))afterSave?.syncReceipt?.(source.analysisReceipt);
      title.textContent='项目记忆 · v'+source.version+' · '+(source.kind==='hypothesis'?'待验证，保存跟进不会确认假设':hint);
    }
    show({...ref,kind},kind==='action'?'请核对人名和日期，未确认项已留空':'已带入原文，可改为行动项');
    const initial={owner:form.elements.owner?.value,dueDate:form.elements.dueDate?.value};
    const inspect=form.inspectMemory=async(conflict=false)=>{
      const ticket=++turn,current=()=>ticket===turn&&form.memoryActive();
      if(!current())return;
      host.hidden=false;
      host.textContent='正在核对手记…';
      if(conflict)host.scrollIntoView({block:'nearest'});
      try{
        const n=await head(row,form.sourceMemory);
        if(!current())return;
        if(n.state!=='open'){
          submit.disabled=true;host.hidden=true;host.replaceChildren();
          alert.textContent=(n.state==='withdrawn'?'手记已撤回':n.state==='resolved'?'阻塞已解决':'假设已复核')+'，无法再从这条手记创建跟进。已保留填写的内容。';
          alert.scrollIntoView({block:'nearest'});
          return;
        }
        const newer=n.version!==form.sourceMemory.version;
        submit.disabled=newer;
        if(newer)alert.textContent='';
        host.innerHTML='<b>'+esc((newer?'手记有更新，请先核对。':'')+'最新 v'+n.version+' · '+FlowMemory.kinds[n.kind]+' · '+activityTime(n.at))+'</b>'+
          '<p>'+esc(n.text)+'</p>'+(newer?'<div><button type="button" class="outline" data-source-use="keep">保留我的文字，关联 v'+n.version+'</button>'+
            '<button type="button" class="v-link" data-source-use="replace">用 v'+n.version+' 原文重填</button></div>':'');
        for(const b of host.querySelectorAll('button'))b.onclick=async()=>{
          if(!current()||form.inert||b.disabled)return;
          const before=text.value;
          const controls=host.querySelectorAll('button');
          for(const action of controls)action.disabled=true;
          try{
            // A second correction can arrive during comparison.
            const checked=await verify(row,n);
            if(!current()||form.inert)return;
            if(b.dataset.sourceUse==='replace'){
              if(before!==text.value){alert.textContent='跟进文字刚有编辑，已保留。请再确认一次。';return;}
              text.value=wording(checked);
              if(kind==='action'||checked.kind==='action'){
                const defaults=ProjectSense.followDefaults(checked,assignmentPeople(),reportToday());
                for(const k of ['owner','dueDate'])if(form.elements[k]?.value===initial[k]){
                  form.elements[k].value=defaults[k];initial[k]=defaults[k];
                }
              }
            }
            show(checked,b.dataset.sourceUse==='replace'?'已带入最新原文':'已保留跟进文字，请核对后保存');
            submit.disabled=false;alert.textContent='';host.hidden=true;host.replaceChildren();
            text.focus({preventScroll:true});turn++;
          }catch(e){
            if(!current())return;
            alert.textContent=e.message;
            if(e.code==='MEMORY_SOURCE_CHANGED')void inspect(true);
          }finally{for(const action of controls)action.disabled=false;}
        };
      }catch{
        if(current())host.textContent='暂时无法核对。已保留本次编辑，可重新读取手记。';
      }
    };
    form.querySelector('[data-source-read]').onclick=()=>void inspect();
  }
  // Reconcile the action separately from the original note. A result can
  // inform the reviewer, but its text never silently enters task history.
  function review(form,row,task,immediate){
    const read=form.querySelector('[data-check-review]'),host=form.querySelector('[data-recheck-source]');
    const account=ProjectSpace.userKey(),status=form.elements.namedItem('status');
    const alert=form.querySelector('[role=alert]');
    let ticket=0,before=task.status;
    const live=form.memoryActive=()=>form.isConnected&&form.closest('dialog')?.open&&projectFeedback()&&
      eligible(row)&&account===ProjectSpace.userKey()&&form.elements.demandId.value===String(row.id)&&
      feedbackRecords().some(f=>f.id===task.id&&f.demandId===row.id&&f.updatedAt===task.updatedAt);
    const reset=()=>{
      if(!form.feedbackReview)return;
      delete form.feedbackReview;
      read.disabled=false;
      if(status.value==='已处理')status.value=before;
    };
    form.checkReview=async()=>{
      const expected=form.feedbackReview,n=await head(row,task.sourceMemory);
      if(!live()||!expected||n.version!==expected.version||n.state!==expected.state||
          !ProjectFocus.awaiting(n,task))throw changed();
    };
    const inspect=form.inspectMemory=async conflict=>{
      const turn=++ticket;
      reset();host.hidden=false;read.textContent='重新读取';
      const hint=conflict?'<div class="v-recheck-warning">保存前手记有变化，跟进尚未保存。已保留你的文字。</div>':'';
      host.innerHTML=hint+'正在核对手记…';
      if(conflict)host.scrollIntoView({block:'nearest'});
      try{
        const n=await head(row,task.sourceMemory);
        if(turn!==ticket)return;
        if(!live()){host.textContent='项目已变化，请重新进入项目。';return;}
        if(n.state==='withdrawn'){
          host.innerHTML=hint+'原手记已撤回。跟进记录保留，可独立更新。';return;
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
          read.disabled=chosen;
          host.innerHTML=(chosen?'':hint)+evidence+'<div><span>'+message+'</span>'+
            (ready&&(chosen||status.value!=='已处理')?'<button class="outline" type="button" data-use-review>'+
              (chosen?'撤销选择':'选为已处理')+'</button>':'')+'</div>';
          const use=host.querySelector('[data-use-review]');
          if(use)use.onclick=()=>{
            if(!live()||turn!==ticket||form.inert||!use.isConnected)return;
            if(chosen)reset();
            else{
              before=status.value;
              form.feedbackReview={version:n.version,state:n.state};
              status.value='已处理';
            }
            status.dispatchEvent(new Event('input',{bubbles:true}));
            alert.textContent='';
            paint();
            host.querySelector('button')?.focus({preventScroll:true});
          };
        }
        status.onchange=()=>{
          if(turn!==ticket||!live())return;
          reset();paint();
        };
        paint();
      }catch{
        if(turn===ticket)host.innerHTML=hint+'手记暂不可用，可重试或单独填写进展。';
      }
    };
    read.onclick=()=>void inspect(false);
    if(immediate){read.focus({preventScroll:true});void inspect(false);}
  }
  return {eligible,linked,path,label,verify,draft,attach,review,reviewButton,openReview,key};
})();
