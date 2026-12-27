// Read one shared watch and its same-capture decision. This is not a
// personal event, notification, saved report, or a new calculation.
import {readDecisionChanges} from './decision-review.mjs';
import {reviewConditionSummary} from './review-brief.mjs';
import {agentDigest} from './project-revisions.mjs';

const digest=value=>/^[a-f0-9]{64}$/.test(value);
const receipts={
  waiting:'还没有更新的同题分析。',
  changed:'关联分析有变化，请重新核对原决定的依据。',
  incomplete:'最新分析仍有缺口，不能沿用上次完整结果。',
  not_comparable:'两次分析的范围或口径不同，不直接比较。',
  unchanged:'未发现符合提醒规则的变化。'
};
// Describe other agreements, never reuse their prose or their approvals.
function otherRules(coverage,checks){
  const {counts,progress}=reviewConditionSummary(coverage,checks);
  const developer=checks.some(c=>c.status==='manual'&&c.rule.conditions?.includes('developer'));
  const labels=[
    counts.manual&&counts.manual+' 条需人工核对'+(developer?'（含研发确认）':''),
    counts.waiting&&counts.waiting+' 条仍在等待'+(progress.nextDays?'（最近目标 '+progress.nextDays+' 天）':''),
    counts.paused&&counts.paused+' 条已暂停',
    counts.ready&&counts.ready+' 条另可复核'
  ];
  return '另有 '+checks.length+' 条约定，'+labels.filter(Boolean).join('，')+'。';
}

const latestStatus={ready:'已有结果',needs_review:'数据或质量需核对',partial:'覆盖不完整',
  pending:'待产出',no_data:'已产出无数据',rendered_scope_only:'仅覆盖可见范围'};

function explain(trace,checks){
  const {state,records,analysis,coverage,selected,others}=trace;
  if(state==='choose')return ['本项目有 '+trace.choices.length+' 条复核约定，请先选一条。各条约定独立核对。'];
  if(state==='inactive')return ['项目不在实验中，原约定不再自动复核。'];
  if(state==='no_rule')return ['当前没有可追溯的共享复核约定。'];
  const lines=[
    selected.note.segment&&selected.note.segment!==coverage.segment?'原约定来自第 '+selected.note.segment+' 段。':'',
    selected.message,
    others?otherRules(coverage,checks.filter(c=>c!==selected)):'',
    state==='unavailable'?'条件已满足，暂时无法生成完整数字草稿。':'',
    records.state==='unavailable'?'实验配置不完整，暂不能核对本段原文。':'',
    records.state==='missing_grant'?'未授权回查手记原文。':'',
    !selected.decision?'本条没有同次记录的决定。':'',
    analysis.state==='missing_grant'?'缺少关联分析读取权限。':'',
    analysis.state==='unavailable'?'没有可核对的关联分析，不能据此推断此前没有分析。':''
  ];
  if(analysis.state==='linked'){
    const {comparison:c}=analysis,{latest,changes}=c;
    lines.push('原决定关联的普通实验分析 · '+receipts[c.state],
      '该分析最近一次 · '+latest.startDate+' 至 '+latest.endDate+' · '+(latestStatus[latest.status]||'待核对')+
      (latest.dataThrough?' · 数据截至 '+latest.dataThrough:' · 数据截止日未确认'));
    if(changes.some(v=>v.type==='quality'&&v.to==='review'))lines.push('有质量核查项转为需核对。');
    if(changes.some(v=>v.type==='ordering'))lines.push('同一口径下有组间高低次序反转，需核查。');
    if(coverage.method==='did')lines.push('关联分析与当前 DID 的口径不同，不能代入本次比较。');
    if(analysis.comparison.extended)lines.push('截止日已延长，只核对覆盖和核查项。');
    if(analysis.intermediate)lines.push('期间曾出现需要核对的变化，请与最新结果分开看。');
    if(analysis.comparison.gaps.length)lines.push('仍有 '+analysis.comparison.gaps.length+' 项证据缺口。');
  }
  return lines.filter(Boolean);
}

// Internal read: do not return it directly. A composed report must check
// every guard together after the last project has been read.
export async function readSharedTrace(ctx,id,params,{bad,agentId,conflict,material,scoped,sharedMemory}){
  const revision=params.get('revision'),pinned=params.get('traceRevision'),notes=params.has('notes');
  const thread=params.get('thread'),version=params.get('version');
  if(revision!==null&&!digest(revision)||pinned!==null&&(!revision||!digest(pinned))||
    notes&&(!revision||params.get('notes')!=='1')||
    (thread!==null||version!==null)&&(!revision||!globalThis.FlowMemory.validId(thread)||!agentId(version)))bad();

  const lookup=ctx.service.actions.includes('project.memory.lookup');
  const {packet,guard,memory,title}=await material(ctx,id,notes&&lookup);
  if(revision&&packet.revision!==revision)conflict();
  const {checks,active,coverage,demandVersion,asOf}=packet;
  const selected=thread?checks.find(c=>c.note.id===thread&&c.note.version===Number(version)):
    checks.length===1?checks[0]:null;
  if(thread&&(!active||!selected))conflict();
  const state=!active?'inactive':!checks.length?'no_rule':!selected?'choose':
    selected.status==='ready'&&!packet.draft?'unavailable':selected.status;
  const trace={schemaVersion:1,view:'review-trace',scope:'current_shared',company:ctx.company,demandId:id,
    demandVersion,revision:packet.revision,asOf,timezone:packet.timezone,requiresHumanDecision:true,
    state,active,coverage,selected:active?selected:null,others:active&&selected?checks.length-1:0,
    choices:state==='choose'?checks.map(({note,decision,status,message})=>({note,decision,status,message})):[],
    records:{state:'not_requested'},analysis:{state:'not_selected'},draft:null};
  const guards=[guard];
  if(active&&selected){
    const {note,decision}=selected;
    const current=note.segment===coverage.segment;
    if(state==='ready'){
      // One ready watch cannot authorize the same numbers for a waiting
      // or manual sibling. Keep all arm comparisons, but only this basis.
      const basis=packet.draft.basis.filter(b=>b.note.id===note.id&&b.note.version===note.version);
      if(basis.length!==1)conflict();
      trace.draft={...packet.draft,basis};
    }
    if(notes){
      if(!lookup)trace.records={state:'missing_grant'};
      else if(!current)trace.records={state:'different_segment'};
      else if(memory.segment!==coverage.segment)trace.records={state:'unavailable'};
      else{
        const original=async(ref,kind)=>{
          const [row]=await sharedMemory(ctx,id,memory,ref);
          if(!row||row.kind!==kind||row.segment!==coverage.segment)conflict();
          const {id:thread,version,at,text,origin}=row;
          return {id:thread,version,kind,at,text,origin};
        };
        trace.records={state:'visible',note:await original(note,note.kind),
          decision:decision?await original(decision,'decision'):null};
      }
    }
    if(!current)trace.analysis={state:'different_segment'};
    else if(!decision)trace.analysis={state:'no_decision'};
    else if(!lookup||!ctx.service.actions.includes('project.analysis.read'))trace.analysis={state:'missing_grant'};
    else{
      const [read]=await readDecisionChanges(ctx.db,{company:ctx.company,id,scope:scoped(ctx,id),apps:ctx.apps,ref:decision});
      if(!read)trace.analysis={state:'unavailable'};
      else{
        const {comparison,intermediate}=read.result;
        if(read.result.demandVersion!==demandVersion||comparison.segment!==coverage.segment)conflict();
        trace.analysis={state:'linked',method:'ordinary',comparison,...(intermediate?{intermediate}:{})};
        guards.push(read.guard);
      }
    }
  }
  const details=explain(trace,checks);
  const lines=trace.selected?[
    'AD-'+id+' · 第 '+coverage.segment+' 段 · '+(coverage.method==='did'?'DID':'普通实验'),
    ...details,'复核不等于同意放量，决定由人确认。'
  ]:details;
  trace.text=lines.join('\n');
  // Reusing the draft alone must carry the review limits with the figures.
  // Only generated status lines, never the original text or analysis labels.
  if(trace.draft)trace.draft.body='## 本次复核范围\n'+
    lines.slice(1).map(s=>'- '+s).join('\n')+'\n\n'+trace.draft.body;
  // The materials revision alone need not change on an independent quality
  // receipt. Pin the whole answer, including the explicit choice of notes.
  trace.traceRevision=await agentDigest(['review-trace-v1',notes,trace]);
  if(pinned&&pinned!==trace.traceRevision)conflict();
  const validUntil=packet.draft?.facts.leadEvidence?.expiresAt??checks.find(c=>c.verification?.expiresAt)?.verification.expiresAt;
  return {trace,guards,title,validUntil,details};
}

export async function checkSharedTraces(ctx,reads,conflict){
  const guards=reads.flatMap(r=>r.guards);
  const valid=await ctx.db.prepare('SELECT 1 WHERE '+guards.map(g=>'EXISTS(SELECT 1 '+g.sql+')').join(' AND '))
    .bind(...guards.flatMap(g=>g.args)).all();
  const now=Date.now(),day=new Date(now+28800000).toISOString().slice(0,10);
  if(!valid.results.length||reads.some(r=>r.trace.asOf!==day||r.validUntil&&Date.parse(r.validUntil)<=now))conflict();
}

export async function sharedReviewTrace(ctx,id,params,tools){
  const read=await readSharedTrace(ctx,id,params,tools);
  await checkSharedTraces(ctx,[read],tools.conflict);
  return read.trace;
}
