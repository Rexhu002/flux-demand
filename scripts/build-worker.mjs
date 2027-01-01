import './package.mjs';
import {releaseFiles} from './release-files.mjs';
import {upstreamBaseline} from './baseline.mjs';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {prepareWebAssets,workerAssets} from './web-assets.mjs';
const assets={};
for(const file of releaseFiles().filter(file=>file.startsWith('dist/'))){
  assets[file.slice(4)]=readFileSync(file,'utf8');
}
const artifact=readFileSync('outputs/flowdesk.tar.gz').toString('base64');
const bundles={},assetVersions=prepareWebAssets(assets,bundles);
const workspaceModules=['adapters/workspace/client.mjs','server/workspace-files.mjs','server/workspace-projects.mjs','server/workspace-observations.mjs','server/workspace-analysis.mjs','server/workspace-prd.mjs','server/workspace-versions.mjs','server/workspace-quote.mjs','server/workspace-context.mjs','server/workspace-threads.mjs','server/workspace-report.mjs','server/workspace-citations.mjs','server/workspace-checks.mjs','server/workspace-authoring.mjs','server/workspace-continuity.mjs'];
const modules=['dist/followup.js','dist/home-series.js','dist/project-docs.js','dist/access-policy.js','server/sid-storage.mjs','server/identity.mjs','dist/hive-fields.js','server/hive-board.mjs','server/experiment-sources.mjs','server/assistant-ai.mjs','server/im-settings.mjs','server/assistant-im.mjs','server/demo.mjs','server/visibility.mjs','server/project-revisions.mjs','server/usage.mjs','server/audit.mjs','server/activity-access.mjs','server/restore.mjs','server/api.mjs','dist/team-policy.js','server/team-access.mjs','server/deployment.mjs','dist/demand-timeline.js','dist/segment-model.js','dist/experiment-core.js','dist/agent-intent.js','dist/agent-actions.js','adapters/project/capture-contract.mjs','server/agent-capture.mjs','server/agent-memory.mjs','adapters/project/contract.mjs','server/review-draft.mjs','server/review-leads.mjs','server/experiment-review.mjs','dist/brief-metrics.js','server/lead-review.mjs','server/lead-paths.mjs','server/lead-comparison.mjs','server/analysis-questions.mjs','server/correction-candidates.mjs','server/agent-evidence.mjs','server/review-checks.mjs','server/decision-review.mjs','server/review-brief.mjs','server/review-trace.mjs','server/agent-projects.mjs','server/agent.mjs','dist/memory-extract.js','dist/memory-proof.js','dist/memory-recovery.js','dist/memory-matches.js','dist/project-sense.js','dist/memory-model.js','dist/project-focus.js','server/project-memory.mjs','server/review-events.mjs','server/project-editions.mjs','server/project-materials.mjs','server/project-lineage.mjs','server/reference-checks.mjs','server/project-impact.mjs','server/project-handover.mjs','server/project-corrections.mjs','server/project-history.mjs','server/agent-project-index.mjs','dist/project-passage.js',...workspaceModules,'server/member-access.mjs'];
// These ES modules have private helpers with common names. Keep those names
// local when packaging for the single-file Worker. Only named exports cross.
const isolated=new Set([...workspaceModules,'adapters/project/capture-contract.mjs','server/agent-capture.mjs','server/agent-project-index.mjs','server/review-trace.mjs','server/review-brief.mjs','server/reference-checks.mjs','server/review-leads.mjs','server/project-impact.mjs','server/project-handover.mjs','server/review-draft.mjs','server/lead-review.mjs','server/lead-paths.mjs','server/lead-comparison.mjs','server/correction-candidates.mjs','server/agent-evidence.mjs']);
function workerModule(path){
  const source=readFileSync(path,'utf8');
  for(const match of source.matchAll(/^import .*?['"](\.[^'"]+)['"];$/gm)){
    const dependency=new URL(match[1],new URL(path,'file:///')).pathname.slice(1);
    if(!modules.includes(dependency))throw new Error('Worker dependency missing for '+path+': '+dependency);
  }
  const body=source.replace(/^import [^\n]+;$/gm,'');
  if(!isolated.has(path))return body;
  const names=[...body.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(m=>m[1]).join(',');
  return 'const {'+names+'}=(()=>{\n'+body.replace(/^export /gm,'')+'\nreturn {'+names+'};})();\n';
}
const worker=modules.map(workerModule).join('\n')+'\nconst assetVersions='+JSON.stringify(assetVersions)+';\n'+workerAssets(assets,bundles)+'\nconst artifact='+JSON.stringify(artifact)+';\n'+`
export default {async scheduled(event,env){
  try{await tickExperimentSources(env.DB,env);}
  finally{
    try{
      const {errors}=await tickProjectReviews(env.DB,env);
      if(errors)console.warn('Review checks deferred:',errors);
    }catch{console.error('Review maintenance failed');}
  }
  while((await pruneUsage(env.DB)).more){}
  await pruneProjectInbox(env.DB);
},async fetch(request,env,ctx){
  const path=new URL(request.url).pathname;
  if(path==='/api/workspace-client.mjs'&&request.method==='GET'){
    if(!siteIdentity(request,env))return new Response(null,{status:401});
    return new Response(${JSON.stringify(readFileSync('adapters/workspace/client.mjs','utf8'))},{
      headers:{'Content-Type':'text/javascript;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(path.startsWith('/api/demo/'))return demoApi(new URL(request.url),request.method);
  if(path.startsWith('/api/agent/v1/')&&/^Bearer /i.test(request.headers.get('authorization')||''))return new Response(null,{status:401});
  if(workspaceRoute(path)||path.startsWith('/api/agent/v1/')||path==='/api/project-memory'||path==='/api/experiment-data'||path==='/api/hive-board'||path==='/api/deployment'||path==='/api/deployment/changes'||isActivityRoute(path)||path.startsWith('/api/assistant/')||path==='/api/account'||path==='/api/team-access'||path==='/api/workspace'||path==='/api/companies'){
    const result=await workbenchApi(request,env.DB,env,assets['/workspace.md'],siteIdentity(request,env),${JSON.stringify(upstreamBaseline(new URL('../',import.meta.url)))});
    if(result.ok&&env.FLOWDESK_EXPERIMENT_SOURCES&&request.method==='POST'&&(path==='/api/experiment-data'||path==='/api/workspace')){
      const company=new URL(request.url).searchParams.get('company')||'default';
      ctx.waitUntil(tickExperimentSources(env.DB,env,fetch,Date.now(),company));
    }
    return result;
  }
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
  if(path==='/download/flowdesk.tar.gz')return new Response(Uint8Array.from(atob(artifact),ch=>ch.charCodeAt(0)),{headers:{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="flowdesk.tar.gz"'}});
  const name=path==='/'?'/index.html':path;
  if(!Object.hasOwn(assets,name))return new Response(null,{status:404});
  const mime=name.endsWith('.md')?'text/markdown':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html';
  return new Response(request.method==='HEAD'?null:assets[name],{headers:{'Content-Type':mime+'; charset=utf-8','Cache-Control':assetVersions[name]&&new URL(request.url).searchParams.get('v')===assetVersions[name]?'private, max-age=31536000, immutable':'no-cache','X-Content-Type-Options':'nosniff'}});
}};
`;
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',worker);
