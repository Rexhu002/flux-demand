'use strict';
// Candidate lines are computed from the currently displayed saved version.
// Open the list to check associations. Nothing is submitted until a user acts.
globalThis.ProjectExtract=(()=>{
  const joining=xs=>xs.filter(Boolean).join(' · ');
  const key=(r,d)=>[ProjectSpace.userKey(),r.id,d.id,d.version].join('/');
  const taskKey=(doc,text)=>ProjectDocs.mark([doc.id,text]);
  const link=(href,label)=>'<a class="v-link" href="'+esc(href)+'">'+esc(label)+icon('right')+'</a>';
  let expanded='',review='';
  window.addEventListener('hashchange',()=>{expanded='';});
  function reviewAfterSave(row,id){
    review=key(row,{id,version:1});
  }
  function keepEnd(field,event){
    // A large paste can trigger a layout change in the same input event.
    // Keep the last line visible without jumping during a middle edit.
    if(!event||event.isComposing||field.selectionStart!==field.value.length||
       event.inputType!=='insertFromPaste'&&!(event.data?.length>1))return;
    requestAnimationFrame(()=>{
      if(field.isConnected&&document.activeElement===field&&field.selectionStart===field.value.length)
        field.scrollTop=field.scrollHeight;
    });
  }
  function caption(items){
    const counts=new Map();
    for(const item of items)counts.set(item.intent,(counts.get(item.intent)||0)+1);
    return joining([...counts].map(([type,n])=>(type==='follow'?'待办':FlowMemory.kinds[type])+' '+n));
  }
  function preview(form,assistant){
    const status=form.querySelector('[data-vw-minutes]');
    const kind=form.elements.kind.value;
    status.hidden=kind!=='会议纪要';
    if(status.hidden)return;
    const body=form.elements.body.value;
    const items=FlowExtract.items({kind,body,assistant,version:1});
    const message=items.length?caption(items)+'。保存后逐条确认，未确认的内容只留在纪要里。':
      '可分行写下「决定」「阻塞」「待办」或「假设」并加上冒号，保存后再整理。';
    if(status.textContent!==message)status.textContent=message;
  }
  function panel(row,doc,locked){
    if(!doc||doc.archived||locked||workspaceState.access?.restricted)return '';
    const items=FlowExtract.items(doc);
    if(!items.length)return '';
    return '<details class="ve-doc"'+([expanded,review].includes(key(row,doc))?' open':'')+'>'+
      '<summary><span>'+icon('docs')+'<strong>从文档整理</strong><span>'+esc(caption(items))+'</span></span>'+
      '<span class="ve-toggle">'+icon('right')+'</span></summary>'+
      '<div class="ve-content"><small data-ve-note role="status"></small><ol></ol><div class="ve-tail"></div></div></details>';
  }
  function mount(root,row,d){
    const box=root.querySelector('.ve-doc');
    if(!box||!d)return;
    const store=FlowMemoryStore.open(row),id=key(row,d);
    if(review===id){review='';expanded=id;}
    const list=box.querySelector('ol'),notice=box.querySelector('[data-ve-note]'),more=box.querySelector('.ve-tail');
    const items=FlowExtract.items(d);
    const canFollow=row.visibility!=='private'&&row.state!=='已结束';
    const plain=items.every(i=>i.intent==='follow');
    const advice=items[0]?.via?'含助理生成内容，只能摘为待验证假设。':
      (canFollow?'每条单独确认，跟进可以改写。':'此项目不新增共享跟进。')+'摘录会保留原文和文档版本。';
    const active=()=>box.isConnected&&store.current()&&!row.archived&&!workspaceState.access?.publicReadOnly;
    function tasks(){
      const refs=new Map(),texts=new Map();
      if(canFollow)for(const f of feedbackRecords()){
        if(f.demandId!==row.id||f.sourceDoc?.id!==d.id)continue;
        if(f.sourceDocMark)refs.set(f.sourceDocMark,f);
        texts.set(f.text.trim(),f);
      }
      return c=>refs.get(taskKey(d,c.text))||texts.get(c.text);
    }
    let seq=0,view=[],matches=new Map(),loading=true,issue='',confirmLine=0,writing=false,shown=6,started=false,dirty=false;
    function render(){
      if(!active())return;
      notice.textContent=issue||(!plain&&loading?'正在核对已收录的内容…':advice);
      notice.classList.toggle('vm-error',!!issue);
      const action=(id,label,disabled=false)=>'<button type="button" class="v-link" data-ve="'+id+'"'+
        (disabled?' disabled':'')+'>'+label+'</button>';
      const task=tasks(),saved=new Map(view.map(n=>[n.line,n]));
      list.innerHTML=items.slice(0,shown).map(c=>{
        const note=saved.get(c.line),todo=c.intent==='follow',follow=todo&&task(c);
        const related=!note&&!todo&&matches.get(c.line);
        const label=todo?'待办':FlowMemory.kinds[c.intent];
        const writingHere=writing===c.line;
        const op=writingHere?'保存中…':follow?link(ProjectSpace.path(row,'follow'),follow.status+' · 查看'):
          todo?(canFollow?action('follow','记录跟进'):'<small>仅供查阅</small>'):
          note?link(ProjectSpace.path(row,'memory',note.id,note.version),
            note.replacedBy?'已被替代 · 查看原摘录':'已收录 · '+FlowMemory.stateName(note)):
          issue?action('retry','重新核对'):confirmLine===c.line?
            '<span>'+(related?'另记一条'+label+'？':'确认为项目决定？')+'</span>'+action('back','取消')+action('save','确认收录',loading):
            action(related||c.intent==='decision'?'check':'save',related?'另记一条':'记为'+label,loading||!!writing);
        return '<li data-ve-line="'+c.line+'"><div><small>'+joining([label,'第 '+c.line+' 行',
          note?.docVersion&&d.version!==note.docVersion?'已摘自 v'+note.docVersion:'',
          follow&&follow.sourceDoc.version!==d.version?'已关联 v'+follow.sourceDoc.version:''])+
          '</small><p>'+esc(c.text)+'</p>'+MemoryPanel.match(row,related)+'</div><div class="ve-actions">'+op+'</div></li>';
      }).join('');
      more.innerHTML=(items.length>shown?action('more','再看 '+Math.min(6,items.length-shown)+' 条'):'')+
        (!plain&&issue?action('retry','重新读取关联'):'');
    }
    async function read(){
      if(!active()||!box.open||document.hidden)return;
      const n=++seq;started=true;issue='';loading=!plain;confirmLine=0;
      render();
      if(plain)return;
      try{
        const data=await store.load({view:'extracts',document:d.id});
        if(n!==seq||!active())return;
        if(data.version!==store.expected||data.docVersion!==d.version)throw Error('项目或文档已更新，请刷新工作台。');
        view=data.items;
        matches=new Map((data.matches||[]).map(m=>[m.line,m.related]));
      }catch(error){
        if(n!==seq||!active())return;
        view=[];matches.clear();issue=error instanceof TypeError?'无法读取手记关联，请重试。':error.message;
      }finally{if(n===seq){loading=false;render();}}
    }
    box.ontoggle=()=>{
      expanded=box.open?id:'';
      if(box.open&&!started)void read();
    };
    box.onclick=async event=>{
      const b=event.target.closest('button[data-ve]');
      if(!active()||!b||b.disabled||writing)return;
      const op=b.dataset.ve;
      if(op==='more'){shown+=6;render();return;}
      if(op==='retry'){void read();return;}
      const item=items.find(c=>c.line===Number(b.closest('[data-ve-line]')?.dataset.veLine));
      if(!item)return;
      const latest=ProjectWriter.docs(row).find(doc=>doc.id===d.id&&!doc.archived);
      if(!latest||latest.version!==d.version||latest.body!==d.body){
        notice.textContent='文档已更新，请先重新打开当前版本。';return;
      }
      if(op==='check'||op==='back'){
        confirmLine=op==='check'?item.line:0;render();
        list.querySelector('[data-ve-line="'+item.line+'"] [data-ve="'+(confirmLine?'save':'check')+'"]')?.focus();
        return;
      }
      const doc={id:d.id,version:d.version};
      if(op==='follow'&&canFollow&&item.intent==='follow'&&!tasks()(item)){
        feedbackForm(null,row.id,row.id,{text:item.text,sourceDoc:doc,sourceDocMark:taskKey(d,item.text)});
        return;
      }
      if(loading||op!=='save'||item.intent==='follow'||((item.intent==='decision'||matches.has(item.line))&&confirmLine!==item.line))return;
      writing=item.line;list.inert=true;render();
      try{
        const saved=await store.save({op:'add',kind:item.intent,text:item.text,doc,extractLine:item.line});
        if(!active())return;
        view.push({line:item.line,id:saved.id,state:saved.state,version:saved.version,docVersion:d.version,kind:saved.kind});
        confirmLine=0;
        toast('已收录，可在项目记忆查看原文');
      }catch(error){
        if(!active())return;
        issue=error instanceof TypeError?'保存未确认，请重新读取关联。':error.message;
      }finally{
        writing=false;list.inert=false;render();
        if(dirty){dirty=false;started=false;void read();}
      }
    };
    if(!plain)ProjectSync.watch(box,row,reason=>{
      if(!active())return;
      // Successful local extraction already appends its own verified link.
      if(writing){if(reason!=='local')dirty=true;return;}
      started=false;confirmLine=0;
      if(box.open)void read();
    });
    if(box.open)void read();
  }
  function follow(host,row,d){
    const tasks=FlowExtract.items(d).filter(c=>c.intent==='follow');
    const item=tasks[0],sourceDoc={id:d.id,version:d.version};
    if(item&&(tasks.length>1||feedbackRecords().some(f=>f.demandId===row.id&&f.sourceDoc?.id===d.id&&
        (f.sourceDocMark===taskKey(d,item.text)||f.text.trim()===item.text)))){
      const box=host.querySelector('.ve-doc');
      if(box){
        box.open=true;
        box.querySelector('summary').focus();
        box.scrollIntoView({block:'nearest'});
        return;
      }
    }
    feedbackForm(null,row.id,row.id,{text:item?.text||'',sourceDoc,...(item?{sourceDocMark:taskKey(d,item.text)}:{})});
  }
  return {panel,mount,follow,caption,preview,keepEnd,reviewAfterSave};
})();
