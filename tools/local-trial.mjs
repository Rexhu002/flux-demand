// Local simulation only. The trial is a new private folder, never a company installation.
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {copyFile,lstat,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {storedLocalSecret} from '../server/local-auth.mjs';
import {copyRuntime,provision,setup} from './project-rehearsal.mjs';

const base=resolve(import.meta.dirname,'..');
const profile='Flowdesk local sample 1\n';
const app='程序';
const data='试用记录';
const host='127.0.0.1';
const route='/?edition=v2#projects';
const scenario=setup(true);

export async function prepareTrial(folder){
  await mkdir(folder,{mode:0o700});
  const root=join(folder,app);
  await copyRuntime(base,base,root,{persistent:true});
  await mkdir(join(root,'tools'));
  for(const f of ['local-trial.mjs','project-rehearsal.mjs'])
    await copyFile(join(base,'tools',f),join(root,'tools',f));
  await copyFile(join(base,'tools','试用说明.txt'),join(folder,'试用说明.txt'));
  await writeFile(join(folder,'打开流策.command'),await readFile(join(base,'tools','打开流策.command')),{mode:0o755});
  await writeFile(join(root,'TRIAL'),profile);
}

async function boot(root,dir,port,signal){
  signal.throwIfAborted();
  const password=storedLocalSecret(dir,'owner-password');
  const token=storedLocalSecret(dir,'sample-token');
  const apps=[{company:'default',id:'sample',token,label:'本地模拟分析',demandIds:scenario.ids,
    actions:['project.context.read','analysis.submit']}];
  // Deliberately do not inherit any deployment, adapter or user configuration.
  const child=spawn(process.execPath,['server/local.mjs'],{cwd:root,stdio:['ignore','pipe','pipe'],
    env:{HOST:host,PORT:String(port),DATA_DIR:dir,FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),
      FLOWDESK_REVIEW_INTERVAL_MS:'0'}});
  let occupied=false;
  child.stderr.on('data',chunk=>{if(String(chunk).includes('EADDRINUSE'))occupied=true;});
  const closed=once(child,'close');
  const stop=async()=>{
    if(child.pid&&child.exitCode===null&&!child.signalCode){
      const timer=setTimeout(()=>child.kill('SIGKILL'),4500);
      timer.unref();
      child.kill('SIGTERM');
      try{await closed;}finally{clearTimeout(timer);}
    }
  };
  try{
    const startup=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
    const [first]=await Promise.race([once(child.stdout,'data',{signal:startup}),closed.then(()=>[null])]);
    const n=Number(/^Flowdesk listening on 127\.0\.0\.1:(\d+)$/m.exec(String(first))?.[1]);
    if(!n){
      if(occupied&&port)return boot(root,dir,0,signal);
      throw Error('本机服务启动失败。请检查文件夹完整性、写入权限与可用空间。');
    }
    const url='http://'+host+':'+n;
    const headers={authorization:'Basic '+Buffer.from('owner:'+password).toString('base64')};
    const response=await fetch(url+'/api/workspace',{headers,redirect:'error',signal:startup});
    if(!response.ok)throw Error('未能读取本机试用空间，已停止。');
    const {revision}=await response.json();
    return {url,port:n,revision,password,token,stop,closed};
  }catch(e){await stop();throw e;}
}

async function initialize(root,folder,signal){
  const staging=await mkdtemp(join(folder,'.准备-'));
  try{
    const session=await boot(root,staging,0,signal);
    try{
      const {url,password,token}=session;
      const trial=await provision({url,password,token,root,signal,scenario,sampleMember:true});
      if(trial.summary.mode!=='selected')throw Error('样例校验失败。');
      await trial.action('more');
      const pages=await trial.list('2304');
      if(pages[0].projects['2304'].total!==25||!pages.some(p=>p.items.some(i=>i.kind==='wait'))||
         !pages.some(p=>p.items.some(i=>i.kind==='review')))throw Error('推荐卡排序的分析题未准备完成。');
    }finally{await session.stop();}
    signal.throwIfAborted();
    await writeFile(join(staging,'ready'),profile,{flag:'wx'});
    // No user can enter the trial before every initial receipt is committed.
    await rename(staging,join(folder,'空间'));
  }finally{await rm(staging,{force:true,recursive:true});}
}

export async function startTrial(folder,signal=new AbortController().signal){
  const root=resolve(folder,app),state=resolve(folder,data),dir=join(state,'空间');
  if(await readFile(join(root,'TRIAL'),'utf8')!==profile)throw Error('请从完整的试用包启动。');
  await mkdir(state,{mode:0o700,recursive:true});
  if(!(await lstat(state)).isDirectory())throw Error('请检查试用记录目录。');
  // An exclusive local transaction unwinds even if the launcher is force-closed.
  const lock=new DatabaseSync(join(state,'运行锁.sqlite'));
  try{
    try{lock.exec('BEGIN IMMEDIATE');}
    catch(e){if(e.errcode===5)throw Error('流策已经运行。请在原终端按回车重新打开。');throw e;}
    const existing=await lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
    if(!existing)await initialize(root,state,signal);
    if(!(await lstat(dir)).isDirectory())throw Error('试用空间异常，已保留原文件。');
    for(const name of ['ready','flowdesk.sqlite','sample-token','owner-password']){
      const item=await lstat(join(dir,name)).catch(()=>null);
      if(!item?.isFile()||!item.size)throw Error('试用记录不完整，已停止启动。请保留整个试用文件夹。');
    }
    if(await readFile(join(dir,'ready'),'utf8')!==profile)throw Error('试用空间版本不匹配。');
    const previous=Number(await readFile(join(state,'port'),'utf8').catch(()=>0));
    const session=await boot(root,dir,previous>=1024&&previous<=65535&&Number.isInteger(previous)?previous:0,signal);
    try{
      if(!session.revision)throw Error('未读到已保存的试用记录。');
      if(previous!==session.port)await writeFile(join(state,'port'),String(session.port));
      signal.throwIfAborted();
      session.closed.then(()=>lock.close());
      return {url:session.url,password:session.password,first:!existing,stop:session.stop,closed:session.closed};
    }catch(e){await session.stop();throw e;}
  }catch(e){lock.close();throw e;}
}

async function serve(manual){
  if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('请在本机终端打开，避免把登录信息写进日志。');
  const exit=new AbortController();
  for(const event of ['SIGTERM','SIGHUP','SIGINT'])process.once(event,()=>exit.abort());
  console.log('正在读取流策试用空间。首次启动会在本机准备 25 个模拟项目…');
  const trial=await startTrial(resolve(base,'..'),exit.signal);
  const url=trial.url+route;
  const launch=()=>{
    if(!manual&&process.platform==='darwin')spawn('/usr/bin/open',[url],{stdio:'ignore'}).on('error',()=>console.log('请在浏览器中打开上方地址。'));
  };
  try{
    const input=createInterface({input:process.stdin,output:process.stdout,terminal:true,signal:exit.signal});
    input.on('SIGINT',()=>input.close());
    input.on('line',line=>{if(line.trim().toLowerCase()==='q')input.close();else if(!line.trim())launch();});
    const end=once(input,'close');
    console.log(trial.first?'已准备 25 个项目、217 道分析题。':'已重新打开上次的试用空间。');
    console.log('\n流策 · 本机模拟数据\n'+url+'\n\n用户名  owner\n密码    '+trial.password+'\n');
    console.log('从「今日 → 待复核 → 推荐卡排序」开始。请勿输入真实业务数据。');
    console.log('请保留此窗口。按回车重开浏览器，输入 q 再回车退出。已保存的记录会保留在本机。');
    launch();
    try{await Promise.race([end,trial.closed.then(()=>{throw Error('服务已中止，请重新双击打开流策。');})]);}
    finally{input.close();}
  }finally{await trial.stop();}
}

async function main(){
  if(process.versions.node.split('.')[0]!=='24')throw Error('请使用 Node.js 24。');
  process.umask(0o077);
  const [mode,folder]=process.argv.slice(2);
  if(mode==='--pack'&&folder)return prepareTrial(resolve(folder));
  if(mode==='--serve')return serve(folder==='--manual');
  throw Error('用法  node tools/local-trial.mjs --pack 新文件夹');
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
