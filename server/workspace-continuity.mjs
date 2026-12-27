import {workspaceAuthoring} from './workspace-authoring.mjs';
import {visibilityPrincipal} from './visibility.mjs';
import {workspaceFiles} from './workspace-files.mjs';
import {workspaceProjects} from './workspace-projects.mjs';
import {workspaceThreads} from './workspace-threads.mjs';

export function workspaceRoute(path){
  return ['/api/workspace-threads','/api/workspace-files','/api/workspace-projects','/api/workspace-prds','/api/workspace-analysis'].includes(path);
}

export async function workspaceContinuity(request,db,env,company,actor,prepareRoster){
  const error=(status,message)=>Response.json({error:message},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  const principal=visibilityPrincipal(actor),url=new URL(request.url);
  if(!principal||!actor.managementRole||!actor.workAssistant||actor.kind==='service')return error(403,'请使用本人有助理权限的账号。');
  if(!['GET','POST'].includes(request.method))return error(405,'请求方法无效。');
  if(url.searchParams.getAll('company').length>1||url.searchParams.get('company')==='')return error(400,'公司空间无效。');
  const site=request.headers.get('sec-fetch-site');
  if(site&&!['same-origin','none'].includes(site))return error(403,'请在工作台内操作。');
  if(request.method==='POST'&&!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return error(415,'请提交 JSON。');
  const grant=actor.entitlement;
  const access={sql:`(?='default' OR EXISTS(SELECT 1 FROM company_profiles WHERE id=?))
      AND (? IS NULL OR COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?)
      AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<?)`,
    args:[company,company,grant?.revision??null,company,grant?.revision??null,grant?.expiresAt??null,grant?.expiresAt??null]};
  const valid=async()=>{
    const {results:[row]}=await db.prepare('SELECT 1 ok WHERE '+access.sql).bind(...access.args).all();
    return !!row;
  };
  const scope={company,principal,actor,env,valid,access,prepareRoster};
  if(!await valid())return error(403,'公司空间或权限已变化。');
  const handler=['/api/workspace-prds','/api/workspace-analysis'].includes(url.pathname)?workspaceAuthoring:
    url.pathname==='/api/workspace-files'?workspaceFiles:
    url.pathname==='/api/workspace-projects'?workspaceProjects:workspaceThreads;
  const response=await handler(request,db,scope);
  return await valid()?response:error(403,'公司空间或权限已变化。');
}
