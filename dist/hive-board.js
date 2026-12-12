'use strict';

const hiveDemoTables={
  'demo.ad_placement_daily':[['dt','date'],['placement','varchar'],['device','varchar'],['spend','double'],['impressions','bigint']],
  'demo.campaign_daily':[['dt','date'],['campaign','varchar'],['channel','varchar'],['spend','double'],['clicks','bigint'],['conversions','bigint']]
};
const hiveAggNames={sum:'求和',avg:'平均值',min:'最小值',max:'最大值'};
let hiveCatalog=null,hiveResult=null;
function hiveAvailable(){return demoMode||!!workspaceState?.access?.managementRole;}
function hiveDemoKey(){return 'flowdesk-hive-datasets/'+companyId;}
function hiveRegister(def){
  if(!/^hive-[a-f0-9-]{36}$/.test(def.id))return;
  const dims=def.dimensions.map(field=>{const k=def.id+'_'+HiveFields.key(def,field);boardDims[k]=def.labels?.[field]||field;return k;});
  const measures=def.metrics.map(m=>{const k=def.id+'_'+HiveFields.key(def,m.field);boardMeasures[k]=[(def.labels?.[m.field]||m.field)+' · '+hiveAggNames[m.agg],def.units?.[m.field]||''];return k;});
  boardDatasets[def.id]={name:def.name,dims:['date',...dims],measures,metric:measures[0],hive:def};
}
async function hiveRequest(body){
  const res=await fetch('/api/hive-board?company='+encodeURIComponent(companyId),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'}:{cache:'no-store'});
  const result=await res.json();
  if(!res.ok)throw Object.assign(Error(result.error||'Hive 请求失败'),{code:result.code});
  return result;
}
function ensureHiveCatalog(){
  if(!hiveAvailable()||hiveCatalog)return;
  const state=hiveCatalog={loading:true,configured:false,schemas:[]};
  if(demoMode){
    try{for(const def of JSON.parse(localStorage.getItem(hiveDemoKey())||'[]'))hiveRegister(def);state.configured=true;}
    catch{state.error='无法读取当前浏览器保存的数据集';}
    state.loading=false;return;
  }
  hiveRequest().then(data=>{
    for(const def of data.datasets)hiveRegister(def);
    Object.assign(state,{configured:data.configured,schemas:data.schemas});
  }).catch(e=>state.error=e.message).finally(()=>{state.loading=false;if(view.nav==='数据看板')renderDataBoard();else if(view.nav==='数据管理'){refreshHiveManager();showHiveConnection();}});
}
function hiveDemoRows(def,period){
  const rows=[];
  for(let d=period.start;d<=period.end;d=revDay(d,1)){
    for(let i=0;i<2;i++){
      const vals={placement:['信息流','详情页'][i],device:['iOS','Android'][i],campaign:['品牌推广','应用推广'][i],channel:['推荐','搜索'][i]};
      const n=Number(d.slice(-2))+i+2;
      Object.assign(vals,{spend:n*(def.table==='demo.campaign_daily'?38:35),impressions:n*520,clicks:n*13,conversions:n*2});
      const dims=def.dimensions.map(k=>String(vals[k]));
      rows.push({date:d,dims,metrics:def.metrics.map(m=>[vals[m.field],1])});
    }
  }
  return rows;
}
const historyReads=new Map();
function resetHiveReads(){historyReads.clear();hiveResult=null;}
function orderedHiveRows(spec,data){
  const def=spec.hive;
  const order=(fields,ids)=>{
    const indices=fields.map(field=>ids?.indexOf(HiveFields.key(def,field))??-1);
    if(!Array.isArray(ids)||ids.length!==fields.length||indices.includes(-1))
      throw Object.assign(Error('数据集字段已变更，请重新加载。'),{code:'DATASET_CHANGED'});
    return indices;
  };
  if(data.revision!==(def.revision||0))throw Object.assign(Error('数据集版本不一致，请重新加载。'),{code:'DATASET_CHANGED'});
  const dims=order(def.dimensions,data.dimensions),metrics=order(def.metrics.map(m=>m.field),data.metrics);
  return data.rows.map(r=>{
    if(r.dims?.length!==dims.length||r.metrics?.length!==metrics.length)throw Error('数据列不完整，已停止展示。');
    return {date:r.date,dims:dims.map(i=>r.dims[i]),metrics:metrics.map(i=>r.metrics[i])};
  });
}
async function reloadHiveDataset(button){
  const company=companyId,id=dataBoard.dataset,prior=boardDatasets[id];
  button.disabled=true;
  try{
    const def=(await hiveRequest()).datasets.find(v=>v.id===id);
    if(company!==companyId||dataBoard.dataset!==id||boardDatasets[id]!==prior||view.nav!=='数据看板')return;
    if(!def)throw Error('当前空间已找不到此数据集。');
    hiveRegister(def);resetHiveReads();boardSessions.delete(id);
    boardPast.length=0;boardFuture.length=0;
    const spec=boardDatasets[id],missing=hiveMissingFields(dataBoard,spec);
    if(missing.length){
      renderDataBoard();
      reviewHiveFields({id:openedBoardView,name:spec.name,query:boardSnapshot(dataBoard),live:true},spec,missing);
      return;
    }
    if(hiveMissingFields(explorerDraft,spec).length)Object.assign(explorerDraft,boardSnapshot(dataBoard));
    renderDataBoard();toast('字段已更新，已保留可用的看板配置');
  }catch(e){if(company===companyId)toast(e.message);}
  finally{button.disabled=false;}
}
function hiveSource(q,period=boardPeriod(q,revDay(reportToday(),-1))){

  const spec=boardDatasets[q.dataset];
  if(typeof hiveMissingFields==='function'&&hiveMissingFields(q,spec).length)
    return {records:[],error:'数据集中有字段已移除，请核对看板配置。',stale:true};
  const ops=Object.fromEntries(spec.hive.metrics.flatMap((m,i)=>q.metricAgg?.[spec.measures[i]]?[[m.field,q.metricAgg[spec.measures[i]]]]:[]));
  const key=JSON.stringify([companyId,q.dataset,spec.hive.revision,ops,period.start,period.end]);
  const historical=arguments.length>1;
  if(historical&&historyReads.has(key))return historyReads.get(key);
  if(historical||hiveResult?.key!==key){
    const state={key,records:[],loading:true};
    if(historical){historyReads.set(key,state);if(historyReads.size>8)historyReads.delete(historyReads.keys().next().value);}
    else hiveResult=state;
    const normalize=raw=>raw.map(r=>{
      const row={date:r.date,parts:r.metrics};
      spec.dims.slice(1).forEach((k,i)=>row[k]=r.dims[i]);
      return row;
    });
    if(period.days>366){state.error='Hive 查询最多支持 366 天，请缩短日期范围。';state.loading=false;}
    else if(demoMode){state.records=normalize(hiveDemoRows(spec.hive,period));state.loading=false;}
    else hiveRequest({action:'read',id:q.dataset,revision:spec.hive.revision||0,ops,start:period.start,end:period.end})
      .then(data=>state.records=normalize(orderedHiveRows(spec,data)))
      .catch(e=>{state.error=e.message;state.stale=e.code==='DATASET_CHANGED';}).finally(()=>{
        state.loading=false;
        if((historical?historyReads.get(key)===state:hiveResult===state)&&view.nav==='数据看板'&&dataBoard.dataset===q.dataset)renderDataBoard();
      });
    return state;
  }
  return hiveResult;
}
function hiveValues(spec,rows,overrides={}){
  const out={};
  spec.hive.metrics.forEach((m,i)=>{
    const agg=overrides?.[spec.measures[i]]||m.agg;
    let value=null,count=0;
    for(const row of rows){
      const [n,size]=row.parts[i];if(n==null||!size)continue;
      value=value===null?n:agg==='min'?Math.min(value,n):agg==='max'?Math.max(value,n):value+n;
      count+=size;
    }
    out[spec.measures[i]]=agg==='count'?count:agg==='avg'&&count?value/count:value;
  });
  return out;
}
function hiveDetails(group,spec){
  return '<div class="board-raw"><h3>按日和维度汇总的来源明细</h3>'+monitorTable([...spec.dims.map(k=>boardDims[k]),...spec.measures.map(k=>metricPresentation(dataBoard,k,false)[0])],group.records.map(r=>{
    const values=hiveValues(spec,[r],dataBoard.metricAgg);return [...spec.dims.map(k=>r[k]),...spec.measures.map(k=>groupNumber(values[k]))];
  }))+'</div>';
}
function openHiveDataset(existing=null){
  if(!hiveAvailable())return;
  if(hiveCatalog?.error)hiveCatalog=null;
  ensureHiveCatalog();
  const table=demoMode?'<select name="table">'+Object.keys(hiveDemoTables).map(k=>'<option>'+k+'</option>').join('')+'</select>':'<input name="table" required placeholder="例如 ads.placement_daily" maxlength="129">';
  openDialog(dhead(existing?'编辑数据集':'添加 Hive 表')+'<form id="hive-board-form"><div class="dbody"><p class="as-hint">'+
    (demoMode?'演练使用模拟表，数据集配置保存在当前浏览器。':hiveCatalog?.configured?'已连接 Trino · 可用库 '+esc(hiveCatalog.schemas.join('、')):'请先在服务器为当前公司配置 Trino 的 Hive 连接。')+
    '</p><label class="field">Hive 表'+table+'</label><button type="button" class="outline" data-hive-schema>读取字段</button><div data-hive-fields></div><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary" disabled>保存数据集</button></div></form>');
  if(existing){
    const form=dialog.querySelector('form');
    form.dataset.editId=existing.id;form.dataset.revision=existing.revision||0;
    form.elements.table.value=existing.table;form.elements.table.disabled=true;
    form.querySelector('[data-hive-schema]').click();
  }
}
function hiveColumnEditor(fields,table){
  const options=fields.filter(f=>!demoMode||f.name==='dt').map(f=>'<option value="'+esc(f.name)+'">'+esc(f.name)+'</option>').join('');
  const columns=fields.map(f=>'<tr><th>'+esc(f.name)+'</th><td>'+esc(f.type)+'</td><td><select aria-label="'+esc(f.name)+' 的用途" data-hive-column="'+esc(f.name)+'"><option value="">不使用</option><option value="dim">维度</option>'+
    (f.numeric?Object.entries(hiveAggNames).map(([k,v])=>'<option value="'+k+'">指标 · '+v+'</option>').join(''):'')+'</select></td><td><input aria-label="'+esc(f.name)+' 显示名" data-hive-label maxlength="60" placeholder="'+esc(f.name)+'"></td><td><input aria-label="'+esc(f.name)+' 单位" data-hive-unit maxlength="16" placeholder="如 元"></td></tr>').join('');
  return '<label class="field">数据集名称<input required maxlength="60" name="datasetName" value="'+esc(table)+'"></label><div class="formgrid"><label class="field">统计日期列<select name="dayColumn">'+options+'</select></label>'+
    '<label class="field">日期格式<select name="dateFormat" '+(demoMode?'disabled':'')+'><option value="iso">YYYY-MM-DD</option><option value="compact">YYYYMMDD</option></select></label></div>'+
    '<div class="monitor-scroll"><table><thead><tr><th>字段</th><th>类型</th><th>看板用途</th><th>显示名</th><th>单位</th></tr></thead><tbody>'+columns+'</tbody></table></div>';
}
function hiveDateField(form){
  for(const el of form.querySelectorAll('[data-hive-column]')){
    el.disabled=el.dataset.hiveColumn===form.elements.dayColumn.value;
    if(el.disabled)el.value='';
    const tr=el.closest?.('tr');
    if(tr){
      tr.querySelector('[data-hive-label]').disabled=!el.value;
      tr.querySelector('[data-hive-unit]').disabled=!el.value||el.value==='dim';
    }
  }
}
document.addEventListener('change',e=>{
  const form=e.target.form;if(form?.id!=='hive-board-form')return;
  const preview=form.querySelector('[data-table-replacement]');
  if(preview&&!preview.contains(e.target)){preview.remove();form.querySelector('[type=submit]').textContent='保存数据集';}
  if(e.target.name==='dayColumn'||e.target.hasAttribute('data-hive-column'))hiveDateField(form);
});
document.addEventListener('input',e=>{
  const form=e.target.form;if(form?.id!=='hive-board-form'||e.target.name!=='table')return;
  form.dataset.loaded='';form.querySelector('[data-hive-fields]').innerHTML='';form.querySelector('[type=submit]').disabled=true;
});
document.addEventListener('click',async e=>{
  const edit=e.target.closest('[data-edit-hive]');
  if(edit){const spec=boardDatasets[edit.dataset.editHive||dataBoard.dataset];if(spec?.hive)openHiveDataset(spec.hive);return;}
  if(e.target.closest('[data-add-hive]')){openHiveDataset();return;}
  const reload=e.target.closest('[data-hive-reload]');
  if(reload){reloadHiveDataset(reload);return;}
  if(e.target.closest('[data-hive-retry]')){resetHiveReads();renderDataBoard();return;}
  const button=e.target.closest('[data-hive-schema]');if(!button)return;
  const form=button.form,table=form.elements.table.value.trim(),error=form.querySelector('[role=alert]');
  error.textContent='';button.disabled=true;form.querySelector('[type=submit]').disabled=true;
  try{
    const fields=demoMode?hiveDemoTables[table].map(([name,type])=>({name,type,numeric:['bigint','double'].includes(type)})):(await hiveRequest({action:'schema',table})).fields;
    if(!form.isConnected||table!==form.elements.table.value.trim())return;
    if(!fields.length)throw Error('表中没有可用字段');
    form.querySelector('[data-hive-fields]').innerHTML=hiveColumnEditor(fields,table);
    const date=fields.find(f=>f.type==='date')||fields.find(f=>['dt','date','ds'].includes(f.name));
    if(date)form.elements.dayColumn.value=date.name;
    const def=boardDatasets[form.dataset.editId]?.hive;
    if(def){
      form.elements.datasetName.value=def.name;form.elements.dayColumn.value=def.date;form.elements.dateFormat.value=def.format;
      for(const el of form.querySelectorAll('[data-hive-column]')){
        const field=el.dataset.hiveColumn,tr=el.closest('tr');
        el.value=def.dimensions.includes(field)?'dim':def.metrics.find(m=>m.field===field)?.agg||'';
        tr.querySelector('[data-hive-label]').value=def.labels?.[field]||'';
        tr.querySelector('[data-hive-unit]').value=def.units?.[field]||'';
      }
    }
    hiveDateField(form);form.dataset.loaded=table;form.querySelector('[type=submit]').disabled=false;
  }catch(e){error.textContent=e.message;}finally{button.disabled=false;}
});
function hiveReplacementPreview(form,old,def,impacted){
  const key=JSON.stringify([old.id,old.revision,def]);
  const existing=form.querySelector('[data-table-replacement]');
  if(existing?.dataset.key===key)return true;
  existing?.remove();
  const box=document.createElement('section');
  box.dataset.tableReplacement='';box.dataset.key=key;
  const metrics=old.metrics.filter(m=>def.metrics.some(n=>n.field===m.field&&n.agg===m.agg));
  box.innerHTML='<h3>核对底表替换</h3><p>'+esc(old.table)+' → '+esc(def.table)+'</p><p>关联看板 · '+esc(impacted.map(v=>v.name).join('、')||'暂无')+'</p>'+
    (metrics.length?'<label>对账日期 <input type="date" data-compare-day value="'+revDay(reportToday(),-1)+'"></label> <label>指标 <select data-compare-field>'+metrics.map(m=>'<option value="'+esc(m.field)+'">'+esc(m.field+' · '+hiveAggNames[m.agg])+'</option>').join('')+'</select></label> <button type="button" class="outline" data-compare-run>对比数值</button>':'<p>两表暂无同字段、同聚合口径的指标。</p>')+
    '<p role="status"></p>';
  form.querySelector('[role=alert]').before(box);
  form.querySelector('[type=submit]').textContent='确认保存底表替换';
  const compare=box.querySelector('[data-compare-run]'),status=box.querySelector('[role=status]');
  let seq=0;
  box.onchange=()=>{seq++;status.textContent='';if(compare)compare.disabled=false;};
  if(compare)compare.onclick=async()=>{
    const day=box.querySelector('[data-compare-day]').value,field=box.querySelector('[data-compare-field]').value;
    if(!day){status.textContent='请先选择日期';return;}
    const request=++seq;
    compare.disabled=true;status.textContent='正在读取两张表…';
    try{
      const metric=metrics.find(m=>m.field===field);
      const demoValue=definition=>{
        const parts=hiveDemoRows({...definition,dimensions:[],metrics:[metric]},{start:day,end:day}).map(r=>r.metrics[0][0]).filter(Number.isFinite);
        if(!parts.length)return null;
        const sum=parts.reduce((a,b)=>a+b,0);
        return {sum,avg:sum/parts.length,min:Math.min(...parts),max:Math.max(...parts)}[metric.agg];
      };
      const result=demoMode?{before:demoValue(old),after:demoValue(def)}:await hiveRequest({action:'compare',id:old.id,revision:old.revision||0,day,field,definition:def});
      const fmt=n=>n==null?'无数据':n.toLocaleString('zh-CN',{maximumFractionDigits:6});
      if(request===seq)status.textContent=[day,field,'原表 '+fmt(result.before),'新表 '+fmt(result.after),'差值 '+fmt(result.before==null||result.after==null?null:result.after-result.before)].join(' · ');
    }catch(e){if(request===seq)status.textContent=e.message;}
    finally{if(request===seq)compare.disabled=false;}
  };
  box.scrollIntoView?.({block:'nearest'});compare?.focus();return false;
}
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='hive-board-form')return;
  e.preventDefault();const f=form.elements,button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  if(button.disabled)return;
  button.disabled=true;
  try{
    if(form.dataset.loaded!==f.table.value.trim())throw Error('请重新读取字段');
    const def={name:f.datasetName.value.trim(),table:form.dataset.loaded,date:f.dayColumn.value,format:f.dateFormat.value,dimensions:[],metrics:[],labels:{},units:{}};
    for(const sel of form.querySelectorAll('[data-hive-column]')){
      const tr=sel.closest?.('tr'),field=sel.dataset.hiveColumn;
      if(tr&&sel.value){
        def.labels[field]=tr.querySelector('[data-hive-label]').value.trim();
        if(sel.value!=='dim')def.units[field]=tr.querySelector('[data-hive-unit]').value.trim();
      }
      if(sel.value==='dim')def.dimensions.push(sel.dataset.hiveColumn);
      else if(sel.value)def.metrics.push({field:sel.dataset.hiveColumn,agg:sel.value});
    }
    if(!def.name||!def.metrics.length||def.metrics.length>12||def.dimensions.length>10)throw Error('请填写名称，选择 1–12 个指标和最多 10 个维度');
    const id=form.dataset.editId,old=boardDatasets[id]?.hive;
    const next=HiveFields.decorate(def,def,old);
    if(old){
      const changed=[...old.dimensions.filter(k=>!def.dimensions.includes(k)),...old.metrics.filter(m=>!def.metrics.some(n=>n.field===m.field&&n.agg===m.agg&&(def.units?.[m.field]||'')===(old.units?.[m.field]||''))).map(m=>m.field)]
        .map(k=>id+'_'+HiveFields.key(old,k));
      const impacted=databaseRecords('boardViews').filter(v=>v.query.dataset===id&&(def.table!==old.table||def.date!==old.date||def.format!==old.format||
        [...v.query.dimensions,...v.query.metrics,...v.query.filters].some(k=>changed.includes(k))));
      if(def.table!==old.table){if(!hiveReplacementPreview(form,old,def,impacted))return;}
      else if(impacted.length&&!window.confirm('以下看板使用了变更的字段或统计口径：'+impacted.map(v=>v.name).join('、')+'。继续保存？'))return;
    }
    let saved;
    if(demoMode){
      const all=JSON.parse(localStorage.getItem(hiveDemoKey())||'[]');
      if(all.some(s=>s.name===def.name&&s.id!==id))throw Error('已有同名数据集');
      const stored=all.find(s=>s.id===id);
      if(id&&(!stored||(stored.revision||0)!==Number(form.dataset.revision)))throw Error('数据集已更新，请刷新后重试');
      saved={...next,id:id||'hive-'+(crypto.randomUUID?.()||activityUuid()),revision:(stored?.revision||0)+1};
      localStorage.setItem(hiveDemoKey(),JSON.stringify([...all.filter(d=>d.id!==id),saved]));
    }else saved=await hiveRequest({action:id?'update':'create',id,revision:Number(form.dataset.revision||0),...def});
    hiveRegister(saved);hiveResult=null;historyReads.clear();boardSessions.delete(saved.id);dialog.close();
    if(view.nav==='数据管理'){
      if(id===dataBoard.dataset)selectBoardDataset(id,true);
      refreshHiveManager();
    }else selectBoardDataset(saved.id,!!id);
    toast(id?'数据集已更新':'数据集已添加');
  }catch(e){error.textContent=e.message;}finally{button.disabled=false;}
});
async function exportHiveDefinitions(){
  if(!hiveAvailable())return [];
  const defs=demoMode?JSON.parse(localStorage.getItem(hiveDemoKey())||'[]'):(await hiveRequest()).datasets;
  return defs.map(HiveFields.portable);
}
async function restoreHiveDefinitions(defs){
  if(!hiveAvailable())throw Error('当前账号没有维护数据集的权限');
  let restored;
  if(demoMode){
    const all=JSON.parse(localStorage.getItem(hiveDemoKey())||'[]');
    for(const def of defs){
      const schema=hiveDemoTables[def.table];
      if(!schema||def.date!=='dt'||def.format!=='iso'||!def.dimensions.every(k=>schema.some(([name])=>name===k))||
        !def.metrics.every(m=>schema.some(([name,type])=>name===m.field&&['bigint','double'].includes(type))))throw Error('目标模拟表的字段与数据集不匹配：'+def.name);
      const old=all.find(s=>s.id===def.id||s.name===def.name);
      if(old&&!HiveFields.equivalent(old,def))throw Error('已有不同配置的同名或同编号数据集：'+def.name);
      if(!old)all.push(def);
    }
    localStorage.setItem(hiveDemoKey(),JSON.stringify(all));restored=defs;
  }else restored=(await hiveRequest({action:'restore',datasets:defs})).datasets;
  restored.forEach(hiveRegister);resetHiveReads();
}
function openHiveImport(definitions,records){
  if(!Array.isArray(definitions)||definitions.length>100)throw Error('Hive 备份格式无效，每批最多支持 100 个数据集');
  const defs=definitions.map(HiveFields.portable);
  openDialog(dhead('确认目标 Hive 表')+'<form id="hive-import"><div class="dbody"><p>使用当前公司已配置的连接。请核对目标库和表，原看板继续使用相同的数据集编号。</p>'+
    defs.map(d=>'<label class="field">'+esc(d.name)+'<input required maxlength="129" name="targetTable" value="'+esc(d.table)+'"></label>').join('')+
    '<p role="alert" class="exp-error"></p></div><div class="actions"><button type="button" data-close class="outline">取消</button><button class="primary">导入数据与配置</button></div></form>');
  const form=dialog.querySelector('#hive-import');
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('.primary');if(submit.disabled)return;
    submit.disabled=true;
    const inputs=form.querySelectorAll('[name=targetTable]');
    try{
      const mapped=defs.map((d,i)=>HiveFields.portable({...d,table:inputs[i].value.trim()}));
      await mergeBackup(records,()=>restoreHiveDefinitions(mapped));
      dialog.close();
    }catch(e){form.querySelector('[role=alert]').textContent=e.message;}finally{submit.disabled=false;}
  };
}

function refreshHiveManager(){
  const host=document.querySelector('#hive-manager');
  if(!host||!hiveAvailable())return;
  ensureHiveCatalog();
  renderDatasetDirectory(host);
}
