// Optional Node 24 client for an in-domain agent. No SDK, external fetch, scheduler, outbound IM or code execution.
import {createHmac} from 'node:crypto';
import {validateProjectAnalysis} from './contract.mjs';

export function projectClient({url,company,token,reviewReader},send=fetch){
  const base=new URL(url);
  if(base.username||base.password||base.pathname!=='/'||base.search||base.hash||
    !(base.protocol==='https:'||base.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(base.hostname))||
    typeof company!=='string'||!/^[\w.:@-]{1,128}$/.test(company)||typeof token!=='string'||!/^[\w.-]{32,200}$/.test(token))
    throw Error('请核对流策实例、公司与应用凭据');
  const requireId=id=>{
    if(typeof id!=='string'||!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id)))throw Error('项目编号须为十进制字符串');
    return id;
  };
  async function api(route,params={},body){
    const target=new URL('/api/agent/v1/'+route,base);
    target.search=new URLSearchParams({company,...params});
    const data=body&&JSON.stringify(body);
    if(data&&(data.length>16384||Buffer.byteLength(data)>24*1024))throw Error('请精简摘要，勿发送原文或查询结果集');
    let response;
    try{
      response=await send(target,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,
        ...(body?{'content-type':'application/json'}:{})},signal:AbortSignal.timeout(12000),redirect:'error',body:data});
    }catch{throw Error('流策连接失败，请核对内网连接后重试相同请求');}
    if(!response.ok)throw Object.assign(Error('流策请求未完成 ('+response.status+')'),{status:response.status});
    const result=await response.json();
    if(result.company!==undefined&&result.company!==company)throw Error('流策空间不匹配');
    return result;
  }
  const projectPage=(page=1,state='实验中')=>api('projects',{page,...(state?{state}:{})});
  async function* projects(state='实验中'){
    for(let page=1;page;){
      const {items,next}=await projectPage(page,state);
      for(const item of items)yield item;
      if(next!==null&&next!==page+1)throw Error('项目分页无效');
      page=next;
    }
  }
  const readReview=id=>api('projects/'+requireId(id)+'/review');
  const reviewMaterials=async(id,revision)=>{
    checkRevision(1,revision);
    const packet=await api('projects/'+requireId(id)+'/review',{view:'materials',...(revision?{revision}:{})});
    const {checks,coverage,state}=packet;
    if(packet.schemaVersion!==1||packet.company!==company||packet.demandId!==id||packet.view!=='materials'||
      packet.scope!=='current_shared'||!packet.demandVersion||packet.requiresHumanDecision!==true||
      typeof packet.revision!=='string'||!/^[a-f0-9]{64}$/.test(packet.revision)||revision&&revision!==packet.revision||
      !Number.isSafeInteger(coverage?.segment)||coverage.segment<1||!Array.isArray(checks)||
      !['inactive','no_rule','ready','unavailable','waiting','needs_human'].includes(state))
      throw Error('请核对流策版本、复核项目和授权范围');
    validateReviewDraft(packet,checks);
    return packet;
  };
  function validateReviewDraft(packet,checks){
    const {coverage,draft,state}=packet;
    if(state==='ready'){
      const basis=checks.filter(c=>c.status==='ready'),facts=draft?.facts;
      const pairs=new Set(),validPair=p=>{
        if(!p||![p.control,p.treatment].every(n=>Number.isSafeInteger(n)&&n>0))return false;
        const key=p.control+'-'+p.treatment;
        if(pairs.has(key))return false;
        pairs.add(key);
        return (p.relative===null||Number.isFinite(p.relative))&&
          (coverage.method==='did'?[p.reference,p.effect]:[p.controlValue,p.treatmentValue]).every(Number.isFinite);
      };
      if(packet.active!==true||coverage.comparable!==true||coverage.incomplete!==false||coverage.failed||!basis.length||
        !Array.isArray(draft?.basis)||basis.length!==draft.basis.length||basis.some(({note,decision},i)=>
          note.segment!==coverage.segment||note.id!==draft.basis[i].note.id||note.version!==draft.basis[i].note.version||
          decision?.id!==draft.basis[i].decision?.id||decision?.version!==draft.basis[i].decision?.version)||
        !Array.isArray(facts?.comparisons)||facts.comparisons.length!==coverage.required||!coverage.required||
        !facts.comparisons.every(validPair)||!['ordinary','did'].includes(coverage.method)||
        !Array.isArray(draft.limitations)||!draft.limitations.length||!Array.isArray(draft.questions)||
        facts.allocation!==coverage.allocation||facts.metric!==coverage.analysisMetric||facts.method!==coverage.method||facts.pairedDays!==coverage.pairedDays||
        facts.baselineDays!==coverage.baselineDays||JSON.stringify(facts.period)!==JSON.stringify(coverage.period)||
        typeof draft.body!=='string'||!draft.body)throw Error('复核依据与当前分段不一致');
    }else if(draft!==null)throw Error('复核条件尚未满足，不能使用草稿');
  }
  const reviewTrace=async(id,{revision,note,notes=false,traceRevision}={})=>{
    checkRevision(1,revision);
    checkRevision(1,traceRevision);
    const ref=r=>typeof r?.id==='string'&&/^[\w-]{1,80}$/.test(r.id)&&Number.isSafeInteger(r.version)&&r.version>0;
    const matches=(a,b)=>!!a&&a.id===b?.id&&a.version===b?.version;
    if(typeof notes!=='boolean'||note!==undefined&&!ref(note)||!revision&&(notes||note||traceRevision))
      throw Error('回查原文或指定复核约定时，请带上材料版本和有效的手记引用。');
    const params={view:'trace',...(revision?{revision}:{}),...(note?{thread:note.id,version:note.version}:{}),
      ...(notes?{notes:1}:{}),...(traceRevision?{traceRevision}:{})};
    const r=await api('projects/'+requireId(id)+'/review',params);
    const {state,selected:s,analysis,records,coverage:c,choices}=r;
    const bad=()=>{throw Error('请核对当前复核约定、记录版本和分析依据。');};
    const validCheck=x=>ref(x?.note)&&(x.decision===null||ref(x.decision))&&
      ['action','hypothesis'].includes(x.note.kind)&&typeof x.message==='string'&&!!x.message&&
      (x.status==='paused'||x.note.segment===c.segment)&&['waiting','ready','paused','manual'].includes(x.status);
    const validComparison=m=>m?.segment===c.segment&&!!m.original?.id&&!!m.latest?.id&&
      (m.state==='waiting')===(m.original.id===m.latest.id)&&!!m.question?.id&&
      ['waiting','changed','unchanged','not_comparable','incomplete'].includes(m.state)&&
      Array.isArray(m.gaps)&&Array.isArray(m.changes);
    if(r.schemaVersion!==1||r.view!=='review-trace'||r.company!==company||r.demandId!==id||
      !r.demandVersion||r.scope!=='current_shared'||r.requiresHumanDecision!==true||
      r.active!==(state!=='inactive')||!Number.isSafeInteger(c?.segment)||c.segment<1||
      ![r.revision,r.traceRevision].every(k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k))||
      revision&&revision!==r.revision||traceRevision&&traceRevision!==r.traceRevision||
      !Array.isArray(choices)||typeof r.text!=='string'||!r.text||!analysis||!records||
      !Number.isSafeInteger(r.others)||r.others<0||
      records.state!=='visible'&&Object.keys(records).length!==1||
      analysis.state!=='linked'&&Object.keys(analysis).length!==1)bad();
    if(!s){
      if(note||s!==null||r.others||!['choose','inactive','no_rule'].includes(state)||analysis.state!=='not_selected'||
        records.state!=='not_requested'||(state==='choose'?choices.length<2||!choices.every(validCheck)||
          new Set(choices.map(x=>x.note.id)).size!==choices.length:choices.length))bad();
    }else{
      if(choices.length||!validCheck(s)||note&&!matches(note,s.note)||s.status!==(state==='unavailable'?'ready':state))bad();
      if(!notes&&records.state!=='not_requested'||notes&&!['missing_grant','different_segment','unavailable','visible'].includes(records.state))bad();
      if(records.state==='visible'&&(!matches(s.note,records.note)||records.note.kind!==s.note.kind||
        typeof records.note.text!=='string'||s.note.segment!==c.segment||
        (s.decision?!matches(s.decision,records.decision)||records.decision.kind!=='decision'||
          typeof records.decision.text!=='string':records.decision!==null)))bad();
      if(s.note.segment!==c.segment){
        if(analysis.state!=='different_segment')bad();
      }else if(!s.decision){
        if(analysis.state!=='no_decision')bad();
      }else if(analysis.state==='linked'){
        const cmp=analysis.comparison,prior=analysis.intermediate;
        if(analysis.method!=='ordinary'||!validComparison(cmp)||prior&&(!validComparison(prior)||
          prior.state!=='changed'||prior.question.id!==cmp.question.id||
          prior.original.id!==cmp.original.id||prior.latest.id===cmp.latest.id))bad();
      }else if(!['missing_grant','unavailable'].includes(analysis.state))bad();
    }
    validateReviewDraft(r,s?[s]:[]);
    return r;
  };
  const reviewBrief=async({page=1,revision,track=false}={})=>{
    if(!Number.isSafeInteger(page)||page<1||page>999999)throw Error('请核对复核页码');
    checkRevision(page,revision);
    const r=await api('projects',{view:'review-brief',page,...(track?{track:1}:{}),...(revision?{revision}:{})});
    const natural=n=>Number.isSafeInteger(n)&&n>=0;
    const version=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
    const bad=()=>{throw Error('请核对复核目录、分页和项目授权');};
    const start=(page-1)*r.pageSize;
    if(track&&!version(r.tracker))bad();
    if(r.timezone!=='Asia/Shanghai'||!/^\d{4}-\d{2}-\d{2}$/.test(r.asOf))bad();
    if(r.schemaVersion!==1||r.company!==company||r.view!=='review-brief'||r.scope!=='current_shared'||
       r.requiresHumanDecision!==true||r.page!==page||!version(r.revision)||revision&&revision!==r.revision||
       !natural(r.pageSize)||!r.pageSize||r.pageSize>50||!natural(r.activeProjects)||!natural(r.candidates)||
       r.candidates>r.activeProjects||!natural(r.checked)||r.checked!==Math.min(r.pageSize,r.candidates-start)||
       page>1&&!r.checked||r.next!==(start+r.checked<r.candidates?page+1:null)||
       !Array.isArray(r.items)||r.items.length>r.checked||!r.counts)bad();
    const ids=new Set(),totals={ready:0,waiting:0,needsHuman:0,unavailable:0,noRule:r.checked-r.items.length};
    for(const item of r.items){
      const {demandId,counts,examples,state,progress:p}=item;
      requireId(demandId);
      const statuses=['ready','waiting','manual','paused'];
      if(typeof item.title!=='string'||!natural(item.segment)||!item.segment||
        !['ordinary','did'].includes(item.method)||!natural(item.pairedDays)||!natural(item.baselineDays)||
        item.validUntil!==null&&!Number.isFinite(Date.parse(item.validUntil))||
        ids.has(demandId)||!version(item.revision)||!counts||!statuses.every(s=>natural(counts[s]))||
        !Array.isArray(examples)||!examples.length||examples.length!==statuses.filter(s=>counts[s]).length||
        statuses.some(s=>counts[s]&&!examples.some(x=>x.status===s))||!natural(item.omitted)||
        item.omitted+examples.length!==statuses.reduce((n,s)=>n+counts[s],0)||
        (counts.ready?!['ready','unavailable'].includes(state):state!==(counts.waiting?'waiting':'needs_human')))bad();
      // Older compatible services omit the compact coverage projection.
      if(p!==undefined&&(!p||typeof p.complete!=='boolean'||!natural(p.expectedDays)||!natural(p.expectedBaselineDays)||
        !Array.isArray(p.gaps)||p.gaps.some(g=>typeof g!=='string'||!g)||
        p.nextDays!==null&&(!counts.waiting||!natural(p.nextDays)||p.nextDays<=item.pairedDays)||
        p.complete&&(p.gaps.length||!item.pairedDays||item.pairedDays!==p.expectedDays||
          item.method==='did'&&(!item.baselineDays||item.baselineDays!==p.expectedBaselineDays))||
        state==='ready'&&!p.complete))bad();
      ids.add(demandId);
      if(state==='ready')totals.ready++;
      if(state==='unavailable')totals.unavailable++;
      if(counts.waiting)totals.waiting++;
      if(counts.manual||counts.paused)totals.needsHuman++;
    }
    if(Object.keys(totals).some(k=>r.counts[k]!==totals[k]))bad();
    return r;
  };
  // Explicit bulk mode only. A failed continuation must never yield a
  // plausible-looking partial morning brief. Larger directories use pages.
  const reviewBriefAll=async({track=false}={})=>{
    const first=await reviewBrief({track}),{revision,candidates,activeProjects,asOf,pageSize}=first;
    if(candidates>50||candidates>10*pageSize)throw Object.assign(Error('候选项目较多，请按页读取复核清单。'),{cliCode:'USE_PAGES'});
    const items=[...first.items],counts={...first.counts};
    const stale=()=>{throw Object.assign(Error('复核清单已变化，请重新读取'),{status:409});};
    let part=first;
    while(part.next){
      part=await reviewBrief({page:part.next,revision,track});
      if(track&&part.tracker!==first.tracker)stale();
      if(part.candidates!==candidates||part.activeProjects!==activeProjects||part.asOf!==asOf||part.pageSize!==pageSize)stale();
      items.push(...part.items);
      for(const key of Object.keys(counts))counts[key]+=part.counts[key];
    }
    if(new Set(items.map(i=>i.demandId)).size!==items.length||items.length+counts.noRule!==candidates||
      items.some(i=>i.validUntil&&Date.parse(i.validUntil)<=Date.now()))stale();
    return {schemaVersion:1,company,view:'review-brief',scope:first.scope,requiresHumanDecision:true,
      timezone:first.timezone,asOf,revision,...(track?{tracker:first.tracker}:{}),pages:part.page,next:null,activeProjects,candidates,checked:candidates,counts,items};
  };
  const reviewLeads=async id=>{
    const result=await api('projects/'+requireId(id)+'/review',{view:'lead'});
    if(result.schemaVersion!==1||result.company!==company||result.demandId!==id||!result.leadEvidence?.state)
      throw Error('请核对流策版本与项目线索证据');
    return result;
  };
  const receiptId=r=>typeof r==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(r);
  async function compareLeads(id,filters={}){
    const bad=()=>{throw Error('请核对线索问题、回执编号和完整日期范围。');};
    if(!filters||typeof filters!=='object'||Array.isArray(filters)||
      Object.keys(filters).some(k=>!['question','receipts','excluded','start','through'].includes(k)))bad();
    const {question,receipts,excluded=[],start,through}=filters;
    const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s);
    if(question!==undefined&&(typeof question!=='string'||!/^[\w.:-]{1,100}$/.test(question))||
      receipts!==undefined&&(!Array.isArray(receipts)||receipts.length!==2||receipts[0]===receipts[1]||
        !receipts.every(receiptId))||
      (start!==undefined||through!==undefined)&&(!date(start)||!date(through)||start>through)||
      !Array.isArray(excluded)||excluded.length>31||!excluded.every(date)||new Set(excluded).size!==excluded.length)bad();
    const r=await api('analysis-results',{view:'lead-comparison',demandId:requireId(id),...(question?{question}:{}),
      ...(receipts?{receipts:receipts.join(',')}:{}),...(start?{start,through}:{}),...(excluded.length?{exclude:excluded.join(',')}:{})});
    const ready=['different','matched','missing_base'].includes(r.state);
    const window=r.exploration||r.original;
    const rangeMatches=()=>{
      const {startDate,endDate,excludedDates}=r.original;
      const from=start||startDate,to=through||endDate;
      if(!date(from)||!date(to)||!Array.isArray(excludedDates)||!Array.isArray(window.excludedDates))return false;
      const omit=new Set([...excludedDates.filter(d=>d>=from&&d<=to),...excluded]);
      return window.startDate===from&&window.endDate===to&&omit.size===window.excludedDates.length&&
        [...omit].every(d=>window.excludedDates.includes(d))&&window.pairedDays>0&&
        window.pairedDays===1+(Date.parse(to)-Date.parse(from))/86400000-omit.size;
    };
    if(r.schemaVersion!==1||r.company!==company||r.demandId!==id||r.view!=='lead-comparison'||r.method!=='ordinary'||
      r.requiresHumanDecision!==true||!Number.isSafeInteger(r.segment)||r.segment<1||!r.demandVersion||!Array.isArray(r.sources)||
      r.sources.some((s,i)=>!s?.receipt||question&&s.question?.id!==question||receipts&&s.receipt!==receipts[i])||
      receipts&&r.sources.length!==2||ready&&(r.sources.length!==2||r.original?.state!==r.state||!r.original.pairedDays||
        r.lineage?.independence!=='unknown'||!Array.isArray(r.original.changes)||!r.original.pairs?.length||!rangeMatches())||
      !ready&&(!['waiting','choose','not_comparable','needs_review'].includes(r.state)||r.original||r.exploration))
      throw Error('两路结果与当前请求不一致，请重新核对。');
    return r;
  }
  const pathStates=new Set(['unknown','unregistered','changed','invalid','incompatible','shared','same_route','same_provider','declared_separate']);
  const checkOrder=['different','not_comparable','needs_review','missing_base','choose','waiting','matched'];
  // A change is historical context only. Never advertise it as today's
  // usable pair or accept a pointer to a different active source.
  function validChange({recentChange:c,original,sources,state}){
    if(c===undefined)return true;
    if(!c||!original||![0,1].includes(c.sourceIndex)||typeof c.message!=='string')return false;
    if(c.kind==='unavailable')return typeof c.reason==='string'&&!!c.reason&&
      Object.keys(c).every(k=>['kind','message','sourceIndex','reason','mismatch'].includes(k));
    const expected=c.previousState==='different'&&state==='matched'?'aligned':
      c.previousState==='matched'&&state==='different'?'diverged':'revised';
    const {firstChange:d,examplePair:p}=c;
    const percent=n=>n===null||Number.isFinite(n);
    return c.kind===expected&&Number.isFinite(Date.parse(c.previousAt))&&Number.isFinite(Date.parse(c.at))&&
      ['matched','different','missing_base'].includes(c.previousState)&&c.currentState===state&&
      c.receipt===sources[c.sourceIndex].receipt&&receiptId(c.previousReceipt)&&receiptId(c.peerReceiptAtChange)&&
      new Set([c.previousReceipt,c.receipt,c.peerReceiptAtChange]).size===3&&
      typeof c.skippedRepeat==='boolean'&&c.skippedRepeat===(c.peerReceiptAtChange!==sources[1-c.sourceIndex].receipt)&&
      !sources.some(s=>s.receipt===c.previousReceipt)&&Number.isInteger(c.changedValues)&&c.changedValues>0&&
      typeof d?.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(d.date)&&Number.isFinite(Date.parse(d.date))&&
      new Date(d.date).toISOString().startsWith(d.date)&&d.date>=original.startDate&&d.date<=original.endDate&&
      Array.isArray(original.excludedDates)&&!original.excludedDates.includes(d.date)&&
      ['valid','deep','spend'].includes(d.field)&&Number.isFinite(d.from)&&Number.isFinite(d.to)&&
      d.from>=0&&d.to>=0&&d.from!==d.to&&d.delta===d.to-d.from&&
      !!p?.control&&!!p.treatment&&p.control!==p.treatment&&[p.control,p.treatment].includes(d.armId)&&
      percent(p.beforePct)&&percent(p.afterPct);
  }
  const leadChecks=(id,options)=>readCheckPage(id,options);
  async function readCheckPage(id,options={},withIndex=false,span=1){
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['page','revision'].includes(k)))
      throw Error('仅支持按本段原始回执分页核对');
    const {page=1,revision}=options;
    if(!Number.isInteger(page)||page<1||page>999999)throw Error('请核对问题清单页码');
    checkRevision(page,revision);
    const r=await api('analysis-results',{view:'lead-checks',demandId:requireId(id),page,
      ...(span===4?{span}:{}),...(withIndex?{withIndex:1}:{}),...(revision?{revision}:{})});
    const invalid=()=>{throw Error('问题清单与本次读取不符，请重新核对。');};
    if(r.schemaVersion!==1||r.company!==company||r.demandId!==id||r.view!=='lead-checks'||r.method!=='ordinary'||
      r.requiresHumanDecision!==true||!Number.isSafeInteger(r.segment)||r.segment<1||!r.demandVersion||r.page!==page||
      !/^[a-f0-9]{64}$/.test(r.revision)||revision&&revision!==r.revision||!Number.isSafeInteger(r.total)||r.total<0||
      r.state!==(r.total?'available':'no_visible_evidence')||r.span!==(span===4?span:undefined)||
      r.next!==(r.total>8*(page+span-1)?page+span:null)||
      !Array.isArray(r.items)||r.items.length!==Math.max(0,Math.min(8*span,r.total-8*(page-1))))invalid();
    const seen=new Set();
    for(const item of r.items){
      const q=item?.question?.id;
      if(typeof q!=='string'||!/^[\w.:-]{1,100}$/.test(q)||seen.has(q)||!checkOrder.includes(item.state))invalid();
      seen.add(q);
      const {sourceCount:n,sources,state,lineage,original}=item;
      if(!Number.isSafeInteger(n)||n<1||!Array.isArray(sources)||sources.length!==(n>2?0:n)||
        sources.some(s=>!receiptId(s?.receipt))||new Set(sources.map(s=>s.receipt)).size!==sources.length||
        (n>2)!==(state==='choose')||n===1&&state!=='waiting'||n===2&&(lineage?.independence!=='unknown'||
          !pathStates.has(lineage.check?.state??'unknown'))||
        (['matched','different','missing_base'].includes(state)?
          n!==2||!original?.pairedDays||!original.examplePair||(state==='different')!==(original.changeCount>0):original!==undefined)||
        !validChange(item))invalid();
    }
    return r;
  }

  const checksChanged=()=>{throw Object.assign(Error('项目或分析问题有变化，请重新接续'),{status:409});};
  // Bound the first turn. A continuation uses the checks revision, never
  // the project memory revision. A later correction invalidates all pages.
  async function includeLeadChecks(id,current){
    if(current.projectState!=='实验中'||!current.segment)return {...current,leadChecks:{state:'inactive'}};
    let first;
    try{first=await leadChecks(id);}
    catch(e){
      if(e.status!==403&&e.status!==422)throw e;
      // Earlier hosts check the grant before recognizing a view, so a 403
      // alone does not mean this app should request additional permission.
      const c=await api('capabilities');
      if(c.schemaVersion!==1||c.canDecide!==false||!Array.isArray(c.actions)||c.features?.leadChecks)throw e;
      const state=c.actions.includes('project.analysis.read')?'unsupported':'missing_grant';
      const fresh=checkResume(await memoryPage('resume',id,{revision:current.revision}));
      return {...fresh,leadChecks:{state}};
    }
    const summary=await checkBatch(id,current,first);
    // The shared notes, segment and project must still be the ones we
    // started with. Recheck the short header, without forwarding note text.
    const end=await api('projects/'+id+'/resume',{exchange:1,revision:current.revision});
    if(end.schemaVersion!==1||end.company!==company||end.demandId!==id||end.view!=='exchange'||end.scope!=='current_shared'||
      end.revision!==current.revision||end.segment!==current.segment||end.demandVersion!==current.demandVersion)checksChanged();
    return {...current,leadChecks:summary};
  }
  // Only an explicit scan goes beyond the four pages shared by resume and
  // handoff. Each request pins the original version and uses ordinary page
  // numbers, even when the server returns four pages at once.
  async function checkBatch(id,current,first,scan=false){
    const {revision,total,state,span=1}=first,items=[],counts={},pathCounts={},changeCounts={};
    let part=first;
    for(let calls=1;;calls++){
      if(part.demandVersion!==current.demandVersion||part.segment!==current.segment||part.total!==total)checksChanged();
      if(scan)items.push(...part.items.map((item,i)=>({...item,page:part.page+Math.floor(i/8)})));
      else items.push(...part.items);
      if(!part.next||calls===(scan?32:4))break;
      part=await readCheckPage(id,{page:part.next,revision},false,span);
    }
    if(new Set(items.map(i=>i.question.id)).size!==items.length)checksChanged();
    // A matching number can come from the same underlying job. Report
    // registration separately, and only for actual pairs.
    for(const {state,sourceCount,lineage,recentChange} of items){
      if(recentChange)changeCounts[recentChange.kind]=(changeCounts[recentChange.kind]||0)+1;
      counts[state]=(counts[state]||0)+1;
      if(sourceCount===2){
        const path=lineage.check?.state??'unknown';
        pathCounts[path]=(pathCounts[path]||0)+1;
      }
    }
    const updated=i=>Number(!!i.recentChange?.firstChange);
    items.sort((a,b)=>checkOrder.indexOf(a.state)-checkOrder.indexOf(b.state)||
      (b.original?.oppositePairs||0)-(a.original?.oppositePairs||0)||updated(b)-updated(a));
    return {state,method:first.method,revision,total,checked:items.length,counts,pathCounts,changeCounts,independence:'unknown',
      partial:!!part.next,next:part.next,items,requiresHumanDecision:true};
  }
  const context=async id=>api('projects/'+requireId(id)+'/context');
  async function referenced(route,id,thread,version){
    if(typeof thread!=='string'||!/^[\w-]{1,80}$/.test(thread)||!Number.isSafeInteger(version)||version<1)
      throw Error('请指定手记编号和版本');
    const result=await api('projects/'+requireId(id)+'/'+route,{thread,version});
    if(result.schemaVersion!==1||result.company!==company||result.demandId!==id||
      result.note?.id!==thread||result.note.version!==version)throw Error('手记版本与引用不一致');
    return result;
  }
  const note=(...args)=>referenced('memory',...args);
  async function memoryPage(view,id,{page=1,revision}={}){
    if(!Number.isSafeInteger(page)||page<1||page>999999)throw Error('请核对项目记录页码');
    checkRevision(page,revision);
    const r=await api('projects/'+requireId(id)+'/'+view,{page,...(revision?{revision}:{})});
    if(r.schemaVersion!==1||r.company!==company||r.demandId!==id||r.scope!=='current_shared'||r.page!==page||
      view==='decisions'&&r.view==='resume'||
      !/^[a-f0-9]{64}$/.test(r.revision)||revision&&revision!==r.revision||
      !Number.isSafeInteger(r.total)||r.total<0||!Array.isArray(r.items)||r.items.length>r.total||
      r.next!==null&&r.next!==page+1||r.items.some(n=>!n||!n.id||!Number.isSafeInteger(n.version)||
        n.version<1||n.segment!==null&&n.segment!==r.segment||
        !(n.state==='recorded'&&typeof n.text==='string'||n.state==='needs_review'&&!Object.hasOwn(n,'text'))))
      throw Error('项目记录的范围或版本不匹配');
    return r;
  }
  const decisions=(id,options)=>memoryPage('decisions',id,options);
  const categories=['blocker','decision','action','followup','hypothesis','refuted','supported','progress'];
  function checkResume(r){
    const count=v=>Number.isSafeInteger(v)&&v>=0;
    const keys=new Set(),totals=r.counts;
    if(r.view!=='resume'||r.requiresHumanDecision!==true||r.latestProgressOnly!==true||
      !['available','disabled','missing_grant'].includes(r.previous)||
      typeof r.demandVersion!=='string'||!r.demandVersion||typeof r.title!=='string'||typeof r.projectState!=='string'||
      r.segment!==null&&(!count(r.segment)||!r.segment)||!count(r.needsReview)||r.needsReview>r.total||
      !totals||categories.some(k=>!count(totals[k]))||totals.progress>1||
      categories.reduce((sum,k)=>sum+totals[k],0)!==r.total||
      r.next!==(r.total>16*r.page?r.page+1:null)||r.items.length!==Math.max(0,Math.min(16,r.total-16*(r.page-1))))
      throw Error('请核对项目接续范围和分页');
    const remaining={...totals};
    let reviews=r.needsReview;
    for(const n of r.items){
      if(typeof n.id!=='string'||!/^[-_a-zA-Z0-9]{1,80}$/.test(n.id)||keys.has(n.id)||
        !categories.includes(n.category)||remaining[n.category]<1||typeof n.generated!=='boolean'||
        n.category==='followup'&&!['待跟进','跟进中'].includes(n.followupStatus)||
        n.state==='needs_review'&&(reviews<1||!['new_analysis','correction_pending','evidence_unavailable','followup_changed'].includes(n.reason)||
          Object.hasOwn(n,'result'))||n.analysisReceipt&&(!n.question||!/^[a-f0-9]{64}$/.test(n.questionKey)))
        throw Error('接续记录与项目范围不符');
      remaining[n.category]--;
      if(n.state==='needs_review')reviews--;
      keys.add(n.id);
    }
    if(r.total===r.items.length&&reviews)throw Error('需复核记录数不匹配');
    return r;
  }
  async function resume(id,{page=1,revision,includePrevious=false,includeChecks=false}={}){
    if(typeof includeChecks!=='boolean'||includeChecks&&(page!==1||includePrevious))throw Error('本段数据核对请从接续首页单独读取');
    if(typeof includePrevious!=='boolean'||includePrevious&&page!==1)throw Error('仅可在接续首页附上前期经验');
    const current=checkResume(await memoryPage('resume',id,{page,revision}));
    if(includeChecks)return includeLeadChecks(id,current);
    if(!includePrevious||current.previous!=='available')return current;
    // A prior project is context only. Never merge its facts into this
    // segment. Recheck the current snapshot after the independent read.
    const earlier=await handover(id);
    const [snapshot,confirmed]=await Promise.all([
      memoryPage('resume',id,{page,revision:current.revision}),handover(id)
    ]);
    const fresh=checkResume(snapshot);
    if(JSON.stringify(confirmed)!==JSON.stringify(earlier)||fresh.previous!=='available'||!earlier.enabled||earlier.demandVersion!==fresh.demandVersion||
      earlier.items.some(item=>item.id===id||!(item.depth>=1)))
      throw Object.assign(Error('项目信息或前期依据已变，请重新核对'),{status:409});
    return {...fresh,earlier};
  }
  const decisionReview=(...args)=>referenced('decision-review',...args);
  const projectIndex=route=>async(id,page=1,ref)=>{
    if(!Number.isInteger(page)||page<1||page>100000)throw Error('请核对项目依据页码');
    const result=await api('projects/'+requireId(id)+'/'+route,{page,...(route==='impact'?ref:{})});
    if(result.schemaVersion!==1||result.company!==company||result.demandId!==id||result.page!==page||
      !Array.isArray(result.items)||result.next!==null&&result.next!==page+1)throw Error('项目依据或页码不匹配');
    return result;
  };
  const lineage=projectIndex('lineage'),handover=projectIndex('handover'),citations=projectIndex('citations'),references=projectIndex('references');
  async function impact(id,thread,version,page=1){
    if(typeof thread!=='string'||!/^[\w-]{1,80}$/.test(thread)||!Number.isSafeInteger(version)||version<1)
      throw Error('请指定手记编号和版本');
    const result=await projectIndex('impact')(id,page,{thread,version});
    if(result.enabled&&(result.source?.thread!==thread||result.source.revision!==version))throw Error('引用影响指向其他版本');
    return result;
  }
  async function correctionPreview(id,request,page=1){
    if(!Number.isInteger(page)||page<1||page>999999||request?.demandId!==requireId(id))throw Error('请核对项目编号和页码');
    const result=await api('projects/'+id+'/correction-preview',{page},request);
    if(result.schemaVersion!==1||result.company!==company||result.demandId!==id||result.page!==page||
      !Array.isArray(result.items)||result.next!==null&&result.next!==page+1)throw Error('订正候选与项目不匹配');
    return result;
  }
  function analysisRead(id,view,page,params={}){
    if(!Number.isSafeInteger(page)||page<1||page>999999)throw Error('请核对分析页码');
    return api('analysis-results',{view,demandId:requireId(id),page,...params});
  }
  const questions=(id,page=1)=>analysisRead(id,'questions',page);
  // Same card as a directory page, including its comparable reference.
  // The receipt pins an exact attempt. An existing link can also pin its key.
  async function question(id,receipt,key){
    if(typeof receipt!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(receipt)||
      key!==undefined&&(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)))throw Error('请核对问题键与回执');
    const result=await analysisRead(id,'questions',1,{receipt});
    const card=result.items?.[0],attempt=card?.latestAttempt,s=result.selection;
    if(result.schemaVersion!==1||result.company!==company||result.projection!=='selection'||result.view!=='questions'||
      !Array.isArray(result.items)||result.items.length!==1||result.page!==1||result.next!==null||result.range!==undefined||
      card?.demandId!==id||attempt?.id!==receipt||attempt.demandId!==id||attempt.historical!==false||
      typeof card.key!=='string'||!/^[a-f0-9]{64}$/.test(card.key)||
      typeof s?.demandVersion!=='string'||!s.demandVersion||s.demandVersion!==attempt.demandVersion||
      !Number.isSafeInteger(s.position)||!Number.isSafeInteger(s.total)||s.position<1||s.position>s.total)
      throw Error('当前问题与回执不一致，请核对服务端版本');
    if(key!==undefined&&card.key!==key)throw Object.assign(Error('问题已变化，请重新读取'),{status:409});
    return result;
  }
  function checkRevision(page,revision){
    if((page>1||revision!==undefined)&&!(typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision)))throw Error('续查需带首次返回的范围版本');
  }
  async function referenceChecks(id,{page=1,revision}={}){
    if(!Number.isInteger(page)||page<1||page>100000)throw Error('请核对引用清单页码');
    checkRevision(page,revision);
    const r=await api('projects/'+requireId(id)+'/reference-checks',{page,...(revision?{revision}:{})});
    if(r.schemaVersion!==1||r.company!==company||r.page!==page||r.demandId!==id||r.scope!=='visible_explicit'||
      typeof r.enabled!=='boolean'||r.enabled&&!/^[a-f0-9]{64}$/.test(r.revision)||revision&&r.revision!==revision||
      !Array.isArray(r.items)||r.next!==null&&r.next!==page+1)throw Error('引用范围或版本不匹配');
    return r;
  }
  async function signals(ids,batch,{page=1,revision,verify=false}={}){
    if(!Array.isArray(ids)||!ids.length||ids.length>20||new Set(ids).size!==ids.length||
      !Number.isInteger(page)||page<1||page>999999)throw Error('请核对项目范围和页码');
    ids=Array.from(ids,requireId);
    checkRevision(page,revision);
    const fields=batch?{ids:ids.join(',')}:{demandId:ids[0]};
    if(typeof verify!=='boolean'||verify&&(!batch||page!==1||!revision))throw Error('仅可按首批的范围版本复验');
    const result=await api('analysis-results',{view:'attention',...fields,page,...(revision?{revision}:{}),...(verify?{verify:1}:{})});
    if(result.schemaVersion!==1||result.company!==company||result.page!==page||result.view!=='attention'||
      typeof result.revision!=='string'||!/^[a-f0-9]{64}$/.test(result.revision)||revision&&result.revision!==revision||
      result.projection!==(verify?'verification':'attention'))throw Error('问题范围或版本不匹配');
    if(verify)return result;
    if(ids.some(id=>!result.projects?.[id])||Object.keys(result.projects).length!==ids.length||!Array.isArray(result.items)||
      result.items.some(x=>!ids.includes(x.demandId))||result.next!==null&&result.next!==page+1)throw Error('问题范围或版本不匹配');
    return result;
  }
  const attention=(id,options)=>signals([id],false,options);
  const attentionBatch=(ids,options)=>signals(ids,true,options);
  const history=(id,{page=1,focus}={})=>analysisRead(id,'history',page,focus===undefined?{}:{focus});
  async function evidence(id,receipt){
    if(typeof receipt!=='string'||!receipt)throw Error('请指定分析回执');
    const {items}=await analysisRead(id,'history',1,{receipt});
    if(items.length!==1||items[0].id!==receipt||items[0].demandId!==id)throw Error('分析回执不匹配');
    return items[0];
  }
  async function analysis(snapshot,body){
    if(snapshot?.company!==company)throw Error('项目所属公司不一致');
    validateProjectAnalysis(body,snapshot);
    return api('analysis-results',{},body);
  }
  // Explicitly linked, selected summaries only. Local document, meeting and comment IDs never leave this process.
  async function observation({demandId,type,sourceId,version,occurredAt,summary,generated=true}){
    const labels={document:'文档',comment:'批注',meeting:'会议',weekly:'周报'};
    if(!Object.hasOwn(labels,type)||typeof generated!=='boolean'||
      ![sourceId,version].every(s=>typeof s==='string'&&s.trim()&&s.length<=512)||
      typeof summary!=='string'||!summary.trim()||summary.length>460||/[\u0000-\u001f\u007f]/.test(summary)||
      typeof occurredAt!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(occurredAt)||!Number.isFinite(Date.parse(occurredAt)))
      throw Error('请指定材料类型、来源版本、带时区的变更时间和简短摘录');
    const digest=parts=>createHmac('sha256',token).update(JSON.stringify(parts)).digest('hex');
    const ref=digest([company,requireId(demandId),type,sourceId,version]);
    return api('observations',{},{schemaVersion:1,eventId:'material-'+ref,action:'memory.propose',target:{demandId},
      source:{kind:generated?'agent':'system',authorRef:'material-'+type,occurredAt:new Date(occurredAt).toISOString()},
      values:{kind:generated?'hypothesis':'progress',text:'['+labels[type]+' · '+ref.slice(0,10)+'] '+summary.trim()}});
  }
  // The server validates the proposed values, snapshots current state and
  // reserves approval/revision for an authenticated human in the workspace.
  async function propose({demandId,action,values,eventId,occurredAt}){
    if(!['demand.status','schedule.update','experiment.groups'].includes(action))throw Error('不支持此项建议');
    return api('suggestions',{},{schemaVersion:1,eventId,target:{demandId:requireId(demandId)},action,values,
      source:{kind:'agent',authorRef:'project-client',occurredAt},evidenceType:action==='schedule.update'?'plan':'statement'});
  }
  const recordMaterial=(id,record)=>api('projects/'+requireId(id)+'/material-receipts',{},record);
  // Load only on demand so standalone readers need no new dependencies.
  const capture=async()=>{
    const {captureClient}=await import('./capture.mjs');
    return captureClient({api,company,origin:base.origin,token});
  };
  const prepareCapture=async(id,input,options)=>(await capture()).prepare(requireId(id),input,options);
  const submitCapture=async(id,preview)=>(await capture()).submit(requireId(id),preview);
  const captureStatus=async(id,ref)=>(await capture()).status(requireId(id),ref);
  const client={prepareCapture,submitCapture,captureStatus,recordMaterial,capabilities:()=>api('capabilities'),projectPage,projects,context,note,decisions,resume,correctionPreview,lineage,handover,citations,impact,references,referenceChecks,readReview,reviewLeads,reviewMaterials,reviewTrace,reviewBrief,reviewBriefAll,decisionReview,questions,question,attention,attentionBatch,history,evidence,analysis,observation,propose};
  // Keep the basic two-file client usable without the optional tools.
  async function readerModule(name){
    try{return await (name==='handoff.mjs'?import('./handoff.mjs'):import('./lead-scan.mjs'));}
    catch(error){
      if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;
      throw Object.assign(Error('本地缺少配套文件，请把同版本的 '+name+' 放在 client.mjs 旁再试。'),
        {cliCode:'MISSING_READER_MODULE'});
    }
  }
  async function handoff(id,options={}){
    const {readHandoff}=await readerModule('handoff.mjs');
    return readHandoff({api,compareLeads,readCheckPage,checkBatch},requireId(id),base.origin,company,options);
  }
  return {...client,compareLeads,leadChecks,handoff,async leadChecksAll(id,options){
    const {scanLeadChecks}=await readerModule('lead-scan.mjs');
    return scanLeadChecks({api,readCheckPage,checkBatch},requireId(id),options);
  },async reviewChanges(checkpoint){
    const {reviewChanges}=await import('./review-changes.mjs');
    return reviewChanges(client,base.origin,company,token,checkpoint);
  },async reviewDaily(checkpoint){
    const {reviewSnapshot}=await import('./review-changes.mjs');
    const {dailyBrief}=await import('./review-daily.mjs');
    return dailyBrief(client,await reviewSnapshot(client,base.origin,company,token,checkpoint));
  },async reviewInbox(input){
    const {reviewInbox}=await import('./review-inbox.mjs');
    return reviewInbox(client,base.origin,company,token,reviewReader,input);
  },async inspect(id){
    requireId(id);
    const {inspectProject}=await import('./inspect.mjs');
    return inspectProject(client,company,id);
  },async digest({page=1}={}){
    if(!Number.isSafeInteger(page)||page<1||page>999999)throw Error('请核对项目页码');
    const {projectDigest}=await import('./inspect.mjs');
    return projectDigest(client,company,page);
  }};
}
