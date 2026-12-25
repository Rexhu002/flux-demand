import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {demoApi} from '../server/demo.mjs';
import {assistantAiApi} from '../server/assistant-ai.mjs';
import '../dist/segment-model.js';
import '../dist/agent-intent.js';
import '../dist/agent-actions.js';
import '../dist/agent-rehearsal.js';
import '../dist/project-chat.js';

const today='2026-12-21';
async function fixture(){
  const env={
    document:{addEventListener(){}},URLSearchParams,exampleExperiments:()=>[{}],restoreDemoObservations(){},
    window:{location:{search:'?demo=hive'},FlowdeskDiagnostics:{registerFollowup(){},register(){}}},
    revDay:(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),
    fetch:url=>{assert.equal(url,'/api/demo/hive');return demoApi(new URL('https://local.test'+url+'?asOf=2026-12-20'),'GET');}
  };
  const demo=readFileSync(new URL('../dist/demo.js',import.meta.url),'utf8');
  const data=await vm.runInNewContext(demo+'\nloadHiveDemo()',env);
  let rows=structuredClone(data.records.demands);
  const api=FlowRehearsal({rows:()=>rows,save:next=>{rows=next;},today,now:()=>today+'T06:00:00.000Z'});
  return {api,rows:()=>rows,get:id=>rows.find(r=>r.id===id)};
}
const decide=(api,item,decision='approve')=>api('suggestions/'+item.id+'/decision',{version:item.version,decision});
test('three simulated Ruliu messages use actual Hive fixtures, change nothing on preview and independently confirm once',async()=>{
  const {api,get}=await fixture();
  const {items,count}=await api('suggestions?view=pending');
  assert.equal(count,3);
  assert.deepEqual(items.map(s=>s.demandId),['1009','1001','1002']);
  assert.equal(get(1009).state,'开发中');
  assert.equal(get(1001).sid,'B2');
  assert.deepEqual(get(1002).experimentArms.map(a=>a.share),[50,50]);
  for(const item of items){
    assert.ok(item.source.quote);
    await decide(api,item);
    await assert.rejects(decide(api,item),/已处理/);
  }
  assert.equal(get(1009).state,'暂停');
  assert.equal(get(1001).sid,'B3');
  assert.equal(get(1001).segmentHistory.at(-1).sid,'B2');
  assert.equal(get(1001).expStart,'2026-12-22');
  assert.deepEqual(get(1002).experimentArms.map(a=>a.share),[70,30]);
  assert.ok(get(1002).segmentHistory[0].sidDaily.length);
  assert.equal((await api('suggestions?view=history')).count,3);
  assert.equal((await api('suggestions?view=counts')).count,0);
  assert.equal((await fixture()).get(1009).state,'开发中');
});
test('inbox can revise, reject and refuse stale suggestions or over-allocation',async()=>{
  const {api,get}=await fixture();
  const [status,sid,split]=(await api('suggestions?view=pending')).items;
  await decide(api,status,'reject');
  assert.equal(get(1009).state,'开发中');
  get(1001).state='暂停';
  await assert.rejects(decide(api,sid),/重新核对/);
  const revise=values=>api('suggestions/'+split.id+'/revise',{version:1,demandVersion:split.currentVersion,values});
  await assert.rejects(revise({...split.values,changes:[{name:'线上对照',share:90}]}),/100%/);
  const item=await revise({...split.values,changes:[{name:'线上对照',share:30}]});
  await decide(api,item);
  assert.equal(get(1002).experimentArms[0].share,30);
});
test('project conversation carries scope, accepts only explicit changes and never targets hidden or ambiguous projects',async()=>{
  const {api,rows}=await fixture();
  const ask=(q,scope='')=>FlowProjectChat.resolve(q,rows(),scope,today);
  assert.equal(ask('推荐卡排序现在什么进度？').row.id,1001);
  assert.match(ask('分组和流量','1001').reply,/SID B2/);
  assert.equal(ask('把状态改成暂停','1009').intent.values.state,'暂停');
  for(const text of ['请根据登记内容改成一句话','把上段改为摘要','把文案改成周报']){
    const writing=ask(text,'1001');
    assert.equal(writing.unresolved,undefined);
    assert.equal(writing.intent,undefined);
  }
  for(const text of ['状态改成一句话','状态改为暂停，改成周报','SID=示例，改成一句话','改为未知状态'])
    assert.equal(ask(text,'1001').unresolved,true);
  assert.equal(ask('今天 策略 B SID改为B4 原因 换组','1001').intent.values.segment,2);
  for(const question of ['状态改为暂停？','AD-1009 AD-1001 状态改为暂停','不改状态','AD-7777 状态改为暂停'])
    assert.equal(ask(question,'1001').intent,undefined);
  rows().push({id:111,title:'保密',visibility:'private'});
  assert.equal(ask('AD-111 状态改为暂停').intent,undefined);
  assert.doesNotMatch(ask('有哪些项目').reply,/保密/);
  assert.equal((await api('suggestions?view=counts')).count,3);
});
test('company chat uses only the selected gateway, bounded conversation and text output without executing instructions',async()=>{
  const env={ONE_API_BASE_URL:'https://one.example/v1',ONE_API_KEY:'test-key'};
  const body={model:'m1',question:'目前的分流？',context:'AD-1001',history:[{role:'user',content:'上次呢',secret:'hidden'}]};
  const request=(data,company='default')=>new Request('https://local.test/api/assistant/chat?company='+company,
    {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  let count=0;
  const fake=async(url,options)=>{
    ++count;
    if(url.endsWith('/models'))return Response.json({data:[{id:'m1'}]});
    const payload=JSON.parse(options.body);
    assert.equal(payload.tools,undefined);
    assert.ok(!options.body.includes('hidden'));
    assert.deepEqual(payload.messages.map(m=>m.role),['system','user','user']);
    return Response.json({choices:[{message:{content:'状态改为暂停'}}]});
  };
  assert.equal((await assistantAiApi(request(body,'other'),env,fake)).status,503);
  assert.equal((await assistantAiApi(request({...body,history:[{role:'system',content:'x'}]}),env,fake)).status,400);
  assert.equal(count,0);
  const response=await assistantAiApi(request(body),env,fake);
  assert.deepEqual(await response.json(),{model:'m1',answer:'状态改为暂停'});
  assert.equal(count,2);
});
