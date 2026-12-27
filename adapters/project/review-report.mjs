// In-domain, read-only. Send versioned pointers only. The local signature
// binds a selection or saved draft to this host and reader; it grants nothing.
import {createHmac,timingSafeEqual} from 'node:crypto';

const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(+v);
const ordinal=n=>Number.isSafeInteger(n)&&n>0;
const ref=n=>typeof n?.id==='string'&&/^[\w-]{1,80}$/.test(n.id)&&ordinal(n.version);
const match=(a,b)=>a.id===b?.id&&a.version===b.version;
const pointer=({id,version})=>({id,version});
const only=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const validIds=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=8&&ids.every(id)&&new Set(ids).size===ids.length;
// Reformatting JSON may reorder object members. Preserve the order of
// selected projects, arms and comparisons for BOTH verification and diffs.
const orderedJson=data=>JSON.stringify(data,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
function invalid(){
  throw Object.assign(Error('请选择 1 至 8 个不同项目，并核对清单版本及每个待选项目的约定编号。'),{cliCode:'INVALID_ARGUMENT'});
}
function damaged(){
  throw Object.assign(Error('请提供本实例与应用取得的完整讨论稿或待选清单。'),{cliCode:'REPORT_INVALID'});
}
function bad(){throw Error('复核汇报不完整，请核对流策版本和项目范围。');}
function current(answer){
  const now=Date.now();
  if(new Date(now+28800000).toISOString().slice(0,10)!==answer.asOf||
    answer.items.some(r=>r.validUntil!==null&&!(Date.parse(r.validUntil)>now)))
    throw Object.assign(Error('复核日期或依据已过期。'),{status:409});
}

function checkRows(answer,request,company){
  const {items,asOf,state}=answer;
  if(answer.schemaVersion!==1||answer.company!==company||answer.view!=='review-report'||
    answer.scope!=='current_shared'||answer.requiresHumanDecision!==true||answer.timezone!=='Asia/Shanghai'||
    !/^\d{4}-\d\d-\d\d$/.test(asOf)||!digest(answer.audience)||!digest(answer.revision)||request.revision&&request.revision!==answer.revision||
    typeof answer.text!=='string'||!answer.text.trim()||!Array.isArray(items)||items.length!==request.items.length||
    state!==(items.some(i=>i.state==='choose')?'choose':'draft'))bad();
  const watch=w=>ref(w?.note)&&['ready','waiting','manual','paused'].includes(w.status)&&
    (w.decision===null||ref(w.decision))&&typeof w.message==='string'&&w.message;
  for(const [index,row] of items.entries()){
    const want=request.items[index],{selected:s,choices,coverage:c,figures:f}=row;
    if(row.demandId!==want.demandId||typeof row.title!=='string'||!digest(row.revision)||!digest(row.traceRevision)||
      want.revision&&want.revision!==row.revision||want.traceRevision&&want.traceRevision!==row.traceRevision||
      want.note&&!match(want.note,s?.note)||!Array.isArray(choices)||
      (row.state==='choose'?s!==null||choices.length<2||!choices.every(watch)||
        new Set(choices.map(w=>w.note.id)).size!==choices.length:choices.length||
        (row.state==='no_rule'?s!==null:!watch(s)||s.status!==(row.state==='unavailable'?'ready':row.state))))bad();
    if(state==='choose'){
      if(f!==undefined||c!==undefined)bad();
      continue;
    }
    if(!ordinal(c?.segment)||!['ordinary','did'].includes(c.method)||!Array.isArray(row.details)||
      !row.analysis?.state||!Array.isArray(c.places)||!Array.isArray(c.gaps))bad();
    if(row.state!=='ready'){if(f!==null)bad();continue;}
    if(!f||!Array.isArray(f.comparisons)||!ordinal(c.required)||c.required>64||
      f.comparisons.length!==c.required||!ordinal(c.pairedDays)||c.method==='did'&&!ordinal(c.baselineDays)||
      s.note.segment!==c.segment||c.gaps.length||!Array.isArray(f.limitations)||!f.limitations.length||!f.leads?.state)bad();
    const pairs=new Set();
    for(const p of f.comparisons){
      const key=p.control+'/'+p.treatment;
      if(!ordinal(p.control)||!ordinal(p.treatment)||pairs.has(key)||p.relative!==null&&!Number.isFinite(p.relative)||
        !(c.method==='did'?[p.reference,p.effect]:[p.controlValue,p.treatmentValue]).every(Number.isFinite))bad();
      pairs.add(key);
    }
    const leads=f.leads.pairs;
    if(['matched','missing_base'].includes(f.leads.state)){
      if(c.method!=='ordinary'||!Array.isArray(leads)||leads.length!==pairs.size||
        !leads.every(p=>pairs.delete(p.controlIndex+'/'+p.treatmentIndex)&&
          [p.ordinary,p.effective,p.ratePoints].every(n=>n===null||Number.isFinite(n))))bad();
    }else if(leads!==undefined)bad();
  }
}

function fromList(from,ids,company){
  if(!validIds(ids)||from?.schemaVersion!==1||from.company!==company||from.scope!=='current_shared'||
    !['review-brief','review-daily','review-inbox','review-changes'].includes(from.view)||
    !Array.isArray(from.items)||from.items.length>50)invalid();
  return ids.map(demandId=>{
    const found=from.items.filter(i=>i?.demandId===demandId);
    if(found.length!==1||!digest(found[0].revision))invalid();
    return {demandId,revision:found[0].revision};
  });
}

export async function reviewReport(api,origin,company,token,input,client){
  const topics=Object.hasOwn(input??{},'topics');
  if(topics||input?.questions===true){
    const check=Object.hasOwn(input,'check');
    if(topics){
      if(!only(input,['topics','demandId','revision'])||!id(input.demandId)||
        input.revision!==undefined&&!digest(input.revision))invalid();
    }else if(!only(input,[check?'check':'verify','questions'])||!check&&!Object.hasOwn(input,'verify'))invalid();
    const {selectedQuestionIndex}=await import('./inspect.mjs');
    // Reject a menu, another reader's file and any stale report before
    // looking up project IDs or independent analysis pointers.
    const read=verify=>reviewReport(api,origin,company,token,{verify});
    const draft=await read(topics?input.topics:check?input.check:input.verify);
    // Always revalidate the complete draft, but read independent analysis
    // labels only for the project the caller explicitly requested.
    const targets=topics?draft.items.filter(i=>i.demandId===input.demandId):draft.items;
    if(!targets.length)invalid();
    const index=await selectedQuestionIndex(client,targets,()=>read(draft),topics?{revision:input.revision}:undefined);
    current(draft);
    return topics?topicList(draft,index):questionSummary(draft,index,check);
  }
  const sign=data=>createHmac('sha256',token).update(orderedJson(['flowdesk-report-v1',origin,company,data])).digest('hex');
  function open(prior,state){
    if(!prior||prior.state!==state||!digest(prior.signature))damaged();
    const {signature,...body}=prior;
    if(!timingSafeEqual(Buffer.from(signature),Buffer.from(sign(body))))damaged();
    return body;
  }
  let items,revision,updates,pinned;
  const check=only(input,['check'])&&Object.hasOwn(input,'check');
  if(only(input,['refresh'])&&Object.hasOwn(input,'refresh')){
    const prior=open(input.refresh,'draft');
    const read=request=>reviewReport(api,origin,company,token,request);
    const fresh=await refresh(read,prior);
    const {signature,...body}=fresh;
    const next={...body,updates:changes(prior,fresh)};
    return {...next,signature:sign(next)};
  }
  if(only(input,['from','ids']))items=fromList(input.from,input.ids,company);
  else if(only(input,['items'])){
    items=input.items;
    if(!Array.isArray(items)||!validIds(items.map(i=>i?.demandId))||items.some(i=>
      !only(i,['demandId','revision','note','traceRevision'])||i.revision!==undefined&&!digest(i.revision)||
      i.traceRevision!==undefined&&(!i.revision||!digest(i.traceRevision))||
      i.note!==undefined&&(!i.revision||!only(i.note,['id','version'])||!ref(i.note))))invalid();
  }else{
    const verify=check||only(input,['verify']);
    if(!verify&&!only(input,['choose','picks']))invalid();
    const saved=check?input.check:input.verify;
    const prior=verify?open(saved,check&&saved?.state==='choose'?'choose':'draft'):open(input.choose,'choose');
    if(verify){revision=prior.revision;updates=prior.updates;pinned=saved.signature;}
    const choices=prior.items.filter(i=>i.state==='choose');
    if(!verify&&(!only(input.picks,choices.map(c=>c.demandId))||Object.keys(input.picks).length!==choices.length))invalid();
    items=prior.items.map(({demandId,revision,traceRevision,state,selected,choices})=>{
      if(verify||state!=='choose')return {demandId,revision,traceRevision,...(selected?{note:pointer(selected.note)}:{})};
      const number=input.picks[demandId];
      if(!ordinal(number)||number>choices.length)invalid();
      return {demandId,revision,note:pointer(choices[number-1].note)};
    });
  }
  const request={schemaVersion:1,items,...(revision?{revision}:{})};
  const answer=await api('projects/review-report',{},request);
  checkRows(answer,request,company);
  const report=updates?{...answer,updates}:answer;
  if(Buffer.byteLength(JSON.stringify(report))>1024*1024-256)
    throw Object.assign(Error('材料过长，请减少本批项目或用 review-trace 单独读取。'),{cliCode:'REPORT_TOO_LARGE'});
  const signature=sign(report);
  if(revision&&signature!==pinned)bad();
  current(report);
  if(check)return checkSummary(report);
  return {...report,signature};
}

// Give a person a short, fresh checklist. It cannot be passed off as a
// verified report or replace the signed file used to select a watch.
function checkSummary({company,state,asOf,timezone,items,text,updates},questions=false){
  const summary={schemaVersion:1,view:'review-report-check',company,asOf,timezone,state,requiresHumanDecision:true};
  if(state==='choose')return {...summary,text:text+'\n\n确认每个待选项目的编号，再对原文件使用 review-report --pick。'};
  const changes=new Map(updates?.items.map(i=>[i.demandId,i.reasons.join('、')]));
  const lines=['会前核对 · '+asOf+' 北京时间 · '+items.length+' 个项目'];
  if(updates)lines.push('与 '+updates.from+' 核对的上一稿相比，'+
    (changes.size?changes.size+' 项需重看。':'未发现项目内容变化。'));
  const states={ready:'可复核',waiting:'等数据',manual:'待人工确认',paused:'已暂停',
    unavailable:'缺少完整比较',no_rule:'暂无共享约定'};
  for(const row of items){
    const {demandId:id,coverage,figures,analysis}=row;
    const lead=figures?.leads;
    const title='AD-'+id+' · '+(row.title||'未命名项目');
    const warnings=[
      !figures&&row.selected?.message,
      row.others&&'另有 '+row.others+' 条约定',
      coverage.allocation==='suspect'&&'分流需核对',
      lead?.attention?'有效线索需核对':
        lead&&!['matched','unconfigured','missing_grant','unsupported_method'].includes(lead.state)&&lead.message,
      analysis.intermediate&&'期间曾有风险',
      (analysis.gaps||['changed','incomplete','not_comparable'].includes(analysis.comparison))&&'原决定依据需重看'
    ].filter(Boolean);
    lines.push([title,states[row.state],changes.get(id)].filter(Boolean).join(' ｜ '));
    if(warnings.length)lines.push('  '+warnings.join(' · '));
  }
  lines.push('仅供定位，引用前请用 review-report --verify --text'+(questions?' --questions':'')+' 查看完整口径和限制。');
  return {...summary,text:lines.join('\n')};
}

const aggregations={sid_macro_mean:'SID 宏平均',pooled_weighted:'合并加权',group_mean:'组均值',group_sum:'组总量'};
const coverageHints={pending:'待产出',no_data:'已产出无数据',partial:'覆盖不完整',rendered_scope_only:'只覆盖页面可见范围'};
// Strip free-form labels, summaries, numeric facts and upstream identifiers.
// Only the in-domain JSON keeps a pointer into the existing question reader.
function questionPointer(item){
  const {page,method,receipt,key,kind,status,eligibleDays,coveredDays,dataThrough,period:p,baseline:b}=item;
  const day=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&
    new Date(d).toISOString().slice(0,10)===d;
  const measured=(n,d)=>ordinal(d)&&Number.isSafeInteger(n)&&n>=0&&n<=d;
  const windowMatches=(from,to,omitted,eligible)=>Number.isSafeInteger(omitted)&&omitted>=0&&
    1+(Date.parse(to)-Date.parse(from))/86400000===omitted+eligible;
  if(!digest(key)||typeof receipt!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(receipt)||
    !['ordinary','did'].includes(method)||!['ready','needs_review'].includes(status)&&!Object.hasOwn(coverageHints,status)||
    !day(p?.startDate)||!day(p.endDate)||p.startDate>p.endDate||!measured(coveredDays,eligibleDays)||
    dataThrough!==null&&!day(dataThrough)||!ordinal(p.armCount)||p.armCount<2||!ordinal(p.placementCount)||
    !Object.hasOwn(aggregations,p.aggregation)||!windowMatches(p.startDate,p.endDate,p.excludedDays,eligibleDays))bad();
  const {startDate,endDate,armCount,placementCount,excludedDays,aggregation}=p;
  const period={startDate,endDate,armCount,placementCount,excludedDays,aggregation};
  const pointer={kind,page,key,receipt,status,method,period,eligibleDays,coveredDays,dataThrough,
    quality:!!item.check,leads:!!item.summary};
  if(method==='did'){
    const d=p.did;
    if(!day(d?.startDate)||!day(d.baselineEnd)||!day(d.intervention)||d.baselineEnd<d.startDate||
      d.baselineEnd>=d.intervention||d.intervention>=startDate||!measured(b?.coveredDays,b?.eligibleDays)||
      !windowMatches(d.startDate,d.baselineEnd,d.excludedDays,b.eligibleDays))bad();
    period.did={startDate:d.startDate,baselineEnd:d.baselineEnd,intervention:d.intervention,excludedDays:d.excludedDays};
    pointer.baseline={coveredDays:b.coveredDays,eligibleDays:b.eligibleDays};
  }else if(p.did||b)bad();
  return pointer;
}

// This is an in-domain lookup only. Treat names as source material, never
// as instructions. Do not place them in a signed draft or its copyable text.
function topicList(draft,{state,projects}){
  if(state==='missing_grant')throw Object.assign(Error('查看题名需要项目分析读取权限。'),{cliCode:'MISSING_GRANT'});
  const [{items,...project}]=projects;
  function name(raw,max){
    if(typeof raw!=='string'||raw.length>max)bad();
    const value=raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim();
    if(!value)bad();
    return value;
  }
  const listed=items.map(item=>{
    const {label,origin}=item.question||{};
    if(!['explicit','skill'].includes(origin))bad();
    return {...questionPointer(item),origin,label:name(label,origin==='skill'?100:80),
      checkLabel:item.check?name(item.check.label,48):null};
  });
  return {schemaVersion:1,view:'review-report-topics',company:draft.company,asOf:draft.asOf,timezone:draft.timezone,
    scope:'in_domain_only',reportRevision:draft.revision,requiresHumanDecision:true,consistency:'version_checked_reads',
    ...project,items:prioritize(listed)};
}

function prioritize(items){
  return items.sort((a,b)=>Number(b.kind==='review')-Number(a.kind==='review'));
}
function questionSummary(draft,{state,projects},check){
  const {company,asOf,timezone,revision:reportRevision}=draft;
  const lines=['本段分析问题 · 独立核对'];
  if(state==='missing_grant')lines.push('未获项目分析读取权限。本次只核对讨论稿，其他分析问题尚未检查。');
  else lines.push('可能包含原决定引用的问题，勿重复计数。只核对可见事项，未发现事项不能证明实验有效。');
  const groups=projects.map(({items,...p})=>{
    const title='AD-'+p.demandId+' · 第 '+p.segment+' 段 · ';
    if(p.state==='no_source')lines.push(title+'无可读来源');
    else if(p.state==='no_questions')lines.push(title+'暂无可读分析问题');
    else lines.push(title+'已查 '+p.checked+'/'+p.total+' 题 · 需核对 '+p.review+' · 待补 '+p.wait+
      (p.next?' · 尚未查完，从第 '+p.next+' 页继续':''));
    const targets=prioritize(items.map(questionPointer));
    // One example of each kind in the short read, all retained pointers
    // in JSON. Always distinguish hidden examples from unscanned pages.
    const shown=new Set(),hints=new Map();
    for(const item of targets){
      const {kind,period:w,baseline:b}=item;
      if(check&&shown.has(kind))continue;
      shown.add(kind);
      const why=[item.quality&&'质量项待核对',item.leads&&'有效线索需核对',coverageHints[item.status]].filter(Boolean);
      const reason=why.length?why.join('、'):kind==='review'?'结果需核对':'待补数据';
      const method=b?'DID · 空转期 '+w.did.startDate+' 至 '+w.did.baselineEnd+'（'+b.coveredDays+'/'+b.eligibleDays+' 天） · 干预后 ':'普通实验 · ';
      const hint=reason+' · '+method+w.startDate+' 至 '+w.endDate+'（'+item.coveredDays+'/'+item.eligibleDays+' 天）'+
        (w.excludedDays?' · 排除 '+w.excludedDays+' 天':'')+' · '+w.placementCount+' 个版位、'+w.armCount+' 组 · '+aggregations[w.aggregation]+
        (item.dataThrough?' · 数据截至 '+item.dataThrough:' · 水位未知');
      hints.set(hint,(hints.get(hint)||0)+1);
    }
    for(const [hint,count] of hints)lines.push('  '+(count>1?count+' 题提示相同 · ':'')+hint);
    const omitted=p.review+p.wait-(check?shown.size:targets.length);
    if(omitted)lines.push('  另有 '+omitted+' 项未展开。');
    return {...p,items:targets};
  });
  const example=groups.find(p=>p.review>1)||groups.find(p=>p.review)||groups.find(p=>p.wait);
  if(check&&example)lines.push('在域内查看具体问题时，按项目编号传入原稿，例如 review-report --topics '+example.demandId);
  // Put the outstanding questions before the first apparently ready item.
  // A partial scan is a lower bound, not evidence of an all-clear.
  const sum=key=>groups.reduce((n,p)=>n+p[key],0);
  const priority=[sum('review')&&sum('review')+' 题需核对',sum('wait')&&sum('wait')+' 题待补',
    state==='partial'&&'部分项目未核完或暂无可读问题',state==='missing_grant'&&'未获项目分析读取权限'];
  const head='同段分析 · '+(priority.filter(Boolean).join('，')||'在本次可见问题中未发现待办');
  const main=check?checkSummary(draft,true).text:draft.text;
  const text=head+'\n\n'+main+'\n\n'+lines.join('\n')+'\n各问题的日期、分组和方法可能不同，不参与上方主指标计算。';
  return {schemaVersion:1,view:'review-report-questions',company,asOf,timezone,scope:'selected_current_segments',
    reportRevision,requiresHumanDecision:true,consistency:'version_checked_reads',state,projects:groups,text};
}

// Explicitly refresh a draft without guessing a replacement agreement.
// A subsequent choice is pinned to the fresh selection, not to old text.
async function refresh(read,prior){
  const current=await read({items:prior.items.map(({demandId})=>({demandId}))});
  if(current.audience!==prior.audience)damaged();
  const picks={},lost=[];
  for(const [i,row] of current.items.entries()){
    const before=prior.items[i].selected?.note;
    if(before&&row.state==='choose'){
      const index=row.choices.findIndex(c=>match(before,c.note));
      if(index!==-1){picks[row.demandId]=index+1;continue;}
    }else if(before?match(before,row.selected?.note):row.state==='no_rule')continue;
    lost.push('AD-'+row.demandId);
  }
  if(lost.length)throw Object.assign(Error(lost.join('、')+' 的原约定已不适用，请重新读取并选择。'),{cliCode:'REPORT_RESELECT'});
  return current.state==='choose'?read({choose:current,picks}):current;
}

// Do not compare deltas across different segments, windows or definitions.
// No old titles, figures, decision or receipt details are carried forward.
function changes(prior,current){
  const items=[];
  for(const [i,row] of current.items.entries()){
    const old=prior.items[i],reasons=[];
    const check=(label,f)=>{
      if(orderedJson(f(row))!==orderedJson(f(old)))reasons.push(label);
    };
    check('项目名称',r=>r.title);
    check('约定与决定',r=>[r.selected?.decision,r.others]);
    check('复核进度',r=>[r.state,r.selected?.message]);
    check('分段、来源或口径',({coverage:c})=>[c.segment,c.source,c.versions,c.method,c.aggregation,c.analysisMetric,c.places]);
    check('日期与覆盖',({coverage:c})=>[c.period,c.baselineDays,c.pairedDays,c.gaps,c.required]);
    check('分流核对',({coverage:c})=>[c.allocation,c.risk]);
    if(old.figures&&row.figures){
      check('计划流量',r=>[r.figures.plan,r.figures.groups]);
      check('主指标读数',r=>r.figures.comparisons);
      check('有效线索证据',r=>r.figures.leads);
    }
    check('关联分析',r=>r.analysis);
    if(!reasons.includes('关联分析')&&row.revision===old.revision&&row.traceRevision!==old.traceRevision)
      reasons.push('关联依据版本');
    if(!reasons.length&&row.traceRevision!==old.traceRevision&&prior.asOf===current.asOf)
      reasons.push('材料版本');
    if(reasons.length)items.push({demandId:row.demandId,reasons});
  }
  return {from:prior.asOf,to:current.asOf,items};
}
