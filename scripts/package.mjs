import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {upstreamBaseline} from './baseline.mjs';
const rootUrl=new URL('../',import.meta.url),root=fileURLToPath(rootUrl);
mkdirSync(root+'outputs',{recursive:true});
const files=readdirSync(root+'dist',{withFileTypes:true}).filter(entry=>entry.isFile() && /\.(js|html|css|md)$/.test(entry.name)).map(entry=>'dist/'+entry.name);
const temp=mkdtempSync(join(tmpdir(),'flowdesk-package-'));
try{
  writeFileSync(join(temp,'BASELINE'),(upstreamBaseline(rootUrl)??'unknown')+'\n');
  execFileSync('tar',['-czf','outputs/flowdesk.tar.gz','Dockerfile','compose.yaml','README.md','server','drizzle','scripts','tests',...files,'-C',temp,'BASELINE'],{cwd:root,stdio:'inherit'});
}finally{rmSync(temp,{recursive:true,force:true});}
