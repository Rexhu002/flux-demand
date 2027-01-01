'use strict';
// One review for a single turn. Never create tasks, share a draft or send
// unconfirmed text to a model. Existing notes, feedback and history stay separate.
globalThis.ProjectCapture=(()=>{
  async function review({row,store,parts,active,signal,chat=false}){
    if(!active()||!store.current())return;
    const dialog=document.createElement('dialog');
    const label='vc-'+activityUuid();
    dialog.className='vm-dialog vc-review';
    dialog.setAttribute('aria-labelledby',label);
    const stage=hasLinkedExperiment(row)?activeSegment(row).number:null;
    const opts=kind=>Object.entries(FlowMemory.kinds).map(([k,v])=>
      '<option value="'+k+'" '+(kind===k?'selected':'')+'>'+esc(v)+'</option>').join('');
    const intro=[row.title,stage?'第 '+stage+' 段':'',row.visibility==='private'?'仅自己可见':demoMode?'仅本机演练':'项目管理员可见'].filter(Boolean).join(' · ');
    dialog.innerHTML='<form><header><h2 id="'+label+'">核对分项记录</h2>'+
      '<button type="button" data-vc-close class="v-link" aria-label="关闭并保留原文">'+icon('close')+'</button></header>'+
      '<div class="vm-scroll"><small>'+esc(intro)+'</small>'+
      parts.map(({kind,text},i)=>'<div class="vc-part"><input type="checkbox" aria-label="保留第 '+(i+1)+' 条" checked>'+
        '<select aria-label="第 '+(i+1)+' 条类型">'+opts(kind)+'</select>'+
        '<textarea rows="1" maxlength="500" aria-label="第 '+(i+1)+' 条内容">'+esc(text)+'</textarea><small hidden></small></div>').join('')+
      '<section data-watch hidden></section><small>只记下勾选项。待办线索可再转为跟进，不自动指派人员或修改状态、SID、流量。</small></div>'+
      '<footer><small role="alert" hidden></small><button type="button" class="outline" data-vc-close>返回原文</button>'+
      '<button type="button" class="outline" data-vc-note-only hidden>仅记录，不提醒</button>'+
      '<button type="submit" class="primary"></button></footer></form>';
    const form=dialog.querySelector('form'),send=form.querySelector('[type=submit]'),noteOnlyBtn=form.querySelector('[data-vc-note-only]'),error=form.querySelector('[role=alert]');
    const fields=[...form.querySelectorAll('.vc-part')].map(el=>({el,check:el.querySelector('input'),
      type:el.querySelector('select'),body:el.querySelector('textarea')}));
    let sending=false,checkingPlan=false,noteOnlyChosen=false,submitSeq=0;
    const plan=ProjectReviews.plan(row,form.querySelector('[data-watch]'),()=>dialog.open&&active(),signal,()=>{
      if(!sending&&!noteOnlyChosen)update();
    });
    function selection(){
      return fields.filter(f=>f.check.checked).map(f=>({kind:f.type.value,text:f.body.value.trim()}));
    }
    function update(){
      const locked=sending||checkingPlan;
      for(const {el,check,type,body} of fields){
        check.disabled=locked;
        type.disabled=body.disabled=locked||!check.checked;
        el.classList.toggle('vc-off',!check.checked);
        const note=el.querySelector('small');
        const declined=check.checked&&ProjectFocus.declines(body.value);
        note.hidden=!declined;
        note.textContent=declined?'只记录原文，不设提醒':'';
        body.style.height='auto';body.style.height=Math.min(body.scrollHeight+3,132)+'px';
      }
      plan.setLocked?.(locked);
      const items=selection();
      plan.update(items);
      const invalid=!items.length||items.some(p=>!p.text);
      const needsCheck=!invalid&&plan.requiresCheck(items);
      noteOnlyBtn.hidden=!(needsCheck&&(plan.reading()||plan.failed()||plan.hasOffer()));
      noteOnlyBtn.disabled=sending||invalid;
      send.disabled=sending||checkingPlan||invalid;
      send.textContent=checkingPlan?'正在核对复核条件…':(plan.failed()&&needsCheck?'重试核对并记下':'确认记下 '+items.length+' 条');
    }
    return new Promise(resolve=>{
      const owner=chat?document.querySelector('#project-inbox[open]'):null;
      const dismiss=()=>{++submitSeq;checkingPlan=false;plan.abortLoad();dialog.close();};
      const close=()=>{if(!sending)dismiss();};
      let result;
      const finish=()=>{
        ++submitSeq;checkingPlan=false;
        plan.abortLoad();
        dialog.remove();
        signal?.removeEventListener('abort',dismiss);
        owner?.removeEventListener('close',dismiss);
        window.removeEventListener('hashchange',dismiss);
        resolve(result);
      };
      async function submitCapture(forceNoteOnly=false){
        if(sending||(checkingPlan&&!forceNoteOnly))return;
        if(!active()||!store.current()||!store.expected||store.expected!==(demoMode?'demo':workspaceState.access?.demandVersions?.[row.id])){
          error.hidden=false;error.textContent='项目已变化，请返回核对原文。';return;
        }
        const confirmedItems=selection();
        if(!confirmedItems.length||confirmedItems.some(p=>!p.text))return;
        const confirmedSig=JSON.stringify(confirmedItems);
        const confirmedToggle=plan.toggleChecked?.();
        const mySeq=++submitSeq;
        if(forceNoteOnly){
          noteOnlyChosen=true;checkingPlan=false;plan.abortLoad();
        }else{
          noteOnlyChosen=false;error.hidden=true;
          plan.update(confirmedItems);
          if(plan.requiresCheck(confirmedItems)&&!plan.loaded()){
            checkingPlan=true;update();
            if(plan.failed()&&!plan.reading())plan.retry();
            await plan.ready();
            if(mySeq!==submitSeq||noteOnlyChosen)return;
            checkingPlan=false;
            if(!active()||!dialog.open)return;
            if(JSON.stringify(selection())!==confirmedSig||plan.toggleChecked?.()!==confirmedToggle){
              error.hidden=false;
              error.textContent='内容已变化，请重新核对后再确认。';
              update();
              return;
            }
            if(plan.failed()&&plan.requiresCheck(confirmedItems)){
              error.hidden=false;
              error.textContent='未能读取复核条件，已保留原文。请点击重试，或选择「仅记录，不提醒」。';
              update();
              return;
            }
          }else if(plan.reading()){
            checkingPlan=true;update();
            await Promise.race([plan.ready(),new Promise(r=>setTimeout(r,1500))]);
            if(mySeq!==submitSeq||noteOnlyChosen)return;
            checkingPlan=false;
            if(!active()||!dialog.open)return;
            if(JSON.stringify(selection())!==confirmedSig||plan.toggleChecked?.()!==confirmedToggle){
              error.hidden=false;
              error.textContent='内容已变化，请重新核对后再确认。';
              update();
              return;
            }
          }
        }
        if(mySeq!==submitSeq||!active()||!dialog.open)return;
        sending=true;form.inert=true;send.textContent='保存中…';
        try{
          const planPayload=forceNoteOnly?(plan.hasWatch(confirmedItems)?{reviewPlan:'note'}:{}):(plan.update(confirmedItems)||{});
          const records=await store.save({op:'capture',parts:confirmedItems,...planPayload,...(chat?{via:'chat'}:{})});
          if(records?.length!==confirmedItems.length)throw Error('未收到完整回执，请重试。');
          result=records;dialog.close();
        }catch(err){
          sending=false;noteOnlyChosen=false;form.inert=false;
          if(!active()){dialog.close();return;}
          error.textContent=err instanceof TypeError?'未收到回执，原样重试不会重复保存。':err.message;
          error.hidden=false;update();
        }
      }
      dialog.addEventListener('close',finish,{once:true});
      dialog.oncancel=e=>{if(sending)e.preventDefault();};
      form.querySelectorAll('[data-vc-close]').forEach(b=>{b.onclick=close;});
      form.oninput=()=>{
        if(checkingPlan){++submitSeq;checkingPlan=false;}
        error.hidden=true;update();
      };
      noteOnlyBtn.onclick=()=>{void submitCapture(true);};
      form.onsubmit=e=>{e.preventDefault();void submitCapture(false);};
      signal?.addEventListener('abort',dismiss,{once:true});
      owner?.addEventListener('close',dismiss,{once:true});
      window.addEventListener('hashchange',dismiss);
      document.body.append(dialog);dialog.showModal();update();
    });
  }
  return {review};
})();
