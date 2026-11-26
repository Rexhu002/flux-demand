'use strict';

const explorerTypes={auto:'自动',line:'折线图',area:'面积图',bar:'柱状图',horizontal:'条形图',table:'明细表'};
function boardSnapshot(q){return {...q,dimensions:[...q.dimensions],metrics:[...q.metrics],filters:[...q.filters]};}
const explorerDraft=boardSnapshot(dataBoard);
const explorerUi={auto:false,search:'',message:''};
let draggingBoardField='';
const boardPast=[],boardFuture=[];
function boardHistory(undo){
  const from=undo?boardPast:boardFuture,to=undo?boardFuture:boardPast;
  if(!from.length)return;
  to.push(boardSnapshot(explorerDraft));Object.assign(explorerDraft,from.pop());
  explorerUi.message='';refreshExplorer();
}
function refreshExplorer(){
  if(explorerUi.auto && runBoardQuery()){renderDataBoard();return;}
  const latest=revDay(reportToday(),-1),parts=explorerMarkup(revenueSource().records,latest);
  for(const [selector,markup] of [['.saved-board-bar',savedBoardChoices()],['.explore-library',parts.library],['.explore-config',parts.config],['.explore-builder',parts.query]]){
    const node=document.querySelector(selector);if(node)node.outerHTML=markup;
  }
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
  return slot==='metric'?Object.hasOwn(boardMeasures,k):['dimension','filter'].includes(slot)&&Object.hasOwn(boardDims,k);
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
  change[k]='';
  if(k==='adType')change.scene='';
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
  const typeRows=records.filter(r=>!q.adType||(r.adType1||'未标注')===q.adType);
  const scoped=typeRows.filter(r=>!q.scene||r.scene===q.scene);
  return {adType:options(records.map(r=>r.adType1||'未标注')),scene:options(typeRows.map(r=>r.scene)),tag:options(scoped.flatMap(r=>(r.customers||[]).map(c=>c.tag)))};
}
function explorerMarkup(records,latest){
  const q=explorerDraft,values=boardFilterValues(records,q);
  const filters=q.filters.map(k=>{
    const choices=Object.entries({'':'全部',...values[k]}).map(([v,label])=>'<button type="button" data-filter-key="'+k+'" data-value="'+esc(v)+'" aria-pressed="'+(q[k]===v)+'">'+esc(label)+'</button>').join('');
    const remove='<button type="button" class="remove-filter" data-clear-board="filter" data-key="'+k+'">移除此筛选</button>';
    return boardFilterMenu(k,boardFieldName(k),q[k]||'全部',choices+remove);
  }).join('');
  const available=Object.keys(values).filter(k=>!q.filters.includes(k));
  const add=available.length?boardFilterMenu('add','添加筛选','',available.map(k=>'<button type="button" data-add-filter="'+k+'">'+esc(boardFieldName(k))+'</button>').join('')):'';
  const types=Object.entries(explorerTypes).map(([key,name])=>'<button type="button" class="chart-choice" data-board-type="'+key+'" aria-pressed="'+(q.display===key)+'">'+icon(({auto:'sliders',line:'chart',area:'layers',bar:'chart',horizontal:'list',table:'grid'})[key])+name+'</button>').join('');
  const shelf=(slot,name,keys)=>'<div class="explore-shelf" data-board-drop="'+slot+'"><strong>'+name+'</strong><div class="explore-filter-list">'+
    keys.map((key,i)=>boardChip(key,slot,i)).join('')+'<small>'+(keys.length?'可继续添加':'拖入字段或点击字段名')+'</small></div></div>';
  const ready=boardReady(q);
  const first=records.reduce((d,r)=>r.date<d?r.date:d,latest);
  const query='<div class="pool explore-builder">'+shelf('dimension','维度 / 横轴',q.dimensions)+shelf('metric','指标 / 纵轴',q.metrics)+
    '<div class="explore-shelf" data-board-drop="filter"><strong>筛选</strong><div class="explore-filter-list">'+boardDateControls(q,latest,first)+filters+add+'</div></div>'+
    '<div class="explore-actions"><button class="primary" data-board-run '+(ready?'':'disabled')+'>查询</button>'+
    '<label><input type="checkbox" id="board-auto" '+(explorerUi.auto?'checked':'')+'> 自动查询</label><button type="button" class="outline" data-board-history="undo" '+(boardPast.length?'':'disabled')+'>撤销</button><button type="button" class="outline" data-board-history="redo" '+(boardFuture.length?'':'disabled')+'>重做</button><span role="status">'+esc(explorerUi.message||(!ready?'请选择维度和指标':boardChanged()?'有未执行的更改':''))+'</span></div></div>';
  const library='<aside class="pool explore-library"><h2>数据集字段</h2><label class="explore-search"><input type="search" aria-label="搜索字段" id="board-search" placeholder="搜索字段" value="'+esc(explorerUi.search)+'"></label>'+
    boardFields('维度',Object.keys(boardDims))+boardFields('指标',Object.keys(boardMeasures))+'</aside>';
  const config='<aside class="pool explore-config"><h2>图表类型</h2><div class="chart-options">'+types+'</div><h3>分析设置</h3>'+
    boardSelect('board-sort','排序',{'default':'默认排序','desc':'指标值降序'},q.sort)+
    (q.metrics.length>1?boardSelect('board-rank-metric','排序指标',Object.fromEntries(q.metrics.map(k=>[k,boardFieldName(k)])),q.rankMetric):'')+
    boardSelect('board-limit','显示项数',{'0':'全部','3':'Top 3','5':'Top 5','10':'Top 10'},q.limit)+

    '<h3>图表样式</h3><label><input id="board-legend" type="checkbox" '+(q.legend?'checked':'')+'> 显示图例</label><label><input id="board-grid" type="checkbox" '+(q.grid?'checked':'')+'> 显示网格线</label></aside>';
  return {library,config,query};
}
let mobileBoardEditing=false,boardFocus=false,boardPanel='fields';
const analysisViews={
  trend:{label:'收入趋势',dimensions:['date'],metrics:['revenue'],display:'line',sort:'default'},
  placement:{label:'场景收入排名',dimensions:['scene'],metrics:['revenue'],display:'horizontal',sort:'desc'},
  efficiency:{label:'流量变现效率',dimensions:['date'],metrics:['impressions','ecpm'],display:'line',sort:'default'}
};
function viewMatches(q,recipe){
  return JSON.stringify(q.dimensions)===JSON.stringify(recipe.dimensions)&&JSON.stringify(q.metrics)===JSON.stringify(recipe.metrics)&&
    (q.display===recipe.display||q.display==='auto'&&recipe.display==='line')&&q.sort===recipe.sort&&q.limit==='0';
}
function boardPanelTabs(){
  return '<div class="board-panel-tabs" role="group" aria-label="查询配置">'+[['fields','数据字段'],['style','图表设置']].map(([k,label])=>
    '<button type="button" data-board-panel="'+k+'" aria-pressed="'+(boardPanel===k)+'">'+label+'</button>').join('')+'</div>';
}
function renderDataBoard(){
  destroyBoardChart();
  const endOfData=revDay(reportToday(),-1),{records,demo}=revenueSource(),q=dataBoard;
  const selected=records.filter(r=>(!q.adType||(r.adType1||'未标注')===q.adType)&&(!q.scene||r.scene===q.scene));
  const period=boardPeriod(q,endOfData);
  const current=businessRange(selected,period.end,period.days);
  const rows=boardGroups(current,q.dimensions,q.metrics,q.tag);
  if(q.sort==='desc'||q.limit!=='0'){
    rows.sort((a,b)=>(b.values[q.rankMetric]??-Infinity)-(a.values[q.rankMetric]??-Infinity)||a.label.localeCompare(b.label,'zh-CN'));
  }else rows.sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  renderedBoardRows=q.limit!=='0'?rows.slice(0,Number(q.limit)):rows;
  const {library,config,query}=explorerMarkup(records,endOfData);
  const source=demoMode?'模拟 Hive 分区':demo?'示例数据':'已导入经营日报';
  const toggle='<button type="button" class="outline board-config-toggle" data-board-config aria-controls="board-explorer-layout" aria-expanded="'+mobileBoardEditing+'">'+(mobileBoardEditing?'收起查询配置':'配置查询')+'</button>';
  const focus='<button class="outline board-focus-toggle" type="button" data-board-focus aria-pressed="'+boardFocus+'">'+icon('panel')+(boardFocus?'展开配置':'专注看图')+'</button>';
  const shortcuts=Object.entries(analysisViews).map(([k,v])=>'<button type="button" data-analysis-view="'+k+'" aria-pressed="'+viewMatches(q,v)+'">'+v.label+'</button>').join('');
  const range='<div class="board-period"><div><strong>'+boardDateLabel(current.start,current.end)+'</strong><small>'+esc(source)+' · 有记录 '+current.days+' / '+period.days+' 天</small></div><div><strong>'+renderedBoardRows.length+'</strong><small>结果分组</small></div>'+
    (current.days&&!q.tag&&!q.dimensions.includes('tag')?'<div><strong>¥'+displayBusiness('revenue',current.total.revenue)+'</strong><small>所选时段已录收入</small></div>':'')+'</div>';
  $('#dataset-space').innerHTML='<div class="board-workbar"><div class="analysis-views" role="group" aria-label="快速分析">'+shortcuts+'</div>'+savedBoardChoices()+toggle+focus+'</div>'+
    '<div id="board-explorer-layout" class="explore-layout '+(mobileBoardEditing?'editing':'')+(boardFocus?' chart-focus':'')+'" data-panel="'+boardPanel+'">'+
    '<div class="board-side">'+boardPanelTabs()+library+config+'</div><div class="explore-results">'+query+range+boardMarkup(renderedBoardRows)+'</div></div>';
  if(q.display!=='table'&&renderedBoardRows.length)mountBoardChart(renderedBoardRows);
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-monitor-board]');
  if(!button)return;
  openedBoardView='';
  const metric=revenueView.metric;
  const query={dimensions:['date','scene'],metrics:[metric],rankMetric:metric,sort:'default',limit:'0',tag:'',
    adType:revenueView.adType||'',scene:revenueView.scene,filters:['adType','scene'],days:String(revenueView.period),end:button.dataset.monitorBoard,selected:null};
  Object.assign(explorerDraft,query);runBoardQuery();
  boardPast.length=0;boardFuture.length=0;explorerUi.message='';
  revenueView.expanded=false;$('#revenue-monitor').classList.remove('expanded');
  view.nav='数据看板';history.replaceState(null,'',window.location.pathname+window.location.search+'#dataset');render();
});
document.addEventListener('input',e=>{
  if(e.target.id!=='board-search')return;
  explorerUi.search=e.target.value;
  document.querySelectorAll('.explore-field').forEach(row=>{row.hidden=!row.dataset.searchName.includes(explorerUi.search.trim().toLowerCase());});
});
document.addEventListener('change',e=>{
  const el=e.target,id=el.id;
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
  const recipeButton=e.target.closest('[data-analysis-view]');
  if(recipeButton){
    openedBoardView='';
    const recipe=analysisViews[recipeButton.dataset.analysisView];
    const change={dimensions:[...recipe.dimensions],metrics:[...recipe.metrics],display:recipe.display,sort:recipe.sort,rankMetric:recipe.metrics[0],limit:'0'};
    editBoard(change);runBoardQuery();mobileBoardEditing=false;renderDataBoard();
    document.querySelector('[data-analysis-view="'+recipeButton.dataset.analysisView+'"]').focus({preventScroll:true});return;
  }
  const tab=e.target.closest('[data-board-panel]');
  if(tab){
    boardPanel=tab.dataset.boardPanel;document.getElementById('board-explorer-layout').dataset.panel=boardPanel;
    document.querySelectorAll('[data-board-panel]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.boardPanel===boardPanel)));return;
  }
  if(e.target.closest('[data-board-focus]')){boardFocus=!boardFocus;renderDataBoard();document.querySelector('[data-board-focus]').focus({preventScroll:true});return;}
  if(e.target.closest('[data-board-table-jump]')){document.querySelector('#board-detail-heading')?.focus();return;}
  if(e.target.closest('[data-board-config]')){
    mobileBoardEditing=!mobileBoardEditing;renderDataBoard();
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
    else{
      const change={[key]:d.value},records=revenueSource().records;
      let options=boardFilterValues(records,{...explorerDraft,...change});
      if(key==='adType'&&explorerDraft.scene&&!Object.hasOwn(options.scene,explorerDraft.scene)){
        change.scene='';options=boardFilterValues(records,{...explorerDraft,...change});
      }
      if(key!=='tag'&&explorerDraft.tag&&!Object.hasOwn(options.tag,explorerDraft.tag))change.tag='';
      editBoard(change);
    }
    document.querySelector('#board-filter-'+key)?.focus({preventScroll:true});
  }else if(d.boardEarlier){
    const list=d.boardEarlier==='metric'?'metrics':'dimensions',keys=[...explorerDraft[list]],i=keys.indexOf(d.key);
    if(i>0){[keys[i-1],keys[i]]=[keys[i],keys[i-1]];editBoard({[list]:keys});}
  }else if(d.boardHistory)boardHistory(d.boardHistory==='undo');
  else if(d.boardField)placeBoardField(d.boardField,Object.hasOwn(boardDims,d.boardField)?'dimension':'metric');
  else if(d.addFilter)placeBoardField(d.addFilter,'filter');
  else if(d.clearBoard){
    clearBoardField(d.key,d.clearBoard);
    if(d.clearBoard==='filter')document.querySelector('#board-filter-add')?.focus({preventScroll:true});
  }
  else if(d.boardType)editBoard({display:d.boardType});
  else if('boardRun' in d){if(runBoardQuery()){
    const close=mobileBoardEditing&&window.matchMedia('(max-width:760px)').matches;
    if(close)mobileBoardEditing=false;
    renderDataBoard();
    if(close)document.querySelector('[data-board-config]').focus();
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
  return '<div class="saved-board-bar"><label>已保存看板 <select id="board-quick-open" '+(views.length?'':'disabled')+'><option value="">'+(modified?esc(current.name)+' · 已修改':views.length?'选择看板':'暂无已保存看板')+'</option>'+
    views.map(v=>'<option value="'+esc(v.id)+'" '+(v===current&&!modified?'selected':'')+'>'+esc(v.name)+'</option>').join('')+
    '</select></label><button type="button" class="outline" data-save-board>保存配置</button></div>';
}
function openBoardSave(){
  if(!boardReady(explorerDraft)){toast('请先选择至少一个维度和指标');return;}
  const previous=databaseRecords('boardViews').find(v=>v.id===openedBoardView);
  openDialog(dhead('保存看板配置')+'<form id="board-save-form"><div class="dbody"><label class="field">看板名称<input name="name" required maxlength="60" placeholder="例如：近 14 天分场景收入" value="'+esc(previous?.name||'')+'"></label>'+
    '<p>保存当前配置的维度、指标、筛选和图表设置。相对日期将随数据日期滚动。</p><p role="alert" class="library-error"></p></div><div class="actions"><button class="outline" type="button" data-close>取消</button><button class="primary" type="submit">'+(previous?'保存更改':'保存看板')+'</button></div></form>');
  const input=dialog.querySelector('[name="name"]');input.focus();input.select();
  if(previous)input.addEventListener('input',()=>{dialog.querySelector('[type="submit"]').textContent=input.value.trim()===previous.name?'保存更改':'另存为新看板';});
}
document.addEventListener('submit',async e=>{
  if(e.target.id!=='board-save-form')return;
  e.preventDefault();
  const form=e.target,button=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
  const name=form.elements.name.value.trim(),all=databaseRecords('boardViews'),same=all.find(v=>v.name===name);
  if(!name||same&&same.id!==openedBoardView){error.textContent=name?'该名称已被使用，请换一个名称。':'请输入看板名称。';return;}
  button.disabled=true;
  try{
    const query=boardSnapshot(explorerDraft);delete query.selected;
    const record={id:same?.id||crypto.randomUUID(),name,query,savedAt:new Date().toISOString()};
    await writeCollections({boardViews:[...all.filter(v=>v.id!==record.id),record]});
    openedBoardView=record.id;runBoardQuery();dialog.close();renderDataBoard();toast('看板已保存');
  }catch(err){error.textContent=err.message;}finally{button.disabled=false;}
});
document.addEventListener('click',e=>{if(e.target.closest('[data-save-board]'))openBoardSave();});
document.addEventListener('change',e=>{
  if(e.target.id!=='board-quick-open')return;
  const saved=databaseRecords('boardViews').find(v=>v.id===e.target.value);
  openedBoardView=saved?.id||'';
  if(saved){editBoard(boardSnapshot({...saved.query,selected:null}));runBoardQuery();mobileBoardEditing=false;}
  renderDataBoard();document.getElementById('board-quick-open')?.focus({preventScroll:true});
});
