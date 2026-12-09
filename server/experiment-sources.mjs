// Version 1 is a read-only adapter contract. Everything sent over the wire is built here.
const expDayMs=86400000, expRetry=30*60000, expCooldown=60000;
const expMetrics=['impressions','clicks','spend','deep'];
const expDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const expShift=(day,n)=>new Date(Date.parse(day)+n*expDayMs).toISOString().slice(0,10);
const expYesterday=now=>new Date(now+8*3600000-expDayMs).toISOString().slice(0,10);
const expMin=(...dates)=>dates.filter(Boolean).sort()[0];
const expReply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const expOne=async stmt=>(await stmt.all()).results[0];

function registeredSources(env,company){
  const registry=JSON.parse(env.FLOWDESK_EXPERIMENT_SOURCES||'{}');
  const list=Object.hasOwn(registry,company)?registry[company]:[];
  return list.map(({id,label,url,token})=>{
    const u=new URL(url);
    if(!/^[a-zA-Z0-9_-]{1,64}$/.test(id)||typeof label!=='string'||!label.trim()||label.length>100||
      u.pathname!=='/v1/experiment-data/query'||u.search||u.hash||u.username||u.password||
      !(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error('Invalid experiment source registration');
    return {id,label,url,token};
  });
}

function experimentDidWindow(stage,placement){
  if(!Array.isArray(stage.didWindows))return null;
  const metricLabel=metric=>metric==='点击率'||/^ctr$/i.test(metric)?'CTR':metric;
  return stage.didWindows.find(w=>w&&w.experimentId===(stage.experimentId||'')&&metricLabel(w.metric)===metricLabel(stage.primaryMetric||'消耗')&&
    (w.unit||'')===(stage.unit||(stage.primaryMetric?'':'元'))&&[w.start,w.intervention,w.end].every(expDay)&&w.start<w.intervention&&w.intervention<=w.end&&
    (!w.placements?.length||w.placements.length===1&&w.placements[0]===placement));
}

function experimentSpec(stage){
  const placements=stage.trackingPlacements??stage.placements,configured=stage.experimentArms;
  if(!Array.isArray(placements)||placements.length!==1||!placements[0]||!Array.isArray(configured)||configured.length<2)return null;
  const seen=new Set(),arms=[];
  for(const arm of configured){
    if(!['control','treatment'].includes(arm?.role)||typeof arm.sid!=='string')return null;
    const sids=arm.sid.split(/[,，、]/).map(s=>s.trim()).sort();
    for(const sid of sids){
      if(!sid||seen.has(sid))return null;
      seen.add(sid);
    }
    arms.push({role:arm.role,name:arm.name||(arm.role==='control'?'对照组':'实验组'),sids});
  }
  // SID membership, independent of input order, determines each arm's slot in this version.
  arms.sort((a,b)=>a.role!==b.role?(a.role==='control'?-1:1):a.sids[0]<b.sids[0]?-1:1);
  arms.forEach((arm,i)=>{arm.id='arm-'+(i+1);});
  const union=role=>arms.filter(a=>a.role===role).flatMap(a=>a.sids).sort();
  const controlSids=union('control'),treatmentSids=union('treatment');
  if(!controlSids.length||!treatmentSids.length)return null;
  const sidStart=stage.sidStart||stage.start||'',launch=stage.launchDate||'',start=stage.expStart||'',end=stage.expEnd||'';
  if(![sidStart,launch,start,end].every(v=>!v||expDay(v))||!(sidStart||launch||start))return null;
  const first=[start,...[sidStart,launch].filter(Boolean).map(v=>expShift(v,1))].sort().at(-1);
  if(!expDay(first))return null;
  // Keep the original two-arm key byte-for-byte so upgrades retain existing caches and leases.
  const config={placement:placements[0],controlSids,treatmentSids,first,end,sidStart,launch,start};
  if(arms.length>2)config.membership=arms.map(({role,sids})=>[role,sids]);
  const did=experimentDidWindow(stage,placements[0]);
  if(did){
    const firstDid=[did.start,sidStart&&expShift(sidStart,1)].filter(Boolean).sort().at(-1);
    if(firstDid<first)config.didFirst=firstDid;
  }
  return {config,arms,did};
}
function segmentSpec(row,number){
  if(!row||row.visibility==='private')return null;
  const history=row.segmentHistory||[];
  const stage=number===history.length+1?row:history.find(s=>s.number===number);
  return stage&&experimentSpec(stage);
}

// Commit these statements under the same revision guard as the demand, including A → B → A.
export function experimentConfigWrites(db,company,id,row,guard,args){
  const scoped='company=? AND demand=?',scope=[company,String(id)];
  const stages=row&&row.visibility!=='private'?[...(row.segmentHistory||[]),{...row,number:(row.segmentHistory||[]).length+1}]:[];
  const values=stages.flatMap(stage=>{
    if(!Number.isSafeInteger(stage?.number)||stage.number<1||stage.closed&&!expDay(stage.closed))return [];
    const spec=experimentSpec(stage);
    return spec?[{segment:stage.number,config:JSON.stringify(spec.config),version:crypto.randomUUID(),closed:stage.closed||''}]:[];
  });
  const payload=JSON.stringify(values);
  const trim=db.prepare(`DELETE FROM experiment_runs WHERE ${scoped} AND ${guard} AND segment NOT IN
    (SELECT json_extract(value,'$.segment') FROM json_each(?))`).bind(...scope,...args,payload);
  const sameSeries="json_remove(excluded.config,'$.didFirst')=json_remove(config,'$.didFirst') AND excluded.source=source";
  const fields=['due','lease','failures'].map(k=>k+'=0').concat(['request','cursor','error'].map(k=>k+'=NULL'),
    ['success','aggregation','watermark','last_attempt'].map(k=>k+'=CASE WHEN '+sameSeries+' THEN '+k+' END'));
  const write=db.prepare(`INSERT INTO experiment_runs(company,demand,segment,source,config,version,closed)
    SELECT ?,?,json_extract(j.value,'$.segment'),s.source,json_extract(j.value,'$.config'),json_extract(j.value,'$.version'),json_extract(j.value,'$.closed')
    FROM experiment_sources s,json_each(?) j WHERE s.company=? AND ${guard}
    ON CONFLICT(company,demand,segment) DO UPDATE SET
    version=CASE WHEN ${sameSeries} THEN version ELSE excluded.version END,
    config=excluded.config,source=excluded.source,closed=excluded.closed,${fields.join(',')}
    WHERE excluded.config<>config OR excluded.closed<>closed OR excluded.source<>source`).bind(...scope,payload,company,...args);
  return [trim,write,db.prepare(`DELETE FROM experiment_seed WHERE ${scoped} AND ${guard}`).bind(...scope,...args)];
}

function expRecord(db,company,id){
  const table=company==='default'?'workspace_records':'company_records';
  const where=(company==='default'?'':'company_id=? AND ')+"collection='demands' AND record_id=?";
  const args=company==='default'?[String(id)]:[company,String(id)];
  return {table,where,args,read:db.prepare(`SELECT payload,record_version FROM ${table} WHERE ${where}`).bind(...args)};
}
async function seedExperiments(db,scope){
  const {results}=await db.prepare('SELECT * FROM experiment_seed WHERE (? IS NULL OR company=?) ORDER BY rowid LIMIT 16').bind(scope,scope).all();
  for(const {company,demand} of results){
    const record=expRecord(db,company,demand),row=await expOne(record.read);
    if(!row){await db.batch([db.prepare(`DELETE FROM experiment_seed WHERE company=? AND demand=? AND NOT EXISTS(SELECT 1 FROM ${record.table} WHERE ${record.where})`).bind(company,demand,...record.args)]);continue;}
    const guard=`EXISTS(SELECT 1 FROM ${record.table} WHERE ${record.where} AND record_version IS ?)`;
    await db.batch(experimentConfigWrites(db,company,demand,JSON.parse(row.payload),guard,[...record.args,row.record_version]));
  }
}

export function validateExperimentResponse(input,q){
  const invalid=()=>{throw Error('INVALID_RESPONSE');};
  if(input?.schemaVersion!==1||input.requestId!==q.requestId||input.configVersion!==q.configVersion||
     !['source_group_mean','source_group_sum'].includes(input.aggregation)||!(input.dataThrough===null||expDay(input.dataThrough))||
     !Array.isArray(input.days)||input.days.length!==1+(Date.parse(q.endDate)-Date.parse(q.startDate))/expDayMs)invalid();
  function metrics(value){
    if(!value||!expMetrics.every(k=>Number.isFinite(value[k])&&value[k]>=0))invalid();
    return Object.fromEntries(expMetrics.map(k=>[k,value[k]]));
  }
  const seen=new Set();
  const days=input.days.map(d=>{
    if(!d||!expDay(d.date)||d.date<q.startDate||d.date>q.endDate||seen.has(d.date)||!['ready','pending','no_data'].includes(d.status))invalid();
    if(input.dataThrough&&d.status==='pending'&&d.date<=input.dataThrough)invalid();
    seen.add(d.date);
    const out={date:d.date,status:d.status};
    const grouped=Object.hasOwn(d,'groups'),control=Object.hasOwn(d,'control'),treatment=Object.hasOwn(d,'treatment');
    if(d.status!=='ready'){
      if(grouped||control||treatment)invalid();
    }else if(grouped){
      const ids=q.arms?.map(arm=>arm.id);
      if(control||treatment||!ids?.length||!d.groups||typeof d.groups!=='object'||Array.isArray(d.groups)||
        Object.keys(d.groups).length!==ids.length||!ids.every(id=>Object.hasOwn(d.groups,id)))invalid();
      out.groups=Object.fromEntries(ids.map(id=>[id,metrics(d.groups[id])]));
    }else{
      if(!control||!treatment)invalid();
      out.control=metrics(d.control);out.treatment=metrics(d.treatment);
    }
    return out;
  });
  return {days,aggregation:input.aggregation,dataThrough:input.dataThrough};
}
async function readExperimentJson(response){
  const reader=response.body?.getReader(),chunks=[];let bytes=0;
  if(!reader)throw Error('INVALID_RESPONSE');
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      if((bytes+=value.length)>128*1024){await reader.cancel();throw Error('INVALID_RESPONSE');}
      chunks.push(value);
    }
    const all=new Uint8Array(bytes);let offset=0;
    for(const part of chunks){all.set(part,offset);offset+=part.length;}
    return JSON.parse(new TextDecoder().decode(all));
  }catch(e){if(e.name==='TimeoutError'||e.name==='AbortError')throw e;throw Error('INVALID_RESPONSE');}
}
const expLive='NOT EXISTS(SELECT 1 FROM experiment_seed seed WHERE seed.company=experiment_runs.company AND seed.demand=experiment_runs.demand) AND EXISTS(SELECT 1 FROM experiment_sources s WHERE s.company=experiment_runs.company AND s.source=experiment_runs.source) AND NOT EXISTS(SELECT 1 FROM demand_visibility v WHERE v.company_id=experiment_runs.company AND v.demand_id=CAST(experiment_runs.demand AS INTEGER) AND v.is_private=1)';
async function runExperiment(db,env,job,now,fetcher){
  const {version,company}=job,requestId=crypto.randomUUID(),spec=JSON.parse(job.config);
  const configuredEnd=expMin(spec.end,job.closed&&expShift(job.closed,-1));
  const last=expMin(configuredEnd,expYesterday(now));
  const windowEnded=last===configuredEnd;
  const first=spec.didFirst||spec.first,start=job.cursor||first;
  if(start>last){
    const nextCheck=windowEnded?Number.MAX_SAFE_INTEGER:now+expRetry;
    await db.batch([db.prepare(`UPDATE experiment_runs SET due=? WHERE version=? AND due=? AND cursor IS ? AND closed=? AND config=? AND lease<=? AND ${expLive}`).bind(nextCheck,version,job.due,job.cursor,job.closed,job.config,now)]);return;
  }
  const record=await expOne(expRecord(db,company,job.demand).read);
  const current=record&&segmentSpec(JSON.parse(record.payload),job.segment);
  if(!current||JSON.stringify(current.config)!==job.config)return;
  const {arms}=current;
  // Keep large per-arm replies within the bounded response reader.
  const pageDays=Math.min(31,Math.max(1,Math.floor(512/arms.length)));
  const end=expMin(expShift(start,pageDays-1),last);
  // Claim both the configuration and a global HTTP slot in one transaction.
  const leaseUntil=now+30000;
  const [,claim]=await db.batch([
    db.prepare('DELETE FROM experiment_request_leases WHERE expires<=?').bind(now),
    db.prepare(`UPDATE experiment_runs SET request=?,lease=?,last_attempt=? WHERE version=? AND due=? AND cursor IS ? AND closed=? AND config=? AND lease<=? AND ${expLive}
      AND (SELECT count(*) FROM experiment_request_leases)<2`).bind(requestId,leaseUntil,now,version,job.due,job.cursor,job.closed,job.config,now),
    db.prepare('INSERT INTO experiment_request_leases(request,expires) SELECT request,lease FROM experiment_runs WHERE version=? AND request=?').bind(version,requestId)
  ]);
  if(!claim.meta.changes)return;
  const owned='version=? AND request=? AND '+expLive;
  try{
    const source=registeredSources(env,company).find(s=>s.id===job.source);
    if(!source)throw Error('SOURCE_UNAVAILABLE');
    const q={schemaVersion:1,requestId,configVersion:version,timezone:'Asia/Shanghai',placement:spec.placement,startDate:start,endDate:end,controlSids:spec.controlSids,treatmentSids:spec.treatmentSids,arms};
    const response=await fetcher(source.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json',...(source.token?{Authorization:'Bearer '+source.token}:{})},body:JSON.stringify(q)});
    if(!response.ok){await response.body?.cancel();throw Error(({400:'INVALID_QUERY',401:'ACCESS_DENIED',403:'ACCESS_DENIED',429:'RATE_LIMITED'})[response.status]||'SOURCE_UNAVAILABLE');}
    const result=validateExperimentResponse(await readExperimentJson(response),q);
    if(job.aggregation&&job.aggregation!==result.aggregation)throw Error('INVALID_RESPONSE');
    const at=Date.now(),more=end<last;
    await db.batch([
      db.prepare(`INSERT INTO experiment_days(version,day,payload) SELECT ?,json_extract(value,'$.date'),value FROM json_each(?)
        WHERE EXISTS(SELECT 1 FROM experiment_runs WHERE ${owned}) ON CONFLICT(version,day) DO UPDATE SET payload=excluded.payload`)
        .bind(version,JSON.stringify(result.days),version,requestId),
      db.prepare(`WITH next_page(day) AS (
        SELECT COALESCE(?,(SELECT min(day) FROM experiment_days WHERE version=? AND day BETWEEN ? AND ? AND json_extract(payload,'$.status')='pending'),?)
      ) UPDATE experiment_runs SET lease=0,request=NULL,failures=0,error=NULL,success=?,aggregation=?,watermark=?,
        (cursor,due)=(SELECT day,CASE WHEN ? AND day>? THEN ? ELSE ? END FROM next_page) WHERE ${owned}`)
        .bind(more?expShift(end,1):null,version,first,last,expShift(end,1),at,result.aggregation,result.dataThrough,
          Number(windowEnded),last,Number.MAX_SAFE_INTEGER,more?at+1000:at+expRetry,version,requestId)
    ]);
  }catch(e){
    const code=['INVALID_RESPONSE','INVALID_QUERY','ACCESS_DENIED','RATE_LIMITED','SOURCE_UNAVAILABLE'].includes(e.message)?e.message:
      ['TimeoutError','AbortError'].includes(e.name)?'TIMEOUT':'SOURCE_UNAVAILABLE';
    const failures=['ACCESS_DENIED','INVALID_QUERY'].includes(code)?3:job.failures+1;
    await db.batch([db.prepare(`UPDATE experiment_runs SET request=NULL,lease=0,failures=?,error=?,due=? WHERE ${owned}`)
      .bind(failures,code,Date.now()+expCooldown*2**Math.min(failures-1,1),version,requestId)]);
  }finally{
    await db.batch([db.prepare('DELETE FROM experiment_request_leases WHERE request=?').bind(requestId)]);
  }
}

export async function tickExperimentSources(db,env,fetcher=fetch,now=Date.now(),scope=null){
  if(!env.FLOWDESK_EXPERIMENT_SOURCES)return;
  await seedExperiments(db,scope);
  const {results}=await db.prepare(`SELECT * FROM experiment_runs WHERE failures<3 AND due<=? AND lease<=? AND (? IS NULL OR company=?) AND ${expLive} ORDER BY due,rowid LIMIT 2`).bind(now,now,scope,scope).all();
  await Promise.all(results.map(job=>runExperiment(db,env,job,now,fetcher)));
}

// Resolve only the selected segment. Company mappings and unrelated URLs stay on the server.
function platformDetailUrl(rule,id,segment,stage){
  const key=id+'/'+segment;
  const override=rule?.bySegment&&Object.hasOwn(rule.bySegment,key);
  const pattern=override?rule.bySegment[key]:rule?.template;
  if(typeof pattern!=='string'||!/^https?:\/\/[^/?#{}\\\s]+(?:[/?#]|$)/i.test(pattern))return null;
  const values={experimentId:stage.experimentId,demandId:id,segment};
  let valid=true,usesId=false;
  const result=pattern.replace(/\{([^{}]+)\}/g,(token,name)=>{
    if(override||!Object.hasOwn(values,name)||values[name]==null||values[name]===''||['.','..'].includes(values[name])){
      valid=false;return '';
    }
    if(name!=='segment')usesId=true;
    return encodeURIComponent(String(values[name]));
  });
  if(!valid||!override&&!usesId||/[{}\\]/.test(result))return null;
  try{
    const url=new URL(result);
    return ['https:','http:'].includes(url.protocol)&&url.hostname&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}

export async function experimentSourceApi(request,db,env,company,{manager,readAssigned,principal}){
  const url=new URL(request.url),settings=url.searchParams.get('view')==='settings';
  const setting=()=>expOne(db.prepare('SELECT source FROM experiment_sources WHERE company=?').bind(company));
  if(company!=='default'&&!await expOne(db.prepare('SELECT id FROM company_profiles WHERE id=?').bind(company)))return expReply({error:'公司空间不可用'},403);
  if(request.method==='POST'){
    if(!manager)return expReply({error:'没有操作权限'},403);
    if(request.headers.get('sec-fetch-site')==='cross-site'||!request.headers.get('content-type')?.startsWith('application/json'))return expReply({error:'请从工作台操作'},403);
  }else if(request.method!=='GET')return expReply({error:'不支持的操作'},405);
  if(settings){
    if(!manager)return expReply({error:'没有设置权限'},403);
    const sources=registeredSources(env,company);
    if(request.method==='POST'){
      const body=await request.json().catch(()=>null);
      if(!body||body.source!==null&&!sources.some(s=>s.id===body.source))return expReply({error:'请选择已登记的数据源'},400);
      const table=company==='default'?'workspace_records':'company_records',scope=company==='default'?'':' AND company_id=?';
      const args=company==='default'?[]:[company],changed='COALESCE((SELECT source FROM experiment_sources WHERE company=?),\'\')<>?';
      const params=[company,body.source||''];
      const reset=body.source?'request=NULL,lease=0,failures=0,error=NULL,due=CASE WHEN due=? THEN due ELSE 0 END':'request=NULL,lease=0';
      const stmts=[db.prepare(`UPDATE experiment_runs SET ${reset} WHERE company=? AND ${changed}`)
        .bind(...(body.source?[Number.MAX_SAFE_INTEGER]:[]),company,...params)];
      if(body.source)stmts.push(db.prepare(`INSERT OR IGNORE INTO experiment_seed SELECT ?,record_id FROM ${table} WHERE collection='demands'${scope} AND ${changed}`).bind(company,...args,...params),
        db.prepare('INSERT INTO experiment_sources VALUES(?,?) ON CONFLICT(company) DO UPDATE SET source=excluded.source').bind(company,body.source));
      else stmts.push(db.prepare('DELETE FROM experiment_seed WHERE company=?').bind(company),db.prepare('DELETE FROM experiment_sources WHERE company=?').bind(company));
      await db.batch(stmts);
    }
    return expReply({source:(await setting())?.source||null,sources:sources.map(({id,label})=>({id,label}))});
  }
  if(url.searchParams.get('view')==='availability'){
    if(!manager||request.method!=='GET')return expReply({error:'没有读取权限'},403);
    if(!(await setting()))return expReply({enabled:false});
    const table=company==='default'?'workspace_records':'company_records';
    const {results}=await db.prepare(`SELECT demand,segment,
      (SELECT MAX(day) FROM experiment_days WHERE version=experiment_runs.version AND day BETWEEN json_extract(experiment_runs.config,'$.first') AND ? AND json_extract(payload,'$.status')='ready') latest
      FROM experiment_runs JOIN ${table} r ON r.record_id=experiment_runs.demand AND r.collection='demands'
      ${company==='default'?'':'AND r.company_id=experiment_runs.company'}
      WHERE company=? AND segment=COALESCE(json_array_length(r.payload,'$.segmentHistory'),0)+1
      AND COALESCE(json_extract(r.payload,'$.visibility'),'')<>'private' AND ${expLive}`).bind(expYesterday(Date.now()),company).all();
    return expReply({enabled:true,runs:results});
  }
  const id=url.searchParams.get('id'),segment=Number(url.searchParams.get('segment'));
  if(!/^[1-9]\d*$/.test(id||'')||!Number.isSafeInteger(segment)||segment<1)return expReply({error:'请选择有效的实验段'},400);
  if(!manager&&(!readAssigned||!(await readAssigned(id))))return expReply({error:'当前没有可查看的实验'},403);
  if(url.searchParams.get('view')==='platform-link'){
    if(request.method!=='GET')return expReply({error:'仅支持读取平台链接'},405);
    if(!env.FLOWDESK_EXPERIMENT_PLATFORM_LINKS)return expReply({url:null});
    const registry=JSON.parse(env.FLOWDESK_EXPERIMENT_PLATFORM_LINKS);
    if(!registry||!Object.hasOwn(registry,company))return expReply({url:null});
    const record=expRecord(db,company,id);
    const item=await expOne(db.prepare(`SELECT r.payload FROM ${record.table} r WHERE ${record.where}
      AND NOT EXISTS(SELECT 1 FROM demand_visibility v WHERE v.company_id=? AND v.demand_id=? AND v.is_private=1 AND v.principal<>?)`)
      .bind(...record.args,company,Number(id),principal||''));
    const row=item&&JSON.parse(item.payload),history=row?.segmentHistory||[];
    const stage=segment===history.length+1?row:history.find(s=>s.number===segment);
    if(!stage)return expReply({error:'当前没有可查看的实验段'},404);
    return expReply({url:platformDetailUrl(registry[company],id,segment,stage)});
  }
  const sourceId=(await setting())?.source;
  if(!sourceId)return expReply({enabled:false});
  const source=registeredSources(env,company).find(s=>s.id===sourceId),record=expRecord(db,company,id),stored=await expOne(record.read);
  const row=stored&&JSON.parse(stored.payload);
  const hidden=await expOne(db.prepare('SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=? AND is_private=1').bind(company,Number(id)));
  if(!row||hidden||row.visibility==='private')return expReply({error:'当前没有可查看的实验'},404);
  const current=segmentSpec(row,segment);
  if(!current)return expReply({enabled:true,state:'unsupported'});
  const {config:spec,arms,did}=current;
  const run=await expOne(db.prepare(`SELECT * FROM experiment_runs WHERE company=? AND demand=? AND segment=? AND config=? AND ${expLive}`).bind(company,id,segment,JSON.stringify(spec)));
  if(!run)return expReply({enabled:true,state:'loading',source:source?.label||sourceId});
  const now=Date.now(),last=expMin(spec.end,run.closed&&expShift(run.closed,-1),expYesterday(now));
  const didView=url.searchParams.get('view')==='did';
  const window=didView&&did?{start:did.start,intervention:did.intervention,end:did.end}:null;
  const first=window?[window.start,spec.didFirst||spec.first].sort().at(-1):spec.first;
  const until=window?expMin(last,window.end):last;
  if(request.method==='POST'){
    const body=await request.json().catch(()=>null);
    if(body?.configVersion!==run.version)return expReply({error:'实验配置已变更，请重新查看'},409);
    if(until>=first){
      const [changed]=await db.batch([db.prepare(`UPDATE experiment_runs SET due=0,cursor=NULL,failures=0 WHERE version=? AND lease<=? AND (error IS NULL OR due<=?) AND (last_attempt IS NULL OR last_attempt<=?) AND ${expLive}`).bind(run.version,now,now,now-expCooldown)]);
      if(!changed.meta.changes)return expReply({error:'已在取数或刚刚查询过，请稍后再试'},429);
    }
    return expReply({accepted:true},202);
  }
  const before=url.searchParams.get('before');
  if(before&&!expDay(before))return expReply({error:'无效日期'},400);
  const end=expMin(until,before&&expShift(before,-1)),start=[first,expShift(end,-89)].sort().at(-1);
  let days=[],older=null;
  const liveDays=`version=? AND day BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM experiment_runs WHERE version=? AND ${expLive})`;
  if(didView){
    // Missing observations count against coverage without materializing a row for every missing date.
    if(window){
      const {results}=await db.prepare(`SELECT payload FROM experiment_days WHERE ${liveDays} AND json_extract(payload,'$.status')='ready' ORDER BY day DESC LIMIT 91`)
        .bind(run.version,first,end,run.version).all();
      days=results.slice(0,90).reverse().map(r=>JSON.parse(r.payload));
      if(results.length>90)older=days[0].date;
    }
  }else{
    const {results}=await db.prepare(`SELECT payload FROM experiment_days WHERE ${liveDays} ORDER BY day`).bind(run.version,start,end,run.version).all();
    const saved=new Map(results.map(r=>{const d=JSON.parse(r.payload);return [d.date,d];}));
    for(let date=start;date<=end;date=expShift(date,1))days.push(saved.get(date)||{date,status:'pending'});
    if(start>first)older=start;
  }
  // Summaries always cover the segment. Only daily detail is paged.
  let periodGroups;
  if(!didView&&spec.first<expShift(last,-89)){
    const totals=expMetrics.map(key=>`SUM(json_extract(g.value,'$.${key}')) AS ${key}`).join(',');
    const {results}=await db.prepare(`SELECT (json_type(d.payload,'$.groups') IS NOT NULL) split,g.key id,
      MIN(d.day) first,MAX(d.day) last,COUNT(*) n,${totals}
      FROM experiment_days d JOIN json_each(COALESCE(json_extract(d.payload,'$.groups'),
        json_object('control',json_extract(d.payload,'$.control'),'treatment',json_extract(d.payload,'$.treatment')))) g
      WHERE d.version=? AND d.day BETWEEN ? AND ? AND json_extract(d.payload,'$.status')='ready'
        AND EXISTS(SELECT 1 FROM experiment_runs WHERE version=? AND ${expLive})
      GROUP BY split,g.key`).bind(run.version,spec.first,last,run.version).all();
    periodGroups=results;
  }
  return expReply({enabled:true,source:source?.label||sourceId,configVersion:run.version,placement:spec.placement,arms:arms.map(({id,role,name})=>({id,role,name})),state:until<first?'pending':run.request||run.due===0?'loading':run.error?'failed':!run.success?'loading':'ready',
    error:run.error,paused:run.failures>=3,lastAttempt:run.last_attempt,lastSuccess:run.success,dataThrough:run.watermark,aggregation:run.aggregation,periodGroups,...(didView?{didWindow:window}:{}),days,older,canRefresh:!!manager&&until>=first});
}
