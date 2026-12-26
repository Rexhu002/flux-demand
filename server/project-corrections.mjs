import {analysisGrants,analysisSource,analysisSourceSet} from './analysis-questions.mjs';
import {candidateAction,checkCandidateInput,proposeCorrection,verifyCandidate} from './correction-candidates.mjs';
import {correctionEdition} from './project-lineage.mjs';

// A human may correct an explicitly cited, still authorized result after
// closure. Never make the project active again or edit the source receipt.
// One pointer per *edition* of an authored decision, not per project title.
const correctionOpen=`NOT EXISTS (SELECT 1 FROM project_memory h WHERE h.company=m.company AND h.demand=m.demand
    AND h.thread=m.thread AND h.revision>m.revision)`;
const correctionTopic=`m.detached=0 AND m.private_to='' AND m.kind='decision' AND m.state='open'
  AND m.payload->>'$.analysisReceipt'=p.receipt AND m.payload->>'$.segment'=p.segment
  AND p.payload IS NOT NULL AND coalesce(d.data->>'$.archived',0)=0 AND d.data->>'$.state'='已结束'`;
const correctionHead=`coalesce((SELECT max(z.revision) FROM project_corrections z
  WHERE z.company=c.company AND z.memory_seq=c.memory_seq),0)`;
// The primary key still identifies the exact edition being corrected. Only
// immutable, earlier versions of its own receipt can contribute to the log.
// All callers recheck the live project and provider in the same statement.
const correctionEditions=`SELECT w.seq FROM project_memory w
  WHERE w.company=? AND w.demand=? AND w.thread=? AND w.revision<=?
    AND w.private_to='' AND w.detached=0 AND w.kind='decision' AND w.state='open'
    AND w.payload->>'$.analysisReceipt'=? AND w.payload->>'$.segment'=?`;
// A company-wide inbox only needs decisions with an actual correction.
// Start with one latest revision per note, then look up its exact receipt.
// Other views also need uncorrected decisions, so retain their project scope.
const inboxFocus=`FROM (
      SELECT company,memory_seq,max(revision) revision FROM project_corrections
      WHERE company=? GROUP BY company,memory_seq
    ) latest
    CROSS JOIN project_memory m ON m.company=latest.company AND m.seq=latest.memory_seq
    CROSS JOIN visible d ON d.project=CAST(m.demand AS TEXT)`;
const correctionKey=v=>typeof v==='string'&&/^[\w.:-]{1,100}$/.test(v);
const correctionReason=v=>v===undefined||typeof v==='string'&&v.length<=500&&!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(v);
function correctionRecord(receipt){
  const a=JSON.parse(receipt);
  return {segment:a.segment,question:a.question?.label||a.skill.id,source:a.sourceLabel,provider:a.provenance.provider,
    coverage:a.provenance.coverage,generatedAt:a.generatedAt,dataThrough:a.provenance.dataThrough,
    scope:a.scope,arms:a.arms.map(({id,name,role})=>({id,name,role})),
    facts:a.facts.filter(f=>!f.aggregation||f.aggregation===a.scope.aggregation),qualityChecks:a.qualityChecks,
    limitations:a.limitations};
}
function correctionChange(ctx,original,current){
  const {input,invalid,fail}=ctx;
  const {key,values,sourceVersion,reason=''}=input;
  const fact=original.facts.find(f=>f.key===key);
  if(!correctionKey(sourceVersion)||!correctionReason(reason)||!fact||!values||typeof values!=='object'||Array.isArray(values)||
      original.coverage!=='complete'||Object.keys(values).length!==original.arms.length)invalid();
  const normalized={};
  for(const {id} of original.arms){
    const n=values[id];
    if(!Object.hasOwn(values,id)||!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER)invalid();
    normalized[id]=n;
  }
  if(Object.values(fact.values).some(n=>n===null))fail(422,'原指标有缺失，不能据此订正。');
  const prior=current.find(f=>f.key===key);
  if(!prior||original.arms.every(a=>normalized[a.id]===prior.values[a.id]))fail(422,'所选指标没有数值变化，未新增订正。');
  return {key,values:normalized,reason:reason.trim()};
}
function correctedFacts(basis,payload){
  const facts=basis.facts.map(f=>({...f,values:{...f.values}}));
  if(payload)for(const edit of JSON.parse(payload).updates){
    const fact=facts.find(f=>f.key===edit.key);
    if(fact)fact.values=edit.values;
  }
  return facts;
}

// A provider may identify affected decisions by an exact receipt, never by
// searching the workspace. Nothing is written before a human accepts a draft.
export async function correctionCandidates(ctx,id,body,page,visible,{invalid,fail,missing}){
  checkCandidateInput(body,id,invalid,fail);
  const {company,service,db,apps}=ctx;
  const limit=8;
  const {results}=await db.prepare(visible.cte+`
    SELECT d.version demandVersion,m.thread,m.revision version,
      p.payload basis,c.payload edits,c.at correctedAt,coalesce(c.revision,0) revision,r.outcome,
      EXISTS(SELECT 1 FROM project_corrections v JOIN project_memory w ON w.company=v.company AND w.seq=v.memory_seq
        WHERE v.company=m.company AND v.receipt_seq=p.seq AND v.source_version=? AND w.demand=m.demand AND w.thread=m.thread) used,
      count(*) OVER() total
    FROM visible d JOIN project_memory m ON m.company=? AND m.demand=CAST(d.project AS INTEGER)
      JOIN project_analysis p ON p.company=m.company AND p.demand=d.project AND p.receipt=?
      LEFT JOIN project_corrections c ON c.company=m.company AND c.memory_seq=${correctionEdition}
        AND c.revision=${correctionHead} AND c.receipt_seq=p.seq
      LEFT JOIN correction_decisions r ON r.company=m.company AND r.memory_seq=c.memory_seq AND r.revision=c.revision
    WHERE d.project=? AND ${correctionTopic} AND ${correctionOpen} AND ${analysisSource}
    ORDER BY m.seq LIMIT ? OFFSET ?`).bind(...visible.keys,body.sourceVersion,company,body.receipt,id,
      JSON.stringify(analysisGrants(apps,[id])),limit,(page-1)*limit).all();
  if(!results.length)missing();
  const items=await Promise.all(results.map(row=>{
    const basis=correctionRecord(row.basis);
    return proposeCorrection(service,body,row,basis,correctedFacts(basis,row.edits),fail);
  }));
  const total=results[0].total;
  return {schemaVersion:1,company,demandId:id,items,total,page,next:page*limit<total?page+1:null};
}

export async function correctionView(ctx){
  const {company,id,qs,input,only,positive,policy,invalid,principal,all,fail,conflict,missing}=ctx;
  const inbox=qs.get('inbox')==='1';
  const empty={enabled:policy.corrections,items:[],total:0,next:null};
  if(!policy.corrections){
    if(input)fail(403,'当前空间未开启结项证据补订。');
    return empty;
  }
  if(qs.has('links')){
    only(['links']);
    if(input||id!==null)invalid();
    return correctionLinks(ctx);
  }
  const page=qs.get('page')??'1';
  if(!positive(page)||+page>99999)invalid();
  const thread=input?.thread??qs.get('thread'),version=input?.version??Number(qs.get('version'));
  const detail=!!thread;
  if(input){
    if(inbox||!detail)invalid();
  }else{
    only(inbox?['inbox','page','count']:detail?['thread','version','page']:['page']);
    if(inbox&&(id||qs.get('inbox')!=='1'))invalid();
  }
  if(detail&&(!globalThis.FlowMemory.validId(thread)||!Number.isSafeInteger(version)||version<1))invalid();
  const apps=await ctx.sources(),grants=analysisGrants(apps,inbox?undefined:[id]);
  if(!grants.length){
    if(input||detail)missing();
    return empty;
  }
  // No archived, private, deleted or re-authorized source can be used.
  // Analysis supersession due to project closure is *not* an access grant.
  const focus=inbox?inboxFocus:'FROM focus d JOIN project_memory m ON m.company=? AND m.demand=CAST(d.project AS INTEGER)';
  const join=inbox?'CROSS JOIN':'JOIN';
  // List old editions only when they own a correction. Test membership
  // before resolving inherited values to avoid walking a long edit chain
  // for every historical typo. Exact document links can still open them.
  const includeHistory=input||inbox?'':detail?' OR c.revision IS NOT NULL':
    ' OR EXISTS(SELECT 1 FROM project_corrections old WHERE old.company=m.company AND old.memory_seq=m.seq)';
  const source=`${focus}
    ${join} project_memory root ON root.company=m.company AND root.demand=m.demand AND root.thread=m.thread AND root.revision=1
    ${join} project_analysis p ON p.company=m.company AND p.demand=d.project AND p.receipt=m.payload->>'$.analysisReceipt'
    LEFT JOIN project_corrections c ON c.company=m.company AND c.memory_seq=${inbox?'m.seq':correctionEdition}
      AND c.revision=${inbox?'latest.revision':correctionHead} AND c.receipt_seq=p.seq
    LEFT JOIN correction_decisions r ON r.company=m.company AND r.memory_seq=c.memory_seq AND r.revision=c.revision
    LEFT JOIN correction_dispositions u ON u.company=m.company AND u.memory_seq=m.seq AND u.revision=c.revision AND u.principal=?
    WHERE ${correctionTopic} AND ${inbox?analysisSourceSet:analysisSource}
      AND (${correctionOpen}${includeHistory})
      ${detail?'AND m.thread=? AND m.revision=?':''}
      ${inbox?`AND root.actor=? AND c.revision IS NOT NULL AND r.revision IS NULL
        AND (u.until_at IS NULL OR u.until_at<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))`:''}`;
  const args=[company,principal,JSON.stringify(grants),...(detail?[thread,version]:[]),...(inbox?[company,principal]:[])];
  if(inbox&&qs.has('count')){
    if(qs.has('page'))invalid();
    if(qs.get('count')==='projects'){
      // Same actor, citation visibility and snooze filters as the full inbox.
      const grouped=await all(`SELECT d.project demandId,count(*) count,sum(count(*)) OVER() total
        ${source} GROUP BY d.project ORDER BY max(c.at) DESC,d.project LIMIT 100`,args);
      return {enabled:true,total:grouped[0]?.total||0,projects:grouped.map(({demandId,count})=>({demandId:String(demandId),count}))};
    }
    if(qs.get('count')!=='1')invalid();
    const [{total}]=await all('SELECT count(*) total '+source,args);
    return {enabled:true,total};
  }
  const fields=`d.project demandId,d.data->>'$.title' title,m.thread,m.revision version,m.payload->>'$.text' text,m.at,
    root.actor=? mine,coalesce(c.revision,0) revision,c.source_version sourceVersion,r.outcome,r.at reviewedAt,
    u.until_at mutedUntil,${correctionOpen} active,p.receipt,p.segment,p.payload->>'$.sourceLabel' provider,c.at correctedAt`;
  const limit=16;
  const rows=await all(`SELECT ${fields},count(*) OVER() total ${detail?`,m.seq,m.payload note,p.seq receiptSeq,p.payload basis,
      c.payload currentValues,coalesce(json_array_length(d.data,'$.segmentHistory'),0)+1 currentSegment`:''} ${source}
    ORDER BY c.at DESC,m.seq DESC LIMIT ? OFFSET ?`,[principal,...args,detail?1:limit,detail?0:(Number(page)-1)*limit]);
  if(!detail){
    const items=rows.map(({total,...r})=>({...r,mine:!!r.mine,active:!!r.active,pending:!!r.revision&&!r.outcome&&!!r.active}));
    const total=rows[0]?.total||0;
    return {enabled:true,items,total,next:total>Number(page)*limit?Number(page)+1:null};
  }
  if(!rows.length)input?conflict():missing();
  const {seq,note,receiptSeq,basis:raw,currentValues,currentSegment,total,...head}=rows[0];
  const basis=correctionRecord(raw),current=correctedFacts(basis,currentValues);
  const matching=source+' AND m.seq=? AND p.seq=? AND p.payload=?';
  const locked=matching+' AND coalesce(c.revision,0)=?';
  const bindings=[...args,seq,receiptSeq,raw,head.revision];
  const historyArgs=[company,receiptSeq,company,Number(id),thread,version,head.receipt,head.segment];
  if(input){
    if(input.receipt!==head.receipt||!Number.isSafeInteger(input.base)||input.base<0)conflict();
    if(input.op==='preview'){
      only([],[...correctionFields,'candidate']);
      if(input.base!==head.revision)conflict();
      const {origin,expires,guard}=await verifyCandidate(ctx,apps,head,basis);
      const granted=await all(`SELECT 1 ${locked} AND r.outcome IS ?${guard.sql}`,[...bindings,head.outcome,...guard.args]);
      if(!granted.length)conflict();
      const {key,values}=correctionChange({...ctx,input:input.candidate},basis,current);
      return {verified:true,origin,expires,key,values,sourceVersion:input.candidate.sourceVersion};
    }
    if(input.op==='revise')return submitCorrection(ctx,{basis,current,seq,head,matching,locked,bindings,historyArgs,apps,
      previous:currentValues?JSON.parse(currentValues).updates:[]});
    if(!head.mine)fail(403,'仅原记录人可以处理这条决定。');
    if(input.base!==head.revision||head.revision===0||head.outcome)conflict();
    return resolveCorrection(ctx,{seq,head,locked,bindings,note:JSON.parse(note),currentSegment});
  }
  // Read history under the same source / project / note / latest revision.
  // A caller can review an old revision, but cannot approve from an old page.
  // A granted empty page still yields one NULL sentinel. Losing the grant,
  // changing the source or withdrawing a decision yields no row at all.
  const pageRows=await all(`SELECT history.* FROM (SELECT 1 ${locked}
      AND r.outcome IS ? AND u.until_at IS ? AND ${correctionOpen}=?) granted
    LEFT JOIN (SELECT v.revision,v.source_version sourceVersion,v.author,v.at,
      v.payload->'$.change' change,ack.outcome,ack.at reviewedAt,ack.author reviewer,ack.reason
      FROM project_corrections v LEFT JOIN correction_decisions ack ON ack.company=v.company
        AND ack.memory_seq=v.memory_seq AND ack.revision=v.revision
      WHERE v.company=? AND v.receipt_seq=? AND v.memory_seq IN (${correctionEditions})
      ORDER BY v.revision DESC LIMIT ? OFFSET ?
    ) history ON 1 ORDER BY history.revision DESC`,
    [...bindings,head.outcome,head.mutedUntil,head.active,...historyArgs,limit,(Number(page)-1)*limit]);
  if(!pageRows.length)conflict();
  const history=pageRows.filter(n=>n.revision!==null);
  const candidateImport=!basis.scope.did&&apps.some(a=>a.company===company&&a.enabled&&a.actions.includes(candidateAction)&&a.demandIds.includes(id));
  return {enabled:true,item:{...head,mine:!!head.mine,active:!!head.active},basis,current,...(candidateImport?{candidateImport:true}:{}),
    history:history.map(n=>({...n,change:JSON.parse(n.change)})),next:head.revision>Number(page)*limit?Number(page)+1:null};
}

const correctionFields=['op','thread','version','receipt','base'];
async function submitCorrection(ctx,state){
  const {company,id,principal,author,at,nonce,input,only,all,sql,change,conflict,invalid}=ctx;
  const {basis,current,head,seq,matching,locked,bindings}=state;
  only([],[...correctionFields,'key','sourceVersion','values','reason','candidate']);
  if(!correctionKey(input.sourceVersion))invalid();
  const verified=input.candidate===undefined?null:await verifyCandidate(ctx,state.apps,head,basis);
  if(verified&&(input.key!==input.candidate.key||input.sourceVersion!==input.candidate.sourceVersion||
    !input.values||basis.arms.some(a=>input.values[a.id]!==input.candidate.values[a.id])))conflict();
  const replay=async()=>{
    const [old]=await all(`SELECT x.memory_seq,x.revision,x.actor,x.payload->'$.change' delta
      FROM project_corrections x WHERE x.company=? AND x.receipt_seq=? AND x.memory_seq IN (${correctionEditions}) AND x.source_version=?
        AND EXISTS(SELECT 1 ${matching})`,
      [...state.historyArgs,input.sourceVersion,...bindings.slice(0,-1)]);
    if(!old)return null;
    const original=JSON.parse(old.delta);
    if(old.memory_seq!==seq||old.actor!==principal||old.revision!==input.base+1||original.key!==input.key||
      original.candidate?.application!==verified?.origin.application||original.candidate?.generatedAt!==verified?.origin.generatedAt||
      !correctionReason(input.reason)||original.reason!==(input.reason||'').trim()||
      !input.values||Object.keys(input.values).length!==basis.arms.length||
      basis.arms.some(a=>original.values[a.id]!==input.values[a.id]))conflict();
    return {revision:old.revision,replayed:true};
  };
  const existing=await replay();
  if(existing)return existing;
  if(input.base!==head.revision)conflict();
  const edit=correctionChange(ctx,basis,current);
  const prior=current.find(f=>f.key===edit.key);
  // Store the changed coordinates, not a clone of a provider response. A
  // later patch to another metric must not silently undo an earlier patch.
  const previous=state.previous||[];
  const updates=[...previous.filter(n=>n.key!==edit.key),{key:edit.key,values:edit.values}];
  const payload=JSON.stringify({updates,change:{...edit,previous:prior.values,...(verified?{candidate:verified.origin}:{})}});
  const revision=head.revision+1;
  const stmt=sql(`INSERT INTO project_corrections(company,demand,memory_seq,receipt_seq,revision,source_version,payload,actor,author,at,nonce)
    SELECT ?,?,m.seq,p.seq,?,?,?,?,?,?,? ${locked} AND r.outcome IS ?${verified?.guard.sql||''} ON CONFLICT DO NOTHING`,
    [company,id,revision,input.sourceVersion,payload,principal,author,at,nonce,...bindings,head.outcome,...(verified?.guard.args||[])]);
  const saved=await change(stmt,'补充结项依据 · 第 '+revision+' 次订正',
    'SELECT 1 FROM project_corrections WHERE company=? AND memory_seq=? AND revision=? AND nonce=?',
    [company,seq,revision,nonce]);
  if(saved)return {revision,replayed:false};
  return await replay()||conflict();
}

async function resolveCorrection(ctx,{seq,head,locked,bindings,note,currentSegment}){
  const {db,company,id,principal,author,at,nonce,input,only,sql,change,conflict,invalid}=ctx;
  const revision=head.revision;
  const condition=locked+' AND r.revision IS NULL AND root.actor=?';
  const params=[...bindings,principal];
  const proof=[company,seq,revision,nonce];
  if(['snooze','ignore','restore'].includes(input.op)){
    only([],[...correctionFields,'mutedUntil']);
    if(input.mutedUntil!==head.mutedUntil)conflict();
    const until=input.op==='snooze'?new Date(Date.parse(at)+86400000).toISOString():
      input.op==='ignore'?'9999-12-31T00:00:00.000Z':'';
    if(head.mutedUntil===until)return {replayed:true,revision};
    const stmt=sql(`INSERT INTO correction_dispositions(company,memory_seq,revision,principal,until_at,nonce)
      SELECT ?,m.seq,c.revision,?,?,? ${condition} AND u.until_at IS ?
      ON CONFLICT(company,memory_seq,revision,principal) DO UPDATE SET until_at=excluded.until_at,nonce=excluded.nonce`,
      [company,principal,until,nonce,...params,head.mutedUntil]);
    const label={snooze:'暂缓个人订正提醒',ignore:'忽略个人订正提醒',restore:'恢复个人订正提醒'}[input.op];
    if(!await change(stmt,label,`SELECT 1 FROM correction_dispositions
      WHERE company=? AND memory_seq=? AND revision=? AND nonce=?`,proof))conflict();
    return {revision,mutedUntil:until};
  }
  if(!['maintain','withdraw','supersede'].includes(input.op)||!correctionReason(input.reason))invalid();
  only([],[...correctionFields,'reason',...(input.op==='supersede'?['text']:[])]);
  const extra=[],reason=input.reason?.trim()||'';
  const auditProof=`SELECT 1 FROM correction_decisions WHERE company=? AND memory_seq=? AND revision=? AND nonce=?`;
  if(input.op!=='maintain'){
    // Reuse the normal decision state machine and append in the *same*
    // transaction. A uniqueness conflict rolls both actions back.
    const model=globalThis.FlowMemory;
    const command=model.command({op:input.op,demandVersion:input.demandVersion,eventId:nonce,id:note.id,baseVersion:note.version,
      ...(input.op==='supersede'?{text:input.text,reason}:{})});
    const next=model.evolve(note,command,{at,author,personal:false,segment:currentSegment,docs:[]});
    extra.push(db.prepare(`INSERT INTO project_memory(company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce)
      SELECT ?,?,?,?,?,?,'',?,?,?,?,?,? WHERE EXISTS(${auditProof})`)
      .bind(company,Number(id),next.id,next.version,nonce,principal,next.kind,next.state,at,JSON.stringify(next),'correction-'+nonce,nonce,...proof));
  }
  const stmt=sql(`INSERT INTO correction_decisions(company,memory_seq,revision,outcome,reason,actor,author,at,nonce)
    SELECT ?,m.seq,c.revision,?,?,?,?,?,? ${condition} ON CONFLICT DO NOTHING`,
    [company,input.op,reason,principal,author,at,nonce,...params]);
  const label={maintain:'维持原决定',withdraw:'撤回原决定',supersede:'替代原决定'}[input.op];
  if(!await change(stmt,label+' · 核对第 '+revision+' 次订正',auditProof,proof,extra))conflict();
  return {revision,outcome:input.op,noteVersion:head.version+Number(input.op!=='maintain')};
}

// Weekly publications keep their own original text. Resolve a page of exact
// pointers under today's grants, without returning any measurement or title.
async function correctionLinks({company,qs,invalid,all,sources,positive}){
  const text=qs.get('links');
  if(text.length>9000)invalid();
  let refs;
  try{refs=JSON.parse(text);}catch{invalid();}
  if(!Array.isArray(refs)||!refs.length||refs.length>50||refs.some(r=>!r||!positive(r.id)||
    !globalThis.FlowMemory.validId(r.thread)||!Number.isSafeInteger(r.version)||r.version<1||
    Object.keys(r).some(k=>!['id','thread','version'].includes(k))))invalid();
  const grants=analysisGrants(await sources(),[...new Set(refs.map(r=>r.id))]);
  if(!grants.length)return {enabled:true,items:[]};
  const items=await all(`SELECT DISTINCT d.project id,m.thread,m.revision version,
      CASE WHEN h.state='withdrawn' THEN 'withdrawn' WHEN h.revision<>m.revision THEN 'changed'
        WHEN r.revision IS NULL THEN 'pending' ELSE 'reviewed' END state
    FROM json_each(?) q JOIN visible d ON d.project=q.value->>'$.id'
    JOIN project_memory m ON m.company=? AND m.demand=CAST(d.project AS INTEGER)
      AND m.thread=q.value->>'$.thread' AND m.revision=q.value->>'$.version'
    JOIN project_memory h ON h.company=m.company AND h.demand=m.demand AND h.thread=m.thread
      AND h.private_to='' AND h.detached=0 AND h.revision=(SELECT max(revision) FROM project_memory
        WHERE company=m.company AND demand=m.demand AND thread=m.thread)
    JOIN project_analysis p ON p.company=m.company AND p.demand=d.project AND p.receipt=m.payload->>'$.analysisReceipt'
    JOIN project_corrections c ON c.company=m.company AND c.memory_seq=${correctionEdition} AND c.revision=${correctionHead} AND c.receipt_seq=p.seq
    LEFT JOIN correction_decisions r ON r.company=m.company AND r.memory_seq=c.memory_seq AND r.revision=c.revision
    WHERE ${correctionTopic} AND ${analysisSource}`,[text,company,JSON.stringify(grants)]);
  return {enabled:true,items};
}
