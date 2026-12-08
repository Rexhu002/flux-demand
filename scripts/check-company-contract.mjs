import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url);
const files=process.argv.slice(2).map(file=>resolve(file));
if(!files.length)files.push(fileURLToPath(new URL('tests/company-access-validation.test.mjs',root)));
const result=spawnSync(process.execPath,['--test',...files],{stdio:'inherit',
  env:{...process.env,FLOWDESK_CONTRACT_HOST:new URL('./company-contract.mjs',import.meta.url).href}});
if(result.error)throw result.error;
process.exitCode=result.status??1;
