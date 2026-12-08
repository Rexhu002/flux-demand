import {visibilityPrincipal} from './visibility.mjs';
import {readAudit} from './audit.mjs';

export function isActivityRoute(path){
  return ['/api/audit','/api/usage/events','/api/usage/summary'].includes(path);
}
export async function auditResponse(request,db,companyId,{restricted=false,canRead,actor}={}){
  if(request.method!=='GET')return Response.json({error:'仅支持读取操作记录'},{status:405});
  const params=new URL(request.url).searchParams;
  const demand=Number(params.get('demand')),before=params.has('before')?Number(params.get('before')):undefined;
  const after=params.has('after')?Number(params.get('after')):null;
  if(after!==null&&(before!==undefined||!Number.isSafeInteger(after)||after<0))
    return Response.json({error:'无效的分页编号'},{status:400});
  if(!Number.isSafeInteger(demand)||demand<1||before!==undefined&&(!Number.isSafeInteger(before)||before<1))
    return Response.json({error:'无效的需求或分页编号'},{status:400});
  const principal=visibilityPrincipal(actor);
  const blocked=await db.prepare('SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=? AND is_private=1 AND principal<>?').bind(companyId,demand,principal).all();
  if(blocked.results.length)return Response.json({error:'无权查看此需求'},{status:403});
  if(restricted&&!(await canRead(demand)))return Response.json({error:'无权查看此需求'},{status:403});
  return Response.json(await readAudit(db,companyId,demand,{restricted,before,after,principal}),{headers:{'Cache-Control':'no-store'}});
}
export async function withActivityAccess(response,permissions){
  if(!response.ok)return response;
  const snapshot=await response.json();
  return Response.json({...snapshot,access:{...snapshot.access,...permissions}},{headers:response.headers});
}
