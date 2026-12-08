import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const sha=git('rev-parse','HEAD'),previous=process.argv[2]||null;
const tested=readFileSync('.github/upgrade-from','utf8').trim().split(/\s+/);
const refs=new Set([...tested,...(previous?[previous]:[])]);
const comparisons={};
for(const base of refs){
  git('merge-base','--is-ancestor',base,sha);
  const changedFiles=git('diff','--no-renames','--name-only','-z',base,sha).split('\0').filter(Boolean);
  comparisons[base]={behindBy:Number(git('rev-list','--count',base+'..'+sha)),changedFiles,
    newMigrations:git('diff','--diff-filter=A','--name-only',base,sha,'--','drizzle/*.sql').split('\n').filter(Boolean)};
}
const diff=comparisons[previous||tested[0]];
const impact=JSON.parse(readFileSync('.github/stable-impact.json','utf8'));
writeFileSync('stable.json',JSON.stringify({schemaVersion:1,channel:'stable',sha,previousStable:previous,
  testedFrom:tested,changedFiles:diff.changedFiles,newMigrations:diff.newMigrations,impact,comparisons,ciRun:process.env.COMPAT_RUN_URL||null}));
writeFileSync('stable-notes.md',['## 接入方影响',...Object.values(impact).flat().map(s=>'- '+s),'','兼容性检查 '+(process.env.COMPAT_RUN_URL||'')].join('\n'));
