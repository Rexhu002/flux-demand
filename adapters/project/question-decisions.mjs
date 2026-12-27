// Optional client entry. One GET per page or selection, with no discovery,
// automatic retry or fallback to a different project or analysis version.
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const pointer=n=>typeof n?.id==='string'&&/^[\w-]{1,80}$/.test(n.id)&&positive(n.version);
const when=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const only=(o,fields)=>o&&Object.keys(o).every(k=>fields.includes(k));
const states={waiting:'决定已引用当前回执',changed:'依据变化',unchanged:'未发现新的变化信号',
  incomplete:'依据不完整',not_comparable:'两次口径不同',metric_changed:'当前主指标与回执不一致，暂停比较'};
const labels={quality:'质量检查转为需复核',ordering:'组间顺序反转',history:'期间曾出现风险',
  not_comparable:'口径变化',pending:'等待产出',no_data:'无可用数据',incomplete:'存在缺口',updated:'依据更新'};
const coverage={ready:'有可用数值',needs_review:'数据需复核',partial:'部分覆盖',pending:'待产出',
  no_data:'已产出但无数据',rendered_scope_only:'仅覆盖可见范围'};
const known=(map,key)=>typeof key==='string'&&Object.hasOwn(map,key);
const beijing=value=>new Date(Date.parse(value)+28800000).toISOString().slice(0,16).replace('T',' ');
function describe(r){
  const title=`第 ${r.segment} 段 · 最新回执${coverage[r.receiptStatus]} · ${r.dataThrough?'数据截至 '+r.dataThrough:'数据截止日未知'}`;
  if(r.state==='unsupported_method')return title+'。目前只支持普通实验的决定关联，不能据此判断 DID 影响。';
  if(r.state==='no_links')return title+'。本段未找到明确引用同题回执的开放共享决定，仍需人工判断影响。';
  const lines=[title,`引用过同题回执的决定共 ${r.total} 条，本页 ${r.items.length} 条。按最近记录时间排列（北京时间）。`];
  for(const [i,x] of r.items.entries()){
    const parts=[states[x.state],...x.signals.map(s=>labels[s])];
    if(x.extended)parts.push('观察期延长');
    if(x.gapCount)parts.push(`${x.gapCount} 项缺口`);
    lines.push(`${(r.page-1)*r.pageSize+i+1}. ${beijing(x.note.at)} · ${parts.join('，')}`);
  }
  if(r.next)lines.push(`还有 ${r.total-r.page*r.pageSize} 条，请继续读取第 ${r.next} 页。`);
  lines.push('只列当前开放的共享决定，需人工核对。历史风险不代表当前仍有异常。');
  return lines.join('\n');
}

export async function questionDecisions(read,company,id,input){
  const {receipt,key,page=1,revision,note,notes=false}=input;
  if(!only(input,['receipt','key','page','revision','note','notes'])||
    typeof receipt!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(receipt)||!hex(key)||
    !positive(page)||page>999999||(revision!==undefined||page>1||note!==undefined)&&!hex(revision)||
    note!==undefined&&!pointer(note)||typeof notes!=='boolean'||notes&&!note)
    throw Error('请提供同一问题的当前回执与标识，翻页和回查决定时须带上目录版本。');
  const r=await read({receipt,key,page,...(revision?{revision}:{}),
    ...(note?{thread:note.id,version:note.version}:{}),...(notes?{notes:1}:{})});
  const bad=()=>{throw Error('请核对流策版本、当前实验问题及关联决定的版本。');};
  if(!only(r,['schemaVersion','view','scope','requiresHumanDecision','company','demandId','demandVersion','segment',
    'method','receipt','key','receiptStatus','generatedAt','dataThrough','revision','state','page','pageSize','total','next','items','selection'])||
    r.schemaVersion!==1||r.view!=='question-decisions'||r.scope!=='current_shared'||r.requiresHumanDecision!==true||
    r.company!==company||r.demandId!==id||typeof r.demandVersion!=='string'||!r.demandVersion||!positive(r.segment)||r.key!==key||r.receipt!==receipt||
    !known(coverage,r.receiptStatus)||r.dataThrough!==null&&(!when(r.dataThrough)||!/^\d{4}-\d\d-\d\d$/.test(r.dataThrough))||
    !when(r.generatedAt)||!hex(r.revision)||revision&&revision!==r.revision||r.page!==page||!positive(r.pageSize)||r.pageSize>8||
    !Number.isSafeInteger(r.total)||r.total<0||!['did','ordinary'].includes(r.method)||r.method==='did'&&r.total!==0||
    r.state!==(r.method==='did'?'unsupported_method':r.total?'linked':'no_links')||
    r.next!==(page*r.pageSize<r.total?page+1:null)||!Array.isArray(r.items)||
    r.items.length!==Math.min(r.pageSize,r.total-(page-1)*r.pageSize)||page>1&&!r.items.length)bad();
  const seen=new Set();
  for(const x of r.items){
    if(!only(x,['note','state','signals','originalAt','extended','gapCount'])||!pointer(x.note)||
      !only(x.note,['id','version','at'])||!when(x.note.at)||seen.has(x.note.id)||
      !known(states,x.state)||!Array.isArray(x.signals)||!x.signals.every(k=>known(labels,k))||
      (x.state==='metric_changed'?x.signals.length||!only(x,['note','state','signals']):
        !when(x.originalAt)||typeof x.extended!=='boolean'||!Number.isSafeInteger(x.gapCount)||x.gapCount<0))bad();
    seen.add(x.note.id);
  }
  const s=r.selection;
  if(note){
    const row=r.items.find(x=>x.note.id===note.id&&x.note.version===note.version),c=s?.comparison;
    if(!row||row.state==='metric_changed'||!only(s,['note','comparison','intermediate','text'])||
      !only(s.note,['id','version','at'])||s.note.id!==note.id||s.note.version!==note.version||s.note.at!==row.note.at||
      c?.latest?.id!==receipt||c.latest.generatedAt!==r.generatedAt||c.latest.status!==r.receiptStatus||
      c.latest.dataThrough!==r.dataThrough||c.segment!==r.segment||row.state!==c.state||
      c.original?.generatedAt!==row.originalAt||c.extended!==row.extended||c.gaps?.length!==row.gapCount||
      row.signals.includes('history')!==!!s.intermediate||s.intermediate&&(s.intermediate.original?.id!==c.original.id||
        s.intermediate.segment!==r.segment||s.intermediate.latest?.id===receipt)||
      (notes?typeof s.text!=='string':Object.hasOwn(s,'text')))bad();
  }else if(s!==null)bad();
  return {...r,text:describe(r)};
}

// Shared wording and time zone for both in-domain decision readers.
export {labels,coverage,beijing};
