'use strict';

// This file format contains no workspace records, names, free text or filters.
// A receiving company independently supplies every metric and permission.
globalThis.FlowPreferences=(()=>{
  const labels={
    homeOrder:{decisions:'分析与复核',blockers:'阻塞记录',upcoming:'下一步'},
    metricOrder:{spend:'消耗',impressions:'曝光',clicks:'点击',ctr:'CTR',deep:'深转化',cvr:'CVR',cpa:'CPA',valid_cpa:'有效 CPA'},
    reportOrder:{project:'项目',status:'状态',plan:'方案与判断',evidence:'引用记录',experiment:'实验数据'}
  };
  const names={homeOrder:'早间简报',metricOrder:'实验指标',reportOrder:'日会与周报'};
  const defaults={preferenceSchema:1,homeOrder:Object.keys(labels.homeOrder),
    metricOrder:globalThis.FlowBriefMetrics.defaults,
    reportOrder:Object.keys(labels.reportOrder),showOriginalWithExploration:false,showCoverage:false};
  const fields=Object.keys(defaults),maxBytes=4096;
  function clean(input){
    const invalid=()=>{throw Error('只接受版本 1 的工作偏好文件，不能包含额外字段、重复项或自由文本。');};
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==fields.length||
       !fields.every(k=>Object.hasOwn(input,k))||input.preferenceSchema!==1||
       typeof input.showOriginalWithExploration!=='boolean'||typeof input.showCoverage!=='boolean')invalid();
    const order=key=>{
      const list=input[key],allowed=Object.keys(labels[key]);
      if(!Array.isArray(list)||!list.length||list.length>allowed.length||new Set(list).size!==list.length||
        !list.every(k=>allowed.includes(k))||key!=='metricOrder'&&list.length!==allowed.length||
        key==='reportOrder'&&list[0]!=='project')invalid();
      return Object.freeze([...list,...defaults[key].filter(k=>!list.includes(k))]);
    };
    return Object.freeze({preferenceSchema:1,homeOrder:order('homeOrder'),metricOrder:order('metricOrder'),
      reportOrder:order('reportOrder'),showOriginalWithExploration:input.showOriginalWithExploration,showCoverage:input.showCoverage});
  }
  function parse(text){
    // Only top-level field separators are possible in this closed vocabulary.
    // Count them before JSON.parse can silently replace a duplicate key.
    if(typeof text!=='string'||text.length>maxBytes||(text.match(/:/g)||[]).length!==fields.length)
      throw Error('文件过大、含额外内容或格式不符。请使用流策导出的偏好 JSON。');
    let raw;
    try{raw=JSON.parse(text);}catch{throw Error('偏好文件不是有效的 JSON。');}
    return clean(raw);
  }
  const serialize=value=>JSON.stringify(clean(value),null,2);
  function scope(){
    const a=typeof workspaceState!=='undefined'&&workspaceState?.access;
    const demo=typeof demoMode!=='undefined'&&demoMode;
    if(!a?.preferenceOwner||a.restricted||a.publicReadOnly&&!demo||typeof companyId==='undefined'||!companyId)return '';
    return 'flowdesk/display/v1/'+JSON.stringify([companyId,a.preferenceOwner,!!demo]);
  }
  function canExport(){
    if(!scope()||typeof companyProfile==='undefined'||!companyProfile)return false;
    const flag=companyProfile.portable_preferences_export;
    return flag==null||['1','true','on'].includes(String(flag).toLowerCase());
  }
  let cache=null;
  function current(){
    const key=scope();
    if(!key)return null;
    try{
      const raw=localStorage.getItem(key);
      if(!raw)return null;
      if(cache?.key!==key||cache.raw!==raw)cache={key,raw,value:parse(raw)};
      return cache.value;
    }catch{return null;}
  }
  function save(key,value){
    if(!key||key!==scope())throw Error('账号或公司空间已变化，请重新打开工作偏好。');
    const raw=value===null?null:serialize(value);
    try{
      if(raw===null)localStorage.removeItem(key);else localStorage.setItem(key,raw);
    }catch{throw Error('未能保存，请检查当前浏览器的本地存储权限。');}
    cache=null;
  }
  // Preserve report metrics omitted by an older preference. The extra slot
  // can only reorder explicit analysis facts, never synthesize an eighth metric.
  function metricOrder(){
    const order=current()?.metricOrder;
    if(!order)return;
    const internal=order.filter(k=>k!=='valid_cpa').map(k=>({spend:'cost',clicks:'click',impressions:'imp'})[k]||k);
    return internal.some((k,i)=>k!==['cost','imp','click','ctr','deep','cvr','cpa'][i])?internal:undefined;
  }
  function reportOrder(){
    const order=current()?.reportOrder;
    return order?.some((k,i)=>k!==defaults.reportOrder[i])?order:undefined;
  }
  function briefOrder(){
    const order=current()?.metricOrder;
    return order?.some((k,i)=>k!==defaults.metricOrder[i])?order:undefined;
  }
  const factRows=facts=>globalThis.FlowBriefMetrics.ordered(facts,briefOrder());
  function analysisView(a,projected=false){
    const order=briefOrder(),{rows,lead,validCpa}=globalThis.FlowBriefMetrics.select(a,order);
    let state=validCpa,notice='';
    // A brief only contains one metric. Absence here does not prove absence
    // on the receipt. Older servers do not send the availability status.
    if(projected)state=order?.includes('valid_cpa')&&(a.validCpa||(rows.length?'unread':null));
    if(state==='missing'||state==='audit')notice=(state==='audit'?'有效 CPA 仅有审计口径。':'本条分析未提供有效 CPA。')+
      '不能用普通 CPA 判断有效线索成本或线索质量。';
    if(state==='conflict')notice='主口径回传了多个有效 CPA 字段，请核对来源，简报暂不选用。';
    if(state==='unread')notice='简报没有读取全部指标，请打开分析核对有效 CPA。';
    if(state==='partial'){
      const valid=rows.find(f=>globalThis.FlowBriefMetrics.effective(f)&&(!f.aggregation||f.aggregation===a.scope.aggregation));
      const missing=valid?a.arms.filter(x=>!Number.isFinite(valid.values[x.id])).map(x=>x.name).join('、'):'';
      notice='有效 CPA 缺少 '+(missing||'部分组')+' 的数据，不能做完整比较。';
    }
    return {rows,lead,notice};
  }
  function homeParts(parts){
    return (current()?.homeOrder||defaults.homeOrder).map(key=>parts[key]);
  }
  const options={showCoverage:'实验概览默认展开分流与覆盖',showOriginalWithExploration:'缩短日期并排除异常日时，对比默认选整段'};
  const valuesText=(value,key)=>value[key].map(k=>labels[key][k]).join(' → ');
  const button=(action,label,style='outline')=>'<button type="button" class="'+style+'" data-pref-action="'+action+'">'+label+'</button>';
  function preview(value,mode){
    const title={export:'导出预览',import:'导入预览',reset:'恢复默认偏好'}[mode];
    const confirm={export:'下载 JSON',import:'确认导入',reset:'确认恢复默认'}[mode];
    return '<section class="pref-preview" aria-label="'+title+'"><h4>'+title+'</h4>'+
      '<dl>'+Object.keys(names).map(k=>'<dt>'+names[k]+'</dt><dd>'+valuesText(value,k)+'</dd>').join('')+
      '<dt>查看习惯</dt><dd>'+Object.entries(options).map(([k,v])=>v+' · '+(value[k]?'开':'关')).join('<br>')+'</dd></dl>'+
      (mode==='export'?'<details><summary>查看文件内容</summary><pre>'+serialize(value)+'</pre></details>':
        '<p>确认后仅替换当前账号在本公司、本浏览器的工作偏好。已存报告与实验模板保持不变。</p>')+
      '<div class="pref-tools">'+button('cancel','取消')+button('confirm',confirm,'primary')+'</div></section>';
  }
  function editor(value){
    const controls=Object.keys(names).map(key=>{
      const chips=value[key].map((k,i)=>{
        const label=labels[key][k];
        if(k==='project')return '<span>'+label+'</span>';
        return '<button type="button" data-pref-field="'+key+'" data-pref-value="'+k+'" aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" '+
          'aria-label="'+label+'，第 '+(i+1)+' 项，点击置顶" title="置顶 '+label+'">'+label+'</button>';
      }).join('');
      return '<div class="pref-row"><h4>'+names[key]+'</h4><div class="pref-order" role="group" aria-label="'+names[key]+'顺序">'+chips+'</div></div>';
    }).join('');
    const check=(k,label,on)=>'<label><input type="checkbox" data-pref-switch="'+k+'" '+(on?'checked':'')+'>'+label+'</label>';
    return '<div class="pref-orders">'+controls+'</div><div class="pref-checks">'+
      check('valid_cpa','在独立分析中优先核对有效 CPA',value.metricOrder.includes('valid_cpa'))+
      Object.entries(options).map(([k,v])=>check(k,v,value[k])).join('')+'</div>'+
      '<p>实验模板优先。有效 CPA 只取当前公司明确回传的指标，普通 CPA 仍按消耗和深转化计算。</p>';
  }
  if(typeof customElements!=='undefined'&&typeof HTMLElement!=='undefined')customElements.define('flow-preferences',class extends HTMLElement{
    connectedCallback(){
      const key=scope(),session=Symbol();
      this.session=session;
      this.syncAccount=()=>{if(key!==scope())this.connectedCallback();};
      if(!key){this.innerHTML='<p>当前无法识别独立账号，继续使用默认展示。</p>';return;}
      const active=()=>this.isConnected&&this.session===session&&scope()===key;
      let pending=null,serial=0;
      const paint=(message='',error=false)=>{
        if(!active())return;
        const value=current()||defaults;
        this.innerHTML='<header><h3>工作偏好</h3><p>点击标签置顶，或用 Alt + 左右键调整顺序。自动保存在当前浏览器，按账号和公司分开。</p></header>'+
          '<div class="pref-tools">'+(canExport()?button('export','预览并导出'):'<span>本公司未开放偏好导出</span>')+
          button('import','导入偏好')+'<input type="file" accept=".json,application/json" aria-label="选择偏好文件" hidden>'+
          button('reset','恢复默认','pref-reset')+'</div>'+
          '<p class="pref-note" role="'+(error?'alert':'status')+'">'+message+'</p>'+
          (pending?preview(pending.value,pending.mode):editor(value))+
          '<p class="pref-foot">仅迁移显示顺序和查看习惯。公司规则、项目内容、人员、链接和凭据均不随偏好迁移。</p>';
      };
      const commit=value=>{
        try{save(key,value);pending=null;paint(value?'已保存工作偏好':'已恢复默认偏好');}
        catch{paint('未能保存偏好，请检查浏览器存储权限。',true);}
      };
      const move=(target,delta=0)=>{
        const {prefField:field,prefValue:item}=target.dataset;
        const value=current()||defaults,list=[...value[field]];
        const from=list.indexOf(item),min=field==='reportOrder'?1:0,to=delta?from+delta:min;
        if(from<min||to<min||to>=list.length||to===from)return;
        list.splice(from,1);list.splice(to,0,item);
        commit({...value,[field]:list});
        this.querySelector('[data-pref-value="'+item+'"]')?.focus();
      };
      this.onkeydown=e=>{
        if(active()&&e.altKey&&e.target.dataset.prefField&&['ArrowLeft','ArrowRight'].includes(e.key)){
          serial++;e.preventDefault();move(e.target,e.key==='ArrowLeft'?-1:1);
        }
      };
      this.onclick=e=>{
        if(!active())return;
        const target=e.target.closest('button');
        if(!target)return;
        serial++;
        if(target.dataset.prefField)return move(target);
        const mode=target.dataset.prefAction;
        if(mode==='import'){this.querySelector('[type=file]').click();return;}
        if(mode==='confirm'&&pending){
          if(pending.mode==='export'){
            if(!canExport()){pending=null;paint('本公司未开放偏好导出。',true);return;}
            const link=document.createElement('a');
            const url=URL.createObjectURL(new Blob([serialize(pending.value)],{type:'application/json'}));
            link.href=url;link.download='flowdesk-preferences-v1.json';link.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
            pending=null;paint('已生成偏好文件');
          }else commit(pending.mode==='reset'?null:pending.value);
          return;
        }
        if(mode==='reset'||mode==='export'&&canExport())pending={mode,value:mode==='reset'?defaults:current()||defaults};
        else pending=null;
        paint();
        this.querySelector(pending?'[data-pref-action=confirm]':'[data-pref-action=import]')?.focus();
      };
      this.onchange=async e=>{
        if(!active())return;
        const target=e.target,field=target.dataset.prefSwitch;
        const request=++serial;
        if(field){
          const value=current()||defaults;
          if(field==='valid_cpa')commit({...value,metricOrder:target.checked?['valid_cpa',...value.metricOrder]:value.metricOrder.filter(k=>k!=='valid_cpa')});
          else commit({...value,[field]:target.checked});
          this.querySelector('[data-pref-switch="'+field+'"]')?.focus();
          return;
        }
        const file=target.files?.[0];
        if(!file)return;
        pending=null;
        try{
          if(file.size>maxBytes)throw Error();
          const value=parse(await file.text());
          if(request!==serial||!active())return;
          pending={mode:'import',value};paint();
          this.querySelector('[data-pref-action=confirm]').focus();
        }catch{
          if(request===serial&&active())paint('未导入。请选择版本 1、4 KB 以内的偏好 JSON，仅可包含规定的顺序和开关。',true);
        }
      };
      paint();
    }
  });
  return Object.freeze({scope,current,save,parse,serialize,canExport,metricOrder,reportOrder,briefOrder,factRows,analysisView,homeParts});
})();
