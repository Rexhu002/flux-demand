'use strict';
// The review surface only shows explicitly addressed candidates. They are not
// included in search, briefs, model context or the project journal until accepted.
globalThis.ProjectIntake=(()=>{
  const simulated=new Map();
  const canRead=row=>!!row&&rows.includes(row)&&!row.archived&&row.state!=='已结束'&&row.visibility!=='private'&&
    !workspaceState.access?.restricted&&!workspaceState.access?.publicReadOnly&&(demoMode||workspaceState.access?.managementRole);
  const sample=row=>demoMode&&row.id===1001;
  const key=row=>ProjectSpace.userKey()+'/'+row.id;
  const pending=row=>simulated.get(key(row))||[];
  function topic(row){
    const original=ProjectInbox.topic(row);
    if(!demoMode||!canRead(row))return original;
    const items=pending(row);
    return !items.length?original:{...original,observations:{count:items.length,latest:items.at(-1).occurredAt,
      changed:items.filter(s=>s.version!==stamp(row)).length}};
  }
  function stamp(row){
    return ProjectDocs.mark([row.created,row.state,row.sidStart,row.experimentArms,row.updated,row.logs?.length,activeSegment(row).number]);
  }
  function simulate(row){
    if(!sample(row)||pending(row).length)return;
    const segment=activeSegment(row).number,version=stamp(row),day=reportToday();
    const samples=[
      {origin:'message',kind:'blocker',label:'如流 · 推荐卡项目群（模拟）',text:'素材分层明细还缺一份对账结果，先请数据同学核对分区。'},
      {origin:'agent',kind:'hypothesis',label:'公司 Agent（模拟）',text:'策略 C 的转化差异可能与素材类型有关。建议先按素材类型核对样本覆盖。'}
    ];
    simulated.set(key(row),samples.map((s,i)=>({...s,segment,version,demandVersion:'demo',
      occurredAt:new Date(Date.now()-(2-i)*60000).toISOString(),
      id:'demo-source-'+ProjectDocs.mark([row.id,day,segment,s.origin])})));
    document.dispatchEvent(new CustomEvent('project-topics-changed'));
  }
  const count=row=>topic(row)?.observations?.count||0;
  async function queue(row){
    const summary=await ProjectInbox.queue(row);
    if(!demoMode||!canRead(row))return summary;
    const origins={},items=pending(row);
    let changed=0;
    for(const item of items){
      const value=origins[item.origin]??={count:0,changed:0};
      value.count++;
      if(item.version!==stamp(row)){value.changed++;changed++;}
    }
    return {...summary,observations:{count:items.length,origins,changed,latest:items.at(-1)?.occurredAt}};
  }
  function queueMark(data){
    const t=data||{},o=t.observations||{};
    return [t.status,t.groups,t.schedule,t.stale,t.updates,t.newest,o.count,o.changed,o.latest].map(v=>v||'').join('|');
  }
  function outdated(row,answer){
    return !!answer?.queue&&(!row||ProjectInbox.topicsUnavailable()||answer.queueMark!==queueMark(topic(row)));
  }
  const canReply=(row,n)=>sample(row)&&canRead(row)&&n.mine&&!n.personal&&n.state==='open'&&(
    n.kind==='decision'&&n.id==='sample-note-0'&&!n.previousDecision||
    n.kind==='blocker'&&n.origin?.kind==='message'&&n.segment===activeSegment(row).number&&/素材分层|对账|分区/.test(n.text));
  function reply(row,n){
    if(!canReply(row,n)||dialog?.open)return;
    const id='demo-reply-'+ProjectDocs.mark([row.id,n.id,n.version]);
    const existing=pending(row).find(m=>m.id===id);
    const change=n.kind==='decision';
    const next=existing||{id,origin:'message',kind:change?'decision':'progress',label:'如流 · 推荐卡项目群（模拟）',
      occurredAt:new Date().toISOString(),segment:activeSegment(row).number,
      text:change?'决定先单独复核策略 B，再观察两个完整日后一起评审。':'素材分层明细已补齐，分区对账已完成。',
      version:stamp(row),demandVersion:'demo'};
    simulated.set(key(row),[next,...pending(row).filter(m=>m.id!==id)]);
    document.dispatchEvent(new CustomEvent('project-topics-changed'));
    void open(row);
  }
  const name=(row,n)=>n?'待收录 '+n:sample(row)?'模拟群消息':'待收录';
  function button(row){
    if(!canRead(row))return '';
    const n=count(row);
    return '<button class="v-link vi-link" type="button" data-intake="'+row.id+'"'+(!n&&!sample(row)?' hidden':'')+'>'+name(row,n)+'</button>';
  }
  document.addEventListener('project-topics-changed',()=>{
    for(const button of document.querySelectorAll('[data-intake]')){
      const row=rows.find(r=>String(r.id)===button.dataset.intake);
      if(!canRead(row)){button.hidden=true;continue;}
      const n=count(row);
      button.textContent=name(row,n);button.hidden=!n&&!sample(row);
    }
  });
  document.addEventListener('click',event=>{
    const b=event.target.closest?.('button[data-intake]');
    if(!b||b.disabled)return;
    const row=rows.find(r=>String(r.id)===b.dataset.intake);
    if(canRead(row))void open(row);
  });
  const group=item=>item.origin==='agent'?'AI 推断':item.origin==='message'?'群消息':'系统摘要';
  const kindName=kind=>FlowMemory.kinds[kind];
  const opt=(id,text,selected)=>'<option value="'+esc(id)+'"'+(selected?' selected':'')+'>'+esc(text)+'</option>';
  let dialog;
  async function open(row,scope){
    if(dialog?.open||!canRead(row))return;
    const origin=scope&&scope!=='all'?scope:null;
    if(origin&&!['message','agent','system'].includes(origin))return;
    const store=FlowMemoryStore.open(row),id=row.id;
    const d=dialog=document.createElement('dialog');
    const active=()=>d.open&&store.current()&&canRead(row);
    const control=new AbortController();
    let pendingWrite=false,items,total,selected=0,loadKey=0,resolver,decision,earlier=[],missingDecisions=false;
    const isDecision=item=>item.origin==='message'&&item.kind==='decision';
    const drafts=new Map();
    d.className='vm-dialog vi-dialog';d.setAttribute('aria-labelledby','vi-title');
    const heading=origin?{message:'核对群消息',agent:'核对 AI 线索',system:'核对系统摘要'}[origin]:'收录项目线索';
    d.innerHTML='<form><header><h2 id="vi-title">'+heading+'</h2>'+
      '<button type="button" class="iconbtn" data-vi="close" aria-label="关闭待收录线索">'+icon('close')+'</button></header>'+
      '<div class="vm-scroll" data-vi-body>读取中…</div><div role="alert" class="vm-issue"></div><footer hidden></footer></form>';
    document.body.append(d);d.showModal();
    const form=d.querySelector('form'),scroll=d.querySelector('[data-vi-body]'),note=d.querySelector('.vm-issue'),foot=d.querySelector('footer');
    function revealTask(){
      const label=form.elements.checkTask?.closest('label');
      if(!d.open||!label||label.hidden)return;
      // Keep the newly offered choice above the fixed actions. Move just the
      // inner scroller, and never move focus away from the original checkbox.
      const shift=label.getBoundingClientRect().bottom-scroll.getBoundingClientRect().bottom+12;
      if(shift>0)scroll.scrollTop+=Math.ceil(shift);
    }
    window.addEventListener('resize',()=>{
      if(document.activeElement?.matches('[data-resolution] input,[name=checkTask]'))revealTask();
    },{signal:control.signal});
    const close=()=>{if(d.open)d.close();};
    window.addEventListener('hashchange',close,{signal:control.signal});
    document.addEventListener('project-topics-changed',()=>{if(!active())close();},{signal:control.signal});
    d.oncancel=e=>{e.preventDefault();if(!pendingWrite)leave();};
    d.onclose=()=>{control.abort();resolver?.reset();d.remove();if(dialog===d)dialog=null;};
    function capture(){
      const current=items?.[selected],f=form.elements;
      if(!current||!f.text)return;
      const kind=f.kind.value;
      if(f.text.value.trim()!==current.text||kind&&kind!==current.kind||current.kind==='decision'&&kind||f.follow?.checked)
        drafts.set(current.id,{kind,text:f.text.value,replacement:decision?.selected(),follow:!!f.follow?.checked});
      else drafts.delete(current.id);
    }
    function leave(){
      capture();
      if(!drafts.size||!active())return close();
      foot.innerHTML='<span>关闭会丢弃 '+drafts.size+' 条编辑，原线索仍可核对</span>'+
        '<button type="button" class="outline" data-vi="back">继续编辑</button>'+
        '<button type="button" class="primary" data-vi="discard">放弃编辑</button>';
      foot.querySelector('[data-vi=back]').focus();
    }
    function verb(){
      if(decision?.selected())return '确认更新决定';
      if(resolver?.selected())return '确认解决';
      return scroll.querySelector('[data-vm-match]:not([hidden])')?'另收一条':'收为手记';
    }
    function footer(confirm=false){
      foot.hidden=false;
      foot.innerHTML=confirm?'<span>忽略后将清除这条摘要</span><button type="button" class="outline" data-vi="back">返回</button>'+
        '<button type="button" class="primary" data-vi="ignore">确认忽略</button>':
        '<button type="button" class="v-link" data-vi="skip">忽略</button><button type="button" class="outline" data-vi="close">稍后核对</button>'+
        '<button type="submit" class="primary"'+(items[selected].demandVersion!==store.expected||decision?.missing()||
          !form.elements.kind?.value||!form.elements.text?.value.trim()?' disabled':'')+'>'+
          verb()+'</button>';
    }
    function show(){
      const item=items[selected];
      resolver?.reset();resolver=null;
      decision?.reset();decision=null;
      note.textContent='';
      const draft=drafts.get(item.id)||item;
      const choose=items.length>1?'<select name="choice" aria-label="选择待收录线索">'+
        items.map((s,i)=>opt(String(i),(i+1)+' / '+total+' · '+group(s)+' · '+kindName(s.kind)+' · '+FlowEvidence.clip(s.text,22),i===selected)).join('')+'</select>':'';
      const agent=item.origin==='agent';
      const lock=item.demandVersion!==store.expected;
      const type=agent?'<input type="hidden" name="kind" value="hypothesis"><b class="vi-kind">待验证</b>':
        '<select name="kind" required>'+(item.kind==='decision'?opt('','请核对是否已决定',!drafts.has(item.id)):'')+
          Object.keys(FlowMemory.intakeKinds).map(k=>opt(k,kindName(k),draft.kind===k&&(k!=='decision'||drafts.has(item.id)))).join('')+'</select>';
      scroll.innerHTML='<div class="vi-project"><strong>AD-'+id+' · '+esc(row.title)+'</strong><small>'+total+' 条待收录</small></div>'+choose+
        '<div class="vi-source"><div><b>'+group(item)+'</b> '+esc(item.label)+'</div><small>'+esc(activityTime(item.occurredAt))+' 北京时间'+
        (item.segment?' · 第 '+item.segment+' 段':' · 未关联实验段')+'</small></div>'+
        (lock?'<p class="vi-warning">项目已有更新，请刷新工作台再核对。</p>':item.changed?
          '<label class="vi-warning"><input type="checkbox" name="changed" required> 项目收到线索后有变化。我已核对最新项目，仍按来源时间收录。</label>':'')+
        '<label>收录内容<textarea name="text" rows="4" required maxlength="500">'+esc(draft.text)+'</textarea></label>'+
        '<details class="vi-before"'+(draft.text===item.text?' hidden':'')+'><summary>核对原摘要</summary><p>'+esc(item.text)+'</p></details>'+
        '<label class="vi-type">收录为'+type+'</label>'+
        '<div data-vm-match role="status" hidden></div><div data-resolution hidden></div><div data-decision hidden></div>'+
        (lock?'':'<label class="vi-next"><input type="checkbox" name="follow"'+(draft.follow?' checked':'')+'>'+
          '<span>收录后起草跟进</span><small>需另行保存</small></label>'+
          '<label class="vi-next" hidden><input type="checkbox" name="checkTask">'+
            '<span>解决后核对原跟进</span><small>需另行保存</small><span class="vi-task"></span></label>')+
        (!lock&&isDecision(item)&&missingDecisions?'<div class="vi-warning">暂时无法核对原决定。可以单独记录或 <button type="button" data-vi="retry" class="v-link">重新读取</button></div>':'')+
        '<small>'+(agent?'AI 推断会保留来源，需另行复核。':'内容可修改，来源与时间会保留。')+
        '收录后项目管理员可见，不会改变状态、SID 或流量。</small>'+
        (demoMode?'<small>仅演练 · 线索在本页模拟，已收录的手记保存在此浏览器。</small>':'');
      footer();scroll.scrollTop=0;
      const f=form.elements;
      if(f.choice)f.choice.onchange=()=>{capture();selected=+f.choice.value;show();};
      function sync(){
        if(!foot.querySelector('[data-vi=retry]'))note.textContent='';
        if(f.follow){
          const original=resolver?.selected(),skip=!f.kind.value||!!original;
          f.follow.closest('label').hidden=skip;
          if(skip)f.follow.checked=false;
          f.follow.nextElementSibling.textContent=f.kind.value==='hypothesis'?'收录后起草复核事项':'收录后起草跟进';
          const task=original&&ProjectMemoryFollow.eligible(row)&&ProjectMemoryFollow.linked(row,original);
          const key=task&&task.status!=='已处理'?task.id:'';
          const reviewLabel=f.checkTask.closest('label'),show=key&&reviewLabel.hidden;
          reviewLabel.hidden=!key;
          reviewLabel.querySelector('.vi-task').textContent=key?FlowEvidence.clip(task.text,72):'';
          if(show)requestAnimationFrame(revealTask);
          if(!key||f.checkTask.value!==key)f.checkTask.checked=false;
          f.checkTask.value=key;
        }
        const same=!lock&&!resolver?.selected()&&!decision?.selected()&&(f.kind.value||item.kind)===item.kind&&
          FlowMatches.text(f.text.value)===FlowMatches.text(item.text);
        MemoryPanel.showMatch(form,row,same&&item.related);
        const action=foot.querySelector('[type=submit]');
        if(action){
          action.textContent=verb();
          action.disabled=lock||!!decision?.missing()||!f.kind.value||!f.text.value.trim();
        }
      }
      if(!lock&&FlowRecovery.acceptsMessage(item))
        resolver=ProjectResolution.chooser({form,row,store,active,message:item,changed:sync});
      if(!lock&&isDecision(item)){
        const current=hasLinkedExperiment(row)?activeSegment(row).number:null;
        decision=ProjectDecision.chooser(form,row,sync,draft.replacement);
        decision.receive(earlier.filter(n=>FlowMemory.replacementAllowed(item,n,current)));
      }
      const update=()=>{
        resolver?.update(f.text.value,f.kind.value);
        // Clearing the excerpt before pasting a correction must not silently
        // turn a selected replacement into a separate new decision.
        if(f.kind.value!=='decision'||f.text.value.trim())decision?.update(f.kind.value,f.text.value);
        sync();
      };
      f.text.oninput=()=>{scroll.querySelector('.vi-before').hidden=f.text.value.trim()===item.text;update();};
      f.kind.onchange=update;update();
    }
    async function load(){
      const seq=++loadKey;
      try{
        const local=demoMode&&pending(row).filter(i=>!origin||origin===i.origin);
        const response=demoMode?{items:local.map(i=>({...i,changed:i.version!==stamp(row)})),count:local.length}:
          await ProjectInbox.observations(row,null,null,origin);
        if(origin&&response.items.some(i=>i.origin!==origin))
          throw Error('当前服务未按来源筛选，请回到「待收录」核对全部线索。');
        if(demoMode){
          const find=FlowMatches.index((await store.load({limit:100})).items);
          for(const i of response.items)i.related=find(i.kind,i.text,i.segment);
        }
        // Read once for the whole review queue. Only explicit decision
        // messages can offer a link. No request on typing or switching rows.
        earlier=[];missingDecisions=false;
        if(response.items.some(isDecision)){
          try{
            const page=await store.load({kind:'decision',limit:100});
            if(page.version===store.expected)earlier=page.items;
            else missingDecisions=true;
          }catch(error){
            if([401,403,404].includes(error.status))throw error;
            missingDecisions=true;
          }
        }
        if(!active()||seq!==loadKey)return close();
        items=response.items;total=response.count;
        for(const id of drafts.keys())if(!items.some(s=>s.id===id))drafts.delete(id);
        if(!items.length){close();toast('这条线索已处理或不可用。');void ProjectInbox.refreshCounts();return;}
        selected=Math.min(selected,items.length-1);
        show();
      }catch(e){
        if(!active())return close();
        scroll.textContent=e.message;foot.hidden=false;
        foot.innerHTML='<button class="outline" type="button" data-vi="retry">重新读取</button>';
      }
    }
    async function submit(accept){
      if(pendingWrite||!active())return;
      const item=items[selected],f=form.elements;
      const payload={decision:accept?'accept':'ignore',demandVersion:item.demandVersion};
      if(accept){
        if(store.expected!==item.demandVersion||!form.reportValidity())return;
        const text=f.text.value.trim();
        if(!text){note.textContent='请保留要记下的内容。';f.text.focus();return;}
        Object.assign(payload,{text,kind:f.kind.value,...(item.changed?{confirmChanged:true}:{})});
        const linked=resolver?.selected();
        if(linked)payload.resolution={id:linked.id,version:linked.version};
        if(decision?.selected()){
          try{
            const c=decision.save(text);
            payload.replacement={id:c.id,version:c.baseVersion,...(c.reason?{reason:c.reason}:{})};
          }catch(error){note.textContent=error.message;return;}
        }
      }
      // The draft is a separate local action. This setting is never sent to
      // the connector, reused on another item, or applied when ignoring one.
      const follow=accept&&!payload.resolution&&!!f.follow?.checked;
      const task=accept&&payload.resolution&&f.checkTask?.checked&&f.checkTask.value;
      pendingWrite=true;form.inert=true;
      try{
        let result;
        if(demoMode){
          if(accept)result=await store.simulate(item,payload);
          simulated.set(key(row),pending(row).filter(i=>i.id!==item.id));
          document.dispatchEvent(new CustomEvent('project-topics-changed'));
        }else{
          result=await ProjectInbox.observations(row,item.id,payload);
          void ProjectInbox.refreshCounts();
        }
        if(!active())return close();
        if(accept)ProjectSync.announce(store.key,id);
        let hint=!accept?'已忽略，未记入项目':result.replayed?'此模拟消息已收录过，未重复写入':
          payload.resolution?'原阻塞已解决，群消息来源已保留':
          payload.replacement?'已更新决定，原版本和两次来源均可回查':'已收录，可在项目记忆中查看';
        drafts.delete(item.id);
        if(task){
          const expected=ProjectMemoryFollow.key(row,payload.resolution.id);
          hint='已收录，跟进有变化。可在项目记忆核对原记录。';
          try{
            if(result.memoryId===payload.resolution.id&&ProjectMemoryFollow.openReview(task,expected))hint='';
          }catch{hint='已收录，暂时无法打开跟进。请在项目记忆中核对。';}
        }else if(follow){
          // Only offer the exact text that was reviewed. Failure to re-read a
          // receipt must not look like a failed acceptance or invite a retry.
          try{
            const ref={id:result.memoryId,version:(payload.replacement?.version||0)+1};
            const n=await ProjectMemoryFollow.verify(row,ref);
            if(!active())return close();
            if(n.kind!==payload.kind||n.text!==payload.text)throw Error();
            // A duplicate receipt must not navigate away from edits to
            // another queued candidate. Keep the current review dialog open.
            if(total>1&&ProjectMemoryFollow.linked(row,n))hint='这条手记已有跟进，可在项目记忆中查看。';
            else{ProjectMemoryFollow.draft(row,n);hint='';}
          }catch{
            hint='手记已收录，暂未起草跟进。请在项目记忆中核对最新版本。';
          }
        }
        if(hint)toast(hint);
        if(total>1)await load();
        else close();
      }catch(e){
        if(!active())return close();
        note.textContent=e.message;
        if(!foot.querySelector('[data-vi=retry]'))foot.insertAdjacentHTML('afterbegin','<button type="button" data-vi="retry" class="v-link">重新读取</button>');
      }finally{pendingWrite=false;form.inert=false;}
    }
    form.onsubmit=e=>{e.preventDefault();if(foot.querySelector('[type=submit]'))void submit(true);};
    form.onclick=e=>{
      const act=e.target.closest('[data-vi]')?.dataset.vi;
      if(pendingWrite)return;
      if(act==='close')leave();
      if(act==='discard')close();
      if(act==='skip'||act==='back')footer(act==='skip');
      if(act==='retry'){capture();void load();}
      if(act==='ignore')void submit(false);
    };
    // Following an existing queue link never seeds another rehearsal.
    if(demoMode&&!scope)simulate(row);
    await load();
  }
  function related(row,{origin,segment,around,since,kind}){
    if(!canRead(row)||segment||around||since||kind||!count(row))return;
    const what={message:'群消息',agent:'AI 线索',system:'系统摘要'}[origin];
    if(what)return {key:'还有哪些'+what+'待收录？',label:'查待收录的'+what};
  }
  return {topic,button,open,queue,queueMark,outdated,related,canReply,reply};
})();
