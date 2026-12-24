// Optional, standalone Node process. The workspace server never imports an IM SDK.
import {createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import '../../dist/agent-intent.js';

const ref=value=>typeof value==='string'?value.trim():Number.isSafeInteger(value)?String(value):'';
const strings=list=>Array.isArray(list)&&list.length&&list.every(x=>typeof x==='string'&&x&&x.trim()===x);
const silence=()=>{};
export const sdkLogger={info:silence,warn:silence,error:silence,debug:silence,trace:silence};
export function validateBridge(config,requireSocket=true){
  const {company,token,url,groups,privateSenders,botId,appId,appSecret,timezone='Asia/Shanghai'}=config;
  const target=new URL(url);
  const safe=target.protocol==='https:'||target.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(target.hostname);
  if(!safe||target.username||target.password||target.search||target.hash||target.pathname!=='/'||
     !strings([company,botId,token])||requireSocket&&!strings([appId,appSecret])||!/^[\w.-]{32,200}$/.test(token)||
     !Array.isArray(groups)||!groups.every(g=>strings([g.id])&&strings(g.senders)&&
      (g.observations===undefined||typeof g.observations==='boolean')&&
      (g.demandId===undefined||typeof g.demandId==='string'&&/^[1-9]\d*$/.test(g.demandId)))||
     new Set(groups.map(g=>g.id)).size!==groups.length||
     (privateSenders!==undefined&&!strings(privateSenders))||!groups.length&&!privateSenders)throw Error('invalid bridge settings');
  new Intl.DateTimeFormat('en',{timeZone:timezone});
  return config;
}
function stamp(value){
  if(!/^\d{10}(\d{3})?(\d{3})?$/.test(String(value)))return 0;
  return Number(String(value).padEnd(13,'0').slice(0,13));
}
function explicitObservation(text,demandId){
  if(typeof text!=='string'||text.length>540)return;
  const marker=/^AD-([1-9]\d{0,15})\s+记(进展|阻塞|想法|决定)(?:[：:]\s*|\s+)(.+)$/iu.exec(text.trim());
  if(!marker||!Number.isSafeInteger(+marker[1])||demandId&&marker[1]!==demandId)return;
  const excerpt=marker[3].trim();
  if(!excerpt||excerpt.length>500||/AD-\d+|[\x00-\x1f\x7f]/i.test(excerpt))return;
  const kind={'进展':'progress','阻塞':'blocker','想法':'hypothesis','决定':'decision'}[marker[2]];
  return {action:'memory.propose',target:{demandId:marker[1]},values:{kind,text:excerpt}};
}
export function infoflowIntent(event,config,now=Date.now()){
  const {chatType,msgType,raw}=event?.data||{};
  if(!raw||!['text','mixed','mix',''].includes(String(msgType).toLowerCase()))return null;
  let chat,author,message,text,time,demandId,observations=false;
  if(chatType==='group'){
    const group=config.groups.find(g=>g.id===ref(raw.groupid??raw.groupId));
    if(!group)return null;
    const {header:h={},body=[]}=raw.message||{};
    author=ref(h.fromuserid??h.fromUserId??raw.fromUserId);
    if(!group.senders.includes(author)||!Array.isArray(body)||body.length>32)return null;
    const mentions=ids=>Array.isArray(ids)&&ids.some(id=>ref(id)===config.botId);
    const type=item=>String(item?.type).toUpperCase();
    if(!mentions(h.at?.atrobotids)&&!body.some(item=>type(item)==='AT'&&
      (ref(item.robotid)===config.botId||mentions(item.atuserids)||mentions(item.atrobotids))))return null;
    if(body.some(item=>!['TEXT','AT'].includes(type(item))))return null;
    text=body.filter(item=>type(item)==='TEXT').map(item=>item.content).join('').trim();
    time=stamp(h.servertime??raw.time??raw.eventTime);
    message=ref(h.messageid)||ref(h.msgseqid)||ref(raw.eventId);
    demandId=group.demandId;
    observations=group.observations===true;
    chat='group:'+group.id;
  }else if(chatType==='private'){
    author=ref(raw.FromUserId??raw.fromUserId);
    if(!config.privateSenders?.includes(author))return null;
    chat='private:'+author;
    text=raw.Content??raw.content;
    message=ref(raw.MsgId??raw.msgId??raw.MsgId2);
    time=stamp(raw.CreateTime??raw.createTime);
  }else return null;
  if(!message||author===config.botId||!time||now-time>=86400000||time>now+300000)return null;
  const occurredAt=new Date(time).toISOString(),timezone=config.timezone||'Asia/Shanghai';
  const intent=(observations&&explicitObservation(text,demandId))||globalThis.FlowProjectIntent(text,{occurredAt,timezone,demandId});
  if(!intent)return null;
  const opaque=(...parts)=>createHmac('sha256',config.token).update(JSON.stringify(parts)).digest('hex');
  const eventId=opaque('message',chat,message);
  return {schemaVersion:1,eventId,...intent,source:{kind:'message',occurredAt,timezone,authorRef:opaque('author',author),
    conversationRef:opaque('chat',chat),messageRef:eventId}};
}
// Import into a company-hosted receiver only AFTER platform authentication and decryption.
export function verifiedInfoflowReceiver(config,send=fetch,log=console.info){
  const accept=createSender(validateBridge(config,false),send,log);
  return raw=>{
    const group=!!(raw?.groupid??raw?.groupId);
    const header=raw?.message?.header;
    const msgType=group?header?.msgtype??header?.msgType:raw?.MsgType??raw?.msgType;
    return accept({data:{raw,chatType:group?'group':'private',msgType}});
  };
}
function createSender(config,send,log){
  const url=new URL('/api/agent/v1/suggestions',config.url);
  url.searchParams.set('company',config.company);
  const memory=new URL(url);memory.pathname='/api/agent/v1/observations';
  const inFlight=new Set(),limits=new Map();
  function overLimit(key,limit){
    const minute=Math.floor(Date.now()/60000);
    const prior=limits.get(key);
    if(!prior||prior.minute!==minute)limits.set(key,{minute,count:1});
    else if(++prior.count>limit)return true;
    return false;
  }
  async function handle(event){
    const intent=infoflowIntent(event,config);
    if(!intent||inFlight.has(intent.eventId))return;
    if(overLimit(intent.source.authorRef,12)||overLimit(intent.source.conversationRef,60)){log('rate limited');return;}
    if(inFlight.size>=32){log('busy');return;}
    inFlight.add(intent.eventId);
    try{
      for(let i=0;i<3;i++){
        if(i)await wait(500*i);
        try{
          const result=await send(intent.action==='memory.propose'?memory:url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+config.token},
            body:JSON.stringify(intent),redirect:'error',signal:AbortSignal.timeout(4500)});
          if(result.ok){
            const receipt=await result.json();
            if(typeof receipt?.id!=='string')throw Error();
            log(result.status===201?'proposed':'replayed');
            return;
          }
          await result.body?.cancel();
          if(result.status<500&&result.status!==429){log('declined '+result.status);return;}
        }catch{/* Do not log a URL, header, message, SDK error or upstream body. */}
      }
      log('delivery failed');
    }finally{inFlight.delete(intent.eventId);}
  }
  return handle;
}
export function listenInfoflow(ws,config,send=fetch,log=console.info){
  const handle=createSender(validateBridge(config),send,log);
  ws.on('group.*',handle);
  if(config.privateSenders)ws.on('private.text',handle);
  ws.on('connected',()=>log('connected'));
  ws.on('disconnected',()=>log('disconnected'));
  ws.on('error',()=>log('connection failed'));
  return handle;
}
// The pinned SDK's disconnect() leaves its cache timer running.
export function closeInfoflow(ws){
  ws?.disconnect();
  ws?.config?.getCache?.()?.destroy?.();
}
if(import.meta.main){
  let ws;
  try{
    const config=validateBridge(JSON.parse(await readFile(process.env.FLOWDESK_INFOFLOW_FILE,'utf8')));
    const {WSClient}=await import('@core-workspace/infoflow-sdk-nodejs');
    ws=new WSClient({appId:config.appId,appSecret:config.appSecret,logger:sdkLogger,autoAck:true});
    listenInfoflow(ws,config);
    for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>closeInfoflow(ws));
    await ws.connect();
  }catch{closeInfoflow(ws);console.error('如流桥接启动失败，请检查依赖、配置、应用授权和网络');process.exitCode=1;}
}
