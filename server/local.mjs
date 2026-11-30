import {assistantAiApi} from './assistant-ai.mjs';
import {demoApi} from './demo.mjs';
import http from 'node:http';
import {readFile,access} from 'node:fs/promises';
import {resolve} from 'node:path';
import {workspaceApi} from './api.mjs';
import {openDatabase} from './sqlite.mjs';

const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||8080);
const db=openDatabase(resolve(process.env.DATA_DIR||'./data','flowdesk.sqlite'));
const site=new URL('../dist/',import.meta.url);
const types={html:'text/html',css:'text/css',js:'text/javascript',md:'text/markdown'};
const server=http.createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cache-Control','no-store');
    if(path.startsWith('/api/demo/')){
      const response=demoApi(new URL(req.url,'http://localhost'),req.method);
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return;
    }
    const assistantRoute=path.startsWith('/api/assistant/');
    if(assistantRoute||path==='/api/workspace'||path==='/api/companies'){
      const chunks=[];let bytes=0;
      for await(const chunk of req){
        bytes+=chunk.length;
        if(bytes>(assistantRoute?24*1024:8*1024*1024)){res.writeHead(413);res.end('请求过大');return;}
        chunks.push(chunk);
      }
      const request=new Request(new URL(req.url,'http://localhost'),{method:req.method,headers:req.headers,
        body:req.method==='POST'?Buffer.concat(chunks):undefined});
      const result=assistantRoute?await assistantAiApi(request,process.env):await workspaceApi(request,db,path==='/api/companies'?await readFile(new URL('workspace.md',site),'utf8'):'');
      res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405);res.end();return;}
    if(path==='/download/flowdesk.tar.gz'){
      await access(new URL('../outputs/flowdesk.tar.gz',import.meta.url)).catch(()=>import('../scripts/package.mjs'));
      const zip=await readFile(new URL('../outputs/flowdesk.tar.gz',import.meta.url));
      res.writeHead(200,{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="flowdesk.tar.gz"'});res.end(zip);return;
    }
    const asset=path==='/'?'index.html':path.slice(1);
    if(!/^[a-z0-9-]+\.(html|css|js|md)$/.test(asset)){res.writeHead(404);res.end();return;}
    const content=await readFile(new URL(asset,site));
    res.writeHead(200,{'Content-Type':types[asset.split('.').pop()]+'; charset=utf-8'});res.end(content);
  }catch(error){res.writeHead(error.code==='ENOENT'?404:500);res.end();}
});
server.listen(port,host,()=>console.log('Flowdesk listening on '+host+':'+server.address().port));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
