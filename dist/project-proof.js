'use strict';
// Shared view for an existing report citation. It never requests a new
// experiment run. Do not turn an adjusted range into an unqualified result.
globalThis.ProjectProof=(()=>{
  const rule=FlowProof;
  const refsFor=row=>{try{return demandReferences(row);}catch{return [];}};
  const join=xs=>xs.filter(Boolean).join(' · ');
  const stamp=r=>FlowStory.time(r.at).slice(0,16);
  const clip=s=>FlowEvidence.clip(s,100);
  const method=r=>r.method==='did'?'DID':'普通实验';
  const origin=r=>r.source==='external'?'外部取数':'工作区数据';
  function scope(r){
    const w=rule.didWindow(r);
    return join(['第 '+r.segment+' 段',method(r),origin(r),r.places.join('、'),
      w&&'空转期 '+w.start+(w.start===didBaselineEnd(w)?'':' 至 '+didBaselineEnd(w)),w&&'生效日 '+w.intervention,
      w&&'干预后 '+didPostPeriod(w),
      r.period?'引用范围 '+referencePeriodText(r.period):!w&&'日期详见引用原文']);
  }
  function preview(r){
    return '<small>'+esc(scope(r))+'</small><details><summary>引用时的实验明细</summary>'+
      '<div class="vp-data">'+referencePreview(r.lines)+'</div></details>';
  }
  function picker(row,n,selected){
    if(n.kind!=='hypothesis'||n.personal||row.visibility==='private')return '';
    const list=rule.available(refsFor(row),n);
    if(!list.length)return '';
    return '<div class="vp-pick"><label>已保存的实验引用（选填）<select name="evidence">'+
      '<option value="">不关联实验引用</option>'+list.map((r,i)=>{
        const label=join([stamp(r).slice(5),'第 '+r.segment+' 段',method(r),r.period?.range==='filter'?'筛选':origin(r)]);
        return '<option value="'+i+'"'+(selected&&rule.key(selected)===rule.key(r)?' selected':'')+'>'+esc(clip(label))+'</option>';
      }).join('')+'</select></label><div class="vp-preview"></div></div>';
  }
  function attach(form,row,n,planned){
    const select=form.elements.evidence;
    if(!select)return ()=>({});
    const list=rule.available(refsFor(row),n);
    const area=form.querySelector('.vp-preview');
    const current=()=>select.value===''?null:list[Number(select.value)];
    let signature='';
    function update(){
      const ref=current();
      if(!ref){signature='';area.innerHTML='';return;}
      try{
        signature=rule.attach(list,n,rule.choice(ref)).mark;
        area.innerHTML=preview(ref);
      }catch{
        signature='';select.value='';
        area.textContent='这份引用无法唯一定位，请改选其他引用，或不关联。';
      }
    }
    if(planned&&!current())area.textContent='原引用已更新，请重新选择。';
    else update();
    select.onchange=update;
    return ()=>{
      const ref=current();
      if(!ref)return {};
      const reference=rule.choice(ref);
      if(rule.attach(refsFor(row),n,reference).mark!==signature)throw Error('这条引用在复核时发生变化，请重新打开核对。');
      return {reference};
    };
  }
  function saved(row,n,history=false){
    const proof=n.verificationRef;
    if(!proof)return '';
    const {snapshot,previous,notice}=rule.find(refsFor(row),proof);
    const title='复核引用 · '+stamp(proof)+(previous?' · 历史版本':'');
    if(!snapshot)return '<div class="vp-saved"><b>'+esc(title)+'</b><small>'+esc(rule.label(proof))+'</small>'+
      '<small class="vm-review">'+esc(notice)+'</small></div>';
    return '<div class="vp-saved"><b>'+esc(title)+'</b>'+preview(snapshot)+
      (!history&&!row.archived&&hasLinkedExperiment(row)?
        '<a data-open-reference class="v-link" href="'+esc(referenceLink(row,snapshot))+'">核对原始口径 →</a>':'')+'</div>';
  }
  function text(row,n){
    const proof=n.verificationRef;
    if(!proof)return '';
    const {snapshot,notice}=rule.find(refsFor(row),proof);
    return join(['复核引用',stamp(proof),snapshot?scope(snapshot):rule.label(proof),notice]);
  }
  // Only use the edition attached to this exact review. Never live-read
  // the current experiment or silently select the nearest available date.
  function recall(row,n){
    const proof=n.verificationRef;
    if(!proof||n.kind!=='hypothesis'||!['supported','refuted'].includes(n.state)||n.personal||row.visibility==='private')
      return {notice:n.kind==='hypothesis'&&n.state==='open'?'这条假设尚未复核。':'这条记录未关联可查阅的实验引用。'};
    const {snapshot,previous,notice}=rule.find(refsFor(row),proof);
    const label=join(['复核引用',stamp(proof),previous&&'历史版本']);
    if(!snapshot)return {caption:join([label,rule.label(proof)]),notice};
    return {caption:join([label,scope(snapshot)]),lines:snapshot.lines.slice(),
      notice:'仅展示复核时保存的数据。'+(proof.exploratory?'调整过观察范围，属于探索性分析。':'')};
  }
  function measurement(line){
    return line.measurement?.length?'<div class="vp-data vp-recall">'+referencePreview(line.measurement)+'</div>':'';
  }
  function slot(ref){
    return '<div class="vp-slot" data-vp-id="'+esc(ref.id)+'" data-vp-at="'+esc(ref.at)+'" hidden></div>';
  }
  function mount(root,row){
    const hosts=[...root.querySelectorAll('[data-vp-id]')];
    if(!hosts.length||row.visibility==='private'||workspaceState.access?.restricted)return;
    const store=FlowMemoryStore.open(row);
    let seq=0;
    async function read(){
      if(document.hidden||!hosts[0].isConnected||!store.current())return;
      const request=++seq;
      const batch=await store.load({kind:'hypothesis',limit:100}).catch(()=>null);
      if(seq!==request||!hosts[0].isConnected||!store.current())return;
      if(!batch||store.expected!==batch.version){
        for(const host of hosts){host.replaceChildren();host.hidden=true;host.onclick=null;}
        return;
      }
      paint(hosts,row,store,batch);
    }
    ProjectSync.watch(root,row,read);
    return read();
  }
  function paint(hosts,row,store,batch){
    const shared=batch.items.filter(n=>!n.personal&&n.state!=='withdrawn');
    const refs=refsFor(row);
    for(const host of hosts){
      const ref=refs.find(r=>r.id===host.dataset.vpId&&r.at===host.dataset.vpAt);
      if(!ref)continue;
      const linked=shared.filter(n=>n.verificationRef?.id===ref.id&&rule.find(refs,n.verificationRef).snapshot);
      const open=row.archived||workspaceState.access?.publicReadOnly?[]:
        shared.filter(n=>n.mine&&rule.available([ref],n).length);
      function render(choose=false){
        if(!host.isConnected||!store.current())return;
        const expanded=host.querySelector('details')?.open;
        const action=(i,s)=>'<button type="button" class="v-link" data-vp-choice="'+i+'">'+esc(s)+'</button>';
        const links=linked.map(n=>'<a class="v-link" href="'+esc(ProjectSpace.path(row,'memory',n.id,n.version))+'">'+
          esc(join([FlowMemory.stateName(n),n.verificationRef.at!==ref.at?'引用旧版':'',clip(n.text)]))+' →</a>').join('');
        host.innerHTML=(links?'<details'+(expanded?' open':'')+'><summary>关联复核 · '+linked.length+'</summary>'+links+'</details>':'')+
          (choose?'<div class="vp-options">选择要复核的想法 '+action(-2,'收起')+
            open.map((n,i)=>action(i,join([n.segment?'第 '+n.segment+' 段':'未标记分段',clip(n.text)]))).join('')+'</div>':
            open.length?action(open.length===1?0:-1,'用此引用复核假设'):'');
        host.hidden=!host.innerHTML;
      }
      host.onclick=e=>{
        const button=e.target.closest('[data-vp-choice]');
        if(!button||!host.isConnected||!store.current())return;
        const i=Number(button.dataset.vpChoice);
        if(i<0){
          render(i===-1);
          if(i===-1){
            host.scrollIntoView({block:'center'});
            host.querySelector('[data-vp-choice="0"]')?.focus({preventScroll:true});
          }else host.querySelector('[data-vp-choice="-1"]')?.focus({preventScroll:true});
          return;
        }
        if(open[i])MemoryPanel.review(row,open[i],null,null,rule.choice(ref));
      };
      render(open.length>0&&!!host.querySelector('.vp-options'));
    }
  }
  return {picker,attach,saved,text,slot,mount,recall,measurement};
})();
