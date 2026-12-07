// Credentials are encrypted independently of workspace records and exports.
const imScope=(company,actor)=>[company,actor.issuer,actor.subject];
const imWhere='company_id=? AND issuer=? AND subject=?';
const imBytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const imBase64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
function imProblem(message,status=400){throw Object.assign(Error(message),{imStatus:status});}
function imGatewayOrigins(env){
  return (env.FLOWDESK_IM_GATEWAYS||'').split(',').map(s=>s.trim()).filter(Boolean);
}
function checkImAddress(raw,provider,env){
  let u;
  try{u=new URL(raw);}catch{}
  if(!u||u.protocol!=='https:'||u.username||u.password||u.hash||raw.length>3000)imProblem('请输入完整的 HTTPS Webhook 地址。');
  const allowed=provider==='feishu'?u.origin==='https://open.feishu.cn'&&/^\/open-apis\/bot\/v2\/hook\/[\w-]+$/.test(u.pathname):
    provider==='wecom'?u.origin==='https://qyapi.weixin.qq.com'&&u.pathname==='/cgi-bin/webhook/send'&&!!u.searchParams.get('key'):
    provider==='webhook'&&imGatewayOrigins(env).includes(u.origin);
  if(!allowed)imProblem(provider==='webhook'?'这个网关尚未登记，请在部署环境 FLOWDESK_IM_GATEWAYS 中加入它的 HTTPS 来源。':'地址与所选机器人的官方 Webhook 格式不符。');
}
async function imCipher(env){
  let raw;
  try{raw=imBytes(env.FLOWDESK_IM_KEY);}catch{}
  if(raw?.length!==32)imProblem('机器人加密密钥尚未配置，请联系部署管理员。',503);
  return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
async function imCredentials(row,scope,env){
  const key=await imCipher(env);
  try{
    const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:imBytes(row.iv),additionalData:new TextEncoder().encode(JSON.stringify([...scope,row.id]))},key,imBytes(row.secret));
    return JSON.parse(new TextDecoder().decode(data));
  }catch{imProblem('无法读取已保存的凭据，请检查部署密钥。',503);}
}
export async function sealImCredentials(scope,id,credentials,env){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(JSON.stringify([...scope,id]))},await imCipher(env),new TextEncoder().encode(JSON.stringify(credentials)));
  return {iv:imBase64(iv),secret:imBase64(encrypted)};
}
async function imRows(db,scope){
  return (await db.prepare('SELECT * FROM im_bot_settings WHERE '+imWhere+' ORDER BY name,id').bind(...scope).all()).results;
}
function imPublic(row){return {id:row.id,name:row.name,provider:row.provider,enabled:!!row.enabled,version:row.version,editable:true};}
async function imSave(db,scope,env,body,rows){
  const editing=body.action==='update';
  const old=editing?rows.find(r=>r.id===body.bot):null;
  if(editing&&!old)imProblem('找不到可编辑的机器人。',404);
  if(editing&&old.version!==body.version)imProblem('配置已变化，请刷新后重新编辑。',409);
  const id=editing?old.id:crypto.randomUUID(), provider=editing?old.provider:body.provider;
  if(!['feishu','wecom','webhook'].includes(provider)||typeof body.name!=='string'||!body.name.trim()||body.name.length>80||typeof body.enabled!=='boolean')imProblem('请填写机器人名称、平台和启用状态。');
  if(typeof body.url!=='string'||typeof body.token!=='string'||body.token.length>2048||/[\r\n]/.test(body.token))imProblem('机器人凭据格式无效。');
  const previous=old?await imCredentials(old,scope,env):{};
  const url=body.url.trim()||previous.url;
  if(!url)imProblem('新增机器人需要填写 Webhook 地址。');
  if(!editing||body.url||body.enabled)checkImAddress(url,provider,env);
  const token=provider==='webhook'?(body.token||((url===previous.url&&!body.clearToken)?previous.token:'')||''):'';
  const sealed=await sealImCredentials(scope,id,{url,token},env);
  const fields=[body.name.trim(),Number(body.enabled),sealed.iv,sealed.secret];
  const stmt=editing?db.prepare('UPDATE im_bot_settings SET name=?,enabled=?,iv=?,secret=?,version=version+1 WHERE '+imWhere+' AND id=? AND version=?').bind(...fields,...scope,id,old.version):
    db.prepare('INSERT INTO im_bot_settings(name,enabled,iv,secret,company_id,issuer,subject,id,provider) VALUES(?,?,?,?,?,?,?,?,?)').bind(...fields,...scope,id,provider);
  const [result]=await db.batch([stmt]);
  if(!result.meta.changes)imProblem('配置已变化，请刷新后重试。',409);
  return {saved:true,id};
}
export {imScope,imRows,imPublic,imSave,imCredentials,checkImAddress,imGatewayOrigins};
