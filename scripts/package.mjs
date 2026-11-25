import {execFileSync} from 'node:child_process';
import {mkdirSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
mkdirSync(root+'outputs',{recursive:true});
const files=readdirSync(root+'dist',{withFileTypes:true}).filter(entry=>entry.isFile() && /\.(js|html|css|md)$/.test(entry.name)).map(entry=>'dist/'+entry.name);
execFileSync('tar',['-czf','outputs/flowdesk.tar.gz','--','Dockerfile','compose.yaml','README.md','server','drizzle','scripts','tests',...files],{cwd:root,stdio:'inherit'});
