// A checkpoint joins two authorized attention scans, never two result sets.
// No question titles, project IDs, measured values or receipts need to survive a scan.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {projectDigest} from './inspect.mjs';

const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const pageNumber=x=>Number.isSafeInteger(x)&&x>=1&&x<=999999;
const record=(x,fields)=>x&&typeof x==='object'&&!Array.isArray(x)&&
  Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const states=['scanned','partial','no_source','no_questions'];
function invalid(){
  throw Object.assign(Error('事项检查点与实例、公司、授权或目录页不匹配。请核对后重新建立基线。'),{cliCode:'CHECKPOINT_INVALID'});
}

// Max 50 projects in three batches, 8 pages of <=160 inspected topics per
// batch, <=24 per project per page. Tuples keep dense checkpoints bounded.
function verify(checkpoint,seal){
  if(!record(checkpoint,['schemaVersion','page','tracker','collectedAt','entries','signature'])||
     checkpoint.schemaVersion!==1||!pageNumber(checkpoint.page)||!hash(checkpoint.signature)||
     typeof checkpoint.collectedAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(checkpoint.collectedAt)||
     !Array.isArray(checkpoint.entries)||checkpoint.entries.length>50||
     (checkpoint.entries.length?!hash(checkpoint.tracker):checkpoint.tracker!==null))invalid();
  let total=0;
  for(const entry of checkpoint.entries){
    if(!record(entry,['key','scope','series','state','marks'])||!hash(entry.key)||!hash(entry.scope)||
       entry.series!==null&&!hash(entry.series)||!states.includes(entry.state)||
       !Array.isArray(entry.marks)||entry.marks.length>192||(total+=entry.marks.length)>3840)invalid();
    for(const item of entry.marks){
      if(!Array.isArray(item)||item.length!==6||!hash(item[0])||!['review','wait'].includes(item[1])||
          !item.slice(2).every(hash))invalid();
    }
    if(new Set(entry.marks.map(m=>m[0])).size!==entry.marks.length)invalid();
  }
  if(new Set(checkpoint.entries.map(e=>e.key)).size!==checkpoint.entries.length||
    !timingSafeEqual(Buffer.from(checkpoint.signature),Buffer.from(seal(checkpoint))))invalid();
}

// Ignore attempt counts and page positions. A late, older receipt may add
// history without replacing the current evidence. Compare visible fields only.
function mark(sign,a){
  const {key,kind,receipt,status,method,period,eligibleDays,coveredDays,dataThrough,baseline,check,summary}=a;
  if(!hash(key)||typeof receipt!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(receipt)||
    !['ordinary','did'].includes(method)||!period||!a.question?.label||
    (method==='did')!==!!period.did||(method==='did')!==!!baseline)
    throw Object.assign(Error('分析事项定位不完整，请重新读取。'),{status:409});
  const {startDate,endDate,excludedDays,placementCount,armCount,aggregation,did}=period;
  return [sign(['key',key]),kind,
    sign(['range',key,method,startDate,endDate,excludedDays,placementCount,armCount,aggregation,
      did&&[did.startDate,did.baselineEnd,did.intervention,did.excludedDays]]),
    sign(['coverage',key,eligibleDays,coveredDays,dataThrough,baseline?.eligibleDays,baseline?.coveredDays]),
    sign(['signal',key,status,check&&[check.key,check.status,check.value,check.unit],summary]),
    sign(['latest',key,receipt])];
}

const captions={
  baseline:'首次核对',entered:'新进入本页',scope_changed:'分段、来源或回执范围变化',unconfirmed:'上次未查全',
  listed:'本次新增',to_review:'等数据转待复核',to_wait:'待复核转等数据',
  updated:'更新',replaced:'回执更新，需核对明细',unchanged:'清单提示未变'
};
const aspects={range:'清单范围',coverage:'覆盖或水位',signal:'状态或核查提示'};
function compare(prev,now,incomplete){
  if(!prev)return {reason:incomplete?'unconfirmed':'listed'};
  const differences=Object.keys(aspects).filter((_,i)=>prev[i+2]!==now[i+2]);
  if(prev[1]!==now[1])return {reason:now[1]==='review'?'to_review':'to_wait',differences};
  if(differences.length)return {reason:'updated',differences};
  if(prev[5]!==now[5])return {reason:'replaced'};
}

const name=value=>Array.from(String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,' ').replace(/\s+/g,' ').trim()).slice(0,48).join('');
function priority(item){
  if(item.reason==='unchanged')return item.kind==='review'?4:5;
  if(item.reason==='replaced')return 3;
  if(item.kind==='review')return 0;
  return item.reason==='to_wait'?1:2;
}
const beijing=iso=>new Date(Date.parse(iso)+28800000).toISOString().slice(0,19).replace('T',' ');
const statuses={pending:'待产出',no_data:'已产出无数据',rendered_scope_only:'仅可见范围',partial:'部分覆盖',needs_review:'待复核',ready:'待复核'};
const gaps={partial:'还有未查问题',no_source:'请核对来源授权',no_questions:'请核对本段分析回传'};
function summary({page,next,mode,counts,coverage,totals,items,projects,since,collectedAt}){
  const lines=[`实验事项 · 第 ${page} 页 · ${since?'与 '+beijing(since)+' 对照':'首次核对'} · 本次 ${beijing(collectedAt)}（北京时间）`];
  if(!coverage.projects)return lines[0]+'\n本页暂无可见的实验中项目。请核对页码与授权范围，无法判断原有事项是否仍需复核。';
  if(coverage.checked){
    const range=counts.partial||counts.noSource||counts.noQuestions?'已查范围内':'当前';
    lines.push(`${coverage.projects} 个项目，已查 ${coverage.checked}/${coverage.questions} 题。${range} ${totals.review} 题待复核，${totals.wait} 题等数据。`);
  }else lines.push(`本页有 ${coverage.projects} 个项目，暂无可核对的本段分析回执，无法判断当前风险。`);
  if(mode!=='baseline'){
    if(totals.changed||totals.unchanged)lines.push([totals.changed&&totals.changed+' 题新增或更新',
      totals.unchanged&&totals.unchanged+' 题清单提示未变'].filter(Boolean).join('，')+'。');
    if(totals.uncompared)lines.push(`${totals.uncompared} 题缺少可比记录。`);
    if(totals.unlisted)lines.push(`另有 ${totals.unlisted} 题本次未再列出，原因待核实。`);
    const resets=projects.filter(p=>p.comparison==='scope_changed').length;
    if(resets)lines.push(`${resets} 个项目的分段、来源或有效回执范围已变化，需按当前范围重新核对。`);
    if(projects.some(p=>p.comparison==='partial'))lines.push('两次巡检至少有一次未查全，仅对照已读取的事项。');
  }
  const missing=[counts.partial&&counts.partial+' 个项目未查完',counts.noSource&&counts.noSource+' 个项目无可见来源',
    counts.noQuestions&&counts.noQuestions+' 个项目本段暂无回执'].filter(Boolean);
  if(missing.length)lines.push('范围缺口 · '+missing.join('，')+'。');
  const details=projects.filter(p=>p.unlisted||p.comparison==='scope_changed'||p.state!=='scanned');
  for(const p of details.slice(0,3)){
    const tips=[gaps[p.state],p.comparison==='scope_changed'&&'需重新核对范围',p.unlisted&&p.unlisted+' 题未再列出'];
    lines.push(`  AD-${p.demandId} ${name(p.title)} · 第 ${p.segment} 段 · ${tips.filter(Boolean).join('，')}`);
  }
  if(details.length>3)lines.push(`另有 ${details.length-3} 个项目需核对范围，详见项目明细。`);
  if(next)lines.push(`还有第 ${next} 页项目，需单独核对。`);
  for(const a of items.slice(0,6)){
    const p=a.period;
    const status=statuses[a.status];
    const which=a.kind==='review'?'待复核':status||'等数据';
    const where=`AD-${a.demandId} ${name(a.title)} · 第 ${a.segment} 段 · ${a.method==='did'?'DID':'普通实验'}`;
    const why=a.reason==='updated'?a.differences.map(d=>aspects[d]).join('、')+'有变':captions[a.reason];
    const pre=p.did?`空转 ${p.did.startDate} 至 ${p.did.baselineEnd}（${a.baseline.coveredDays}/${a.baseline.eligibleDays} 天） · 干预后 `:'';
    lines.push(`${which}${status&&status!==which?'（'+status+'）':''} · ${why} · ${where} · ${name(a.question.label)}`,
      `  ${name(a.sourceLabel)} · ${pre}${p.startDate} 至 ${p.endDate}（${a.coveredDays}/${a.eligibleDays} 天） · ${a.dataThrough?'数据截至 '+a.dataThrough:'数据截止日未知'}`);
    if(a.check)lines.push(`  ${name(a.check.label)} ${a.check.value===null?'未知':a.check.value+name(a.check.unit)}`+
      (a.check.status==='unknown'&&a.check.value!==null?'（结论未知）':''));
    if(a.summary)lines.push('  '+name(a.summary));
  }
  if(items.length>6)lines.push(`另有 ${items.length-6} 题，详见事项明细。`);
  lines.push('仅对照两次可见清单。未列出或未查完的事项仍需核实，实验决策由人确认。');
  return lines.join('\n');
}

export async function digestChanges(client,origin,company,token,options={}){
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['checkpoint','page','includeUnchanged'].includes(k))||
    options.includeUnchanged!==undefined&&typeof options.includeUnchanged!=='boolean')invalid();
  const sign=parts=>createHmac('sha256',token).update(JSON.stringify(['flowdesk-attention-v1',origin,company,...parts])).digest('hex');
  const seal=c=>sign(['checkpoint',c.schemaVersion,c.page,c.tracker,c.collectedAt,
    c.entries.map(e=>[e.key,e.scope,e.series,e.state,e.marks])]);
  let prior;
  if(Object.hasOwn(options,'checkpoint')){
    verify(options.checkpoint,seal);
    prior=structuredClone(options.checkpoint);
  }
  const includeUnchanged=options.includeUnchanged===true;
  if(includeUnchanged&&!prior)invalid();
  const page=Object.hasOwn(options,'page')?options.page:prior?.page??1;
  if(!pageNumber(page)||prior&&prior.page!==page)invalid();
  const previous=new Map(prior?.entries.map(e=>[e.key,e]));
  const {tracker,scopes,projects:current,coverage,...scan}=await projectDigest(client,company,page,true);
  if(prior?.tracker&&tracker&&prior.tracker!==tracker)invalid();

  const projects=[],items=[],entries=[];
  const totals={review:0,wait:0,changed:0,unchanged:0,uncompared:0,unlisted:0};
  for(const {items:signals,omitted,...p} of current){
    const {demandId,title,segment}=p,key=sign(['project',demandId]);
    const {scopeKey,seriesKey}=scopes.get(demandId);
    const scope=sign(['scope',scopeKey]),series=seriesKey&&sign(['series',seriesKey]);
    const old=previous.get(key);
    const reset=!prior?'baseline':!old?'entered':
      old.scope!==scope||(old.series&&old.series!==series)?'scope_changed':null;
    const partial=p.state==='partial'||old?.state==='partial';
    const comparison=reset||(partial?'partial':'compared');
    const remaining=new Map(reset?[]:old.marks.map(s=>[s[0],s]));
    const marks=[];
    for(const signal of signals){
      const now=mark(sign,signal);
      marks.push(now);
      const change=reset?{reason:reset}:compare(remaining.get(now[0]),now,old?.state==='partial');
      remaining.delete(now[0]);
      totals[signal.kind]++;
      // Expand only freshly authorized items. Neither the checkpoint nor the
      // preview pin depends on how many of the same items the reader opens.
      if(!change){
        totals.unchanged++;
        if(!includeUnchanged)continue;
      }else if(reset||change.reason==='unconfirmed')totals.uncompared++;
      else totals.changed++;
      items.push({demandId,title,segment,...(change??{reason:'unchanged'}),...signal});
    }
    // Never disclose a previous question or infer recovery from its absence.
    // Forget absent projects. A partial scan cannot even establish absence.
    const unlisted=comparison==='compared'?remaining.size:null;
    totals.unlisted+=unlisted??0;
    projects.push({...p,comparison,unlisted});
    entries.push({key,scope,series,state:p.state,marks});
  }
  items.sort((a,b)=>priority(a)-priority(b));
  const checkpoint={schemaVersion:1,page,tracker,collectedAt:scan.collectedAt,entries};
  checkpoint.signature=seal(checkpoint);
  const result={...scan,view:'digest-changes',mode:prior?'changes':'baseline',since:prior?.collectedAt??null,
    textOmitted:Math.max(0,items.length-6),
    coverage:{...coverage,omitted:totals.review+totals.wait-items.length},totals,projects,items,checkpoint};
  return {...result,text:summary(result)};
}

// Local comparisons are previews. The caller may explicitly adopt only an
// exact, still-current page as the next reference. No business action follows.
export async function localDigest(client,origin,company,token,reader,directory,options={}){
  if(typeof reader!=='string'||!/^[\w.:-]{1,128}$/.test(reader))
    throw Object.assign(Error('请由宿主为已验证的读者配置独立代号。'),{cliCode:'READER_REQUIRED'});
  const {advance,includeUnchanged=false}=options??{};
  const bad=()=>{throw Object.assign(Error('请指定页码或本次预览的 advance 对象。'),{cliCode:'INVALID_ARGUMENT'});};
  if(advance!==undefined){
    if(!record(options,['advance'])||!record(advance,['page','pin'])||!hash(advance.pin))bad();
  }else{
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['page','start','includeUnchanged'].includes(k)))bad();
    if(options.start!==undefined&&typeof options.start!=='boolean')bad();
    if(typeof includeUnchanged!=='boolean'||options.start&&includeUnchanged)bad();
  }
  const start=options.start===true,page=advance?advance.page:options.page===undefined?1:options.page;
  if(!pageNumber(page))bad();
  const key=createHmac('sha256',token).update(JSON.stringify(['local-digest-v1',origin,company,reader])).digest();
  const {localDigestPage}=await import('./review-local.mjs');
  return localDigestPage(directory,page,start,async(prior,version)=>{
    const {checkpoint,...result}=await digestChanges(client,origin,company,key,
      start?{page}:{checkpoint:prior,page,includeUnchanged});
    if(start)return {state:checkpoint,result:{...result,saved:true}};
    const pin=createHmac('sha256',key).update(JSON.stringify(['preview',version,prior.signature,page,result.next,
      result.batches.map(b=>b.revision),checkpoint.tracker,checkpoint.entries])).digest('hex');
    if(!advance)return {state:prior,result:{...result,saved:false,advance:{page,pin}}};
    if(!timingSafeEqual(Buffer.from(advance.pin),Buffer.from(pin)))
      throw Object.assign(Error('本页事项或本机对照进度已变，请重新预览。'),{cliCode:'DIGEST_STALE',status:409});
    return {state:checkpoint,result:{schemaVersion:1,view:'digest-changes',page,saved:true,
      collectedAt:checkpoint.collectedAt,requiresHumanDecision:true}};
  });
}
