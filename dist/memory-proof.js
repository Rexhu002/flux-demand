'use strict';
// A verified note refers to an existing saved measurement. Only a version
// selector arrives from the client. Resolve all other fields at save time.
globalThis.FlowProof=(()=>{
  const join=xs=>xs.filter(Boolean).join(' · ');
  const hasData=r=>!!r&&Array.isArray(r.lines)&&r.lines.some(s=>typeof s==='string'&&s.trim())&&
    Number.isSafeInteger(r.segment)&&r.segment>0&&['ordinary','did'].includes(r.method)&&['external','workspace'].includes(r.source);
  const choice=r=>({id:r.id,at:r.at});
  const key=r=>JSON.stringify([r.id,r.at]);
  const valid=r=>!!r&&typeof r.id==='string'&&!!r.id.trim()&&r.id.length<=100&&
    typeof r.at==='string'&&r.at.length<=64&&Number.isFinite(Date.parse(r.at));
  function available(refs,n){
    if(n.kind!=='hypothesis'||n.personal||n.state!=='open')return [];
    return refs.filter(r=>hasData(r)&&valid(r)&&(!n.segment||n.segment===r.segment))
      .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  }
  function editions(refs,ref){
    return refs.filter(r=>r.id===ref.id).flatMap(r=>[r,...(r.previous||[])])
      .filter(r=>r.id===ref.id&&r.at===ref.at&&hasData(r));
  }
  function didWindow(r){
    if(r.method!=='did')return;
    // Single-placement external reports keep their DID window in checks,
    // while workspace and combined views use windowSpec. Never reach for
    // the current experiment configuration to fill a missing historical date.
    const windows=r.windowSpec?[r.windowSpec]:(r.checks||[]).map(c=>c.did?.window);
    if(!windows.length||windows.some(w=>!w?.start||!w.intervention||!w.end))return;
    const dates=w=>[w.start,w.baselineEnd||'',w.intervention,w.end];
    if(windows.some(w=>JSON.stringify(dates(w))!==JSON.stringify(dates(windows[0]))))return;
    const [start,baselineEnd,intervention,end]=dates(windows[0]);
    return {start,baselineEnd,intervention,end};
  }
  // Avoid a copy of potentially large tables, group IDs, owners or follow-up
  // comments in each journal version. Detect in-place edits by legacy clients.
  function mark(r){
    const p=r.period;
    return ProjectDocs.mark([r.date,r.segment,r.source,r.method,r.analysisMetric,r.basis,r.observation,
      r.places,r.lines,p&&[p.start,p.through,p.range,p.excluded,p.reason,p.adjustedAt],r.overviewVersion,r.didFacts,
      (r.checks||[]).map(c=>[c.place,c.version,c.pair,c.reference,c.before,c.did?.excluded,
        c.did?.window&&[c.did.window.start,c.did.window.baselineEnd,c.did.window.intervention,c.did.window.end]]),
      r.windowSpec&&[r.windowSpec.start,r.windowSpec.intervention,r.windowSpec.baselineEnd,r.windowSpec.end]]);
  }
  function attach(refs,n,ref){
    const found=editions(refs,ref);
    if(found.length!==1||!available(refs,n).some(r=>r===found[0]))
      throw Object.assign(Error('实验引用已更新、分段不符或不可用。请刷新核对，也可以不关联。'),{status:409});
    const r=found[0],p=r.period,window=didWindow(r);
    return {...choice(r),segment:r.segment,method:r.method,source:r.source,mark:mark(r),
      ...(window?{window}:{}),
      ...(p?{from:p.start,through:p.through,excluded:p.excluded?.length||0,exploratory:p.range==='filter'}:{})};
  }
  function find(refs,proof){
    if(!proof)return {};
    const found=editions(refs,proof);
    if(found.length!==1||mark(found[0])!==proof.mark)return {notice:'原引用版本不可用，未替换成当前结果'};
    return {snapshot:found[0],previous:!refs.includes(found[0])};
  }
  function label(proof){
    if(!proof)return '';
    return join(['第 '+proof.segment+' 段',proof.source==='external'?'外部取数':'工作区数据',
      proof.method==='did'?'DID':'普通实验',proof.from?proof.from+' 至 '+proof.through:
        proof.window&&'窗口 '+proof.window.start+' 至 '+proof.window.end,
      proof.window&&'生效日 '+proof.window.intervention,
      proof.excluded&&'排除 '+proof.excluded+' 天',proof.exploratory&&'探索性筛选']);
  }
  return {choice,key,valid,available,attach,find,label,didWindow};
})();
