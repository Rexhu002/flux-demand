'use strict';

const assistantImProviders={feishu:'飞书',wecom:'企业微信',webhook:'公司 IM Webhook'};
const imDemoBots=[{id:'demo',name:'我的提醒（模拟会话）',provider:'webhook',enabled:true,version:1,editable:true}];

async function assistantImRequest(body){
  if(!canUseWorkAssistant())throw Error('当前账号没有工作助理权限。');
  if(demoMode)return demoImConfig(body);
  const response=await fetch('/api/assistant/im?company='+encodeURIComponent(companyId),body?{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  }:{cache:'no-store',credentials:'same-origin'});
  const result=await response.json();
  const call=response.headers.get('X-Flowdesk-IM-Call');
  if(call){
    result.callId=call;
    result.receipt=response.headers.get('X-Flowdesk-IM-Receipt');
  }
  if(!response.ok)throw Error((result.error||'机器人接口暂时不可用。')+(call?' 调用号 '+call:''));
  return result;
}
function demoImConfig(body){
  const key='flowdesk-im-demo-v1-'+companyId;
  const bots=JSON.parse(localStorage.getItem(key)||'null')||imDemoBots;
  if(!body)return {bots,canManage:true,gateways:['https://im.example.com']};
  if(!['create','update'].includes(body.action))return {simulated:true};
  const editing=body.action==='update',old=bots.find(b=>b.id===body.bot);
  if(editing&&(!old||old.version!==body.version))throw Error('配置已变化，请刷新后重试。');
  const bot={id:editing?old.id:(crypto.randomUUID?.()||activityUuid()),name:body.name,provider:editing?old.provider:body.provider,enabled:body.enabled,version:(old?.version||0)+1,editable:true};
  localStorage.setItem(key,JSON.stringify(editing?bots.map(b=>b.id===bot.id?bot:b):[...bots,bot]));
  return {saved:true,id:bot.id};
}
async function loadAssistantIm(host){
  if(!host||!canUseWorkAssistant())return;
  host.innerHTML='<p role="status">正在读取个人机器人…</p>';
  try{
    const {bots,canManage,gateways}=await assistantImRequest();
    host.innerHTML='<div class="settings-assistant"><div><h3>个人 IM 机器人</h3><p class="settings-help">'+(demoMode?'演练只保存名称、平台和启用状态，请使用示例地址。':'绑定当前公司和账号，可在工作助理中选择接收提醒的会话。')+'</p></div>'+
      (canManage?'<button type="button" class="primary" data-im-new>添加机器人</button>':'')+'</div>'+
      (bots.length?bots.map(b=>'<div class="settings-assistant"><div><strong>'+esc(b.name)+'</strong><p class="settings-help">'+esc(assistantImProviders[b.provider])+' · '+(b.enabled===false?'已停用':'已启用')+(b.editable?'':' · 部署配置')+'</p></div><div>'+
        (b.enabled===false?'':'<button type="button" class="outline" data-im-test="'+esc(b.id)+'">测试消息</button> ')+
        (b.editable?'<button type="button" class="outline" data-im-edit="'+esc(b.id)+'">编辑</button>':'')+'</div></div>').join(''):'<p>还没有接收提醒的机器人。</p>')+
      '<button type="button" class="outline" data-im-refresh>刷新列表</button>';
    host.querySelector('[data-im-new]')?.addEventListener('click',()=>editImBot(null,gateways,host));
    for(const button of host.querySelectorAll('[data-im-edit]'))button.onclick=()=>editImBot(bots.find(b=>b.id===button.dataset.imEdit),gateways,host);
  }catch(err){host.innerHTML='<p role="alert">'+esc(err.message)+'</p><button type="button" class="outline" data-im-refresh>重试</button>';}
}
function editImBot(bot,gateways,host){
  const providers=Object.entries(assistantImProviders).map(([k,v])=>'<option value="'+k+'" '+(k===bot?.provider?'selected':'')+'>'+v+'</option>').join('');
  openDialog(dhead(bot?'编辑机器人':'添加机器人')+'<form id="im-config" data-watch-draft><div class="dbody"><label class="field">会话名称<input name="name" value="'+esc(bot?.name||'')+'" placeholder="例如：我的实验提醒群" required maxlength="80" autofocus></label>'+
    '<label class="field">机器人平台<select name="provider" '+(bot?'disabled':'')+'>'+providers+'</select></label><label class="field">Webhook 地址<input name="url" type="password" autocomplete="new-password" maxlength="3000" '+(bot?'placeholder="已保存，留空沿用"':'required placeholder="https://…"')+'></label><p class="settings-help" data-im-hint></p>'+
    '<div data-im-token><label class="field">Bearer 令牌（可选）<input name="token" type="password" autocomplete="new-password" maxlength="2048" placeholder="'+(bot?'留空沿用，更换地址时请重新填写':'网关要求鉴权时填写')+'"></label>'+
    (bot?'<label><input type="checkbox" name="clearToken"> 清除已保存的令牌</label>':'')+'</div><label><input type="checkbox" name="enabled" '+(bot?.enabled===false?'':'checked')+'> 启用此机器人</label>'+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary" type="submit">保存机器人</button></div></form>');
  const form=document.getElementById('im-config'),f=form.elements;
  function fields(){
    const custom=f.provider.value==='webhook';
    form.querySelector('[data-im-token]').hidden=!custom;
    form.querySelector('[data-im-hint]').textContent=demoMode?'模拟地址示例：https://im.example.com/assistant':custom?(gateways?.length?'允许的网关：'+gateways.join('、'):'请先由部署管理员在 FLOWDESK_IM_GATEWAYS 登记公司网关来源。'):'从目标会话的机器人设置复制官方 Webhook 地址。';
  }
  fields();f.provider.onchange=fields;
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
    if(submit.disabled)return;
    const url=f.url.value.trim();
    if(url&&!/^https:\/\//i.test(url)){error.textContent='请输入 HTTPS 地址。';return;}
    submit.disabled=true;error.textContent='';
    try{
      await assistantImRequest({action:bot?'update':'create',bot:bot?.id,version:bot?.version,name:f.name.value.trim(),provider:f.provider.value,url,token:f.provider.value==='webhook'?f.token.value:'',clearToken:!!f.clearToken?.checked,enabled:f.enabled.checked});
      if(form.isConnected){f.url.value='';f.token.value='';dialog.close();form.remove();}
      await loadAssistantIm(host);toast('机器人设置已保存');
    }catch(err){error.textContent=err.message;submit.disabled=false;}
  };
}
function imReminderSource(item){
  if(!item?.demandId)return undefined;
  const row=rows.find(r=>r.id===item.demandId);
  return row?{id:row.id,private:row.visibility==='private'}:null;
}
async function openImPreview(item,testId){
  if(!canUseWorkAssistant()||item?.externalEvidence)return;
  const source=imReminderSource(item);
  if(source===null){toast('当前无法核对关联需求，请刷新后重试。');return;}
  const text=source?.private?'':item?[item.title,item.when,item.nextStep||item.reason].filter(Boolean).join('\n'):'流策工作助理 · 机器人连接测试';
  openDialog(dhead(item?'发送提醒到 IM':'测试机器人')+'<div class="dbody" data-im-preview><p role="status">正在读取个人机器人…</p></div>');
  const host=document.querySelector('[data-im-preview]');
  try{
    const {bots}=await assistantImRequest();
    if(!host.isConnected)return;
    const options=bots.filter(b=>b.enabled!==false&&(!testId||b.id===testId));
    if(!options.length){host.innerHTML='<p>没有可用机器人。请前往「设置 → Agent 接入 → 个人 IM 机器人」添加或启用。</p>';return;}
    const origin=source?.private?'关联需求仅自己可见，已留空消息。请手动填写可分享的内容。':source?'来源 · 工作区需求提醒':item?'来源 · 自设提醒':'';
    host.innerHTML=(origin?'<p class="settings-help">'+origin+'</p>':'')+'<label class="field">接收会话<select data-im-recipient>'+options.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+' · '+esc(assistantImProviders[b.provider])+'</option>').join('')+'</select></label>'+
      '<label class="field">消息预览<textarea rows="5" data-im-message '+(testId?'readonly':'')+'>'+esc(text)+'</textarea></label><p class="settings-help">'+(demoMode?'模拟发送仅在本次演练生效。':'所选会话的成员都能看到这条消息。')+'</p><p role="status" data-im-status></p><div class="actions"><button type="button" class="outline" data-close>关闭</button><button type="button" class="primary" data-im-confirm>'+ (demoMode?'模拟发送':'确认发送')+'</button></div>';
    const confirm=host.querySelector('[data-im-confirm]');
    confirm.onclick=async()=>{
      if(confirm.disabled||!host.isConnected||!dialog.open)return;
      const message=host.querySelector('[data-im-message]'),recipient=host.querySelector('[data-im-recipient]'),status=host.querySelector('[data-im-status]');
      const latest=item&&canUseWorkAssistant()&&assistantCurrent().find(i=>i.key===item.key);
      if(!canUseWorkAssistant()||item&&(!latest||latest.externalEvidence||latest.demandId!==item.demandId||
          source&&imReminderSource(latest)?.private!==source.private)){
        message.value='';confirm.disabled=true;status.textContent='权限或提醒来源已变化，请刷新后重新预览。';return;
      }
      if(!message.value.trim()||new TextEncoder().encode(message.value).length>2000){status.textContent='请将消息调整到 1 至 2000 字节以内。';message.focus();return;}
      confirm.disabled=true;recipient.disabled=true;message.readOnly=true;status.textContent='发送中…';
      try{
        const result=await assistantImRequest({action:testId?'test':'send',bot:recipient.value,text:message.value,source});
        const outcome=result.receipt==='accepted'?'机器人已接收消息，无法确认成员是否已读。':'已提交，网关未提供接收回执。请在 IM 会话中核对。';
        status.textContent=result.simulated?'模拟发送成功。':outcome+(result.callId?' 调用号 '+result.callId:'');
        confirm.hidden=true;
      }catch(err){status.textContent=err.message;confirm.disabled=false;recipient.disabled=false;message.readOnly=!!testId;}
    };
  }catch(err){host.textContent=err.message;}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-im-refresh],[data-im-test],[data-im-reminder]');
  if(!button||!canUseWorkAssistant())return;
  if(button.hasAttribute('data-im-refresh'))return loadAssistantIm(button.closest('[data-im-settings]'));
  if(button.hasAttribute('data-im-test'))return openImPreview(null,button.dataset.imTest);
  const item=assistantCurrent().find(i=>i.key===button.dataset.imReminder);
  if(item)openImPreview(item);
});
