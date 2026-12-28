import {memorySegmentSQL} from './project-memory.mjs';
import {lineageCurrent,decisionEvidenceState,decisionProofArgs} from './project-lineage.mjs';
import {projectAnalysisReader,analysisMemoryProjection,analysisTopic,analysisIsLatest,questionIdentity} from './analysis-questions.mjs';
import {agentMaterialContext,submitMaterial} from './project-materials.mjs';
import {agentProjectHistory,agentReportReferences} from './agent-evidence.mjs';
import {candidateAction} from './correction-candidates.mjs';
import {correctionCandidates} from './project-corrections.mjs';
import {projectHistoryPolicy,sharedProjects} from './project-history.mjs';
import {readDecisionChanges} from './decision-review.mjs';
import {reviewMetric,readReview} from './experiment-review.mjs';
import {sharedReviewBrief} from './review-brief.mjs';
import {sharedReviewTrace} from './review-trace.mjs';
import {currentReviewMaterials} from './review-draft.mjs';
import {revisionAudience} from './project-revisions.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {agentExperimentWindow} from './experiment-sources.mjs';
import {validateProjectAnalysis} from '../adapters/project/contract.mjs';
import '../dist/team-policy.js';
import '../dist/memory-model.js';

// These grants are opt-in. In particular an existing IM source never gains read access.
export const agentProjectActions=['project.context.read','project.review.read','project.analysis.read','project.attention.read','project.sid.read',
  'project.materials.read','project.materials.record','project.materials.summary','project.memory.read','project.memory.lookup',
  'project.lineage.read','project.handover.read','project.impact.read','project.references.read',candidateAction,'analysis.submit'];
export function agentProjectChannel({agentFail,agentMissing,agentConflict,agentReply,agentSourceGuard,readable,agentDigest,agentId}){
  const query=async(ctx,sql,args)=>(await ctx.db.prepare(sql).bind(...args).all()).results;
  const bad=()=>agentFail(422,'请核对项目编号、状态与分页参数');
  const denied=()=>agentFail(403,'当前来源或账号未获此项权限');
  function options(params,keys){
    for(const key of params.keys())if(!['company',...keys].includes(key)||params.getAll(key).length!==1)bad();
    const page=params.get('page')??'1';
    if(!/^[1-9]\d{0,5}$/.test(page))bad();
    return Number(page);
  }
  function scoped(ctx,id){
    const base=readable(ctx,id),guard=agentSourceGuard(ctx.company,ctx.service);
    if(id&&(!agentId(id)||ctx.service&&!ctx.service.demandIds.includes(id)))agentMissing();
    return {sql:base.sql+guard.sql,args:[...base.args,...guard.args]};
  }
  async function list(ctx,params){
    const page=options(params,['page','state']),state=params.get('state');
    if(state!==null&&!globalThis.FlowProjectStates.includes(state))bad();
    const base=scoped(ctx);
    const rows=await query(ctx,`SELECT d.record_id demandId,json_extract(d.payload,'$.title') title,
      json_extract(d.payload,'$.state') state,count(*) OVER() total ${base.sql}
      AND d.record_id IN (SELECT value FROM json_each(?)) AND (? IS NULL OR json_extract(d.payload,'$.state')=?)
      ORDER BY CAST(d.record_id AS INTEGER) LIMIT 50 OFFSET ?`,
      [...base.args,JSON.stringify(ctx.service.demandIds),state,state,50*(page-1)]);
    return agentReply({schemaVersion:1,company:ctx.company,page,next:rows[0]?.total>50*page?page+1:null,
      items:rows.map(({demandId,title,state})=>({demandId,title,state}))});
  }

  // Only send minimal metadata about an explicitly linked resource. Never look up its body.
  function materials(row){
    let prdUrl=null;
    if(typeof row.prdUrl==='string'){
      try{
        const url=new URL(row.prdUrl);
        if(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash)prdUrl=url.href;
      }catch{}
    }
    return {prdUrl,linked:!!row.prdUrl,contentRead:false,documents:(row.projectDocs||[]).filter(d=>!d.archived)
      .map(({id,kind,title,version,updated,assistant})=>({id,kind,title,version,updated,generated:!!assistant}))};
  }
  async function projectRecord(ctx,id){
    const base=scoped(ctx,id);
    const [record]=await query(ctx,`SELECT d.record_version version,d.payload,
      (SELECT markdown FROM company_profiles WHERE id=?) profile ${base.sql}`,[ctx.company,...base.args]);
    if(!record)agentMissing();
    const row=JSON.parse(record.payload),exp=agentExperimentWindow(row);
    return {base,record,row,exp,memory:{base,version:record.version,segment:exp?.segment??null}};
  }
  // Same projection and access check for the preview and a known pointer.
  // An exact read must never substitute a new edition or reopen an old one.
  async function sharedMemory(ctx,id,{base,version,segment},ref){
    const receipt=analysisMemoryProjection(ctx,id);
    const notes=await query(ctx,`SELECT m.thread id,m.revision version,m.kind,m.at,json_extract(m.payload,'$.text') text,
      json_extract(m.payload,'$.segment') segment,json_extract(m.payload,'$.origin.kind') origin${receipt.sql} FROM project_memory m
      WHERE m.company=? AND m.demand=? AND m.detached=0 AND m.private_to='' AND m.state='open'
      ${ref?'AND m.thread=? AND m.revision=?':''}
      AND (json_extract(m.payload,'$.segment') IS NULL OR json_extract(m.payload,'$.segment')=?)
      AND NOT EXISTS(SELECT 1 FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand
        AND n.thread=m.thread AND n.revision>m.revision)
      AND EXISTS(SELECT 1 ${base.sql} AND d.record_version=?) ORDER BY m.seq DESC LIMIT ${ref?1:5}`,
      [...receipt.args,ctx.company,Number(id),...(ref?[ref.id,ref.version]:[]),segment,...base.args,version]);
    for(const n of notes)if(n.analysisReceipt==null)delete n.analysisReceipt;
    return notes;
  }
  // The ordinary context stays limited to five recent entries. This explicit
  // grant lists only human decisions, not the journal or previous editions.
  async function decisions(ctx,id,params){
    const {company,service}=ctx;
    if(!service.actions.includes('project.decisions.read'))denied();
    const page=options(params,['page','revision']),size=16,expected=params.get('revision');
    if((page>1||expected!==null)&&!/^[a-f0-9]{64}$/.test(expected||''))bad();
    const base=scoped(ctx,id);
    const proof=await decisionProofArgs(company,()=>service.actions.includes('project.analysis.read')?ctx.apps:[],[id]);
    // Recheck the user-visible head and the source in the same statement.
    // Page over decisions only; unrelated progress never advances the cursor.
    const rows=await query(ctx,`WITH target AS MATERIALIZED (
      SELECT d.record_version demandVersion,${memorySegmentSQL} segment ${base.sql}
    ), candidates AS MATERIALIZED (
      SELECT m.seq,m.payload->>'$.analysisReceipt' receipt,${decisionEvidenceState(true)} pending
      FROM target t CROSS JOIN project_memory m
      WHERE m.company=? AND m.demand=? AND ${lineageCurrent} AND m.kind='decision' AND m.state='open'
        AND coalesce(m.payload->>'$.origin.kind','')<>'agent'
        AND (m.payload->>'$.segment' IS NULL OR m.payload->>'$.segment'=t.segment)
    ), heads AS MATERIALIZED (
      SELECT c.seq,c.pending,p.seq proofSeq,
        CASE WHEN p.seq IS NOT NULL THEN NOT (${analysisIsLatest}) END newer
      FROM candidates c LEFT JOIN project_analysis p ON c.pending=0 AND p.company=? AND p.demand=?
        AND p.receipt=c.receipt AND p.payload IS NOT NULL
    ), summary AS (
      SELECT count(*) total,json_group_array(json_array(seq,pending,proofSeq,newer)) stamp
      FROM (SELECT * FROM heads ORDER BY seq DESC)
    ), selected AS (SELECT * FROM heads ORDER BY seq DESC LIMIT ? OFFSET ?)
    SELECT t.*,s.*,m.thread id,m.revision version,m.at,m.payload->>'$.segment' noteSegment,
      m.payload->>'$.origin.kind' origin,h.pending,h.newer,
      CASE WHEN h.pending=0 AND NOT coalesce(h.newer,0) THEN m.payload->>'$.text' END body,
      p.receipt,${analysisTopic('p')} topic,p.payload->>'$.skill.id' skill,p.payload->'$.question' question
    FROM target t CROSS JOIN summary s LEFT JOIN selected h ON 1
      LEFT JOIN project_memory m ON m.seq=h.seq
      LEFT JOIN project_analysis p ON p.seq=h.proofSeq AND h.pending=0 AND p.superseded=0
    ORDER BY h.seq DESC`,[...base.args,...proof,company,Number(id),company,id,size,(page-1)*size]);
    if(!rows.length)agentMissing();
    const {demandVersion,segment,total,stamp}=rows[0];
    const revision=await agentDigest(['decisions-v1',company,revisionAudience(ctx),id,demandVersion,segment,stamp]);
    if(expected&&expected!==revision)agentConflict();
    const items=await Promise.all(rows.filter(r=>r.id).map(async r=>{
      const item={id:r.id,version:r.version,at:r.at,segment:r.noteSegment,origin:r.origin};
      if(r.pending)return {...item,state:'needs_review',reason:r.pending===1?'correction_pending':'evidence_unavailable'};
      if(r.receipt){
        const {key,question}=await questionIdentity(agentDigest,company,id,r.topic,
          {question:JSON.parse(r.question),skill:{id:r.skill}});
        Object.assign(item,{analysisReceipt:r.receipt,questionKey:key,question});
      }
      if(r.newer)return {...item,state:'needs_review',reason:r.receipt?'new_analysis':'evidence_unavailable'};
      return {...item,state:'recorded',text:r.body};
    }));
    return agentReply({schemaVersion:1,company,demandId:id,demandVersion,segment,scope:'current_shared',
      page,revision,total,next:total>page*size?page+1:null,items});
  }
  async function lookup(ctx,id,params){
    const {actions}=ctx.service;
    if(!actions.includes('project.memory.read')||!actions.includes('project.memory.lookup'))denied();
    options(params,['thread','version']);
    const thread=params.get('thread'),version=params.get('version');
    if(!globalThis.FlowMemory.validId(thread)||!agentId(version))agentFail(422,'请指定手记编号和版本');
    const [note]=await sharedMemory(ctx,id,(await projectRecord(ctx,id)).memory,{id:thread,version:Number(version)});
    if(!note)agentFail(404,'指定的手记版本不可用');
    return agentReply({schemaVersion:1,company:ctx.company,demandId:id,note});
  }
  async function context(ctx,id,forWrite=false){
    const {service:app,company}=ctx,target=await projectRecord(ctx,id),{record,row,exp}=target;
    const metric=reviewMetric(row,record.profile);
    const project={demandId:id,title:row.title,state:row.state,primaryMetric:metric};
    const result={schemaVersion:1,company,timezone:'Asia/Shanghai',project,experiment:exp,
      analysisEligibility:row.state!=='实验中'?'inactive':exp?'eligible':'incomplete_config'};
    if(exp){
      const {startDate,endDate,excludedDates}=exp.ordinary;
      if(result.analysisEligibility==='eligible'&&1+(Date.parse(endDate)-Date.parse(startDate))/86400000<=
        new Set(excludedDates.filter(d=>d>=startDate&&d<=endDate)).size)result.analysisEligibility='no_full_days';
      // A short-lived read fence, independent of the presence or health of an external data source.
      exp.configVersion=await agentDigest(['project-v1',company,app.id,app.generation,id,record.version,metric]);
      if(!app.actions.includes('project.sid.read'))for(const arm of exp.arms)delete arm.sids;
    }
    if(forWrite)return {result,version:record.version};
    if(app.actions.includes('project.materials.read')){
      result.materials=materials(row);
      if(result.materials.prdUrl&&projectHistoryPolicy(ctx.env,company).materials)
        Object.assign(result.materials,await agentMaterialContext(ctx,id,record,target.base,agentDigest));
    }
    if(app.actions.includes('project.memory.read'))result.memory=await sharedMemory(ctx,id,target.memory);
    return result;
  }

  function canonical(value,depth=0){
    if(depth>10)bad();
    if(Array.isArray(value))return value.map(child=>canonical(child,depth+1));
    if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k],depth+1)]));
    return value;
  }
  async function submit(ctx,b){
    const {company,service:app,db}=ctx;
    if(!app.actions.includes('analysis.submit'))denied();
    if(!agentId(b.demandId)||typeof b.analysisId!=='string'||!/^[\w.:-]{1,100}$/.test(b.analysisId))bad();
    const id=b.demandId,base=scoped(ctx,id),key=await agentDigest(b.analysisId),hash=await agentDigest(canonical(b));
    const receipt=(id,created=false)=>agentReply({schemaVersion:1,id,status:'received',replayed:!created},created?201:200);
    async function replay(){
      const [old]=await query(ctx,`SELECT receipt,input_hash,generation FROM project_analysis
        WHERE company=? AND connector=? AND event_key=? AND EXISTS(SELECT 1 ${base.sql})`,[company,app.id,key,...base.args]);
      if(!old)return;
      if(old.input_hash!==hash||old.generation!==app.generation)agentConflict();
      return receipt(old.receipt);
    }
    const prior=await replay();
    if(prior)return prior;
    const {result,version}=await context(ctx,id,true);
    const counts=validateProjectAnalysis(b,result);
    const {experiment,project}=result;
    const arms=experiment.arms.filter(a=>b.scope.armIds.includes(a.id)).map(({id,name,role,plannedPercent})=>({id,name,role,plannedPercent}));
    const receivedAt=new Date().toISOString(),uuid=crypto.randomUUID(),generated=new Date(b.generatedAt).toISOString();
    // Retain labels at receipt time. No credentials, raw SID lists, project text, SQL or platform response.
    const payload=JSON.stringify({...b,generatedAt:generated,arms,primaryMetric:project.primaryMetric,...counts,
      connector:app.id,sourceLabel:app.label,receivedAt});
    const [write]=await db.batch([db.prepare(`INSERT INTO project_analysis(company,connector,generation,fingerprint,event_key,input_hash,
      demand,segment,receipt,generated_at,received_at,payload)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? ${base.sql} AND d.record_version=?
      AND NOT EXISTS(SELECT 1 FROM project_analysis WHERE company=? AND connector=? AND demand=?
        AND received_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day') LIMIT 1 OFFSET 95)
      ON CONFLICT DO NOTHING`).bind(company,app.id,app.generation,app.fingerprint,key,hash,id,b.segment,uuid,generated,receivedAt,payload,
      ...base.args,version,company,app.id,id)]);
    if(write.meta.changes)return receipt(uuid,true);
    const duplicate=await replay();if(duplicate)return duplicate;
    if((await query(ctx,`SELECT 1 FROM project_analysis WHERE company=? AND connector=? AND demand=?
      AND received_at>=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day') LIMIT 1 OFFSET 95`,[company,app.id,id])).length)
      agentFail(429,'本项目近 24 小时分析回传已达上限');
    agentConflict();
  }

  async function material(ctx,id,lookupNotes=false){
    const {service:app,company}=ctx;
    if(!app?.actions.includes('project.review.materials'))denied();
    const includeLead=app.actions.includes('project.analysis.read');
    const base=scoped(ctx,id);
    const read=await readReview(ctx.db,{company,id,scope:base,shared:true,materials:true,lookupNotes,includeLead,
      env:ctx.env,apps:includeLead?ctx.apps:undefined});
    if(!read)agentMissing();
    const packet=currentReviewMaterials(read);
    const revision=await agentDigest(['review-materials-v1',revisionAudience(ctx),read.draft?.overviewKey,packet]);
    // Follow-up assignment is not part of the demand revision. Neither
    // source nor service authorizations are implied by a previous read.
    const scopedCompany=company!=='default',guard=read.materialsGuard;
    const threads=packet.checks.map(c=>c.note.id);
    const sql=guard.sql+` AND NOT EXISTS(SELECT 1 FROM ${scopedCompany?'company_records':'workspace_records'} f
      WHERE ${scopedCompany?'f.company_id=? AND ':''}f.collection='feedback' AND f.payload->>'$.demandId'=?
        AND f.payload->>'$.sourceMemory.id' IN (SELECT value FROM json_each(?)))`;
    return {packet:{...packet,revision},definition:read.definition,
      memory:{base,version:packet.demandVersion,segment:read.memorySegment},guard:{sql,
      args:[...guard.args,...(scopedCompany?[company]:[]),Number(id),JSON.stringify(threads)]}};
  }

  async function readSharedReviewMaterials(ctx,id,params){
    if(!ctx.service?.actions.includes('project.review.materials'))denied();
    const page=options(params,id?['view','revision']:['view','page','revision','track']);
    const track=params.has('track');
    if(track&&params.get('track')!=='1')bad();
    const expected=params.get('revision');
    if(expected!==null&&!/^[a-f0-9]{64}$/.test(expected)||page>1&&!expected)bad();
    if(!id)return agentReply(await sharedReviewBrief(ctx,{scope:scoped(ctx),page,expected,track,material,conflict:agentConflict}));
    const {packet,guard}=await material(ctx,id);
    if(expected&&expected!==packet.revision)agentConflict();
    if(!(await query(ctx,'SELECT 1 '+guard.sql,guard.args)).length)agentConflict();
    return agentReply(packet);
  }

  const results=projectAnalysisReader({agentReply,agentMissing,agentConflict,agentId,agentDigest,scoped,query,options,bad,denied});
  async function handle(ctx,route,body,params){
    if(route==='analysis-results'&&!body)return results(ctx,params);
    const review=/^projects\/(\d+)\/review$/.exec(route);
    if(!body&&review){
      if(params.get('view')==='materials')return readSharedReviewMaterials(ctx,review[1],params);
      if(params.get('view')==='trace'){
        if(!ctx.service?.actions.includes('project.review.materials'))denied();
        options(params,['view','revision','thread','version','notes','traceRevision']);
        return agentReply(await sharedReviewTrace(ctx,review[1],params,
          {bad,agentId,conflict:agentConflict,material,scoped,sharedMemory}));
      }
      options(params,['view']);
      const includeLead=params.get('view')==='lead';
      if(params.has('view')&&!includeLead)bad();
      if(includeLead&&ctx.service&&!ctx.service.actions.includes('project.analysis.read'))denied();
      const id=review[1],principal=visibilityPrincipal(ctx.actor);
      if(ctx.service?!ctx.service.actions.includes('project.review.read'):!ctx.actor?.managementRole||!principal)denied();
      const enabled=!ctx.service&&ctx.reviewDelivery?await ctx.reviewDelivery():undefined;
      const read=await readReview(ctx.db,{company:ctx.company,id,scope:scoped(ctx,id),principal,includeLead,
        shared:!!ctx.service?.actions.includes('project.memory.read'),env:ctx.env,
        apps:!ctx.service||ctx.service.actions.includes('project.analysis.read')?ctx.apps:undefined});
      if(!read)agentMissing();
      if(enabled!==undefined){
        read.result.reviewEnabled=enabled;
        if(!read.result.reviewEnabled)delete read.result.availableCheck;
      }
      return agentReply(read.result);
    }
    const decision=/^projects\/(\d+)\/decision-review$/.exec(route);
    if(!body&&decision){
      const permissions=['project.context.read','project.review.read','project.memory.read','project.memory.lookup','project.analysis.read'];
      if(ctx.service?!permissions.every(k=>ctx.service.actions.includes(k)):!ctx.actor?.managementRole)denied();
      options(params,['thread','version']);
      const id=decision[1],thread=params.get('thread'),version=params.get('version');
      if(!globalThis.FlowMemory.validId(thread)||!agentId(version))bad();
      const [read]=await readDecisionChanges(ctx.db,{company:ctx.company,id,scope:scoped(ctx,id),apps:ctx.apps,
        ref:{id:thread,version:Number(version)}});
      if(!read)agentMissing();
      return agentReply(read.result);
    }
    if(!ctx.service?.actions.includes('project.context.read'))denied();
    const proposal=/^projects\/(\d+)\/correction-preview$/.exec(route);
    if(body&&proposal){
      const id=proposal[1];
      if(!ctx.service.actions.includes(candidateAction)||!projectHistoryPolicy(ctx.env,ctx.company).corrections)denied();
      if(!agentId(id)||!ctx.service.demandIds.includes(id))agentMissing();
      const page=options(params,['page']),visible=sharedProjects(ctx.company,{},ctx.service);
      return agentReply(await correctionCandidates(ctx,id,body,page,visible,{
        invalid:()=>agentFail(422,'请核对订正来源、回执和完整的普通实验口径'),fail:agentFail,missing:agentMissing}));
    }
    const index=/^projects\/(\d+)\/(lineage|handover|citations|impact|references|reference-checks)$/.exec(route);
    if(!body&&index){
      const [,id,view]=index,grants=ctx.service.actions;
      if(!grants.includes(view==='references'?'project.references.read':'project.lineage.read'))denied();
      if(view==='handover'&&!['project.memory.read','project.handover.read'].every(a=>grants.includes(a)))denied();
      if(view==='citations'&&!['project.memory.read','project.materials.read'].every(a=>grants.includes(a)))denied();
      const impact=view==='impact',checks=view==='reference-checks';
      if(checks&&!grants.includes('project.handover.read'))denied();
      if((impact||checks)&&!['project.impact.read','project.memory.read','project.memory.lookup','project.materials.read'].every(a=>grants.includes(a)))denied();
      const page=options(params,impact?['page','thread','version']:checks?['page','revision']:['page']);
      if(page>100000||impact&&(!globalThis.FlowMemory.validId(params.get('thread'))||!agentId(params.get('version'))))bad();
      // A known version may need tracing after project close. Only this
      // pointer-only route can start from a finished, non-archived project.
      // Context, drafts, report content and ordinary lookups stay closed.
      if(!agentId(id)||!ctx.service.demandIds.includes(id))agentMissing();
      const fields=view==='references'?',d.payload':'';
      const base=impact?sharedProjects(ctx.company,{},ctx.service):scoped(ctx,id);
      const [record]=impact?await query(ctx,base.cte+' SELECT version FROM visible WHERE project=?',[...base.keys,id]):
        await query(ctx,`SELECT d.record_version version${fields} ${base.sql}`,base.args);
      if(!record)agentMissing();
      const result=view==='references'?agentReportReferences(JSON.parse(record.payload),page):
        await agentProjectHistory(ctx,id,view,record,page,agentConflict,{params,missing:agentMissing,invalid:bad});
      return agentReply({schemaVersion:1,company:ctx.company,demandId:id,demandVersion:record.version,...result});
    }
    const doc=/^projects\/(\d+)\/material-receipts$/.exec(route);
    if(body&&doc){
      options(params,[]);
      return submitMaterial(ctx,doc[1],body,{agentFail,agentConflict,agentReply,agentDigest,scoped,projectRecord,materials,
        policy:projectHistoryPolicy(ctx.env,ctx.company)});
    }
    if(body&&route==='analysis-results'){
      options(params,[]);
      return submit(ctx,body);
    }
    if(!body&&route==='projects'&&params.get('view')==='review-brief')return readSharedReviewMaterials(ctx,null,params);
    if(!body&&route==='projects')return list(ctx,params);
    const directory=/^projects\/(\d+)\/decisions$/.exec(route);
    if(!body&&directory)return decisions(ctx,directory[1],params);
    const ref=/^projects\/(\d+)\/memory$/.exec(route);
    if(!body&&ref)return lookup(ctx,ref[1],params);
    const match=/^projects\/(\d+)\/context$/.exec(route);
    if(!body&&match){options(params,[]);return agentReply(await context(ctx,match[1]));}
    agentMissing();
  }
  return {handle};
}
