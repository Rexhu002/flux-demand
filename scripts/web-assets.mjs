// Rebuild the asset manifest on process start / Worker build, never per request.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const board=new Set(['data-board.js','board-dates.js','hive-board.js','board-analysis.js','board-explorer.js']);
export function prepareWebAssets(assets){
  const versions={};
  const load=name=>assets['/'+name]??=readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
  const versioned=name=>{
    const hash=createHash('sha256').update(load(name)).digest('hex').slice(0,20);
    versions['/'+name]=hash;
    return name+'?v='+hash;
  };
  const bundle=[];
  const index=load('index.html').replace(/<script defer src="([a-z0-9-]+\.js)"><\/script>/g,(tag,file)=>{
    if(!board.has(file))return tag;
    bundle.push(load(file));return '';
  }).replace(/(src|href)="([a-z0-9-]+\.(?:js|css))"/g,(_,attr,file)=>attr+'="'+versioned(file)+'"');
  if(bundle.length!==board.size)throw Error('看板脚本清单不完整');
  assets['/board-module.js']=bundle.join('\n;\n');
  assets['/index.html']=index.replace('<html ','<html data-board-module="'+versioned('board-module.js')+'" ');
  return versions;
}
