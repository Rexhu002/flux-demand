const deploymentSha=value=>typeof value==='string'&&/^[a-f0-9]{40}$/.test(value);
function validUpdateReport(r,baseline){
  const strings=(items,max)=>Array.isArray(items)&&items.every(x=>typeof x==='string'&&x.length>0&&x.length<=max);
  if(!r || r.baseline!==baseline || !deploymentSha(r.upstream) ||
    !Number.isSafeInteger(r.behindBy)||r.behindBy<0 || (r.upstream===baseline)!==(r.behindBy===0) ||
    !strings(r.commits,8192)||r.commits.length>r.behindBy||r.commitsComplete!==(r.commits.length===r.behindBy) ||
    !strings(r.changedFiles,4096)||typeof r.filesComplete!=='boolean'||
    (!r.behindBy&&(r.changedFiles.length||!r.filesComplete)))return false;
  const paths=new Set(r.changedFiles);
  return r.patchOverlap===null || (strings(r.patchOverlap,4096)&&r.patchOverlap.every(path=>paths.has(path)));
}

export async function deploymentApi(request,db,company,baseline,companyBuild,localIngest=false,policy=null){
  const feeds=localIngest?(await db.prepare('SELECT feed,last_attempt,last_partition,last_error,failed_batches FROM ingest_status WHERE company_id=? ORDER BY feed').bind(company).all()).results:null;
  const get=async()=>baseline?(await db.prepare('SELECT checked_at,source,report FROM deployment_checks WHERE company_id=? AND baseline=?').bind(company,baseline).all()).results[0]:null;
  const snapshot=row=>({...(policy?{policy}:{}),...(companyBuild?{companyBuild}:{}),...(localIngest?{feeds}:{}),baseline:baseline||null,last:row?{at:row.checked_at,source:row.source,report:JSON.parse(row.report)}:null});
  if(request.method==='GET')return Response.json(snapshot(await get()),{headers:{'Cache-Control':'no-store'}});
  if(request.method!=='POST')return Response.json({error:'仅支持读取和保存检查结果'},{status:405});
  if(request.headers.get('sec-fetch-site')==='cross-site'||!request.headers.get('content-type')?.startsWith('application/json'))
    return Response.json({error:'请在当前工作台保存检查结果'},{status:403});
  if(!baseline)return Response.json({error:'部署基准待确认，请核对服务目录中的 BASELINE'},{status:409});
  const raw=await request.text();
  if(raw.length>2*1024*1024)return Response.json({error:'报告超过 2 MiB'},{status:413});
  let payload;try{payload=JSON.parse(raw);}catch{}
  const r=payload?.report,source=payload?.source;
  if(!['browser','agent'].includes(source)||!validUpdateReport(r,baseline))
    return Response.json({error:'报告格式或基准不匹配，请使用当前部署的检查脚本重新生成'},{status:400});
  const {upstream,behindBy,commits,commitsComplete,changedFiles,filesComplete,patchOverlap}=r;
  const ci=r.ci;
  const report={...(ci&&Number.isSafeInteger(ci.runId)&&ci.runId>0&&typeof ci.state==='string'&&ci.state.length<40?{ci:{runId:ci.runId,state:ci.state}}:{}),baseline,upstream,behindBy,commits,commitsComplete,changedFiles,filesComplete,patchOverlap};
  const row={checked_at:new Date().toISOString(),source,report:JSON.stringify(report)};
  await db.batch([db.prepare('INSERT INTO deployment_checks(company_id,baseline,checked_at,source,report) VALUES(?,?,?,?,?) ON CONFLICT(company_id,baseline) DO UPDATE SET checked_at=excluded.checked_at,source=excluded.source,report=excluded.report').bind(company,baseline,row.checked_at,source,row.report)]);
  return Response.json(snapshot(row),{headers:{'Cache-Control':'no-store'}});
}
