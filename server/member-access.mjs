import {workspaceRoute,workspaceContinuity} from './workspace-continuity.mjs';
import {isProjectHistoryView,projectHistoryApi,projectHistoryPolicy} from './project-history.mjs';
import {reviewEventsApi,reviewDeliveryEnabled} from './review-events.mjs';
import {projectMemoryApi,projectTurnCurrent} from './project-memory.mjs';
import {agentApi,agentSources} from './agent.mjs';
import {hydrateSidDaily} from './sid-storage.mjs';
import {experimentSourceApi} from './experiment-sources.mjs';
import {sitesDisplayName} from './identity.mjs';
import {deploymentApi} from './deployment.mjs';
import '../dist/access-policy.js';
import '../dist/demand-timeline.js';
import {visibilityPrincipal} from './visibility.mjs';
import {usageApi} from './usage.mjs';
import {auditResponse,isActivityRoute} from './activity-access.mjs';
import {companyManager,accountGrants,assignmentDirectory,teamAccessApi} from './team-access.mjs';
import {workspaceApi} from './api.mjs';
import {assistantImApi} from './assistant-im.mjs';
import {assistantAiApi} from './assistant-ai.mjs';

function accessError(status,message){return Object.assign(new Error(message),{status});}
function refuse(){throw accessError(403,'当前身份没有此项权限');}
export function siteIdentity(request,env){
  const subject=request.headers.get('oai-authenticated-user-id');
  if(!subject)return null;
  const email=request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  const owner=subject===env.FLOWDESK_OWNER_SUBJECT||!!email&&email===env.FLOWDESK_SITE_OWNER_EMAIL?.trim().toLowerCase();
  return {issuer:'sites',subject,owner,displayName:sitesDisplayName(request)};
}

async function memberCompanies(db,entries){
  const allowed=new Set(entries.map(e=>e.companyId));
  const {results}=await db.prepare('SELECT id,name,markdown,version FROM company_profiles ORDER BY name,id').all();
  if(allowed.has('default')&&!results.some(c=>c.id==='default'))results.unshift({id:'default',name:'默认公司空间'});
  return results.filter(c=>allowed.has(c.id));
}
// This role reads assigned projects directly from SQLite/D1.
// Detail reads use the same assignment predicate and return allowlisted experiment fields.
function assignedDemandScope(companyId,verified,grant){
  return {sql:`NOT COALESCE(json_extract(r.payload,'$.archived'),0)
    AND EXISTS (SELECT 1 FROM company_access_configs WHERE company_id=? AND revision=?)
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<?)
    AND NOT EXISTS (SELECT 1 FROM demand_visibility v WHERE v.company_id=? AND v.demand_id=CAST(r.record_id AS INTEGER)
      AND v.is_private=1 AND v.principal<>?)
    AND ((json_type(r.payload,'$.owners') IS NOT 'array' AND json_extract(r.payload,'$.owner')=?)
      OR EXISTS (SELECT 1 FROM json_each(r.payload,'$.owners') WHERE type='text' AND value=?)
      OR EXISTS (SELECT 1 FROM json_each(r.payload,'$.engineers') WHERE type='text' AND value=?))`,args:[companyId,grant.accessRevision,grant.expiresAt,grant.expiresAt?Date.parse(grant.expiresAt):null,
      companyId,visibilityPrincipal(verified),verified.subject,verified.subject,verified.subject]};
}
async function assignedProgressRead(db,companyId,companies,verified,grant,viewer,demandId,view,companyMetric){
  const scope=assignedDemandScope(companyId,verified,grant);
  const scoped=companyId!=='default';
  const table=scoped?'company_records':'workspace_records';
  const dates=['productDesignStart','productDesignEnd','technicalDesignStart','technicalDesignEnd','scheduleQueueDate','planStart','planEnd','pauseDate','demandEnd','launchDate','sidStart','expStart','expEnd','collected'];
  const fields=dates.map(key=>"json_extract(r.payload,'$."+key+"') AS "+key).join(',');
  const latestDay=`(SELECT max(dt) FROM (
    SELECT json_extract(value,'$.date') dt FROM json_each(r.payload,'$.dailyMeasurements')
    UNION ALL SELECT json_extract(value,'$.date') FROM json_each(CASE WHEN json_type(r.payload,'$.sidDaily')='array' THEN r.payload->'$.sidDaily' END)
    UNION ALL SELECT json_extract(d.value,'$.date') FROM workspace_sid_pages p,json_each(p.payload) d
      WHERE p.company_id=${scoped?'r.company_id':"'default'"} AND p.demand_id=r.record_id
      AND p.segment=coalesce(json_array_length(r.payload,'$.segmentHistory'),0)+1 AND json_type(r.payload,'$.sidDaily')='object'
    UNION ALL SELECT json_extract(d.value,'$.date') FROM json_each(r.payload,'$.metricGroups') g,json_each(g.value,'$.days') d
    ) WHERE dt<date('now','+8 hours') AND dt>coalesce(json_extract(r.payload,'$.launchDate'),'')
    AND CASE WHEN r.payload->>'$.expStartMode'='inherit' THEN dt<>r.payload->>'$.sidStart'
      AND dt NOT IN (SELECT value FROM json_each(r.payload,'$.priorSwitchDays'))
      ELSE dt>coalesce(json_extract(r.payload,'$.sidStart'),'') END
    AND dt>=coalesce(json_extract(r.payload,'$.expStart'),'') AND dt<=coalesce(nullif(json_extract(r.payload,'$.expEnd'),''),'9999-12-31'))`;
  const detail=demandId!==null;
  const columns=detail?'r.record_id AS id,r.payload':`CAST(r.record_id AS INTEGER) id,json_extract(r.payload,'$.title') title,
    (SELECT json_group_array(json_object('action',value->>'action','review',value->>'review','segment',value->>'segment','state',coalesce(value->>'state','open')))
      FROM json_each(r.payload,'$.reportReferences') WHERE value->>'owner'=? AND length(value->>'action')>0
        AND coalesce(value->>'state',CASE WHEN length(value->>'result')>0 THEN 'done' ELSE 'open' END)<>'done') reviews,
    json_extract(r.payload,'$.state') state,json_extract(r.payload,'$.analysisMetric') analysisMetric,json_array_length(r.payload,'$.segmentHistory') pastSegments,
    json_extract(r.payload,'$.ganttExperimentPlan.start') planA,json_extract(r.payload,'$.ganttExperimentPlan.end') planB,json_extract(r.payload,'$.ganttExperimentPlan.segment') planSegment,
    (coalesce(json_array_length(r.payload,'$.metricGroups'),0)>0 OR coalesce(json_array_length(r.payload,'$.dailyMeasurements'),0)>0
      OR (coalesce(json_array_length(r.payload,'$.sidDaily'),0)>0 OR coalesce(json_extract(r.payload,'$.sidDaily.count'),0)>0) OR coalesce(json_array_length(r.payload,'$.experimentArms'),0)>0
      OR coalesce(json_extract(r.payload,'$.experimentId'),'')<>'') hasData,${fields},${latestDay} latestDay`;
  const {results}=await db.prepare(`SELECT ${columns}
    FROM ${table} r WHERE ${scoped?'r.company_id=? AND ':''}r.collection='demands' ${detail?'AND r.record_id=?':''}
    AND ${scope.sql}
    ORDER BY id DESC`).bind(...(detail?[]:[verified.subject]),...(scoped?[companyId]:[]),...(detail?[demandId]:[]),...scope.args).all();
  if(detail){
    if(!results.length)return memberReply({error:'当前没有可查看的需求'},404);
    const row=JSON.parse(results[0].payload);
    await hydrateSidDaily(db,companyId,[row]);
    if(view==='member-timeline'){
      const reviews=(row.reportReferences||[]).filter(ref=>ref.owner===verified.subject&&ref.action).map(ref=>({
        action:ref.action,segment:ref.segment,review:ref.review,state:ref.state||(ref.result?'done':'open'),result:ref.result
      }));
      return memberReply({id:Number(demandId),timeline:globalThis.DemandTimeline.events(row),...(reviews.length?{reviews}:{})});
    }
    return memberReply({experiment:globalThis.FlowTeam.memberExperiment(row,companyMetric)});
  }
  const demands=results.map(r=>{
    const out={id:r.id,title:r.title,state:r.state};
    for(const key of [...dates,'latestDay'])if(typeof r[key]==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r[key]))out[key]=r[key];
    if(r.planSegment===(r.pastSegments||0)+1)out.ganttExperimentPlan={segment:r.planSegment,start:r.planA,end:r.planB};
    const reviews=JSON.parse(r.reviews);if(reviews.length)out.reviews=reviews;
    if(r.hasData||r.pastSegments>0||out.launchDate||out.sidStart||out.expStart||r.state==='实验中'){
      out.segment=(r.pastSegments||0)+1;
      out.analysisMetric=globalThis.FlowTeam.memberMetric(r.analysisMetric,companyMetric);
    }
    return out;
  });
  return memberReply({schemaVersion:1,revision:0,access:{viewer,preferenceOwner:visibilityPrincipal(verified),restricted:true,assignedProgress:true,companyId,companies:companies.map(({id,name})=>({id,name}))},
    records:{demands}});
}
async function memberRead(request,db,companyId,entries,companies,verified,viewer){
  const joinFilter=`r.collection IN ('demands','revenue') AND (r.collection<>'demands' OR NOT EXISTS(
    SELECT 1 FROM demand_visibility v WHERE v.company_id=? AND v.demand_id=CAST(r.record_id AS INTEGER) AND v.is_private=1 AND v.principal<>?))`;
  const visibilityArgs=[companyId,visibilityPrincipal(verified)];
  const query=companyId==='default'?
    db.prepare(`SELECT COALESCE(h.revision,0) revision,r.collection,r.payload,r.record_version FROM (SELECT 1 AS id) s
      LEFT JOIN workspace_head h ON s.id=h.id LEFT JOIN workspace_records r ON ${joinFilter}`).bind(...visibilityArgs):
    db.prepare(`SELECT c.revision,r.collection,r.payload,r.record_version FROM company_profiles c
      LEFT JOIN company_records r ON c.id=r.company_id AND ${joinFilter} WHERE c.id=?`).bind(...visibilityArgs,companyId);
  const {results}=await query.all();
  if(!results.length)refuse();
  const versions=new Map(),demandVersions={};
  const revision=results[0].revision,records={demands:[],revenue:[]};
  for(const item of results)if(item.collection){
    const record=JSON.parse(item.payload);records[item.collection].push(record);
    if(item.collection==='demands')versions.set(record.id,item.record_version);
  }
  const demands=[];
  for(const row of records.demands){
    if(row.archived||!globalThis.FlowTeam.allows(entries,companyId,row,'demand.read'))continue;
    const {id,title,state,planStart='',planEnd='',prdUrl=''}=row;
    demandVersions[id]=versions.get(id);
    demands.push({id,title,state,planStart,planEnd,prdUrl,placements:row.placements??[...new Set((row.metricGroups||[]).map(g=>g.placement).filter(Boolean))],canEditDelivery:globalThis.FlowTeam.allows(entries,companyId,row,'delivery.progress.update')});
  }
  const totals=new Map();
  for(const row of records.revenue){
    if(globalThis.FlowTeam.allows(entries,companyId,row,'revenue.summary.read'))totals.set(row.date,(totals.get(row.date)||0)+row.revenue);
  }
  const revenueScopes=[...new Set(entries.filter(e=>e.companyId===companyId&&e.permissions.includes('revenue.summary.read')).flatMap(e=>e.revenueScopes))].sort();
  const revenue=[...totals].sort(([a],[b])=>a.localeCompare(b)).map(([date,revenue])=>({date,revenue}));
  return memberReply({schemaVersion:1,revision,access:{viewer,demandVersions,restricted:true,companyId,revenueScopes,companies:companies.map(({id,name})=>({id,name})),workAssistant:false,activity:{audit:demands.length>0,summary:false,usage:true},canEditDelivery:demands.some(d=>d.canEditDelivery)},
    records:{demands,revenue,tools:[],reportHistory:[],boardViews:[],assistantItems:[]}});
}
function validDeliveryDate(value){
  return value===''||typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
}
async function memberWrite(request,db,company,entries,verified,attempt=0){
  if(request.headers.get('sec-fetch-site')==='cross-site')refuse();
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw accessError(415,'请提交 JSON');
  let body;
  try{body=await request.json();}catch{throw accessError(400,'无效的 JSON');}
  const edit=body?.deliveryUpdate;
  if(!edit||Object.keys(body).some(k=>!['revision','deliveryUpdate','demandVersion','previousDates'].includes(k))||
    Object.keys(edit).some(k=>!['id','planStart','planEnd'].includes(k)))refuse();
  if(!Number.isSafeInteger(body.revision)||body.revision<0||!Number.isSafeInteger(edit.id)||
    ![edit.planStart,edit.planEnd].every(validDeliveryDate)||edit.planStart&&edit.planEnd&&edit.planEnd<edit.planStart)
    throw accessError(400,'请检查需求编号、版本和排期日期');
  const previous=body.previousDates;
  if(previous!==undefined&&(!body.demandVersion||!Array.isArray(previous)||previous.length!==2||!previous.every(validDeliveryDate)))
    throw accessError(400,'原排期无效');
  const query=company==='default'?db.prepare("SELECT payload,record_version FROM workspace_records WHERE collection='demands' AND record_id=?").bind(String(edit.id)):
    db.prepare("SELECT payload,record_version FROM company_records WHERE company_id=? AND collection='demands' AND record_id=?").bind(company,String(edit.id));
  const {results}=await query.all();
  if(!results.length)refuse();
  const row=JSON.parse(results[0].payload);
  const matching=entries.filter(e=>globalThis.FlowTeam.allows([e],company,row,'delivery.progress.update'));
  if(row.archived||!matching.length)refuse();
  await hydrateSidDaily(db,company,[row]);
  const expiresAt=matching.some(e=>e.expiresAt==null)?null:Math.max(...matching.map(e=>Date.parse(e.expiresAt)));
  const entitlement={revision:matching[0].accessRevision,expiresAt};
  const updated=new Date().toISOString();
  const record={...row,planStart:edit.planStart,planEnd:edit.planEnd,updated,
    logs:[...row.logs,{at:updated,actor:verified.subject,text:'更新研发排期：'+(edit.planStart||'待定')+' 至 '+(edit.planEnd||'待定')}]};
  // A stale window can apply a delivery edit when both original dates still match.
  const datesMatch=previous&&previous[0]===(row.planStart||'')&&previous[1]===(row.planEnd||'');
  const patch={revision:body.revision,demandVersion:datesMatch?results[0].record_version:body.demandVersion,changes:[{c:'demands',k:String(row.id),v:record}]};
  const headers=new Headers({'Content-Type':'application/json'});
  const key=request.headers.get('Idempotency-Key');
  if(key)headers.set('Idempotency-Key',key);
  const result=await workspaceApi(new Request(request.url,{method:'POST',headers,body:JSON.stringify(patch)}),db,'',
    {...verified,operation:'delivery',entitlement,requestFingerprint:JSON.stringify([body.revision,edit.id,edit.planStart,edit.planEnd,...(body.demandVersion===undefined?[]:[body.demandVersion])])});
  if(datesMatch&&attempt<2&&result.status===409&&(await result.clone().json()).error.startsWith('该需求已被更新'))
    return memberWrite(new Request(request.url,{method:'POST',headers:request.headers,body:JSON.stringify(body)}),db,company,entries,verified,attempt+1);
  return result;
}

import {hiveBoardApi} from './hive-board.mjs';
export async function workbenchApi(request,db,env,template,verified,deployedBaseline=null){
  try{
    if(!verified?.subject||!verified.issuer)throw accessError(401,'请先使用授权账号登录');
    const url=new URL(request.url);
    const companyId=url.searchParams.get('company')||'default';
    verified={...verified,historyPolicy:projectHistoryPolicy(env,companyId),demandPolicy:env.companyPolicies?.get(companyId)};
    const team=globalThis.FlowTeam;
    const entries=verified.owner?[]:await accountGrants(db,env,verified);
    const {manager,roleFor}=companyManager(verified,entries,companyId);
    const {managementRole,workAssistant,entitlement}=manager;
    const companyGrants=entries.filter(e=>e.companyId===companyId);
    const viewer={
      name:companyGrants.find(e=>e.displayName?.trim())?.displayName.trim()||
        (verified.owner&&env.FLOWDESK_OWNER_DISPLAY_NAME?.trim())||verified.displayName?.trim()||verified.subject,
      roles:verified.owner?['超级管理员']:[...new Set(companyGrants.map(e=>e.roleName).filter(Boolean))].sort()
    };
    async function prepareRoster(){
      const roster=await assignmentDirectory(db,companyId,env,verified);
      useOwnerDirectoryName(roster);
      if(entitlement&&entitlement.revision!==roster.revision)throw accessError(409,'成员名册已变化，请刷新');
      const deadlines=[roster.expiresAt,entitlement?.expiresAt].filter(Number.isFinite);
      manager.assignmentEntitlement={revision:roster.revision,expiresAt:deadlines.length?Math.min(...deadlines):null};
      manager.assignmentRoster=new Set(roster.people.map(p=>p.id));
      return roster;
    }
    if(workspaceRoute(url.pathname))return await workspaceContinuity(request,db,env,companyId,manager,prepareRoster);
    function useOwnerDirectoryName(directory){
      if(!verified.owner||verified.issuer==='local')return;
      const person=directory.people.find(p=>p.id===verified.subject);
      if(person&&person.label!==person.id)viewer.name=person.label;
    }
    if(url.pathname==='/api/project-memory'&&isProjectHistoryView(url.searchParams.get('view')))
      return await projectHistoryApi(request,db,companyId,manager,viewer.name,()=>agentSources(db,env,companyId));
    if(url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='reviews')
      return await reviewEventsApi(request,db,env,companyId,manager);
    if(url.pathname==='/api/project-memory')return await projectMemoryApi(request,db,companyId,manager,viewer.name,()=>agentSources(db,env,companyId));
    if(url.pathname==='/api/experiment-data'){
      const grant=companyGrants.find(e=>e.roleId===team.memberRole);
      if(!managementRole&&!grant)refuse();
      const readAssigned=grant?async id=>(await assignedProgressRead(db,companyId,[],verified,grant,viewer,id,'member-experiment')).ok:null;
      return await experimentSourceApi(request,db,env,companyId,{manager:!!managementRole,workAssistant,readAssigned,assignmentScope:!managementRole&&grant?assignedDemandScope(companyId,verified,grant):null,principal:visibilityPrincipal(verified)});
    }
    if(url.pathname==='/api/hive-board'){
      if(!managementRole)refuse();
      if(companyId!=='default'&&!(await db.prepare('SELECT id FROM company_profiles WHERE id=?').bind(companyId).all()).results.length)refuse();
      return await hiveBoardApi(request,db,env,companyId);
    }
    if(url.pathname==='/api/deployment/changes'){
      if(managementRole!==team.superRole)refuse();
      if(request.method!=='GET')return memberReply({error:'仅支持 GET'},405);
      const after=url.searchParams.get('afterRevision')||'0';
      if(!/^\d+$/.test(after)||!Number.isSafeInteger(Number(after)))return memberReply({error:'无效的 revision 游标'},400);
      const {results}=await db.prepare(`SELECT f.revision,f.operation,(SELECT json_group_array(json(j.value)) FROM json_each(f.items) j
        WHERE NOT EXISTS(SELECT 1 FROM demand_visibility v WHERE v.company_id=f.company_id AND v.demand_id=json_extract(j.value,'$.id')
        AND v.is_private=1 AND v.principal<>?)) items FROM demand_change_feed f WHERE company_id=? AND revision>? ORDER BY revision LIMIT 101`)
        .bind(visibilityPrincipal(manager),companyId,Number(after)).all();
      const changes=results.slice(0,100).map(row=>({...row,items:JSON.parse(row.items)}));
      return memberReply({changes,nextRevision:changes.at(-1)?.revision??Number(after),more:results.length>100});
    }
    if(url.pathname==='/api/deployment'){
      if(managementRole!==team.superRole)refuse();
      return await deploymentApi(request,db,companyId,deployedBaseline,env.FLOWDESK_COMPANY_BUILD,env.localIngest===true,manager.demandPolicy?.metadata);
    }
    if(url.pathname==='/api/account'){
      if(request.method!=='GET')return memberReply({error:'仅支持查询'},405);
      if(request.headers.get('accept')?.includes('text/html'))return new Response('工作台登录账号 ID\n'+verified.subject,{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
      if(verified.owner&&verified.issuer!=='local')useOwnerDirectoryName(await assignmentDirectory(db,companyId,env,verified));
      return memberReply({issuer:verified.issuer,subject:verified.subject,managementRole,workAssistant,viewer});
    }
    if(url.pathname==='/api/team-access')return await teamAccessApi(request,db,env,companyId,manager);
    if(url.pathname==='/api/companies'&&!verified.owner){
      if(!entries.length)refuse();
      if(request.method==='GET'&&!url.searchParams.has('md')){
        const companies=await memberCompanies(db,entries);
        return memberReply({restricted:true,companies:companies.map(c=>roleFor(c.id)?{...c,markdown:c.markdown||template,version:c.version||0}:{id:c.id,name:c.name,markdown:template,version:0})});
      }
      let target=url.searchParams.get('md');
      if(request.method==='POST'){
        let body;try{body=await request.clone().json();}catch{throw accessError(400,'无效的 JSON');}
        target=body?.id;
      }
      if(!target||!roleFor(target))refuse();
      return await workspaceApi(request,db,template,manager);
    }
    if(url.pathname.startsWith('/api/assistant/')){
      if(!workAssistant)refuse();
      if(url.pathname==='/api/assistant/im')return await assistantImApi(request,env,companyId,manager,fetch,db);
      return await assistantAiApi(request,env,fetch,project=>projectTurnCurrent(request,db,companyId,manager,project,()=>agentSources(db,env,companyId)));
    }
    if(url.pathname.startsWith('/api/agent/v1/'))
      return await agentApi(request,db,env,{actor:manager,author:viewer.name,entries:companyGrants,
        reviewDelivery:()=>reviewDeliveryEnabled(db,env,companyId,manager)});
    if(managementRole){
      if(isActivityRoute(url.pathname)){
        if(companyId!=='default'&&!(await db.prepare('SELECT id FROM company_profiles WHERE id=?').bind(companyId).all()).results.length)refuse();
        if(url.pathname==='/api/audit')return await auditResponse(request,db,companyId,{actor:manager});
        return await usageApi(request,db,companyId,manager);
      }
      const roster=await prepareRoster();
      return await workspaceApi(request,db,template,manager,{viewer,...(manager.historyPolicy?.corrections?{historyCorrections:true}:{}),preferenceOwner:visibilityPrincipal(verified),assignmentPeople:roster.people,assignmentRevision:roster.revision,...(manager.demandPolicy?{selfAssignSubject:manager.demandPolicy.selfAssignOnCreate&&manager.assignmentRoster.has(manager.subject)&&roster.people.find(p=>p.id===manager.subject)?.assignableAs?.includes('owners')?manager.subject:null,placementPresets:manager.demandPolicy.placementPresets,canEditDemandPersonnel:manager.demandPolicy.canEditPersonnel(manager)}:{}),manageMembers:true,canCreateCompany:!!verified.owner,managementRole,workAssistant,activity:{audit:true,usage:true,summary:true}});
    }
    if(!entries.length)refuse();
    const companies=await memberCompanies(db,entries);

    if(url.pathname!=='/api/workspace'&&!isActivityRoute(url.pathname))refuse();
    if(!companies.some(c=>c.id===companyId))refuse();
    const progressGrant=entries.find(e=>e.companyId===companyId&&e.roleId===team.memberRole);
    if(progressGrant){
      if(url.pathname!=='/api/workspace'||request.method!=='GET')refuse();
      const view=url.searchParams.get('view');
      const detail=view==='member-experiment'||view==='member-timeline';
      const id=url.searchParams.get('id');
      if(detail&&!/^[1-9]\d*$/.test(id||''))return memberReply({error:'需求编号无效'},400);
      const markdown=companies.find(c=>c.id===companyId).markdown||template||'';
      const header=/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)?.[1];
      const metric=team.memberMetric(/^primary_metric:[ \t]*(\S+)[ \t]*$/m.exec(header||'')?.[1]);
      return await assignedProgressRead(db,companyId,companies,verified,progressGrant,viewer,detail?id:null,view,metric);
    }
    const profile=entries.find(e=>e.companyId===companyId&&typeof e.displayName==='string'&&e.displayName.trim());
    const identity=profile?{...verified,label:profile.displayName.trim().slice(0,80)}:verified;
    if(url.pathname==='/api/audit'){
      const canRead=async id=>{
        const scoped=companyId!=='default';
        const q=scoped?db.prepare("SELECT payload FROM company_records WHERE company_id=? AND collection='demands' AND record_id=?").bind(companyId,String(id)):
          db.prepare("SELECT payload FROM workspace_records WHERE collection='demands' AND record_id=?").bind(String(id));
        const {results}=await q.all();
        if(!results.length)return false;
        const row=JSON.parse(results[0].payload);
        return !row.archived&&globalThis.FlowTeam.allows(entries,companyId,row,'demand.read');
      };
      return await auditResponse(request,db,companyId,{restricted:true,canRead,actor:identity});
    }
    if(url.pathname==='/api/usage/events'&&request.method==='POST'){
      if(!entries.some(e=>e.companyId===companyId&&e.permissions.includes('revenue.summary.read')&&e.revenueScopes.length))refuse();
      return await usageApi(request,db,companyId,{...identity,allowedUsageActions:['revenue.view']});
    }
    if(url.pathname!=='/api/workspace')refuse();
    if(request.method==='GET')return await memberRead(request,db,companyId,entries,companies,identity,viewer);
    if(request.method==='POST')return await memberWrite(request,db,companyId,entries,identity);
    throw accessError(405,'请求方法无效');
  }catch(error){return memberReply({error:error.status?error.message:'成员授权配置暂时不可用'},error.status||503);}
}
function memberReply(data,status=200){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
