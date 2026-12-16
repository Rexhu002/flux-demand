'use strict';

// Report-only preferences. Never write these to an experiment or a shared template.
const reportDates=(()=>{
  const choices=new Map(),stamps=new Map(),previous=new Map(),maxExcluded=366;
  // Keep an ephemeral pointer to the scope before an exploratory date change.
  // No extra SID rows are serialized into the report or browser history.
  const origins=new WeakMap();
  const original=stage=>origins.get(stage);
  const reasons=['数据延迟','数据错误','流量调整','策略变更','故障恢复','活动影响'];
  const reasonText=period=>period?.excluded?.length?
    (reasons.includes(period.reason)?'手动排除 · '+period.reason:'手动排除，未补充原因'):'';
  const exploration=period=>period?.range==='filter'?['探索性筛选',reasonText(period)].filter(Boolean).join(' · '):'';
  // Only bounded, pre-defined labels enter history. Never store a user's free text there.
  function metadata(period){
    const at=period.adjustedAt;
    return {...(period.excluded?.length&&reasons.includes(period.reason)?{reason:period.reason}:{}),
      ...(typeof at==='string'&&at.length===24&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at?{adjustedAt:at}:{})};
  }
  // A visit belongs to one browser history entry. A shared URL and a citation
  // never inherit this temporary filter. Avoid carrying IDs or labels in the URL.
  function scopeStamp(scope,stage){
    const owner=typeof workspaceState!=='undefined'&&workspaceState?.access?.preferenceOwner;
    if(!owner)return '';
    const raw=JSON.stringify([owner,typeof demoMode!=='undefined'&&demoMode,scope.key,scope.options,
      stage.start,stage.sidStart,stage.closed,stage.launchDate,stage.expStart,stage.expStartMode,
      stage.expEnd,stage.priorSwitchDays,stage.didWindows,stage.experimentId,stage.sid,
      stage.experimentArms?.map(a=>[a.role,a.sid]).sort()]);
    // Equality check only. Revalidate permissions, dates and placements on the freshly loaded stage.
    let a=2166136261,b=5381;
    for(let i=0;i<raw.length;i++){
      const x=raw.charCodeAt(i);
      a=Math.imul(a^x,16777619);b=Math.imul(b,33)^x;
    }
    return (a>>>0).toString(36)+'/'+(b>>>0).toString(36);
  }
  function remember(row,source){
    if(typeof history==='undefined'||!row||row.visibility==='private'||typeof viewingSegment==='undefined')return;
    const [path,query]=String(window?.location?.hash||'').split('?');
    if(!/^#experiments(?:\/\d+\/\d+)?$/.test(path)||new URLSearchParams(query).has('ref'))return;
    const stage=overviewStage(row,viewingSegment?.id===row.id&&row.segmentHistory?.find(s=>s.number===viewingSegment.number)||activeSegment(row));
    const scope=reportPlacementScope(companyId,row.id,stage),stamp=scopeStamp(scope,stage);
    if(!stamp)return;
    const target='#experiments/'+row.id+'/'+stage.number;
    const selected=scope.selected.length===scope.options.length?[]:scope.selected.map(p=>scope.options.indexOf(p));
    const previous=typeof lastReportSource!=='undefined'&&lastReportSource?.scope===JSON.stringify([companyId,String(row.id),String(stage.number)])?lastReportSource.source:'';
    const visit={stamp,method:experimentAnalysisMethod,source:source||previous,selected,
      ordinary:get(scope,'ordinary'),did:get(scope,'did')};
    try{
      const state=path===target?history.state:null;
      const params=new URLSearchParams(path===target?query:'');
      if(params.has('source')){
        params.set('method',visit.method);
        if(visit.source)params.set('source',visit.source);
      }
      history.replaceState({...state,reportFilter:visit},'',target+(params.size?'?'+params:''));
    }catch{/* An unavailable History API must never prevent reading a report. */}
  }
  // The same segment number may be edited in place. Never keep a range across
  // a change in SID membership or experiment dates, even without a full reload.
  function reconcile(scope,stage){
    const stamp=scopeStamp(scope,stage),id=key(scope,'config');
    if(!stamp)return;
    const old=stamps.get(id);
    stamps.set(id,stamp);
    if(!old||old===stamp)return;
    const hadDates=get(scope,'ordinary')||get(scope,'did');
    clear(scope,'ordinary');clear(scope,'did');
    if(hadDates)scope.restoreNotice='实验分组或日期已变化，已清空上次的日期筛选。';
  }
  function restore(scope,stage){
    if(typeof history==='undefined')return null;
    const visit=history.state?.reportFilter;
    if(!visit?.stamp||visit.stamp!==scopeStamp(scope,stage)||!['ordinary','did'].includes(visit.method))return null;
    const selected=visit.selected;
    if(!Array.isArray(selected)||selected.length>scope.options.length||new Set(selected).size!==selected.length||
      selected.some(i=>!Number.isInteger(i)||i<0||i>=scope.options.length))return null;
    const checked={};
    for(const method of ['ordinary','did']){
      const period=visit[method];
      if(!period)continue;
      const bounds=limits(stage,method);
      if(!bounds||!Array.isArray(period.excluded)||period.excluded.length>maxExcluded||
        period.excluded.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||revDay(d,0)!==d))return null;
      const result=inspect(bounds,period.start,period.through,period.excluded);
      if(!result.period||result.period.excluded.length!==period.excluded.length)return null;
      checked[method]={...result.period,...metadata(period)};
    }
    stamps.set(key(scope,'config'),visit.stamp);
    if(selected.length)reportPlacementSelections.set(scope.key,selected.map(i=>scope.options[i]));
    else reportPlacementSelections.delete(scope.key);
    for(const method of ['ordinary','did']){
      if(checked[method])set(scope,method,checked[method]);else clear(scope,method);
    }
    return {method:visit.method,source:['workspace','external'].includes(visit.source)?visit.source:''};
  }
  const key=(scope,method)=>JSON.stringify([scope.key,method,
    typeof workspaceState!=='undefined'&&workspaceState?.access?.preferenceOwner,typeof demoMode!=='undefined'&&demoMode]);
  const get=(scope,method)=>choices.get(key(scope,method));
  function set(scope,method,period){
    const id=key(scope,method);
    previous.delete(id);
    choices.set(id,period);
  }
  function clear(scope,method){
    const id=key(scope,method);
    previous.delete(id);
    choices.delete(id);
  }
  const latest=(...dates)=>dates.filter(Boolean).sort().at(-1);
  const earliest=(...dates)=>dates.filter(Boolean).sort()[0];
  const count=(a,b)=>a&&b&&a<=b?1+(Date.parse(b)-Date.parse(a))/86400000:0;
  const dayIn=(date,range)=>date>=range.start&&date<=range.through;
  function limits(stage,method){
    const did=method==='did',w=did&&currentDidWindow(stage);
    if(did&&(!w||!validDidWindow(w)))return null;
    const cal=did?didCalendar(stage,w):experimentCalendar(stage);
    const end=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
    const through=earliest(cal.last,stage.expEnd,end,w?.end);
    let start=did?latest(w.start,cal.first):latest(cal.first,stage.expStart,cal.launch&&revDay(cal.launch,1));
    if(!start){
      for(const list of [stage.dailyMeasurements,stage.sidDaily,...(stage.metricGroups||[]).map(g=>g.days)])
        for(const d of Array.isArray(list)?list:[])if(d.date&&(!start||d.date<start))start=d.date;
    }
    if(!start||start>through)return null;
    const blocked=[...cal.excluded.keys()].filter(d=>d>=start&&d<=through);
    return {start,through,blocked,...(did?{preEnd:didBaselineEnd(w),cut:w.intervention}:{})};
  }
  const usable=(date,b)=>dayIn(date,b)&&!b.blocked.includes(date)&&(!b.cut||date<=b.preEnd||date>b.cut);
  function inspect(b,from,to,omit){
    if(!from||!to||![from,to].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&revDay(d,0)===d))return {error:'请填全有效的开始和结束日期。'};
    if(from>to)return {error:'开始日期不能晚于结束日期。'};
    if(from<b.start||to>b.through)return {error:'日期应在本段可分析范围内。'};
    const excluded=[...new Set(omit)].filter(d=>d>=from&&d<=to&&usable(d,b)).sort();
    if(excluded.length>maxExcluded)return {error:'最多排除 366 天，请缩小日期范围。'};
    const skipped=new Set([...b.blocked,...excluded]);
    const days=(a,z)=>count(a,z)-[...skipped].filter(d=>d>=a&&d<=z).length;
    const pre=b.cut?days(from,earliest(to,b.preEnd)):0,post=b.cut?days(latest(from,revDay(b.cut,1)),to):days(from,to);
    if(b.cut&&(!pre||!post))return {error:'DID 需要空转期和干预后各保留至少一天。'};
    if(!post)return {error:'没有可分析日期，请至少保留一天。'};
    return {period:{start:from,through:to,excluded,range:'filter'},pre,post};
  }
  function project(stage,period,method){
    if(period?.range!=='filter'&&!(method==='did'&&period?.range==='overview'))return stage;
    const skip=new Set(period.excluded);
    const rows=list=>Array.isArray(list)?list.filter(d=>dayIn(d.date,period)&&!skip.has(d.date)):list;
    // Keep original editor indices when both placement and date filters are applied.
    const groups=new Map((stage.metricGroups||[]).map(g=>[g,{...g,days:rows(g.days)}]));
    const original=stage.reportOriginal;
    const filtered={...stage,reportDateFilter:period,reportPeriod:period,control:'',treatment:'',
      ...(method==='ordinary'?{expStart:latest(stage.expStart,period.start),expEnd:earliest(stage.expEnd,period.through)}:{}),
      dailyMeasurements:rows(stage.dailyMeasurements),sidDaily:rows(stage.sidDaily),
      dailyRevisions:rows(stage.dailyRevisions),metricGroups:stage.metricGroups?.map(g=>groups.get(g)),
      ...(original?{reportOriginal:{...original,metricGroups:original.metricGroups?.map(g=>groups.get(g)||g)}}:{})};
    origins.set(filtered,stage);
    return filtered;
  }
  function label(period){
    return period?.range==='filter'?'统计日期 '+period.start+' 至 '+period.through+
      (period.excluded?.length?' · 已排除 '+period.excluded.join('、'):'')+' · '+exploration(period):'';
  }
  function note(period){
    const text=label(period);
    return text?'<p class="exp-note">'+esc(text)+'</p>':'';
  }
  function button(scope,stage,method,period){
    const b=limits(stage,method),custom=period?.range==='filter'||period?.range==='overview',excluded=period?.excluded||[];
    const short=d=>d.slice(period.start.slice(0,4)===period.through.slice(0,4)?5:0).replaceAll('-','/');
    const text=period?.start?short(period.start)+' – '+short(period.through):'全部完整日';
    const info=JSON.stringify({key:scope.key,method,b,period});
    const icon='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>';
    const hint=b?label(period)||'选择统计范围或排除异常日':method==='did'?'请先配置有效的 DID 时间窗口':'当前分段暂无完整日';
    return '<span class="rd-filter" data-rd="'+esc(info)+'"><button type="button" class="outline rd-open" aria-haspopup="dialog" title="'+esc(hint)+'" '+(b?'':'disabled')+'>'+
      icon+'统计日期 <b>'+esc(b?text:'暂无可选日')+'</b>'+(excluded.length?'<em>已排除 '+excluded.length+' 天</em>':'')+'</button>'+
      (custom?'<button type="button" class="rd-reset" aria-label="清空日期筛选" title="清空日期筛选">×</button>':'')+
      (previous.has(key(scope,method))?'<button type="button" class="scene-link rd-undo" aria-label="撤销上次日期调整">撤销</button>':'')+'</span>';
  }
  function update(trigger,info,period,undo=false){
    if(!trigger.isConnected){
      if(typeof toast==='function')toast('实验报告已更新，请重新选择日期。');
      return;
    }
    const id=key(info,info.method),old=choices.get(id);
    if(undo){
      if(!previous.has(id))return;
      period=previous.get(id);
    }
    if(period)set(info,info.method,period);else clear(info,info.method);
    if(!undo&&JSON.stringify(old||null)!==JSON.stringify(period||null))previous.set(id,old||null);
    trigger.dispatchEvent(new CustomEvent('report-placements-changed',{bubbles:true,detail:{dates:true}}));
  }
  function openDay(trigger,date){
    const info=JSON.parse(trigger.closest('[data-rd]').dataset.rd);
    open(trigger,info,date);
  }
  function open(trigger,info,date){
    const {b,method,period}=info;
    const keep=trigger.closest?.('#exp-content')&&typeof workspaceState!=='undefined'&&workspaceState?.access?.preferenceOwner&&
      typeof rows!=='undefined'&&rows.find(r=>r.id===selectedExperiment)?.visibility!=='private'&&
      !new URLSearchParams(window.location.hash.split('?')[1]).has('ref');
    if(!b)return;
    const dialog=document.createElement('dialog');
    dialog.className='analysis-modal rd-modal';dialog.setAttribute('aria-labelledby','rd-title');
    const dateField=(name,title)=>'<label>'+title+'<input type="date" name="'+name+'" min="'+esc(b.start)+'" max="'+esc(b.through)+'"></label>';
    const presets=[0,...(b.cut?[]:[7,14,30].filter(n=>n<count(b.start,b.through)))];
    dialog.innerHTML='<header class="dhead"><h2 id="rd-title">筛选统计日期</h2><button type="button" aria-label="关闭" class="iconbtn" data-rd-close>×</button></header>'+
      '<div class="at-scroll"><p class="rd-hint">'+esc(b.cut?'空转期截至 '+b.preEnd+'，干预后从 '+revDay(b.cut,1)+' 开始。':'本段可选 '+b.start+' 至 '+b.through+'（北京时间）。')+'</p>'+
      '<div class="rd-presets">'+presets.map(n=>'<button type="button" data-rd-span="'+n+'">'+(n?'近 '+n+' 天':'全部完整日')+'</button>').join('')+'</div>'+
      '<div class="rd-inputs">'+dateField('start','开始日期')+dateField('through','结束日期')+'</div>'+
      '<div class="rd-title"><strong>排除异常日</strong><button type="button" class="scene-link" data-rd-clear>清空排除</button></div>'+
      '<p class="rd-hint">点选日期排除，再点恢复。灰色日期不参与统计。</p>'+
      '<div class="rd-month"><button type="button" aria-label="上个月" data-step="-1">‹</button><b aria-live="polite"></b><button type="button" aria-label="下个月" data-step="1">›</button></div>'+
      '<div class="rd-week">'+'一二三四五六日'.split('').map(d=>'<span>'+d+'</span>').join('')+'</div>'+
      '<div class="rd-grid"></div><div class="rd-list"></div>'+
      '<label class="rd-reason" hidden>本次排除原因（选填）<select name="reason"><option value="">暂不填写</option>'+
      reasons.map(t=>'<option>'+t+'</option>').join('')+'</select></label><p role="status"></p></div>'+
      '<footer><button type="button" class="scene-link" data-rd-reset>清空日期筛选</button><button type="button" class="outline" data-rd-close>取消</button><button type="button" class="primary" data-rd-apply>应用</button></footer>';
    const q=s=>dialog.querySelector(s),start=q('[name=start]'),through=q('[name=through]'),apply=q('[data-rd-apply]');
    start.value=period?.start||b.start;through.value=period?.through||b.through;
    if(!start.value||!through.value){start.value=b.start;through.value=b.through;}
    const reason=q('[name=reason]');
    reason.value=metadata(period||{}).reason||'';
    const omitted=new Set(period?.excluded||[]);
    if(date&&usable(date,b)&&date>=start.value&&date<=through.value){
      omitted.add(date);
      reason.value='';
    }
    let month=(date&&omitted.has(date)?date:latest(b.start,earliest(through.value,b.through))).slice(0,7),selection;
    const spanStart=n=>n?latest(b.start,revDay(b.through,1-n)):b.start;
    function draw(focus){
      const result=inspect(b,start.value,through.value,omitted);
      selection=result.period;apply.disabled=!selection;
      const status=q('[role=status]');
      status.classList.toggle('rd-error',!!result.error);
      status.textContent=result.error||((b.cut?'空转期 '+result.pre+' 天 · 干预后 '+result.post+' 天':'保留 '+result.post+' 天')+' 可选。仅统计配对完整日。探索性筛选只用于本次查看、导出和引用，不改实验配置。'+(keep?'刷新本页后保留。':''));
      for(const el of dialog.querySelectorAll('[data-rd-span]'))el.setAttribute('aria-pressed',String(start.value===spanStart(+el.dataset.rdSpan)&&through.value===b.through&&(!+el.dataset.rdSpan||start.value!==b.start)));
      q('[data-rd-clear]').disabled=!omitted.size;
      q('[data-step="-1"]').disabled=month<=b.start.slice(0,7);
      q('[data-step="1"]').disabled=month>=b.through.slice(0,7);
      q('.rd-month b').textContent=month.replace('-',' 年 ')+' 月';
      const first=month+'-01',offset=(new Date(first).getUTCDay()+6)%7;
      let grid='';
      for(let day=first;day.startsWith(month+'-');day=revDay(day,1)){
        const allowed=day>=start.value&&day<=through.value&&usable(day,b),removed=allowed&&omitted.has(day);
        grid+='<button type="button" '+(day===first?'style="grid-column:'+(offset+1)+'" ':'')+'data-rd-date="'+day+'" aria-pressed="'+removed+
          '" aria-label="'+(allowed?removed?'恢复 ':'排除 ':'不可选 ')+day+'" '+(allowed?'':'disabled')+'>'+Number(day.slice(8))+'</button>';
      }
      q('.rd-grid').innerHTML=grid;
      const selected=[...omitted].filter(d=>d>=start.value&&d<=through.value&&usable(d,b)).sort();
      q('.rd-reason').hidden=!selected.length;
      if(!selected.length)reason.value='';
      q('.rd-list').innerHTML=selected.map(d=>'<button type="button" data-rd-date="'+d+'" aria-label="恢复 '+d+'">'+d+' ×</button>').join('');
      if(focus)q('.rd-grid [data-rd-date="'+focus+'"]')?.focus({preventScroll:true});
    }
    dialog.oninput=e=>{
      const day=e.target.value;
      if(day&&dayIn(day,b))month=day.slice(0,7);
      draw();
    };
    dialog.onclick=e=>{
      const el=e.target.closest('button');if(!el)return;
      const d=el.dataset;
      if('rdClose' in d){dialog.close();return;}
      if('rdReset' in d||'rdApply' in d){
        const next='rdApply' in d&&selection?{...selection,...metadata({...selection,reason:reason.value}),adjustedAt:new Date().toISOString()}:null;
        dialog.close();update(trigger,info,next);return;
      }
      if('rdSpan' in d){start.value=spanStart(+d.rdSpan);through.value=b.through;month=through.value.slice(0,7);}
      if(d.step)month=revDay(month+'-01',+d.step===1?32:-1).slice(0,7);
      if(d.rdDate){if(omitted.has(d.rdDate))omitted.delete(d.rdDate);else omitted.add(d.rdDate);}
      if('rdClear' in d)omitted.clear();
      draw(d.rdDate);
    };
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);draw();dialog.showModal();
  }
  document.addEventListener('click',event=>{
    const el=event.target.closest?.('.rd-open,.rd-reset,.rd-undo');
    if(!el)return;
    const info=JSON.parse(el.closest('[data-rd]').dataset.rd);
    if(el.matches('.rd-undo'))update(el,info,null,true);
    else if(el.matches('.rd-reset'))update(el,info,null);else open(el,info);
  });
  return {button,openDay,limits,inspect,get,set,clear,project,original,note,label,reasonText,exploration,remember,restore,reconcile};
})();
