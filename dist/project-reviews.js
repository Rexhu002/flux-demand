'use strict';
// A receipt belongs to the author of a confirmed watch. Never send it to
// another app or persist a second copy of its evidence in browser storage.
globalThis.ProjectReviews=(()=>{
  const available=r=>!demoMode&&!!workspaceState.access?.managementRole&&
    (!r||r.state==='实验中'&&!r.archived&&r.visibility!=='private');
  async function request(params,signal,body){
    const key=ProjectSpace.userKey(),url=new URL('/api/project-memory',location.origin);
    url.search=new URLSearchParams({company:companyId,view:'reviews',...params});
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal,...(body?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>null);
    if(!response.ok||!data||signal?.aborted||key!==ProjectSpace.userKey())
      throw Error(response.status===409?'提醒已经变化，请重新核对。':'无法读取或保存复核提醒，请稍后重试。');
    return data;
  }
  async function list(row,signal,summary=false){
    if(!available(row))return {enabled:false,items:[],pending:0};
    const key=ProjectSpace.userKey(),params=summary?{summary:1}:row?{id:row.id}:{};
    let before,items=[],pending=0;
    do{
      const page=await request({...params,...(before?{before}:{})},signal);
      if(key!==ProjectSpace.userKey()||!available(row)||!page.enabled)return {enabled:false,items:[],pending:0};
      if(summary)pending+=page.pending;
      else items.push(...page.items);
      if(page.next!==null&&(!Number.isSafeInteger(page.next)||page.next<=0||page.next>=before))throw Error('提醒分页已变化');
      before=page.next;
    }while(before);
    return {enabled:true,items,pending};
  }
  function update(receipt,action,signal,seen){
    const op={restore:'restore',skip:'ignore',snooze:'snooze',acknowledge:'acknowledge'}[action];
    return request({},signal,{op,eventId:receipt.eventId,version:receipt.version,...(seen?{receipt:seen}:{})});
  }
  function muted(items,local){
    for(const entry of items){
      const event=entry.receipt;
      if(!event)continue;
      local.delete(entry.id);
      if(event.disposition==='ignored')local.set(entry.id,'skip');
      if(event.disposition==='reviewed')local.set(entry.id,'reviewed');
      if(event.disposition==='snoozed'&&event.until>reportToday())local.set(entry.id,event.until);
    }
    return local;
  }

  const pairText=c=>(c.method==='did'?'基线 '+c.baselineDays+'/'+c.expected.pre+' 天 · 干预后 ':'本段 ')+
    c.pairedDays+'/'+c.expected.post+' 天';
  const quality={ok:'核查通过',review:'需核对',unknown:'暂不能判断'};
  const gap={...quality,missing:'未回传',unit_changed:'单位已变',missing_values:'分组指标缺失'};
  const changeTitle=d=>d.type==='coverage'?'分析数据已补齐':d.type==='ordering'?
    d.label+' · '+d.treatment+' 由'+(d.before[1]>d.before[0]?'高于':'低于')+'转为'+
      (d.after[1]>d.after[0]?'高于':'低于')+d.control:
    d.label+' '+(d.before===null?'未知':ProjectBrief.number(d.before,d.unit))+' → '+ProjectBrief.number(d.after,d.unit)+' · '+quality[d.to];
  const pointText=p=>p.coveredDays+'/'+p.eligibleDays+' 天';
  function decisionCard(c,target='最新',withAnalysis=false){
    const {original:a,latest:b}=c;
    const {methods,dimensionLabels,number,coverage}=ProjectBrief;
    const differences=c.differences.map(k=>dimensionLabels[k]||k).join('、');
    const labels={waiting:'同一问题暂未收到新分析',incomplete:'证据仍有缺口，暂不能确认变化',
      not_comparable:differences+'不同，两次分析不可直接比较',unchanged:'未发现需要提醒的变化'};
    const cell=v=>Array.isArray(v)?esc(v[0])+'<span class="va-check-status"><span> · </span>'+esc(v[1])+'</span>':esc(v);
    const row=(title,x,y)=>'<div class="va-compare-row"><strong>'+esc(title)+'</strong><span>'+cell(x)+'</span><span>'+cell(y)+'</span></div>';
    const period=p=>p.startDate===p.endDate?p.startDate:p.startDate+' 至 '+p.endDate;
    const count=p=>pointText(p)+' · '+coverage[p.coverage];
    const value=(d,key)=>d.type==='quality'?[d[key]===null?'未知':number(d[key],d.unit),quality[key==='before'?d.from:d.to]]:
      d[key].map(v=>number(v,d.unit)).join(' / ');
    const changes=c.changes.filter(d=>d.type!=='coverage').map(d=>row(d.label+(d.type==='ordering'?' · '+d.control+' / '+d.treatment:''),
      value(d,'before'),value(d,'after'))).join('');
    const missing=c.gaps.map(g=>[g.label,gap[g.reason]].filter(Boolean).join(' '));
    const basis=['第 '+c.segment+' 段',!c.extended&&period(a),count(a)===count(b)&&'覆盖 '+pointText(b),methods[c.aggregation],c.placements.join('、'),
      c.excludedDates.length&&'排除 '+c.excludedDates.join('、'),c.source,c.provider,c.skill.id+' v'+c.skill.version].filter(Boolean);
    const fields=changes+(count(a)!==count(b)?row('数据覆盖',count(a),count(b)):'')+(c.extended?row('统计日期',period(a),period(b)):'');
    const caution=c.extended?'截止日已延长，仅核对覆盖和检查状态。':c.changes.some(d=>d.type==='ordering')?'组间高低变化不代表显著性。':'';
    return '<div class="va-compare">'+
      (labels[c.state]?'<strong>'+esc(labels[c.state])+'</strong>':'')+
      (c.state==='not_comparable'||c.state==='waiting'?'':(fields?row('核对项','记录时',target)+fields:'')+
        (withAnalysis?'':'<small>'+esc(basis.join(' · '))+'</small>'))+
      (c.moreChanges?'<small>另有 '+c.moreChanges+' 项变化，请核对完整分析。</small>':'')+
      (missing.length?'<small class="vb-check">'+esc('仍需核对 · '+missing.join('、'))+'</small>':'')+
      (c.state==='changed'?'<small>'+caution+'是否调整原决定，仍需你判断。</small>':'')+'</div>';
  }
  function fromEvent(row,receipt){
    if(receipt.evidence.type==='analysis_change'){
      const {comparison:c,newer}=receipt.evidence;
      const title=c.changes.length?changeTitle(c.changes[0]):'请复核这条决定的原始依据';
      const brief=[c.question.label,'第 '+c.segment+' 段',c.extended?'截止日延长':pointText(c.latest),
        c.gaps.length&&'仍有核查项',newer&&'触发后又有更新'].filter(Boolean).join(' · ');
      return {id:'receipt-'+receipt.eventId,row,kind:'decisionReview',label:'决定复核',title:(newer?'触发时 · ':'')+title,brief,receipt,
        note:receipt.note,action:'对比分析',reason:brief+'。当时的决定是「'+receipt.note.text+'」。请核对依据后再判断。'};
    }
    const {coverage:c,rule}=receipt.evidence;
    if(receipt.recheckRequired){
      const title='第 '+c.segment+' 段 · 需重核前提';
      const brief='旧提醒仅核对了配对日，请按原约定人工核对';
      return {id:'receipt-'+receipt.eventId,row,kind:'reviewReady',label:'历史提醒',title,brief,receipt,
        note:receipt.note,action:'查看约定',reason:brief+'。原始记录仅供追溯。'};
    }
    const metric=experimentMetricSpec(c).label;
    const title='第 '+c.segment+' 段 · '+(rule.days?(c.method==='did'?'干预后':'')+'已满 '+rule.days+' 个完整日':'主指标已配对齐全');
    const brief=[metric,pairText(c),c.required+' 项比较',c.allocation==='suspect'&&'疑似分流异常'].filter(Boolean).join(' · ');
    return {id:'receipt-'+receipt.eventId,row,kind:'reviewReady',label:'实验复核',title,brief,receipt,
      note:receipt.note,action:receipt.note.kind==='hypothesis'?'复核假设':'核对实验',reason:brief+'。'+c.risk};
  }
  function merge(local,feed,accept){
    if(!feed?.enabled)return local;
    const projects=feed.items.length?new Map(rows.filter(r=>available(r)&&accept(r)).map(r=>[r.id,r])):null;
    const seen=new Set(),ready=[];
    for(const receipt of feed.items){
      const row=projects.get(receipt.demand);
      if(!row)continue;
      seen.add(row.id+'/'+receipt.note.id);
      if(activeSegment(row).number!==(receipt.evidence.coverage?.segment??receipt.evidence.segment)||
          workspaceState.access.demandVersions?.[row.id]!==receipt.demandVersion){
        // The API has checked this event against a newer workspace. Show
        // only the existence of a receipt, never combine different versions.
        const kind=receipt.evidence.type==='analysis_change'?'decisionReview':'reviewReady';
        ready.push({id:'receipt-'+receipt.eventId,row,kind,label:ProjectFocus.label[kind],reload:true,
          receipt,title:'项目版本已更新',brief:'重新读取后可查看复核依据',reason:'请先重新读取项目，再核对实验。'});
      }else ready.push(fromEvent(row,receipt));
    }
    const other=local.filter(t=>{
      if(!t.note||!t.snapshot||!['action','review'].includes(t.kind))return true;
      if(seen.has(t.row.id+'/'+t.note.id))return false;
      // A recognized, bound watch is issued once by the server. Legacy
      // previews without source identity keep their original local behavior.
      return !(t.note.wait&&t.note.watchKey&&t.snapshot.watchSource);
    });
    return ready.concat(other);
  }
  function proof(event){
    const {coverage:c,decision,demandVersion}=event.evidence;
    const date=new Date(Date.parse(event.created)+28800000).toISOString().slice(0,16).replace('T',' ');
    if(event.evidence.type==='analysis_change'){
      return '<div class="va-receipt"><p><strong>当时决定</strong>'+esc(event.note.text)+'</p>'+
        decisionCard(event.evidence.comparison,'触发时')+'</div><small>触发于 '+esc(date)+' 北京时间'+
        (event.reviewedReceipt?' · 已保留你核对的版本。':event.evidence.newer?' · 触发后又有更新，请在「对比分析」核对最新结果。':'')+'</small>';
    }
    const p=c.period;
    const day=value=>'<time>'+esc(value)+'</time>';
    const range=c.method==='did'?'基线 '+day(p.start)+' 至 '+day(p.baselineEnd)+' · 干预 '+day(p.intervention)+' · 截至 '+day(p.through):
      day(p.start)+' 至 '+day(p.through);
    const source=c.source==='external'?'外部取数':'工作区';
    const basis=[source,c.method==='did'?'DID':'普通实验',experimentMetricSpec(c).label,...c.places].join(' · ');
    const changes=c.versions.length?' · 数据版本 '+c.versions[0]:'';
    return '<div class="va-receipt">'+
      (decision?'<p><strong>同次决定</strong>'+esc(decision.text)+'</p>':'')+
      '<p><strong>复核约定</strong>'+esc(event.note.text)+'</p>'+
      (event.recheckRequired?'<p class="va-risk"><strong>需重核前提</strong>旧提醒仅核对了配对日，不能确认原约定已经满足。</p>':'')+
      '<p><strong>'+(event.recheckRequired?'原始记录':'到期依据')+'</strong><span>'+esc(basis)+'<br>'+range+'<br>'+esc(pairText(c)+' · '+c.required+' 项比较')+'</span></p>'+
      '<p class="va-risk"><strong>人工判断</strong>'+esc(c.risk)+'</p></div>'+
      '<small>'+esc('触发于 '+date+' 北京时间 · 项目版本 '+demandVersion+changes)+'</small>'+
      (event.demandVersion!==demandVersion?'<small>项目已有更新。上方保留触发时的依据，请核对最新实验。</small>':'');
  }
  return {available,list,update,muted,merge,proof,decisionCard};
})();
