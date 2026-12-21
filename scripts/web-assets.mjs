// Original scripts remain individually deployable. Group adjacent deferred scripts only.
// Boundaries follow page responsibilities, so editing reports does not invalidate scheduling.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const board=new Set(['data-board.js','board-dates.js','hive-board.js','board-analysis.js','board-explorer.js']);
const groups=new Map([
  ['workspace-profile.js','workspace'],['demand-timeline.js','timeline'],['followup.js','planning'],
  ['segment-model.js','observations'],['segment-overview.js','experiments'],['analysis.js','monitor'],
  ['demand-daily.js','reports'],['pool-widths.js','demands'],['assistant-im.js','assistant'],
  ['activity.js','navigation'],['drag.js','controls']
]);
export function prepareWebAssets(assets,bundles={}){
  const versions={};
  const load=name=>assets['/'+name]??=readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
  const versioned=name=>{
    const hash=createHash('sha256').update(load(name)).digest('hex').slice(0,20);
    versions['/'+name]=hash;
    return name+'?v='+hash;
  };
  const createBundle=(name,files)=>{
    const key='/'+name;
    if(Object.hasOwn(assets,key))throw Error('静态资源重名 '+name);
    bundles[key]=files.map(file=>'/'+file);
    assets[key]=files.map(load).join('\n;\n');
  };
  const deferred=/<script defer src="([a-z0-9-]+\.js)"><\/script>/g;
  const lazy=[];
  const index=load('index.html').replace(/(?:<script defer src="[a-z0-9-]+\.js"><\/script>\s*)+/g,block=>{
    let html='',files=[],name='';
    const flush=()=>{
      if(!files.length)return;
      const src=files.length===1?files[0]:name+'-bundle.js';
      if(files.length>1)createBundle(src,files);
      html+='<script defer src="'+src+'"></script>';
      files=[];name='';
    };
    for(const [tag,file] of block.matchAll(deferred)){
      if(board.has(file)){lazy.push(file);continue;}
      if(groups.has(file)){flush();name=groups.get(file);}
      if(file==='app.js'||!name||!load(file).startsWith("'use strict'")){flush();html+=tag;continue;}
      files.push(file);
    }
    flush();return html;
  }).replace(/(src|href)="([a-z0-9-]+\.(?:js|css))"/g,(_,attr,file)=>attr+'="'+versioned(file)+'"');
  if(lazy.length!==board.size||new Set(lazy).size!==board.size)throw Error('看板脚本清单不完整');
  createBundle('board-module.js',lazy);
  assets['/index.html']=index.replace('<html ','<html data-board-module="'+versioned('board-module.js')+'" ');
  return versions;
}

// Keep only one copy of each script in the Worker distribution.
export function workerAssets(assets,bundles){
  const sources=Object.fromEntries(Object.entries(assets).filter(([key])=>!Object.hasOwn(bundles,key)));
  return 'const assets='+JSON.stringify(sources)+';\n'+
    'for(const [key,parts] of Object.entries('+JSON.stringify(bundles)+'))assets[key]=parts.map(p=>assets[p]).join("\\n;\\n");';
}
