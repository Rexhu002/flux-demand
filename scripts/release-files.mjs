// Docker and the downloadable package share one exact list of release paths.
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export const releaseRoot=fileURLToPath(new URL('../',import.meta.url));
export function releaseFiles(){
  const root=realpathSync(releaseRoot);
  const [exclude,...entries]=readFileSync(resolve(root,'.dockerignore'),'utf8').split(/\r?\n/).filter(line=>line&&!line.startsWith('#'));
  if(exclude!=='**')throw Error('部署清单必须默认排除所有文件');
  return entries.map(entry=>{
    if(!/^![\p{L}\d_.-]+(?:\/[\p{L}\d_.-]+)*$/u.test(entry)||entry.split(/[!/]/).some(part=>part==='.'||part==='..'))
      throw Error('部署清单需要明确的相对文件路径：'+entry);
    const name=entry.slice(1),path=resolve(root,name);
    if(realpathSync(path)!==path||!statSync(path).isFile())throw Error('部署清单只接受普通文件：'+name);
    return name;
  });
}
