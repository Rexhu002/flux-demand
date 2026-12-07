// Called inside the Docker build, where Git metadata is deliberately excluded.
import {readFileSync,writeFileSync} from 'node:fs';
import {isSha} from './baseline.mjs';
const current=readFileSync('BASELINE','utf8').trim();
const supplied=process.env.FLOWDESK_UPSTREAM_SHA||'';
if(supplied&&(!isSha(supplied)||isSha(current)&&current!==supplied))
  throw Error('上游 SHA 无效或与部署包基准不一致');
if(!isSha(current)&&!supplied)
  throw Error('请使用已标记的部署包，或通过构建参数 FLOWDESK_UPSTREAM_SHA 指定已核对的上游 SHA');
const version=process.env.FLOWDESK_COMPANY_BUILD||readFileSync('COMPANY_BUILD','utf8').trim();
if(version&&!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(version))throw Error('公司构建编号格式无效');
writeFileSync('BASELINE',(supplied||current)+'\n');
writeFileSync('COMPANY_BUILD',version+'\n');
