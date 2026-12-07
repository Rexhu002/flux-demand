'use strict';

const assistantImProviders={feishu:'飞书',wecom:'企业微信',webhook:'公司 IM Webhook'};
const imDemoBots=[{id:'demo',name:'我的提醒（模拟会话）',provider:'webhook'}];

async function assistantImRequest(body){
  if(!canUseWorkAssistant())throw Error('当前账号没有工作助理权限。');
  if(demoMode)return body?{simulated:true}:{bots:imDemoBots,identity:{company:companyId,issuer:'local',subject:'owner'}};
  const response=await fetch('/api/assistant/im?company='+encodeURIComponent(companyId),body?{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  }:{cache:'no-store',credentials:'same-origin'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'机器人接口暂时不可用。');
  return result;
}
async function loadAssistantIm(host){
  if(!host||!canUseWorkAssistant())return;
  host.innerHTML='<p role="status">正在读取个人机器人…</p>';
  try{
    const {bots,identity}=await assistantImRequest();
    const example={...identity,id:'my-reminders',name:'我的提醒群',provider:'webhook',url:'https://im.example.com/assistant'};
    host.innerHTML='<h3>个人 IM 机器人</h3><p class="settings-help">'+(demoMode?'演练使用模拟会话。':'只显示绑定到当前公司和你账号的机器人。')+'</p>'+
      (bots.length?bots.map(b=>'<div class="settings-assistant"><div><strong>'+esc(b.name)+'</strong><p class="settings-help">'+esc(assistantImProviders[b.provider])+'</p></div><button type="button" class="outline" data-im-test="'+esc(b.id)+'">测试消息</button></div>').join(''):'<p>尚未绑定机器人。按下方示例配置后，刷新即可测试。</p>')+
      '<details class="settings-notes"><summary>接入新的机器人</summary><p>在部署环境设置 FLOWDESK_IM_BOTS，重启服务后刷新列表。每个机器人占一条配置，Webhook 地址和令牌仅保存在服务端。</p><p>provider 可选 feishu（飞书）、wecom（企业微信）、webhook（公司 IM 网关）。</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(JSON.stringify([example],null,2))+'</pre></details><button type="button" class="outline" data-im-refresh>刷新列表</button>';
  }catch(err){host.innerHTML='<p role="alert">'+esc(err.message)+'</p><button type="button" class="outline" data-im-refresh>重试</button>';}
}
async function openImPreview(item,testId){
  if(!canUseWorkAssistant())return;
  const text=item?[item.title,item.when,item.nextStep||item.reason].filter(Boolean).join('\n'):'流策工作助理 · 机器人连接测试';
  openDialog(dhead(item?'发送提醒到 IM':'测试机器人')+'<div class="dbody" data-im-preview><p role="status">正在读取个人机器人…</p></div>');
  const host=document.querySelector('[data-im-preview]');
  try{
    const {bots}=await assistantImRequest();
    if(!host.isConnected)return;
    const options=testId?bots.filter(b=>b.id===testId):bots;
    if(!options.length){host.innerHTML='<p>当前账号尚未接入机器人。请在「设置 → Agent 接入 → 个人 IM 机器人」查看配置示例。</p>';return;}
    host.innerHTML='<label class="field">接收会话<select data-im-recipient>'+options.map(b=>'<option value="'+esc(b.id)+'">'+esc(b.name)+' · '+esc(assistantImProviders[b.provider])+'</option>').join('')+'</select></label>'+
      '<label class="field">消息预览<textarea rows="5" data-im-message '+(testId?'readonly':'')+'>'+esc(text)+'</textarea></label><p class="settings-help">'+(demoMode?'模拟发送仅在本次演练生效。':'所选会话的成员都能看到这条消息。')+'</p><p role="status" data-im-status></p><div class="actions"><button type="button" class="outline" data-close>关闭</button><button type="button" class="primary" data-im-confirm>'+ (demoMode?'模拟发送':'确认发送')+'</button></div>';
    const confirm=host.querySelector('[data-im-confirm]');
    confirm.onclick=async()=>{
      if(confirm.disabled)return;
      const message=host.querySelector('[data-im-message]'),recipient=host.querySelector('[data-im-recipient]'),status=host.querySelector('[data-im-status]');
      if(!message.value.trim()||new TextEncoder().encode(message.value).length>2000){status.textContent='请将消息调整到 1 至 2000 字节以内。';message.focus();return;}
      confirm.disabled=true;recipient.disabled=true;message.readOnly=true;status.textContent='发送中…';
      try{
        const result=await assistantImRequest({action:testId?'test':'send',bot:recipient.value,text:message.value});
        status.textContent=result.simulated?'模拟发送成功。':'机器人已接收消息。';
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
