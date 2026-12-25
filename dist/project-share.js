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
  // The measurement is a read-only attachment, separate from the editable
  // message. A newer result needs a deliberate choice, even after a retry.
  function experiment(row,host,active,notify,signal){
    if(!hasLinkedExperiment(row)){host.hidden=true;return;}
    host.innerHTML='<label><input type="checkbox"><span>附上本段实验主指标</span></label>'+
      '<div class="vs-sample" aria-live="polite"></div>';
    const toggle=host.querySelector('input'),area=host.querySelector('.vs-sample');
    let shown,proposal,loading=false,sequence=0,issue='',epoch=0,deferred=false;
    function reset(){
      sequence++;shown=proposal=null;loading=toggle.checked=deferred=false;issue='';
      area.replaceChildren();
    }
    const ready=()=>!toggle.checked||!!shown&&!loading&&!issue&&!proposal;
    const attachment=()=>toggle.checked&&shown?'\n\n'+shown.body:'';
    const retry='<button type="button" class="v-link" data-vs-retry>重新读取</button>';
    function amount(r){
      return '<b class="exp-delta-'+(r.tone==='up'?'up':r.tone==='down'?'down':'flat')+'">'+esc(r.amount)+'</b>';
    }
    function display(t){
      const count=t.comparisons.length;
      const header=t.body.split('\n').slice(0,-count).map(esc);
      return '<p>'+[...header,...t.comparisons.map(r=>{
        const start=r.name+'　';
        return r.amount!=='—'&&r.line.startsWith(start+r.amount)?
          esc(start)+amount(r)+esc(r.line.slice(start.length+r.amount.length)):esc(r.line);
      })].join('\n')+'</p>';
    }
    function changes(){
      const {label,rows}=ProjectUpdate.differences(shown,proposal);
      return '<div class="vs-changes"><strong>'+esc(label)+'</strong>'+
        rows.map(r=>'<div><span>'+esc(r.name)+'</span> <span>'+esc(r.before)+' → '+amount(r)+'</span></div>').join('')+'</div>';
    }
    function render(){
      area.innerHTML=loading?'<small>正在读取本段已保存的概览…</small>':
        issue?'<small>'+esc(issue)+'</small> '+retry:
        proposal?changes()+display(proposal)+
          '<div class="vs-compare"><button type="button" class="v-link" data-vs-use>使用新结果</button>'+
          '<button type="button" class="v-link" data-vs-skip>不附实验数据</button></div>'+
          (shown?'<details><summary>对比原结果</summary>'+display(shown)+'</details>':''):
        shown?display(shown)+'<small>读取于 '+esc(activityTime(shown.at))+' · 复制前再次核对</small>':'';
      notify();
    }
    async function read(check=false,valid=active,background=false){
      const id=++sequence;
      if(!check&&!background){loading=true;render();}
      let next,error;
      try{next=await ProjectWriter.readSnapshot(row,{forUpdate:true});}
      catch(e){error=e;}
      if(!valid()||sequence!==id||!toggle.checked)return false;
      loading=false;
      if(background&&next&&!issue&&next.stamp===(proposal||shown)?.stamp)return true;
      if(!next){
        if([401,403,404].includes(error?.status))shown=proposal=null;
        if(!shown)toggle.checked=false;
        issue=(error?'暂时无法核对本段实验。':'暂无可比较的本段主指标。')+
          (shown?'已暂停复制，可取消勾选或重试。':'未附数据，可单独复制文字。');
        render();return false;
      }
      issue='';
      if(shown&&next.stamp!==shown.stamp){proposal=next;render();return false;}
      shown=next;proposal=null;
      if(!check)render();
      return true;
    }
    toggle.onchange=()=>{
      if(toggle.checked)void read();
      else{reset();notify();}
    };
    area.onclick=e=>{
      if(!active()||toggle.disabled)return;
      if(e.target.closest('[data-vs-use]')&&proposal){shown=proposal;proposal=null;render();}
      if(e.target.closest('[data-vs-skip]')){reset();notify();}
      if(e.target.closest('[data-vs-retry]')){toggle.checked=true;void read();}
    };
    // A cross-tab change can arrive between the experiment and journal
    // reads. Invalidate immediately, coalesce the re-read, keep edits intact.
    const watcher=watchExperimentReads(host,{company:companyId,demandId:row.id,segment:activeSegment(row).number,
      anchor:host.closest('dialog'),
      accept:()=>{
        if(!toggle.checked||!active())return false;
        epoch++;return true;
      },
      read:async reason=>{
        if(reason==='mount'||!toggle.checked||!active())return;
        if(toggle.disabled||loading){deferred=true;return;}
        await read(false,active,true);
      }});
    signal.addEventListener('abort',()=>watcher.close(),{once:true});
    function lock(value){
      toggle.disabled=value;
      if(deferred&&!loading&&!value){deferred=false;watcher.invalidate('event');}
    }
    return {reset,ready,attachment,lock,epoch:()=>epoch,
      check:valid=>!toggle.checked||ready()&&read(true,valid)};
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
      '<div class="vs-experiment"></div>'+
      '<details class="vs-sources"><summary>查看依据</summary><nav aria-label="同步稿原始依据"></nav><small></small></details></div>'+
      '<div class="vm-scroll vs-manual" hidden><textarea rows="7" aria-label="已核对的完整同步稿" readonly></textarea>'+
      '<button type="button" class="v-link" data-share="back">返回编辑</button></div>'+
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
    const manual=get('.vs-manual'),combined=get('.vs-manual textarea'),proof=get('.vs-sources');
    const data=experiment(row,get('.vs-experiment'),active,()=>{
      if(!manual.hidden)edit();
      notice();buttons();
    },abort.signal);
    const text=()=>editor.value+(data?.attachment()||'');
    const dirty=()=>editor.value!==original&&text()!==copied;
    function edit(){
      manual.hidden=true;combined.value='';
      get('.vm-scroll').hidden=false;
    }
    function notice(text='',warn=false){
      issue.textContent=text;issue.classList.toggle('vs-warn',warn);
    }
    function buttons(){
      const stale=!!blocked;
      editor.readOnly=busy;
      data?.lock(busy||!!choice||stale);
      reset.disabled=busy||stale||editor.value===original;
      copy.disabled=busy||!editor.value.trim()||!!data&&!data.ready();
      copy.hidden=stale||!!choice;
      retry.hidden=!stale||!!choice||blocked==='workspace';
      retry.disabled=busy;
      confirm.hidden=!choice;
      cancel.textContent=choice?'继续编辑':copied&&text()===copied||stale?'关闭':'取消';
      get('[data-length]').textContent=answer?[...text()].length+' 字':'';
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
      proof.hidden=true;
      if(!dirty()){
        get('.vm-scroll').hidden=true;
        editor.value=original=copied='';answer=null;
      }
      manual.hidden=true;combined.value='';
      data?.reset();
      if(answer)get('.vm-scroll').hidden=false;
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
        proof.open=false;proof.hidden=false;
        proof.querySelector('summary').textContent='原稿依据 · '+answer.lines.length+' 条';
        get('nav').innerHTML=sources(row,answer);get('.vs-sources small').textContent=answer.notice;
        edit();
        notice();
      }catch(error){if(valid())fail(error,true);}
      finally{if(valid()){busy=false;buttons();}}
    }
    get('form').onsubmit=async e=>{
      e.preventDefault();
      if(!active()||busy||blocked||choice||!answer||copy.disabled)return;
      edit();
      const value=text(),version=data?.epoch(),n=++ticket,valid=()=>active()&&n===ticket;
      busy=true;buttons();notice('正在核对原稿依据…');
      try{
        if(data&&!await data.check(valid)){
          if(valid()){
            notice('实验主指标需要核对，未复制。',true);
            get('.vs-experiment').scrollIntoView({block:'nearest'});
          }
          return;
        }
        if(!await ProjectContext.verifyUpdate(row,answer,valid)||!valid()||value!==text())return;
        if(version!==data?.epoch())return notice('核对期间收到了实验更新，未复制。请查看结果后重试。',true);
        try{
          await navigator.clipboard.writeText(value);
          if(!valid())return;
          copied=value;notice('已复制，请在发送前核对接收人和内容。');
        }catch{
          if(!valid())return;
          const target=data?.attachment()?combined:editor;
          if(target===combined){combined.value=value;manual.hidden=false;get('.vm-scroll').hidden=true;}
          target.focus();target.select();
          notice('浏览器未允许复制，已选中完整内容，请手动复制。',true);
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
    action('back').onclick=()=>{edit();notice();buttons();editor.focus();};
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
