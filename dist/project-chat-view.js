'use strict';
// The V2 conversation separates read-only questions from prefilled change
// proposals. Presentation only. No commands are submitted from this module.
globalThis.ProjectChatView=(()=>{
  function shortcuts(row,model,hasArms,btn){
    const first=model?'':btn('focus',row?'关注':'今日关注');
    if(!row)return first+btn('projects','进行中')+btn('experiments','实验中');
    const quick=first+btn('current','状态')+btn('progress','进展')+(model?'':btn('decisions','决定'))+btn('groups','分组');
    return quick+'<details class="pc-change"><summary aria-label="展开修改建议模板">修改</summary>'+
      '<div role="group" aria-label="修改建议模板">'+btn('status','改状态')+
      (hasArms?btn('sid','换 SID')+btn('split','调流量'):'')+
      '<small>仅填入模板，发送后还需确认。</small></div></details>';
  }
  function paper(d){
    if(!d)return '';
    const derived=ProjectDocs.generated(d)||!ProjectDocs.localLinks(d.body).next().done;
    const shortcut=(ask,text)=>'<button type="button" class="scene-link" data-vm-continue="'+ask+'">'+text+'</button>';
    return '<div class="pc-paper" role="group" aria-label="在本地查阅当前文档"><span title="'+esc(d.title)+'">'+
      '本文 · '+esc(d.title)+'</span><small>v'+d.version+'</small>'+
      (derived?'':shortcut('这篇文档有哪些要点？','看要点')+shortcut('这篇文档还有哪些待办？','查待办'))+
      shortcut('这篇文档的引用有变化吗？','核对引用')+'</div>';
  }
  function prefill(root,input,apply,status=''){
    const menu=root.querySelector('.pc-change');
    if(menu)menu.open=false;
    root.querySelector('.pc-template-guard')?.remove();
    if(!input.value.trim())return apply();
    const before=input.value;
    const guard=document.createElement('div');
    guard.className='pc-template-guard';
    guard.setAttribute('role','group');
    guard.setAttribute('aria-label','替换未发送的输入');
    guard.innerHTML='<small>'+(status?'带入「'+esc(status)+'」会替换未发送的内容':'模板会替换未发送的内容')+'</small>'+
      '<button type="button">保留输入</button><button type="button" class="scene-link">'+(status?'带入状态':'使用模板')+'</button>';
    input.closest('form').before(guard);
    const [cancel,confirm]=guard.querySelectorAll('button');
    cancel.onclick=()=>{guard.remove();input.focus();};
    confirm.onclick=()=>{
      if(!guard.isConnected||before!==input.value)return;
      guard.remove();apply();
    };
    cancel.focus();
  }
  function bind(root){
    const sheet=root.querySelector('.pc-change'),log=root.querySelector('.pc-log');
    const modal=root.closest('dialog'),abort=new AbortController(),options={signal:abort.signal};
    if(sheet){
      const away=e=>{if(!sheet.contains(e.target))sheet.open=false;};
      modal.addEventListener('pointerdown',away,options);
      modal.addEventListener('focusin',away,options);
      modal.addEventListener('keydown',e=>{
        if(e.key!=='Escape')return;
        const cancel=root.querySelector('.pc-template-guard button');
        if(!sheet.open&&!cancel)return;
        e.preventDefault();e.stopPropagation();
        if(!sheet.open)return cancel.click();
        sheet.open=false;sheet.querySelector('summary').focus();
      },options);
    }
    // On viewport changes keep the latest answer in view only when the
    // reader was already there. Scrolling up to an older message wins.
    let pinned=true,size='';
    const dimensions=()=>log.clientWidth+'/'+log.clientHeight;
    log.addEventListener('scroll',()=>{
      if(dimensions()===size)pinned=log.scrollHeight-log.scrollTop-log.clientHeight<3;
    },{...options,passive:true});
    const resize=typeof ResizeObserver==='function'&&new ResizeObserver(()=>{
      if(!log.isConnected||!log.clientHeight||!modal.open)return;
      size=dimensions();
      const last=log.lastElementChild;
      if(!pinned||!last?.classList.contains('pc-assistant'))return;
      log.scrollTop=log.scrollHeight;
      if(last.offsetHeight>log.clientHeight)log.scrollTop+=last.getBoundingClientRect().top-log.getBoundingClientRect().top-4;
    });
    if(resize)resize.observe(log);
    return ()=>{abort.abort();if(resize)resize.disconnect();};
  }
  function paperNavigation(p){
    if(!p||!p.counts&&!(p.pages>1))return '';
    const select=p.counts?'<select data-pc-paper-filter aria-label="文档待办范围">'+
      Object.entries(ProjectPaper.filters).map(([key,label])=>'<option value="'+key+'"'+
        (p.filter===key?' selected':'')+'>'+label+' '+p.counts[key]+'</option>').join('')+'</select>':'';
    const arrow=(index,label,glyph)=>'<button type="button" data-pc-paper-page="'+index+'" aria-label="'+label+
      '" title="'+label+'"'+(index<0||index>=p.pages?' disabled':'')+'>'+glyph+'</button>';
    return '<div class="pc-paper-nav">'+select+(p.pages>1?'<span>'+arrow(p.index-1,'上一页','‹')+'<small>'+(p.index+1)+
      ' / '+p.pages+'</small>'+arrow(p.index+1,'下一页','›')+'</span>':'')+'</div>';
  }
  function reply(m,links,actions){
    const answer=m.answer;
    const line=r=>{
      const stamp=!answer.update&&(r.local||r.at&&FlowStory.time(r.at));
      const intro=[r.title,stamp&&stamp.slice(0,16)].filter(Boolean).join(' · ');
      return '<section><div class="pc-caption"><small>'+esc(intro)+'</small>'+links({lines:[r],inline:true})+
        '</div><p>'+esc(r.text)+'</p>'+ProjectProof.measurement(r)+'</section>';
    };
    return '<div class="pc-assistant pc-records"><div class="pc-article-head"><strong>'+esc(answer.title)+'</strong>'+
      (m.label?'<small>'+esc(m.label)+'</small>':'')+'</div>'+paperNavigation(answer.paper)+answer.lines.map(line).join('')+
      (answer.notice?'<small class="pc-explain">'+esc(answer.notice)+'</small>':'')+
      '<div class="pc-answer-actions">'+(answer.story||answer.browse?links({...answer,lines:[]}):'')+actions+'</div></div>';
  }
  return {shortcuts,bind,reply,prefill,paper};
})();
