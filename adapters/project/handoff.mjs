// Compare two independently authorized reads. The packet is neither an
// authorization nor an attestation. Never use it as a cursor or as evidence.
import {createHash} from 'node:crypto';

const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validQuestion=s=>typeof s==='string'&&/^[\w.:-]{1,100}$/.test(s);
const keys=(o,allowed)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
const count=n=>Number.isSafeInteger(n)&&n>=0;
const results=['waiting','choose','not_comparable','needs_review','missing_base','different','matched'];
const paths=['unknown','invalid','changed','unregistered','incompatible','shared','same_provider','same_route','declared_separate'];

function fail(cliCode,message){throw Object.assign(Error(message),{cliCode});}
const changes=['aligned','diverged','revised','unavailable'];
function validChecks(c){
  if(!keys(c,['key','total','checked','partial','counts','pathCounts','changeCounts'])||!hex(c.key)||!count(c.total)||
    c.checked!==Math.min(c.total,32)||c.partial!==(c.checked<c.total))return false;
  const size=(o,fields)=>keys(o,fields)&&Object.values(o).every(v=>count(v)&&v>0&&v<=c.checked)
    ?Object.values(o).reduce((a,b)=>a+b,0):NaN;
  if(size(c.counts,results)!==c.checked)return false;
  const paired=size(c.pathCounts,paths),possible=c.checked-(c.counts.choose||0);
  return paired<=possible&&paired>=possible-(c.counts.waiting||0)&&
    size(c.changeCounts,changes)<=(c.counts.matched||0)+(c.counts.different||0)+(c.counts.missing_base||0);
}
function validate(packet,workspace,id){
  const p=packet,a=p?.analysis;
  if(!keys(p,['schemaVersion','scope','workspace','demandId','project','segment','reader','index','total','needsReview','analysis','checks','requiresHumanDecision'])||
    p.schemaVersion!==1||p.scope!=='current_shared'||p.workspace!==workspace||p.demandId!==id||
    ![p.reader,p.project,p.index].every(hex)||p.segment!==null&&(!count(p.segment)||!p.segment)||
    !count(p.total)||!count(p.needsReview)||p.needsReview>p.total||p.requiresHumanDecision!==true||
    'checks' in p&&(a!==null||!p.segment||!validChecks(p.checks))||
    a!==null&&(!keys(a,['question','state','paths','key'])||!validQuestion(a.question)||!hex(a.key)||
      !results.includes(a.state)||!paths.includes(a.paths)))
    fail('HANDOFF_INVALID','核对单与当前实例、公司、项目或格式不符，请在原环境重新生成。');
}

// A question is always re-read by id. Do not let the sender pick an older
// receipt, hide dates or narrow the receiving application's own grant.
async function readAnalysis(compareLeads,id,question,view){
  const result=await compareLeads(id,{question});
  if(result.demandVersion!==view.demandVersion||result.segment!==view.segment)
    fail('HANDOFF_CHANGED','读取期间项目或分段已变，请重新核对。');
  const {state,reason,more,sources,lineage,original,mismatch}=result;
  const key=hash(['lead-result-v1',id,question,state,reason,more,
    sources.map(({receipt,status,coverage,dataThrough})=>[receipt,status,coverage,dataThrough]),
    lineage?.relation,lineage?.check?.state,lineage?.check?.routes,lineage?.check?.upstreams,mismatch,
    original?.pairedDays,original?.changes,original?.pairs]);
  return {question,state,paths:lineage?.check?.state||'unknown',key};
}

// The sender supplies no question list, filters or cursors. Both readers
// independently ask the server for the complete visible receipt index.
// Counts use the exact same first four pages as resume --checks.
async function readChecks({api,readCheckPage,checkBatch},id,view,index){
  if(!view.segment)fail('HANDOFF_INACTIVE','当前项目没有实验分段，可先用 handoff 仅核对共享记录。');
  async function head(revision){
    let page;
    try{page=await readCheckPage(id,{revision},true);}
    catch(e){
      // Older instances check permissions before recognizing new views.
      if(e.status!==422&&e.status!==403)throw e;
      const info=await api('capabilities');
      if(info.schemaVersion===1&&info.canDecide===false&&Array.isArray(info.actions)&&
        info.actions.includes('project.analysis.read')&&!info.features?.checkHandoff)
        fail('HANDOFF_UNAVAILABLE','当前服务不支持整段双端核对。请核对服务版本，或明确改用单题核对。');
      throw e;
    }
    if(!hex(page.index))fail('HANDOFF_INVALID','缺少整段核对标识，请核对服务版本。');
    return page;
  }
  const first=await head();
  const {items,total,checked,partial,counts,pathCounts,changeCounts}=await checkBatch(id,view,first);
  const [memory,proof]=await Promise.all([index(view.revision),head(first.revision)]);
  if(memory.reader!==view.reader||memory.index!==view.index||proof.index!==first.index||proof.total!==total||
    proof.demandVersion!==view.demandVersion||proof.segment!==view.segment)
    fail('HANDOFF_CHANGED','接续目录或取数问题已变，请重新核对。');
  // Bind the locally evaluated summaries too. Equal totals cannot prove
  // equal outcomes. Leave names, copy and all raw evidence off the packet.
  const key=hash(['lead-checks-handoff-v1',first.index,items.map(row=>[
    row.question.id,row.state,row.reason,row.mismatch,row.lineage?.check?.state,row.original,
    row.recentChange?.kind,row.recentChange?.firstChange,row.recentChange?.examplePair
  ])]);
  return {key,total,checked,partial,counts,pathCounts,changeCounts};
}

function sameChecks(a,b){
  const same=(x,y,fields)=>fields.every(field=>x[field]===y[field]);
  return a.key===b.key&&a.total===b.total&&same(a.counts,b.counts,results)&&
    same(a.pathCounts,b.pathCounts,paths)&&same(a.changeCounts,b.changeCounts,changes);
}

// Readers can agree on the very same discrepancy or lack of evidence.
function explain(state,{analysis,checks,needsReview,demandId},differences){
  if(state==='same_reader')return '两次读取使用同一应用，请换另一位已授权读者。';
  if(state==='empty')return '当前没有可接续的共享记录。'+(checks?'本段也没有可见的逐日问题。':'');
  const note=needsReview?'仍有 '+needsReview+' 条记录待复核。':'';
  if(checks){
    const {total,checked,partial,counts,pathCounts,changeCounts}=checks;
    const sections={project:'项目版本',segment:'实验分段',memory:'共享记录',analysis:'取数依据'};
    const scope=state==='changed'?differences.map(k=>sections[k]).join('、')+'已变，请用 resume --checks 重新接续。':'两端共享目录一致。';
    if(!total)return scope+note+'本段没有可见的逐日问题，尚无法核对取数。';
    const labels={different:'有差异',matched:'数值一致',choose:'需选来源',waiting:'待补数据',
      needs_review:'需复核',not_comparable:'不可比',missing_base:'缺基数'};
    const summary=Object.keys(labels).filter(k=>counts[k]).map(k=>counts[k]+' 题'+labels[k]).join('，');
    const revised=(changeCounts.aligned||0)+(changeCounts.diverged||0)+(changeCounts.revised||0);
    return scope+note+(differences.includes('analysis')?'本端有 '+total+' 题。':'本段 '+total+' 题的回执清单一致。')+
      (partial?'仅统计前 '+checked+' 题，未逐题核对其余结果。':'')+summary+'。'+
      (partial?'在本端用 lead-checks '+demandId+' --all 从头核对。':'')+
      (revised?revised+' 题有可追溯的数值变化。':'')+
      (pathCounts.shared?pathCounts.shared+' 题存在共用作业、应用或上游。':'')+'来源是否独立仍须人工确认。';
  }
  if(state==='changed')return '两次读取有变化，请按 differences 重新接续项目或核对两路取数。';
  const result=analysis?({
    waiting:'证据尚未齐备。',choose:'存在多份回执，请先选择同一问题的两条回执。',
    not_comparable:'口径不匹配，请核对分析范围、分流和来源登记。',
    needs_review:'取数依据待复核。',missing_base:'有效线索或比较基数不足。',
    different:'两路取数有差异，请用 compare-leads 核对原始日期和分组。',
    matched:'逐日基础量一致，来源独立性与业务结论仍须人工核实。'
  })[analysis.state]:'未核对取数。';
  return '两次读取的共享范围一致。'+note+result;
}

export async function readHandoff(client,id,origin,company,options){
  const {api,compareLeads}=client;
  const workspace=hash(['handoff-v1',origin,company]);
  if(!keys(options,['question','expected','includeChecks'])||
    options.includeChecks!==undefined&&(typeof options.includeChecks!=='boolean'||options.question!==undefined||options.expected!==undefined)||
    options.question!==undefined&&
    (!validQuestion(options.question)||options.expected!==undefined))fail('HANDOFF_INVALID','请单独选择整段、一个问题或一份待验证的核对单。');
  const {expected}=options;
  if(expected!==undefined)validate(expected,workspace,id);
  const question=expected?.analysis?.question||options.question;
  const unavailable=()=>fail('HANDOFF_UNAVAILABLE','此实例尚未提供双端核对标识，可先使用 resume 阅读项目。');
  async function index(revision){
    let view;
    try{view=await api('projects/'+id+'/resume',{exchange:1,...(revision?{revision}:{})});}
    catch(e){if(e.status===422)unavailable();throw e;}
    if(view.view!=='exchange')unavailable();
    if(view.schemaVersion!==1||view.company!==company||view.demandId!==id||view.scope!=='current_shared'||
      view.requiresHumanDecision!==true||typeof view.demandVersion!=='string'||!view.demandVersion||
      ![view.reader,view.index,view.revision].every(hex)||revision&&view.revision!==revision)
      fail('HANDOFF_INVALID','接续目录与本次核对不符。');
    return view;
  }
  const first=await index();
  let analysis=null;
  const checks=options.includeChecks||expected?.checks?await readChecks(client,id,first,index):null;
  if(question){
    analysis=await readAnalysis(compareLeads,id,question,first);
    // No shared transaction across resources. Reject an unstable pair of
    // snapshots. Use this reader's revision exclusively, never the peer's.
    const [again,proof]=await Promise.all([index(first.revision),readAnalysis(compareLeads,id,question,first)]);
    if(again.reader!==first.reader||again.index!==first.index||proof.key!==analysis.key)
      fail('HANDOFF_CHANGED','读取期间共享记录或取数回执发生变化，请重新核对。');
  }
  const current={schemaVersion:1,scope:'current_shared',workspace,demandId:id,project:hash([id,first.demandVersion]),
    segment:first.segment,reader:first.reader,index:first.index,total:first.total,
    needsReview:first.needsReview,analysis,...(checks?{checks}:{}),requiresHumanDecision:true};
  validate(current,workspace,id);
  if(!expected)return current;
  const differences=['project','segment'].filter(k=>expected[k]!==current[k]);
  if(['index','total','needsReview'].some(k=>expected[k]!==current[k]))differences.push('memory');
  if(analysis&&['key','state','paths'].some(k=>expected.analysis[k]!==analysis[k]))differences.push('analysis');
  if(checks&&!sameChecks(checks,expected.checks))differences.push('analysis');
  const state=expected.reader===current.reader?'same_reader':differences.length?'changed':
    !current.total&&!analysis&&!checks?.total?'empty':'same_view';
  return {state,differences,current,message:explain(state,current,differences),requiresHumanDecision:true};
}
