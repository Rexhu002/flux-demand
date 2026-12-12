// Git blob IDs hash the unfiltered bytes (or the link target bytes for mode 120000).
import {createHash} from 'node:crypto';
import {realpathSync,readdirSync,lstatSync,readFileSync,readlinkSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
function fileIdentity(file,s){
  if(!s.isFile()&&!s.isSymbolicLink())return null;
  const data=s.isSymbolicLink()?readlinkSync(file,{encoding:'buffer'}):readFileSync(file);
  const sha=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
  return {sha,mode:s.isSymbolicLink()?'120000':(s.mode&0o111)?'100755':'100644'};
}
export function verifyTree(dir,base,{mirror,tree,'release-dir':release}){
  const expected=new Map();
  if(release){
    if(tree||realpathSync(release)===realpathSync(dir))throw Error('请单独提供同版、独立解压的原始发布包目录');
    const baseline=join(release,'BASELINE');
    if(!lstatSync(baseline).isFile()||readFileSync(baseline,'utf8').trim()!==base)throw Error('原始发布包 BASELINE 与部署基准不符');
    function original(relative){
      for(const name of readdirSync(join(release,relative))){
        if(name==='.git')continue;
        const path=relative?relative+'/'+name:name,file=join(release,path),s=lstatSync(file);
        if(s.isDirectory()){original(path);continue;}
        const item=fileIdentity(file,s);
        if(!item)throw Error('原始发布包包含特殊文件');
        expected.set(path,item);
      }
    }
    original('');
    if(!expected.has('.dockerignore')||!expected.has('server/api.mjs'))throw Error('原始发布包缺少必要文件');
  }else if(tree){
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
      const item=fileIdentity(file,s);
      if(!item||item.sha!==original.sha||item.mode!==original.mode)modified.push(path);
    }
  }
  walk('');
  return {added:added.sort(),modified:modified.sort(),deleted:[...expected.keys()].sort()};
}
