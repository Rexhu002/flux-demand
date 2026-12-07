import '../dist/update-compare.js';
// Read-only comparison. All company files and patch paths are processed locally.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {isSha,upstreamBaseline} from './baseline.mjs';

const root=new URL('../',import.meta.url);
const git=(args,cwd)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:64*1024*1024});
const records=text=>text.split('\0').filter(Boolean);
function mirrorReport(dir,ref,base){
  const run=(...args)=>git(args,dir);
  const head=run('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
  run('cat-file','-e',base+'^{commit}');
  if(run('merge-base',base,head).trim()!==base) throw Error('基准不在目标版本的祖先链上，请核对来源或镜像历史。');
  const range=base+'..'+head;
  const commits=run('log','--reverse','--format=%h %s',range).trim();
  return {head,count:Number(run('rev-list','--count',range)),commits:commits?commits.split('\n'):[],
    files:records(run('diff','--no-renames','--name-only','-z',base,head)),filesComplete:true};
}

function githubReport(path,base){
  const data=JSON.parse(readFileSync(path,'utf8'));
  return globalThis.FlowUpdateCompare(data,base);
}

function patchFiles(path){
  // Reverse numstat includes deleted paths and the old names of renamed files.
  const files=new Set();
  for(const opts of [[],['--reverse']]){
    const stats=git(['apply','--numstat','-z',...opts,'--',resolve(path)],tmpdir());
    for(const line of records(stats)) files.add(line.replace(/^[^\t]+\t[^\t]+\t/,''));
  }
  return files;
}

try{
  const {values:v}=parseArgs({options:{
    baseline:{type:'string'},mirror:{type:'string'},ref:{type:'string'},compare:{type:'string'},patch:{type:'string'}
  }});
  if(Boolean(v.mirror)===Boolean(v.compare)||(!v.mirror&&v.ref))
    throw Error('选择 --mirror <镜像目录> [--ref refs/heads/main] 或 --compare <GitHub 比较 JSON>，可加 --baseline <文件> 和 --patch <补丁>。');
  const base=v.baseline?readFileSync(v.baseline,'utf8').trim():upstreamBaseline(root);
  if(!isSha(base)) throw Error('上游基准未知。请凭最近一次验收的部署包或部署记录确认完整 SHA，并通过 --baseline 指定文件。');
  const report=v.mirror?mirrorReport(v.mirror,v.ref??'refs/heads/main',base):githubReport(v.compare,base);
  const changed=[...new Set(report.files)].sort();
  const patch=v.patch?patchFiles(v.patch):null;
  console.log(JSON.stringify({baseline:base,upstream:report.head,behindBy:report.count,commits:report.commits,
    commitsComplete:report.commits.length===report.count,changedFiles:changed,filesComplete:report.filesComplete,
    patchOverlap:patch?changed.filter(p=>patch.has(p)):null},null,2));
}catch(e){console.error('更新检查失败：'+e.message);process.exitCode=1;}
