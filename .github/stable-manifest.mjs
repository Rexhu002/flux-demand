import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const sha=git('rev-parse','HEAD'),previous=process.argv[2]||null;
const tested=readFileSync('.github/upgrade-from','utf8').trim().split(/\s+/);
const refs=new Set([...tested,...(previous?[previous]:[])]);
// Older packages shipped the entire migration directory. Later packages use an explicit file list.
function shippedMigrations(ref){
  const paths=git('ls-tree','-r','--name-only',ref,'--','drizzle').split('\n').filter(path=>path.endsWith('.sql'));
  if(!git('ls-tree','--name-only',ref,'--','scripts/release-files.mjs'))return paths;
  const included=new Set(git('show',ref+':.dockerignore').split(/\r?\n/));
  return paths.filter(path=>included.has('!'+path));
}
const currentMigrations=shippedMigrations(sha);
const comparisons={};
for(const base of refs){
  git('merge-base','--is-ancestor',base,sha);
  const changedFiles=git('diff','--no-renames','--name-only','-z',base,sha).split('\0').filter(Boolean);
  const oldMigrations=new Set(shippedMigrations(base));
  comparisons[base]={behindBy:Number(git('rev-list','--count',base+'..'+sha)),changedFiles,
    newMigrations:currentMigrations.filter(path=>!oldMigrations.has(path))};
}
const diff=comparisons[previous||tested[0]];
const impact=JSON.parse(readFileSync('.github/stable-impact.json','utf8'));
const name='flowdesk.tar.gz',path='outputs/'+name;
if(execFileSync('tar',['-xOzf',path,'BASELINE'],{encoding:'utf8'}).trim()!==sha)
  throw Error('部署包版本与发布提交不一致，已停止发布');
const data=readFileSync(path);
const artifact={name,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
writeFileSync('outputs/SHA256SUMS',artifact.sha256+'  '+name+'\n');
writeFileSync('stable.json',JSON.stringify({schemaVersion:1,channel:'stable',sha,previousStable:previous,
  testedFrom:tested,changedFiles:diff.changedFiles,newMigrations:diff.newMigrations,impact,artifact,comparisons,ciRun:process.env.COMPAT_RUN_URL||null}));
writeFileSync('stable-notes.md',['## 接入方影响',...Object.values(impact).flat().map(s=>'- '+s),'','部署包 SHA-256 `'+artifact.sha256+'`','','兼容性检查 '+(process.env.COMPAT_RUN_URL||'')].join('\n'));
