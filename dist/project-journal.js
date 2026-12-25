'use strict';
// A journal draft is an explicit, local handoff from a person's own input.
// It never submits an assistant answer or an operational change.
globalThis.ProjectJournal=(()=>{
  const categories={进展:'progress',进度:'progress',决定:'decision',决策:'decision',想法:'hypothesis',假设:'hypothesis',阻塞:'blocker'};
  function candidate(raw,row,manual=false,operational=false){
    const subject=s=>{
      let text=s.trim().replace(/^AD-\d+[\s,，:：]*/i,'');
      if(row)for(const t of [row.title,row.title.split(' · ')[0]]){
        if(t.length>1&&text.startsWith(t)){text=text.slice(t.length).replace(/^[\s,，:：]+/,'');break;}
      }
      return text;
    };
    const value=subject(raw);
    const prefix=/^(?:(?:请|麻烦|帮我|给我)\s*)*(?:记(?:录)?(?:一下|一笔|下|入手记|进手记|到项目记忆|进项目记忆)|记(?:录)?(进展|进度|决定|决策|想法|假设|阻塞)|记录(?=[\s:：])|记(?=[\s:：]))[\s,，:：]*/.exec(value);
    const text=prefix?subject(value.slice(prefix[0].length)):manual?raw.trim():value;
    const kind=FlowMemory.classify(text);
    const parts=!operational&&!prefix&&kind!=='ask'&&globalThis.ProjectSense?.split(text);
    if(parts?.length)return {parts,text};
    const statement=!operational&&FlowMemory.statusHint({kind,text,state:'open'});
    if(!prefix&&!manual&&!(kind==='action'&&!operational)&&!statement&&!(kind==='progress'&&!operational&&globalThis.ProjectResolution?.recovery(text))){
      // Only unambiguous first-person updates are offered automatically.
      // Questions and direct change/analysis requests stay in normal chat.
      if(kind==='ask'||/[?？]|帮我|请你|麻烦|是不是|能否|可否|该不该|要不要|会不会|如何|怎么|什么|哪些|是否|能不能|(?:吗|么|呢)[。！!]*$/.test(text))return null;
      if(!/^(?:(?:今天|今日|昨天|刚刚|刚才|目前|现在|本次|这次|这边|会上|最后|最终|开会后|会上大家|大家|我(?:们)?|团队|已经|已)[，,\s]*)*(?:决定|拍板|敲定|达成一致|暂不放量|先不放量|怀疑|猜测|猜想|认为|觉得|在想|卡在|卡住|被卡|受阻|待验证[：:]|假设[：:]|阻塞[：:]|进展[：:]|(?:项目|需求|实验|研发|设计|开发|取数|数据|上线|联调|回收|测试)(?:已经|已|刚|目前|现在|还在|仍在)?(?:卡在|卡住|受阻|开始|开工|完成|结束|暂停|进入|恢复|阻塞|解决|通过|提交|上线|延迟)|(?:完成了|解决了|上线了|提交了|开始实验了))/.test(text))return null;
    }
    const category=categories[prefix?.[1]]||(kind==='ask'?'hypothesis':kind);
    return {text,kind:category};
  }
  function preview({host,row,note,active,edit,finish,cancel}){
    const store=FlowMemoryStore.open(row),form=document.createElement('form');
    form.className='pc-journal';
    const stage=hasLinkedExperiment(row)?activeSegment(row).number:null;
    const label='AD-'+row.id+' · '+row.title+(stage?' · 第 '+stage+' 段':'');
    form.innerHTML='<div class="pj-heading"><strong>记入项目记忆</strong><span>'+esc(label)+'</span></div>'+
      '<textarea aria-label="手记内容" name="text" maxlength="2000" rows="3" placeholder="写下要保留的进展、决定或疑问">'+esc(note.text)+'</textarea>'+
      '<div data-vm-match role="status" hidden></div><div data-resolution hidden></div><div data-decision hidden></div>'+
      '<small>'+(demoMode?'模拟手记仅保存在此浏览器。':'项目管理员可见。')+'仅记录手记，不修改需求状态、SID 和流量。</small>'+
      '<div class="pj-row"><select name="kind" aria-label="手记类型">'+
      Object.entries(FlowMemory.kinds).map(([k,name])=>'<option value="'+k+'" '+(k===note.kind?'selected':'')+'>'+name+'</option>').join('')+
      '</select><button type="button" class="scene-link" data-pj-cancel>取消</button>'+
      '<button class="primary" type="submit">确认记下</button></div><p role="alert" hidden></p>';
    const shell=host.querySelector('.pc-shell'),controls=[...shell.children],textarea=form.elements.text;
    // Retain the exact outgoing draft until a successful save. This also
    // prevents Enter or repeated clicks on Send from accidentally confirming.
    shell.classList.add('pc-capturing');
    controls.forEach(el=>{el.inert=true;});
    shell.append(form);
    const message=form.querySelector('[role=alert]'),save=form.querySelector('[type=submit]');
    const live=()=>active()&&form.isConnected;
    let find;
    function updateLabel(){
      if(sending||!live())return;
      decision.update(form.elements.kind.value,textarea.value);
      save.disabled=!textarea.value.trim()||decision.missing();
      const same=MemoryPanel.showMatch(form,row,!resolver.selected()&&!decision.selected()&&find?.(form.elements.kind.value,textarea.value,stage));
      save.textContent=resolver.selected()?'确认解决':decision.selected()?'确认更新决定':same?'另记一条':'确认记下';
    }
    const resolver=ProjectResolution.chooser({row,store,form,active:live,changed:updateLabel});
    const decision=ProjectDecision.chooser(form,row,updateLabel);
    function set(){
      save.disabled=!textarea.value.trim();
      edit(textarea.value);
      resolver.update(textarea.value,form.elements.kind.value);
      updateLabel();
    }
    let sending=false;
    // Review only after an explicit handoff to this project. Don't send
    // draft text or block capture on the optional recent-note check.
    function refreshChoices(){
      if(document.hidden||row.archived||row.visibility==='private'||!store.expected)return;
      store.load({limit:30}).then(data=>{
        if(!live()||data.version!==store.expected||data.archived||data.personal)return;
        find=FlowMatches.index([...data.items,...data.heads]);
        decision.receive([...data.items,...data.heads]);
        updateLabel();
      }).catch(()=>{});
    }
    refreshChoices();
    textarea.oninput=form.elements.kind.onchange=set;
    save.disabled=!note.text;
    resolver.update(textarea.value,form.elements.kind.value);
    form.querySelector('[data-pj-cancel]').onclick=()=>{if(!sending&&live())cancel();};
    form.onsubmit=async e=>{
      e.preventDefault();
      if(!live()||sending||save.disabled)return;
      sending=true;form.inert=true;save.textContent='保存中…';
      try{
        if(!store.current()||!store.expected||row.visibility==='private'||row.archived||workspaceState.access?.publicReadOnly)
          throw Error('项目或权限已变化，请重新选择项目。');
        const resolution=resolver.selected(),text=textarea.value.trim();
        const saved=await store.save(resolution?ProjectResolution.command(resolution,text,true):
          decision.selected()?decision.save(text,true):{op:'add',via:'chat',text,kind:form.elements.kind.value});
        if(live())finish(saved);
      }catch(error){
        if(!live())return;
        message.hidden=false;
        message.textContent=error instanceof TypeError?'未收到保存回执。可重试同一条内容，系统会去重。':error.message;
        form.inert=false;sending=false;updateLabel();
        if(error.status===409&&decision.selected())refreshChoices();
      }
    };
    textarea.focus({preventScroll:true});textarea.setSelectionRange(textarea.value.length,textarea.value.length);
    form.scrollIntoView({block:'nearest'});
  }
  return {candidate,preview};
})();
