'use strict';

const explorerTypes={auto:'自动',line:'折线图',area:'面积图',bar:'柱状图',horizontal:'条形图',table:'明细表'};
function boardSnapshot(q){return {dataset:'revenue',...q,criteria:{...q.criteria},dimensions:[...q.dimensions],metrics:[...q.metrics],filters:[...q.filters]};}
const explorerDraft=boardSnapshot(dataBoard);
let boardFromMockMonitor=false;
function boardSource(){
  if(boardDatasets[dataBoard.dataset]?.hive)return hiveSource(dataBoard);
  if(dataBoard.dataset!=='revenue')return {records:boardDatasetRecords(dataBoard.dataset,rows,revDay(reportToday(),-1)),demo:demoMode};
  return boardFromMockMonitor?{records:demoRevenue(revDay(reportToday(),-1)),mock:true,demo:true}:revenueSource();
}
function boardSourceKind(){return dataBoard.dataset==='revenue'&&boardFromMockMonitor?'monitorSample':demoMode?'hiveDemo':'workspace';}
const explorerUi={auto:false,search:'',message:''};
let draggingBoardField='';
const boardPast=[],boardFuture=[];
function boardHistory(undo){
  const from=undo?boardPast:boardFuture,to=undo?boardFuture:boardPast;
  if(!from.length)return;
  to.push(boardSnapshot(explorerDraft));Object.assign(explorerDraft,from.pop());
  explorerUi.message='';refreshExplorer();
}
function boardSaveLabel(mode){
  if(mode==='update')return boardChanged()?'查询并更新当前配置':'更新当前配置';
  return boardChanged()?(openedBoardView?'查询并另存为':'查询并保存配置'):(openedBoardView?'另存为':'保存配置');
}
function refreshExplorer(){
  const scroll=document.querySelector('.board-shortcuts')?.scrollLeft||0;
  if(explorerUi.auto && runBoardQuery()){renderDataBoard();return;}
  const pending=document.querySelector('.board-pending');
  if(pending)pending.hidden=!boardChanged();
  for(const button of document.querySelectorAll('[data-save-board]'))button.textContent=boardSaveLabel(button.dataset.saveBoard);
  const latest=revDay(reportToday(),-1),parts=explorerMarkup(boardSource().records,latest);
  for(const [selector,markup] of [['.saved-board-bar',savedBoardChoices()],['.explore-library',parts.library],['.explore-config',parts.config],['.explore-builder',parts.query],['.board-scope',parts.scope]]){
    const node=document.querySelector(selector);if(node)node.outerHTML=markup;
  }
  const strip=document.querySelector('.board-shortcuts');if(strip)strip.scrollLeft=scroll;
}
function boardReady(q){return q.dimensions.length>0 && q.metrics.length>0;}
function boardChanged(){
  return Object.keys(explorerDraft).some(k=>k!=='selected'&&JSON.stringify(explorerDraft[k])!==JSON.stringify(dataBoard[k]));
}
function runBoardQuery(){
  if(!boardReady(explorerDraft))return false;
  Object.assign(dataBoard,boardSnapshot(explorerDraft),{selected:null});
  return true;
}
function editBoard(change){
  if(Object.keys(change).every(k=>JSON.stringify(change[k])===JSON.stringify(explorerDraft[k])))return;
  boardPast.push(boardSnapshot(explorerDraft));if(boardPast.length>40)boardPast.shift();boardFuture.length=0;
  Object.assign(explorerDraft,change);
  if(!explorerDraft.metrics.includes(explorerDraft.rankMetric))explorerDraft.rankMetric=explorerDraft.metrics[0]||'';
  refreshExplorer();
}
function boardFieldName(k){return boardDims[k]||boardMeasures[k]?.[0]||'';}
function canPlaceBoardField(k,slot){
  return slot==='metric'?boardDatasets[explorerDraft.dataset].measures.includes(k):['dimension','filter'].includes(slot)&&boardDatasets[explorerDraft.dataset].dims.includes(k);
}
function placeBoardField(k,slot){
  if(!canPlaceBoardField(k,slot))return false;
  explorerUi.message='';
  if(slot==='filter'){
    if(k!=='date'&&!explorerDraft.filters.includes(k))editBoard({filters:[...explorerDraft.filters,k]});
    const trigger=document.querySelector('#board-filter-'+k);
    if(trigger){trigger.closest('details').open=true;trigger.focus();}
  }else{
    const list=slot==='metric'?'metrics':'dimensions';
    if(!explorerDraft[list].includes(k))editBoard({[list]:[...explorerDraft[list],k]});
  }
  return true;
}
function clearBoardField(k,slot){
  if(slot!=='filter'){
    const list=slot==='metric'?'metrics':'dimensions';
    editBoard({[list]:explorerDraft[list].filter(field=>field!==k)});return;
  }
  const change={filters:explorerDraft.filters.filter(f=>f!==k)};
  if(explorerDraft.dataset==='revenue')change[k]='';
  else change.criteria={...explorerDraft.criteria,[k]:''};
  editBoard(change);
}
function boardFields(group,keys){
  return '<section><h3>'+group+'</h3>'+keys.map(k=>{
    const dimension=Object.hasOwn(boardDims,k),name=boardFieldName(k);
    return '<div class="explore-field" data-search-name="'+esc(name.toLowerCase())+'"'+(name.toLowerCase().includes(explorerUi.search.trim().toLowerCase())?'':' hidden')+'>'+
      '<button type="button" draggable="true" data-board-field="'+k+'" title="拖入配置区，或点击用作'+(dimension?'维度':'指标')+'"><span aria-hidden="true">'+(dimension?'▦':'#')+'</span>'+esc(name)+'</button>'+
      (dimension?'<button class="field-filter" data-add-filter="'+k+'" title="用作筛选" aria-label="按'+esc(name)+'筛选">＋</button>':'')+'</div>';
  }).join('')+'</section>';
}
function boardChip(key,slot,index=0){
  const move=index>0?'<button data-board-earlier="'+slot+'" data-key="'+key+'" aria-label="前移'+esc(boardFieldName(key))+'" title="前移">‹</button>':'';
  return '<span class="explore-chip '+slot+'">'+esc(boardFieldName(key))+move+'<button data-clear-board="'+slot+'" data-key="'+key+'" aria-label="移除'+esc(boardFieldName(key))+'">×</button></span>';
}
function boardFilterMenu(key,label,value,items){
  return '<details class="board-filter-menu" name="board-filters"><summary id="board-filter-'+key+'">'+esc(label)+(value?' · '+esc(value):'')+'</summary><div class="board-filter-options">'+items+'</div></details>';
}
function boardFilterValues(records,q){
  const options=items=>Object.fromEntries([...new Set(items)].sort().map(x=>[x,x]));
  if(q.dataset&&q.dataset!=='revenue'){
    const values=Object.fromEntries(boardDatasets[q.dataset].dims.filter(k=>k!=='date').map(k=>[k,options(records.map(r=>r[k]))]));
    if(q.dataset==='experiments'){
      values.experimentState=options(['实验中','已结束']);
      for(const row of trackedExperiments())values.demand['AD-'+row.id]='AD-'+row.id+' · '+row.title;
    }
    return values;
  }
  const typeRows=records.filter(r=>!q.adType||(r.adType1||'未标注')===q.adType);
  const scoped=typeRows.filter(r=>!q.scene||r.scene===q.scene);
  return {adType:options(records.map(r=>r.adType1||'未标注')),scene:options(typeRows.map(r=>r.scene)),tag:options(scoped.flatMap(r=>(r.customers||[]).map(c=>c.tag)))};
}
function explorerMarkup(records,latest){
  const q=explorerDraft,values=boardFilterValues(records,q);
  const filters=q.filters.map(k=>{
    const value=q.dataset==='revenue'?q[k]:q.criteria[k];
    const choices=Object.entries({'':'全部',...values[k]}).map(([v,label])=>'<button type="button" data-filter-key="'+k+'" data-value="'+esc(v)+'" aria-pressed="'+(value===v)+'">'+esc(label)+'</button>').join('');
    const remove='<button type="button" class="remove-filter" data-clear-board="filter" data-key="'+k+'">移除此筛选</button>';
    return boardFilterMenu(k,boardFieldName(k),value||'全部',choices+remove);
  }).join('');
  const available=Object.keys(values).filter(k=>!q.filters.includes(k));
  const add=available.length?boardFilterMenu('add','添加筛选','',available.map(k=>'<button type="button" data-add-filter="'+k+'">'+esc(boardFieldName(k))+'</button>').join('')):'';
  const types=Object.entries(explorerTypes).map(([key,name])=>'<button type="button" class="chart-choice" data-board-type="'+key+'" aria-pressed="'+(q.display===key)+'">'+icon(({auto:'sliders',line:'chart',area:'layers',bar:'chart',horizontal:'list',table:'grid'})[key])+name+'</button>').join('');
  const shelf=(slot,name,keys)=>'<div class="explore-shelf" data-board-drop="'+slot+'"><strong>'+name+'</strong><div class="explore-filter-list">'+
    keys.map((key,i)=>boardChip(key,slot,i)).join('')+'<small>'+(keys.length?'可继续添加':'拖入字段或点击字段名')+'</small></div></div>';
  const ready=boardReady(q);
  const first=boardDatasets[q.dataset].hive?revDay(latest,-3650):records.reduce((d,r)=>r.date<d?r.date:d,latest);
  const query='<div class="explore-builder">'+shelf('dimension','维度',q.dimensions)+shelf('metric','指标',q.metrics)+
    '<div class="board-edit-tools"><label><input type="checkbox" id="board-auto" '+(explorerUi.auto?'checked':'')+'> 自动查询</label>'+
    '<button type="button" data-board-history="undo" '+(boardPast.length?'':'disabled')+'>撤销</button><button type="button" data-board-history="redo" '+(boardFuture.length?'':'disabled')+'>重做</button></div></div>';
  const message=explorerUi.message||(!ready?'请选择维度和指标':boardChanged()?'条件已更改，等待查询':'');
  const scope='<div class="board-scope"><div class="explore-shelf board-scope-fields" data-board-drop="filter"><strong>筛选</strong><div class="explore-filter-list">'+
    boardDateControls(q,latest,first)+filters+add+'</div></div><div class="board-query"><span role="status">'+esc(message)+'</span>'+
    '<button type="button" class="'+(boardChanged()?'primary':'outline')+'" data-board-run '+(ready?'':'disabled')+'>查询</button></div></div>';
  const library='<aside class="pool explore-library"><h2>数据集字段</h2><label class="explore-search"><input type="search" aria-label="搜索字段" id="board-search" placeholder="搜索字段" value="'+esc(explorerUi.search)+'"></label>'+
    boardFields('维度',boardDatasets[q.dataset].dims)+boardFields('指标',boardDatasets[q.dataset].measures)+'</aside>';
  const config='<aside class="pool explore-config"><h2>图表类型</h2><div class="chart-options">'+types+'</div><h3>分析设置</h3>'+
    (q.dataset==='revenue'?boardSelect('board-template','分析模板',{'':'选择模板',...Object.fromEntries(Object.entries(analysisViews).map(([k,v])=>[k,v.label]))},''):'')+
    boardSelect('board-sort','排序',{'default':'默认排序','desc':'指标值降序'},q.sort)+
    (q.metrics.length>1?boardSelect('board-rank-metric','排序指标',Object.fromEntries(q.metrics.map(k=>[k,boardFieldName(k)])),q.rankMetric):'')+
    boardSelect('board-limit','显示项数',{'0':'全部','3':'Top 3','5':'Top 5','10':'Top 10'},q.limit)+

    '<h3>图表样式</h3><label><input id="board-legend" type="checkbox" '+(q.legend?'checked':'')+'> 显示图例</label><label><input id="board-grid" type="checkbox" '+(q.grid?'checked':'')+'> 显示网格线</label></aside>';
  return {library,config,query,scope};
}
let boardEditing=false,boardReadMode='chart',boardPanel='fields';
const analysisViews={
  trend:{label:'收入趋势',dimensions:['date'],metrics:['revenue'],display:'line',sort:'default'},
  placement:{label:'场景收入排名',dimensions:['scene'],metrics:['revenue'],display:'horizontal',sort:'desc'},
  efficiency:{label:'流量变现效率',dimensions:['date'],metrics:['impressions','ecpm'],display:'line',sort:'default'}
};
function boardPanelTabs(){
  return '<div class="board-panel-tabs" role="group" aria-label="查询配置">'+[['fields','数据字段'],['style','图表设置']].map(([k,label])=>
    '<button type="button" data-board-panel="'+k+'" aria-pressed="'+(boardPanel===k)+'">'+label+'</button>').join('')+'</div>';
}
function renderDataBoard(){
  ensureHiveCatalog();
  const scroll=document.querySelector('.board-shortcuts')?.scrollLeft||0;
  destroyBoardChart();
  const endOfData=revDay(reportToday(),-1),sourceData=boardSource(),{records}=sourceData,q=dataBoard;
  const period=boardPeriod(q,endOfData);
  let rows,coverage,pending='';
  if(q.dataset==='revenue'){
    const selected=records.filter(r=>(!q.adType||(r.adType1||'未标注')===q.adType)&&(!q.scene||r.scene===q.scene));
    const current=businessRange(selected,period.end,period.days);
    rows=current.days?boardGroups(current,q.dimensions,q.metrics,q.tag):[];
    coverage=revenueSourceLabel(sourceData)+' · '+boardDateLabel(current.start,current.end)+' · 有记录 '+current.days+' / '+period.days+' 天';
  }else{
    rows=workspaceBoardGroups(records,q,period);
    if(q.dataset==='experiments'){
      const missing=boardPendingExperiments(trackedExperiments(),rows,q,period);
      if(missing.length)pending='<details class="board-missing pool"><summary>待出数 '+missing.length+' 项 · 所选期间无完整分组数据</summary>'+
        missing.map(item=>'<button type="button" class="scene-link" data-id="'+esc(item.id)+'">AD-'+esc(item.id)+' · '+esc(item.title)+'</button>').join('')+'</details>';
    }
    coverage=boardDatasets[q.dataset].name+' · '+boardDateLabel(period.start,period.end);
    if(q.dataset==='experiments')coverage+=' · 实验状态：'+(q.filters.includes('experimentState')&&q.criteria.experimentState||'全部');
  }
  if(q.sort==='desc'||q.limit!=='0'){
    rows.sort((a,b)=>(b.values[q.rankMetric]??-Infinity)-(a.values[q.rankMetric]??-Infinity)||a.label.localeCompare(b.label,'zh-CN'));
  }else rows.sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  renderedBoardRows=q.limit!=='0'?rows.slice(0,Number(q.limit)):rows;
  const {library,config,query,scope}=explorerMarkup(records,endOfData);
  const toggle='<button type="button" class="board-edit-toggle" data-board-config aria-controls="board-editor" aria-expanded="'+boardEditing+'">'+icon(boardEditing?'close':'sliders')+(boardEditing?'收起编辑':'编辑分析')+'</button>';
  const hiveAction=hiveAvailable()?'<button type="button" class="outline" data-add-hive>添加 Hive 表</button>'+(boardDatasets[dataBoard.dataset]?.hive?'<button type="button" class="outline" data-edit-hive>编辑数据集</button>':''):'';
  const result=sourceData.loading?'<p class="pool as-empty" role="status">正在读取 Hive 数据…</p>':sourceData.error?
    '<p class="pool as-empty" role="alert">'+esc(sourceData.error)+' <button type="button" class="outline" data-hive-retry>重试</button></p>':boardMarkup(renderedBoardRows,coverage);
  const selector=boardSelect('board-dataset','数据集',Object.fromEntries(Object.entries(boardDatasets).map(([k,v])=>[k,v.name])),q.dataset);
  const save=(mode)=>'<button type="button" class="outline" data-save-board="'+mode+'">'+boardSaveLabel(mode)+'</button>';
  const shortcuts='<div class="board-collection">'+savedBoardChoices()+'<div class="board-bar-actions">'+(openedBoardView?save('update'):'')+save('new')+'</div></div>';
  const controls='<div class="board-control-band"><div class="board-source-row"><div class="board-source-select">'+icon('layers')+selector+hiveAction+'</div>'+toggle+'</div>'+scope+'</div>';
  const editor=boardEditing?'<aside id="board-editor" class="board-side" aria-label="分析编辑器"><h2>分析配置</h2>'+query+boardPanelTabs()+library+config+'</aside>':'';
  $('#dataset-space').innerHTML=shortcuts+controls+'<div id="board-explorer-layout" class="board-studio'+(boardEditing?' editing':'')+'" data-panel="'+boardPanel+'">'+
    editor+'<div class="explore-results">'+result+pending+'</div></div>';
  const strip=document.querySelector('.board-shortcuts');if(strip)strip.scrollLeft=scroll;
  if(q.display!=='table'&&renderedBoardRows.length)mountBoardChart(renderedBoardRows);
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-monitor-board]');
  if(!button)return;
  rememberBoardSession('revenue');
  boardFromMockMonitor=button.hasAttribute('data-monitor-mock');
  openedBoardView='';
  const metric=revenueView.metric;
  const query={dataset:'revenue',criteria:{},dimensions:['date','scene'],metrics:[metric],rankMetric:metric,sort:'default',limit:'0',tag:'',
    adType:revenueView.adType||'',scene:revenueView.scene,filters:['adType','scene'],days:String(revenueView.period),end:button.dataset.monitorBoard,selected:null};
  Object.assign(explorerDraft,query);runBoardQuery();
  boardPast.length=0;boardFuture.length=0;explorerUi.message='';
  revenueView.expanded=false;$('#revenue-monitor').classList.remove('expanded');
  view.nav='数据看板';history.pushState(null,'',window.location.pathname+window.location.search+'#dataset');render();
});
document.addEventListener('input',e=>{
  if(e.target.id!=='board-search')return;
  explorerUi.search=e.target.value;
  document.querySelectorAll('.explore-field').forEach(row=>{row.hidden=!row.dataset.searchName.includes(explorerUi.search.trim().toLowerCase());});
});
function experimentBoardPreset(){
  return {filters:['experimentState'],criteria:{experimentState:defaultExperimentScope},dimensions:['demand','stage','pair','placement'],metrics:['controlCost','treatmentCost','spendDiff','completeDays'],display:'table',rankMetric:'spendDiff'};
}
document.addEventListener('click',event=>{
  if(!event.target.closest('[data-expand-sid]'))return;
  if(boardChanged()){toast('请先查询当前更改，再展开实验分组');return;}
  const dimensions=[...new Set([...dataBoard.dimensions,...experimentBoardPreset().dimensions])];
  editBoard({dimensions});runBoardQuery();renderDataBoard();
});
const boardSessions=new Map();
function rememberBoardSession(nextDataset){
  if(nextDataset===dataBoard.dataset)return;
  boardSessions.set(dataBoard.dataset,{applied:boardSnapshot(dataBoard),draft:boardSnapshot(explorerDraft),
    past:[...boardPast],future:[...boardFuture],search:explorerUi.search,viewId:openedBoardView,mock:boardFromMockMonitor});
}
function selectBoardDataset(dataset,refresh=false){
  if(!Object.hasOwn(boardDatasets,dataset)||dataset===dataBoard.dataset&&!refresh)return;
  boardReadMode='chart';
  rememberBoardSession(dataset);
  if(refresh)boardSessions.delete(dataset);
  const saved=boardSessions.get(dataset);
  if(saved){
    Object.assign(dataBoard,saved.applied);Object.assign(explorerDraft,saved.draft);
    boardPast.splice(0,boardPast.length,...saved.past);boardFuture.splice(0,boardFuture.length,...saved.future);
    openedBoardView=saved.viewId;boardFromMockMonitor=saved.mock;explorerUi.search=saved.search;explorerUi.message='';
    renderDataBoard();return;
  }
  const metric=boardDatasets[dataset].metric;
  Object.assign(explorerDraft,{dataset,criteria:{},dimensions:['date'],metrics:[metric],rankMetric:metric,filters:dataset==='revenue'?['adType']:[],
    adType:'',scene:'',tag:'',sort:'default',limit:'0',selected:null,display:'auto'},dataset==='experiments'?experimentBoardPreset():{});
  boardFromMockMonitor=false;openedBoardView='';explorerUi.search='';explorerUi.message='';
  boardPast.length=0;boardFuture.length=0;
  runBoardQuery();renderDataBoard();
}
document.addEventListener('change',e=>{
  const el=e.target,id=el.id;
  if(id==='board-dataset'){selectBoardDataset(el.value);document.getElementById(id)?.focus({preventScroll:true});return;}
  if(id==='board-template'){
    const recipe=analysisViews[el.value];if(!recipe)return;
    openedBoardView='';
    editBoard({dimensions:[...recipe.dimensions],metrics:[...recipe.metrics],display:recipe.display,sort:recipe.sort,rankMetric:recipe.metrics[0],limit:'0'});
    runBoardQuery();renderDataBoard();document.getElementById(id)?.focus({preventScroll:true});return;
  }
  const fields={'board-sort':'sort','board-rank-metric':'rankMetric','board-limit':'limit','board-grid':'grid','board-legend':'legend'};
  if(id!=='board-auto'&&!Object.hasOwn(fields,id))return;
  if(!el.validity.valid)return;
  explorerUi.message='';
  if(id==='board-auto'){explorerUi.auto=el.checked;if(el.checked)runBoardQuery();renderDataBoard();}
  else{
    const change={[fields[id]]:el.type==='checkbox'?el.checked:el.value};
    editBoard(change);
  }
  document.getElementById(id)?.focus({preventScroll:true});
});
document.addEventListener('click',e=>{
  const tab=e.target.closest('[data-board-panel]');
  if(tab){
    boardPanel=tab.dataset.boardPanel;document.getElementById('board-explorer-layout').dataset.panel=boardPanel;
    document.querySelectorAll('[data-board-panel]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.boardPanel===boardPanel)));return;
  }
  const mode=e.target.closest('[data-board-read]');
  if(mode){
    boardReadMode=mode.dataset.boardRead;renderDataBoard();
    document.querySelector('[data-board-read="'+boardReadMode+'"]')?.focus({preventScroll:true});return;
  }
  if(e.target.closest('[data-board-table-jump]')){boardReadMode='detail';renderDataBoard();document.querySelector('#board-detail-heading')?.focus();return;}
  if(e.target.closest('[data-board-config]')){
    boardEditing=!boardEditing;renderDataBoard();
    document.querySelector('[data-board-config]').focus({preventScroll:true});return;
  }
  const opened=document.querySelector('.board-filter-menu[open]');
  if(opened&&!opened.contains(e.target))opened.open=false;
  const b=e.target.closest('[data-filter-key],#board-custom-range,[data-board-days],[data-board-earlier],[data-board-history],[data-board-field],[data-add-filter],[data-clear-board],[data-board-type],[data-board-run],[data-board-row]');if(!b)return;
  explorerUi.message='';
  const d=b.dataset;
  if(b.id==='board-custom-range'){b.closest('details').open=false;openBoardDates(b);}
  else if(d.boardDays||d.filterKey){
    b.closest('details').open=false;
    const key=d.filterKey||'date';
    if(d.boardDays)editBoard({days:d.boardDays,end:''});
    else if(explorerDraft.dataset!=='revenue')editBoard({criteria:{...explorerDraft.criteria,[key]:d.value}});
    else{
      const change={[key]:d.value},records=boardSource().records;
      let options=boardFilterValues(records,{...explorerDraft,...change});
      if(key==='adType'&&explorerDraft.scene&&!Object.hasOwn(options.scene,explorerDraft.scene)){
        change.scene='';explorerUi.message='已清除不适用的广告场景：'+explorerDraft.scene;options=boardFilterValues(records,{...explorerDraft,...change});
      }
      if(key!=='tag'&&explorerDraft.tag&&!Object.hasOwn(options.tag,explorerDraft.tag)){
        change.tag='';explorerUi.message+=(explorerUi.message?'；':'')+'已清除不适用的客户 showtag：'+explorerDraft.tag;
      }
      editBoard(change);
    }
    document.querySelector('#board-filter-'+key)?.focus({preventScroll:true});
  }else if(d.boardEarlier){
    const list=d.boardEarlier==='metric'?'metrics':'dimensions',keys=[...explorerDraft[list]],i=keys.indexOf(d.key);
    if(i>0){[keys[i-1],keys[i]]=[keys[i],keys[i-1]];editBoard({[list]:keys});}
  }else if(d.boardHistory)boardHistory(d.boardHistory==='undo');
  else if(d.boardField){
    placeBoardField(d.boardField,Object.hasOwn(boardDims,d.boardField)?'dimension':'metric');
    document.querySelector('[data-board-field="'+CSS.escape(d.boardField)+'"]')?.focus({preventScroll:true});
  }
  else if(d.addFilter)placeBoardField(d.addFilter,'filter');
  else if(d.clearBoard){
    clearBoardField(d.key,d.clearBoard);
    if(d.clearBoard==='filter')document.querySelector('#board-filter-add')?.focus({preventScroll:true});
  }
  else if(d.boardType)editBoard({display:d.boardType});
  else if('boardRun' in d){if(runBoardQuery()){
    if(boardDatasets[dataBoard.dataset].hive)hiveResult=null;
    const close=boardEditing&&window.matchMedia('(max-width:760px)').matches;
    if(close)boardEditing=false;
    renderDataBoard();
    document.querySelector(close?'[data-board-config]':'[data-board-run]')?.focus({preventScroll:!close});
  }}
  else showBoardRow(Number(d.boardRow));
});
document.addEventListener('dragstart',e=>{
  const field=e.target.closest('[data-board-field]');if(!field)return;
  draggingBoardField=field.dataset.boardField;e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain',draggingBoardField);
  document.querySelectorAll('[data-board-drop]').forEach(el=>el.classList.toggle('can-drop',canPlaceBoardField(draggingBoardField,el.dataset.boardDrop)));
});
document.addEventListener('dragover',e=>{
  const zone=e.target.closest('[data-board-drop]');if(!zone||!canPlaceBoardField(draggingBoardField,zone.dataset.boardDrop))return;
  e.preventDefault();e.dataTransfer.dropEffect='copy';zone.classList.add('over');
});
document.addEventListener('dragleave',e=>{
  const zone=e.target.closest('[data-board-drop]');if(zone&&!zone.contains(e.relatedTarget))zone.classList.remove('over');
});
function endBoardDrag(){
  draggingBoardField='';document.querySelectorAll('.explore-shelf').forEach(z=>z.classList.remove('can-drop','over'));
}
document.addEventListener('drop',e=>{
  const zone=e.target.closest('[data-board-drop]');if(!zone||!draggingBoardField)return;
  e.preventDefault();const field=draggingBoardField;endBoardDrag();placeBoardField(field,zone.dataset.boardDrop);
});
document.addEventListener('dragend',()=>{if(draggingBoardField)endBoardDrag();});

document.addEventListener('keydown',e=>{
  const menu=e.target.closest('.board-filter-menu[open]');
  if(e.key==='Escape'&&menu){menu.open=false;menu.querySelector('summary').focus();e.preventDefault();}
});

let openedBoardView='';
function savedBoardChoices(){
  const views=[...databaseRecords('boardViews')].sort((a,b)=>b.savedAt.localeCompare(a.savedAt));
  const current=views.find(v=>v.id===openedBoardView);
  const modified=current&&Object.keys(current.query).some(k=>JSON.stringify(explorerDraft[k])!==JSON.stringify(current.query[k]));
  const buttons=views.map(v=>{
    const active=v===current,changed=active&&modified;
    return '<button type="button" class="saved-board-shortcut" id="board-view-'+esc(v.id)+'" data-open-board="'+esc(v.id)+'" aria-pressed="'+(active&&!changed)+'" title="'+esc(v.name)+'">'+esc(v.name)+(changed?' · 已修改':'')+'</button>'+
      (active?'<button type="button" class="board-rename" data-rename-board title="修改看板名称" aria-label="修改看板名称">'+icon('pencil')+'</button>':'');
  }).join('');
  return '<div class="saved-board-bar"><span class="saved-board-label">已保存看板</span><div class="board-shortcuts" role="group" aria-label="已保存看板">'+(buttons||'<span class="board-shortcuts-empty">暂无已保存的配置</span>')+'</div></div>';
}
function openBoardSave(update,renameOnly=false){
  if(!renameOnly&&!boardReady(explorerDraft)){toast('请先选择至少一个维度和指标');return;}
  const current=databaseRecords('boardViews').find(v=>v.id===openedBoardView);
  if(update&&!current){toast('找不到需要更新的看板');return;}
  const title=renameOnly?'修改看板名称':update?'更新当前配置':current?'另存为新看板':'保存看板配置';
  const nameField=update?'<label class="field">看板名称<input name="name" required maxlength="60" value="'+esc(current.name)+'"></label>':
    '<label class="field">新看板名称<input name="name" required maxlength="60" placeholder="例如：近 14 天分场景收入"></label>';
  openDialog(dhead(title)+'<form id="board-save-form" data-mode="'+(renameOnly?'rename':'save')+'" data-update-id="'+esc(update?current.id:'')+'"><div class="dbody">'+nameField+
    (renameOnly?'':'<p>数据来源：'+esc(boardDatasets[explorerDraft.dataset].name+(explorerDraft.dataset==='revenue'?' · '+revenueSourceLabel(boardSource()):''))+'。维度、指标、筛选和图表设置一起保存。相对日期随数据日期滚动。</p>')+'<p role="alert" class="library-error"></p></div><div class="actions"><button class="outline" type="button" data-close>取消</button>'+
    '<button class="primary" type="submit">'+(renameOnly?'保存名称':boardChanged()?boardSaveLabel(update?'update':'new'):update?'确认更新':'保存新看板')+'</button></div></form>');
  const input=dialog.querySelector('[name="name"]');input.focus();if(renameOnly)input.select();
}
async function persistBoardView(targetId,newName,renameOnly=false){
  const all=databaseRecords('boardViews'),target=targetId&&all.find(v=>v.id===targetId);
  if(targetId&&!target)throw Error('找不到需要更新的看板，请重新打开。');
  const name=(newName??target?.name??'').trim();
  if(!name)throw Error('请输入看板名称。');
  if(all.some(v=>v.id!==targetId&&v.name===name))throw Error('该名称已被使用，请换一个名称。');
  const query=boardSnapshot(explorerDraft);delete query.selected;
  const record=renameOnly?{...target,name}:{id:targetId||crypto.randomUUID(),name,query,source:boardSourceKind(),savedAt:new Date().toISOString()};
  await writeCollections({boardViews:[...all.filter(v=>v.id!==record.id),record]});
  return record.id;
}
document.addEventListener('submit',async e=>{
  if(e.target.id!=='board-save-form')return;
  e.preventDefault();
  const form=e.target,button=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
  button.disabled=true;
  try{
    const renameOnly=form.dataset.mode==='rename';
    openedBoardView=await persistBoardView(form.dataset.updateId,form.elements.name.value,renameOnly);
    if(!renameOnly)runBoardQuery();
    dialog.close();renderDataBoard();
    if(renameOnly)document.querySelector('[data-rename-board]')?.focus({preventScroll:true});
    const strip=document.querySelector('.board-shortcuts');if(strip)strip.scrollLeft=0;
    toast(renameOnly?'看板名称已更新':form.dataset.updateId?'看板配置已更新':'新看板已保存');
  }catch(err){error.textContent=err.message;}finally{button.disabled=false;}
});
document.addEventListener('click',e=>{
  if(e.target.closest('[data-rename-board]')){openBoardSave(true,true);return;}
  const action=e.target.closest('[data-save-board]');
  if(action)openBoardSave(action.dataset.saveBoard==='update');
});
function activateSavedBoard(id){
  const saved=databaseRecords('boardViews').find(v=>v.id===id);
  if(!saved)return;
  if(saved.source==='hiveDemo'&&!demoMode||saved.source==='workspace'&&demoMode){
    toast('此配置使用'+(saved.source==='hiveDemo'?'模拟 Hive':'工作区经营日报')+'，请在对应空间打开。');return;
  }
  if(saved.query.dataset&&!Object.hasOwn(boardDatasets,saved.query.dataset)){
    toast(hiveCatalog?.loading?'正在读取数据集，请稍后重试':hiveCatalog?.error||'当前空间找不到这个数据集');return;
  }
  let query=saved.query;
  const spec=boardDatasets[query.dataset];
  if(spec?.hive){
    const dimensions=query.dimensions.filter(k=>spec.dims.includes(k)),metrics=query.metrics.filter(k=>spec.measures.includes(k)),filters=query.filters.filter(k=>spec.dims.includes(k));
    if(dimensions.length!==query.dimensions.length||metrics.length!==query.metrics.length||filters.length!==query.filters.length){
      if(!window.confirm('此看板使用的部分字段已被移除。使用可用字段打开并重新配置？'))return;
      query={...query,dimensions:dimensions.length?dimensions:['date'],metrics:metrics.length?metrics:[spec.metric],filters,
        criteria:Object.fromEntries(Object.entries(query.criteria||{}).filter(([k])=>filters.includes(k))),rankMetric:metrics.includes(query.rankMetric)?query.rankMetric:metrics[0]||spec.metric};
    }
  }
  rememberBoardSession(query.dataset||'revenue');
  boardFromMockMonitor=saved.source==='monitorSample';
  openedBoardView=saved.id;
  boardPast.length=0;boardFuture.length=0;explorerUi.search='';explorerUi.message='';
  Object.assign(explorerDraft,boardSnapshot({...query,selected:null}));runBoardQuery();
  boardEditing=false;boardReadMode='chart';renderDataBoard();
  document.getElementById('board-view-'+id)?.focus({preventScroll:true});
}
document.addEventListener('click',e=>{
  const shortcut=e.target.closest('[data-open-board]');
  if(shortcut)activateSavedBoard(shortcut.dataset.openBoard);
});
