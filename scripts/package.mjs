import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {upstreamBaseline} from './baseline.mjs';
import {releaseFiles,releaseRoot} from './release-files.mjs';

const files=releaseFiles().filter(file=>file!=='BASELINE');
const output=join(releaseRoot,'outputs');
mkdirSync(output,{recursive:true});
const temp=mkdtempSync(join(output,'.package-'));
try{
  writeFileSync(join(temp,'BASELINE'),(upstreamBaseline(new URL('../',import.meta.url))??'unknown')+'\n');
  const archive=join(temp,'flowdesk.tar.gz');
  execFileSync('tar',['--no-recursion','-czf',archive,...files,'-C',temp,'BASELINE'],{cwd:releaseRoot,stdio:'inherit'});
  renameSync(archive,join(output,'flowdesk.tar.gz'));
}finally{rmSync(temp,{recursive:true,force:true});}
