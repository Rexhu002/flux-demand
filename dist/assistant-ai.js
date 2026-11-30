'use strict';

window.WorkAssistantAI=(()=>{
  let state='idle',models=[],selected='',error='';
  const endpoint=operation=>'/api/assistant/'+operation+'?company='+encodeURIComponent(companyId);
  const modelKey=()=> 'flowdesk-assistant-model-'+companyId;
  function ready(){return state==='available'&&models.includes(selected);}
  function renderControl(){
    if(demoMode)return '<span>演练模式 · 内置规则</span>';
    if(state==='loading')return '<span role="status">正在读取公司模型…</span>';
    const refresh='<button class="outline" type="button" data-assistant-model-refresh>刷新模型</button>';
    if(state==='off')return '<span>内置规则 · 公司 AI 未接入</span>';
    if(state==='error')return '<span role="status">'+esc(error)+'</span> '+refresh;
    if(!models.length)return '<span>公司网关暂无可用模型</span> '+refresh;
    return '<label>公司 AI 模型 <select data-assistant-model>'+models.map(id=>'<option value="'+esc(id)+'" '+(id===selected?'selected':'')+'>'+esc(id)+'</option>').join('')+'</select></label> '+refresh;
  }
  function update(){
    for(const host of document.querySelectorAll('[data-assistant-model-controls]'))host.innerHTML=renderControl();
    for(const button of document.querySelectorAll('[data-assistant-ai-run]'))button.disabled=!ready();
  }
  async function load(){
    if(demoMode||state==='loading')return;
    state='loading';update();
    try{
      const response=await fetch(endpoint('models'),{credentials:'same-origin',cache:'no-store'});
      const payload=await response.json();
      if(!response.ok)throw Error(payload.error||'公司模型读取失败。');
      models=Array.isArray(payload.models)?payload.models:[];
      let preference=selected;
      try{preference=localStorage.getItem(modelKey())||preference;}catch{}
      selected=models.includes(preference)?preference:models[0]||'';
      state=payload.configured?'available':'off';
    }catch(err){error=err.message||'公司模型读取失败。';state='error';models=[];selected='';}
    update();
  }
  document.addEventListener('change',event=>{
    if(!event.target.matches?.('[data-assistant-model]')||!models.includes(event.target.value))return;
    selected=event.target.value;
    try{localStorage.setItem(modelKey(),selected);}catch{}
  });
  document.addEventListener('click',event=>{if(event.target.closest('[data-assistant-model-refresh]'))load();});
  function controls(){
    if(state==='idle'&&!demoMode)load();
    return '<div class="assistant-model-controls" data-assistant-model-controls>'+renderControl()+'</div>';
  }
  async function summarize({items}){
    if(!ready())throw Error('请先接入公司 One API 并选择可用模型。');
    const evidence=items.slice(0,20).map(item=>({title:String(item.title||'').slice(0,160),reason:String(item.reason||'').slice(0,300)}));
    if(!evidence.length)throw Error('当前没有可整理的提醒。');
    const response=await fetch(endpoint('summary'),{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:selected,items:evidence})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'公司 AI 整理失败。');
    if(typeof result.summary!=='string'||!result.summary.trim())throw Error('公司 AI 没有返回摘要。');
    return result.summary;
  }
  return Object.freeze({controls,ready,summarize});
})();
