'use strict';
// A transient, reviewable message. No IM transport, model request or saved
// draft. The text typed here is never included in an evidence check.
globalThis.ProjectShare=(()=>{
  function sources(row,answer){
    return answer.lines.map(r=>{
      const href=FlowEvidence.href(row,r.source);
      const version=r.source.version?' · v'+r.source.version:'';
      return '<a class="v-link" target="_blank" rel="noopener noreferrer" href="'+esc(href)+'">'+
        esc(r.title+version)+' <span aria-hidden="true">↗</span></a>';
    }).join('');
  }
  function open(row,prior){
    if(document.querySelector('.vm-share[open]')||!ProjectContext.canUpdate(row))return;
    const store=FlowMemoryStore.open(row);
    if(!store.current())return;
    const d=document.createElement('dialog'),abort=new AbortController(),opts={signal:abort.signal};
    d.className='vm-dialog vm-share';
    d.setAttribute('aria-labelledby','vm-share-title');
    d.innerHTML='<form><header><h2 id="vm-share-title">项目同步稿</h2>'+
      '<button class="iconbtn" type="button" data-share="close" aria-label="关闭同步稿">'+icon('close')+'</button></header>'+
      '<div class="vm-scroll" hidden><div class="vs-top"><span>仅在此编辑，复制后自行发送</span>'+
      '<button type="button" class="v-link" data-share="reset">恢复原稿</button></div>'+
      '<textarea aria-label="同步稿正文" rows="7" spellcheck="false"></textarea>'+
      '<details><summary>查看依据</summary><nav aria-label="同步稿原始依据"></nav><small></small></details></div>'+
      '<div role="status" aria-live="polite" class="vs-info"></div>'+
      '<footer><small data-length></small><button type="button" class="outline" data-share="cancel">取消</button>'+
      '<button type="button" class="outline" data-share="confirm" hidden>放弃修改</button>'+
      '<button type="submit" class="primary" data-share="copy">复制同步稿</button>'+
      '<button type="button" class="primary" data-share="retry" hidden>重新整理</button></footer></form>';
    const get=selector=>d.querySelector(selector),action=name=>get('[data-share="'+name+'"]');
    const editor=get('textarea'),copy=action('copy'),reset=action('reset'),retry=action('retry'),
      cancel=action('cancel'),confirm=action('confirm'),issue=get('.vs-info');
    let answer,original='',copied='',blocked='',busy=false,choice=null,ticket=0;
    function done(){
      abort.abort();d.close();d.remove();
      editor.value=original=copied='';answer=null;
    }
    const active=()=>{
      if(!d.open||abort.signal.aborted)return false;
      if(!store.current()||!ProjectContext.canUpdate(row)){done();return false;}
      return true;
    };
    const dirty=()=>editor.value!==original&&editor.value!==copied;
    function notice(text='',warn=false){
      issue.textContent=text;issue.classList.toggle('vs-warn',warn);
    }
    function buttons(){
      const stale=!!blocked;
      editor.readOnly=busy;
      reset.disabled=busy||stale||editor.value===original;
      copy.disabled=busy||!editor.value.trim();
      copy.hidden=stale||!!choice;
      retry.hidden=!stale||!!choice||blocked==='workspace';
      retry.disabled=busy;
      confirm.hidden=!choice;
      cancel.textContent=choice?'继续编辑':copied&&editor.value===copied||stale?'关闭':'取消';
      get('[data-length]').textContent=answer?[...editor.value].length+' 字':'';
    }
    function guard(todo,label){
      if(!dirty())return todo();
      choice=todo;
      confirm.textContent=label;
      notice('这里的修改尚未复制。'+(blocked?'原始依据也有变化。':''),true);
      buttons();cancel.focus();
    }
    function close(){
      if(busy){ticket++;busy=false;buttons();}
      guard(done,'放弃并关闭');
    }
    function stale(message,workspace=false){
      ticket++;choice=null;busy=false;blocked=workspace?'workspace':'memory';
      get('details').hidden=true;
      if(!dirty()){
        get('.vm-scroll').hidden=true;
        editor.value=original=copied='';answer=null;
      }
      notice(message+(workspace?' 请关闭后刷新工作台。':' 可以重新整理。'),true);buttons();
    }
    function fail(error,loading){
      if(error.staleEvidence||error.staleWorkspace||[401,403,404].includes(error.status)){
        const changed=!!error.staleWorkspace||[401,403,404].includes(error.status);
        stale(changed?'项目、权限或跟进已变化。':'引用的手记有更新，未复制。',changed);
        ProjectSync.invalidate(store.key,row.id);
      }else{
        if(loading)blocked='memory';
        notice(loading?'暂时无法整理，请稍后重试。':'暂时无法核对依据，未复制。请稍后重试。',true);
      }
    }
    async function load(saved){
      const n=++ticket,outdated=ProjectSync.reading(),valid=()=>active()&&n===ticket;
      busy=true;choice=null;notice(saved?'正在核对依据…':'正在整理本项目的进展…');buttons();
      try{
        const result=saved||await ProjectContext.ask(row,'整理同步稿');
        if(!valid())return;
        if(saved&&!await ProjectContext.verifyUpdate(row,result,valid))return;
        if(!valid())return;
        if(!result.update||result.privateOnly)return stale('当前项目不支持同步稿。',true);
        if(outdated(result,row.id))return stale('项目手记有更新。');
        answer=result;blocked='';copied='';
        editor.value=original=ProjectUpdate.text(answer);
        const detail=get('details');detail.open=false;detail.hidden=false;
        get('summary').textContent='原稿依据 · '+answer.lines.length+' 条';
        get('nav').innerHTML=sources(row,answer);get('details small').textContent=answer.notice;
        get('.vm-scroll').hidden=false;
        notice();
      }catch(error){if(valid())fail(error,true);}
      finally{if(valid()){busy=false;buttons();}}
    }
    get('form').onsubmit=async e=>{
      e.preventDefault();
      if(!active()||busy||blocked||choice||!answer||!editor.value.trim())return;
      const value=editor.value,n=++ticket,valid=()=>active()&&n===ticket&&editor.value===value;
      busy=true;buttons();notice('正在核对原稿依据…');
      try{
        if(!await ProjectContext.verifyUpdate(row,answer,valid)||!valid())return;
        try{
          await navigator.clipboard.writeText(value);
          if(!valid())return;
          copied=value;notice('已复制，请在发送前核对接收人和内容。');
        }catch{
          if(!valid())return;
          editor.focus();editor.select();
          notice('浏览器未允许复制，已选中正文，请手动复制。',true);
        }
      }catch(error){if(valid())fail(error,false);}
      finally{if(valid()){busy=false;buttons();}}
    };
    editor.oninput=()=>{
      const warned=choice;
      choice=null;
      if(!blocked)notice();
      else if(warned)notice('依据有变化，原稿已暂停复制。',true);
      buttons();
    };
    reset.onclick=()=>guard(()=>{editor.value=original;notice();buttons();},'恢复并放弃修改');
    retry.onclick=()=>guard(()=>load(),'替换为最新稿');
    cancel.onclick=()=>{
      if(!choice)return close();
      choice=null;notice(blocked?'原稿依据有变化，未复制。':'',!!blocked);buttons();editor.focus();
    };
    confirm.onclick=()=>{const next=choice;choice=null;next?.();};
    action('close').onclick=close;
    d.oncancel=e=>{e.preventDefault();cancel.click();};
    d.onclose=()=>{if(!abort.signal.aborted)done();};
    for(const name of ['hashchange','pagehide'])window.addEventListener(name,done,opts);
    document.addEventListener('visibilitychange',active,opts);
    document.addEventListener('project-memory-changed',e=>{
      if(!blocked&&active()&&e.detail?.key===store.key&&e.detail.id===row.id)stale('本项目手记有更新，原稿已暂停复制。');
    },opts);
    document.body.append(d);d.showModal();void load(prior);
  }
  return {open};
})();
