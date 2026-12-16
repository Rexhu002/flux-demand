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
  // Pinned names and last-used views follow the template library's account partition.
  // No SID, absolute window, source response or serialized demand is needed to reopen a view.
  const maxPins=3,maxViews=60;
  const lookup=(key,name)=>presets.find(t=>t.name===name)||read(key).find(t=>t.name===name);
  function preferences(key){
    let stored;
    try{if(key)stored=JSON.parse(localStorage.getItem(key+'/views'));}catch{}
    const names=Array.isArray(stored?.pins)?stored.pins.filter(n=>typeof n==='string'&&n.length<=32):[];
    const views=Array.isArray(stored?.views)?stored.views.filter(v=>typeof v?.id==='string'&&typeof v.name==='string'&&
      (!v.places||Array.isArray(v.places)&&v.places.every(p=>typeof p==='string'&&p.length<=120))):[];
    return {pins:[...new Set(names)].slice(0,maxPins),views:views.slice(0,maxViews)};
  }
  function savePreferences(key,prefs){
    if(!key)return false;
    try{localStorage.setItem(key+'/views',JSON.stringify(prefs));return true;}catch{return false;}
  }
  function togglePin(key,name){
    const prefs=preferences(key),remove=prefs.pins.includes(name);
    if(!remove&&prefs.pins.length>=maxPins)return '最多固定 3 个模板，请先取消一个。';
    prefs.pins=remove?prefs.pins.filter(n=>n!==name):[...prefs.pins,name];
    return savePreferences(key,prefs)?'':'无法保存快捷入口，请检查浏览器存储权限。';
  }
  function updateLinks(key,oldName,newName){
    if(!key||oldName===newName)return;
    const prefs=preferences(key);
    prefs.pins=prefs.pins.map(n=>n===oldName?newName:n).filter(Boolean);
    prefs.views=prefs.views.map(v=>v.name===oldName?{...v,name:newName}:v).filter(v=>v.name);
    savePreferences(key,prefs);
    for(const [id,t] of active){
      const [owner,scopeKey]=JSON.parse(id);
      if(owner!==key||t.name!==oldName)continue;
      if(newName)active.set(id,{...t,name:newName});
      else{active.delete(id);reportPlacementSelections.delete(scopeKey);}
    }
  }
  function remember(scope,t){
    const {key}=context(scope);
    if(!key)return;
    const prefs=preferences(key);
    prefs.views=prefs.views.filter(v=>v.id!==scope.key);
    if(t){
      const item={id:scope.key,name:t.name};
      if(t.modified)item.places=t.places;
      prefs.views.unshift(item);
    }
    prefs.views.length=Math.min(prefs.views.length,maxViews);
    if(!savePreferences(key,prefs)&&typeof toast==='function')toast('无法记住分段选择，请检查浏览器存储权限。');
  }
  let currentSession='',explicitSession='',temporaryMethod='';
  function bypass(scope,ref){
    // A reference or explicit summary link owns this visit only.
    explicitSession=context(scope).session;
    active.delete(explicitSession);
    if(typeof reportDates!=='undefined'){
      for(const method of ['ordinary','did'])reportDates.clear(scope,method);
      if(ref?.period?.range==='filter'||ref?.basis==='overview'&&ref.method==='did')reportDates.set(scope,ref.method,ref.period);
    }
    if(!ref?.places?.every(p=>scope.options.includes(p)))return;
    const legacy=ref.method==='did'&&(ref.windowSpec?.metric||ref.checks?.[0]?.did?.primaryMetric);
    const saved=keys.includes(ref.analysisMetric)?ref.analysisMetric:legacy&&groupMetrics.find(([label])=>label===experimentMetricLabel(legacy))?.[1];
    if(saved||ref.method==='ordinary'&&ref.period){
      const fixed=ref.method==='ordinary'&&ref.period&&ref.period.range!=='filter'?{start:ref.period.start,through:ref.period.through}:null;
      const order=Array.isArray(ref.metricOrder)&&ref.metricOrder.length===keys.length&&keys.every(k=>ref.metricOrder.includes(k))?ref.metricOrder:keys;
      const analysisMetric=saved||'cost';
      active.set(explicitSession,{method:ref.method,name:'核对引用',fixed,places:ref.places,order,analysisMetric,trend:ref.method==='ordinary'?analysisMetric:''});
    }
  }
  function reportInfo(scope,stage){
    const w=typeof currentDidWindow==='function'&&currentDidWindow(stage);
    const did=!!w&&validDidWindow(w);
    const limit=period(stage,1).through;
    const ranges=Object.fromEntries(spans.map(n=>[n,periodLabel(n?period(stage,n):{
      start:[stage.expStart,stage.expStartMode!=='inherit'&&(stage.sidStart||stage.start)&&revDay(stage.sidStart||stage.start,1),stage.launchDate&&revDay(stage.launchDate,1)].filter(Boolean).sort().at(-1)||'',through:limit
    })]));
    let didRange='';
    if(did){
      const cal=didCalendar(stage,w);
      const pre={start:[w.start,cal.first].filter(Boolean).sort().at(-1),through:[didBaselineEnd(w),limit].sort()[0]};
      const post={start:[revDay(w.intervention,1),cal.first].filter(Boolean).sort().at(-1),through:[w.end,limit].sort()[0]};
      didRange='空转 '+periodLabel(pre)+' · 干预后 '+periodLabel(post);
    }
    return {...scope,did,didPlaces:did?w.placements||[]:[],ranges,didRange};
  }
  function eligibility(t,info){
    const result=match(t,info.options),{selected,blocked,missing}=result;
    const outside=t.method==='did'&&info.didPlaces?.length?selected.filter(p=>!info.didPlaces.includes(p)):[];
    const reason=blocked?'本段没有匹配的版位':t.method==='did'&&!info.did?'本段未配置 DID 时间窗口':
      outside.length?'DID 窗口未覆盖「'+outside.join('、')+'」':'';
    return {...result,reason,partial:!reason&&!!missing.length};
  }
  function restore(scope,stage,method){
    const {key,session}=context(scope);
    const changed=currentSession!==session,previous=currentSession;
    currentSession=session;
    if(explicitSession===session)return method;
    explicitSession='';
    if(!changed){
      const selected=active.get(session);
      if(!selected)return method;
      const check=eligibility(selected,selected.method==='did'?reportInfo(scope,stage):scope);
      if(!check.reason&&!check.partial)return selected.method;
      active.delete(session);reportPlacementSelections.delete(scope.key);scope.selected=scope.options;
      scope.restoreNotice='本段版位或时间窗口已变更，已退出模板。';
      temporaryMethod='';
      return 'ordinary';
    }
    const fallback=previous&&temporaryMethod===method?'ordinary':method;
    temporaryMethod='';
    const view=preferences(key).views.find(v=>v.id===scope.key);
    const saved=view&&lookup(key,view.name);
    const prior=active.get(session);
    const t=saved?(view.places?{...saved,modified:true,places:view.places}:saved):(!key?prior:null);
    if(!t){
      if(prior){active.delete(session);reportPlacementSelections.delete(scope.key);scope.selected=scope.options;}
      return fallback;
    }
    const check=eligibility(t,t.method==='did'?reportInfo(scope,stage):scope);
    if(check.reason||check.partial){
      active.delete(session);
      reportPlacementSelections.delete(scope.key);scope.selected=scope.options;
      scope.restoreNotice='「'+t.name+'」未恢复，'+(check.reason||'本段缺少「'+check.missing.join('、')+'」')+'。请重新选择模板。';
      return 'ordinary';
    }
    activate(scope,t);
    scope.selected=check.selected;
    return t.method;
  }
  function match(t,options){
    const selected=t.places.length?options.filter(p=>t.places.includes(p)):[...options];
    return {selected,missing:t.places.filter(p=>!options.includes(p)),blocked:!!t.places.length&&!selected.length};
  }
  function period(stage,span){
    if(!span)return null;
    const ended=(stage.archived||stage.state==='已结束')&&(stage.externalEnd||stage.demandEnd||stage.collected||stage.expEnd||String(stage.updated||'').slice(0,10));
    const through=[revDay(reportToday(),-1),stage.closed&&revDay(stage.closed,-1),stage.expEnd,ended].filter(Boolean).sort()[0];
    const start=[revDay(through,1-span),stage.expStart,stage.expStartMode!=='inherit'&&(stage.sidStart||stage.start)&&revDay(stage.sidStart||stage.start,1),
      stage.launchDate&&revDay(stage.launchDate,1)].filter(Boolean).sort().at(-1);
    return {start,through};
  }
  function resolve(scope,stage,method){
    const t=active.get(context(scope).session);
    if(!t||t.method!==method)return null;
    if(match(t,scope.options).blocked)return null;
    return {...t,period:t.fixed||period(stage,t.span)};
  }
  function activate(scope,t){
    const {session}=context(scope);
    const {selected,blocked,missing}=match(t,scope.options);
    if(blocked)return false;
    if(t.places.length)reportPlacementSelections.set(scope.key,selected);
    else reportPlacementSelections.delete(scope.key);
    active.set(session,missing.length?{...t,places:selected,modified:true}:t);
    temporaryMethod=t.method;
    return true;
  }
  function apply(scope,t){
    const {session}=context(scope);
    if(!t){
      if(active.get(session)?.analysisMetric){active.delete(session);return;}
      forget(scope);reportPlacementSelections.delete(scope.key);return;
    }
    if(!activate(scope,t))return false;
    explicitSession='';
    remember(scope,active.get(session));
    return true;
  }
  function forget(scope){
    const {session}=context(scope);
    active.delete(session);
    explicitSession='';temporaryMethod='';
    remember(scope,null);
  }
  function adjustPlaces(scope,selected){
    const {session}=context(scope),t=active.get(session);
    if(t){
      const updated={...t,places:selected,modified:true};
      if(t.analysisMetric){active.set(session,updated);return;}
      active.set(session,updated);remember(scope,updated);
    }
  }
  function stageView(stage,scope,method){
    const filtered=workspacePlacementStage(stage,scope),t=resolve(scope,stage,method);
    const manual=typeof reportDates!=='undefined'&&reportDates.get(scope,method);
    if(manual)return reportDates.project(t?{...filtered,reportOrder:t.order,reportTrend:t.trend,...(t.analysisMetric?{analysisMetric:t.analysisMetric}:{})}:filtered,manual,method);
    if(!t)return filtered;
    const range=t.period;
    return {...filtered,reportOrder:t.order,reportTrend:t.trend,reportPeriod:range,
      ...(t.analysisMetric?{analysisMetric:t.analysisMetric}:{}),
      ...(range?{expStart:range.start,expEnd:range.through,control:'',treatment:''}:{})};
  }
  function periodLabel(range){
    if(!range.start)return '截至 '+range.through;
    return range.start>range.through?'尚无完整日':range.start+' 至 '+range.through;
  }
  const glyph='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M3 7.5h14M8 8v9"/></svg>';
  const star='<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="m12 3 2.9 5.9 6.5.95-4.7 4.58 1.1 6.45-5.8-3.04-5.8 3.04 1.1-6.45-4.7-4.58 6.5-.95z"/></svg>';
  function shortcuts(scope){
    const {key,session}=context(scope),current=active.get(session);
    const library=[...presets,...read(key)];
    return preferences(key).pins.map(name=>{
      const t=library.find(v=>v.name===name);
      if(!t)return '';
      const check=eligibility(t,scope),title=[name,spanLabel(t),check.reason||check.missing.length&&'仅部分版位匹配'].filter(Boolean).join(' · ');
      return '<button type="button" class="at-shortcut" data-at-pin-use="'+esc(name)+'" title="'+esc(title)+'" aria-pressed="'+(current?.name===name&&!current.modified)+'">'+esc(name)+'</button>';
    }).join('');
  }
  function toolbar(scope,stage,method,actions=''){
    const t=resolve(scope,stage,method),stale=active.get(context(scope).session);
    const info={...reportInfo(scope,stage),method};
    const manual=typeof reportDates!=='undefined'&&reportDates.get(scope,method);
    const primary=t?.analysisMetric||stage.analysisMetric||(typeof companyProfile!=='undefined'&&companyProfile?.primary_metric)||'cost';
    const trend=t?.analysisMetric?' · 引用主指标 '+labels[primary]:
      t?.trend&&method==='ordinary'?' · 模板趋势 '+labels[t.trend]+' · 概览与引用主指标 '+(labels[primary]||labels.cost):'';
    const notice=scope.restoreNotice||(stale&&stale.method===method&&!t?'版位已变更，模板未生效。当前显示全部版位。':'');
    return '<div class="analysis-tools" data-analysis-scope="'+esc(JSON.stringify(info))+'">'+reportPlacementFilter(scope)+
      (typeof reportDates!=='undefined'?reportDates.button(scope,stage,method,manual||t?.period):'')+
      '<button type="button" class="outline analysis-open" data-analysis-open aria-haspopup="dialog">'+glyph+'分析模板'+(t?'<b>'+esc(t.name)+(t.modified?' · 已调整':'')+'</b>':'')+'</button>'+
      '<div class="at-shortcuts">'+shortcuts(info)+'</div>'+actions+
      (manual?'<span class="analysis-range rd-context">'+esc(reportDates.exploration(manual)||'按引用日期核对')+' · 不影响实验配置</span>':'')+
      (notice?'<span class="analysis-range" role="status">'+esc(notice)+'</span>':'')+
      (t?'<span class="analysis-range">'+esc(manual?'日期以筛选为准':t.fixed?'按引用日期核对':spanLabel(t))+(!manual&&t.period?' · '+esc(periodLabel(t.period)):'')+esc(trend)+'</span><button type="button" class="scene-link" data-analysis-reset>'+(t.fixed?'查看整段':'重置')+'</button>':'')+'</div>';
  }
  function open(trigger,scope,shortcut){
    const panel=trigger.closest('.exp-detail,.member-readout');
    const {key,session}=context(scope),candidate=active.get(session);
    let current=candidate?.method===scope.method&&!match(candidate,scope.options).blocked?candidate:null;
    const modal=document.createElement('dialog');
    modal.className='analysis-modal';
    modal.setAttribute('aria-labelledby','analysis-title');
    document.body.append(modal);
    modal.onclose=()=>{modal.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});};
    const header=title=>'<header class="dhead"><h2 id="analysis-title">'+title+'</h2><button type="button" class="iconbtn" aria-label="关闭" data-at-close>'+icon('close')+'</button></header>';
    function error(message){modal.querySelector('[role="alert"]').textContent=message;}
    function refreshPins(){
      trigger.closest('[data-analysis-scope]').querySelector('.at-shortcuts').innerHTML=shortcuts(scope);
    }
    function use(t,save=null){
      if(!trigger.isConnected||context(scope).session!==session){modal.close();return;}
      const {selected,missing,reason,partial}=eligibility(t,scope);
      if(reason){error(reason+'。请调整版位或仅保存模板。');return;}
      const finish=()=>{
        if(!trigger.isConnected||context(scope).session!==session){modal.close();return;}
        if(save&&!save())return;
        modal.close();change(trigger,scope,t);
      };
      if(!partial){finish();return;}
      const warning=modal.querySelector('[data-at-check]');
      warning.hidden=false;
      warning.innerHTML='<strong>部分版位不匹配</strong><p>本段没有「'+esc(missing.join('、'))+'」。本次仅查看「'+esc(selected.join('、'))+'」，原模板的版位不变。</p>'+
        '<div><button class="outline" type="button" data-at-cancel>取消</button><button class="primary" type="button" data-at-accept>仅套用匹配版位</button></div>';
      warning.querySelector('[data-at-cancel]').onclick=()=>{warning.hidden=true;};
      warning.querySelector('[data-at-accept]').onclick=finish;
      warning.querySelector('[data-at-accept]').focus();
    }
    const checkBox='<section class="at-check" role="group" aria-label="确认版位" data-at-check hidden></section>';
    function preview(t){
      return t.method==='did'?scope.didRange:scope.ranges[t.span];
    }
    function entry(t,i,builtin,pins){
      const {missing,selected,reason}=eligibility(t,scope);
      const places=t.places.length?t.places.join('、'):'全部版位';
      const label=reason||(missing.length?'仅匹配 '+selected.length+' / '+t.places.length+' 个版位':'');
      const pin=pins.includes(t.name),id=(builtin?'p':'u')+i;
      const chosen=current?.name===t.name;
      const action=pin?'取消固定':'固定到报告栏';
      return '<div class="at-entry"'+(chosen?' data-at-active':'')+'><button type="button" class="at-apply" data-at-use="'+id+'" '+(reason?'disabled':'')+'>'+
        '<strong>'+esc(t.name)+(chosen?'<small>'+(current.modified?'已调整':'使用中')+'</small>':'')+'</strong>'+
        '<span>'+esc(t.method==='did'?'DID 分析':spanLabel(t))+' · '+esc(places)+'</span>'+
        '<small>'+esc(t.order.slice(0,3).map(k=>labels[k]).join('、'))+' 等'+(t.trend&&t.method!=='did'?'　趋势 · '+esc(labels[t.trend]):'')+'</small>'+
        (label?'<em>'+esc(label)+'</em>':'')+'</button><div class="at-actions">'+
        (key?'<button type="button" class="at-pin" data-at-pin="'+id+'" aria-pressed="'+pin+'" aria-label="'+action+' '+esc(t.name)+'" title="'+action+'">'+star+'</button>':'')+
        (key?'<button type="button" class="scene-link" '+(builtin?'data-at-copy="'+i+'"':'data-at-edit="'+i+'"')+' aria-label="'+(builtin?'复制':'编辑')+'模板 '+esc(t.name)+'">'+(builtin?'复制':'编辑')+'</button>':'')+'</div></div>';
    }
    function list(message=''){
      const items=read(key),pins=preferences(key).pins;
      modal.innerHTML=header('实验分析模板')+'<div class="at-scroll">'+
        '<p class="at-empty">模板可调整分析方法、版位、周期、指标顺序和趋势。概览与引用沿用本段主指标。</p>'+
        '<div class="at-section"><h3>我的模板</h3><button type="button" class="primary" data-at-save '+(!key?'disabled':'')+'>保存当前分析</button></div>'+
        (items.length?items.map((t,i)=>entry(t,i,false,pins)).join(''):'<p class="at-empty">'+(key?'把常看的版位和指标存下来，下次直接套用。':'当前账号暂时无法保存个人模板。')+'</p>')+
        '<div class="at-section"><h3>内置模板</h3></div>'+presets.map((t,i)=>entry(t,i,true,pins)).join('')+
        '</div>'+checkBox+'<footer class="at-info"><span role="alert"></span><span role="status">'+esc(message||'点星标固定到报告栏，最多 3 个。仅在本浏览器保存。')+'</span></footer>';
      const find=id=>(id[0]==='p'?presets:items)[Number(id.slice(1))];
      modal.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(!b.closest('[data-at-check]'))modal.querySelector('[data-at-check]').hidden=true;
        if(b.hasAttribute('data-at-close'))modal.close();
        if(b.hasAttribute('data-at-save'))edit(items,-1);
        if(b.dataset.atEdit!=null)edit(items,Number(b.dataset.atEdit));
        if(b.dataset.atCopy!=null)edit(items,-1,presets[Number(b.dataset.atCopy)]);
        if(b.dataset.atUse)use(find(b.dataset.atUse));
        if(b.dataset.atPin){
          const memo=modal.querySelector('.at-scroll').scrollTop;
          const message=togglePin(key,find(b.dataset.atPin).name);
          if(message){error(message);return;}
          refreshPins();list();
          modal.querySelector('.at-scroll').scrollTop=memo;
          modal.querySelector('[data-at-pin="'+b.dataset.atPin+'"]').focus({preventScroll:true});
        }
      };
      modal.querySelector('[data-at-active] .at-apply:enabled,[data-at-save]:enabled,.at-apply:enabled')?.focus({preventScroll:true});
    }
    function edit(items,index,copy=null){
      const old=items[index],ext=panel.querySelector('.placement-report-stack:not([hidden]) [data-external-control="metric"]');
      const external=panel.querySelector('.placement-report-stack:not([hidden])');
      const trends=new Set(Array.from(external?.querySelectorAll('[data-external-control="metric"]')||[],s=>s.value));
      const trend=external?(trends.size===1?metricKey(ext?.value):null):panel.querySelector('[data-workspace-report]:not([hidden]) [data-core-trend]')?.value;
      const focus=trend==='spend'?'cost':trend?.split('/').at(-1);
      const allSelected=scope.selected.length===scope.options.length&&!current?.places?.length;
      const t=old||copy||{method:scope.method,places:allSelected?[]:scope.selected,
        span:current?.span||0,order:current?.order||keys,trend:keys.includes(focus)?focus:current?.trend||''};
      let order=t.order.slice();
      const places=[...new Set([...scope.options,...t.places])];
      const option=(v,label,selected)=>'<option value="'+v+'" '+(selected?'selected':'')+'>'+esc(label)+'</option>';
      modal.innerHTML=header(old?'编辑分析模板':copy?'复制分析模板':'保存当前分析')+'<form class="at-edit"><div class="at-scroll">'+
        '<label>模板名称<input name="titleText" required maxlength="32" placeholder="例如，推荐卡 · 转化效率" value="'+esc(old?.name||(copy?copy.name+' 副本':''))+'"></label>'+
        '<div class="at-grid"><label>分析方法<select name="analysis">'+option('ordinary','普通实验',t.method==='ordinary')+option('did','DID 分析',t.method==='did')+'</select></label>'+
        '<label>统计日期<select name="span">'+spans.map(n=>option(n,spanLabel({span:n}),n===t.span)).join('')+'</select><span data-at-did>本段空转期与干预期</span></label></div>'+
        '<p data-at-help></p><fieldset><legend>流量版位</legend><div class="at-places"><label><input type="checkbox" data-at-all '+(!t.places.length?'checked':'')+'>全部版位</label>'+
        places.map(p=>'<label><input type="checkbox" name="places" value="'+esc(p)+'" '+(t.places.includes(p)?'checked':'')+'>'+esc(p)+(scope.options.includes(p)?'':'（本段无）')+'</label>').join('')+'</div></fieldset>'+
        '<fieldset><legend>概览与核心指标顺序</legend><p>拖动排序，点击置顶。也可按 Alt 和左右方向键调整。</p><div class="at-order"></div></fieldset>'+
        '<label data-at-trend>默认趋势指标<select name="trend">'+option('','跟随报告默认值',!t.trend)+keys.map(k=>option(k,labels[k],t.trend===k)).join('')+'</select></label>'+
        '</div>'+checkBox+'<p class="at-error" role="alert"></p><footer>'+(old?'<button type="button" class="scene-link" data-at-remove>删除模板</button>':'')+
        '<button type="button" class="outline" data-at-back>返回</button><button type="button" class="outline" data-at-only>仅保存</button><button class="primary" type="submit">保存并套用</button></footer></form>';
      const form=modal.querySelector('form'),f=form.elements,all=form.querySelector('[data-at-all]'),checks=[...form.querySelectorAll('[name=places]')];
      const sequenceBox=form.querySelector('.at-order'),warning=form.querySelector('[data-at-check]');
      function methods(){
        const did=f.analysis.value==='did';
        f.span.hidden=did;form.querySelector('[data-at-did]').hidden=!did;
        form.querySelector('[data-at-trend]').hidden=did;
        const draft={method:f.analysis.value,span:Number(f.span.value),places:checks.filter(b=>b.checked).map(b=>b.value)};
        const {reason,missing}=eligibility(draft,scope);
        const help=form.querySelector('[data-at-help]');
        help.textContent=reason||('本段可统计范围 · '+preview(draft)+(missing.length?' · 缺少「'+missing.join('、')+'」':''));
        help.classList.toggle('at-notice',!!reason||!!missing.length);
        form.querySelector('[type=submit]').disabled=!!reason;
        warning.hidden=true;
      }
      function sequence(){
        sequenceBox.innerHTML=order.map((k,i)=>'<button type="button" draggable="true" data-at-first="'+k+'" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" aria-label="'+labels[k]+'，第 '+(i+1)+' 项，点击置顶，按 Alt 和方向键调整位置"><span>'+(i+1)+'</span>'+labels[k]+'</button>').join('');
      }
      function move(k,to){
        const from=order.indexOf(k);
        if(from<0||from===to||to<0||to>=order.length)return;
        order.splice(from,1);order.splice(to,0,k);
        warning.hidden=true;sequence();
        sequenceBox.querySelector('[data-at-first="'+k+'"]').focus({preventScroll:true});
      }
      let dragged='';
      const metricButton=e=>e.target.closest('[data-at-first]');
      function clearDrag(){
        dragged='';
        for(const b of sequenceBox.children)b.classList.remove('at-drop','at-dragging');
      }
      sequenceBox.ondragstart=e=>{
        const button=metricButton(e);if(!button)return;
        dragged=button.dataset.atFirst;
        e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',labels[dragged]);
        button.classList.add('at-dragging');
      };
      sequenceBox.ondragover=e=>{
        if(!dragged||!metricButton(e))return;
        e.preventDefault();
        for(const b of sequenceBox.children)b.classList.toggle('at-drop',b===metricButton(e));
      };
      sequenceBox.ondrop=e=>{
        if(!dragged||!metricButton(e))return;
        e.preventDefault();move(dragged,order.indexOf(metricButton(e).dataset.atFirst));clearDrag();
      };
      sequenceBox.ondragend=clearDrag;
      sequenceBox.onkeydown=e=>{
        const k=metricButton(e)?.dataset.atFirst;
        if(k&&e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
          e.preventDefault();move(k,order.indexOf(k)+(e.key==='ArrowLeft'?-1:1));
        }
      };
      function commit(itemsNext){
        if(!trigger.isConnected||context(scope).session!==session){modal.close();return false;}
        if(JSON.stringify(items)!==JSON.stringify(read(key))){error('模板列表已更新，请返回后重试。');return false;}
        try{write(key,itemsNext);return true;}catch{error('模板未保存，请检查浏览器本地存储空间和权限。');return false;}
      }
      modal.onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(!b.closest('[data-at-check]'))modal.querySelector('[data-at-check]').hidden=true;
        if(b.hasAttribute('data-at-close'))modal.close();
        if(b.hasAttribute('data-at-back'))list();
        if(b.hasAttribute('data-at-remove')&&confirm('删除模板「'+old.name+'」？实验配置和数据会保留。')&&commit(items.filter((_,i)=>i!==index))){
          updateLinks(key,old.name,null);refreshPins();
          if(current?.name===old.name){modal.close();change(trigger,scope,null);}else list('已删除模板');
        }
        const k=b.dataset.atFirst;
        if(k)move(k,0);
        if(b.hasAttribute('data-at-only')&&form.reportValidity())save(true);
      };
      form.onchange=e=>{
        if(e.target===all){if(!checks.length)all.checked=true;if(all.checked)checks.forEach(b=>b.checked=false);}
        if(checks.includes(e.target))all.checked=!checks.some(b=>b.checked);
        methods();
      };
      form.oninput=()=>{warning.hidden=true;error('');};
      form.onsubmit=e=>{e.preventDefault();save(false);};
      function save(only){
        const name=f.titleText.value.trim();
        if(!name){error('请输入模板名称。');f.titleText.focus();return;}
        if(items.some((item,i)=>i!==index&&item.name===name)||presets.some(p=>p.name===name)){error('名称已使用，请换一个名称。');return;}
        const selected=checks.filter(b=>b.checked).map(b=>b.value);
        if(!all.checked&&!selected.length){error('请选择版位或勾选全部版位。');return;}
        const next=clean({name,method:f.analysis.value,span:Number(f.span.value),order,places:all.checked?[]:selected,trend:f.trend.value});
        if(!next){error('请检查模板名称与版位。');return;}
        const updated=items.slice();updated[old?index:items.length]=next;
        const saveTemplate=()=>{
          if(!commit(updated))return false;
          if(old)updateLinks(key,old.name,next.name);
          refreshPins();return true;
        };
        if(only){
          if(!saveTemplate())return;
          if(old&&current?.name===old.name){
            current={...current,name,modified:true};
            active.set(session,current);
            trigger.closest('[data-analysis-scope]').querySelector('.analysis-open b').textContent=name+' · 已调整';
            refreshPins();
          }
          list('已保存「'+name+'」，当前报告保持原样。');
        }else use(next,saveTemplate);
      };
      methods();sequence();f.titleText.focus();if(copy)f.titleText.select();
    }
    list();modal.showModal();
    if(shortcut){
      const issue=eligibility(shortcut,scope);
      if(issue.reason)error(issue.reason+'，请选择其他模板。');
      else use(shortcut);
    }
  }
  function change(trigger,scope,t){
    apply(scope,t);
    if(typeof lastReportView!=='undefined')lastReportView=null;
    trigger.dispatchEvent(new CustomEvent('report-placements-changed',{bubbles:true,detail:{analysisMethod:t?.method||'ordinary'}}));
  }
  document.addEventListener('click',event=>{
    const b=event.target.closest?.('[data-analysis-open],[data-analysis-reset],[data-at-pin-use]');
    if(!b)return;
    const scope=JSON.parse(b.closest('[data-analysis-scope]').dataset.analysisScope);
    if(b.hasAttribute('data-analysis-reset')){change(b,scope,null);return;}
    if(b.hasAttribute('data-at-pin-use')){
      const t=lookup(context(scope).key,b.dataset.atPinUse);
      const opener=b.closest('[data-analysis-scope]').querySelector('[data-analysis-open]');
      if(!t){open(opener,scope);return;}
      const {reason,partial}=eligibility(t,scope);
      if(reason||partial)open(opener,scope,t);else change(b,scope,t);
      return;
    }
    open(b,scope);
  });
  return {clean,match,period,read,write,storageKey,presets,resolve,stageView,toolbar,apply,forget,adjustPlaces,externalKey,periodLabel,restore,bypass,preferences,togglePin,updateLinks,eligibility,reportInfo};
})();
