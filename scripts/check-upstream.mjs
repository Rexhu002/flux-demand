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
  const prefix='https://api.github.com/repos/Rexhu002/flux-demand/compare/'+base+'...';
  const head=data.url?.startsWith(prefix)?data.url.slice(prefix.length):'';
  if(!isSha(head)||data.base_commit?.sha!==base||data.merge_base_commit?.sha!==base||
     !['ahead','identical'].includes(data.status)||data.behind_by!==0)
    throw Error('比较结果与基准不匹配、已分叉或未使用固定 SHA。');
  if(!Array.isArray(data.files)||!Array.isArray(data.commits)||!Number.isSafeInteger(data.total_commits)||
     data.ahead_by!==data.total_commits||data.total_commits<0||data.commits.length>data.total_commits||
     (head===base ? data.total_commits!==0 : data.commits.at(-1)?.sha!==head))
    throw Error('缺少完整的比较元数据，请获取未分页的原始 Compare JSON 或改用镜像。');
  const files=data.files.flatMap(f=>{
    if(!f.filename||(f.status==='renamed'&&!f.previous_filename)) throw Error('比较结果缺少文件名。');
    return f.previous_filename?[f.previous_filename,f.filename]:[f.filename];
  });
  return {head,count:data.total_commits,commits:data.commits.map(c=>c.sha.slice(0,7)+' '+c.commit.message.split('\n')[0]),
    files,filesComplete:data.files.length<300};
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
