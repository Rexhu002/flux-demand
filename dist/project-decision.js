'use strict';
// A new decision is independent by default. Offer only the original
// author's visible current threads. Do not send keystrokes to look for one.
globalThis.ProjectDecision=(()=>{
  function candidates(records,personal=false){
    return FlowMemory.latest(records).filter(n=>n.mine===true&&n.kind==='decision'&&n.state==='open'&&
      !!n.personal===personal&&!n.replacedBy&&!FlowMemory.generated(n)&&
      FlowMemory.validId(n.id)&&Number.isSafeInteger(n.version)&&n.version>0).slice(0,12);
  }
  function command(previous,text,reason='',chat=false){
    if(!previous||!candidates([previous],!!previous.personal).length)throw Error('请选择你记录的有效决定。');
    if(FlowMatches.text(previous.text)===FlowMatches.text(text))throw Error('新旧决定相同。只改错字请从原手记点「更正」。');
    return {op:'supersede',id:previous.id,baseVersion:previous.version,text:text.trim(),
      ...(reason.trim()?{reason:reason.trim()}:{}),...(chat?{via:'chat'}:{})};
  }
  function chooser(form,row,changed,prior){
    const area=form.querySelector('[data-decision]');
    const label=n=>[n.segment?'第 '+n.segment+' 段':'未关联分段','v'+n.version,
      activityTime(n.decisionAt||n.at).slice(0,10)].join(' · ');
    let records=[],selected=prior||null,visible=false,dirty=false;
    const key=n=>n.id+'/'+n.version;
    const chosen=()=>selected&&records.find(n=>key(n)===key(selected));
    const missing=()=>!!selected&&!chosen();
    function reset(){
      area.hidden=true;area.replaceChildren();selected=null;visible=false;dirty=false;
    }
    function render(){
      const options=records,defaultLabel='单独记录 · 也可更新已有决定';
      const focused=area.querySelector('input')===document.activeElement;
      area.innerHTML='<select aria-label="是否更新已有决定"><option value="">'+defaultLabel+'</option>'+
        (missing()?'<option value="missing" disabled selected>请重新选择原决定</option>':'')+
        options.map((n,i)=>'<option value="'+i+'" '+(n===chosen()?'selected':'')+'>'+
          esc('更新 · '+FlowEvidence.clip(n.text,48)+' · '+label(n))+'</option>').join('')+
        '</select><div class="vd-previous" hidden><small></small><p></p>'+
        '<input type="text" maxlength="2000" name="decisionReason" placeholder="调整原因（选填）" aria-label="调整原因（选填）"></div>';
      const menu=area.querySelector('select'),panel=area.querySelector('.vd-previous');
      const reason=panel.querySelector('input');
      const describe=()=>{
        panel.hidden=!selected;
        reason.value=selected?.reason||'';
        const item=chosen();
        panel.querySelector('small').textContent=item?'将替代 '+label(item)+'，旧版保留。':
          '所选版本已变化或不在当前列表。请核对后重选，或选择单独记录。';
        panel.querySelector('p').textContent=item?.text||'';
      };
      menu.onchange=()=>{
        const item=menu.value===''?null:options[Number(menu.value)];
        selected=item?{id:item.id,version:item.version,reason:item.id===selected?.id?selected.reason:''}:null;
        describe();
        changed();
      };
      reason.oninput=()=>{
        if(!selected)return;
        selected={...selected,reason:reason.value};changed();
      };
      describe();
      area.hidden=false;visible=true;dirty=false;
      if(focused&&selected)reason.focus({preventScroll:true});
    }
    function update(kind,text){
      if(kind!=='decision'||!text.trim()){
        if(visible||selected)reset();
        return;
      }
      // Keep the version the reader selected even if a tab reports a newer
      // one. Saving stale revisions is rejected, never redirected or added.
      if(!records.length&&!selected){if(visible)reset();return;}
      if(!visible||dirty)render();
      const message=area.querySelector('[data-vd-difference]')||document.createElement('small');
      const pos=globalThis.ProjectSense?.position(text);
      const current=pos&&(hasLinkedExperiment(row)?activeSegment(row).number:null);
      const conflict=pos&&!selected&&records.find(n=>(n.segment||null)===current&&ProjectSense.opposite(pos,ProjectSense.position(n.text)));
      if(!conflict){message.remove();return;}
      message.dataset.vdDifference='';
      message.className='vm-review';
      message.textContent='与「'+FlowEvidence.clip(conflict.text,52)+'」方向相反。替代旧决定时，请在上方选择需要更新的记录。';
      area.append(message);
    }
    function receive(entries){
      const next=candidates(entries,row.visibility==='private');
      if(next.map(key).join(':')!==records.map(key).join(':'))dirty=true;
      records=next;
    }
    function save(text,chat=false){
      if(!chosen())throw Error('所选决定已变化，请重新核对。');
      return command(chosen(),text,selected.reason,chat);
    }
    return {receive,update,save,reset,missing,selected:()=>selected};
  }
  return {candidates,command,chooser};
})();
