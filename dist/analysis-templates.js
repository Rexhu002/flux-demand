'use strict';

// Only presentation choices are portable. Never serialize a stage, SID, time series or quote.
const analysisTemplates=(()=>{
  const keys=groupMetrics.map(([,key])=>key);
  const labels=Object.fromEntries(groupMetrics.map(([label,key])=>[key,label]));
  const spans=[0,7,14,30],active=new Map();
  const presets=[
    {name:'消耗与转化',method:'ordinary',span:0,order:['cost','click','deep','cpa','ctr','cvr','imp']},
    {name:'近 7 天转化效率',method:'ordinary',span:7,order:['cpa','cvr','deep','cost','click','ctr','imp']},
    {name:'DID 净变化',method:'did',span:0,order:['cost','deep','cpa','click','ctr','cvr','imp']}
  ].map(p=>({...p,places:[],trend:p.order[0]}));
  const spanLabel=t=>t.method==='did'?'本段空转期与干预期':t.span?'本段近 '+t.span+' 天':'本段全部完整日';
  const metricKey=v=>({spend:'cost',clicks:'click',impressions:'imp'})[v]||v;
  const externalKey=v=>({cost:'spend',click:'clicks',imp:'impressions'})[v]||v;
  function clean(t){
    const name=typeof t?.name==='string'?t.name.trim():'';
    if(!name||name.length>32||!['ordinary','did'].includes(t.method)||!spans.includes(t.span)||
      !Array.isArray(t.places)||!t.places.every(p=>typeof p==='string'&&p.trim()&&p.length<=120)||
      !Array.isArray(t.order)||t.order.length!==keys.length||!keys.every(k=>t.order.includes(k)))return null;
    return {name,method:t.method,span:t.method==='did'?0:t.span,places:[...new Set(t.places)],order:[...t.order],
      trend:t.method==='ordinary'&&keys.includes(t.trend)?t.trend:''};
  }
  function storageKey(company,owner,demo){
    return owner?'flowdesk/analysis-templates/v1/'+JSON.stringify([company,owner,!!demo]):'';
  }
  function context(scope){
    const [company]=JSON.parse(scope.key);
    const access=typeof workspaceState!=='undefined'&&workspaceState?.access;
    const owner=access?.preferenceOwner;
    const key=storageKey(company,owner,typeof demoMode!=='undefined'&&demoMode);
    return {key,session:JSON.stringify([key,scope.key])};
  }
  function read(key){
    if(!key)return [];
    try{
      const stored=JSON.parse(localStorage.getItem(key));
      return Array.isArray(stored)?stored.map(clean).filter(Boolean):[];
    }catch{return [];}
  }
  function write(key,list){
    if(!key)throw Error('暂时无法识别当前账号，仍可使用内置模板。');
    localStorage.setItem(key,JSON.stringify(list.map(clean).filter(Boolean)));
  }
  function match(t,options){
    const selected=t.places.length?options.filter(p=>t.places.includes(p)):[...options];
    return {selected,missing:t.places.filter(p=>!options.includes(p)),blocked:!!t.places.length&&!selected.length};
  }
  function period(stage,span){
    if(!span)return null;
    const ended=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
    const through=[revDay(reportToday(),-1),stage.closed&&revDay(stage.closed,-1),stage.expEnd,ended].filter(Boolean).sort()[0];
    const start=[revDay(through,1-span),stage.expStart,(stage.sidStart||stage.start)&&revDay(stage.sidStart||stage.start,1),
      stage.launchDate&&revDay(stage.launchDate,1)].filter(Boolean).sort().at(-1);
    return {start,through};
  }
  function resolve(scope,stage,method){
    const t=active.get(context(scope).session);
    if(!t||t.method!==method)return null;
    if(match(t,scope.options).blocked)return null;
    return {...t,period:period(stage,t.span)};
  }
  function apply(scope,t){
    const {session}=context(scope);
    if(!t){active.delete(session);reportPlacementSelections.delete(scope.key);return;}
    const {selected,blocked}=match(t,scope.options);
    if(blocked)return false;
    if(t.places.length)reportPlacementSelections.set(scope.key,selected);
    else reportPlacementSelections.delete(scope.key);
    active.set(session,t);
    return true;
  }
  function forget(scope){active.delete(context(scope).session);}
  function adjustPlaces(scope,selected){
    const {session}=context(scope),t=active.get(session);
    if(t)active.set(session,{...t,places:selected,modified:true});
  }
  function stageView(stage,scope,method){
    const filtered=workspacePlacementStage(stage,scope),t=resolve(scope,stage,method);
    if(!t)return filtered;
    const range=t.period;
    return {...filtered,reportOrder:t.order,reportTrend:t.trend,reportPeriod:range,
      ...(range?{expStart:range.start,expEnd:range.through,control:'',treatment:''}:{})};
  }
  function periodLabel(range){
    return range.start>range.through?'尚无完整日':range.start+' 至 '+range.through;
  }
  const glyph='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M3 7.5h14M8 8v9"/></svg>';
  function toolbar(scope,stage,method){
    const t=resolve(scope,stage,method),w=typeof currentDidWindow==='function'&&currentDidWindow(stage);
    const stale=active.get(context(scope).session);
    const invalid=stale&&stale.method===method&&!t;
    const info={...scope,method,did:!!w&&validDidWindow(w),didPlaces:w?.placements||[]};
    return '<div class="analysis-tools" data-analysis-scope="'+esc(JSON.stringify(info))+'">'+reportPlacementFilter(scope)+
      '<button type="button" class="outline analysis-open" data-analysis-open aria-haspopup="dialog">'+glyph+'分析模板'+(t?'<b>'+esc(t.name)+(t.modified?' · 已调整':'')+'</b>':'')+'</button>'+
      (invalid?'<span class="analysis-range" role="status">版位已变更，模板未生效。当前显示全部版位。</span>':'')+
      (t?'<span class="analysis-range">'+esc(spanLabel(t))+(t.period?' · '+esc(periodLabel(t.period)):'')+'</span><button type="button" class="scene-link" data-analysis-reset>重置</button>':'')+'</div>';
  }
  function open(trigger,scope){
    const panel=trigger.closest('.exp-detail,.member-readout');
    const {key,session}=context(scope),candidate=active.get(session);
    const current=candidate?.method===scope.method?candidate:null;
    const modal=document.createElement('dialog');
    modal.className='analysis-modal';
    modal.setAttribute('aria-labelledby','analysis-title');
    document.body.append(modal);
    modal.onclose=()=>{modal.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});};
    const header=title=>'<header class="dhead"><h2 id="analysis-title">'+title+'</h2><button type="button" class="iconbtn" aria-label="关闭" data-at-close>'+icon('close')+'</button></header>';
    function error(message){modal.querySelector('[role="alert"]').textContent=message;}
    function use(t,save=null){
      if(!trigger.isConnected||context(scope).session!==session){modal.close();return;}
      const {selected,missing,blocked}=match(t,scope.options);
      if(blocked){error('本段没有模板中的版位。请编辑模板或选用全部版位。');return;}
      if(missing.length&&!confirm('本段缺少「'+missing.join('、')+'」，仅分析「'+selected.join('、')+'」？'))return;
      if(t.method==='did'&&(!scope.did||scope.didPlaces.length&&selected.some(p=>!scope.didPlaces.includes(p)))&&
        !confirm('本段还没有覆盖所选版位的 DID 窗口。仍要切换到 DID 分析查看配置提示吗？'))return;
      if(save&&!save())return;
      modal.close();change(trigger,scope,t);
    }
    function entry(t,i,builtin){
      const {selected,missing,blocked}=match(t,scope.options);
      const places=t.places.length?t.places.join('、'):'全部版位';
      const msg=blocked?'本段无匹配版位':missing.length?'仅匹配 '+selected.length+' / '+t.places.length+' 个版位':
        t.method==='did'&&(!scope.did||scope.didPlaces.length&&selected.some(p=>!scope.didPlaces.includes(p)))?'需补充本段 DID 窗口':'';
      return '<div class="at-entry"><button type="button" class="at-apply" data-at-use="'+(builtin?'p':'u')+i+'" '+(blocked?'disabled':'')+'>'+
        '<strong>'+esc(t.name)+'</strong><span>'+(t.method==='did'?'DID':'普通实验')+' · '+esc(spanLabel(t))+' · '+esc(places)+'</span>'+
        '<small>'+esc(t.order.slice(0,3).map(k=>labels[k]).join('、'))+' 等'+(t.trend?'　趋势 · '+esc(labels[t.trend]):'')+'</small>'+
        (msg?'<em>'+esc(msg)+'</em>':'')+'</button>'+(!builtin?'<button type="button" class="scene-link" data-at-edit="'+i+'" aria-label="编辑模板 '+esc(t.name)+'">编辑</button>':'')+'</div>';
    }
    function list(){
      const items=read(key);
      modal.innerHTML=header('实验分析模板')+'<div class="at-scroll"><p>选择模板即可套用。本段的 SID、实验日期和主指标保持不变。</p>'+
        '<div class="at-section"><h3>我的模板</h3><button type="button" class="primary" data-at-save '+(!key?'disabled':'')+'>保存当前分析</button></div>'+
        (items.length?items.map((t,i)=>entry(t,i,false)).join(''):'<p class="at-empty">'+(key?'把常看的版位和指标存下来，下次直接套用。':'当前账号暂时无法保存个人模板。')+'</p>')+
        '<div class="at-section"><h3>内置模板</h3></div>'+presets.map((t,i)=>entry(t,i,true)).join('')+
        '<p role="alert"></p></div><footer>个人模板仅保存在此浏览器，按账号和公司分开存放。</footer>';
      modal.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.hasAttribute('data-at-close'))modal.close();
        if(b.hasAttribute('data-at-save'))edit(items,-1);
        if(b.dataset.atEdit!=null)edit(items,Number(b.dataset.atEdit));
        if(b.dataset.atUse){const id=b.dataset.atUse;use((id[0]==='p'?presets:items)[Number(id.slice(1))]);}
      };
      modal.querySelector('[data-at-save]:enabled,.at-apply:enabled')?.focus({preventScroll:true});
    }
    function edit(items,index){
      const old=items[index],ext=panel.querySelector('.placement-report-stack:not([hidden]) [data-external-control="metric"]');
      const external=panel.querySelector('.placement-report-stack:not([hidden])');
      const trends=new Set(Array.from(external?.querySelectorAll('[data-external-control="metric"]')||[],s=>s.value));
      const trend=external?(trends.size===1?metricKey(ext?.value):null):panel.querySelector('[data-workspace-report]:not([hidden]) [data-core-trend]')?.value;
      const focus=trend==='spend'?'cost':trend?.split('/').at(-1);
      const allSelected=scope.selected.length===scope.options.length&&!current?.places?.length;
      const t=old||{method:scope.method,places:allSelected?[]:scope.selected,
        span:current?.span||0,order:current?.order||keys,trend:keys.includes(focus)?focus:current?.trend||''};
      let order=t.order.slice();
      const places=[...new Set([...scope.options,...t.places])];
      const option=(v,label,selected)=>'<option value="'+v+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>';
      modal.innerHTML=header(old?'编辑分析模板':'保存当前分析')+'<form class="at-edit"><div class="at-scroll">'+
        '<label>模板名称<input name="titleText" required maxlength="32" placeholder="例如，推荐卡 · 转化效率" value="'+esc(old?.name||'')+'"></label>'+
        '<div class="at-grid"><label>分析方法<select name="analysis">'+option('ordinary','普通实验',t.method==='ordinary')+option('did','DID 分析',t.method==='did')+'</select></label>'+
        '<label>统计日期<select name="span">'+spans.map(n=>option(n,spanLabel({span:n}),n===t.span)).join('')+'</select><span data-at-did>本段空转期与干预期</span></label></div>'+
        '<p data-at-help></p><fieldset><legend>流量版位</legend><div class="at-places"><label><input type="checkbox" data-at-all '+(!t.places.length?'checked':'')+'>全部版位</label>'+
        places.map(p=>'<label><input type="checkbox" name="places" value="'+esc(p)+'" '+(t.places.includes(p)?'checked':'')+'>'+esc(p)+(scope.options.includes(p)?'':'（本段无）')+'</label>').join('')+'</div></fieldset>'+
        '<fieldset><legend>概览与核心指标顺序</legend><p>点击指标移到首位，其他指标顺序不变。</p><div class="at-order"></div></fieldset>'+
        '<label data-at-trend>默认趋势指标<select name="trend">'+option('','跟随报告默认值',!t.trend)+keys.map(k=>option(k,labels[k],t.trend===k)).join('')+'</select></label>'+
        '<p role="alert"></p></div><footer>'+(old?'<button type="button" class="scene-link" data-at-remove>删除模板</button>':'')+
        '<button type="button" class="outline" data-at-back>返回</button><button class="primary" type="submit">保存并套用</button></footer></form>';
      const form=modal.querySelector('form'),f=form.elements,all=form.querySelector('[data-at-all]'),checks=[...form.querySelectorAll('[name=places]')];
      function methods(){
        const did=f.analysis.value==='did';
        f.span.hidden=did;form.querySelector('[data-at-did]').hidden=!did;
        form.querySelector('[data-at-trend]').hidden=did;
        form.querySelector('[data-at-help]').textContent=did?'使用目标分段已配置的 DID 窗口，不复制原分段日期。':'以昨天或本段结束日中较早的一天为截止日，仅统计本段完整自然日。';
      }
      function sequence(){
        form.querySelector('.at-order').innerHTML=order.map((k,i)=>'<button type="button" data-at-first="'+k+'" aria-label="'+labels[k]+'，第 '+(i+1)+' 项，移到首位"><span>'+(i+1)+'</span>'+labels[k]+'</button>').join('');
      }
      function commit(itemsNext){
        if(!trigger.isConnected||context(scope).session!==session){modal.close();return false;}
        if(JSON.stringify(items)!==JSON.stringify(read(key))){error('模板列表已更新，请返回后重试。');return false;}
        try{write(key,itemsNext);return true;}catch{error('模板未保存，请检查浏览器本地存储空间和权限。');return false;}
      }
      modal.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.hasAttribute('data-at-close'))modal.close();
        if(b.hasAttribute('data-at-back'))list();
        if(b.hasAttribute('data-at-remove')&&confirm('删除模板「'+old.name+'」？实验配置和数据会保留。')&&commit(items.filter((_,i)=>i!==index))){
          if(current?.name===old.name){modal.close();change(trigger,scope,null);}else list();
        }
        const k=b.dataset.atFirst;
        if(k){order=[k,...order.filter(v=>v!==k)];sequence();form.querySelector('[data-at-first="'+k+'"]').focus({preventScroll:true});}
      };
      form.onchange=e=>{
        if(e.target===all){if(!checks.length)all.checked=true;if(all.checked)checks.forEach(b=>b.checked=false);}
        if(checks.includes(e.target))all.checked=!checks.some(b=>b.checked);
        methods();
      };
      form.onsubmit=e=>{
        e.preventDefault();
        const name=f.titleText.value.trim();
        if(!name){error('请输入模板名称。');f.titleText.focus();return;}
        if(items.some((item,i)=>i!==index&&item.name===name)||presets.some(p=>p.name===name)){error('名称已使用，请换一个名称。');return;}
        const selected=checks.filter(b=>b.checked).map(b=>b.value);
        if(!all.checked&&!selected.length){error('请选择版位或勾选全部版位。');return;}
        const next=clean({name,method:f.analysis.value,span:Number(f.span.value),order,places:all.checked?[]:selected,trend:f.trend.value});
        if(!next){error('请检查模板名称与版位。');return;}
        const updated=items.slice();updated[old?index:items.length]=next;
        use(next,()=>commit(updated));
      };
      methods();sequence();f.titleText.focus();
    }
    modal.showModal();list();
  }
  function change(trigger,scope,t){
    apply(scope,t);
    if(typeof lastReportView!=='undefined')lastReportView=null;
    trigger.dispatchEvent(new CustomEvent('report-placements-changed',{bubbles:true,detail:{analysisMethod:t?.method||'ordinary'}}));
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest?.('[data-analysis-open],[data-analysis-reset]');
    if(!b)return;
    const scope=JSON.parse(b.closest('[data-analysis-scope]').dataset.analysisScope);
    if(b.hasAttribute('data-analysis-reset'))change(b,scope,null);else open(b,scope);
  });
  return {clean,match,period,read,write,storageKey,presets,resolve,stageView,toolbar,apply,forget,adjustPlaces,externalKey,periodLabel};
})();
