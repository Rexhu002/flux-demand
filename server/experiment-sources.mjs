import '../dist/project-docs.js';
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

function experimentDidWindow(stage,placements){
  if(!Array.isArray(stage.didWindows))return null;
  const metricLabel=metric=>metric==='点击率'||/^ctr$/i.test(metric)?'CTR':metric;
  const windows=stage.didWindows.map(w=>{
    if(!w||w.endMode!=='segment'||!expDay(w.intervention))return w;
    const limit=expMin(stage.expEnd,stage.closed&&expShift(stage.closed,-1));
    return {...w,end:limit||[expYesterday(Date.now()),w.intervention].sort().at(-1)};
  });
  return windows.find(w=>w&&w.experimentId===(stage.experimentId||'')&&metricLabel(w.metric)===metricLabel(stage.primaryMetric||'消耗')&&
    (w.unit||'')===(stage.unit||(stage.primaryMetric?'':'元'))&&[w.start,w.intervention,w.end].every(expDay)&&w.start<w.intervention&&w.intervention<=w.end&&
    (!w.baselineEnd||expDay(w.baselineEnd)&&w.start<=w.baselineEnd&&w.baselineEnd<w.intervention)&&
    (!w.placements?.length||w.placements.some(p=>placements.includes(p))));
}

function experimentArms(configured){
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
  return arms;
}

function experimentSpec(stage){
  const raw=stage.trackingPlacements??stage.placements,configured=stage.experimentArms;
  if(!Array.isArray(raw)||raw.some(p=>typeof p!=='string'||p.trim().length>120))return null;
  const placements=[...new Set(raw.map(p=>p.trim()).filter(Boolean))].sort();
  if(!placements.length||!Array.isArray(configured)||configured.length<2)return null;
  const arms=experimentArms(configured);
  if(!arms)return null;
  const union=role=>arms.filter(a=>a.role===role).flatMap(a=>a.sids).sort();
  const controlSids=union('control'),treatmentSids=union('treatment');
  if(!controlSids.length||!treatmentSids.length)return null;
  const sidStart=stage.sidStart||stage.start||'',launch=stage.launchDate||'',start=stage.expStart||'',end=stage.expEnd||'';
  if(![sidStart,launch,start,end].every(v=>!v||expDay(v))||!(sidStart||launch||start))return null;
  const inherited=stage.expStartMode==='inherit';
  if(inherited&&(!sidStart||!start||start>=sidStart||!Array.isArray(stage.priorSwitchDays)))return null;
  const first=[start,...[!inherited&&sidStart,launch].filter(Boolean).map(v=>expShift(v,1))].sort().at(-1);
  if(!expDay(first))return null;
  // Keep the original two-arm key byte-for-byte so upgrades retain existing caches and leases.
  const config={placement:placements[0],controlSids,treatmentSids,first,end,sidStart,launch,start};
  if(inherited)config.excludedDays=[...stage.priorSwitchDays,sidStart];
  if(placements.length>1)config.placements=placements;
  if(arms.length>2)config.membership=arms.map(({role,sids})=>[role,sids]);
  const did=experimentDidWindow(stage,placements);
  if(did){
    const firstSegment=(stage.number||1+(stage.segmentHistory||[]).length)===1;
    const earlier=firstSegment&&did.intervention>=sidStart&&did.baselineScope==='same-sids';
    const firstDid=earlier?did.start:[did.start,sidStart&&expShift(sidStart,1)].filter(Boolean).sort().at(-1);
    if(firstDid<first)config.didFirst=firstDid;
  }
  return {config,arms,did,stage};
}
// Local analysis agents reuse the read-only source's segment, arm IDs and full-day fences.
// This is a projection only. No experiment source registration or scheduled task is required.
export function agentExperimentWindow(row,now=Date.now()){
  const segment=1+(row.segmentHistory?.length||0);
  const spec=experimentSpec({...row,number:segment});
  if(!spec)return null;
  const {config,arms,did}=spec,placements=config.placements||[config.placement];
  const endDate=expMin(expYesterday(now),config.end),excludedDates=config.excludedDays||[];
  const planned=new Map(row.experimentArms.flatMap(a=>a.sid.split(/[,，、]/).map(s=>[s.trim(),a.share??null])));
  const allowed=did?.placements?.length?placements.filter(p=>did.placements.includes(p)):placements;
  const window=overviewSpec('','',config,arms,did,endDate,allowed);
  return {segment,placements,arms:arms.map(a=>({...a,plannedPercent:planned.get(a.sids[0])})),
    sidStart:config.sidStart||null,launchDate:config.launch||null,configuredEnd:config.end||null,
    ordinary:{startDate:config.first,endDate,excludedDates},
    did:did?{startDate:window.didStart,baselineEnd:window.preEnd,intervention:window.cut,
      endDate:window.didEnd,placements:allowed,excludedDates:[...new Set([window.cut,config.sidStart,config.launch].filter(Boolean))].sort()}:null};
}
function segmentSpec(row,number){
  if(!row||row.visibility==='private')return null;
  const history=row.segmentHistory||[];
  const stage=number===history.length+1?row:history.find(s=>s.number===number);
  return stage&&experimentSpec(stage);
}

function experimentClosedDay(row,stage){
  if(stage.closed)return stage.closed;
  if(!row.archived&&row.state!=='已结束')return '';
  const changed=Date.parse(row.updated)||Date.parse(row.created);
  const fallback=Number.isFinite(changed)?new Date(changed+8*3600000).toISOString().slice(0,10):expYesterday(Date.now());
  const end=[row.externalEnd,row.demandEnd,row.collected,row.expEnd,fallback].find(expDay);
  return expShift(end,1);
}
// Commit these statements under the same revision guard as the demand, including A → B → A.
export function experimentConfigWrites(db,company,id,row,guard,args){
  const scoped='company=? AND demand=?',scope=[company,String(id)];
  const stages=row&&row.visibility!=='private'?[...(row.segmentHistory||[]),{...row,number:(row.segmentHistory||[]).length+1}]:[];
  const values=stages.flatMap(stage=>{
    if(!Number.isSafeInteger(stage?.number)||stage.number<1||stage.closed&&!expDay(stage.closed))return [];
    const spec=experimentSpec(stage);
    return spec?[{segment:stage.number,config:JSON.stringify(spec.config),version:crypto.randomUUID(),closed:experimentClosedDay(row,stage)}]:[];
  });
  const payload=JSON.stringify(values);
  // Keep an inferred legacy cutoff fixed when an unrelated edit changes row.updated.
  const keepInferred=Boolean(row&&(row.archived||row.state==='已结束')&&![row.externalEnd,row.demandEnd,row.collected,row.expEnd].some(expDay));
  const currentSegment=stages.at(-1)?.number;
  const closingDate=keepInferred?`CASE WHEN json_extract(j.value,'$.segment')=? THEN coalesce((SELECT nullif(old.closed,'') FROM experiment_runs old
    WHERE old.company=s.company AND old.demand=? AND old.segment=json_extract(j.value,'$.segment')),json_extract(j.value,'$.closed')) ELSE json_extract(j.value,'$.closed') END`:"json_extract(j.value,'$.closed')";
  const trim=db.prepare(`DELETE FROM experiment_runs WHERE ${scoped} AND ${guard} AND segment NOT IN
    (SELECT json_extract(value,'$.segment') FROM json_each(?))`).bind(...scope,...args,payload);
  const sameSeries="json_remove(excluded.config,'$.didFirst')=json_remove(config,'$.didFirst') AND excluded.source=source";
  const fields=['due','lease','failures','failure_streak'].map(k=>k+'=0').concat(['request','cursor','error'].map(k=>k+'=NULL'),
    ['success','aggregation','watermark','last_attempt','placement_meta'].map(k=>k+'=CASE WHEN '+sameSeries+' THEN '+k+' END'));
  const write=db.prepare(`INSERT INTO experiment_runs(company,demand,segment,source,config,version,closed)
    SELECT ?,?,json_extract(j.value,'$.segment'),s.source,json_extract(j.value,'$.config'),json_extract(j.value,'$.version'),${closingDate}
    FROM experiment_sources s,json_each(?) j WHERE s.company=? AND ${guard}
    ON CONFLICT(company,demand,segment) DO UPDATE SET
    version=CASE WHEN ${sameSeries} THEN version ELSE excluded.version END,
    config=excluded.config,source=excluded.source,closed=excluded.closed,${fields.join(',')}
    WHERE excluded.config<>config OR excluded.closed<>closed OR excluded.source<>source`).bind(...scope,...(keepInferred?[currentSegment??0,String(id)]:[]),payload,company,...args);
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

function placementDayStatus(entries){
  if(entries.some(p=>p.status==='pending'))return 'pending';
  return entries.some(p=>p.status==='no_data')?'no_data':'ready';
}
function exactPlacementMap(value,names){
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===names.length&&names.every(n=>Object.hasOwn(value,n));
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
  const places=q.placements===undefined?[q.placement]:q.placements;
  if(!Array.isArray(places)||!places.length||places.some(p=>typeof p!=='string'||!p.trim()||p!==p.trim()||p.length>120)||
    !places.includes(q.placement)||new Set(places).size!==places.length)invalid();
  let meta=null;
  if(Object.hasOwn(input,'placementMeta')){
    if(!exactPlacementMap(input.placementMeta,places))invalid();
    meta=Object.fromEntries(places.map(p=>{
      const v=input.placementMeta[p];
      if(!v||!(v.dataThrough===null||expDay(v.dataThrough))||
        (v.error!=null&&!['TIMEOUT','SOURCE_UNAVAILABLE','RATE_LIMITED','ACCESS_DENIED','INVALID_QUERY'].includes(v.error)))invalid();
      return [p,{dataThrough:v.dataThrough,error:v.error||null}];
    }));
    const marks=Object.values(meta).map(v=>v.dataThrough);
    if(input.dataThrough!==(marks.includes(null)?null:expMin(...marks)))invalid();
  }
  function entry(d,date,place){
    if(!d||!['ready','pending','no_data'].includes(d.status)||Object.hasOwn(d,'placements')||
      ['metrics',...expMetrics].some(k=>Object.hasOwn(d,k)))invalid();
    const mark=meta?meta[place].dataThrough:input.dataThrough;
    if(d.status==='pending'&&mark&&date<=mark||meta?.[place]?.error&&d.status!=='pending')invalid();
    const out={status:d.status};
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
  }
  const seen=new Set();
  const days=input.days.map(d=>{
    if(!d||!expDay(d.date)||d.date<q.startDate||d.date>q.endDate||seen.has(d.date))invalid();
    seen.add(d.date);
    if(!Object.hasOwn(d,'placements')){
      if(places.length!==1||meta?.[places[0]]?.error)invalid();
      return {date:d.date,...entry(d,d.date,places[0])};
    }
    if(!exactPlacementMap(d.placements,places)||['groups','control','treatment','metrics',...expMetrics].some(k=>Object.hasOwn(d,k)))invalid();
    const values=Object.fromEntries(places.map(p=>[p,entry(d.placements[p],d.date,p)]));
    if(placementDayStatus(Object.values(values))!==d.status)invalid();
    if(places.length===1){
      if(meta?.[places[0]]?.error)throw Error(meta[places[0]].error);
      return {date:d.date,...values[places[0]]};
    }
    return {date:d.date,status:d.status,placements:values};
  });
  return {days,aggregation:input.aggregation,dataThrough:input.dataThrough,...(meta?{placementMeta:meta}:{})};
}

// Keep a failed placement's prior observations. Retry markers are independent of cached day status.
async function mergePlacementPage(db,job,result,names,at){
  const previous=JSON.parse(job.placement_meta||'{}');
  const meta=Object.fromEntries(names.map(name=>{
    const status=result.placementMeta?.[name];
    if(status?.error)return [name,{dataThrough:previous[name]?.dataThrough??null,lastSuccess:previous[name]?.lastSuccess??null}];
    return [name,{dataThrough:status?status.dataThrough:result.dataThrough,lastSuccess:at}];
  }));
  const failed=names.filter(name=>result.placementMeta?.[name]?.error);
  if(failed.length===names.length)throw Error(result.placementMeta[failed[0]].error);
  if(failed.length){
    const dates=result.days.map(d=>d.date).sort();
    const {results}=await db.prepare('SELECT day,payload FROM experiment_days WHERE version=? AND day BETWEEN ? AND ?')
      .bind(job.version,dates[0],dates.at(-1)).all();
    const prior=new Map(results.map(row=>[row.day,JSON.parse(row.payload)]));
    for(const day of result.days){
      for(const name of failed){
        day.placements[name]={...(prior.get(day.date)?.placements?.[name]||{status:'pending'}),refreshError:result.placementMeta[name].error};
      }
      day.retry=true;
      day.status=placementDayStatus(Object.values(day.placements));
    }
  }
  return JSON.stringify(meta);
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
  // Keep adapter requests contiguous and never fetch or wait for mixed switch days.
  const excluded=spec.excludedDays||[];
  const advance=day=>{while(excluded.includes(day))day=expShift(day,1);return day;};
  const first=spec.didFirst||spec.first,start=advance(job.cursor||first);
  if(start>last){
    const nextCheck=windowEnded?Number.MAX_SAFE_INTEGER:now+expRetry;
    await db.batch([db.prepare(`UPDATE experiment_runs SET due=? WHERE version=? AND due=? AND cursor IS ? AND closed=? AND config=? AND lease<=? AND ${expLive}`).bind(nextCheck,version,job.due,job.cursor,job.closed,job.config,now)]);return;
  }
  const record=await expOne(expRecord(db,company,job.demand).read);
  const current=record&&segmentSpec(JSON.parse(record.payload),job.segment);
  if(!current||JSON.stringify(current.config)!==job.config)return;
  const {arms}=current,placements=spec.placements||[spec.placement];
  // Keep large per-arm replies within the bounded response reader.
  const pageDays=Math.min(31,Math.max(1,Math.floor(512/(arms.length*placements.length))));
  const cut=excluded.find(d=>d>start);
  const end=expMin(expShift(start,pageDays-1),last,cut&&expShift(cut,-1));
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
    const q={schemaVersion:1,requestId,configVersion:version,timezone:'Asia/Shanghai',placement:spec.placement,placements,startDate:start,endDate:end,controlSids:spec.controlSids,treatmentSids:spec.treatmentSids,arms};
    const response=await fetcher(source.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'Content-Type':'application/json',...(source.token?{Authorization:'Bearer '+source.token}:{})},body:JSON.stringify(q)});
    if(!response.ok){await response.body?.cancel();throw Error(({400:'INVALID_QUERY',401:'ACCESS_DENIED',403:'ACCESS_DENIED',429:'RATE_LIMITED'})[response.status]||'SOURCE_UNAVAILABLE');}
    const result=validateExperimentResponse(await readExperimentJson(response),q);
    if(job.aggregation&&job.aggregation!==result.aggregation)throw Error('INVALID_RESPONSE');
    const at=Date.now(),next=advance(expShift(end,1)),more=next<=last;
    const placementMeta=spec.placements?await mergePlacementPage(db,job,result,placements,at):null;
    await db.batch([
      db.prepare(`INSERT INTO experiment_days(version,day,payload) SELECT ?,json_extract(value,'$.date'),value FROM json_each(?)
        WHERE EXISTS(SELECT 1 FROM experiment_runs WHERE ${owned}) ON CONFLICT(version,day) DO UPDATE SET payload=excluded.payload`)
        .bind(version,JSON.stringify(result.days),version,requestId),
      db.prepare(`WITH next_page(day) AS (
        SELECT COALESCE(?,(SELECT min(day) FROM experiment_days WHERE version=? AND day BETWEEN ? AND ? AND (json_extract(payload,'$.status')='pending' OR json_extract(payload,'$.retry')=1)),?)
      ) UPDATE experiment_runs SET lease=0,request=NULL,failures=0,failure_streak=0,error=NULL,success=?,aggregation=?,watermark=?,placement_meta=?,
        (cursor,due)=(SELECT day,CASE WHEN ? AND day>? THEN ? ELSE ? END FROM next_page) WHERE ${owned}`)
        .bind(more?next:null,version,first,last,next,at,result.aggregation,result.dataThrough,placementMeta,
          Number(windowEnded),last,Number.MAX_SAFE_INTEGER,more?at+1000:at+expRetry,version,requestId)
    ]);
  }catch(e){
    const code=['TIMEOUT','INVALID_RESPONSE','INVALID_QUERY','ACCESS_DENIED','RATE_LIMITED','SOURCE_UNAVAILABLE'].includes(e.message)?e.message:
      ['TimeoutError','AbortError'].includes(e.name)?'TIMEOUT':'SOURCE_UNAVAILABLE';
    const failures=['ACCESS_DENIED','INVALID_QUERY'].includes(code)?3:job.failures+1;
    await db.batch([db.prepare(`UPDATE experiment_runs SET request=NULL,lease=0,failures=?,failure_streak=failure_streak+1,error=?,due=? WHERE ${owned}`)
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

const expRunStates=['running','queued','failed','paused','ready','ended'];

// A confirmed no-data day is complete. A missing day or placement retry is still outstanding.
const coverageFirst="json_extract(experiment_runs.config,'$.first')";
const coverageLast="min(date('now','+8 hours','-1 day'),coalesce(nullif(json_extract(experiment_runs.config,'$.end'),''),'9999-12-31'),coalesce(date(nullif(experiment_runs.closed,''),'-1 day'),'9999-12-31'))";
const coverageExpected=`max(0,cast(julianday(${coverageLast})-julianday(${coverageFirst}) as integer)+1-
  (SELECT count(*) FROM json_each(experiment_runs.config,'$.excludedDays') WHERE value BETWEEN ${coverageFirst} AND ${coverageLast}))`;
const coveredDays=(condition)=>`(SELECT count(*) FROM experiment_days cd WHERE cd.version=experiment_runs.version AND cd.day BETWEEN ${coverageFirst} AND ${coverageLast} AND coalesce(json_extract(cd.payload,'$.retry'),0)=0 AND ${condition})`;
const pairedDays=coveredDays("json_extract(cd.payload,'$.status')='ready'");
const confirmedDays=coveredDays("json_extract(cd.payload,'$.status') IN ('ready','no_data')");
const coverageLate=`(${coverageExpected} > ${confirmedDays})`;
async function experimentRunList(db,env,company,params,sourceId){
  const numberParam=(key,otherwise)=>params.has(key)&&!/^\d+$/.test(params.get(key))?NaN:Number(params.get(key)??otherwise);
  const page=numberParam('page',1),size=numberParam('pageSize',50),pageSize=Math.min(size,200);
  const status=params.get('status')||'',source=params.get('source')||'',archived=params.get('includeArchived')||'false';
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(size)||size<1||!Number.isSafeInteger(page*pageSize)||
    status&&status!=='attention'&&!expRunStates.includes(status)||!['true','false'].includes(archived))return expReply({error:'无效的分页或筛选条件'},400);
  const filters=[],bindings=[];
  if(params.get('archivedActive')==='1')filters.push("AND coalesce(json_extract(r.payload,'$.archived'),0)=1 AND (experiment_runs.due<"+Number.MAX_SAFE_INTEGER+" OR experiment_runs.failures>0)");
  const unpaired=params.get('coverage')==='unpaired';
  const missingPair="(json_extract(cd.payload,'$.status')='no_data' OR EXISTS(SELECT 1 FROM json_each(cd.payload,'$.placements') pp WHERE json_extract(pp.value,'$.status')='no_data'))";
  if(unpaired)filters.push(`AND EXISTS(SELECT 1 FROM experiment_days cd WHERE cd.version=experiment_runs.version AND cd.day BETWEEN ${coverageFirst} AND ${coverageLast} AND ${missingPair})`);
  if(params.get('coverage')==='late')filters.push('AND '+coverageLate);
  for(const [param,column] of [['demandId','demand'],['segment','segment']]){
    if(!params.has(param))continue;
    const value=numberParam(param,0);
    if(!Number.isSafeInteger(value)||value<1)return expReply({error:'无效的需求或分段'},400);
    filters.push('AND experiment_runs.'+column+'=?');
    bindings.push(column==='demand'?String(value):value);
  }
  const sources=registeredSources(env,company).map(({id,label})=>({id,label}));
  const base={enabled:!!sourceId,sources,page,pageSize,canOperate:true};
  if(!sourceId)return expReply({...base,total:0,runs:[]});
  const now=Date.now(),local=company==='default',table=local?'workspace_records':'company_records';
  const order='next_at IS NULL,next_at,demand_id,segment';
  const attention=status==='attention'?` OR status IN ('failed','paused') OR (places IS NOT NULL AND EXISTS(
    SELECT 1 FROM experiment_days d JOIN json_each(d.payload,'$.placements') p
    WHERE d.version=classified.version AND d.day BETWEEN classified.query_start AND classified.last_day
      AND json_extract(d.payload,'$.retry')=1 AND json_extract(p.value,'$.refreshError') IS NOT NULL))`:'';

  // A single snapshot supplies the count and the requested page, including an empty last page.
  const {results}=await db.prepare(`WITH visible AS (
    SELECT CAST(demand AS INTEGER) demand_id,json_extract(r.payload,'$.title') title,segment,
      coalesce(json_extract(r.payload,'$.archived'),0) archived,source,version,due,cursor,last_attempt,success,
      failures,failure_streak,error,watermark,placement_meta,lease,json_extract(config,'$.placement') place,
      json_extract(config,'$.placements') places,json_extract(config,'$.first') report_start,
      coalesce(json_extract(config,'$.didFirst'),json_extract(config,'$.first')) query_start,
      min(?,coalesce(nullif(json_extract(config,'$.end'),''),'9999-12-31'),coalesce(date(nullif(closed,''),'-1 day'),'9999-12-31')) last_day,
      (lease>? AND EXISTS(SELECT 1 FROM experiment_request_leases l WHERE l.request=experiment_runs.request AND l.expires>?)) in_flight
    FROM experiment_runs JOIN ${table} r ON r.collection='demands' AND r.record_id=demand ${local?'':'AND r.company_id=experiment_runs.company'}
    WHERE company=? ${filters.join(' ')} AND (?='' OR source=?) AND (? OR NOT coalesce(json_extract(r.payload,'$.archived'),0))
      AND coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private' AND ${expLive}
  ), classified AS (
    SELECT *,CASE WHEN in_flight THEN 'running' WHEN failures>=3 THEN 'paused' WHEN failures>0 THEN 'failed'
      WHEN due=${Number.MAX_SAFE_INTEGER} THEN 'ended'
      WHEN due<=? OR success IS NULL OR cursor IS NULL OR cursor<=last_day THEN 'queued' ELSE 'ready' END status,
      CASE WHEN in_flight OR failures>=3 OR due=${Number.MAX_SAFE_INTEGER} THEN NULL WHEN due=0 THEN ? ELSE due END next_at
    FROM visible
  ), filtered AS (SELECT * FROM classified WHERE ?='' OR status=?${attention}),
  slice AS (SELECT * FROM filtered ORDER BY ${order} LIMIT ? OFFSET ?)
  SELECT counts.total,slice.*,
    ${unpaired?`(SELECT json_group_array(json_object('date',day,'places',json(places))) FROM (
      SELECT cd.day,(SELECT json_group_array(pp.key) FROM json_each(cd.payload,'$.placements') pp WHERE json_extract(pp.value,'$.status')='no_data') places
      FROM experiment_days cd WHERE cd.version=slice.version AND cd.day BETWEEN slice.report_start AND slice.last_day AND ${missingPair}
      ORDER BY cd.day DESC LIMIT 10))`:"'[]'"} unpaired_days,
    (SELECT json_group_object(name,code) FROM (
       SELECT p.key name,json_extract(p.value,'$.refreshError') code,max(d.day) latest
       FROM experiment_days d JOIN json_each(d.payload,'$.placements') p
       WHERE slice.places IS NOT NULL AND d.version=slice.version AND d.day BETWEEN slice.query_start AND slice.last_day
         AND json_extract(d.payload,'$.retry')=1 AND json_extract(p.value,'$.refreshError') IS NOT NULL GROUP BY p.key
    )) place_errors
  FROM (SELECT count(*) total FROM filtered) counts LEFT JOIN slice ON 1 ORDER BY ${order}`)
    .bind(expYesterday(now),now,now,company,...bindings,source,source,Number(archived==='true'||params.get('archivedActive')==='1'),now,now,status,status,pageSize,(page-1)*pageSize).all();
  const labels=new Map(sources.map(s=>[s.id,s.label]));
  const runs=results.filter(r=>r.version!=null).map(r=>{
    const places=JSON.parse(r.places||'null'),meta=JSON.parse(r.placement_meta||'{}');
    return {demandId:r.demand_id,title:r.title,segment:r.segment,archived:!!r.archived,placement:places||r.place,
      source:r.source,sourceLabel:labels.get(r.source)??r.source,configVersion:r.version,status:r.status,inFlight:!!r.in_flight,
      nextAttemptAt:r.next_at,lastAttemptAt:r.last_attempt,lastSuccessAt:r.success,consecutiveFailures:r.failure_streak,
      errorCode:r.error,dataThrough:places?Object.fromEntries(places.map(p=>[p,meta[p]?.dataThrough??null])):r.watermark,
      placementErrors:JSON.parse(r.place_errors||'{}'),...(unpaired?{unpairedDays:JSON.parse(r.unpaired_days)}:{}),
      canRefresh:r.last_day>=r.report_start&&r.lease<=now&&(!r.error||r.due<=now)&&(r.last_attempt==null||r.last_attempt<=now-expCooldown)};
  });
  return expReply({...base,total:results[0].total,runs});
}

// didFirst already incorporates segment eligibility and explicit same-SID baseline backfill.
function didReadStart(config,window){
  return [window.start,config.didFirst||config.first,config.excludedDays?expShift(config.sidStart,1):''].sort().at(-1);
}

// Sum base metrics over all configured placements before comparing groups. An incomplete
// date or a date mixing incompatible split/merged arms cannot contribute a partial total.
// Specs are built exclusively from freshly authorized runs. Only the aggregate
// for one immutable configuration + window is reusable, never membership or the
// selection of demands. D1 does not share process memory across requests.
async function segmentOverviews(db,specs){
  if(!db.readMemo)return computeSegmentOverviews(db,specs);
  const results=new Map(),pending=[],entries=new Map();
  for(const spec of specs){
    const memo=db.readMemo('overview/'+JSON.stringify(spec));
    if(memo.value)results.set(spec.version,JSON.parse(memo.value));
    else{pending.push(spec);entries.set(spec.version,memo);}
  }
  if(pending.length){
    for(const [version,overview] of await computeSegmentOverviews(db,pending)){
      entries.get(version).put(JSON.stringify(overview));
      results.set(version,overview);
    }
  }
  return results;
}
async function computeSegmentOverviews(db,specs){
  const overviews=new Map();
  if(!specs.length)return overviews;
  for(const s of specs)overviews.set(s.version,{first:s.first,last:s.last,places:s.places.length,pairs:[],didPairs:[]});
  const raw=expMetrics.map(k=>`sum(g.value->>'$.${k}') ${k}`).join(',');
  const sums=expMetrics.flatMap(k=>['a','b'].map(side=>`sum(${side}.${k}) ${side}_${k}`));
  const ratios={ctr:['clicks','impressions',100],cvr:['deep','clicks',100],cpa:['spend','deep',1]};
  for(const [k,[num,den,factor]] of Object.entries(ratios)){
    const valid=`a.${den}>0 AND b.${den}>0`;
    for(const side of ['a','b'])sums.push(`avg(CASE WHEN ${valid} THEN ${factor}.0*${side}.${num}/${side}.${den} END) ${side}_${k}`);
    for(const fn of ['count','min','max'])sums.push(`${fn}(CASE WHEN ${valid} THEN a.day END) ${fn}_${k}`);
  }
  const {results}=await db.prepare(`WITH windows AS MATERIALIZED (
    SELECT w.value s,version FROM json_each(?) w JOIN experiment_runs ON version=w.value->>'$.version'
    WHERE company=w.value->>'$.company' AND ${expLive}
  ), blocks AS (
    SELECT w.version,w.s,d.day,p.value body FROM windows w JOIN experiment_days d ON d.version=w.version
      AND d.day BETWEEN w.s->>'$.from' AND w.s->>'$.last'
    JOIN json_each(coalesce(d.payload->'$.placements',json_array(json(d.payload)))) p
    WHERE p.value->>'$.status'='ready' AND (d.payload->'$.placements' IS NULL OR p.key IN (SELECT value FROM json_each(w.s,'$.places')))
      AND (w.s->'$.excluded' IS NULL OR d.day NOT IN (SELECT value FROM json_each(w.s,'$.excluded')))
  ), daily AS MATERIALIZED (
    SELECT version,s,day,
      CASE WHEN body->'$.groups' IS NULL AND json_array_length(s,'$.arms')=2 THEN
        CASE g.key WHEN 'control' THEN s->>'$.controlId' ELSE s->>'$.treatmentId' END ELSE g.key END arm,
      count(*) placeCount,${raw} FROM blocks JOIN json_each(coalesce(body->'$.groups',json_object('control',body->'$.control','treatment',body->'$.treatment'))) g
    GROUP BY version,day,arm
  ), phases AS (
    SELECT *, 'ab' phase FROM daily WHERE day BETWEEN s->>'$.first' AND coalesce(s->>'$.through',s->>'$.last') AND placeCount=json_array_length(s,'$.places')
    UNION ALL SELECT *, CASE WHEN placeCount=json_array_length(s,'$.places') THEN '' ELSE 'partial-' END
      || CASE WHEN day<s->>'$.cut' THEN 'pre' ELSE 'post' END FROM daily
    WHERE day BETWEEN s->>'$.didStart' AND s->>'$.didEnd' AND (day<=s->>'$.preEnd' OR day>s->>'$.cut')
      AND day NOT IN (s->>'$.launch',s->>'$.sidStart',s->>'$.cut')
  ) SELECT a.version,a.phase,a.arm control,b.arm treatment,count(*) n,min(a.day) first,max(a.day) last,${sums.join(',')}
    FROM phases a JOIN phases b USING(version,day,phase)
    WHERE (a.arm='control' OR a.arm IN (SELECT value FROM json_each(a.s,'$.controls')))
      AND (b.arm='treatment' OR b.arm IN (SELECT value FROM json_each(a.s,'$.treatments')))
    GROUP BY a.version,a.phase,a.arm,b.arm ORDER BY a.version,a.arm,b.arm,a.phase`).bind(JSON.stringify(specs)).all();
  const pre=new Map(),coverage=new Map(specs.map(s=>[s.version,new Set()]));
  for(const r of results){
    coverage.get(r.version).add(r.phase);
    const result=overviews.get(r.version),key=JSON.stringify([r.version,r.control,r.treatment]);
    const values=side=>Object.fromEntries(expMetrics.map(k=>[k,r[side+'_'+k]]));
    const pair={control:r.control,treatment:r.treatment,split:r.control!=='control',n:r.n,first:r.first,last:r.last};
    if(r.phase==='ab'){
      // A valid period ratio can hide an unusable day. Count only dates on
      // which the primary ratio was defined for both sides, without changing totals.
      for(const k of Object.keys(ratios)){
        const n=r['count_'+k];
        if(n!==r.n)(pair.metricDays??={})[k]={n,first:r['min_'+k],last:r['max_'+k]};
      }
      result.pairs.push({...pair,a:values('a'),b:values('b')});
    }
    else if(r.phase==='pre')pre.set(key,r);
  }
  for(const post of results.filter(r=>r.phase==='post')){
    const before=pre.get(JSON.stringify([post.version,post.control,post.treatment]));
    if(!before)continue;
    const values={};
    for(const [key,k] of Object.entries({imp:'impressions',click:'clicks',cost:'spend',deep:'deep',ctr:'ctr',cvr:'cvr',cpa:'cpa'})){
      const mean=(p,side)=>expMetrics.includes(k)?p[side+'_'+k]/p.n:p[side+'_'+k];
      const a=mean(before,'a'),b=mean(before,'b'),c=mean(post,'a'),d=mean(post,'b');
      if([a,b,c,d].every(Number.isFinite))values[key]={reference:b+c-a,effect:(d-b)-(c-a)};
    }
    const metricDays={};
    for(const k of Object.keys(ratios)){
      const pre=before['count_'+k],after=post['count_'+k];
      if(pre!==before.n||after!==post.n)metricDays[k]={pre,post:after,first:before['min_'+k],last:post['max_'+k]};
    }
    overviews.get(post.version).didPairs.push({control:post.control,treatment:post.treatment,split:post.control!=='control',
      first:before.first,last:post.last,pre:before.n,post:post.n,values,placement:'全部版位',
      ...(Object.keys(metricDays).length?{metricDays}:{})});
  }
  for(const s of specs){
    const overview=overviews.get(s.version);
    if(overview.didPairs.length)continue;
    const phases=coverage.get(s.version),pre=phases.has('pre'),post=phases.has('post');
    const reason=!s.windowConfigured?'NO_WINDOW':!s.cut?'PLACEMENT_SCOPE':
      s.didStart>s.preEnd?'BASELINE_OUTSIDE_WINDOW':pre&&post?'UNMATCHED_GROUPS':
      pre?'NO_POST':post?'NO_BASELINE':'NO_PAIRED_DAYS';
    overview.didEmpty={reason,partialPlacements:(!pre&&phases.has('partial-pre'))||(!post&&phases.has('partial-post'))};
  }
  return overviews;
}
function overviewSpec(company,version,config,arms,did,last,places=config.placements||[config.placement]){
  const controls=arms.filter(a=>a.role==='control').map(a=>a.id),treatments=arms.filter(a=>a.role==='treatment').map(a=>a.id);
  const allowed=did&&(!did.placements?.length||places.every(p=>did.placements.includes(p)));
  const didStart=allowed?didReadStart(config,did):null;
  return {company,version,places,arms:arms.map(a=>a.id),controls,treatments,controlId:controls[0],treatmentId:treatments[0],
    from:expMin(config.first,didStart),first:config.first,last,cut:allowed?did.intervention:null,preEnd:allowed?did.baselineEnd||expShift(did.intervention,-1):null,
    didStart,sidStart:config.sidStart||'',windowConfigured:!!did,didEnd:allowed?expMin(last,did.end):null,launch:config.launch||''};
}

// Shared by the report and the signed-in Workspace. Keep the entire arm
// matrix here: an adapter's combined totals can never be re-labelled as
// data from a subset of arms.
function reportOverviewSpec(company,version,config,arms,did,last,places,{method,start:since,through,excluded}){
  const viewSpec=overviewSpec(company,version,config,arms,did,last,places);
  if(through)viewSpec.through=expMin(last,through);
  if(since&&since>viewSpec.first){
    viewSpec.first=since;
    viewSpec.from=expMin(since,viewSpec.didStart);
  }
  if(excluded.length)viewSpec.excluded=excluded;
  if(method==='did'&&viewSpec.didStart){
    if(since&&since>viewSpec.didStart)viewSpec.didStart=since;
    if(through)viewSpec.didEnd=expMin(through,viewSpec.didEnd);
    viewSpec.from=expMin(viewSpec.first,viewSpec.didStart);
  }
  return viewSpec;
}

// Caller supplies an already authorized live run and rechecks reviewFence
// after this projection. Reads only persisted days, never the adapter.
export async function selectedReviewRun(db,company,stage,run,places,method,period){
  if(!run?.configVersion||!run.overview)return run;
  const spec=experimentSpec(stage);
  if(!spec)return;
  const view=reportOverviewSpec(company,run.configVersion,spec.config,spec.arms,spec.did,
    run.overview.last,places,{method,...period});
  const totals=await segmentOverviews(db,[view]);
  return {...run,placements:run.placements.filter(p=>places.includes(p.placement)),overview:totals.get(run.configVersion)};
}

// A configured but pending source must not silently fall back to a different
// set of observations. Keep credentials, adapter addresses and SID lists local.
export function reviewSourceKey(source,row){
  return source&&(!row||experimentSpec(row))?'external-'+globalThis.ProjectDocs.mark(source):'workspace';
}
export async function storedReviewRun(db,env,company,id,source){
  try{
    if(!registeredSources(env,company).some(s=>s.id===source))return {error:'SOURCE_UNAVAILABLE'};
  }catch{return {error:'SOURCE_UNAVAILABLE'};}
  const [run]=await experimentSummaries(db,company,[id],source,null,false,true,false);
  return run;
}

// Read only the latest paired, ordinary-analysis day for each placement of the current segment.
async function experimentSummaries(db,company,ids,source,scope,compact,overview,evidence){
  const table=company==='default'?'workspace_records':'company_records';
  const statusOf=alias=>`CASE WHEN p.multi THEN (SELECT json_extract(v.value,'$.status') FROM json_each(${alias}.payload,'$.placements') v WHERE v.key=p.place) ELSE json_extract(${alias}.payload,'$.status') END`;
  const didStage=compact||overview?`json_object('experimentId',r.payload->>'$.experimentId','primaryMetric',r.payload->>'$.primaryMetric',
    'unit',r.payload->>'$.unit','expEnd',r.payload->>'$.expEnd','didWindows',r.payload->'$.didWindows')`:'NULL';
  const visible=`visible AS MATERIALIZED (
    SELECT demand,segment,version,aggregation,error,config,json_extract(r.payload,'$.experimentArms') arms,
      ${didStage} didStage,json_extract(config,'$.first') first,${coverageLast} last
    FROM experiment_runs JOIN ${table} r ON r.collection='demands' AND r.record_id=demand
      ${company==='default'?'':'AND r.company_id=experiment_runs.company'}
    WHERE company=? AND source=? AND demand IN (SELECT value FROM json_each(?))
      AND segment=coalesce(json_array_length(r.payload,'$.segmentHistory'),0)+1
      AND coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private' AND ${expLive}
      ${scope?'AND ('+scope.sql+')':''}
  )`;
  const args=[company,source,JSON.stringify(ids),...(scope?.args||[])];
  // A rule may need 30 consecutive full days. Read only ordinary observations for
  // current live versions, with the same company, privacy and segment fence as summaries.
  if(evidence){
    const {results}=await db.prepare(`WITH ${visible}
      SELECT v.demand,v.segment,v.version,v.aggregation,v.arms,v.config,d.day,d.payload
      FROM visible v LEFT JOIN experiment_days d ON d.version=v.version
        AND d.day BETWEEN max(v.first,date(v.last,'-29 days')) AND v.last
      ORDER BY v.demand,d.day`).bind(...args).all();
    const runs=new Map();
    for(const r of results){
      if(!runs.has(r.demand)){
        const cfg=JSON.parse(r.config);
        runs.set(r.demand,{demand:r.demand,segment:r.segment,configVersion:r.version,aggregation:r.aggregation,
          arms:experimentArms(JSON.parse(r.arms||'[]'))||[],placements:cfg.placements||[cfg.placement],days:[]});
      }
      if(r.day){
        const data=JSON.parse(r.payload);
        const clean=block=>block?.status==='ready'&&!block.refreshError?
          {status:'ready',...(block.groups?{groups:block.groups}:{control:block.control,treatment:block.treatment})}:
          {status:block?.status==='no_data'?'no_data':'pending'};
        const placements=data.placements?Object.fromEntries(Object.entries(data.placements).map(([name,block])=>[name,clean(block)])):null;
        runs.get(r.demand).days.push({date:r.day,...(placements?{placements}:clean(data))});
      }
    }
    return [...runs.values()];
  }
  const {results}=await db.prepare(`WITH ${visible}, places AS (
    SELECT v.*,k.value place,json_type(config,'$.placements') IS NOT NULL multi FROM visible v,
      json_each(coalesce(json_extract(config,'$.placements'),json_array(json_extract(config,'$.placement')))) k
  ), latest AS MATERIALIZED (
    SELECT p.*,(SELECT day FROM experiment_days d WHERE d.version=p.version AND d.day BETWEEN p.first AND p.last
      AND ${statusOf('d')}='ready' ORDER BY d.day DESC LIMIT 1) day FROM places p
  ) SELECT p.demand,p.segment,p.version,p.aggregation,p.error,p.arms,p.place,p.day,p.config,p.last,p.didStage,
    CASE WHEN p.multi THEN (SELECT value FROM json_each(d.payload,'$.placements') WHERE key=p.place) ELSE d.payload END body,
    ${statusOf('edge')} lastStatus,
    CASE WHEN p.multi THEN (SELECT json_extract(value,'$.refreshError') FROM json_each(edge.payload,'$.placements') WHERE key=p.place) END lastError
    FROM latest p LEFT JOIN experiment_days d ON d.version=p.version AND d.day=p.day
    -- The day after a switch, report freshness against the last eligible date.
    LEFT JOIN experiment_days edge ON edge.version=p.version AND p.first<=p.last AND edge.day=CASE
      WHEN p.last IN (SELECT value FROM json_each(p.config,'$.excludedDays')) THEN
        (SELECT max(date(c.value,'-1 day')) FROM json_each(p.config,'$.excludedDays') c
         WHERE c.value<=p.last AND date(c.value,'-1 day') NOT IN (SELECT value FROM json_each(p.config,'$.excludedDays')))
      ELSE p.last END
    ORDER BY p.demand,p.place`).bind(...args).all();
  const runs=new Map(),windows=[],specs=[];
  for(const r of results){
    if(!runs.has(r.demand)){
      const arms=experimentArms(JSON.parse(r.arms||'[]'))||[];
      if(overview){
        const cfg=JSON.parse(r.config),did=experimentDidWindow(JSON.parse(r.didStage),cfg.placements||[cfg.placement]);
        specs.push(overviewSpec(company,r.version,cfg,arms,did,r.last));
      }
      runs.set(r.demand,{demand:r.demand,segment:r.segment,configVersion:r.version,aggregation:r.aggregation,
        arms:arms.map(({id,name,role})=>({id,name,role})),placements:[]});
    }
    if(compact||overview){
      const stage=JSON.parse(r.didStage),config=JSON.parse(r.config),w=experimentDidWindow(stage,[r.place]);
      if(w){
        const run=runs.get(r.demand);
        run.did??={start:w.start,...(w.baselineEnd?{baselineEnd:w.baselineEnd}:{}),intervention:w.intervention,end:w.end,metric:w.metric,unit:w.unit,comparisons:[]};
        if(compact)windows.push({version:r.version,place:r.place,first:didReadStart(config,w),
          last:expMin(w.end,r.last),cut:w.intervention,baselineEnd:w.baselineEnd||expShift(w.intervention,-1),sidStart:config.sidStart||'',launch:config.launch||'',multi:!!config.placements,
          controls:run.arms.filter(a=>a.role==='control').map(a=>a.id)});
      }
    }
    const day=r.body&&JSON.parse(r.body);
    const groups=day?.groups?{groups:day.groups}:day?{control:day.control,treatment:day.treatment}:{};
    runs.get(r.demand).placements.push({placement:r.place,status:r.lastStatus||'pending',failed:!!(r.error||r.lastError||day?.refreshError),
      latest:r.day?{date:r.day,...groups}:null});
  }
  if(specs.length){
    const totals=await segmentOverviews(db,specs);
    for(const run of runs.values()){
      run.overview=totals.get(run.configVersion);
      run.watchSource=reviewSourceKey(source);
    }
    // A failed refresh can retain valid old values on an earlier page.
    // Mark just those placements, even when yesterday's read succeeded.
    const multi=specs.filter(s=>s.places.length>1);
    if(multi.length){
      const {results}=await db.prepare(`SELECT DISTINCT d.version,p.key place
        FROM json_each(?) s JOIN experiment_days d ON d.version=s.value->>'$.version'
        JOIN json_each(d.payload,'$.placements') p
        WHERE d.day BETWEEN s.value->>'$.from' AND s.value->>'$.last'
          AND d.payload->>'$.retry'=1 AND p.value->>'$.refreshError' IS NOT NULL`).bind(JSON.stringify(multi)).all();
      const failed=new Set(results.map(r=>JSON.stringify([r.version,r.place])));
      for(const run of runs.values())for(const place of run.placements)
        if(failed.has(JSON.stringify([run.configVersion,place.placement])))place.failed=true;
    }
  }
  if(windows.length)await appendDidSummaries(db,visible,args,windows,runs);
  return [...runs.values()];
}

// Aggregate paired daily values in the database. Only phase averages leave SQLite.
async function appendDidSummaries(db,visible,args,windows,runs){
  const extract=key=>"json_extract(g.value,'$."+key+"')";
  const expressions={cost:extract('spend'),imp:extract('impressions'),click:extract('clicks'),deep:extract('deep'),
    ctr:'100.0*'+extract('clicks')+'/'+extract('impressions'),cvr:'100.0*'+extract('deep')+'/'+extract('clicks'),
    cpa:'1.0*'+extract('spend')+'/'+extract('deep')};
  const metrics=Object.keys(expressions);
  const projected=metrics.map(k=>expressions[k]+' AS '+k).join(',');
  const means=metrics.flatMap(k=>['a','b'].map((side,i)=>
    `avg(CASE WHEN a.${k} IS NOT NULL AND b.${k} IS NOT NULL THEN ${side}.${k} END) AS ${k}${i}`)).join(',');
  const {results}=await db.prepare(`WITH ${visible}, days AS (
    SELECT v.demand,v.version,w.value->>'$.place' place,d.day,(d.day<w.value->>'$.cut') pre,w.value->'$.controls' controls,
      CASE WHEN w.value->>'$.multi' THEN (SELECT value FROM json_each(d.payload,'$.placements') WHERE key=w.value->>'$.place') ELSE d.payload END body
    FROM json_each(?) w JOIN visible v ON v.version=w.value->>'$.version'
    JOIN experiment_days d ON d.version=v.version AND d.day BETWEEN w.value->>'$.first' AND w.value->>'$.last'
    WHERE (d.day<=w.value->>'$.baselineEnd' OR d.day>w.value->>'$.cut') AND d.day NOT IN (w.value->>'$.cut',w.value->>'$.launch',w.value->>'$.sidStart')
  ), arms AS MATERIALIZED (
    SELECT demand,version,place,day,pre,g.key id,(body->'$.groups' IS NOT NULL) split,
      (g.key='control' OR g.key IN (SELECT value FROM json_each(controls))) baseline,${projected}
    FROM days JOIN json_each(coalesce(body->'$.groups',json_object('control',body->'$.control','treatment',body->'$.treatment'))) g
    WHERE body->>'$.status'='ready'
  ) SELECT a.demand,a.version,a.place,a.pre,a.split,a.id control,b.id treatment,${means}
    FROM arms a JOIN arms b USING(version,place,day,split) WHERE a.baseline AND NOT b.baseline
    GROUP BY a.version,a.place,a.pre,a.split,a.id,b.id`).bind(...args,JSON.stringify(windows)).all();
  const pairs=new Map();
  for(const phase of results){
    const key=JSON.stringify([phase.version,phase.place,phase.control,phase.treatment]);
    const pair=pairs.get(key)||{};
    pair[phase.pre?'pre':'post']=phase;pairs.set(key,pair);
  }
  for(const {pre,post} of pairs.values()){
    if(!pre||!post)continue;
    const values={};
    for(const k of metrics){
      const [base,treat,after,observed]=[pre[k+'0'],pre[k+'1'],post[k+'0'],post[k+'1']];
      if([base,treat,after,observed].every(Number.isFinite))values[k]={reference:treat+after-base,effect:(observed-treat)-(after-base)};
    }
    const run=runs.get(post.demand);
    run.did.comparisons.push({placement:post.place,control:post.control,treatment:post.treatment,split:!!post.split,values});
  }
}

export async function experimentSourceApi(request,db,env,company,{manager,workAssistant,readAssigned,assignmentScope,principal}){
  const url=new URL(request.url),settings=url.searchParams.get('view')==='settings';
  const setting=()=>expOne(db.prepare('SELECT source FROM experiment_sources WHERE company=?').bind(company));
  if(company!=='default'&&!await expOne(db.prepare('SELECT id FROM company_profiles WHERE id=?').bind(company)))return expReply({error:'公司空间不可用'},403);
  if(request.method==='POST'){
    if(!manager)return expReply({error:'没有操作权限'},403);
    if(request.headers.get('sec-fetch-site')==='cross-site'||!request.headers.get('content-type')?.startsWith('application/json'))return expReply({error:'请从工作台操作'},403);
  }else if(request.method!=='GET')return expReply({error:'不支持的操作'},405);
  if(url.searchParams.get('view')==='health'){
    if(!manager||request.method!=='GET')return expReply({error:'仅管理员可读取接入状态'},manager?405:403);
    const config=await setting(),sources=registeredSources(env,company);
    const registered=sources.find(s=>s.id===config?.source);
    const table=company==='default'?'workspace_records':'company_records';
    const exp=await expOne(db.prepare(`SELECT max(success) success,max(watermark) through_day,
      coalesce(sum(${coverageExpected}),0) expected_days,coalesce(sum(${confirmedDays}),0) confirmed_days,coalesce(sum(${pairedDays}),0) paired_days,
      coalesce(sum(${coverageExpected}>0),0) expected,coalesce(sum(${coverageLate}),0) late,
      sum(CASE WHEN error IS NOT NULL AND error<>'' OR EXISTS(SELECT 1 FROM experiment_days d,json_each(json_extract(d.payload,'$.placements')) p WHERE d.version=experiment_runs.version AND json_extract(d.payload,'$.retry')=1 AND json_extract(p.value,'$.refreshError') IS NOT NULL) THEN 1 ELSE 0 END) errors
      FROM experiment_runs JOIN ${table} r ON r.collection='demands' AND r.record_id=demand ${company==='default'?'':'AND r.company_id=experiment_runs.company'}
      WHERE company=? AND NOT coalesce(json_extract(r.payload,'$.archived'),0) AND coalesce(json_extract(r.payload,'$.visibility'),'workspace')<>'private' AND ${expLive}`).bind(company));
    const {results:feeds}=await db.prepare('SELECT * FROM ingest_status WHERE company_id=?').bind(company).all();
    const {results:checks}=await db.prepare('SELECT source,success_at,through_day FROM source_read_health WHERE company=?').bind(company).all();
    const {results:datasets}=await db.prepare('SELECT payload FROM hive_board_datasets WHERE company_id=? ORDER BY name').bind(company).all();
    const health=new Map(checks.map(s=>[s.source,s]));
    const uses=[
      {area:'实验数据',name:registered?.label||'外部实验适配器',state:registered?(exp.success?'已有成功记录':'已启用，等待首次成功'):config?'原数据源已撤销':sources.length?'已登记，尚未启用':'未登记',dayCoverage:{expected:exp.expected_days,confirmed:exp.confirmed_days,paired:exp.paired_days},coverage:{expected:exp.expected,complete:exp.expected-exp.late,late:exp.late},success:exp.success,through:exp.through_day,issue:exp.errors?'有 '+exp.errors+' 项任务需核对':'',link:exp.late?'#data/schedules?coverage=late':'#data/schedules'}
    ];
    const keys=JSON.parse(env.FLOWDESK_INGEST_KEYS||'{}')[company]||{};
    for(const [key,area] of [['revenue','经营监控'],['experiments','实验数据']]){
      const f=feeds.find(r=>r.feed===key),h=health.get(key);
      uses.push({area,name:key==='revenue'?'经营日表导入':'SID 日表导入',state:typeof keys[key]==='string'?'已配置导入':f?'存在历史导入记录':'未配置导入',
        success:h?.success_at||null,through:f?.last_partition||null,issue:f?.last_error?'最近一批导入失败':'',link:'#data/sources'});
    }
    const hive=!!JSON.parse(env.FLOWDESK_HIVE_CONNECTIONS||'{}')[company];
    if(!datasets.length)uses.push({area:'数据看板',name:'Hive 查询源',state:hive?'已配置，尚无数据集':'未配置查询代理',link:'#data/datasets'});
    for(const entry of datasets){
      const def=JSON.parse(entry.payload),h=health.get(def.id+'/'+def.revision);
      uses.push({area:'数据看板',name:def.name,state:!hive?'查询代理未配置':h?'已查询':'已登记，尚无成功查询',success:h?.success_at||null,through:h?.through_day||null,link:'#data/datasets?id='+encodeURIComponent(def.id)});
    }
    return expReply({uses});
  }
  if(url.searchParams.get('view')==='runs'){
    if(!manager)return expReply({error:'没有读取权限'},403);
    if(request.method!=='GET')return expReply({error:'取数任务列表仅支持读取'},405);
    return experimentRunList(db,env,company,url.searchParams,(await setting())?.source);
  }
  if(settings){
    if(!manager)return expReply({error:'没有设置权限'},403);
    const sources=registeredSources(env,company);
    if(request.method==='POST'){
      const body=await request.json().catch(()=>null);
      if(!body||body.source!==null&&!sources.some(s=>s.id===body.source))return expReply({error:'请选择已登记的数据源'},400);
      const table=company==='default'?'workspace_records':'company_records',scope=company==='default'?'':' AND company_id=?';
      const args=company==='default'?[]:[company],changed='COALESCE((SELECT source FROM experiment_sources WHERE company=?),\'\')<>?';
      const params=[company,body.source||''];
      const reset=body.source?'request=NULL,lease=0,failures=0,failure_streak=0,error=NULL,due=CASE WHEN due=? THEN due ELSE 0 END':'request=NULL,lease=0';
      const stmts=[db.prepare(`UPDATE experiment_runs SET ${reset} WHERE company=? AND ${changed}`)
        .bind(...(body.source?[Number.MAX_SAFE_INTEGER]:[]),company,...params)];
      if(body.source)stmts.push(db.prepare(`INSERT OR IGNORE INTO experiment_seed SELECT ?,record_id FROM ${table} WHERE collection='demands'${scope} AND ${changed}`).bind(company,...args,...params),
        db.prepare('INSERT INTO experiment_sources VALUES(?,?) ON CONFLICT(company) DO UPDATE SET source=excluded.source').bind(company,body.source));
      else stmts.push(db.prepare('DELETE FROM experiment_seed WHERE company=?').bind(company),db.prepare('DELETE FROM experiment_sources WHERE company=?').bind(company));
      await db.batch(stmts);
    }
    return expReply({source:(await setting())?.source||null,sources:sources.map(({id,label})=>({id,label}))});
  }
  if(url.searchParams.get('view')==='summaries'){
    if(request.method!=='GET')return expReply({error:'实验摘要仅支持读取'},405);
    if(!manager&&!assignmentScope)return expReply({error:'没有读取权限'},403);
    const ids=[...new Set((url.searchParams.get('ids')||'').split(','))];
    const evidence=url.searchParams.get('evidence')==='1';
    if(evidence&&(!manager||!workAssistant))return expReply({error:'仅超级管理员可读取助理实验依据'},403);
    if(evidence&&ids.length>10)return expReply({error:'每次最多读取 10 项实验依据'},400);
    if(ids.length>50||ids.some(id=>!/^[1-9]\d{0,15}$/.test(id)))return expReply({error:'请选择 1 至 50 条需求'},400);
    const sourceId=(await setting())?.source;
    if(!sourceId)return expReply({enabled:false,runs:[]});
    return expReply({enabled:true,runs:await experimentSummaries(db,company,ids,sourceId,manager?null:assignmentScope,url.searchParams.get('compact')==='1',url.searchParams.get('overview')==='1',evidence)});
  }
  if(url.searchParams.get('view')==='availability'){
    if(!manager||request.method!=='GET')return expReply({error:'没有读取权限'},403);
    if(!(await setting()))return expReply({enabled:false});
    const table=company==='default'?'workspace_records':'company_records';
    // Correcting a cutoff keeps the series and its cache. Use the same
    // ordinary-day window as summaries, even when later cached days exist.
    const {results}=await db.prepare(`SELECT demand,segment,
      (SELECT MAX(day) FROM experiment_days WHERE version=experiment_runs.version AND day BETWEEN ${coverageFirst} AND ${coverageLast}
        AND (json_extract(payload,'$.status')='ready' OR EXISTS(SELECT 1 FROM json_each(experiment_days.payload,'$.placements') p WHERE json_extract(p.value,'$.status')='ready'))) latest
      FROM experiment_runs JOIN ${table} r ON r.record_id=experiment_runs.demand AND r.collection='demands'
      ${company==='default'?'':'AND r.company_id=experiment_runs.company'}
      WHERE company=? AND segment=COALESCE(json_array_length(r.payload,'$.segmentHistory'),0)+1
      AND COALESCE(json_extract(r.payload,'$.visibility'),'')<>'private' AND ${expLive}`).bind(company).all();
    return expReply({enabled:true,runs:results});
  }
  if(url.searchParams.get('view')==='overview'&&request.method!=='GET')return expReply({error:'实验概览仅支持读取'},405);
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
  if(!run)return expReply({enabled:true,state:'loading',source:source?.label||sourceId,placements:spec.placements||[spec.placement],placement:spec.placements?.includes(url.searchParams.get('placement'))?url.searchParams.get('placement'):spec.placement});
  const now=Date.now(),last=expMin(spec.end,run.closed&&expShift(run.closed,-1),expYesterday(now));
  const didView=url.searchParams.get('view')==='did';
  const placements=spec.placements||[spec.placement],requested=url.searchParams.get('placement');
  const placement=placements.includes(requested)?requested:spec.placement;
  const window=didView&&did&&(!did.placements?.length||did.placements.includes(placement))?{start:did.start,...(did.baselineEnd?{baselineEnd:did.baselineEnd}:{}),intervention:did.intervention,end:did.end}:null;
  const first=window?didReadStart(spec,window):spec.first;
  const until=window?expMin(last,window.end):last;
  if(request.method==='POST'){
    const body=await request.json().catch(()=>null);
    if(body?.configVersion!==run.version)return expReply({error:'实验配置已变更，请重新查看'},409);
    if(until>=first){
      const [changed]=await db.batch([db.prepare(`UPDATE experiment_runs SET due=0,cursor=NULL,failures=0,failure_streak=0 WHERE version=? AND lease<=? AND (error IS NULL OR due<=?) AND (last_attempt IS NULL OR last_attempt<=?) AND ${expLive}`).bind(run.version,now,now,now-expCooldown)]);
      if(!changed.meta.changes)return expReply({error:'已在取数或刚刚查询过，请稍后再试'},429);
    }
    return expReply({accepted:true},202);
  }
  if(url.searchParams.get('view')==='overview'){
    let selected=placements;
    if(url.searchParams.has('places')){
      try{selected=JSON.parse(url.searchParams.get('places'));}catch{return expReply({error:'无效的版位选择'},400);}
      if(!Array.isArray(selected)||!selected.length||selected.length>placements.length||new Set(selected).size!==selected.length||
        !selected.every(p=>placements.includes(p)))return expReply({error:'版位不属于本段或选择重复'},400);
    }
    // Filter this report only. Legacy date templates still leave the DID baseline alone.
    const since=url.searchParams.get('since');
    if(since!==null&&!expDay(since))return expReply({error:'无效的概览开始日期'},400);
    const through=url.searchParams.get('through');
    if(through!==null&&(!expDay(through)||since&&since>through))return expReply({error:'无效的概览截止日期'},400);
    const method=url.searchParams.get('reportMethod')||'ordinary';
    const omit=url.searchParams.get('exclude'),excluded=omit?omit.split(','):[];
    if(!['ordinary','did'].includes(method)||excluded.length>366||new Set(excluded).size!==excluded.length||
      excluded.some(d=>!since||!through||!expDay(d)||d<since||d>through))
      return expReply({error:'无效的报告日期筛选'},400);
    const viewSpec=reportOverviewSpec(company,run.version,spec,arms,did,last,selected,{method,start:since,through,excluded});
    const totals=await segmentOverviews(db,[viewSpec]);
    // Match the stored arm slots by membership. Plan edits never enter the
    // external request or change its cache key. No SID list is exposed here.
    const end=expMin(viewSpec.last,through);
    const blocked=new Set([...(spec.excludedDays||[]),...excluded]);
    const eligible=viewSpec.first<=end?1+(Date.parse(end)-Date.parse(viewSpec.first))/86400000-
      [...blocked].filter(d=>d>=viewSpec.first&&d<=end).length:0;
    const shares=new Map(current.stage.experimentArms.map(a=>[a.sid.split(/[,，、]/).map(s=>s.trim()).sort()[0],a.share]));
    const plan=Object.fromEntries(arms.filter(a=>Number.isFinite(shares.get(a.sids[0]))).map(a=>[a.id,shares.get(a.sids[0])]));
    return expReply({enabled:true,segment,arms:arms.map(({id,name,role})=>({id,name,role})),aggregation:run.aggregation,
      eligible,...(Object.keys(plan).length?{plan}:{}),...(spec.excludedDays?{planSwitch:spec.sidStart}:{}),
      configVersion:run.version,segmentSuccess:run.success,overview:totals.get(run.version)});
  }
  const before=url.searchParams.get('before');
  if(before&&!expDay(before))return expReply({error:'无效日期'},400);
  const end=expMin(until,before&&expShift(before,-1)),start=[first,expShift(end,-89)].sort().at(-1);
  let days=[],older=null;
  const liveDays=`d.version=? AND d.day BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM experiment_runs WHERE version=? AND ${expLive})`;
  const scopeSql=spec.placements?`SELECT d.day,p.value AS body FROM experiment_days d JOIN json_each(d.payload,'$.placements') p WHERE p.key=? AND ${liveDays}`:
    `SELECT d.day,d.payload AS body FROM experiment_days d WHERE ${liveDays}`;
  const scopeArgs=(from,to)=>[...(spec.placements?[placement]:[]),run.version,from,to,run.version];
  const readDay=r=>({date:r.day,...JSON.parse(r.body)});
  if(didView){
    if(window){
      const {results}=await db.prepare(`WITH scoped AS (${scopeSql}) SELECT * FROM scoped WHERE json_extract(body,'$.status')='ready' ORDER BY day DESC LIMIT 91`)
        .bind(...scopeArgs(first,end)).all();
      days=results.slice(0,90).reverse().map(readDay);
      if(results.length>90)older=days[0].date;
    }
  }else{
    const {results}=await db.prepare(`SELECT * FROM (${scopeSql}) ORDER BY day`).bind(...scopeArgs(start,end)).all();
    const saved=new Map(results.map(r=>{const d=readDay(r);return [d.date,d];}));
    for(let date=start;date<=end;date=expShift(date,1))if(!spec.excludedDays?.includes(date))days.push(saved.get(date)||{date,status:'pending'});
    if(start>first)older=start;
  }
  // Summaries always cover the segment. Only daily detail is paged.
  let periodGroups;
  if(!didView&&spec.first<expShift(last,-89)){
    const totals=expMetrics.map(key=>`SUM(json_extract(g.value,'$.${key}')) AS ${key}`).join(',');
    const {results}=await db.prepare(`WITH scoped AS (${scopeSql}) SELECT (json_type(d.body,'$.groups') IS NOT NULL) split,g.key id,
      MIN(d.day) first,MAX(d.day) last,COUNT(*) n,${totals}
      FROM scoped d JOIN json_each(COALESCE(json_extract(d.body,'$.groups'),
        json_object('control',json_extract(d.body,'$.control'),'treatment',json_extract(d.body,'$.treatment')))) g
      WHERE json_extract(d.body,'$.status')='ready' GROUP BY split,g.key`).bind(...scopeArgs(spec.first,last)).all();
    periodGroups=results;
  }
  const meta=spec.placements?JSON.parse(run.placement_meta||'{}')[placement]:null;
  const localError=spec.placements&&await expOne(db.prepare(`SELECT json_extract(body,'$.refreshError') AS code FROM (${scopeSql}) WHERE json_extract(body,'$.refreshError') IS NOT NULL LIMIT 1`).bind(...scopeArgs(first,until)));
  const error=run.error||localError?.code||null;
  const lastSuccess=spec.placements?meta?.lastSuccess??null:run.success;
  const state=until<first?'pending':run.request||run.due===0?'loading':error?'failed':!lastSuccess?'loading':'ready';
  return expReply({enabled:true,source:source?.label||sourceId,configVersion:run.version,placement,placements,arms:arms.map(({id,role,name,sids})=>({id,role,name,...(manager?{sids}:{})})),state,
    error,paused:run.failures>=3,lastAttempt:run.last_attempt,lastSuccess,dataThrough:spec.placements?meta?.dataThrough??null:run.watermark,
    segmentDataThrough:run.watermark,segmentSuccess:run.success,aggregation:run.aggregation,periodGroups,...(didView?{didWindow:window}:{}),days,older,canRefresh:!!manager&&until>=first});
}
