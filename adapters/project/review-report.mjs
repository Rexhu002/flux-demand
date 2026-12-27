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

export async function reviewReport(api,origin,company,token,input){
  const sign=data=>createHmac('sha256',token).update(JSON.stringify(['flowdesk-report-v1',origin,company,data],
    (_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
  function open(prior,state){
    if(!prior||prior.state!==state||!digest(prior.signature))damaged();
    const {signature,...body}=prior;
    if(!timingSafeEqual(Buffer.from(signature),Buffer.from(sign(body))))damaged();
    return body;
  }
  let items,revision,updates;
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
    const verify=only(input,['verify']);
    if(!verify&&!only(input,['choose','picks']))invalid();
    const prior=verify?open(input.verify,'draft'):open(input.choose,'choose');
    if(verify){revision=prior.revision;updates=prior.updates;}
    const choices=prior.items.filter(i=>i.state==='choose');
    if(!verify&&(!only(input.picks,choices.map(c=>c.demandId))||Object.keys(input.picks).length!==choices.length))invalid();
    items=prior.items.map(({demandId,revision,traceRevision,state,selected,choices})=>{
      if(state!=='choose')return {demandId,revision,traceRevision,...(selected?{note:pointer(selected.note)}:{})};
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
  if(revision&&signature!==input.verify.signature)bad();
  current(report);
  return {...report,signature};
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
      if(JSON.stringify(f(row))!==JSON.stringify(f(old)))reasons.push(label);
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
