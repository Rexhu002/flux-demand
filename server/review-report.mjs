// A bounded, ordered selection of shared watches. Each entry follows the
// single-trace read. No stored report, model request or inbox disposition.
import {readSharedTrace,checkSharedTraces} from './review-trace.mjs';
import {discussionFigures,reviewMeasurementPeriod} from './review-draft.mjs';
import {agentDigest,revisionAudience} from './project-revisions.mjs';

const label={ready:'可复核',waiting:'等数据',manual:'待人工确认',paused:'约定已暂停',
  unavailable:'缺少完整比较',no_rule:'暂无共享约定',choose:'待选约定'};
const clean=s=>String(s??'').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim();
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const only=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
const at=iso=>Number.isFinite(Date.parse(iso))?new Date(Date.parse(iso)+28800000).toISOString().slice(0,16).replace('T',' '):'';
function selection(body,{bad,agentId}){
  if(!only(body,['schemaVersion','items','revision'])||body.schemaVersion!==1||
    !Array.isArray(body.items)||!body.items.length||body.items.length>8||
    body.revision!==undefined&&!hash(body.revision))bad();
  const ids=new Set();
  return body.items.map(item=>{
    if(!only(item,['demandId','revision','note','traceRevision']))bad();
    const {demandId:id,revision,note,traceRevision}=item;
    if(!agentId(id)||ids.has(id)||revision!==undefined&&!hash(revision)||
      body.revision&&!traceRevision||traceRevision!==undefined&&(!revision||!hash(traceRevision))||
      note!==undefined&&(!revision||!only(note,['id','version'])||!globalThis.FlowMemory.validId(note.id)||
        !Number.isSafeInteger(note.version)||note.version<1))bad();
    ids.add(id);
    // Deliberately exclude notes=1. Only reference metadata can be requested.
    return [id,new URLSearchParams({...(revision?{revision}:{}),...(traceRevision?{traceRevision}:{}),
      ...(note?{thread:note.id,version:note.version}:{})})];
  });
}

function entry({trace:t,title,details,validUntil},choose){
  const {demandId,revision,traceRevision,state,selected,choices,analysis,coverage:c,others}=t;
  const ref=({note,decision,status,message})=>({note,decision,status,message:clean(message)});
  const base={demandId,title:clean(title),revision,traceRevision,state,validUntil:validUntil??null,
    selected:selected?ref(selected):null,choices:choices.map(ref),others};
  // Never mix an unresolved choice with a partially copyable numeric report.
  if(choose)return {item:base};
  const {segment,source,aggregation,method,analysisMetric,period,places,pairedDays,baselineDays,required,allocation,risk}=c;
  const coverage={segment,source,aggregation,method,analysisMetric,period,places,pairedDays,baselineDays,
    required,allocation,risk,versions:c.versions,gaps:c.gaps.map(g=>g.code)};
  const {comparison,intermediate}=analysis;
  const linked=comparison?{method:analysis.method,comparison:comparison.state,
    status:comparison.latest.status,dataThrough:comparison.latest.dataThrough,intermediate:!!intermediate,
    gaps:comparison.gaps.length}:{};
  const {figures,lines}=t.draft?discussionFigures(c,t.draft):{figures:null};
  return {item:{...base,coverage,analysis:{state:analysis.state,...linked},details:details.map(clean),figures},lines};
}

function heading(item){
  return 'AD-'+item.demandId+' · '+(item.title||'未命名项目')+' ｜ '+label[item.state];
}
function choiceList(items){
  return ['选定复核约定后再生成讨论稿。编号只在本次清单内有效，记录时间为北京时间。',
    ...items.map(item=>[heading(item),...item.choices.map((c,i)=>
      '  '+(i+1)+'. '+[at(c.note.at),c.note.segment&&'第 '+c.note.segment+' 段',label[c.status],c.message].filter(Boolean).join(' · '))].join('\n'))
  ].join('\n\n');
}

function discussion(entries,asOf){
  const ready=entries.filter(e=>e.item.figures).length;
  const shared=new Map();
  function remember(message,item){
    if(!message)return;
    if(!shared.has(message))shared.set(message,[]);
    shared.get(message).push('AD-'+item.demandId);
  }
  const blocks=entries.map(({item,lines:numbers})=>{
    const {coverage:c,figures:f,details}=item;
    const source=c.source==='external'?'外部取数':'工作区数据';
    const agg={source_group_mean:'源端组均值',source_group_sum:'源端组总量'}[c.aggregation];
    const context=['第 '+c.segment+' 段',c.method==='did'?'DID':'普通实验',source,agg,
      '版位 '+(c.places.map(clean).join('、')||'全部')].filter(Boolean).join(' · ');
    const lines=[heading(item),context];
    if(c.allocation==='suspect')lines.push(clean(c.risk));
    for(const detail of details){
      if(item.analysis.state==='missing_grant'&&detail==='缺少关联分析读取权限。')remember(detail,item);
      else lines.push(detail);
    }
    if(f){
      const {span,rule,label:metric}=reviewMeasurementPeriod(c);
      const excluded=c.period.excluded.filter(d=>d!==c.period.intervention);
      lines.push(span+'（'+c.pairedDays+' 个完整配对日）',
        ...(excluded.length?['另排除 '+excluded.join('、')]:[]),metric+' · '+rule,...numbers);
      const lead=f.leads;
      if(!lead.pairs){
        const detail=[lead.date,lead.message].filter(Boolean).join(' · ');
        if(['unconfigured','missing_grant','unsupported_method'].includes(lead.state))remember(detail,item);
        else lines.push(clean(detail));
      }
      for(const message of f.limitations)if(c.allocation!=='suspect'||message!==c.risk)remember(message,item);
    }
    return lines.join('\n');
  });
  const limits=Array.from(shared,([s,ids])=>(ids.length===entries.length?'':ids.join('、')+' · ')+clean(s));
  return ['实验复核讨论稿 · '+asOf+' 北京时间\n所选 '+entries.length+' 个项目，'+ready+' 个可引用数字。只核对当前分段及选定的约定。',
    ...blocks,limits.length?'判断边界\n'+limits.join('\n'):'','仅供讨论，放量与否由人决定。'].filter(Boolean).join('\n\n');
}

export async function sharedReviewReport(ctx,body,tools){
  const reads=[];
  for(const [id,params] of selection(body,tools)){
    const read=await readSharedTrace(ctx,id,params,tools);
    if(!read.trace.active)tools.missing();
    reads.push(read);
  }
  const asOf=reads[0].trace.asOf,choose=reads.some(r=>r.trace.state==='choose');
  const entries=reads.map(r=>entry(r,choose)),items=entries.map(e=>e.item);
  const text=choose?choiceList(items):discussion(entries,asOf);
  const audience=await agentDigest(['review-report-audience-v1',ctx.company,revisionAudience(ctx)]);
  const result={schemaVersion:1,view:'review-report',company:ctx.company,asOf,timezone:'Asia/Shanghai',audience,
    scope:'current_shared',state:choose?'choose':'draft',requiresHumanDecision:true,items,text};
  const revision=await agentDigest(['review-report-v1',result]);
  if(body.revision&&body.revision!==revision)tools.conflict();
  // A change to the first project while reading the last invalidates all.
  await checkSharedTraces(ctx,reads,tools.conflict);
  return {...result,revision};
}
