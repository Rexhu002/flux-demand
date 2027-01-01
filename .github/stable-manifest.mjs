import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
function git(...args){
  const text=execFileSync('git',args,{encoding:'utf8',maxBuffer:64*1024*1024});
  return args.includes('-z')?text:text.trim();
}
const sha=git('rev-parse','HEAD'),previous=process.argv[2]||null;
const tested=readFileSync('.github/upgrade-from','utf8').trim().split(/\s+/);
const refs=new Set([...tested,...(previous?[previous]:[])]);
// Extra diffs are for offline comparisons only. Do not turn an old tag
// into a tested upgrade path or select releases by tag name or clock.
function recentStableBases(){
  if(!previous)return [];
  const tags=new Set();
  for(const row of git('for-each-ref','--format=%(refname) %(objectname) %(*objectname)','refs/tags/stable-*').split('\n')){
    const [name,object,peeled]=row.split(' '),target=peeled||object;
    if(target&&name==='refs/tags/stable-'+target.slice(0,12))tags.add(target);
  }
  return git('rev-list','--first-parent','--max-count=1024',previous).split('\n')
    .filter(id=>tags.has(id)&&!refs.has(id)).slice(0,12);
}
// Older packages shipped the entire migration directory. Later packages use an explicit file list.
function shippedMigrations(ref){
  const paths=git('ls-tree','-r','-z','--name-only',ref,'--','drizzle').split('\0').filter(path=>path.endsWith('.sql'));
  if(!git('ls-tree','--name-only',ref,'--','scripts/release-files.mjs'))return paths;
  const included=new Set(git('show',ref+':.dockerignore').split(/\r?\n/));
  return paths.filter(path=>included.has('!'+path));
}
const currentMigrations=shippedMigrations(sha);
const comparisons={};
let remaining=64*1024;
for(const base of [...refs,...recentStableBases()]){
  git('merge-base','--is-ancestor',base,sha);
  const changedFiles=git('diff','--no-renames','--name-only','-z',base,sha).split('\0').filter(Boolean);
  const oldMigrations=new Set(shippedMigrations(base));
  const entry={behindBy:Number(git('rev-list','--count',base+'..'+sha)),changedFiles,
    newMigrations:currentMigrations.filter(path=>!oldMigrations.has(path))};
  if(!refs.has(base)){
    // The original set always wins. Omit an oversized extra in full: a
    // partial file list would hide local overlaps from existing clients.
    const bytes=Buffer.byteLength(JSON.stringify({[base]:entry}))-1;
    if(bytes>remaining)continue;
    remaining-=bytes;
  }
  comparisons[base]=entry;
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
