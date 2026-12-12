import {imScope,imRows,imPublic,imSave,imCredentials,checkImAddress,imGatewayOrigins} from './im-settings.mjs';
import {visibilityPrincipal} from './visibility.mjs';
const imProviders=['feishu','wecom','webhook'];
const imReply=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
function configuredBots(env,company,actor){
  const entries=JSON.parse(env.FLOWDESK_IM_BOTS||'[]');
  if(!Array.isArray(entries))throw Error();
  const bots=entries.filter(b=>b?.company===company&&b.issuer===actor.issuer&&b.subject===actor.subject);
  const ids=new Set();
  for(const b of bots){
    const url=new URL(b.url);
    if(!imProviders.includes(b.provider)||url.protocol!=='https:'||url.username||url.password||url.hash||
      typeof b.name!=='string'||!b.name.trim()||b.name.length>80||typeof b.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(b.id)||ids.has(b.id))throw Error();
    ids.add(b.id);
  }
  return bots;
}
async function imSourceVisible(db,company,actor,source){
  if(!db||!Number.isSafeInteger(source?.id)||typeof source.private!=='boolean')return false;
  const named=company!=='default';
  const {results:[row]}=await db.prepare(`SELECT v.principal,v.is_private,json_extract(r.payload,'$.visibility') visibility
    FROM ${named?'company_records':'workspace_records'} r
    LEFT JOIN demand_visibility v ON v.company_id=? AND v.demand_id=?
    WHERE r.collection='demands' AND r.record_id=? ${named?'AND r.company_id=?':''}`)
    .bind(company,source.id,String(source.id),...(named?[company]:[])).all();
  if(!row)return false;
  const privateNow=!!row.is_private||row.visibility==='private';
  return privateNow===source.private&&(!privateNow||!!row.is_private&&row.principal===visibilityPrincipal(actor));
}
async function imReceipt(response,provider){
  if(!response.ok)return 'rejected';
  if(provider!=='webhook'){
    const result=await response.json();
    return (provider==='wecom'?result?.errcode:result?.code??result?.StatusCode)===0?'accepted':'rejected';
  }
  // Plain or empty 2xx responses acknowledge HTTP submission only.
  const raw=await response.text();
  let result;
  try{result=JSON.parse(raw);}catch{return 'submitted';}
  const flags=[result?.accepted,result?.success,result?.ok];
  if(flags.includes(false)||result===false||result?.error)return 'rejected';
  return flags.includes(true)?'accepted':'submitted';
}
export async function assistantImApi(request,env,company,actor,fetcher=fetch,db=null){
  if(!actor?.subject||!actor.issuer||actor.workAssistant!==true)return imReply({error:'仅超级管理员可使用个人机器人。'},403);
  let bots;
  try{bots=configuredBots(env,company,actor);}catch{return imReply({error:'机器人配置无效，请核对服务端 FLOWDESK_IM_BOTS。'},503);}
  const scope=imScope(company,actor);
  const rows=db?await imRows(db,scope):[];
  if(request.method==='GET')return imReply({bots:bots.map(({id,name,provider})=>({id,name,provider})).concat(rows.map(imPublic)),canManage:!!db,gateways:imGatewayOrigins(env),identity:{company,issuer:actor.issuer,subject:actor.subject}});
  if(request.method!=='POST')return imReply({error:'仅支持 GET 和 POST。'},405);
  if(request.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return imReply({error:'请使用 JSON。'},415);
  let body;
  try{
    const raw=await request.text();
    if(new TextEncoder().encode(raw).length>12000)return imReply({error:'消息过长。'},413);
    body=JSON.parse(raw);
  }catch{return imReply({error:'消息格式无效。'},400);}
  let bot;
  try{
    if(['create','update'].includes(body?.action)){
      if(!db)return imReply({error:'当前环境只支持部署配置。'},403);
      return imReply(await imSave(db,scope,env,body,rows));
    }
    bot=bots.find(b=>b.id===body?.bot);
    if(!bot){
      const row=rows.find(b=>b.id===body?.bot&&b.enabled);
      if(row){
        bot={...row,...await imCredentials(row,scope,env)};
        checkImAddress(bot.url,bot.provider,env);
      }
    }
  }catch(err){return imReply({error:err.imStatus?err.message:'机器人设置暂时无法保存。'},err.imStatus||503);}
  if(!bot)return imReply({error:'所选机器人未接入当前账号。'},404);
  const test=body.action==='test';
  if(!test&&(body.action!=='send'||typeof body.text!=='string'||!body.text.trim()||new TextEncoder().encode(body.text).length>2000))
    return imReply({error:'提醒正文须在 2000 字节以内。'},400);
  if(!test&&body.source!==undefined&&!await imSourceVisible(db,company,actor,body.source))
    return imReply({error:'关联需求的可见范围已变化，请刷新后重新预览。'},409);
  const text=test?'流策工作助理 · 机器人连接测试':body.text.trim();
  const payload=bot.provider==='feishu'?{msg_type:'text',content:{text}}:
    bot.provider==='wecom'?{msgtype:'text',text:{content:text}}:{version:1,event:test?'assistant.test':'assistant.reminder',text};
  const callId=crypto.randomUUID();
  let receipt;
  try{
    const response=await fetcher(bot.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json',...(bot.provider==='webhook'&&bot.token?{Authorization:'Bearer '+bot.token}:{})},body:JSON.stringify(payload)});
    receipt=await imReceipt(response,bot.provider);
  }catch{receipt='unknown';}
  // Keep the original success body for existing integrations. Only log receipt metadata.
  console.info('IM receipt',callId,receipt);
  const result=receipt==='unknown'?imReply({error:'未收到机器人确认，请先查看 IM 会话，再决定是否重试。'},502):
    receipt==='rejected'?imReply({error:'机器人未接受消息，请检查 Webhook、平台限制及机器人设置。'},502):
    imReply({accepted:true});
  result.headers.set('X-Flowdesk-IM-Receipt',receipt);
  result.headers.set('X-Flowdesk-IM-Call',callId);
  return result;
}
