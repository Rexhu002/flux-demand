import '../dist/segment-model.js';
import '../dist/agent-intent.js';
import {validateArms,workspaceApi} from './api.mjs';
import {hydrateSidDaily} from './sid-storage.mjs';
import {visibilityPrincipal} from './visibility.mjs';

// V1 is an intent boundary. No channel gets a workspace patch, login or implicit delegation.
const agentRoot='/api/agent/v1/',agentManual='workspace';
const agentNow="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
function agentFail(status,message){throw Object.assign(new Error(message),{agentStatus:status});}
function agentMissing(){agentFail(404,'未找到可处理的需求或建议');}
function agentConflict(){agentFail(409,'需求、授权或建议已变化，请重新核对');}
function agentReply(data,status=200){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function agentOnly(value,fields){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!fields.includes(key)))
    agentFail(422,'请仅提交约定的字段');
}
const agentRef=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:@-]{1,128}$/.test(v);
const agentId=v=>typeof v==='string'&&/^[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v));
async function agentDigest(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
async function agentRegistry(env){
  const inputs=JSON.parse(env.FLOWDESK_AGENT_CONNECTORS||'[]');
  const keys=new Set(),tokens=new Set(),registry=[];
  if(!Array.isArray(inputs)||inputs.length>100)throw Error();
  for(const {id,company,label,token,demandIds,actions=['schedule.update']} of inputs){
    const key=JSON.stringify([company,id]);
    if(!agentRef(id)||id===agentManual||!agentRef(company)||typeof label!=='string'||!label.trim()||label.length>50||
      typeof token!=='string'||!/^[\w.-]{32,200}$/.test(token)||tokens.has(token)||keys.has(key)||
      !Array.isArray(actions)||!actions.length||!actions.every(action=>agentKinds.includes(action))||new Set(actions).size!==actions.length||
      !Array.isArray(demandIds)||!demandIds.length||!demandIds.every(agentId)||new Set(demandIds).size!==demandIds.length)throw Error();
    keys.add(key);tokens.add(token);
    const digest=await agentDigest(token);
    const scope=[key,digest,[...demandIds].sort()];
    if(actions.length!==1||actions[0]!=='schedule.update')scope.push([...actions].sort());
    registry.push({id,company,label,demandIds,actions,digest,fingerprint:await agentDigest(scope)});
  }
  return registry;
}
async function agentSources(db,env,company){
  const apps=(await agentRegistry(env)).filter(a=>a.company===company);
  if(!apps.length)return [];
  const {results}=await db.prepare('SELECT * FROM agent_connectors WHERE company=?').bind(company).all();
  for(const app of apps){
    const row=results.find(r=>r.connector===app.id);
    app.enabled=!!row?.enabled&&app.fingerprint===row.fingerprint;
    app.generation=row?.generation||'';
  }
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
  const {results}=await db.prepare('SELECT connector,max(created_at) last FROM agent_suggestions WHERE company=? GROUP BY connector').bind(company).all();
  return agentReply({connectors:apps.map(({id,label,enabled,generation,demandIds,actions})=>({id,label,enabled,generation,demandIds,actions,
    lastReceived:results.find(r=>r.connector===id)?.last||null}))});
}
function agentAuthGuard(company,entitlement){
  return entitlement?{sql:` AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)`,
    args:[company,entitlement.revision,entitlement.expiresAt,entitlement.expiresAt]}:{sql:'',args:[]};
}
function agentSourceGuard(company,app){
  return app?{sql:' AND EXISTS(SELECT 1 FROM agent_connectors WHERE company=? AND connector=? AND generation=? AND enabled=1 AND fingerprint=?)',
    args:[company,app.id,app.generation,app.fingerprint]}:{sql:'',args:[]};
}
const agentKinds=['schedule.update','demand.status','experiment.groups'];
const agentDay=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
function agentCurrent(row,action){
  if(action==='demand.status'){
    const linked=row.state==='实验中'||row.trackedExperiment||row.experimentArms?.length||row.segmentHistory?.length||
      ['experimentId','launchDate','expStart','expStartMode','sidStart','armDraftStart','expEnd','primaryMetric','unit','control','treatment','guardrail','collected','source','conclusion','sid'].some(k=>row[k]!=null&&row[k]!=='')||
      row.dailyMeasurements?.length||row.metricGroups?.length;
    return {state:row.state,linked:!!linked,externalEnd:row.externalEnd||'',expEnd:row.expEnd||''};
  }
  if(action==='experiment.groups')return {segment:(row.segmentHistory?.length||0)+1,effectiveDate:row.sidStart||'',
    arms:(row.experimentArms||[]).map(({name,sid,share,role})=>({name,sid,share:share??null,role}))};
  return {planStart:row.planStart||'',planEnd:row.planEnd||''};
}
function agentValues(values,action){
  if(action==='demand.status'){
    agentOnly(values,['state','externalEnd']);
    if(!globalThis.FlowProjectStates.includes(values.state)||values.externalEnd!==undefined&&
      (values.state!=='已结束'||!agentDay(values.externalEnd)))agentFail(422,'请检查需求状态和外部取数截止日');
    return {state:values.state,...(values.externalEnd?{externalEnd:values.externalEnd}:{})};
  }
  if(action==='experiment.groups'){
    agentOnly(values,['segment','effectiveDate','changes','reason']);
    const {segment,effectiveDate,changes,reason=''}=values;
    if(!Number.isSafeInteger(segment)||segment<1||!agentDay(effectiveDate)||!Array.isArray(changes)||!changes.length||
      changes.length>50||typeof reason!=='string'||reason.length>200)agentFail(422,'请检查段号、生效日、调整分组和原因');
    const seen=new Set();
    return {segment,effectiveDate,changes:changes.map(change=>{
      agentOnly(change,['name','sid','share']);
      const {name,sid,share}=change;
      if(typeof name!=='string'||!name.trim()||seen.has(name)||name.length>80||
        sid===undefined&&share===undefined||sid!==undefined&&(typeof sid!=='string'||sid.length>240||sid.split(/[,，、]/).some(x=>!x.trim()||/\s/.test(x.trim())))||
        share!==undefined&&(!Number.isFinite(share)||share<0||share>100))agentFail(422,'请核对组名、SID 和计划流量百分比，不能重复填写同一组');
      seen.add(name);
      return {name,...(sid===undefined?{}:{sid:sid.split(/[,，、]/).map(x=>x.trim()).join(',')}),...(share===undefined?{}:{share})};
    }),reason:reason.trim()};
  }
  agentOnly(values,['planStart','planEnd']);
  const {planStart,planEnd}=values;
  if(![planStart,planEnd].every(agentDay)||planStart>planEnd)agentFail(422,'请检查研发起止日，结束日不能早于开始日');
  return {planStart,planEnd};
}
// Preview and confirmation use the identical transition on the server's own snapshot.
function agentApply(row,action,values,at,actor=null,label=''){
  const before=agentCurrent(row,action),who=actor?.subject;
  let update=values,text;
  if(action==='experiment.groups'){
    if(values.segment!==before.segment)agentFail(409,'实验段已变化，请按当前段重新提出建议');
    if(!before.arms.length)agentFail(422,'请先在实验配置中设置对照组和实验组');
    if(actor&&!values.reason)agentFail(422,'请先补充本次调整原因');
    const arms=row.experimentArms.map(a=>({...a}));
    const effects=[];
    for(const change of values.changes){
      const matches=arms.filter(a=>a.name===change.name);
      if(matches.length!==1)agentFail(422,'未匹配到唯一的实验分组，请核对组名');
      const arm=matches[0];
      const key=sid=>JSON.stringify(sid.split(/[,，、]/).map(x=>x.trim()).sort());
      if(change.sid&&key(arm.sid)!==key(change.sid)){arm.sid=change.sid;effects.push('SID');}
      if(change.share!==undefined&&change.share!==arm.share){arm.share=change.share;effects.push('计划流量');}
    }
    if(!effects.length)agentFail(422,'SID 与计划流量没有变化');
    try{
      validateArms(arms);
      const today=new Date(Date.parse(at)+8*3600000).toISOString().slice(0,10);
      const next=globalThis.FlowSegmentModel.switchSegment(row,{arms,sid:arms.find(a=>a.role==='treatment').sid,original:row.sid||'',
        start:values.effectiveDate,reason:values.reason||'待补充'},at,today);
      const log=next.logs.at(-1);
      log.actor=who;log.text='确认'+[...new Set(effects)].join('与')+'调整（'+label+'） '+log.text;
      return next;
    }catch(error){agentFail(422,error.message);}
  }
  if(action==='demand.status'){
    if(before.state===values.state)agentFail(422,'需求状态没有变化');
    if(values.state==='已结束'&&before.linked){
      if(actor&&!values.externalEnd)agentFail(422,'请确认外部取数截止日');
      if(values.externalEnd&&before.expEnd&&values.externalEnd>before.expEnd)agentFail(422,'外部取数截止日不能晚于观察结束日');
    }else if(values.externalEnd)agentFail(422,'该状态不需要设置外部取数截止日');
    if(before.state==='已结束')update={...values,externalEnd:undefined};
    text='确认需求状态（'+label+'） '+before.state+' → '+values.state+(values.externalEnd?'，外部取数截至 '+values.externalEnd:'');
  }else{
    if(JSON.stringify(before)===JSON.stringify(values))agentFail(422,'与当前研发排期相同，无需调整');
    text='确认研发排期建议（'+label+'） '+values.planStart+' 至 '+values.planEnd;
  }
  return {...row,...update,updated:at,logs:[...row.logs,{at,actor:who,text}]};
}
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
async function agentGet(ctx,id){
  const {results:[s]}=await ctx.db.prepare('SELECT * FROM agent_suggestions WHERE company=? AND id=?').bind(ctx.company,id).all();
  if(!s||ctx.service&&(s.connector!==ctx.service.id||s.generation!==ctx.service.generation))agentMissing();
  const target=await agentTarget(ctx,s.demand_id,s.action);
  return {s,target,view:agentView(ctx,s,target)};
}
async function agentList(ctx,params){
  const filter=params.get('demandId');
  if(filter&&!agentId(filter))agentMissing();
  const {table,where,args}=agentScope(ctx.company),history=params.get('view')==='history';
  const page=Number(params.get('page')||1);
  if(!Number.isSafeInteger(page)||page<1||page>100000)agentFail(400,'页码无效');
  // Authorize each candidate project once. Count badges without loading proposal
  // histories, demand payloads or SID observations. Fetch only the visible page.
  const pending=`s.state='pending' AND s.expires_at>${agentNow} AND
    (s.connector='workspace' OR EXISTS(SELECT 1 FROM json_each(?) a
      WHERE a.value=json_array(s.connector,s.generation)))`;
  const clause=`FROM agent_suggestions s JOIN ${table} d ON ${where} d.collection='demands' AND d.record_id=s.demand_id
    WHERE s.company=? ${ctx.actor.managementRole?'':"AND s.action='schedule.update'"} ${filter?'AND s.demand_id=?':''} AND ${history?'NOT':''} (${pending})
    AND NOT coalesce(json_extract(d.payload,'$.archived'),0)
    AND coalesce(json_extract(d.payload,'$.visibility'),'')<>'private'
    AND NOT EXISTS(SELECT 1 FROM demand_visibility WHERE company_id=s.company AND demand_id=CAST(s.demand_id AS INTEGER) AND is_private=1)`;
  const active=JSON.stringify(ctx.apps.filter(a=>a.enabled).map(a=>[a.id,a.generation]));
  const bind=[...args,ctx.company,...(filter?[filter]:[]),active];
  const {results}=await ctx.db.prepare(`SELECT s.demand_id,json_extract(d.payload,'$.state') state,
    json_extract(d.payload,'$.workstreamId') workstreamId,json_extract(d.payload,'$.cat') cat,count(*) n
    ${clause} GROUP BY s.demand_id`).bind(...bind).all();
  const items=[],counts={};let count=0;
  for(const r of results){
    if(!agentAllowed(ctx,{...r,id:Number(r.demand_id)}))continue;
    counts[r.demand_id]=r.n;count+=r.n;
  }
  if(params.get('view')!=='counts'&&count>(page-1)*20){
    const {results:visible}=await ctx.db.prepare(`SELECT s.*,d.record_version,
      json_extract(d.payload,'$.title') title,json_extract(d.payload,'$.state') state_now,
      json_extract(d.payload,'$.workstreamId') workstream,json_extract(d.payload,'$.cat') cat,
      json_extract(d.payload,'$.planStart') start,json_extract(d.payload,'$.planEnd') end,
      CASE WHEN s.action<>'schedule.update' AND d.record_version<>s.demand_version THEN d.payload END changed
      ${clause} AND s.demand_id IN (SELECT value FROM json_each(?))
      ORDER BY s.created_at DESC,s.id LIMIT 20 OFFSET ?`)
      .bind(...bind,JSON.stringify(Object.keys(counts)),(page-1)*20).all();
    for(const s of visible){
      const row={id:Number(s.demand_id),state:s.state_now,workstreamId:s.workstream,cat:s.cat,title:s.title};
      const current=s.action==='schedule.update'?{planStart:s.start||'',planEnd:s.end||''}:
        s.changed?agentCurrent(JSON.parse(s.changed),s.action):JSON.parse(s.original);
      if(agentAllowed(ctx,row))items.push(agentView(ctx,s,{row,version:s.record_version,current}));
    }
  }
  return agentReply({items,count,counts,page});
}

function agentEvidence(body,ctx){
  if(!ctx.service){
    if(body.source!==undefined)agentFail(422,'工作台来源由登录身份生成');
    return {kind:'workspace',authorRef:ctx.actor.subject};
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
  agentOnly(body,['schemaVersion','target','eventId','source','evidenceType','action','values']);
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
  const now=Date.now(),occurred=service?Date.parse(source.occurredAt):now;
  if(occurred>now+300000||occurred<=now-86400000)agentFail(410,'来源消息已过期或时间异常');
  agentApply(target.row,action,values,new Date(now).toISOString());
  const guard=agentSourceGuard(company,service),auth=agentAuthGuard(company,actor?.entitlement);
  const {table,where,args}=agentScope(company),suggestion=crypto.randomUUID();
  const [result]=await db.batch([db.prepare(`INSERT INTO agent_suggestions
    (company,id,connector,generation,label,event_key,input_hash,source,demand_id,demand_version,original,proposed,created_at,expires_at,action)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM ${table} d WHERE ${where} d.collection='demands' AND d.record_id=? AND d.record_version=?
    ${guard.sql}${auth.sql} ON CONFLICT(company,connector,event_key) DO NOTHING`)
    .bind(company,suggestion,connector,service?.generation||'',service?.label||'工作台',key,hash,JSON.stringify(source),id,
      target.version,JSON.stringify(target.current),JSON.stringify(values),new Date(now).toISOString(),
      new Date(Math.min(now,occurred)+86400000).toISOString(),action,...args,id,target.version,...guard.args,...auth.args)]);
  if(result.meta.changes)return agentReply((await agentGet(ctx,suggestion)).view,201);
  return await existing()||agentConflict();
}
async function agentDecision(ctx,id,body,revise){
  agentOnly(body,revise?['version','values','demandVersion']:['version','decision']);
  if(!Number.isSafeInteger(body.version)||(!revise&&!['approve','reject'].includes(body.decision)))agentFail(422,'请核对建议版本和操作');
  const {company,db,actor}=ctx,{s,target,view}=await agentGet(ctx,id);
  const who=visibilityPrincipal(actor),at=new Date().toISOString();
  if(view.version!==body.version)agentConflict();
  const replay=v=>!revise&&v.s.decided_by===who&&v.s.state===(body.decision==='approve'?'approved':'rejected')&&v.s.version===body.version;
  if(replay({s}))return agentReply(view);
  if(view.status==='expired')agentFail(410,'建议已过期，请重新提出');
  if(!['pending','stale'].includes(view.status))agentConflict();
  const app=agentSourceGuard(company,agentAppFor(ctx,s)),auth=agentAuthGuard(company,actor.entitlement);
  const guard=`company=? AND id=? AND state='pending' AND version=? AND expires_at>${agentNow}${app.sql}`;
  const params=[company,id,body.version,...app.args];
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
    const ctx={db,company,apps,...account};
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
    if(!post&&route==='capabilities')return agentReply({schemaVersion:1,actions:agentPermissions(ctx),confirmVia:['workspace'],canDecide:!!account});
    if(post&&route==='suggestions')return await agentCreate(ctx,body);
    const match=/^suggestions\/([a-f0-9-]{36})(?:\/(decision|revise))?$/.exec(route);
    if(!post&&match&&!match[2])return agentReply((await agentGet(ctx,match[1])).view);
    if(!account)agentFail(403,'应用仅可提交建议和查询本应用回执');
    if(route==='connectors')return await agentSettings(db,company,ctx.actor,apps,body);
    if(!post&&route==='suggestions')return await agentList(ctx,url.searchParams);
    if(post&&match?.[2])return await agentDecision(ctx,match[1],body,match[2]==='revise');
    agentMissing();
  }catch(error){
    return agentReply({error:error.agentStatus?error.message:'项目助理暂不可用，请核对接入配置'},error.agentStatus||503);
  }
}
