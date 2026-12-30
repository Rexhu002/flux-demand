import {registerLeadPath} from './lead-paths.mjs';
import {agentDigest} from './project-revisions.mjs';
import '../dist/agent-actions.js';
import {agentSourceGuard,analysisSourceSet,analysisCaptureGuard} from './analysis-questions.mjs';
import {materialGrants} from './project-materials.mjs';
import {registerReviewCheck} from './review-checks.mjs';
import '../dist/segment-model.js';
import '../dist/agent-intent.js';
import {validateArms,workspaceApi} from './api.mjs';
import {hydrateSidDaily} from './sid-storage.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {agentProjectChannel,agentProjectActions} from './agent-projects.mjs';
import {agentMemoryChannel} from './agent-memory.mjs';
import {memoryStatusGuards} from './project-memory.mjs';

// V1 is an intent boundary. No channel gets a workspace patch, login or implicit delegation.
const agentRoot='/api/agent/v1/',agentManual='workspace';
const agentNow="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
function agentFail(status,message){throw Object.assign(new Error(message),{agentStatus:status});}
function agentMissing(){agentFail(404,'未找到可处理的需求或建议');}
function agentConflict(){agentFail(409,'需求、授权或建议已变化，请重新核对');}
function agentReply(data,status=200){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
const {agentOnly,agentCurrent,agentValues,agentApply}=globalThis.FlowAgentActions(validateArms);
const agentRef=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:@-]{1,128}$/.test(v);
const agentId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
async function agentRegistry(env){
  const inputs=JSON.parse(env.FLOWDESK_AGENT_CONNECTORS||'[]');
  const keys=new Set(),tokens=new Set(),registry=[];
  if(!Array.isArray(inputs)||inputs.length>100)throw Error();
  for(const {id,company,label,token,demandIds,actions:required=['schedule.update'],optionalActions=[],leadSource,reviewMaterials=false,decisionIndex=false,resumeIndex=false} of inputs){
    // V2.2 rejects the entire registry on an unknown required action. This one
    // opt-in extension is only for a separate context reader. Include it in
    // the *effective* grant so upgrading cannot activate a preexisting token.
    if(!Array.isArray(required)||!Array.isArray(optionalActions)||optionalActions.length&&
      (required.length!==1||required[0]!=='project.context.read'||optionalActions.length!==1||
       optionalActions[0]!=='project.attention.read'))throw Error();
    const actions=required.concat(optionalActions);
    const key=JSON.stringify([company,id]);
    if(!agentRef(id)||id===agentManual||!agentRef(company)||typeof label!=='string'||!label.trim()||label.length>50||
      typeof token!=='string'||!/^[\w.-]{32,200}$/.test(token)||tokens.has(token)||keys.has(key)||
      !actions.length||!actions.every(action=>agentKinds.includes(action)||action==='memory.propose'||agentProjectActions.includes(action))||new Set(actions).size!==actions.length||
      actions.some(a=>agentProjectActions.includes(a))&&!actions.includes('project.context.read')||
      !Array.isArray(demandIds)||!demandIds.length||!demandIds.every(agentId)||new Set(demandIds).size!==demandIds.length)throw Error();
    keys.add(key);tokens.add(token);
    // Older registries ignore this opt-in field. Bind it to the effective
    // permissions before fingerprinting so previous consent never grants it.
    if(typeof reviewMaterials!=='boolean')throw Error();
    if(reviewMaterials){
      const needed=['project.context.read','project.memory.read','project.review.read'];
      const allowed=[...needed,'project.analysis.read','project.memory.lookup'];
      if(!needed.every(k=>actions.includes(k))||actions.some(k=>!allowed.includes(k)))throw Error();
      actions.push('project.review.materials');
    }
    // An exact lookup never grants discovery. The opt-in participates in
    // the fingerprint and is ignored by deployments predating this reader.
    if(typeof decisionIndex!=='boolean')throw Error();
    if(decisionIndex){
      if(!['project.memory.read','project.memory.lookup'].every(k=>actions.includes(k)))throw Error();
      actions.push('project.decisions.read');
    }
    // Discovering open work and reviewed hypotheses is a separate grant.
    // The previous decision reader must not silently gain this capability.
    if(typeof resumeIndex!=='boolean'||resumeIndex&&!decisionIndex)throw Error();
    if(resumeIndex)actions.push('project.resume.read');
    const digest=await agentDigest(token);
    const scope=[key,digest,[...demandIds].sort()];
    if(actions.length!==1||actions[0]!=='schedule.update')scope.push([...actions].sort());
    const app={id,company,label,demandIds,actions,digest,fingerprint:await agentDigest(scope)};
    // Source descriptions grant no actions. A metadata edit affects evidence
    // comparisons, not consent for this app's existing project permissions.
    if(leadSource!==undefined&&actions.includes('analysis.submit'))
      app.leadSource=await registerLeadPath(leadSource,company,id,agentDigest);
    registry.push(app);
  }
  return registry;
}
export async function agentSources(db,env,company){
  const apps=(await agentRegistry(env)).filter(a=>a.company===company);
  if(!apps.length)return [];
  const {results}=await db.prepare('SELECT * FROM agent_connectors WHERE company=?').bind(company).all();
  for(const app of apps){
    const row=results.find(r=>r.connector===app.id);
    app.enabled=!!row?.enabled&&app.fingerprint===row.fingerprint;
    app.generation=row?.generation||'';
  }
  await registerReviewCheck(env,company,apps,agentDigest);
  return apps;
}
async function agentSettings(db,company,actor,apps,body){
  if(!actor.workAssistant)agentFail(403,'仅超级管理员可管理接入');
  if(body){
    agentOnly(body,['connector','enabled','generation']);
    const app=apps.find(a=>a.id===body.connector);
    if(!app||typeof body.enabled!=='boolean'||body.generation!==app.generation)agentConflict();
    const guard=agentAuthGuard(company,actor.entitlement);
    const [result]=await db.batch([db.prepare(`INSERT INTO agent_connectors
      (company,connector,fingerprint,enabled,generation,changed_at,changed_by)
      SELECT ?,?,?,?,?,?,? WHERE 1${guard.sql}
      ON CONFLICT(company,connector) DO UPDATE SET fingerprint=excluded.fingerprint,enabled=excluded.enabled,
      generation=excluded.generation,changed_at=excluded.changed_at,changed_by=excluded.changed_by
      WHERE agent_connectors.generation=?`).bind(company,app.id,app.fingerprint,Number(body.enabled),crypto.randomUUID(),
      new Date().toISOString(),visibilityPrincipal(actor),...guard.args,body.generation)]);
    if(!result.meta.changes)agentConflict();
    return agentReply({ok:true});
  }
  // Material receipts use the same grant columns as analysis, with their
  // own opt-in provider list. Only the time of receipt enters this view.
  const grants=actor.historyPolicy?.materials?materialGrants(apps):[];
  const {results}=await db.prepare(`SELECT connector,max(created_at) last FROM (
    SELECT connector,created_at FROM agent_suggestions WHERE company=?
    UNION ALL SELECT connector,received_at FROM project_inbox WHERE company=?
    UNION ALL SELECT connector,received_at FROM project_analysis WHERE company=?
    UNION ALL SELECT p.connector,p.received_at FROM project_materials p WHERE p.company=? AND ${analysisSourceSet}
    ) GROUP BY connector`).bind(company,company,company,company,JSON.stringify(grants),company).all();
  return agentReply({connectors:apps.map(({id,label,enabled,generation,demandIds,actions})=>({id,label,enabled,generation,demandIds,actions,
    lastReceived:results.find(r=>r.connector===id)?.last||null}))});
}
function agentAuthGuard(company,entitlement){
  return entitlement?{sql:` AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)`,
    args:[company,entitlement.revision,entitlement.expiresAt,entitlement.expiresAt]}:{sql:'',args:[]};
}
const agentKinds=['schedule.update','demand.status','experiment.groups'];
export function agentReadable(ctx,id){
  const {table,where,args}=agentScope(ctx.company);
  const guard=agentAuthGuard(ctx.company,ctx.actor?.entitlement);
  return {sql:`FROM ${table} d WHERE ${where} d.collection='demands' ${id?'AND d.record_id=?':''}
    AND NOT COALESCE(json_extract(d.payload,'$.archived'),0)
    AND COALESCE(json_extract(d.payload,'$.visibility'),'')<>'private'
    AND COALESCE(json_extract(d.payload,'$.state'),'') NOT IN ('已结束','已完成','已回收')
    AND NOT EXISTS(SELECT 1 FROM demand_visibility v WHERE v.company_id=? AND
      v.demand_id=CAST(d.record_id AS INTEGER) AND v.is_private=1)${guard.sql}`,
    args:[...args,...(id?[id]:[]),ctx.company,...guard.args]};
}
const agentProjects=agentProjectChannel({agentFail,agentMissing,agentConflict,agentReply,agentSourceGuard,
  readable:agentReadable,agentDigest,agentId});
// Reuse the authorized reader and fence both receipts at the instant of
// saving. A receipt identifies evidence. It never grants access to it.
export async function readDraftLeadPair(db,{company,actor,env},id,receipts,range){
  let apps;
  try{apps=await agentSources(db,env,company);}catch{return null;}
  const ctx={db,company,actor,env,apps};
  const params=new URLSearchParams({view:'lead-comparison',demandId:String(id),receipts:receipts.join(','),...range});
  const response=await agentProjects.handle(ctx,'analysis-results',undefined,params);
  const comparison=await response.json();
  if(!comparison.original||comparison.sources.length!==2||
    comparison.sources.some((s,i)=>s.receipt!==receipts[i]))return null;
  const guard=agentReadable(ctx,String(id));
  for(const receipt of receipts){
    const pin=analysisCaptureGuard(ctx.apps,company,id,comparison.segment,receipt);
    guard.sql+=pin.sql;
    guard.args.push(...pin.args);
  }
  return {comparison,guard:{sql:' AND EXISTS(SELECT 1 '+guard.sql+')',args:guard.args}};
}

const agentMemory=agentMemoryChannel({agentOnly,agentFail,agentMissing,agentConflict,agentReply,readable:agentReadable,
  agentSourceGuard,agentEvidence,agentDigest,agentRef,agentId,agentNow});
function agentScope(company){
  return company==='default'?{table:'workspace_records',where:'',args:[]}:
    {table:'company_records',where:'d.company_id=? AND ',args:[company]};
}
function agentAllowed(ctx,row){
  if(!row||row.archived||row.visibility==='private')return false;
  if(ctx.service)return ctx.service.demandIds.includes(String(row.id));
  return !!ctx.actor.managementRole||globalThis.FlowTeam.allows(ctx.entries,ctx.company,row,'delivery.progress.update');
}
function agentPermissions(ctx){
  return ctx.service?ctx.service.actions:ctx.actor.managementRole?agentKinds:['schedule.update'];
}
async function agentTarget(ctx,id,action){
  if(!agentId(id)||!agentPermissions(ctx).includes(action))agentMissing();
  const {table,where,args}=agentScope(ctx.company);
  const {results:[record]}=await ctx.db.prepare(`SELECT payload,record_version FROM ${table} d WHERE ${where}
    d.collection='demands' AND d.record_id=? AND NOT EXISTS(SELECT 1 FROM demand_visibility
      WHERE company_id=? AND demand_id=? AND is_private=1)`).bind(...args,id,ctx.company,id).all();
  const row=record&&JSON.parse(record.payload);
  if(!agentAllowed(ctx,row))agentMissing();
  if(!ctx.service&&!ctx.actor.managementRole){
    const grants=ctx.entries.filter(e=>globalThis.FlowTeam.allows([e],ctx.company,row,'delivery.progress.update'));
    ctx.actor.entitlement={revision:grants[0].accessRevision,expiresAt:grants.some(e=>e.expiresAt==null)?null:Math.max(...grants.map(e=>Date.parse(e.expiresAt)))};
  }
  if(action==='experiment.groups')await hydrateSidDaily(ctx.db,ctx.company,[row]);
  return {row,version:record.record_version,current:agentCurrent(row,action)};
}
function agentAppFor(ctx,s){
  return ctx.apps.find(a=>a.id===s.connector&&a.enabled&&a.generation===s.generation&&a.demandIds.includes(s.demand_id));
}
function agentView(ctx,s,target){
  let status=s.state;
  if(status==='pending'){
    if(Date.parse(s.expires_at)<=Date.now())status='expired';
    else if(s.connector!==agentManual&&!agentAppFor(ctx,s))status='revoked';
    else if(target.version!==s.demand_version)status='stale';
  }
  const receipt={id:s.id,status,version:s.version,expiresAt:s.expires_at,decidedAt:s.decided_at,resultVersion:s.result_version};
  if(ctx.service)return receipt;
  return {...receipt,demandId:s.demand_id,title:target.row.title,demandVersion:s.demand_version,currentVersion:target.version,
    source:JSON.parse(s.source),label:s.label,createdAt:s.created_at,action:s.action,effects:s.action==='experiment.groups'?['new_segment','data_refresh']:s.action==='demand.status'?['status_change']:[],confirmVia:['workspace'],
    before:JSON.parse(s.original),values:JSON.parse(s.proposed),current:target.current,history:JSON.parse(s.history),
    decidedBy:s.decided_by?JSON.parse(s.decided_by)[1]:null};
}
const agentNoEvidence={sql:'',args:[]};
function agentNoteConflict(){agentFail(409,'状态依据已变化，请核对最新手记。未修改需求。');}
async function agentCheckNotes(ctx,entries){
  const pending=entries.filter(({view})=>view.source?.memory&&['pending','stale'].includes(view.status));
  const refs=pending.map(({row,stage,view})=>({row,stage:stage??(row.segmentHistory?.length||0)+1,
    reference:{...view.source.memory,status:(view.history[0]?.values||view.values).state}}));
  const guards=await memoryStatusGuards(ctx.db,ctx.company,refs);
  pending.forEach(({view},i)=>{view.memoryStatus=guards[i]?'current':'changed';});
  return guards[0]||agentNoEvidence;
}
async function agentGet(ctx,id){
  const {results:[s]}=await ctx.db.prepare('SELECT * FROM agent_suggestions WHERE company=? AND id=?').bind(ctx.company,id).all();
  if(!s||ctx.service&&(s.connector!==ctx.service.id||s.generation!==ctx.service.generation))agentMissing();
  const target=await agentTarget(ctx,s.demand_id,s.action);
  const view=agentView(ctx,s,target);
  const note=await agentCheckNotes(ctx,[{row:target.row,view}]);
  return {s,target,view,note};
}
async function agentList(ctx,params){
  const filter=params.get('demandId');
  if(filter&&!agentId(filter))agentMissing();
  const {table,where,args}=agentScope(ctx.company),history=params.get('view')==='history';
  // Locate the receipt for a logged transition without scanning pages in the
  // browser. This can only narrow an already-authorized history request.
  const times=params.has('statusAt')?params.get('statusAt').split(','):null;
  if(times){
    if(!ctx.actor.managementRole)agentFail(403,'仅管理员可读取状态确认记录');
    if(!history||!filter||['view','statusAt','demandId'].some(k=>params.getAll(k).length!==1)||
      times.length>20||new Set(times).size!==times.length||times.some(t=>
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t)||!Number.isFinite(Date.parse(t))||new Date(t).toISOString()!==t))
      agentFail(400,'请提供单个需求和至多 20 个不同的确认时间');
  }
  const page=Number(params.get('page')||1);
  if(!Number.isSafeInteger(page)||page<1||page>100000)agentFail(400,'页码无效');
  // Authorize each candidate project once. Count badges without loading proposal
  // histories, demand payloads or SID observations. Fetch only the visible page.
  const pending=`s.state='pending' AND s.expires_at>${agentNow} AND
    (s.connector='workspace' OR EXISTS(SELECT 1 FROM json_each(?) a
      WHERE a.value=json_array(s.connector,s.generation)))`;
  const clause=`FROM agent_suggestions s JOIN ${table} d ON ${where} d.collection='demands' AND d.record_id=s.demand_id
    WHERE s.company=? ${ctx.actor.managementRole?'':"AND s.action='schedule.update'"} ${filter?'AND s.demand_id=?':''} AND ${history?'NOT':''} (${pending})
    ${times?"AND s.action='demand.status' AND s.state='approved' AND s.decided_at IN (SELECT value FROM json_each(?))":''}
    AND NOT coalesce(json_extract(d.payload,'$.archived'),0)
    AND coalesce(json_extract(d.payload,'$.visibility'),'')<>'private'
    AND NOT EXISTS(SELECT 1 FROM demand_visibility WHERE company_id=s.company AND demand_id=CAST(s.demand_id AS INTEGER) AND is_private=1)`;
  const active=JSON.stringify(ctx.apps.filter(a=>a.enabled).map(a=>[a.id,a.generation]));
  const bind=[...args,ctx.company,...(filter?[filter]:[]),active,...(times?[JSON.stringify(times)]:[])];
  // Use the same authorized rows as the inbox. No values, message content,
  // source IDs or mutable project payloads are exposed in the topic counts.
  const topics=params.get('view')==='counts'&&params.get('topics')==='1'&&ctx.actor.managementRole?{}:null;
  const categories=topics?",sum(s.action='demand.status') status_count,sum(s.action='experiment.groups') grouping_count,"+
    " sum(s.demand_version<>d.record_version) changed,max(s.created_at) newest,sum(s.version) updates":'';
  const {results}=await ctx.db.prepare(`SELECT s.demand_id,json_extract(d.payload,'$.state') state,
    json_extract(d.payload,'$.workstreamId') workstreamId,json_extract(d.payload,'$.cat') cat,count(*) n${categories}
    ${clause} GROUP BY s.demand_id`).bind(...bind).all();
  const items=[],counts={};let count=0;
  for(const r of results){
    if(!agentAllowed(ctx,{...r,id:Number(r.demand_id)}))continue;
    counts[r.demand_id]=r.n;count+=r.n;
    if(topics)topics[r.demand_id]={status:r.status_count,groups:r.grouping_count,
      schedule:r.n-r.status_count-r.grouping_count,stale:r.changed,newest:r.newest,updates:r.updates};
  }
  if(params.get('view')!=='counts'&&count>(page-1)*20){
    const sources=[];
    const {results:visible}=await ctx.db.prepare(`SELECT s.*,d.record_version,
      json_extract(d.payload,'$.title') title,json_extract(d.payload,'$.state') state_now,
      json_extract(d.payload,'$.workstreamId') workstream,json_extract(d.payload,'$.cat') cat,
      json_extract(d.payload,'$.planStart') start,json_extract(d.payload,'$.planEnd') end,
      CASE WHEN json_extract(s.source,'$.memory.id') IS NOT NULL THEN COALESCE(json_array_length(d.payload,'$.segmentHistory'),0)+1 END stage,
      CASE WHEN s.action<>'schedule.update' AND d.record_version<>s.demand_version THEN d.payload END changed
      ${clause} AND s.demand_id IN (SELECT value FROM json_each(?))
      ORDER BY s.created_at DESC,s.id LIMIT 20 OFFSET ?`)
      .bind(...bind,JSON.stringify(Object.keys(counts)),(page-1)*20).all();
    for(const s of visible){
      const row={id:Number(s.demand_id),state:s.state_now,workstreamId:s.workstream,cat:s.cat,title:s.title};
      const changed=s.changed&&JSON.parse(s.changed);
      const current=s.action==='schedule.update'?{planStart:s.start||'',planEnd:s.end||''}:
        changed?agentCurrent(changed,s.action):JSON.parse(s.original);
      if(agentAllowed(ctx,row)){
        const view=agentView(ctx,s,{row,version:s.record_version,current});
        items.push(view);
        if(view.source.memory)sources.push({row:changed||row,stage:s.stage,view});
      }
    }
    await agentCheckNotes(ctx,sources);
  }
  if(topics)await agentMemory.counts(ctx,topics,filter,!!filter&&params.get('origins')==='1');
  return agentReply({items,count,counts,page,...(topics?{topics}:{})});
}

function agentEvidence(body,ctx){
  if(!ctx.service){
    if(body.source!==undefined)agentFail(422,'工作台来源由登录身份生成');
    const source={kind:'workspace',authorRef:ctx.actor.subject};
    if(body.memory!==undefined){
      agentOnly(body.memory,['id','version']);
      const {id,version}=body.memory;
      if(body.action!=='demand.status'||!ctx.actor.managementRole||!globalThis.FlowMemory.validId(id)||
         !Number.isSafeInteger(version)||version<1)agentFail(422,'状态手记引用无效');
      source.memory={id,version};
    }
    return source;
  }
  const source=body.source;
  agentOnly(source,['kind','conversationRef','messageRef','authorRef','occurredAt','timezone']);
  if(!['message','agent','system'].includes(source.kind)||!agentRef(source.authorRef)||
    ['messageRef','conversationRef'].some(k=>(source.kind==='message'||source[k]!==undefined)&&!agentRef(source[k]))||
    typeof source.occurredAt!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(source.occurredAt)||!Number.isFinite(Date.parse(source.occurredAt))||
    (source.timezone!==undefined&&(typeof source.timezone!=='string'||!/^[\w+/-]{1,64}$/.test(source.timezone))))
    agentFail(422,'来源引用或时间无效');
  return Object.fromEntries(Object.entries(source).sort());
}
async function agentCreate(ctx,body){
  agentOnly(body,['schemaVersion','target','eventId','source','evidenceType','action','values',...(ctx.service?[]:['memory'])]);
  agentOnly(body.target,['demandId']);
  const action=body.action;
  if(body.schemaVersion!==1||!agentKinds.includes(action)||!agentRef(body.eventId)||
    body.evidenceType!==(action==='schedule.update'?'plan':'statement'))agentFail(422,'请按 v1 协议提交明确的变更类型与依据');
  if(!agentPermissions(ctx).includes(action))agentFail(403,'当前来源或账号未获此项权限');
  const {db,company,service,actor}=ctx,id=body.target.demandId,target=await agentTarget(ctx,id,action);
  if(action!=='demand.status'&&['已结束','已回收','已完成'].includes(target.row.state))agentMissing();
  const values=agentValues(body.values,action),source=agentEvidence(body,ctx);
  const key=await agentDigest([service?'':visibilityPrincipal(actor),body.eventId]);
  const hash=await agentDigest(action==='schedule.update'?[id,values,source]:[id,values,source,action]),connector=service?.id||agentManual;
  const existing=async()=>{
    const {results:[s]}=await db.prepare('SELECT id,input_hash FROM agent_suggestions WHERE company=? AND connector=? AND event_key=?')
      .bind(company,connector,key).all();
    if(!s)return null;
    if(s.input_hash!==hash)agentFail(409,'同一事件不能重复提交不同内容');
    return agentReply((await agentGet(ctx,s.id)).view);
  };
  const prior=await existing();
  if(prior)return prior;
  let evidence=agentNoEvidence;
  if(source.memory){
    const owner=visibilityPrincipal(actor);
    if(!owner)agentMissing();
    const [note]=await memoryStatusGuards(db,company,[{row:target.row,stage:(target.row.segmentHistory?.length||0)+1,
      reference:{...source.memory,status:values.state}}],owner);
    if(!note)agentNoteConflict();
    evidence={sql:note.sql+` AND NOT EXISTS(SELECT 1 FROM agent_suggestions p WHERE p.company=?
        AND p.demand_id=? AND p.connector='workspace' AND p.action='demand.status' AND p.state='pending'
        AND p.expires_at>${agentNow} AND json_extract(p.source,'$.memory.id')=? AND json_extract(p.source,'$.memory.version')=?)`,
      args:[...note.args,company,id,source.memory.id,source.memory.version]};
  }
  const now=Date.now(),occurred=service?Date.parse(source.occurredAt):now;
  if(occurred>now+300000||occurred<=now-86400000)agentFail(410,'来源消息已过期或时间异常');
  agentApply(target.row,action,values,new Date(now).toISOString());
  const guard=agentSourceGuard(company,service),auth=agentAuthGuard(company,actor?.entitlement);
  const {table,where,args}=agentScope(company),suggestion=crypto.randomUUID();
  const [result]=await db.batch([db.prepare(`INSERT INTO agent_suggestions
    (company,id,connector,generation,label,event_key,input_hash,source,demand_id,demand_version,original,proposed,created_at,expires_at,action)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM ${table} d WHERE ${where} d.collection='demands' AND d.record_id=? AND d.record_version=?
    ${guard.sql}${auth.sql}${evidence.sql} ON CONFLICT(company,connector,event_key) DO NOTHING`)
    .bind(company,suggestion,connector,service?.generation||'',service?.label||'工作台',key,hash,JSON.stringify(source),id,
      target.version,JSON.stringify(target.current),JSON.stringify(values),new Date(now).toISOString(),
      new Date(Math.min(now,occurred)+86400000).toISOString(),action,...args,id,target.version,...guard.args,...auth.args,...evidence.args)]);
  if(result.meta.changes)return agentReply((await agentGet(ctx,suggestion)).view,201);
  return await existing()||agentConflict();
}
async function agentDecision(ctx,id,body,revise){
  agentOnly(body,revise?['version','values','demandVersion']:['version','decision']);
  if(!Number.isSafeInteger(body.version)||(!revise&&!['approve','reject'].includes(body.decision)))agentFail(422,'请核对建议版本和操作');
  const {company,db,actor}=ctx,{s,target,view,note}=await agentGet(ctx,id);
  const who=visibilityPrincipal(actor),at=new Date().toISOString();
  if(view.version!==body.version)agentConflict();
  const replay=v=>!revise&&v.s.decided_by===who&&v.s.state===(body.decision==='approve'?'approved':'rejected')&&v.s.version===body.version;
  if(replay({s}))return agentReply(view);
  if(view.status==='expired')agentFail(410,'建议已过期，请重新提出');
  if(!['pending','stale'].includes(view.status))agentConflict();
  if(view.memoryStatus==='changed'&&body.decision!=='reject')agentNoteConflict();
  const app=agentSourceGuard(company,agentAppFor(ctx,s)),auth=agentAuthGuard(company,actor.entitlement);
  const evidence=body.decision==='reject'?agentNoEvidence:note;
  const guard=`company=? AND id=? AND state='pending' AND version=? AND expires_at>${agentNow}${app.sql}${evidence.sql}`;
  const params=[company,id,body.version,...app.args,...evidence.args];
  let changed;
  if(revise||body.decision==='reject'){
    const {table,where,args}=agentScope(company);
    const clause=`WHERE ${guard}${auth.sql} AND EXISTS(SELECT 1 FROM ${table} d WHERE ${where}
      d.collection='demands' AND d.record_id=? AND d.record_version=?)`;
    const bindings=[...params,...auth.args,...args,s.demand_id,target.version];
    let statement;
    if(revise){
      if(body.demandVersion!==target.version)agentConflict();
      if(view.history.length>=12)agentFail(422,'建议调整次数已达上限，请重新提出');
      const values=agentValues(body.values,s.action);
      if(s.action!=='demand.status'&&['已结束','已回收','已完成'].includes(target.row.state))agentMissing();
      agentApply(target.row,s.action,values,at);
      const history=[...view.history,{at,by:actor.subject,version:s.version,before:view.before,values:view.values}];
      statement=db.prepare(`UPDATE agent_suggestions SET version=version+1,original=?,proposed=?,demand_version=?,history=? ${clause}`)
        .bind(JSON.stringify(target.current),JSON.stringify(values),target.version,JSON.stringify(history),...bindings);
    }else{
      statement=db.prepare(`UPDATE agent_suggestions SET state='rejected',decided_at=?,decided_by=? ${clause}`).bind(at,who,...bindings);
    }
    changed=(await db.batch([statement]))[0].meta.changes;
  }else{
    if(view.status!=='pending'||JSON.stringify(target.current)!==s.original)agentConflict();
    const row=target.row,values=agentValues(view.values,s.action);
    if(s.action!=='experiment.groups')await hydrateSidDaily(db,company,[row]);
    const record=agentApply(row,s.action,values,at,actor,s.label);
    // Only this internal actor carries the transactional predicate; the caller cannot supply SQL or a patch.
    const agentDecision={id,sql:` AND EXISTS(SELECT 1 FROM agent_suggestions WHERE ${guard})`,args:params,
      receipt:(version,write)=>db.prepare(`UPDATE agent_suggestions SET state='approved',decided_at=?,decided_by=?,result_version=?
        WHERE company=? AND id=? AND EXISTS (${write.guardSql})`).bind(at,who,version,company,id,...write.guardArgs)};
    const patch={revision:0,demandVersion:target.version,changes:[{c:'demands',k:s.demand_id,v:record}]};
    const result=await workspaceApi(new Request('https://workspace.local/api/workspace?company='+encodeURIComponent(company),
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)}),db,'',
      {...actor,operation:actor.managementRole?'edit':'delivery',agentDecision});
    if(!result.ok&&result.status!==409)return result;
    changed=result.ok;
  }
  const latest=await agentGet(ctx,id);
  if(!changed&&!replay(latest))agentConflict();
  return agentReply(latest.view);
}
export async function agentApi(request,db,env,account=null){
  try{
    const url=new URL(request.url),route=url.pathname.slice(agentRoot.length);
    const company=url.searchParams.get('company')||'default',post=request.method==='POST';
    if(!agentRef(company)||!url.pathname.startsWith(agentRoot))agentMissing();
    if(!post&&request.method!=='GET')agentFail(405,'操作不支持');
    if(request.headers.get('sec-fetch-site')==='cross-site')agentFail(403,'不接受跨站请求');
    let apps;
    try{apps=await agentSources(db,env,company);}
    catch{
      if(!account||route==='connectors')agentFail(503,'应用登记不可用，请检查部署配置');
      apps=[]; // Disable external suggestions, keep the manual path.
    }
    const ctx={db,company,apps,env,...account};
    if(!account){
      const token=/^Bearer ([\w.-]{32,200})$/i.exec(request.headers.get('authorization')||'')?.[1];
      const digest=token&&await agentDigest(token);
      ctx.service=apps.find(a=>a.enabled&&a.digest===digest);
      if(!ctx.service)agentFail(401,'应用未授权');
    }else if(!ctx.actor.managementRole&&!ctx.entries.some(e=>e.permissions.includes('delivery.progress.update')))agentFail(403,'无排期权限');
    let body;
    if(post){
      if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))agentFail(415,'请提交 JSON');
      const text=await request.text();
      if(text.length>16384)agentFail(413,'请求过大');
      try{body=JSON.parse(text);}catch{agentFail(400,'无效的 JSON');}
      if(!body)agentFail(400,'缺少请求内容');
    }
    if(!post&&route==='capabilities'){
      const actions=agentPermissions(ctx);
      return agentReply({schemaVersion:1,actions,confirmVia:['workspace'],canDecide:!!account,
        ...(ctx.service&&actions.includes('project.analysis.read')?{
          features:{leadChecks:true,leadCheckScan:true,...(actions.includes('project.resume.read')?{checkHandoff:true}:{})}
        }:{})});
    }
    if(route==='projects'||route.startsWith('projects/')||route==='analysis-results')
      return await agentProjects.handle(ctx,route,body,url.searchParams);
    if(route==='observations'||route.startsWith('observations/'))
      return await agentMemory.handle(ctx,route,body,url.searchParams);
    if(post&&route==='suggestions')return await agentCreate(ctx,body);
    const match=/^suggestions\/([a-f0-9-]{36})(?:\/(decision|revise))?$/.exec(route);
    if(!post&&match&&!match[2])return agentReply((await agentGet(ctx,match[1])).view);
    if(!account)agentFail(403,'应用未获准执行此操作');
    if(route==='connectors')return await agentSettings(db,company,ctx.actor,apps,body);
    if(!post&&route==='suggestions')return await agentList(ctx,url.searchParams);
    if(post&&match?.[2])return await agentDecision(ctx,match[1],body,match[2]==='revise');
    agentMissing();
  }catch(error){
    return agentReply({error:error.agentStatus?error.message:'项目助理暂不可用，请核对接入配置'},error.agentStatus||503);
  }
}
