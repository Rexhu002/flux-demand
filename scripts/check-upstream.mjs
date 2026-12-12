import '../dist/update-compare.js';
import {verifyTree} from './verify-tree.mjs';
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
    baseline:{type:'string'},mirror:{type:'string'},ref:{type:'string'},compare:{type:'string'},patch:{type:'string'},'patch-files':{type:'string'},'verify-tree':{type:'string'},'release-dir':{type:'string'},tree:{type:'string'},manifest:{type:'string'}
  }});
  if(v['release-dir']&&!v['verify-tree'])throw Error('--release-dir 需要同时提供 --verify-tree 部署目录');
  if([v.mirror,v.compare,v.manifest].filter(Boolean).length>1||!(v.mirror||v.compare||v.manifest||v['verify-tree'])||(!v.mirror&&v.ref))
    throw Error('选择 --mirror <镜像目录> [--ref refs/heads/stable] 或 --compare <GitHub 比较 JSON>，可加 --baseline <文件> 和 --patch <补丁>。');
  const base=v.baseline?readFileSync(v.baseline,'utf8').trim():upstreamBaseline(root);
  if(!isSha(base)) throw Error('上游基准未知。请凭最近一次验收的部署包或部署记录确认完整 SHA，并通过 --baseline 指定文件。');
  const tree=v['verify-tree']?verifyTree(v['verify-tree'],base,v):null;
  if(!v.mirror&&!v.compare&&!v.manifest){console.log(JSON.stringify({baseline:base,tree},null,2));process.exit(0);}
  let report;
  if(v.manifest){
    const m=JSON.parse(readFileSync(v.manifest,'utf8')),entry=m.comparisons?.[base];
    if(!isSha(m.sha)||m.schemaVersion!==1||m.channel!=='stable'||(!entry&&base!==m.sha))throw Error('清单未覆盖当前基准，请改用完整镜像');
    if(entry&&(!Number.isSafeInteger(entry.behindBy)||entry.behindBy<0||!Array.isArray(entry.changedFiles)||entry.changedFiles.some(p=>typeof p!=='string')))throw Error('稳定清单条目无效');
    const run=String(m.ciRun||'').match(/^https:\/\/github\.com\/Rexhu002\/flux-demand\/actions\/runs\/(\d+)$/);
    report={head:m.sha,count:entry?.behindBy??0,files:entry?.changedFiles??[],commits:[],filesComplete:true,...(run?{ci:{runId:Number(run[1]),state:'success'}}:{})};
  }else report=v.mirror?mirrorReport(v.mirror,v.ref??'refs/heads/stable',base):githubReport(v.compare,base);
  const changed=[...new Set(report.files)].sort();
  let patch=null;
  if(v.patch){try{patch=patchFiles(v.patch);}catch{throw Error('补丁缺失或格式损坏。请用 git diff 重新导出，或使用 --patch-files 每行一个相对路径。');}}
  if(v['patch-files']||tree){
    patch??=new Set();
    const paths=v['patch-files']?readFileSync(v['patch-files'],'utf8').split(/\r?\n/).filter(Boolean):[];
    for(const path of [...paths,...(tree?Object.values(tree).flat():[])])patch.add(path);
  }
  console.log(JSON.stringify({baseline:base,upstream:report.head,behindBy:report.count,commits:report.commits,
    commitsComplete:report.commits.length===report.count,changedFiles:changed,filesComplete:report.filesComplete,
    ...(report.ci?{ci:report.ci}:{}),...(tree?{tree}:{}),patchOverlap:patch?changed.filter(p=>patch.has(p)):null},null,2));
}catch(e){console.error('更新检查失败：'+e.message);process.exitCode=1;}
