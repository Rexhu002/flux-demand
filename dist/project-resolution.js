'use strict';
// Keep the same optional selection in handnotes, chat and message review.
globalThis.ProjectResolution=(()=>{
  const {recovery,candidates,command}=FlowRecovery;
  function chooser({form,row,store,active,changed,message}){
    const box=form.querySelector('[data-resolution]'),stage=hasLinkedExperiment(row)?activeSegment(row).number:null;
    const personal=row.visibility==='private';
    let content='',pool=null,loading=false,choices=[],choice=null,timer,epoch=0,failed=false;
    const live=()=>active()&&box.isConnected&&store.current();
    const allowed=()=>live()&&!row.archived&&!workspaceState.access?.publicReadOnly&&!!store.expected;
    function hide(){
      choice=null;choices=[];box.hidden=true;box.replaceChildren();
    }
    function show(){
      if(!allowed()||!content||!pool)return;
      const records=message?pool.filter(n=>FlowRecovery.eligible(message,n,stage)):pool;
      choices=candidates(records,content,stage,personal);
      if(!choices.length){hide();return;}
      const label=n=>(n.segment?'第 '+n.segment+' 段 · ':'')+String(activityTime(n.at)).slice(0,10)+' · '+n.text;
      const select=choices.length>1?'<select aria-label="选择要解决的阻塞">'+choices.map((n,i)=>
        '<option value="'+i+'">'+esc(label(n).slice(0,96))+'</option>').join('')+'</select>':'';
      const name=message?'用这条群消息解决原阻塞':'用这段话解决原阻塞';
      box.innerHTML=select+'<label><input type="checkbox" aria-label="'+name+'"><span><b>'+name+'</b>'+
        '<span class="vr-original"></span></span></label><small hidden>保存到原手记的下一版，保留旧版本。跟进任务仍需单独处理。</small>';
      const check=box.querySelector('input'),picker=box.querySelector('select');
      const set=()=>{
        const item=choices[Number(picker?.value||0)];
        choice=check.checked?item:null;
        box.querySelector('.vr-original').textContent=label(item);
        box.querySelector('small').hidden=!choice;
        changed(!!choice);
      };
      check.onchange=set;
      if(picker)picker.onchange=()=>{check.checked=false;set();};
      box.hidden=false;set();
    }
    async function load(){
      if(!allowed()||!content||loading||document.hidden)return;
      const ticket=epoch;
      loading=true;
      try{
        const page=await store.load({kind:'blocker',state:'open',limit:60});
        if(ticket!==epoch||!allowed()||page.version!==store.expected||!!page.personal!==personal||page.archived)return;
        pool=page.items;
        show();
      }catch{if(ticket===epoch)failed=true;}
      finally{if(ticket===epoch)loading=false;}
    }
    function update(text,kind){
      const next=kind==='progress'&&recovery(text)&&(!message||FlowRecovery.acceptsMessage(message))?text.trim():'';
      if(next===content&&!failed)return;
      const wasLinked=!!choice;
      content=next;failed=false;hide();
      if(wasLinked)changed(false);
      clearTimeout(timer);
      if(!content||!allowed())return;
      if(pool)show();
      else timer=setTimeout(load,140);
    }
    function reset(){
      clearTimeout(timer);content='';pool=null;failed=false;epoch++;loading=false;hide();
    }
    // Never silently retarget an already selected version. The server also
    // checks the original author's rights and the latest revision on submit.
    function invalidate(){
      pool=null;epoch++;loading=false;failed=false;
      if(!choice&&content){hide();timer=setTimeout(load,160);}
    }
    return {update,reset,invalidate,selected:()=>choice};
  }
  return {recovery,candidates,command,chooser};
})();
