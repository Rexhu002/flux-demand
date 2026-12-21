// Offline smoke test for the pinned SDK's event router. No connect(), credentials or HTTP.
import assert from 'node:assert/strict';
import {WSClient} from '@core-workspace/infoflow-sdk-nodejs';
import {closeInfoflow,listenInfoflow,sdkLogger} from './bridge.mjs';

const config={appId:'example',appSecret:'offline',company:'default',url:'http://127.0.0.1:8080',
  token:'offline-'.repeat(5),botId:'17',groups:[{id:'101',senders:['user1']}],privateSenders:['user1']};
const ws=new WSClient({appId:config.appId,appSecret:config.appSecret,logger:sdkLogger});
const events=[];
listenInfoflow(ws,config,async(url,options)=>{
  events.push(JSON.parse(options.body));
  return Response.json({id:'offline'},{status:201});
},()=>{});
const now=Date.now(),content='AD-1001 研发排期 2026-12-22 至 2026-12-24';
const payload={groupid:101,eventtype:'MESSAGE_RECEIVE',message:{
  header:{fromuserid:'user1',msgtype:'MIXED',messageid:'9007199254740993',servertime:now},
  body:[{type:'AT',robotid:17},{type:'TEXT',content}]}};
await ws.eventDispatcher.dispatchFrame(payload);
payload.message.body.shift();
await ws.eventDispatcher.dispatchFrame(payload);
await ws.eventDispatcher.dispatchFrame({MsgType:'text',FromUserId:'user1',MsgId:'test-dm',Content:content,CreateTime:now});
closeInfoflow(ws);
assert.equal(events.length,2);
assert.notEqual(events[0].eventId,events[1].eventId);
assert.ok(events.every(e=>e.values.planEnd==='2026-12-24'&&e.target.demandId==='1001'));
console.info('如流 SDK 离线分发通过，群内明确提及与单聊各接收一次。');
