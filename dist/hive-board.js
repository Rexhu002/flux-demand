'use strict';

const hiveDemoTables={
  'demo.ad_placement_daily':[['dt','date'],['placement','varchar'],['device','varchar'],['spend','double'],['impressions','bigint']],
  'demo.campaign_daily':[['dt','date'],['campaign','varchar'],['channel','varchar'],['clicks','bigint'],['conversions','bigint']]
};
const hiveAggNames={sum:'求和',avg:'平均值',min:'最小值',max:'最大值'};
let hiveCatalog=null,hiveResult=null;
function hiveAvailable(){return demoMode||!!workspaceState?.access?.managementRole;}
function hiveDemoKey(){return 'flowdesk-hive-datasets/'+companyId;}
function hiveRegister(def){
  if(!/^hive-[a-f0-9-]{36}$/.test(def.id))return;
  const dims=def.dimensions.map((field,i)=>{const k=def.id+'_d'+i;boardDims[k]=field;return k;});
  const measures=def.metrics.map((m,i)=>{const k=def.id+'_m'+i;boardMeasures[k]=[m.field+' · '+hiveAggNames[m.agg],''];return k;});
  boardDatasets[def.id]={name:def.name,dims:['date',...dims],measures,metric:measures[0],hive:def};
}
async function hiveRequest(body){
  const res=await fetch('/api/hive-board?company='+encodeURIComponent(companyId),body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store'}:{cache:'no-store'});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'Hive 请求失败');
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
  }).catch(e=>state.error=e.message).finally(()=>{state.loading=false;if(view.nav==='数据看板')renderDataBoard();});
}
function hiveDemoRows(def,period){
  const rows=[];
  for(let d=period.start;d<=period.end;d=revDay(d,1)){
    for(let i=0;i<2;i++){
      const vals={placement:['信息流','详情页'][i],device:['iOS','Android'][i],campaign:['品牌推广','应用推广'][i],channel:['推荐','搜索'][i]};
      const n=Number(d.slice(-2))+i+2;
      Object.assign(vals,{spend:n*35,impressions:n*520,clicks:n*13,conversions:n*2});
      const dims=def.dimensions.map(k=>String(vals[k]));
      rows.push({date:d,dims,metrics:def.metrics.map(m=>[vals[m.field],1])});
    }
  }
  return rows;
}
function hiveSource(q){
  const spec=boardDatasets[q.dataset],period=boardPeriod(q,revDay(reportToday(),-1)),key=JSON.stringify([companyId,q.dataset,period.start,period.end]);
  if(hiveResult?.key!==key){
    const state=hiveResult={key,records:[],loading:true};
    const normalize=raw=>raw.map(r=>{
      const row={date:r.date,parts:r.metrics};
      spec.dims.slice(1).forEach((k,i)=>row[k]=r.dims[i]);
      return row;
    });
    if(period.days>366){state.error='Hive 查询最多支持 366 天，请缩短日期范围。';state.loading=false;}
    else if(demoMode){state.records=normalize(hiveDemoRows(spec.hive,period));state.loading=false;}
    else hiveRequest({action:'read',id:q.dataset,start:period.start,end:period.end}).then(data=>state.records=normalize(data.rows))
      .catch(e=>state.error=e.message).finally(()=>{
        state.loading=false;
        if(hiveResult===state&&view.nav==='数据看板'&&dataBoard.dataset===q.dataset)renderDataBoard();
      });
  }
  return hiveResult;
}
function hiveValues(spec,rows){
  const out={};
  spec.hive.metrics.forEach((m,i)=>{
    let value=null,count=0;
    for(const row of rows){
      const [n,size]=row.parts[i];if(n==null||!size)continue;
      value=value===null?n:m.agg==='min'?Math.min(value,n):m.agg==='max'?Math.max(value,n):value+n;
      count+=size;
    }
    out[spec.measures[i]]=m.agg==='avg'&&count?value/count:value;
  });
  return out;
}
function hiveDetails(group,spec){
  return '<div class="board-raw"><h3>按日和维度汇总的来源明细</h3>'+monitorTable([...spec.dims.map(k=>boardDims[k]),...spec.measures.map(k=>boardMeasures[k][0])],group.records.map(r=>{
    const values=hiveValues(spec,[r]);return [...spec.dims.map(k=>r[k]),...spec.measures.map(k=>groupNumber(values[k]))];
  }))+'</div>';
}
function openHiveDataset(){
  if(!hiveAvailable())return;
  if(hiveCatalog?.error)hiveCatalog=null;
  ensureHiveCatalog();
  const table=demoMode?'<select name="table">'+Object.keys(hiveDemoTables).map(k=>'<option>'+k+'</option>').join('')+'</select>':'<input name="table" required placeholder="例如 ads.placement_daily" maxlength="129">';
  openDialog(dhead('添加 Hive 表')+'<form id="hive-board-form"><div class="dbody"><p class="as-hint">'+
    (demoMode?'演练使用模拟表，数据集配置保存在当前浏览器。':hiveCatalog?.configured?'已连接 Trino · 可用库 '+esc(hiveCatalog.schemas.join('、')):'请先在服务器为当前公司配置 Trino 的 Hive 连接。')+
    '</p><label class="field">Hive 表'+table+'</label><button type="button" class="outline" data-hive-schema>读取字段</button><div data-hive-fields></div><p class="exp-error" role="alert"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>取消</button><button type="submit" class="primary" disabled>保存并打开看板</button></div></form>');
}
function hiveColumnEditor(fields,table){
  const options=fields.filter(f=>!demoMode||f.name==='dt').map(f=>'<option value="'+esc(f.name)+'">'+esc(f.name)+'</option>').join('');
  const columns=fields.map(f=>'<tr><th>'+esc(f.name)+'</th><td>'+esc(f.type)+'</td><td><select aria-label="'+esc(f.name)+' 的用途" data-hive-column="'+esc(f.name)+'"><option value="">不使用</option><option value="dim">维度</option>'+
    (f.numeric?Object.entries(hiveAggNames).map(([k,v])=>'<option value="'+k+'">指标 · '+v+'</option>').join(''):'')+'</select></td></tr>').join('');
  return '<label class="field">数据集名称<input required maxlength="60" name="datasetName" value="'+esc(table)+'"></label><div class="formgrid"><label class="field">统计日期列<select name="dayColumn">'+options+'</select></label>'+
    '<label class="field">日期格式<select name="dateFormat" '+(demoMode?'disabled':'')+'><option value="iso">YYYY-MM-DD</option><option value="compact">YYYYMMDD</option></select></label></div>'+
    '<table><thead><tr><th>字段</th><th>类型</th><th>看板用途</th></tr></thead><tbody>'+columns+'</tbody></table>';
}
function hiveDateField(form){
  for(const el of form.querySelectorAll('[data-hive-column]')){
    el.disabled=el.dataset.hiveColumn===form.elements.dayColumn.value;
    if(el.disabled)el.value='';
  }
}
document.addEventListener('change',e=>{
  const form=e.target.form;if(form?.id!=='hive-board-form')return;
  if(e.target.name==='dayColumn')hiveDateField(form);
});
document.addEventListener('input',e=>{
  const form=e.target.form;if(form?.id!=='hive-board-form'||e.target.name!=='table')return;
  form.dataset.loaded='';form.querySelector('[data-hive-fields]').innerHTML='';form.querySelector('[type=submit]').disabled=true;
});
document.addEventListener('click',async e=>{
  if(e.target.closest('[data-add-hive]')){openHiveDataset();return;}
  if(e.target.closest('[data-hive-retry]')){hiveResult=null;renderDataBoard();return;}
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
    hiveDateField(form);form.dataset.loaded=table;form.querySelector('[type=submit]').disabled=false;
  }catch(e){error.textContent=e.message;}finally{button.disabled=false;}
});
document.addEventListener('submit',async e=>{
  const form=e.target;if(form.id!=='hive-board-form')return;
  e.preventDefault();const f=form.elements,button=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]');
  if(button.disabled)return;
  button.disabled=true;
  try{
    if(form.dataset.loaded!==f.table.value.trim())throw Error('请重新读取字段');
    const def={name:f.datasetName.value.trim(),table:form.dataset.loaded,date:f.dayColumn.value,format:f.dateFormat.value,dimensions:[],metrics:[]};
    for(const sel of form.querySelectorAll('[data-hive-column]')){
      if(sel.value==='dim')def.dimensions.push(sel.dataset.hiveColumn);
      else if(sel.value)def.metrics.push({field:sel.dataset.hiveColumn,agg:sel.value});
    }
    if(!def.name||!def.metrics.length||def.metrics.length>12||def.dimensions.length>10)throw Error('请填写名称，选择 1–12 个指标和最多 10 个维度');
    let saved;
    if(demoMode){
      const all=JSON.parse(localStorage.getItem(hiveDemoKey())||'[]');
      if(all.some(s=>s.name===def.name))throw Error('已有同名数据集');
      saved={...def,id:'hive-'+crypto.randomUUID()};localStorage.setItem(hiveDemoKey(),JSON.stringify([...all,saved]));
    }else saved=await hiveRequest({action:'create',...def});
    hiveRegister(saved);dialog.close();selectBoardDataset(saved.id);toast('数据集已添加');
  }catch(e){error.textContent=e.message;}finally{button.disabled=false;}
});
