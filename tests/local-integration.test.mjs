import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import vm from 'node:vm';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const root=new URL('../',import.meta.url);
const envKeys={default:{revenue:'r'.repeat(32),experiments:'e'.repeat(32)}};
const owner='Basic '+Buffer.from('owner:test-owner').toString('base64');
const sso={FLOWDESK_PROXY_KEY:'test-proxy',FLOWDESK_OWNER_SUBJECT:'employee-37'};
const proxyHeaders={'x-flowdesk-proxy-key':sso.FLOWDESK_PROXY_KEY,'x-flowdesk-subject':sso.FLOWDESK_OWNER_SUBJECT};
async function start(t,dir,extra={}){
  const p=spawn(process.execPath,['server/local.mjs'],{cwd:root,env:{DATA_DIR:dir,HOST:'127.0.0.1',PORT:'0',FLOWDESK_OWNER_PASSWORD:'test-owner',
    FLOWDESK_INGEST_KEYS:JSON.stringify(envKeys),...extra}});
  const exited=once(p,'exit');
  const addr=await Promise.race([once(p.stdout,'data').then(([b])=>String(b).trim().split(' ').at(-1)),exited.then(()=>{throw Error('未能启动测试服务');})]);
  const stop=async()=>{if(p.exitCode===null&&p.signalCode===null)p.kill();await exited;};
  t.after(stop);
  return {stop,async call(path,body,headers={Authorization:owner}){
    const res=await fetch('http://'+addr+path,{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
    const text=await res.text();return {status:res.status,data:text.startsWith('{')?JSON.parse(text):text};
  }};
}
const arms=[{role:'control',name:'对照',strategy:'原策略',sid:'A、B'},{role:'treatment',name:'实验',strategy:'新策略',sid:'C'}];
const demand={id:1,title:'测试需求',owner:'',state:'实验中',cat:'流量策略',priority:'P2 中',created:'2025-01-01',updated:'2025-01-03',logs:[],
  sid:'C',sidStart:'2025-01-04',placements:['信息流'],experimentArms:arms,
  segmentHistory:[{number:1,start:'2025-01-01',closed:'2025-01-04',placements:['信息流'],experimentArms:arms}]};
const income={date:'2025-01-02',scene:'信息流',revenue:12.5,impressions:300};
const sid={demandId:1,segment:1,date:income.date,placement:'信息流',sid:'A',impressions:30,clicks:4,spend:5,deep:1};
test('company jobs import full days into existing views with scoped credentials, atomic batches and safe replay',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-job-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const {call}=await start(t,dir);
  const job=(feed,records,key=envKeys.default[feed],company='default')=>call('/api/integrations/v1/'+feed+'?company='+company,
    {schemaVersion:1,timezone:'Asia/Shanghai',currency:'CNY',records},{Authorization:'Bearer '+key});
  assert.equal((await job('experiments',[sid],envKeys.default.revenue)).status,401);
  assert.equal((await job('experiments',[sid],envKeys.default.experiments,'other')).status,401);
  assert.equal((await call('/api/workspace',null,{Authorization:'Bearer '+envKeys.default.experiments})).status,401);
  assert.equal((await call('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:demand},{c:'demands',k:'2',v:{...demand,id:2,visibility:'private'}}]})).status,200);
  assert.equal((await job('revenue',[income])).data.inserted,1);
  assert.equal((await job('revenue',[income])).data.unchanged,1);
  assert.equal((await job('revenue',[{...income,date:'2025-01-03'},{...income,revenue:90}])).status,409);
  assert.equal((await job('experiments',[{...sid,demandId:2}])).status,404);
  assert.equal((await job('experiments',[sid,{...sid,sid:'missing'}])).status,400);
  assert.equal((await job('experiments',[{...sid,segment:2}])).status,400);
  assert.equal((await job('experiments',[{...sid,date:'2099-12-02'}])).status,400);
  const pair=[sid,{...sid,sid:'B'},{...sid,sid:'C'}];
  assert.equal((await job('experiments',pair)).data.inserted,3);
  assert.equal((await job('experiments',pair)).data.unchanged,3);
  assert.equal((await job('experiments',[{...sid,spend:6}])).status,409);
  assert.equal((await job('experiments',[{...sid,segment:2,date:'2025-01-05'}])).data.inserted,1);
  const ws=(await call('/api/workspace')).data;
  assert.equal(ws.revision,4);assert.deepEqual(ws.records.revenue,[income]);
  assert.equal(ws.records.demands[0].segmentHistory[0].sidDaily.length,3);
  assert.equal(ws.records.demands[0].sidDaily.length,1);
  const ui=vm.createContext({reportToday:()=>'2025-01-07',document:{addEventListener(){}},window:{addEventListener(){}}});
  for(const name of ['experiment-core','segment-model','segments','experiments','revenue','group-report','manual-tracking'])
    vm.runInContext(readFileSync(new URL('dist/'+name+'.js',root),'utf8'),ui);
  const historic=ws.records.demands[0].segmentHistory[0];
  const [report]=ui.scopedMetricGroups(historic);
  assert.equal(report.controlSid,'A、B');assert.equal(report.sid,'C');
  assert.deepEqual(Array.from(report.days[0].values),[60,30,8,4,10,5,2,1]);
  const status=(await call('/api/deployment')).data.feeds.find(s=>s.feed==='experiments');
  assert.equal(status.last_partition,'2025-01-05');assert.equal(status.failed_batches,5);
});
test('owner binding previews, rolls back on a bad key and preserves private data and usable bot credentials after SSO',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-owner-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const app=await start(t,dir);
  assert.equal((await app.call('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:{...demand,visibility:'private'}}]})).status,200);
  const bot=await app.call('/api/assistant/im',{action:'create',provider:'feishu',name:'测试机器人',enabled:true,url:'https://open.feishu.cn/open-apis/bot/v2/hook/test',token:''});
  assert.equal(bot.status,200);
  await app.stop();
  const bind=(args,env)=>spawnSync(process.execPath,['scripts/bind-owner.mjs','default',...args],{cwd:root,encoding:'utf8',env:{...sso,DATA_DIR:dir,...env}});
  assert.match(bind([],{}).stdout,/"demandOwnership":1/);
  assert.notEqual(bind(['--apply'],{FLOWDESK_IM_KEY:Buffer.alloc(32).toString('base64')}).status,0);
  assert.match(bind([],{}).stdout,/"demandOwnership":1/);
  const apply=bind(['--apply'],{});assert.equal(apply.status,0,apply.stderr);
  assert.match(bind(['--apply'],{}).stdout,/"demandOwnership":0/);
  const after=await start(t,dir,sso);
  assert.equal((await after.call('/api/workspace')).status,401);
  assert.equal((await after.call('/api/workspace',null,proxyHeaders)).data.records.demands.length,1);
  const [registered]=(await after.call('/api/assistant/im',null,proxyHeaders)).data.bots;
  assert.equal(registered.id,bot.data.id);
  const edit=await after.call('/api/assistant/im',{action:'update',bot:registered.id,version:registered.version,name:'接入成功',enabled:false,url:'',token:''},proxyHeaders);
  assert.equal(edit.status,200);
});
test('checkout and tar builds enforce a verified baseline and preserve company stamps',t=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-build-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const stamp=env=>spawnSync(process.execPath,[new URL('../scripts/stamp-build.mjs',import.meta.url).pathname],{cwd:dir,env,encoding:'utf8'}).status;
  writeFileSync(join(dir,'BASELINE'),'$Format:%H$');writeFileSync(join(dir,'COMPANY_BUILD'),'');
  assert.notEqual(stamp({}),0);
  const sha='a'.repeat(40);
  assert.equal(stamp({FLOWDESK_UPSTREAM_SHA:sha,FLOWDESK_COMPANY_BUILD:'company.2'}),0);
  assert.equal(stamp({}),0);assert.notEqual(stamp({FLOWDESK_UPSTREAM_SHA:'b'.repeat(40)}),0);
  assert.equal(readFileSync(join(dir,'BASELINE'),'utf8').trim(),sha);
  assert.equal(readFileSync(join(dir,'COMPANY_BUILD'),'utf8').trim(),'company.2');
});
