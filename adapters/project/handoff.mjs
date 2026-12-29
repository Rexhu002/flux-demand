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
function validate(packet,workspace,id){
  const p=packet,a=p?.analysis;
  if(!keys(p,['schemaVersion','scope','workspace','demandId','project','segment','reader','index','total','needsReview','analysis','requiresHumanDecision'])||
    p.schemaVersion!==1||p.scope!=='current_shared'||p.workspace!==workspace||p.demandId!==id||
    ![p.reader,p.project,p.index].every(hex)||p.segment!==null&&(!count(p.segment)||!p.segment)||
    !count(p.total)||!count(p.needsReview)||p.needsReview>p.total||p.requiresHumanDecision!==true||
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

// Readers can agree on the very same discrepancy or lack of evidence.
function explain(state,{analysis,needsReview}){
  if(state==='same_reader')return '两次读取使用同一应用，请换另一位已授权读者。';
  if(state==='changed')return '两次读取有变化，请按 differences 重新接续项目或核对两路取数。';
  if(state==='empty')return '当前没有可接续的共享记录。';
  const note=needsReview?'仍有 '+needsReview+' 条记录待复核。':'';
  const result=analysis?({
    waiting:'证据尚未齐备。',choose:'存在多份回执，请先选择同一问题的两条回执。',
    not_comparable:'口径不匹配，请核对分析范围、分流和来源登记。',
    needs_review:'取数依据待复核。',missing_base:'有效线索或比较基数不足。',
    different:'两路取数有差异，请用 compare-leads 核对原始日期和分组。',
    matched:'逐日基础量一致，来源独立性与业务结论仍须人工核实。'
  })[analysis.state]:'未核对取数。';
  return '两次读取的共享范围一致。'+note+result;
}

export async function readHandoff({api,compareLeads},id,origin,company,options){
  const workspace=hash(['handoff-v1',origin,company]);
  if(!keys(options,['question','expected'])||options.question!==undefined&&
    (!validQuestion(options.question)||options.expected!==undefined))fail('HANDOFF_INVALID','请选择一个问题或提交一份核对单。');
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
    needsReview:first.needsReview,analysis,requiresHumanDecision:true};
  validate(current,workspace,id);
  if(!expected)return current;
  const differences=['project','segment'].filter(k=>expected[k]!==current[k]);
  if(['index','total','needsReview'].some(k=>expected[k]!==current[k]))differences.push('memory');
  if(analysis&&['key','state','paths'].some(k=>expected.analysis[k]!==analysis[k]))differences.push('analysis');
  const state=expected.reader===current.reader?'same_reader':differences.length?'changed':
    !current.total&&!analysis?'empty':'same_view';
  return {state,differences,current,message:explain(state,current),requiresHumanDecision:true};
}
