import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistantAiApi} from '../server/assistant-ai.mjs';

const env={ONE_API_BASE_URL:'https://one.example/v1/',ONE_API_KEY:'test-token'};
const empty=()=>{throw Error('Unexpected call to upstream');};
const models=(company='default')=>new Request('https://desk.test/api/assistant/models?company='+company);
const summary=(payload,company='default')=>new Request('https://desk.test/api/assistant/summary?company='+company,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
});
const payload={model:'m2',items:[{title:'素材优先',reason:'实验已到期'}]};
test('unconfigured and unrelated company spaces stay in rules mode',async()=>{
  assert.deepEqual(await (await assistantAiApi(models(),{},empty)).json(),{configured:false,models:[]});
  assert.deepEqual(await (await assistantAiApi(models('other'),env,empty)).json(),{configured:false,models:[]});
  assert.equal((await assistantAiApi(summary(payload,'other'),env,empty)).status,503);
  assert.equal((await assistantAiApi(models('constructor'),env,empty)).status,200);
});
test('gateway and model selection are scoped and only allowed evidence fields are forwarded',async()=>{
  const sent=[];
  const client=async(url,options)=>{
    sent.push({url,options});
    if(url.endsWith('/models'))return Response.json({data:[{id:'m2'},{id:'m1'},{id:'m2'}]});
    return Response.json({choices:[{message:{content:'请先回收该实验。'}}]});
  };
  const companyEnv={...env,ONE_API_COMPANIES:JSON.stringify({acme:{baseUrl:'https://acme.test/api/v1',key:'company-token'}})};
  const result=await assistantAiApi(models('acme'),companyEnv,client);
  assert.deepEqual((await result.json()).models,['m2','m1']);
  const body={...payload,items:[{...payload.items[0],secret:'never forwarded'}],baseUrl:'https://unrelated.test'};
  const response=await assistantAiApi(summary(body,'acme'),companyEnv,client);
  assert.deepEqual(await response.json(),{model:'m2',summary:'请先回收该实验。'});
  assert.deepEqual(sent.map(x=>x.url),['https://acme.test/api/v1/models','https://acme.test/api/v1/models','https://acme.test/api/v1/chat/completions']);
  assert.ok(sent.every(x=>x.options.headers.Authorization==='Bearer company-token'));
  const messages=JSON.parse(sent.at(-1).options.body);
  assert.equal(messages.model,'m2');assert.deepEqual(JSON.parse(messages.messages[1].content),payload.items);
});
test('invalid model, unavailable gateway and invalid response are surfaced',async()=>{
  const list=async()=>Response.json({data:[{id:'m1'}]});
  assert.equal((await assistantAiApi(summary(payload),env,list)).status,400);
  const failure=await assistantAiApi(models(),env,async()=>new Response('internal-secret',{status:401}));
  assert.equal(failure.status,502);assert.ok(!(await failure.text()).includes('internal-secret'));
  const noText=async url=>url.endsWith('/models')?Response.json({data:[{id:'m2'}]}):Response.json({choices:[]});
  assert.equal((await assistantAiApi(summary(payload),env,noText)).status,502);
  assert.equal((await assistantAiApi(summary({...payload,items:[{title:'t',reason:'x'.repeat(25000)}]}),env,empty)).status,413);
});
test('model controls discover gateway models and use the browser choice for summaries',async()=>{
  const {runInNewContext}=await import('node:vm'),{readFileSync}=await import('node:fs');
  const listeners={},storage=new Map(),button={disabled:true},panel={innerHTML:''},requests=[];
  const context={
    window:{},demoMode:false,companyId:'acme',esc:s=>String(s).replaceAll('<','&lt;'),
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    document:{addEventListener:(event,fn)=>{listeners[event]=fn;},querySelectorAll:selector=>selector.includes('controls')?[panel]:[button]},
    fetch:async(url,options)=>{
      requests.push({url,options});
      return Response.json(url.includes('/models')?{configured:true,models:['alpha','beta']}:{model:'beta',summary:'待核对实验组'});
    }
  };
  runInNewContext(readFileSync(new URL('../dist/assistant-ai.js',import.meta.url),'utf8'),context);
  const client=context.window.WorkAssistantAI;
  client.controls();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.match(panel.innerHTML,/beta/);assert.equal(button.disabled,false);
  listeners.change({target:{value:'beta',matches:()=>true}});
  assert.equal(storage.get('flowdesk-assistant-model-acme'),'beta');
  assert.equal(await client.summarize({items:[{title:'需求',reason:'排期待确认',notes:'private extra field'}]}),'待核对实验组');
  const sent=JSON.parse(requests.at(-1).options.body);
  assert.equal(requests.at(-1).url,'/api/assistant/summary?company=acme');
  assert.equal(sent.model,'beta');assert.deepEqual(sent.items,[{title:'需求',reason:'排期待确认'}]);
});
