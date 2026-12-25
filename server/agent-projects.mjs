import {reviewMetric,readReview} from './experiment-review.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {agentExperimentWindow} from './experiment-sources.mjs';
import {validateProjectAnalysis} from '../adapters/project/contract.mjs';
import '../dist/team-policy.js';

// These grants are opt-in. In particular an existing IM source never gains read access.
export const agentProjectActions=['project.context.read','project.review.read','project.sid.read','project.materials.read','project.memory.read','analysis.submit'];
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
  async function context(ctx,id,forWrite=false){
    const {service:app,company}=ctx,base=scoped(ctx,id);
    const [record]=await query(ctx,`SELECT d.record_version version,d.payload,
      (SELECT markdown FROM company_profiles WHERE id=?) profile ${base.sql}`,[company,...base.args]);
    if(!record)agentMissing();
    const row=JSON.parse(record.payload),exp=agentExperimentWindow(row);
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
    if(app.actions.includes('project.materials.read'))result.materials=materials(row);
    if(app.actions.includes('project.memory.read')){
      // Only current, explicitly recorded shared notes. No personal notes, pending excerpts, previous editions or quoted bodies.
      result.memory=await query(ctx,`SELECT m.thread id,m.revision version,m.kind,m.at,json_extract(m.payload,'$.text') text,
        json_extract(m.payload,'$.segment') segment,json_extract(m.payload,'$.origin.kind') origin FROM project_memory m
        WHERE m.company=? AND m.demand=? AND m.detached=0 AND m.private_to='' AND m.state='open'
        AND (json_extract(m.payload,'$.segment') IS NULL OR json_extract(m.payload,'$.segment')=?)
        AND NOT EXISTS(SELECT 1 FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand
          AND n.thread=m.thread AND n.revision>m.revision)
        AND EXISTS(SELECT 1 ${base.sql} AND d.record_version=?) ORDER BY m.seq DESC LIMIT 5`,
        [company,Number(id),exp?.segment??null,...base.args,record.version]);
    }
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

  // Browser only. Batch summaries pick the newest generation time, not the last delivery time.
  async function results(ctx,params){
    if(!ctx.actor?.managementRole)denied();
    const batch=params.has('ids'),page=options(params,batch?['ids']:['demandId','page']);
    const ids=batch?params.get('ids').split(','):[params.get('demandId')];
    if(!ids.length||ids.length>20||!ids.every(agentId)||new Set(ids).size!==ids.length)bad();
    const apps=ctx.apps.filter(a=>a.enabled&&a.actions.includes('analysis.submit'));
    const active=apps.filter(a=>ids.some(id=>a.demandIds.includes(id)));
    const out={schemaVersion:1,enabled:!!apps.length,items:[],next:null};
    if(!active.length)return agentReply(out);
    const base=readable(ctx);
    const rows=await query(ctx,`WITH visible AS (SELECT d.record_id,d.record_version ${base.sql} AND d.record_id IN (SELECT value FROM json_each(?))), ranked AS (
        SELECT p.seq,p.superseded,v.record_version,row_number() OVER(PARTITION BY p.demand ORDER BY p.superseded,p.generated_at DESC,p.seq DESC) pos
        FROM project_analysis p JOIN visible v ON p.demand=v.record_id JOIN agent_connectors c ON c.company=p.company AND c.connector=p.connector
          AND c.fingerprint=p.fingerprint AND c.enabled=1 AND (p.superseded=1 OR p.generation=c.generation)
        WHERE p.company=? AND p.payload IS NOT NULL ${batch?'AND p.superseded=0':''}
          AND EXISTS(SELECT 1 FROM json_each(?) a WHERE a.value=json_array(c.connector,c.generation))
      ) SELECT p.receipt,p.payload,r.superseded,r.record_version FROM ranked r JOIN project_analysis p ON p.seq=r.seq
        ${batch?'WHERE r.pos=1 ORDER BY p.generated_at DESC':'ORDER BY r.pos LIMIT 11 OFFSET ?'}`,
      [...base.args,JSON.stringify(ids),ctx.company,JSON.stringify(active.map(a=>[a.id,a.generation])),...(batch?[]:[10*(page-1)])]);
    if(!batch&&rows.length>10){rows.pop();out.next=page+1;}
    out.items=rows.map(r=>({...JSON.parse(r.payload),id:r.receipt,demandVersion:r.record_version,historical:!!r.superseded}));
    return agentReply(out);
  }
  async function handle(ctx,route,body,params){
    if(route==='analysis-results'&&!body)return results(ctx,params);
    const review=/^projects\/(\d+)\/review$/.exec(route);
    if(!body&&review){
      options(params,[]);
      const id=review[1],principal=visibilityPrincipal(ctx.actor);
      if(ctx.service?!ctx.service.actions.includes('project.review.read'):!ctx.actor?.managementRole||!principal)denied();
      const read=await readReview(ctx.db,{company:ctx.company,id,scope:scoped(ctx,id),principal,
        shared:!!ctx.service?.actions.includes('project.memory.read'),env:ctx.env});
      if(!read)agentMissing();
      return agentReply(read.result);
    }
    if(!ctx.service?.actions.includes('project.context.read'))denied();
    if(body&&route==='analysis-results'){
      options(params,[]);
      return submit(ctx,body);
    }
    if(!body&&route==='projects')return list(ctx,params);
    const match=/^projects\/(\d+)\/context$/.exec(route);
    if(!body&&match){options(params,[]);return agentReply(await context(ctx,match[1]));}
    agentMissing();
  }
  return {handle};
}
