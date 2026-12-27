import {workspaceRoute} from './workspace-continuity.mjs';
import {pruneProjectInbox} from './agent-memory.mjs';
import {agentApi} from './agent.mjs';
import {tickProjectReviews,reviewInterval} from './review-events.mjs';
import {tickExperimentSources} from './experiment-sources.mjs';
import {upstreamBaseline} from '../scripts/baseline.mjs';
import {isActivityRoute} from './activity-access.mjs';
import {pruneUsage} from './usage.mjs';
import {workbenchApi} from './member-access.mjs';
import {localAuthenticator,storedLocalSecret} from './local-auth.mjs';
import {demoApi} from './demo.mjs';
import {loadCompanyPolicies} from './company-policy.mjs';
import http from 'node:http';
import {gzip,gzipSync} from 'node:zlib';
import {promisify} from 'node:util';
import {prepareWebAssets} from '../scripts/web-assets.mjs';
import {Readable} from 'node:stream';
import {ingestApi} from './ingest.mjs';
import {readFile,access} from 'node:fs/promises';
import {resolve} from 'node:path';
import {openDatabase} from './sqlite.mjs';

const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8080);
const directory=resolve(process.env.DATA_DIR||'./data');
const serverEnv={...process.env,FLOWDESK_IM_KEY:process.env.FLOWDESK_IM_KEY||Buffer.from(storedLocalSecret(directory,'im-bot-key'),'base64url').toString('base64')};
serverEnv.companyPolicies=await loadCompanyPolicies(process.env.FLOWDESK_POLICY_FILE);
for(const [company,policy] of serverEnv.companyPolicies)console.info(JSON.stringify({event:'company.policy.loaded',company,...policy.metadata}));
const auth=localAuthenticator(process.env,directory);
const db=openDatabase(resolve(directory,'flowdesk.sqlite'));
const site=new URL('../dist/',import.meta.url);
const webAssets=Object.create(null),versions=prepareWebAssets(webAssets);
const compressed=new Map(),gzipJson=promisify(gzip);
function acceptsGzip(req){
  return (req.headers['accept-encoding']||'').split(',').some(part=>/^\s*gzip\s*(?:;\s*q=(?:1(?:\.0+)?|0?\.\d*[1-9]\d*))?\s*$/i.test(part));
}
const deployedBaseline=upstreamBaseline(new URL('../',import.meta.url));
const companyBuild=(await readFile(new URL('../COMPANY_BUILD',import.meta.url),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;})).trim();
serverEnv.FLOWDESK_COMPANY_BUILD=companyBuild;
serverEnv.localIngest=true;
const types={html:'text/html',css:'text/css',js:'text/javascript',md:'text/markdown'};
const server=http.createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    if(path.startsWith('/api/integrations/v1/')){
      const request=new Request(new URL(req.url,'http://localhost'),{method:req.method,headers:req.headers,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});
      const result=await ingestApi(request,db,serverEnv);
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());return;
    }
    const agentRoute=path.startsWith('/api/agent/v1/');
    const channel=agentRoute&&/^Bearer /i.test(req.headers.authorization||'');
    const verified=channel?null:auth.identify(new Headers(req.headers));
    if(!verified&&!channel){
      if(auth.basic)res.setHeader('WWW-Authenticate','Basic realm="Flowdesk"');
      res.writeHead(401,{'Content-Type':'text/plain; charset=utf-8'});res.end('请使用授权账号登录工作台');return;
    }
    if(path==='/api/workspace-client.mjs'&&req.method==='GET'){
      // Resolve the optional module before committing a success response.
      // An incomplete local copy must still serve the rest of the workbench.
      const client=await readFile(new URL('../adapters/workspace/client.mjs',import.meta.url));
      res.writeHead(200,{'Content-Type':'text/javascript;charset=utf-8'});
      res.end(client);return;
    }
    if(path.startsWith('/api/demo/')){
      const response=demoApi(new URL(req.url,'http://localhost'),req.method);
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
    }
    const assistantRoute=path.startsWith('/api/assistant/');
    if(workspaceRoute(path)||agentRoute||path==='/api/project-memory'||path==='/api/experiment-data'||path==='/api/hive-board'||path==='/api/deployment'||path==='/api/deployment/changes'||assistantRoute||isActivityRoute(path)||path==='/api/account'||path==='/api/team-access'||path==='/api/workspace'||path==='/api/companies'){
      const chunks=[];let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;
        if(bytes>(agentRoute||assistantRoute||path==='/api/project-memory'?24*1024:8*1024*1024)){res.writeHead(413);res.end('请求过大');return;}
        chunks.push(chunk);
      }
      const request=new Request(new URL(req.url,'http://localhost'),{method:req.method,headers:req.headers,
        body:req.method==='POST'?Buffer.concat(chunks):undefined});
      const result=channel?await agentApi(request,db,serverEnv):await workbenchApi(request,db,serverEnv,path==='/api/companies'?await readFile(new URL('workspace.md',site),'utf8'):'',verified,deployedBaseline);
      const headers=Object.fromEntries(result.headers);
      let data=Buffer.from(await result.arrayBuffer());
      if(request.method==='GET'&&result.ok&&path==='/api/workspace'&&data.length>=16384){
        headers.vary='Accept-Encoding';
        if(acceptsGzip(req)){
          data=await gzipJson(data,{level:1});
          headers['content-encoding']='gzip';headers['content-length']=data.length;
        }
      }
      res.writeHead(result.status,headers);res.end(data);return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
    if(path==='/download/flowdesk.tar.gz'){
      await access(new URL('../outputs/flowdesk.tar.gz',import.meta.url)).catch(()=>import('../scripts/package.mjs'));
      const zip=await readFile(new URL('../outputs/flowdesk.tar.gz',import.meta.url));
      res.writeHead(200,{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="flowdesk.tar.gz"'});res.end(zip);return;
    }
    const asset=path==='/'?'index.html':path.slice(1);
    if(!/^[a-z0-9-]+\.(html|css|js|md)$/.test(asset)){res.writeHead(404);res.end();return;}
    const key='/'+asset;
    let content=webAssets[key]??await readFile(new URL(asset,site));
    if(versions[key]&&new URL(req.url,'http://localhost').searchParams.get('v')===versions[key])
      res.setHeader('Cache-Control','private, max-age=31536000, immutable');
    if(Object.hasOwn(webAssets,key)){
      res.setHeader('Vary','Accept-Encoding');
      if(acceptsGzip(req)){
        if(!compressed.has(key))compressed.set(key,gzipSync(content));
        res.setHeader('Content-Encoding','gzip');content=compressed.get(key);
      }
    }
    res.writeHead(200,{'Content-Type':types[asset.split('.').pop()]+'; charset=utf-8'});res.end(req.method==='HEAD'?undefined:content);
  }catch(error){res.writeHead(error.code==='ENOENT'?404:500);res.end();}
});
let maintenanceRunning=false;
async function maintainUsage(){
  if(maintenanceRunning)return;
  maintenanceRunning=true;
  try{while((await pruneUsage(db)).more)await new Promise(resolve=>setImmediate(resolve));await pruneProjectInbox(db);}
  catch(error){console.error('Usage retention maintenance failed',error.name);}
  finally{maintenanceRunning=false;}
}
const maintenanceTimer=setInterval(maintainUsage,86400000);
maintenanceTimer.unref();
void maintainUsage();
if(serverEnv.FLOWDESK_EXPERIMENT_SOURCES){
  let busy=false;
  const tick=async()=>{if(busy)return;busy=true;try{await tickExperimentSources(db,serverEnv);}catch{console.error('Experiment source maintenance failed');}finally{busy=false;}};
  setInterval(tick,2000).unref();void tick();
}
// Read existing results only. A local workspace without an adapter or an
// active browser must also be able to satisfy a confirmed review.
const reviewPeriod=reviewInterval(serverEnv);
if(reviewPeriod){
  let busy=false;
  async function review(){
    if(busy)return;
    busy=true;
    try{
      const {errors}=await tickProjectReviews(db,serverEnv);
      if(errors)console.warn('Review checks deferred:',errors);
    }catch{console.error('Review maintenance failed');}
    finally{busy=false;}
  }
  setInterval(review,reviewPeriod).unref();
  void review();
}
server.listen(port,host,()=>console.log('Flowdesk listening on '+host+':'+server.address().port));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
