// Read-only projection. All callers supply a server-built, project-specific
// access predicate. No HTTP, model, scheduler, app credentials or write here.
import '../dist/team-policy.js';
import '../dist/project-docs.js';
import '../dist/experiment-core.js';
// ProjectFocus snapshots the state vocabulary at module initialization.
import '../dist/agent-intent.js';
import '../dist/project-focus.js';
import {agentSourceGuard} from './analysis-questions.mjs';
import {offerCheck,readReviewCheck,reviewCheckFor} from './review-checks.mjs';
import {reviewLeads,armMap} from './review-leads.mjs';
import {prepareReviewDraft} from './review-draft.mjs';
import {hydrateSidDaily} from './sid-storage.mjs';
import {reviewSourceKey,storedReviewRun,agentExperimentWindow} from './experiment-sources.mjs';

export function reviewMetric(row,profile){
  const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(profile||'')?.[1]||'';
  return globalThis.FlowTeam.memberMetric(row.analysisMetric,/^primary_metric:[ \t]*(\S+)[ \t]*$/m.exec(header)?.[1]);
}

// Re-check these in the final SELECT or in the event INSERT. A note or a
// refresh can change without advancing the demand's record_version.
export function reviewFence(company){
  const companyKey=company==='default'?"'default'":'d.company_id';
  const segment="1+COALESCE(json_array_length(d.payload,'$.segmentHistory'),0)";
  const stamp=`json_array(d.record_version,
    (SELECT version FROM company_profiles WHERE id=${companyKey}),
    (SELECT source FROM experiment_sources WHERE company=${companyKey}),
    EXISTS(SELECT 1 FROM experiment_seed WHERE company=${companyKey} AND demand=d.record_id),
    (SELECT json_array(version,source,success,error,aggregation,watermark) FROM experiment_runs
      WHERE company=${companyKey} AND demand=d.record_id AND segment=${segment}),
    (SELECT max(seq) FROM project_memory WHERE company=${companyKey}
      AND demand=CAST(d.record_id AS INTEGER) AND detached=0 AND private_to=''))`;
  return {stamp,segment};
}

export function reviewUnassigned(company,demand,thread){
  const scoped=company!=='default';
  return {sql:`NOT EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} f
    WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback'
      AND f.payload->>'$.demandId'=? AND f.payload->>'$.sourceMemory.id'=?)`,
    args:[...(scoped?[company]:[]),Number(demand),thread]};
}

async function reviewNotes(db,{company,id,principal,thread,sequences},guard){
  const scoped=company!=='default';
  // Join only the decision from the same confirmed capture. An unrelated,
  // more recent decision is never inferred to be the reason for a reminder.
  // Background batches need only the selected revisions and decisions
  // with their capture IDs. The public read still considers all open heads.
  const selected=sequences?`selected AS MATERIALIZED (
    SELECT seq, payload->>'$.capture.id' capture_id FROM project_memory
    WHERE seq IN (SELECT value FROM json_each(?))
  ),`:'';
  const {results}=await db.prepare(`WITH ${selected} notes AS MATERIALIZED (
      SELECT m.seq,m.thread,m.kind,m.revision,m.payload,root.actor,
        m.payload->>'$.capture.id' capture_id,m.payload->>'$.segment' segment
      FROM project_memory m JOIN project_memory root ON root.company=m.company AND root.demand=m.demand
        AND root.thread=m.thread AND root.revision=1 AND root.detached=0 AND root.private_to=''
      WHERE m.company=? AND m.demand=? AND m.state='open' AND m.detached=0 AND m.private_to=''
        AND m.kind IN ('hypothesis','action','decision')
        ${sequences?`AND (m.seq IN (SELECT seq FROM selected) OR
          (m.kind='decision' AND m.payload->>'$.capture.id' IN (SELECT capture_id FROM selected)))`:''}
        ${principal?'AND root.actor=?':''}
        ${thread?"AND (m.thread=? OR m.kind='decision')":''}
        AND NOT EXISTS(SELECT 1 FROM project_memory newer WHERE newer.company=m.company
          AND newer.demand=m.demand AND newer.thread=m.thread AND newer.revision>m.revision)
        AND EXISTS(SELECT 1 ${guard.sql})
    )
    SELECT n.payload,n.seq,(SELECT json_object('id',x.thread,'version',x.revision,'text',x.payload->>'$.text')
        FROM notes x WHERE x.kind='decision' AND x.actor=n.actor AND x.capture_id=n.capture_id
          AND x.segment=n.segment ORDER BY x.seq DESC LIMIT 1) decision
      FROM notes n WHERE n.kind IN ('action','hypothesis')
        AND NOT EXISTS(SELECT 1 FROM ${scoped?'company_records':'workspace_records'} f
          WHERE ${scoped?'f.company_id=? AND ':''}f.collection='feedback' AND f.payload->>'$.demandId'=?
          AND f.payload->>'$.sourceMemory.id'=n.thread)
      ORDER BY n.seq DESC`).bind(...(sequences?[JSON.stringify(sequences)]:[]),company,Number(id),...(principal?[principal]:[]),...(thread?[thread]:[]),
        ...guard.args,...(scoped?[company]:[]),Number(id)).all();
  return results;
}

function evaluateReview(record,snapshot,active,apps,app,verification){
  const {note}=record,focus=globalThis.ProjectFocus;
  const rule=focus.waitRule(note.text);
  if(!rule||note.personal||note.watchSilent)return;
  const linked=record.decision&&JSON.parse(record.decision);
  const base={note:{id:note.id,version:note.version,kind:note.kind,segment:note.segment,at:note.at},
    decision:linked?{id:linked.id,version:linked.version}:null,rule};
  const paused=message=>({...base,status:'paused',message});
  if(!active)return paused('项目不在实验中');
  if(note.segment!==snapshot.segment)return paused('已切换分段，原复核约定已停止');
  if(!note.watchKey||note.origin?.kind==='agent'||note.origin?.kind==='document')
    return {...base,status:'manual',message:'需人工核对复核约定及实验口径'};
  const check=focus.condition(note,snapshot.segment,snapshot);
  if(focus.definitionChanged(note,snapshot))return paused(check.message);
  if(linked&&focus.needsContext(linked.text))
    return {...base,status:'manual',message:'同次决定还有限定，需人工核对完整原文，不自动提醒'};
  if(note.watchCheck&&apps&&focus.canVerify(rule)){
    if(note.watchCheck!==app?.reviewCheck.binding||!verification)
      return paused('有效线索去重来源或定义已变化，需重新确认复核约定');
    const time=focus.condition({...note,rule:{days:rule.days,postOnly:rule.postOnly}},snapshot.segment,snapshot);
    const pending={missing:'尚无匹配的核查回执',expired:'回执已过期或时间无效',different_scope:'回执口径或范围不一致',
      incomplete:'回执覆盖不足或另有待核对项',unknown:'核查结果未知',failed:'核查未通过，请人工核对'};
    const met=time.met&&verification.state==='passed';
    const message=met?time.message+' · 有效线索去重已通过':
      (time.met?'已配对 '+snapshot.pairedDays+'/'+rule.days+' 天':time.message)+' · 有效线索去重'+
        (verification.state==='passed'?'已通过':'待核实，'+pending[verification.state]);
    return {...base,rule:{...rule,manual:false},status:met?'ready':'waiting',verification,message};
  }
  if(rule.manual)return {...base,status:'manual',message:check.message};
  return {...base,status:check?.met?'ready':'waiting',
    message:check?.message||(check?.met?'当前完整日已配对齐全，请复核':'还需核对本段主指标配对覆盖')};
}

export async function readReview(db,{company,id,scope,principal,workspaceComparison=false,workspaceProjector,shared=false,thread,sequences,prepare=false,materials=false,lookupNotes=false,includeLead=false,apps,env={},now=Date.now()}){
  const {stamp,segment}=reviewFence(company);
  const {results:[record]}=await db.prepare(`SELECT ${stamp} stamp,${segment} segment,d.record_version version,
      json_remove(d.payload,'$.segmentHistory','$.projectDocs','$.reportReferences','$.logs') payload,
      (SELECT markdown FROM company_profiles WHERE id=?) profile,
      (SELECT source FROM experiment_sources WHERE company=?) source ${scope.sql} AND d.record_id=?`)
    .bind(company,company,...scope.args,String(id)).all();
  if(!record)return;
  const guard={sql:scope.sql+` AND d.record_id=? AND ${stamp}=?`,args:[...scope.args,String(id),record.stamp]};
  const row=JSON.parse(record.payload),core=globalThis.FlowExperimentCore,focus=globalThis.ProjectFocus;
  // The segment index is necessary to verify page hashes. Never load sealed SID pages.
  row.segmentHistory=Array(record.segment-1);
  const metric=reviewMetric(row,record.profile),today=new Date(now+28800000).toISOString().slice(0,10);
  const watchSource=reviewSourceKey(record.source,row);
  const source=watchSource==='workspace'?'workspace':'external';
  if(source==='workspace')await hydrateSidDaily(db,company,[row]);
  const stage=core.stage(row,metric,today),method=core.window(stage)?'did':'ordinary';
  const active=row.state==='实验中',app=active&&reviewCheckFor(apps,id);
  const leadRequested=includeLead||prepare||!!(sequences&&app);
  const detail=leadRequested&&app&&method==='ordinary'?[]:null;
  const run=source==='external'?await storedReviewRun(db,env,company,String(id),record.source):core.workspace(stage,detail);
  const snapshot=focus.reviewSnapshot({row,stage,run,method,metric,source});
  snapshot.watchSource=watchSource;
  const notes=shared||principal?await reviewNotes(db,{company,id,principal,thread,sequences},guard):null;
  const entries=notes?.map(({payload,decision})=>({note:JSON.parse(payload),decision}));
  const needed=app&&entries?.some(({note})=>note.watchCheck===app.reviewCheck.binding&&note.segment===snapshot.segment);
  const verify=()=>readReviewCheck(db,{app,company,id,row,snapshot,guard,now});
  const checked=needed?await verify():null;
  const checks=entries?.map(r=>evaluateReview(r,snapshot,active,apps,app,checked?.verification)).filter(Boolean);
  const ready=checks?.some(c=>c.status==='ready');
  let leadEvidence,leadCheck;
  // Optional corroboration can never satisfy, relax or suppress a person's
  // original time/quality rule. The basic read does not fetch new evidence.
  if(leadRequested&&(ready||includeLead&&!materials)){
    if(app&&method==='ordinary'&&snapshot.comparable&&!snapshot.incomplete)
      leadCheck=checked||await verify().catch(()=>null);
    leadEvidence=await reviewLeads(db,{app,checked:leadCheck,snapshot,guard,run,detail})
      .catch(()=>({state:'unavailable',message:'线索核对暂不可用，保留主指标。'}));
  }
  // A private Workspace projection may reuse this exact observation read.
  // Run before the last fence, including any scoped aggregate reads. Neither
  // the projector nor its input is part of the public review result.
  const projected=workspaceProjector?await workspaceProjector({stage,run,source,method,metric,now,snapshot}):null;
  // A service grant, a check source, and a project can be revoked independently.
  // Never return yesterday's 'passed' if a newer attempt raced this read.
  const sourceGuard=agentSourceGuard(company,!sequences&&app);
  const proofGuard=!sequences&&(leadCheck||checked)?.fence;
  const finalGuard={sql:guard.sql+sourceGuard.sql+(proofGuard?.sql||''),
    args:[...guard.args,...sourceGuard.args,...(proofGuard?.args||[])]};
  if(!(await db.prepare('SELECT 1 '+finalGuard.sql).bind(...finalGuard.args).all()).results.length)return;
  // Never serialize SQL, identities, raw text or configuration fingerprints.
  const {watchKey,watchSource:binding,...coverage}=snapshot;
  const result={schemaVersion:1,company,demandId:String(id),demandVersion:record.version,timezone:'Asia/Shanghai',
    asOf:today,active,coverage,...(includeLead?{leadEvidence}:{}),...(checks?{checks}:{}),...(app&&principal&&!sequences?{availableCheck:offerCheck(app)}:{})};
  // This private projection must never broaden a service's review.read scope.
  // Do not make a large or legacy observation a dependency of the reminder.
  let draft,labels,armRefs=null;
  // Reuse the current configuration for an exact note lookup. A review
  // segment alone does not imply that a context lookup may read its text.
  const experiment=materials&&(lookupNotes||ready)?agentExperimentWindow(row,now):null;
  if((sequences||prepare||materials)&&ready){
    draft=prepareReviewDraft(stage,run,coverage);
    // Keep only an opaque binding. Never persist lead measurements in a
    // reminder or show them without re-reading the current granted receipt.
    if(draft&&app&&method==='ordinary'&&leadEvidence)
      draft.leadBasis={binding:app.reviewCheck.binding,state:leadEvidence.state,receipt:leadEvidence.receipt||null,date:leadEvidence.date||null};
    if(materials&&draft){
      // Role ordinals in a draft follow presentation order. Context arm IDs
      // use canonical SID order. Never assume they coincide.
      const mapping=experiment&&run.arms?.length&&armMap(run,experiment,source);
      if(mapping)armRefs=experiment.arms.map(({id,role,plannedPercent})=>({
        id,role,index:mapping.ordinals.get(id),plannedPercent
      }));
    }
    if(prepare&&draft){
      const names=role=>(run.arms||[]).filter(v=>v.role===role).map(a=>a.name);
      labels={control:names('control'),treatment:names('treatment')};
    }
  }
  // The signed-in Workspace may ask for a factual comparison without a
  // reminder. Keep the service result and the ready-note gate untouched.
  const comparison=workspaceComparison?prepareReviewDraft(stage,run,coverage):null;
  return {...(projected?{projected}:{}),...(comparison?{comparison}:{}),result,guard,stamp:record.stamp,checkFence:(leadCheck||checked)?.fence,draft,labels,leadEvidence,armRefs,
    ...(materials?{materialsGuard:finalGuard,definition:[watchKey,binding],memorySegment:experiment?.segment??null}:{})};
}
