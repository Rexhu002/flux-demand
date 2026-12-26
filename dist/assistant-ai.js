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
  async function summarize({items,task}){
    if(!ready())throw Error('请先接入公司 One API 并选择可用模型。');
    const evidence=items.slice(0,20).map(item=>({title:String(item.title||'').slice(0,160),reason:String(item.reason||'').slice(0,300)}));
    if(!evidence.length)throw Error('当前没有可整理的提醒。');
    const response=await fetch(endpoint('summary'),{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:selected,items:evidence,task})});
    const result=await response.json();
    if(!response.ok)throw Error(result.error||'公司 AI 整理失败。');
    if(typeof result.summary!=='string'||!result.summary.trim())throw Error('公司 AI 没有返回摘要。');
    return result.summary;
  }
  async function rollout(evidence){
    if(!ready())throw Error('请选择可用的公司模型。');
    const {check,planDate,target,previousDecision:last}=evidence;
    const previous=last?['上次决定 '+last.outcome,last.review&&'约定复查 '+last.review,'当时截至 '+last.through,last.status,
      last.coverage,...last.groups.slice(0,3).map(p=>[p.placement,p.control+' / '+p.sid,last.guard.metric,p.change==null?'缺数':p.change+'%'].join(' ')),last.note].filter(Boolean).join(' · '):'';
    const clip=check.pairs.slice(0,20);
    const groups=clip.map(p=>({label:[p.placement,p.name,p.control+' / '+p.sid].join(' · '),state:p.status,
      days:p.observations.map(o=>[o.date,o.control,o.treatment,o.change,o.spend,o.deep,...(o.rawSpend||[null,null]),...(o.deepCounts||[null,null]),o.detail||'完整日'])}));
    while(groups.length>1&&new TextEncoder().encode(JSON.stringify(groups)).length>20000)groups.pop();
    const brief=[check.through,'第 '+check.run+' 段',planDate&&'放量日期 '+planDate,target&&'目标 '+target+'%',check.status,
      '护栏 '+check.guard.metric+' '+check.guard.direction+' '+check.guard.threshold+'% × '+check.guard.days+' 天',
      check.effectivePending&&'有效 CPA 缺少逐日去重有效线索证据，需人工核对，不得用普通 CPA 或深转化替代',
      '提供 '+groups.length+' / '+check.pairs.length+' 组（风险优先）',previous,check.guard.minDeep?'每组每日最低深转化 '+check.guard.minDeep:'',check.missing.join('、').slice(0,300)].filter(Boolean).join(' · ');
    const response=await fetch(endpoint('summary'),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({model:selected,task:'rollout',evidence:{title:evidence.title,brief,groups}})});
    const result=await response.json();
    if(!response.ok||!result.summary)throw Error(result.error||'放量分析暂不可用');
    return result.summary;
  }
  async function chat(question,context,history,project){
    if(demoMode||!ready())throw Error('请先选择可用的公司模型。');
    const response=await fetch(endpoint('chat'),{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({model:selected,question,context,history,project})});
    const result=await response.json();
    if(project&&response.status===409)throw Object.assign(Error(result.error||'项目已变化，请重新核对。'),
      {staleProject:true,staleNotes:true,notSent:result.notSent===true});
    if(!response.ok||!result.answer)throw Error(result.error||'公司模型暂时不可用。');
    return result;
  }
  return Object.freeze({controls,ready,model:()=>ready()?selected:'',summarize,rollout,chat});
})();
