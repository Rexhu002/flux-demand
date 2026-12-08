// v1 fixture for upstream and private node:test suites. Every run starts a fresh local database.
import {DatabaseSync,backup} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';

export async function startContractHost(t,{databaseCopy,policyFile,members=[],owner='fixture-owner',ingestKeys={}}={}){
  const data=await mkdtemp(join(tmpdir(),'flowdesk-contract-'));
  try{
    if(databaseCopy){
      const source=new DatabaseSync(databaseCopy,{readOnly:true});
      try{await backup(source,join(data,'flowdesk.sqlite'));}finally{source.close();}
    }
  }catch(error){await rm(data,{recursive:true,force:true});throw error;}
  const proxy=randomUUID();
  const proc=spawn(process.execPath,['server/local.mjs'],{cwd:new URL('../',import.meta.url),env:{
    DATA_DIR:data,HOST:'127.0.0.1',PORT:'0',FLOWDESK_PROXY_KEY:proxy,FLOWDESK_OWNER_SUBJECT:owner,
    FLOWDESK_POLICY_FILE:policyFile||'',FLOWDESK_MEMBERS:JSON.stringify(members),FLOWDESK_INGEST_KEYS:JSON.stringify(ingestKeys)
  },stdio:['ignore','pipe','inherit']});
  const exit=once(proc,'exit');
  t.after(async()=>{
    if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
    try{await exit;}finally{await rm(data,{recursive:true,force:true});}
  });
  const lines=createInterface({input:proc.stdout});
  const listening=new Promise(resolve=>lines.on('line',line=>{
    const match=line.match(/^Flowdesk listening on 127\.0\.0\.1:(\d+)$/);
    if(match)resolve(match[1]);
  }));
  const port=await Promise.race([listening,exit.then(()=>{throw Error('公司契约测试服务启动失败');})]);
  const origin='http://127.0.0.1:'+port;
  async function request(path,{subject=owner,body,headers={}}={}){
    const url=new URL(path,origin);
    if(url.origin!==origin)throw Error('契约测试请求只能访问本次临时实例');
    return fetch(url,{redirect:'error',method:body===undefined?'GET':'POST',
      headers:{'Content-Type':'application/json',...(subject?{'x-flowdesk-proxy-key':proxy,'x-flowdesk-subject':subject}:{}),...headers},
      body:body===undefined?undefined:JSON.stringify(body)});
  }
  return {request};
}
