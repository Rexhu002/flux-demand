// Local deployment contract. Company SQL and scheduling stay outside the workbench.
import {isDeepStrictEqual} from 'node:util';
import {secretMatches} from './local-auth.mjs';
import {workspaceApi,workspaceRecordKey,workspaceBodyLimit,workspaceRecordLimit} from './api.mjs';
import {hydrateSidDaily,splitSidChange,sidPageLimit} from './sid-storage.mjs';

const feeds=['revenue','experiments'];
const ingestBodyLimit=2*1024*1024;
const warningBytes=workspaceRecordLimit*0.8;
const readGroupSize=8; // At most 7.2 MB of core records per SQLite read.
const problem=(status,message)=>Object.assign(Error(message),{status});
const capacityProblem=(message,code,limitBytes,recovery,details={})=>Object.assign(problem(413,message),{
  capacity:{code,limitBytes,retryable:false,recovery,...details}
});
const reply=(status,body)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const jsonBytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const sidKey=row=>JSON.stringify([row.date,row.placement,row.sid]);
function experimentSample(row,demand,now,indices){
  if(!Number.isSafeInteger(row.segment)||row.segment<1)throw problem(400,'需要明确的实验段编号');
  const stages=[...(demand.segmentHistory||[]),demand],stage=stages[row.segment-1];
  if(!stage)throw problem(400,'实验段不存在');
  const inherited=stage.expStartMode==='inherit';
  const start=inherited?stage.expStart:stage.sidStart||stage.start;
  if(inherited&&(row.date===(stage.sidStart||stage.start)||stage.priorSwitchDays?.includes(row.date)))throw problem(400,'SID 切换日不计入统计');
  if(start&&row.date<start||stage.closed&&row.date>=stage.closed)throw problem(400,'统计日不属于指定的 SID 分段');
  const groups=stage.experimentArms?.map(a=>a.sid)??(stage.metricGroups||[]).flatMap(g=>[g.controlSid,g.sid]);
  const members=groups.flatMap(s=>String(s||'').split(/[,，、]/).map(x=>x.trim()));
  if(typeof row.sid!=='string'||!row.sid||!members.includes(row.sid))throw problem(400,'SID 未登记在这个实验段的分组内');
  if(typeof row.placement!=='string'||!row.placement.trim()||row.placement!==row.placement.trim()||row.placement.length>120||stage.placements?.length&&!stage.placements.includes(row.placement))
    throw problem(400,'请输入本实验段的流量版位');
  const sample={sid:row.sid,date:row.date,placement:row.placement};
  for(const key of ['impressions','clicks','spend','deep',...(row.assigned==null?[]:['assigned'])]){
    if(!Number.isFinite(row[key])||row[key]<0||['impressions','clicks','assigned'].includes(key)&&!Number.isSafeInteger(row[key]))
      throw problem(400,'无效的 SID 指标 '+key);
    sample[key]=row[key];
  }
  // Opt-in contract for independent, mutually exclusive first assignments.
  // Legacy assigned counts alone cannot establish a randomization unit.
  if(row.assignmentUnit!==undefined){
    if(sample.assigned==null||!['user','device','request'].includes(row.assignmentUnit))
      throw problem(400,'随机分配单位须与入组量同时提供，支持 user、device 或 request');
    sample.assignmentUnit=row.assignmentUnit;
  }
  if(!indices.has(stage))indices.set(stage,new Map((stage.sidDaily||[]).map(day=>[sidKey(day),day])));
  const index=indices.get(stage),key=sidKey(row),old=index.get(key);
  if(old){
    if(Object.keys(sample).some(k=>old[k]!==sample[k]))throw problem(409,'已有 SID 观测与本批不同，请核对原始记录');
    return false;
  }
  const entry={...sample,updatedAt:now};
  (stage.sidDaily??=[]).push(entry);
  index.set(key,entry);
  return true;
}
function mergeObservations(demand,records,rows,now){
  if(!demand)throw problem(404,'找不到可接收数据的共享需求');
  const indices=new WeakMap(),seen=new Set();
  let added=0;
  for(const i of rows){
    const row=records[i],grain=JSON.stringify([row.segment,sidKey(row)]);
    if(seen.has(grain))throw problem(400,'同批出现重复记录，请按统计粒度去重');
    seen.add(grain);
    if(experimentSample(row,demand,now,indices))added++;
  }
  return added;
}
function recordCapacityProblem(feed,records){
  const first=records[0];
  const recovery=feed==='experiments'?
    '本批未写入。请暂停同步 AD-'+first.demandId+(records.length>1?' 等 '+records.length+' 条需求':'')+'，保留原批和游标，备份后核对需求主体大小。SID 日明细已单独存储，请勿逐条重试或删除历史。':
    '本批未写入。请核对第 '+first.recordIndex+' 条经营记录的明细粒度，保留原批和游标，勿截断数据。';
  return capacityProblem('单条记录超过 900 KB','WORKSPACE_RECORD_TOO_LARGE',workspaceRecordLimit,recovery,{records});
}
async function demandCoreBytes(change){
  try{return jsonBytes((await splitSidChange(change)).change);}
  catch(error){
    if(error.status!==413)throw error;
    throw capacityProblem(error.message,'SID_OBSERVATION_TOO_LARGE',sidPageLimit,
      '本批未写入。请暂停同步 AD-'+change.k+'，保留原批和游标，备份后核对单条 SID 观测的字段，勿截断历史。',
      {demandId:Number(change.k)});
  }
}
async function importRows(db,company,feed,payload,demandPolicy){
  if(payload?.schemaVersion!==1||payload.timezone!=='Asia/Shanghai'||feed==='revenue'&&payload.currency!=='CNY'||
    !Array.isArray(payload.records)||!payload.records.length||payload.records.length>1000)
    throw problem(400,'需要版本 1、北京时间和 1–1000 条记录；经营数据使用 CNY');
  const head=company==='default'?db.prepare('SELECT COALESCE((SELECT revision FROM workspace_head WHERE id=1),0) revision'):
    db.prepare('SELECT revision FROM company_profiles WHERE id=?').bind(company);
  const [{revision}]=(await head.all()).results;
  const collection=feed==='revenue'?'revenue':'demands',now=new Date().toISOString();
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const keys=payload.records.map((row,i)=>{
    if(!row||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(Date.parse(row.date))||
      new Date(row.date).toISOString().slice(0,10)!==row.date||row.date>=today)throw problem(400,'第 '+(i+1)+' 条需要完整自然日');
    if(feed==='revenue'){
      const allowed=['date','scene','revenue','impressions','adType1','workstreamId','customers','traffic'];
      if(Object.keys(row).some(k=>!allowed.includes(k)))throw problem(400,'经营记录含未支持的字段');
      return workspaceRecordKey('revenue',row);
    }
    if(!Number.isSafeInteger(row.demandId)||row.demandId<1)throw problem(400,'缺少有效的需求编号');
    return String(row.demandId);
  });
  const scoped=company!=='default',table=scoped?'company_records':'workspace_records';
  const query='SELECT record_id,payload FROM '+table+' r WHERE '+(scoped?'company_id=? AND ':'')+
    'collection=? AND record_id IN (SELECT value FROM json_each(?))'+(feed==='experiments'?
    " AND coalesce(json_extract(payload,'$.visibility'),'')<>'private' AND NOT EXISTS(SELECT 1 FROM demand_visibility v WHERE v.company_id=? AND v.demand_id=CAST(r.record_id AS INTEGER) AND v.is_private=1)":'');
  // A small POST can expand into hundreds of historical demand records. Read
  // in bounded groups, but keep a single revision-checked commit for the batch.
  const grouped=new Map();
  keys.forEach((k,i)=>{
    if(!grouped.has(k))grouped.set(k,[]);
    grouped.get(k).push(i);
  });
  const ids=[...grouped.keys()],changes=[],warnings=[],oversized=[];
  const envelopeBytes=jsonBytes({revision,changes});
  let inserted=0,writeBytes=envelopeBytes;
  const tooLargeForOneWrite=[];
  for(let offset=0;offset<ids.length;offset+=readGroupSize){
    const group=ids.slice(offset,offset+readGroupSize);
    const stored=(await db.prepare(query).bind(...(scoped?[company]:[]),collection,JSON.stringify(group),...(feed==='experiments'?[company]:[])).all()).results;
    const existing=new Map(stored.map(r=>[r.record_id,r.payload]));
    for(const k of group){
      const rows=grouped.get(k),raw=existing.get(k),old=raw&&JSON.parse(raw);
      const change={c:collection,k,v:feed==='experiments'?old:payload.records[rows[0]]};
      let added=0;
      if(feed==='revenue'){
        if(old&&!isDeepStrictEqual(old,change.v))throw problem(409,'已有经营记录与本批不同，请核对并通过经营导入修订');
        if(rows.length>1)throw problem(400,'同批出现重复记录，请按统计粒度去重');
        if(old)continue;
        added=1;
      }else{
        // Only restore records returned by the company and visibility checks.
        // Limit expanded history to one extra demand while measuring the batch.
        if(old)await hydrateSidDaily(db,company,[old]);
        added=mergeObservations(old,payload.records,rows,now);
      }
      // The HTTP body contains full observations. Only the stored core,
      // including the SID references, counts towards the record limit.
      // Replays leave legacy inline rows untouched. Their current bytes are
      // reportable even if a legacy sample cannot yet be repacked into a page.
      const fullSize=added?jsonBytes(change):0;
      const currentBytes=()=>jsonBytes({...change,v:JSON.parse(raw)});
      const size=feed==='revenue'?fullSize:added?await demandCoreBytes(change):currentBytes();
      if(added&&size>workspaceRecordLimit){
        const id=feed==='experiments'?{demandId:Number(k),currentBytes:currentBytes()}:{recordIndex:rows[0]+1};
        oversized.push({...id,projectedBytes:size,excessBytes:size-workspaceRecordLimit});
        continue;
      }
      if(feed==='experiments'&&size>=warningBytes)warnings.push({
        code:'WORKSPACE_RECORD_NEAR_LIMIT',demandId:Number(k),usedBytes:size,limitBytes:workspaceRecordLimit,
        remainingBytes:Math.max(0,workspaceRecordLimit-size),message:'需求主体容量已达 80% 或以上，请备份并核对主体字段。SID 日明细单独存储。'
      });
      if(!added)continue;
      if(fullSize+envelopeBytes>workspaceBodyLimit)tooLargeForOneWrite.push({demandId:Number(k),projectedBytes:fullSize+envelopeBytes});
      writeBytes+=fullSize+(inserted?1:0); // Comma between serialized changes.
      if(writeBytes<=workspaceBodyLimit)changes.push(change);
      inserted+=added;
    }
  }
  if(oversized.length)throw recordCapacityProblem(feed,oversized);
  if(writeBytes>workspaceBodyLimit){
    const recovery=tooLargeForOneWrite.length?
      '本批未写入。单个需求展开后已超过 8 MiB。请暂停同步并保留原批和游标，备份后核对外部实验数据源，勿截断历史。':
      '本批未写入。请按需求分批提交，保留每个需求同日的全部记录，所有批次成功后再推进游标。';
    throw capacityProblem('单次写入上限为 8 MiB','WORKSPACE_BATCH_TOO_LARGE',workspaceBodyLimit,recovery,
      {projectedBytes:writeBytes,...(tooLargeForOneWrite.length?{records:tooLargeForOneWrite}:{})});
  }
  if(writeBytes>=workspaceBodyLimit*0.8)warnings.push({
    code:'WORKSPACE_BATCH_NEAR_LIMIT',usedBytes:writeBytes,remainingBytes:workspaceBodyLimit-writeBytes,limitBytes:workspaceBodyLimit,
    message:'合并历史后的工作区写入已达 8 MiB 上限的 80% 或以上，请核对完整需求大小。'
  });
  if(changes.length){
    const req=new Request('http://localhost/api/workspace?company='+encodeURIComponent(company),{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,changes})});
    const res=await workspaceApi(req,db,'',{issuer:'integration',subject:feed,kind:'service',operation:'ingest',label:'公司数据同步',demandPolicy});
    if(!res.ok)throw problem(res.status,(await res.json()).error);
  }
  return {inserted,unchanged:keys.length-inserted,partition:payload.records.map(r=>r.date).sort().at(-1),...(warnings.length?{warnings}:{})};
}
async function markAttempt(db,company,feed,error,partition=null){
  const at=new Date().toISOString();
  const statements=[db.prepare(`INSERT INTO ingest_status VALUES(?,?,?,?,?,?) ON CONFLICT(company_id,feed) DO UPDATE SET
    last_attempt=excluded.last_attempt,last_partition=coalesce(max(ingest_status.last_partition,excluded.last_partition),ingest_status.last_partition,excluded.last_partition),
    last_error=excluded.last_error,failed_batches=ingest_status.failed_batches+excluded.failed_batches`)
    .bind(company,feed,at,partition,error,Number(!!error))];
  if(!error)statements.push(db.prepare(`INSERT INTO source_read_health VALUES(?,?,?,?) ON CONFLICT(company,source) DO UPDATE SET
    success_at=excluded.success_at,through_day=coalesce(max(through_day,excluded.through_day),excluded.through_day,through_day)`).bind(company,feed,at,partition));
  await db.batch(statements);
}
export async function ingestApi(request,db,env){
  const url=new URL(request.url),company=url.searchParams.get('company')||'default',feed=url.pathname.split('/').pop();
  if(!feeds.includes(feed)||url.pathname!=='/api/integrations/v1/'+feed)return reply(404,{error:'数据接口不存在'});
  let config;
  try{config=JSON.parse(env.FLOWDESK_INGEST_KEYS||'{}');}catch{}
  if(!config||typeof config!=='object'||Array.isArray(config))return reply(503,{error:'服务凭据配置无效'});
  const key=Object.hasOwn(config,company)?config[company]?.[feed]:null;
  const auth=request.headers.get('authorization')||'';
  if(typeof key!=='string'||key.length<32||!auth.startsWith('Bearer ')||!secretMatches(auth.slice(7),key))return reply(401,{error:'需要此公司和数据类型的服务凭据'});
  if(request.method!=='POST')return reply(405,{error:'请用 POST 提交数据'});
  if(!request.headers.get('content-type')?.startsWith('application/json'))return reply(415,{error:'需要 JSON'});
  if(company!=='default'&&!(await db.prepare('SELECT 1 FROM company_profiles WHERE id=?').bind(company).all()).results.length)
    return reply(404,{error:'公司空间不存在'});
  try{
    const chunks=[];let bytes=0;
    for await(const chunk of request.body||[]){
      bytes+=chunk.length;
      if(bytes>ingestBodyLimit)throw capacityProblem('单批数据超过 2 MiB','INGEST_BATCH_TOO_LARGE',ingestBodyLimit,
        '本批未写入。请按完整统计日和业务记录分批提交，所有批次成功后再推进游标。');
      chunks.push(chunk);
    }
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{throw problem(400,'JSON 格式无效');}
    const result=await importRows(db,company,feed,body,env.companyPolicies?.get(company));
    await markAttempt(db,company,feed,'',result.partition);
    return reply(200,result);
  }catch(error){
    const status=error.status||503,message=error.status?error.message:'导入暂时不可用，请重试';
    await markAttempt(db,company,feed,error.capacity?message+'。'+error.capacity.recovery:message);
    return reply(status,{error:message,...error.capacity});
  }
}
