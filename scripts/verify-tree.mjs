// Git blob IDs hash the unfiltered bytes (or the link target bytes for mode 120000).
import {createHash} from 'node:crypto';
import {readdirSync,lstatSync,readFileSync,readlinkSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
export function verifyTree(dir,base,{mirror,tree}){
  const expected=new Map();
  if(tree){
    const doc=JSON.parse(readFileSync(tree,'utf8'));
    if(doc.truncated!==false||!Array.isArray(doc.tree))throw Error('需要未截断的 GitHub recursive tree JSON');
    for(const item of doc.tree){
      if(item.type==='tree')continue;
      if(item.type!=='blob'||!/^[a-f0-9]{40}$/.test(item.sha))throw Error('不支持的 tree 条目');
      expected.set(item.path,item);
    }
  }else{
    if(!mirror)throw Error('校验目录需要 --mirror 或 --tree <基准递归树 JSON>');
    const output=execFileSync('git',['ls-tree','-rz',base],{cwd:mirror,encoding:'utf8',maxBuffer:64*1024*1024});
    for(const entry of output.split('\0').filter(Boolean)){
      const tab=entry.indexOf('\t'),[mode,type,sha]=entry.slice(0,tab).split(' ');
      if(type!=='blob')throw Error('基准包含未支持的子模块');
      expected.set(entry.slice(tab+1),{mode,sha});
    }
  }
  const added=[],modified=[];
  function walk(relative){
    for(const name of readdirSync(join(dir,relative))){
      if(name==='.git')continue;
      const path=relative?relative+'/'+name:name,file=join(dir,path),s=lstatSync(file);
      if(s.isDirectory()){walk(path);continue;}
      if(!expected.has(path)){added.push(path);continue;}
      const original=expected.get(path);expected.delete(path);
      if(!s.isFile()&&!s.isSymbolicLink()){modified.push(path);continue;}
      const data=s.isSymbolicLink()?readlinkSync(file,{encoding:'buffer'}):readFileSync(file);
      const hash=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
      const mode=s.isSymbolicLink()?'120000':(s.mode&0o111)?'100755':'100644';
      if(hash!==original.sha||mode!==original.mode)modified.push(path);
    }
  }
  walk('');
  return {added:added.sort(),modified:modified.sort(),deleted:[...expected.keys()].sort()};
}
