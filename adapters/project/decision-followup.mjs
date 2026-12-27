// Read-only, in-domain runner. A caller commits its checkpoint only after
// consuming a full result. The server never stores or trusts this state.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {labels,coverage,beijing} from './question-decisions.mjs';

const limit=256,detailLimit=4,versionLimit=3;
const fields={skillVersion:'分析工具版本',provider:'来源',startDate:'起始日',endDate:'截止日',aggregation:'聚合口径',
  excludedDates:'排除日期',placements:'版位',armIds:'实验分组',metrics:'指标定义'};
const citationStatus={current:'当前版本',changed:'历史版本',reviewed:'已核对',pending:'待核对',
  withdrawn:'已撤回',unavailable:'依据不可用'};
const id=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const count=v=>Number.isSafeInteger(v)&&v>=0;
const positive=v=>count(v)&&v>0;
const when=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const only=(o,names)=>o&&Object.keys(o).every(k=>names.includes(k));
const check=(ok)=>{if(!ok)throw Error('请核对流策版本、决定指针和复核范围。');};
const conflict=()=>{throw Object.assign(Error('引用或数据已更新，请重新读取。'),{status:409});};
const fail=(cliCode,message)=>{throw Object.assign(Error(message),{cliCode});};

function validateComparison(c,segment){
  check(only(c,['segment','question','skill','source','provider','primaryMetric','aggregation','placements','excludedDates',
    'original','latest','extended','differences','changes','gaps','moreChanges','state'])&&c.segment===segment&&
    c.question?.id&&c.original?.id!==c.latest?.id&&['changed','not_comparable','incomplete','unchanged'].includes(c.state)&&
    [c.placements,c.excludedDates,c.differences,c.changes,c.gaps].every(Array.isArray)&&c.changes.length<=4&&
    c.changes.every(x=>['quality','coverage','ordering'].includes(x.type)));
  for(const r of [c.original,c.latest])check(typeof r?.id==='string'&&when(r.generatedAt)&&Object.hasOwn(coverage,r.status)&&
    when(r.startDate)&&when(r.endDate)&&r.startDate<=r.endDate);
}

export async function followupPage(api,company,demand,page,revision,ifRevision){
  const r=await api('projects',{view:'decision-followup',page,...(demand?{id:demand}:{}),
    ...(revision?{revision}:{}),...(ifRevision?{ifRevision}:{})});
  const header=['schemaVersion','view','scope','method','requiresHumanDecision','company','audience','revision','projects','total'];
  check(r.schemaVersion===1&&r.company===company&&r.view==='decision-followup'&&r.scope==='current_shared_standalone'&&
    r.requiresHumanDecision===true&&r.method==='ordinary'&&hex(r.audience)&&hex(r.revision)&&(!revision||r.revision===revision)&&
    count(r.projects)&&count(r.total));
  if(r.notModified===true){
    check(ifRevision===r.revision&&only(r,[...header,'notModified']));
    return r;
  }
  check(only(r,[...header,'page','pageSize','checked','metricChanged','next','items'])&&
    r.page===page&&positive(r.pageSize)&&r.pageSize<=8&&count(r.checked)&&
    count(r.metricChanged)&&r.checked===Math.min(r.pageSize,r.total-(page-1)*r.pageSize)&&(page===1||r.checked>0)&&
    r.next===(page*r.pageSize<r.total?page+1:null)&&Array.isArray(r.items)&&r.items.length+r.metricChanged<=r.checked);
  const seen=new Set();
  for(const x of r.items){
    check(only(x,['demandId','demandVersion','title','segment','key','note','signals','comparison','scopeChanges','intermediate'])&&
      id(x.demandId)&&(!demand||x.demandId===demand)&&typeof x.demandVersion==='string'&&x.demandVersion&&
      positive(x.segment)&&hex(x.key)&&typeof x.title==='string'&&only(x.note,['id','version','at'])&&
      /^[\w-]{1,80}$/.test(x.note.id)&&positive(x.note.version)&&when(x.note.at)&&Array.isArray(x.signals)&&x.signals.length&&
      x.signals.every(k=>typeof k==='string'&&Object.hasOwn(labels,k))&&x.signals.includes('history')===!!x.intermediate);
    const k=x.demandId+'/'+x.note.id;
    check(!seen.has(k));seen.add(k);
    validateComparison(x.comparison,x.segment);
    check(Array.isArray(x.scopeChanges)&&x.scopeChanges.length===x.comparison.differences.length&&
      x.scopeChanges.every((v,i)=>only(v,['key','before','after'])&&Object.hasOwn(fields,v.key)&&
        v.key===x.comparison.differences[i]&&v.before!==undefined&&v.after!==undefined));
    if(x.intermediate){
      validateComparison(x.intermediate,x.segment);
      check(x.intermediate.original.id===x.comparison.original.id&&x.intermediate.latest.id!==x.comparison.latest.id&&
        x.intermediate.question.id===x.comparison.question.id);
    }
  }
  return r;
}

// Names, re-submission IDs, dates of a repeated poll and text never make a
// new risk. A revised decision, another direction, a new gap or an intervening
// episode after recovery does. Keep only keyed, opaque state on the host.
function meaning(x){
  const c=x.comparison;
  const sorted=items=>items.map(v=>JSON.stringify(v)).sort();
  return [x.note.version,c.original.id,x.signals,c.extended,sorted(c.differences),
    c.state==='not_comparable'?x.scopeChanges.map(v=>[v.key,v.after]):null,
    sorted(c.changes.map(v=>[v.type,v.key,v.armIds,v.to])),c.moreChanges,
    sorted(c.gaps.map(g=>[g.key,g.reason])),x.intermediate?.latest.id];
}
function marks(origin,company,token,demand,prior){
  const sign=parts=>createHmac('sha256',token)
    .update(JSON.stringify(['flowdesk-decision-followup-v1',origin,company,demand,...parts])).digest('hex');
  const seal=c=>sign(['checkpoint',c.audience,c.revision,c.metricChanged,c.entries]);
  const invalid=()=>fail('INVALID_CHECKPOINT','请提供同一实例、应用与项目范围的完整 checkpoint，或用 --start 重新检查。');
  if(prior!==undefined&&(!only(prior,['schemaVersion','audience','revision','metricChanged','entries','signature'])||prior.schemaVersion!==1||
    !hex(prior.audience)||!hex(prior.revision)||!count(prior.metricChanged)||!hex(prior.signature)||!Array.isArray(prior.entries)||prior.entries.length>limit||
    prior.entries.some(e=>!Array.isArray(e)||e.length!==2||!e.every(hex))||
    !timingSafeEqual(Buffer.from(prior.signature),Buffer.from(seal(prior)))))invalid();
  const previous=new Map(prior?.entries),entries=new Map();
  return {
    bind(audience){if(prior&&prior.audience!==audience)invalid();},
    record(x){
      const key=sign(['note',x.demandId,x.segment,x.key,x.note.id]),value=sign(['state',meaning(x)]);
      check(!entries.has(key));
      entries.set(key,value);
      return previous.get(key)!==value;
    },
    checkpoint(audience,revision,metricChanged){
      const c={schemaVersion:1,audience,revision,metricChanged,entries:[...entries]};
      return {...c,signature:seal(c)};
    }
  };
}

// Resolve the versions actually cited, including a version preceding a
// correction. The independently authorized graph is a preview, never proof
// of acceptance, publication or absence of impact. Recheck it before return.
async function trace(reader,{demandId:d,demandVersion,note},revision){
  const directory=await reader.citedVersions(d,note.id,note.version,{revision});
  if(directory.demandVersion!==demandVersion)conflict();
  if(!directory.enabled)return {state:'disabled'};
  const results=[];
  let partial=directory.total>versionLimit;
  for(const {version} of directory.items.slice(0,versionLimit)){
    const graph=await reader.impact(d,note.id,version);
    if(!graph.enabled||graph.demandVersion!==demandVersion||graph.source?.head!==note.version)conflict();
    check(Object.hasOwn(citationStatus,graph.source.status)&&positive(graph.total)&&graph.items.length===Math.min(16,graph.total)&&
      graph.next===(graph.total>16?2:null)&&typeof graph.truncated==='boolean');
    if(graph.next||graph.truncated)partial=true;
    const items=graph.items.map(x=>{
      check(id(x.id)&&positive(x.depth)&&typeof x.title==='string'&&typeof x.version==='string');
      const ref={demandId:x.id,title:x.title,demandVersion:x.version,depth:x.depth,type:x.type};
      if(x.type==='document'){
        check(typeof x.document==='string'&&positive(x.edition));
        return {...ref,document:x.document,edition:x.edition,documentTitle:x.documentTitle};
      }
      check(x.type==='record'&&typeof x.thread==='string'&&positive(x.revision)&&Object.hasOwn(citationStatus,x.status));
      return {...ref,thread:x.thread,revision:x.revision,kind:x.kind,status:x.status,head:x.head};
    });
    results.push({version,status:graph.source.status,total:graph.total,next:graph.next,truncated:graph.truncated,items});
  }
  return {state:partial?'partial':'visible',revision:directory.revision,citedVersions:directory.total,results};
}

const priority=signals=>signals.includes('quality')||signals.includes('ordering')?0:signals.includes('history')?1:
  signals.includes('not_comparable')?2:signals.includes('updated')?4:3;
function suggest(x){
  const s=x.signals,actions=[];
  if(s.includes('quality'))actions.push('核对质量检查及受影响的数据，再复核原决定');
  if(s.includes('ordering'))actions.push('核对组间排序反转的原因，先确认分流和样本覆盖');
  if(s.includes('history'))actions.push('回查期间的异常回执，核实后续是否已更正');
  if(s.includes('not_comparable'))actions.push('先对齐两次的统计范围与指标定义，再进行比较');
  if(s.includes('pending'))actions.push('等待完整数据产出后复查');
  if(s.includes('no_data')||s.includes('incomplete'))actions.push('核对缺口和数据水位，缺失不能按零处理');
  if(s.includes('updated'))actions.push('复核补齐或修订的证据是否影响原决定');
  if(x.impact?.results?.length)actions.push('逐一核对下游引用版本是否需要补充说明');
  return actions;
}

const line=v=>String(v??'').replace(/\s+/gu,' ').trim();
function value(v){
  if(!Array.isArray(v))return line(v)||'无';
  const brief=v.slice(0,4).map(x=>Array.isArray(x)?x.filter(Boolean).map(line).join(' / '):line(x));
  return (brief.join('、')||'无')+(v.length>4?' 等 '+v.length+' 项':'');
}
function evidence(c){
  const r=c.latest,parts=[coverage[r.status],r.startDate+' 至 '+r.endDate,
    r.dataThrough?'数据截至 '+r.dataThrough:'截止日未知'];
  if(count(r.coveredDays)&&count(r.eligibleDays))parts.push(`覆盖 ${r.coveredDays}/${r.eligibleDays} 天`);
  for(const change of c.changes){
    const {type,label,unit,before,after}=change;
    if(type==='quality')parts.push(`${line(label)} ${before??'未知'} → ${after??'未知'} ${line(unit)}（${change.to==='review'?'需复核':'已更新'}）`);
    if(type==='ordering')parts.push(`${line(label)}（${line(change.control)} / ${line(change.treatment)}）${before.join(' / ')} → ${after.join(' / ')} ${line(unit)}`);
    if(type==='coverage')parts.push('覆盖已补齐');
  }
  if(c.extended)parts.push('观察期已延长');
  if(c.gaps.length)parts.push(c.gaps.length+' 项缺口或待核查项');
  if(c.moreChanges)parts.push('另有 '+c.moreChanges+' 处变化');
  return parts.join('，');
}
function describe(r){
  const lines=[`已检查 ${r.projects} 个实验中项目，${r.total} 条待比对决定。${r.mode==='current'?'当前需核对':'本轮新增或变化'} ${r.items.length} 条。`];
  if(r.metricChanged)lines.push(`其中 ${r.metricChanged} 条主指标已变，暂停比较。`);
  for(const x of r.items){
    const c=x.comparison,ref=x.impact;
    lines.push('',`${line(x.title)}（${x.demandId}） · 第 ${x.segment} 段 · ${line(c.question.label||c.question.id)} · ${x.signals.map(s=>labels[s]).join('，')}`,
      `原决定 v${x.note.version} · ${beijing(x.note.at)} 北京时间 · 依据 ${c.original.startDate} 至 ${c.original.endDate} · ${line(c.source)}`);
    if(x.originalText)lines.push('决定原文「'+line(x.originalText)+'」');
    if(x.scopeChanges.length)lines.push('范围变化 · '+x.scopeChanges.map(v=>
      `${fields[v.key]} ${value(v.before)} → ${value(v.after)}`).join('，'));
    if(x.intermediate)lines.push('期间曾出现 · '+evidence(x.intermediate));
    lines.push('最新回执 · '+evidence(c));
    if(ref?.state==='disabled')lines.push('引用追踪未启用。');
    if(ref?.results){
      const docs=ref.results.flatMap(v=>v.items.filter(i=>i.type==='document').map(i=>
        `决定 v${v.version}（${citationStatus[v.status]}） → ${line(i.title)}《${line(i.documentTitle)||i.document}》v${i.edition}（${i.depth===1?'直接':'间接'}）`));
      if(docs.length)lines.push('可见引用 · '+docs.slice(0,4).join('，')+(docs.length>4?' 等':''));
      else lines.push('当前授权范围未见直接文档引用。');
      if(ref.state==='partial')lines.push('仅列部分引用，请按决定版本继续查询。');
    }
    lines.push('建议 · '+x.suggestions.join('。')+'。');
  }
  if(r.detailsDeferred)lines.push(`另有 ${r.detailsDeferred} 条未展开原文或引用，可按决定编号继续查询。`);
  lines.push('仅核对当前分段普通实验的独立共享决定。需人工判断，未改动决定、实验或个人提醒。');
  return lines.join('\n');
}

export async function followup({api,company,origin,token,id:demand,checkpoint,notes,note,reader}){
  const state=marks(origin,company,token,demand,checkpoint);
  const read=(page,revision,known)=>followupPage(api,company,demand,page,revision,known);
  const first=await read(1,undefined,checkpoint?.revision);
  const {revision,audience,projects,total}=first;
  state.bind(audience);
  if(total>limit)fail('SCAN_LIMIT','候选决定超过 256 条，请按单项目检查或使用带版本的分页接口。');
  if(first.notModified){
    const {notModified,...header}=first;
    const currentCount=checkpoint.entries.length;
    check(currentCount+checkpoint.metricChanged<=total);
    const r={...header,notModified,mode:'changes',checked:total,currentCount,metricChanged:checkpoint.metricChanged,
      affectedProjects:0,detailsDeferred:0,items:[],checkpoint};
    return {...r,text:describe(r)};
  }
  const items=[];
  let page=first,currentCount=0,metricChanged=0,checked=0;
  for(;;){
    if(page.audience!==audience||page.total!==total||page.projects!==projects||page.pageSize!==first.pageSize)conflict();
    metricChanged+=page.metricChanged;
    checked+=page.checked;
    for(const item of page.items){
      currentCount++;
      if(state.record(item))items.push(item);
    }
    if(!page.next)break;
    page=await read(page.next,revision);
  }
  check(checked===total);
  items.sort((a,b)=>priority(a.signals)-priority(b.signals)||Date.parse(b.note.at)-Date.parse(a.note.at));
  const details=!!(notes||reader);
  for(const [i,x] of items.entries()){
    if(i<detailLimit&&notes){
      const r=(await note(x.demandId,x.note.id,x.note.version)).note;
      if(r.kind!=='decision'||r.segment!==x.segment||r.analysisReceipt!==x.comparison.original.id||
        r.at!==x.note.at||typeof r.text!=='string')conflict();
      x.originalText=r.text;
    }
    if(reader)x.impact=i<detailLimit?await trace(reader,x):{state:'deferred'};
    x.suggestions=suggest(x);
  }
  if(reader)for(const x of items.slice(0,detailLimit)){
    const latest=await trace(reader,x,x.impact.revision);
    if(JSON.stringify(latest)!==JSON.stringify(x.impact))conflict();
  }
  if(first.next||details&&items.length){
    const end=await read(1,undefined,revision);
    if(!end.notModified||end.audience!==audience||end.total!==total||end.projects!==projects)conflict();
  }
  const result={schemaVersion:1,view:first.view,company,scope:first.scope,method:first.method,requiresHumanDecision:true,
    mode:checkpoint?'changes':'current',revision,projects,total,checked,metricChanged,currentCount,
    affectedProjects:new Set(items.map(x=>x.demandId)).size,detailsDeferred:details?Math.max(0,items.length-detailLimit):0,
    items,checkpoint:state.checkpoint(audience,revision,metricChanged)};
  return {...result,text:describe(result)};
}
