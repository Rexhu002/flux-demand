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
      '<button type="submit" class="primary"></button></footer></form>';
    const form=dialog.querySelector('form'),send=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
    const fields=[...form.querySelectorAll('.vc-part')].map(el=>({el,check:el.querySelector('input'),
      type:el.querySelector('select'),body:el.querySelector('textarea')}));
    const plan=ProjectReviews.plan(row,form.querySelector('[data-watch]'),()=>dialog.open&&active(),signal);
    let sending=false;
    function selection(){
      return fields.filter(f=>f.check.checked).map(f=>({kind:f.type.value,text:f.body.value.trim()}));
    }
    function update(){
      for(const {el,check,type,body} of fields){
        type.disabled=body.disabled=!check.checked;
        el.classList.toggle('vc-off',!check.checked);
        const note=el.querySelector('small');
        const declined=check.checked&&ProjectFocus.declines(body.value);
        note.hidden=!declined;
        note.textContent=declined?'只记录原文，不设提醒':'';
        body.style.height='auto';body.style.height=Math.min(body.scrollHeight+3,132)+'px';
      }
      const items=selection();
      plan.update(items);
      send.disabled=sending||!items.length||items.some(p=>!p.text);
      send.textContent='确认记下 '+items.length+' 条';
    }
    return new Promise(resolve=>{
      const owner=chat?document.querySelector('#project-inbox[open]'):null;
      const dismiss=()=>dialog.close();
      const close=()=>{if(!sending)dismiss();};
      let result;
      const finish=()=>{
        dialog.remove();
        signal?.removeEventListener('abort',dismiss);
        owner?.removeEventListener('close',dismiss);
        window.removeEventListener('hashchange',dismiss);
        resolve(result);
      };
      dialog.addEventListener('close',finish,{once:true});
      dialog.oncancel=e=>{if(sending)e.preventDefault();};
      form.querySelectorAll('[data-vc-close]').forEach(b=>{b.onclick=close;});
      form.oninput=()=>{error.hidden=true;update();};
      form.onsubmit=async e=>{
        e.preventDefault();
        if(sending||send.disabled)return;
        if(!active()||!store.current()||!store.expected||store.expected!==(demoMode?'demo':workspaceState.access?.demandVersions?.[row.id])){
          error.hidden=false;error.textContent='项目已变化，请返回核对原文。';return;
        }
        sending=true;form.inert=true;send.textContent='保存中…';
        try{
          const items=selection();
          plan.update(items);
          await Promise.race([plan.ready?.()||Promise.resolve(),new Promise(r=>setTimeout(r,1500))]);
          if(!active()||!dialog.open)return;
          const records=await store.save({op:'capture',parts:items,...plan.update(items),...(chat?{via:'chat'}:{})});
          if(records?.length!==items.length)throw Error('未收到完整回执，请重试。');
          result=records;dialog.close();
        }catch(err){
          sending=false;form.inert=false;
          if(!active()){dialog.close();return;}
          error.textContent=err instanceof TypeError?'未收到回执，原样重试不会重复保存。':err.message;
          error.hidden=false;update();
        }
      };
      signal?.addEventListener('abort',dismiss,{once:true});
      owner?.addEventListener('close',dismiss,{once:true});
      window.addEventListener('hashchange',dismiss);
      document.body.append(dialog);dialog.showModal();update();
    });
  }
  return {review};
})();
