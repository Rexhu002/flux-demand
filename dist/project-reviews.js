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
  function update(receipt,action,signal){
    const op={restore:'restore',skip:'ignore',snooze:'snooze'}[action];
    return request({},signal,{op,eventId:receipt.eventId,version:receipt.version});
  }
  function muted(items,local){
    for(const entry of items){
      const event=entry.receipt;
      if(!event)continue;
      local.delete(entry.id);
      if(event.disposition==='ignored')local.set(entry.id,'skip');
      if(event.disposition==='snoozed'&&event.until>reportToday())local.set(entry.id,event.until);
    }
    return local;
  }

  const pairText=c=>(c.method==='did'?'基线 '+c.baselineDays+'/'+c.expected.pre+' 天 · 干预后 ':'本段 ')+
    c.pairedDays+'/'+c.expected.post+' 天';
  function fromEvent(row,receipt){
    const {coverage:c,rule}=receipt.evidence;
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
      if(activeSegment(row).number!==receipt.evidence.coverage.segment||
          workspaceState.access.demandVersions?.[row.id]!==receipt.demandVersion){
        // The API has checked this event against a newer workspace. Show
        // only the existence of a receipt, never combine different versions.
        ready.push({id:'receipt-'+receipt.eventId,row,kind:'reviewReady',label:'实验复核',reload:true,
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
      '<p><strong>到期依据</strong><span>'+esc(basis)+'<br>'+range+'<br>'+esc(pairText(c)+' · '+c.required+' 项比较')+'</span></p>'+
      '<p class="va-risk"><strong>人工判断</strong>'+esc(c.risk)+'</p></div>'+
      '<small>'+esc('触发于 '+date+' 北京时间 · 项目版本 '+demandVersion+changes)+'</small>'+
      (event.demandVersion!==demandVersion?'<small>项目已有更新。上方保留触发时的依据，请核对最新实验。</small>':'');
  }
  return {available,list,update,muted,merge,proof};
})();
