import {execFileSync} from 'node:child_process';
import {upstreamBaseline,isSha} from './baseline.mjs';
const root=new URL('../',import.meta.url);
const recorded=upstreamBaseline(root),baseline=process.env.FLOWDESK_UPSTREAM_SHA||recorded;
if(!isSha(baseline)||recorded&&recorded!==baseline)
  throw Error('请从已核对的上游版本提供 FLOWDESK_UPSTREAM_SHA，或从正式部署包构建。');
execFileSync('docker',['compose','build','flowdesk'],{cwd:root,stdio:'inherit',env:{...process.env,FLOWDESK_UPSTREAM_SHA:baseline}});
