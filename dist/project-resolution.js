'use strict';
// A recovery is a statement by a person, not an automatic status transition.
// The optional link always targets a specific, still-open version of their own note.
globalThis.ProjectResolution=(()=>{
  function recovery(value){
    const t=String(value||'').trim();
    if(/[?？]|(?:吗|嘛|呢|么)[。！!]*$|是否|什么|哪些|怎么|能否|如何|谁|请问|麻烦|帮我/.test(t))return false;
    if(/尚未|还没|没有解决|未恢复|并未|没能|不能|无法|仍|依旧|还在|再次|又卡|只有|部分|还差|但|不过|尚需|还需|暂未|未能|待确认|待核对|待验证|复发|又失败|不是|并非|未解决|没解决|没恢复|不代表|不算/.test(t))return false;
    if(/计划|下周|明天|预计|准备|希望|应该|如果|假如|等.{0,20}(?:解决|修复|恢复|处理|打通)|一旦|不确定|可能|猜测|听说|据说|好像|疑似|看起来|以为|建议|假设|似乎|怀疑|需要|以后|过去|此前|上次|曾经|去年|有望/.test(t))return false;
    return /(?:已经|现已|均已|都已|已)(?:全部|完全|正式|顺利)?(?:解决|排除|恢复|补齐|修复|解除|打通|处理完|搞定|开通|补全|修好|清除)|(?:解决|处理完|恢复|补齐|排除|修复|解除|打通|搞定|开通|修好)了|不再阻塞|不再卡住|不卡了/.test(t);
  }
  // Only suggest a link when the two statements have a concrete topic in
  // common. A more recent unrelated note must not silently win a tie.
  function terms(value){
    const chunks=String(value).toLowerCase().replace(/目前|今天|今日|昨天|现在|已经|之前的?|问题|这边|项目|需求|实验|卡在|阻塞|卡住|解决|补齐|恢复|解除|排除|无法|受阻|进展|数据|还没|正在等?|暂时|一下|成功|全部|处理|修复|搞定|开通|修好|可以|还有|比较|完成|导致|因为/g,' ').match(/[a-z0-9_]+|[\u3400-\u9fff]+/g)||[];
    const result=new Set();
    for(const chunk of chunks){
      if(/^[a-z0-9_]/.test(chunk)){
        if(chunk.length>1&&/[a-z]/.test(chunk))result.add(chunk);
      }else for(let i=1;i<chunk.length;i++)result.add(chunk.slice(i-1,i+1));
    }
    return result;
  }
  function candidates(items,text,segment,personal){
    const words=terms(text);
    return FlowMemory.latest(items).filter(n=>n.kind==='blocker'&&n.state==='open'&&n.mine&&
      !!n.personal===personal&&(!n.segment||n.segment===segment)).map(n=>{
      const match=Array.from(terms(n.text)).filter(k=>words.has(k));
      return {n,score:match.length};
    }).filter(m=>m.score).sort((a,b)=>b.score-a.score||b.n.seq-a.n.seq).slice(0,8).map(m=>m.n);
  }
  const command=(n,text,chat=false)=>({op:'verify',id:n.id,baseVersion:n.version,state:'resolved',result:text,...(chat?{via:'chat'}:{})});
  function chooser({form,row,store,active,changed}){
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
      choices=candidates(pool,content,stage,personal);
      if(!choices.length){hide();return;}
      const label=n=>(n.segment?'第 '+n.segment+' 段 · ':'')+String(activityTime(n.at)).slice(0,10)+' · '+n.text;
      const select=choices.length>1?'<select aria-label="选择要解决的阻塞">'+choices.map((n,i)=>
        '<option value="'+i+'">'+esc(label(n).slice(0,96))+'</option>').join('')+'</select>':'';
      box.innerHTML=select+'<label><input type="checkbox" aria-label="用这段话解决原阻塞"><span><b>用这段话解决原阻塞</b>'+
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
      const next=kind==='progress'&&recovery(text)?text.trim():'';
      if(next===content&&!failed)return;
      content=next;failed=false;hide();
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
