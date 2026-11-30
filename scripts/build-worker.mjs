import './package.mjs';
import {readFileSync,writeFileSync,readdirSync,mkdirSync,copyFileSync} from 'node:fs';
const assets={};
for(const name of readdirSync('dist').filter(name=>/^[a-z0-9-]+\.(html|js|css|md)$/.test(name))){
  assets['/'+name]=readFileSync('dist/'+name,'utf8');
}
const artifact=readFileSync('outputs/flowdesk.tar.gz').toString('base64');
const worker=readFileSync('server/assistant-ai.mjs','utf8')+'\n'+readFileSync('server/demo.mjs','utf8')+'\n'+readFileSync('server/api.mjs','utf8')+'\nconst assets='+JSON.stringify(assets)+';\nconst artifact='+JSON.stringify(artifact)+';\n'+`
export default {async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(path.startsWith('/api/assistant/'))return assistantAiApi(request,env);
  if(path.startsWith('/api/demo/'))return demoApi(new URL(request.url),request.method);
  if(path==='/api/workspace'||path==='/api/companies')return workspaceApi(request,env.DB,assets['/workspace.md']);
  if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
  if(path==='/download/flowdesk.tar.gz')return new Response(Uint8Array.from(atob(artifact),ch=>ch.charCodeAt(0)),{headers:{'Content-Type':'application/gzip','Content-Disposition':'attachment; filename="flowdesk.tar.gz"'}});
  const name=path==='/'?'/index.html':path;
  if(!Object.hasOwn(assets,name))return new Response(null,{status:404});
  const mime=name.endsWith('.md')?'text/markdown':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html';
  return new Response(request.method==='HEAD'?null:assets[name],{headers:{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}});
}};
`;
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',worker);
