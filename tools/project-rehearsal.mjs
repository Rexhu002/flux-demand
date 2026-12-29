// Node 24. Local, disposable rehearsal. Read only trusted checkouts. Never target a live instance.
import {strict as assert} from 'node:assert';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {copyFile,mkdtemp,readdir,readFile,rm,mkdir,lstat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const titles=['卡片信息密度','列表样式','信息流广告频控优化','推荐卡排序','商户详情页入口','多商户去重','筛选区动线','预算保护',
  '区域灵活匹配','曝光节奏','特色服务展示','搜索词拓展','资质标签','附近地图入口','城市定位','相似类目扩展',
  '意向表单','卡片价格','本地优惠券','品牌混排','同店频控','商户名称截断','到店路线与多入口展示一致性优化（长标题与窄屏演练）','商户封面','跨城承接'];
const catalog=titles.map((_,i)=>String(2301+i));
const target='2304';
export const setup=scale=>scale?{
  ids:catalog,topics:[8,7,6,5,4,3,2,1],expected:{review:9,wait:12,both:4,affected:17}
}:{
  ids:['2303',target],topics:[8,5],expected:{review:1,wait:1,both:1,affected:1}
};
const company='default',connector='sample';
const states=i=>({review:i%3===0,wait:i%2===1});
const dbRoute='/api/workspace';
const analysisRoute='/api/agent/v1/analysis-results?company=default&';
const metrics=[
  ['spend','消耗','元',v=>v.spend],
  ['cvr','点击转化率','%',v=>100*v.deep/v.clicks],
  ['impressions','卡片曝光','次',v=>v.impressions],
  ['ctr','CTR','%',v=>100*v.clicks/v.impressions],
  ['valid_rate','线索有效率','%',v=>100*v.valid/v.deep],
  ['deep','深转化','次',v=>v.deep],
  ['cpa','转化成本','元',v=>v.spend/v.deep],
  ['clicks','点击数','次',v=>v.clicks]
];
// Each role has exactly one synthetic arm and one SID. Only the simulated
// analysis source observes valid leads. Project 2301 lacks the last local day.
function measurements(i,index,n){
  const base=100+2*i+n,deep=n===-2&&i===2?0:10+index;
  return {impressions:10*base,clicks:base+index,deep,spend:base*(index?(i%2?1.04:0.96):1),valid:deep?3+index:0};
}
function fact(id,n,arms){
  const i=catalog.indexOf(id),[key,label,unit,measure]=metrics[(n-1)%metrics.length];
  const values={};
  for(const arm of arms){
    const sum={};
    for(const day of [-3,-2,-1]){
      const data=measurements(i,arm.role==='treatment'?1:0,day);
      for(const [key,value] of Object.entries(data))sum[key]=(sum[key]||0)+value;
    }
    values[arm.id]=Number(measure(sum).toFixed(6));
  }
  return {key,label,unit,values};
}

export async function copyRuntime(base,ui,dest,{persistent=false}={}){
  const declared=new Set((await readFile(join(base,'.dockerignore'),'utf8')).split(/\r?\n/));
  const directory=async (folder,re,src=base)=>{
    const dir=join(src,folder);
    if(!(await lstat(dir)).isDirectory())throw Error('请提供本机源码目录。');
    const names=(await readdir(dir,{withFileTypes:true})).filter(f=>re.test(f.name)&&
      (folder==='dist'||declared.has('!'+folder+'/'+f.name)));
    await mkdir(join(dest,folder),{recursive:true});
    for(const f of names){
      if(!f.isFile())throw Error('只支持本机普通源码文件。');
      await copyFile(join(dir,f.name),join(dest,folder,f.name));
    }
    return names.map(f=>f.name);
  };
  // Never merge trees or retain a stale browser file removed by the designer.
  const srv=await directory('server',/^[a-z0-9-]+\.mjs$/);
  await directory('drizzle',/^\d+_[a-z0-9_]+\.sql$/);
  await directory('scripts',/^(web-assets|baseline)\.mjs$/);
  await directory('adapters/project',/^(client|contract|capture|capture-contract)\.mjs$/);
  if(declared.has('!adapters/workspace/client.mjs'))
    await directory('adapters/workspace',/^client\.mjs$/);
  await directory('dist',/^[a-z0-9-]+\.(?:js|css|html)$/,ui);
  await writeFile(join(dest,'dist','workspace.md'),`---
company: ${persistent?'流策本机试用 · 模拟数据':'模拟联调空间'}
timezone: Asia/Shanghai
primary_metric: cost
followup_change_pct: 10
experiment_table: example_sid_day
business_table: example_business_day
partition_field: dt
sid_field: sid
---

${persistent?'# 流策本机试用\n仅使用模拟项目。确认保存的记录保存在本机试用文件夹，未连接真实平台。':'# 临时演练空间\n仅供本地模拟联调。没有连接真实平台，关闭后不保留这里的操作。'}
`);
  if(ui!==base){
    const shared=new Set();
    for(const file of srv){
      const code=await readFile(join(dest,'server',file),'utf8');
      for(const m of code.matchAll(/\.\.\/dist\/([a-z0-9-]+\.js)/g))shared.add(m[1]);
    }
    for(const key of shared){
      const same=(await readFile(join(dest,'dist',key))).equals(await readFile(join(base,'dist',key)));
      if(!same)throw Error('前后端共享文件存在差异，需单独核对后再联调。文件为 '+key);
    }
  }
}

function initialData(ids){
  const now=Date.now(),day=n=>new Date(now+28800000+n*86400000).toISOString().slice(0,10);
  return ids.map(k=>{
    const i=catalog.indexOf(k);
    const experimentArms=[{role:'control',name:'基线',sid:'sample-c-'+k,share:50,strategy:'现状'},
      {role:'treatment',name:'策略 B',sid:'sample-t-'+k,share:50,strategy:titles[i]}];
    const placement=i%3===1?'搜索列表':'推荐卡';
    const v={id:Number(k),title:titles[i],owner:'',cat:'广告体验',state:'实验中',analysisMetric:'cost',
      priority:k===target?'P0 紧急':'P1 高',sidStart:day(-4),expStart:day(-3),sid:experimentArms[1].sid,
      placements:[placement],created:day(-7),updated:day(-1),logs:[],experimentArms,sidDaily:[]};
    for(let n=-3;n<0;n++)for(const [index,{sid}] of experimentArms.entries()){
      // The first project is missing a day even though its independent receipt covers three.
      if(!i&&n===-1)continue;
      const {impressions,clicks,deep,spend}=measurements(i,index,n);
      v.sidDaily.push({date:day(n),sid,placement,impressions,clicks,deep,spend,updatedAt:day(n+1)+'T00:01:00+08:00'});
    }
    return {c:'demands',k,v};
  });
}

function payload(snapshot,n,kind,id){
  const {experiment:e,project}=snapshot;
  const waiting=kind==='wait',review=kind==='review';
  const arms=e.arms.map(a=>a.id),metric=fact(project.demandId,n,e.arms);
  const scope={...e.ordinary,placements:e.placements,armIds:arms,aggregation:'sid_macro_mean'};
  return {schemaVersion:1,demandId:project.demandId,analysisId:'example-'+id,
    segment:e.segment,configVersion:e.configVersion,generatedAt:new Date().toISOString(),skill:{id:'local-check',version:'1'},
    scope,question:{id:'q'+n,label:n===8?'点击变化':n<=8?metric.label:'补充检查 '+n+' · '+metric.label},
    provenance:{provider:'demo',jobRef:'local-example',coverage:waiting?'pending':'complete',dataThrough:waiting?null:scope.endDate},
    facts:waiting?[]:[metric],
    qualityChecks:review?[{key:'missing',label:'未关联',value:3,unit:'条',status:'review'}]:[],
    limitations:waiting?['核对结果尚未产出。']:review?['3 条未关联线索待核对。']:[],
    inferences:[],recommendations:[]};
}

export async function provision({url,root,token,password,signal,scenario,sampleMember=false}){
  const {ids,topics,expected}=scenario;
  const {projectClient}=await import(pathToFileURL(join(root,'adapters/project/client.mjs')));
  const client=projectClient({url,company,token});
  async function request(path,body,status=null){
    if(!path.startsWith('/api/'))throw Error('无效路径');
    signal.throwIfAborted();
    const r=await fetch(url+path,{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),redirect:'error',
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{authorization:'Basic '+Buffer.from('owner:'+password).toString('base64'),'content-type':'application/json'}});
    if(status!==null){assert.equal(r.status,status);return;}
    if(!r.ok)throw Object.assign(Error('演练请求失败 '+path.split('?')[0]+' HTTP '+r.status),{status:r.status});
    return r.json();
  }
  const set=async enabled=>{
    const path='/api/agent/v1/connectors?company=default';
    const cfg=(await request(path)).connectors.find(a=>a.id===connector);
    assert.ok(cfg);
    if(!!cfg.enabled!==enabled)await request(path,{connector,enabled,generation:cfg.generation});
  };
  const workspace=await request(dbRoute);
  assert.equal(workspace.revision,0);
  const initial={revision:0,changes:initialData(ids)};
  if(sampleMember){
    // The disposable trial needs a roster entry for manual report follow-up.
    // No login, management rights or external notifications are configured.
    const subject='sample-'+target;
    const team=await request('/api/team-access?company=default',{revision:0,operation:{
      type:'saveMember',id:'sample-grant',subject,displayName:'模拟负责人',roleId:'system:member',
      demandIds:[],revenueScopes:[],expiresAt:null}});
    assert.ok(team.assignmentPeople.some(p=>p.id===subject));
    initial.assignmentRevision=team.revision;
    Object.assign(initial.changes.find(c=>c.k===target).v,{owner:subject,owners:[subject]});
  }
  await request(dbRoute,initial);
  let serial=0,available=false,extended=false;
  const submit=async(s,n,kind)=>{
    signal.throwIfAborted();
    return client.analysis(s,payload(s,n,kind,++serial));
  };
  const seed=async()=>{
    await set(true);
    for(const id of ids){
      const s=await client.context(id),st=states(catalog.indexOf(id));
      // One topic has a previous usable result, then a newer pending attempt.
      if(id===target)await submit(s,8,'ready');
      for(const n of topics)await submit(s,n,st.review&&n===5?'review':st.wait&&n===8?'wait':'ready');
    }
    available=true;extended=false;
  };
  const list=async id=>{
    const start=analysisRoute+'view=attention&ids='+id;
    const pages=[await request(start)];
    while(pages.at(-1).next){
      assert.ok(pages.length<4);
      pages.push(await request(start+'&page='+pages.at(-1).next+'&revision='+pages[0].revision));
    }
    return pages;
  };
  const select=p=>analysisRoute+'view=questions&demandId='+p.demandId+'&receipt='+p.receipt;
  async function checkDirectory(){
    const {items}=await request(analysisRoute+'view=questions&demandId='+target);
    assert.deepEqual(items.map(c=>c.question.id),topics.toReversed().map(i=>'q'+i));
    const review=items.find(c=>c.question.id==='q5'),pending=items.at(-1);
    assert.equal(review.status,'needs_review');
    assert.equal(review.latestAttempt.qualityChecks[0].value,3);
    assert.equal(pending.status,'pending');
    assert.equal(pending.question.label,'点击变化');
    assert.ok(pending.latestValidResult?.id);
    assert.notEqual(pending.latestValidResult.id,pending.latestAttempt.id);
    assert.deepEqual(pending.latestAttempt.facts,[]);
    const brief=await request(analysisRoute+'view=questions&ids='+target);
    assert.deepEqual(brief.items.map(c=>c.key),items.slice(0,4).map(c=>c.key));
    // Probe only a well-formed request. Never downgrade on access failures,
    // stale versions or missing records. Other states must fail this rehearsal.
    const counts={review:0,wait:0,both:0,affected:0};
    let ptr;
    for(let i=0;i<ids.length;i+=12){
      const batch=ids.slice(i,i+12);
      let pages;
      try{pages=await list(batch.join(','));}
      catch(e){if(i===0&&e.status===422)return {mode:'old'};throw e;}
      assert.equal(pages.length,1);
      const response=pages[0],{projects}=response;
      if(i===0)ptr=response.items.find(p=>p.demandId===target&&p.kind==='wait');
      assert.deepEqual(Object.keys(projects),batch);
      for(const id of batch){
        const p=projects[id],wanted=states(catalog.indexOf(id));
        assert.deepEqual([p.checked,p.total,p.review,p.wait,p.more],[topics.length,topics.length,+wanted.review,+wanted.wait,false]);
        counts.review+=p.review;counts.wait+=p.wait;
        counts.both+=Number(!!(p.review&&p.wait));counts.affected+=Number(!!(p.review||p.wait));
      }
    }
    assert.deepEqual(counts,expected);
    assert.equal(pending.key,ptr.key);
    let picked;
    try{picked=await request(select(ptr));}
    catch(e){if(e.status===422)return {mode:'attention',counts};throw e;}
    assert.deepEqual(picked.items,[pending]);
    assert.equal(picked.selection.position,topics.length);
    return {mode:'selected',counts};
  }
  const links=async()=>{
    const one=await request(analysisRoute+'view=questions&demandId='+target);
    return one.items.map(({question,key})=>({id:question.id,href:url+'/?edition=v2#projects/'+target+'/experiments/q-'+key}));
  };
  async function action(cmd){
    if(cmd==='off'){await set(false);available=false;return;}
    if(cmd==='reset'){await set(false);await seed();return;}
    if(!available)throw Object.assign(Error('来源已停用，输入 reset 恢复。'),{code:'SOURCE_OFF'});
    const s=await client.context(target);
    if(cmd==='review')return submit(s,5,'ready');
    if(cmd==='data')return submit(s,8,'ready');
    if(cmd==='more'){
      if(!extended)for(let n=1;n<=25;n++)if(!topics.includes(n))await submit(s,n,'ready');
      extended=true;return;
    }
    throw Error('未知指令。');
  }
  await seed();
  const summary=await checkDirectory();
  return {request,action,summary,links,list,select,scenario};
}

export async function run({base=process.cwd(),ui=base,scale=false,workspace=false,signal=new AbortController().signal},callback){
  if(+process.versions.node.split('.')[0]!==24)throw Error('请使用 Node.js 24。');
  const dir=await mkdtemp(join(tmpdir(),'flowdesk-sample-')),root=join(dir,'work');
  const password=randomUUID(),token=randomUUID();
  let child;
  try{
    await copyRuntime(resolve(base),resolve(ui),root);
    const scenario=setup(scale);
    const apps=[{company,id:connector,token,label:'本地模拟分析',demandIds:scenario.ids,actions:['project.context.read','analysis.submit']}];
    signal.throwIfAborted();
    child=spawn(process.execPath,['server/local.mjs'],{cwd:root,stdio:['ignore','pipe','pipe'],
      env:{HOST:'127.0.0.1',PORT:'0',FLOWDESK_OWNER_PASSWORD:password,DATA_DIR:join(dir,'data'),
        FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),FLOWDESK_REVIEW_INTERVAL_MS:'0'}});
    child.stderr.resume();
    const startup=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
    const [line]=await Promise.race([once(child.stdout,'data',{signal:startup}),once(child,'close',{signal:startup}).then(()=>[null])]);
    const port=/^Flowdesk listening on 127\.0\.0\.1:(\d+)$/m.exec(String(line))?.[1];
    if(!port)throw Error('本地服务未能启动。请检查 Node 24、后端版本和本地网页资源。');
    const url='http://127.0.0.1:'+port;
    const tools=await provision({url,root,password,token,signal,scenario,sampleMember:workspace});
    if(workspace){
      const {prepareTrial}=await import('./workspace-trial.mjs');
      tools.trial=await prepareTrial({root,url,password,signal,request:tools.request,projectId:Number(target)});
    }
    await callback({...tools,url,password});
  }finally{
    if(child?.pid&&child.exitCode===null&&child.signalCode===null){
      const done=once(child,'close');
      const kill=setTimeout(()=>child.kill('SIGKILL'),4000);kill.unref();
      child.kill('SIGTERM');
      try{await done;}finally{clearTimeout(kill);}
    }
    await rm(dir,{recursive:true,force:true});
  }
}

export async function exercise({action,summary,list,select,request,scenario}){
  const version=(await request(dbRoute)).revision;
  const direct=summary.mode==='selected',hasSignals=summary.mode!=='old';
  const active=async()=> (await list(target)).flatMap(r=>r.items).map(p=>p.kind);
  const cards=()=>request(analysisRoute+'view=questions&demandId='+target);
  const q5=(await cards()).items.find(c=>c.question.id==='q5').key;
  if(hasSignals)assert.deepEqual(await active(),['review','wait']);
  await action('more');
  if(hasSignals){
    const [front,tail]=await list(target);
    assert.deepEqual([front.projects[target].checked,front.next,tail.items[0].question.id],[24,2,'q8']);
    assert.equal(front.items[0].key,q5);
    if(direct){
      const selected=await request(select(tail.items[0]));
      assert.equal(selected.selection.position,25);
      const last=await request(analysisRoute+'view=questions&demandId='+target+'&page=4');
      assert.deepEqual(selected.items,last.items);
    }
    await action('review');
    await request(analysisRoute+'view=attention&ids='+target+'&page=2&revision='+front.revision,null,409);
    if(direct)await request(select(front.items[0]),null,409);
    assert.deepEqual(await active(),['wait']);
    await action('data');
    assert.deepEqual(await active(),[]);
    if(direct)await request(select(tail.items[0]),null,409);
  }else{
    await action('review');await action('data');
  }
  assert.deepEqual((await cards()).items.slice(0,2).map(c=>c.status),['ready','ready']);
  await action('off');
  assert.equal((await cards()).items.length,0);
  if(hasSignals)assert.equal((await list(target))[0].projects[target].hasSource,false);
  await action('reset');
  const restored=await cards();
  assert.equal(restored.items.length,scenario.topics.length);
  assert.notEqual(restored.items.find(c=>c.question.id==='q5').key,q5);
  if(hasSignals)assert.deepEqual(await active(),['review','wait']);
  assert.equal((await request(dbRoute)).revision,version);
}

async function interactive({url,password,action,summary,links,list,trial},signal){
  console.log('\n仅限本机的模拟项目，退出后删除临时库。请勿输入业务信息。');
  console.log(url+'/?edition=v2#projects');
  console.log('登录账号 owner，临时密码 '+password+'（请勿转发）');
  console.log('试验项目 AD-2304 推荐卡排序，打开详情后可核对线索有效率与点击变化。');
  const cmds=[...(trial?.help||[]),'more     补充至 25 题，初始的点击变化移到第 25 位',
    'review   订正线索有效率，其他题保持原状态','data     补齐点击变化的模拟数据',
    'off      撤销模拟分析来源授权','reset    重新启用来源并恢复初始问题分布',
    'status   查看 AD-2304 当前的服务端状态','q        退出并清理临时库'];
  const initial=(await links()).filter(q=>q.id==='q5'||q.id==='q8');
  const showLinks=arr=>arr.forEach(p=>console.log(p.id==='q5'?'线索有效率':'点击变化',p.href));
  const status=async()=>{
    if(summary.mode==='old'){console.log('原版服务，请在问题目录中核查。');return;}
    const stages=await list(target),p=stages[0].projects[target];
    const items=stages.flatMap(s=>s.items);
    console.log(p?.hasSource?'可读 '+p.total+' 题，待复核 '+items.filter(i=>i.kind==='review').length+' 题，等数据 '+
      items.filter(i=>i.kind==='wait').length+' 题。':'来源关闭或项目不在当前范围。');
  };
  showLinks(initial);console.log('\n'+cmds.join('\n')+'\n');
  await status();
  if(trial)console.log(await trial.command('proof'));
  if(signal.aborted)return;
  const input=createInterface({input:process.stdin,output:process.stdout,terminal:true,signal});
  input.on('SIGINT',()=>input.close());
  try{
    input.setPrompt('模拟操作 > ');input.prompt();
    for await(const answer of input){
      const cmd=answer.trim().toLowerCase();
      if(cmd==='q'||signal.aborted)break;
      if(trial?.commands.includes(cmd)){
        try{console.log(await trial.command(cmd));}
        catch{console.log('本次模拟操作未完成，请核对当前方案和观测。必要时用 q 退出并重新演练。');}
      }else if(!['status','review','data','more','off','reset'].includes(cmd))console.log(cmds.join('\n'));
      else{
        try{
          if(cmd!=='status')await action(cmd);
        }catch(e){
          if(e.code!=='SOURCE_OFF')throw e;
          console.log(e.message);
        }
        await status();
        if(cmd==='reset')showLinks((await links()).filter(q=>q.id==='q5'||q.id==='q8'));
        console.log('变更只在本次临时库中。可在页面重新读取或刷新核对。');
      }
      input.prompt();
    }
  }finally{input.close();}
}

async function main(){
  const {values}=parseArgs({options:{backend:{type:'string'},ui:{type:'string'},require:{type:'string'},scale:{type:'boolean'},workspace:{type:'boolean'},check:{type:'boolean'},serve:{type:'boolean'},help:{type:'boolean'}}});
  if(values.help){
    console.log('用法  node tools/project-rehearsal.mjs [--workspace] [--scale] [--backend 后端源码根目录] [--ui 前端源码根目录] [--require attention | selected] [--check | --serve]');
    console.log('默认在当前源码目录用 Node.js 24 进行模拟校验。--serve 仅用于本机交互终端。');
    console.log('--workspace 另建临时方案、引用、个人会话和文件，支持订正实验观测。需 V3.4 或更新的后端。');
    console.log('用 --require 指定最低能力，联调时避免误用旧后端。attention 检查事项索引，selected 还需单题读取。');
    return;
  }
  if(values.require!==undefined&&!['attention','selected'].includes(values.require))throw Error('--require 仅接受 attention 或 selected。');
  if(values.serve&&(values.check||!process.stdin.isTTY||!process.stdout.isTTY))
    throw Error('--serve 需在本机终端单独运行，请勿重定向临时密码。');
  const stop=new AbortController();
  for(const name of ['SIGTERM','SIGHUP','SIGINT'])process.once(name,()=>stop.abort());
  try{
    console.log('正在用本机临时库生成'+(values.scale?' 25 个项目、200 道分析题':'「推荐卡排序」和「信息流广告频控优化」')+'…');
    await run({base:values.backend,ui:values.ui,scale:values.scale,workspace:values.workspace,signal:stop.signal},async data=>{
      const mode={old:'原目录',attention:'事项索引',selected:'事项索引 + 单题读取'};
      console.log('模拟后端支持 '+mode[data.summary.mode]);
      if(values.require&&(data.summary.mode==='old'||values.require==='selected'&&data.summary.mode!=='selected'))
        throw Error('该后端未满足 --require '+values.require+'。请检查源码版本。');
      const c=data.summary.counts;
      if(c)console.log(`服务端核对通过，${c.review} 项待复核、${c.wait} 项等数据，${c.both} 项同时命中，共 ${c.affected} 个项目。`);
      if(values.serve)await interactive(data,stop.signal);
      else{
        await exercise(data);
        console.log('通过目录定位、补数、来源停用和恢复检查。');
        if(data.trial)console.log(await data.trial.verify());
      }
    });
    console.log('演练结束，已删除临时应用和数据。');
  }catch(error){if(!stop.signal.aborted)throw error;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  main().catch(e=>{console.error('演练中止。',e.code==='ERR_ASSERTION'?'校验失败，请核对演练基线。':e.message);process.exitCode=1;});
