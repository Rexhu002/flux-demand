import test from 'node:test';
import assert from 'node:assert/strict';
import {assistantImApi} from '../server/assistant-im.mjs';

const actor={issuer:'local',subject:'owner',workAssistant:true};
const base={company:'default',issuer:'local',subject:'owner',id:'personal',name:'我的群',url:'https://example.test/path?key=secret'};
const req=body=>new Request('https://site.test/api/assistant/im',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
const config=(...bots)=>({FLOWDESK_IM_BOTS:JSON.stringify(bots)});
test('机器人按公司、身份来源和账号隔离，列表屏蔽地址和令牌',async()=>{
  const env=config({...base,provider:'webhook',token:'secret'});
  const list=await (await assistantImApi(req(),env,'default',actor)).json();
  assert.deepEqual(list.bots,[{id:'personal',name:'我的群',provider:'webhook'}]);
  for(const [company,who] of [['another',actor],['default',{...actor,issuer:'company-sso'}],['default',{...actor,subject:'other'}]]){
    assert.deepEqual((await (await assistantImApi(req(),env,company,who)).json()).bots,[]);
    assert.equal((await assistantImApi(req({action:'test',bot:'personal'}),env,company,who)).status,404);
  }
  assert.equal((await assistantImApi(req(),env,'default',{...actor,workAssistant:false})).status,403);
});
test('三种机器人接口的载荷和回执',async()=>{
  for(const [provider,payload,result] of [
    ['feishu',{msg_type:'text',content:{text:'提醒'}},{code:0}],
    ['wecom',{msgtype:'text',text:{content:'提醒'}},{errcode:0}],
    ['webhook',{version:1,event:'assistant.reminder',text:'提醒'},null]
  ]){
    const env=config({...base,provider,token:'token'});
    const request=req({bot:'personal',action:'send',url:'https://ignored.test/',text:'提醒'});
    const ok=await assistantImApi(request,env,'default',actor,async(url,init)=>{
      assert.equal(url,base.url);assert.equal(init.redirect,'error');assert.deepEqual(JSON.parse(init.body),payload);
      assert.equal(init.headers.Authorization,provider==='webhook'?'Bearer token':undefined);
      return result?Response.json(result):new Response(null,{status:204});
    });
    assert.deepEqual(await ok.json(),{accepted:true});
    if(provider!=='webhook')assert.equal((await assistantImApi(req({bot:'personal',action:'test'}),env,'default',actor,async()=>Response.json({code:1,errcode:1}))).status,502);
  }
});
test('未接入、错误配置和过长消息不会发起请求，超时提醒核对会话',async()=>{
  const env=config({...base,provider:'webhook'});
  assert.equal((await assistantImApi(req(),{FLOWDESK_IM_BOTS:'{'},'default',actor)).status,503);
  assert.equal((await assistantImApi(req({bot:'personal',action:'send',text:'测'.repeat(700)}),env,'default',actor)).status,400);
  assert.equal((await assistantImApi(req({bot:'personal',action:'test'}),{},'default',actor)).status,404);
  assert.match((await (await assistantImApi(req({bot:'personal',action:'test'}),env,'default',actor,()=>{throw Error('secret');})).json()).error,/查看 IM/);
});

import {openDatabase} from '../server/sqlite.mjs';
test('前端配置加密持久化、隔离、版本冲突、停用与凭据轮换',async()=>{
  const db=openDatabase(':memory:');
  const env={FLOWDESK_IM_KEY:Buffer.alloc(32,7).toString('base64'),FLOWDESK_IM_GATEWAYS:'https://im.example.com'};
  const received=[];
  const fetcher=async(url,init)=>{received.push([url,init.headers.Authorization]);return new Response(null,{status:204});};
  const api=(body,company='default',who=actor)=>assistantImApi(req(body),env,company,who,fetcher,db);
  try{
    const create={action:'create',provider:'webhook',name:'提醒',enabled:true,url:'https://im.example.com/hook?key=secret-path',token:'secret-token'};
    assert.equal((await api({...create,url:'https://other.example.com/'})).status,400);
    assert.equal((await api(create,'default',{...actor,workAssistant:false})).status,403);
    const {id}=await (await api(create)).json();assert.ok(id);
    const raw=db.prepare('SELECT * FROM im_bot_settings').all().results;
    assert.doesNotMatch(JSON.stringify(raw),/secret-path|secret-token/);
    assert.doesNotMatch(await (await api()).text(),/secret-path|secret-token/);
    const edit={...create,action:'update',enabled:false,url:'',token:'',bot:id,version:1};
    assert.equal((await api(edit,'other')).status,404);
    assert.equal((await api(edit,'default',{...actor,subject:'other'})).status,404);
    assert.equal((await api(edit)).status,200);
    assert.equal((await api(edit)).status,409);
    assert.equal((await api({action:'test',bot:id})).status,404);
    assert.equal(received.length,0);
    assert.equal((await api({...edit,enabled:true,version:2})).status,200);
    assert.equal((await api({action:'test',bot:id})).status,200);
    assert.deepEqual(received.pop(),[create.url,'Bearer secret-token']);
    assert.equal((await api({...edit,enabled:true,version:3,url:'https://im.example.com/new'})).status,200);
    assert.equal((await api({action:'test',bot:id})).status,200);
    assert.deepEqual(received.pop(),['https://im.example.com/new',undefined]);
  }finally{db.close();}
});
