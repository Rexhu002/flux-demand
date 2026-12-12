'use strict';

const explorerTypes={auto:'自动',line:'折线图',area:'面积图',bar:'柱状图',horizontal:'条形图',table:'明细表',combo:'组合图',pivot:'透视表',heat:'热力图'};
function selectedMetricOptions(options,metrics){return Object.fromEntries(Object.entries(options||{}).filter(([m])=>metrics.includes(m)));}
function boardSnapshot(q){return {dataset:'revenue',...analysisDefaults,...q,metricAgg:selectedMetricOptions(q.metricAgg,q.metrics),metricCalc:selectedMetricOptions(q.metricCalc,q.metrics),seriesStyle:Object.fromEntries(Object.entries(q.seriesStyle||{}).filter(([m])=>q.metrics.includes(m))),criteria:{...q.criteria},dimensions:[...q.dimensions],metrics:[...q.metrics],filters:[...q.filters]};}
Object.assign(dataBoard,analysisDefaults);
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
function captureMetricPicker(){
  const menu=document.querySelector('.metric-picker[open]');
  if(!menu?.open)return null;
  return {source:menu.dataset.source,field:document.activeElement?.dataset.boardMetric,scroll:menu.lastElementChild.scrollTop};
}
function restoreMetricPicker(state){
  if(!state||state.source!==explorerDraft.dataset)return;
  const menu=document.querySelector('.metric-picker');
  if(!menu)return;
  menu.open=true;
  positionBoardMenu(menu);
  const active=state.field&&menu.querySelector('[data-board-metric="'+CSS.escape(state.field)+'"]');
  (active||menu.firstElementChild).focus({preventScroll:true});
  menu.lastElementChild.scrollTop=state.scroll;
}
function refreshExplorer(){
  const scroll=document.querySelector('.board-shortcuts')?.scrollLeft||0;
  if(explorerUi.auto && runBoardQuery()){renderDataBoard();return;}
  const picker=captureMetricPicker();
  const pending=document.querySelector('.board-pending');
  if(pending)pending.hidden=!boardChanged();
  for(const button of document.querySelectorAll('[data-save-board]'))button.textContent=boardSaveLabel(button.dataset.saveBoard);
  const latest=revDay(reportToday(),-1),parts=explorerMarkup(boardSource().records,latest);
  for(const [selector,markup] of [['.saved-board-bar',savedBoardChoices()],['.explore-library',parts.library],['.explore-config',parts.config],['.explore-builder',parts.query],['.board-scope',parts.scope]]){
    const node=document.querySelector(selector);if(node)node.outerHTML=markup;
  }
  restoreMetricPicker(picker);
  const launch=document.querySelector('.studio-launch');if(launch)launch.innerHTML=icon('sliders')+esc(explorerTypes[explorerDraft.display])+'　›';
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
  if(change.metrics)for(const field of ['metricAgg','metricCalc','seriesStyle'])explorerDraft[field]=selectedMetricOptions(explorerDraft[field],change.metrics);
  if(!explorerDraft.metrics.includes(explorerDraft.rankMetric))explorerDraft.rankMetric=explorerDraft.metrics[0]||'';
  refreshExplorer();
}
function boardFieldName(k){return boardDims[k]||boardMeasures[k]?.[0]||'';}
function canPlaceBoardField(k,slot){
  return slot==='metric'?boardDatasets[explorerDraft.dataset].measures.includes(k):['dimension','axis','filter'].includes(slot)&&boardDatasets[explorerDraft.dataset].dims.includes(k);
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
      '<button type="button" draggable="true" data-board-field="'+k+'" '+(dimension?'':'aria-pressed="'+explorerDraft.metrics.includes(k)+'" ')+'title="'+(dimension?'拖入配置区，或点击用作维度':'拖入纵轴，或点击勾选、取消指标')+'"><span aria-hidden="true">'+(dimension?'▦':'#')+'</span>'+esc(name)+'</button></div>';
  }).join('')+'</section>';
}
function boardChip(key,slot,index,role){
  const move=index>0?'<button data-board-earlier="'+slot+'" data-key="'+key+'" aria-label="前移'+esc(boardFieldName(key))+'" title="前移">‹</button>':'';
  const q=explorerDraft,spec=boardDatasets[q.dataset],isMetric=slot==='metric';
  const official=spec.hive?.metrics[spec.measures.indexOf(key)];
  const field=official?(spec.hive.labels?.[official.field]||official.field):boardFieldName(key);
  const defaultName=official?'默认 · '+boardAggLabels[official.agg]:'默认口径';
  const options=isMetric?{'':defaultName,...Object.fromEntries(metricOperations(q,key).map(op=>[op,boardAggLabels[op]]))}:boardGrains;
  const value=isMetric?q.metricAgg?.[key]||'':q.grain;
  const select=(attrs,items,selected)=>'<select class="board-field-calc" '+attrs+'>'+Object.entries(items).map(([k,v])=>'<option value="'+k+'" '+(k===selected?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select>';
  let control='';
  if(isMetric){
    const calc=q.metricCalc?.[key]||'';
    const active=[value&&options[value],boardCalcLabels[calc]].filter(Boolean).join(' · ');
    control='<details class="board-metric-menu" name="board-shelf-menus"><summary class="board-caret metric-chip-trigger" aria-label="'+esc(field)+'计算设置" title="调整计算口径">'+
      '<span>'+esc(field)+'</span>'+(active?'<small class="board-active-calc">'+esc(active)+'</small>':'')+'</summary><div>'+
      '<label>聚合方式'+select('data-board-agg="'+esc(key)+'"',options,value)+'</label><label>结果计算'+select('data-board-calc="'+esc(key)+'"',{'':'原值',...boardCalcLabels},calc)+'</label></div></details>';
  }else if(key==='date')control=select('id="board-grain" aria-label="统计日时间粒度"',options,value);
  return '<span class="explore-chip '+slot+'">'+(role?'<b class="board-dimension-role">'+role+'</b>':'')+(isMetric?'':esc(field))+control+move+'<button data-clear-board="'+slot+'" data-key="'+key+'" aria-label="移除'+esc(boardFieldName(key))+'">×</button></span>';
}
function boardFilterMenu(key,label,value,items,headingHint=''){
  const trigger=headingHint?' class="board-row-label" title="'+esc(headingHint)+'" aria-label="'+esc(label+'，'+headingHint)+'"':'';
  return '<details class="board-filter-menu" name="board-shelf-menus"><summary id="board-filter-'+key+'"'+trigger+'>'+esc(label)+(value?' · '+esc(value):'')+'</summary><div class="board-filter-options">'+items+'</div></details>';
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
  const typeRows=records.filter(r=>boardAccept(q.adType,r.adType1||'未标注'));
  const scoped=typeRows.filter(r=>boardAccept(q.scene,r.scene));
  return {adType:options(records.map(r=>r.adType1||'未标注')),scene:options(typeRows.map(r=>r.scene)),tag:options(scoped.flatMap(r=>(r.customers||[]).map(c=>c.tag)))};
}
function explorerMarkup(records,latest){
  const q=explorerDraft,values=boardFilterValues(records,q);
  const filters=q.filters.map(k=>{
    const value=q.dataset==='revenue'?q[k]:q.criteria[k];
    const selected=Array.isArray(value)?value:value?[value]:[];
    const clear='<button type="button" data-filter-key="'+esc(k)+'" data-value="" '+(!selected.length?'disabled':'')+'>清空选择</button>';
    const remove='<button type="button" class="board-remove-filter" data-clear-board="filter" data-key="'+esc(k)+'" aria-label="移除'+esc(boardFieldName(k))+'筛选" title="移除此筛选">×</button>';
    const options=new Map(Object.entries(values[k]||{}));
    for(const v of selected)if(!options.has(v))options.set(v,v);
    const choices=[...options].map(([v,label])=>'<label><input type="checkbox" data-filter-multi="'+esc(k)+'" value="'+esc(v)+'" '+(selected.includes(v)?'checked':'')+'><span>'+esc(label)+'</span></label>').join('');
    return '<div class="board-filter-chip">'+boardFilterMenu(k,boardFieldName(k),selected.length>2?selected.length+' 项':selected.length?selected.join('、'):'全部',
      clear+'<div class="studio-multi">'+(choices||'<small>暂无可选值</small>')+'</div>')+remove+'</div>';
  }).join('');
  const available=Object.keys(values).filter(k=>!q.filters.includes(k));
  const filterHeading=available.length?boardFilterMenu('add','筛选','',available.map(k=>'<button type="button" data-add-filter="'+k+'">'+esc(boardFieldName(k))+'</button>').join(''),'选择筛选字段'):'<strong>筛选</strong>';
  const types=Object.entries(explorerTypes).map(([key,name])=>'<button type="button" class="chart-choice" data-board-type="'+key+'" aria-pressed="'+(q.display===key)+'">'+icon(({auto:'sliders',line:'chart',area:'layers',bar:'chart',horizontal:'list',table:'grid',combo:'chart',pivot:'grid',heat:'layers'})[key])+name+'</button>').join('');
  const shelf=(slot,name,keys,choices)=>{
    const axis=slot==='axis',remaining=choices.filter(k=>!keys.includes(k));
    const chips=keys.map((key,i)=>boardChip(key,axis?'dimension':'metric',i,axis&&keys.length>1?(i===0?'主维度':'分组'):'')).join('');
    if(!axis){
      const checks=choices.map(k=>'<label><input type="checkbox" data-board-metric="'+esc(k)+'" '+(keys.includes(k)?'checked':'')+'><span>'+esc(boardFieldName(k))+'</span></label>').join('');
      const picker='<details class="board-filter-menu metric-picker" name="board-shelf-menus" data-source="'+esc(q.dataset)+'"><summary id="board-filter-metric" title="选择指标" aria-label="选择纵轴指标" class="board-caret">'+name+'</summary><div class="board-filter-options studio-multi" role="group" aria-label="可选指标">'+checks+'</div></details>';
      return '<div class="explore-shelf" data-board-drop="metric">'+picker+'<div class="explore-filter-list">'+chips+'</div></div>';
    }
    const label=keys.length?'选择分组维度':'选择横轴维度';
    const heading=remaining.length?boardFilterMenu(slot,name,'',remaining.map(k=>'<button type="button" data-board-pick="'+slot+'" data-key="'+esc(k)+'">'+esc(boardFieldName(k))+'</button>').join(''),label):'<strong>'+name+'</strong>';
    return '<div class="explore-shelf" data-board-drop="'+slot+'">'+heading+'<div class="explore-filter-list">'+chips+'</div></div>';
  };
  const ready=boardReady(q),spec=boardDatasets[q.dataset];
  const first=spec.hive?revDay(latest,-3650):records.reduce((d,r)=>r.date<d?r.date:d,latest);
  const query='<div class="explore-builder">'+shelf('axis','横轴 X',q.dimensions,spec.dims)+shelf('metric','纵轴 Y',q.metrics,spec.measures)+'</div>';
  const message=explorerUi.message||(!ready?'请选择维度和指标':boardChanged()?'条件已更改，等待查询':'');
  const scope='<div class="board-scope"><div class="explore-shelf board-scope-fields" data-board-drop="filter">'+filterHeading+'<div class="explore-filter-list">'+
    boardDateControls(q,latest,first)+filters+'</div></div><div class="board-query"><span role="status">'+esc(message)+'</span>'+
     '<button type="button" data-board-history="undo" '+(boardPast.length?'':'disabled')+'>撤销</button><button type="button" data-board-history="redo" '+(boardFuture.length?'':'disabled')+'>重做</button>'+
    '<label><input type="checkbox" id="board-auto" '+(explorerUi.auto?'checked':'')+'> 自动查询</label><button type="button" class="'+(boardChanged()?'primary':'outline')+'" data-board-run '+(ready?'':'disabled')+'>查询</button></div></div>';
  const library='<aside class="pool explore-library"><h2>数据集字段</h2><label class="explore-search"><input type="search" aria-label="搜索字段" id="board-search" placeholder="搜索字段" value="'+esc(explorerUi.search)+'"></label>'+
    boardFields('维度',boardDatasets[q.dataset].dims)+boardFields('指标',boardDatasets[q.dataset].measures)+'</aside>';
  const check=(key,name,on,disabled=false)=>'<label class="studio-check">'+name+'<input type="checkbox" data-studio-option="'+key+'" '+(on?'checked ':'')+(disabled?'disabled':'')+'></label>';
  const template=q.dataset==='revenue'?boardSelect('board-template','分析模板',{'':'选择模板',...Object.fromEntries(Object.entries(analysisViews).map(([k,v])=>[k,v.label]))},''):'';
  const style=q.display==='combo'?q.metrics.map((m,i)=>{
    const v=comboSeries(q,m,i);
    const select=(attr,items)=>'<select aria-label="'+esc(boardFieldName(m))+' '+(attr==='type'?'图形':'坐标轴')+'" data-series-key="'+esc(m)+'" data-series-prop="'+attr+'">'+Object.entries(items).map(([k,label])=>'<option value="'+k+'" '+(k===v[attr]?'selected':'')+'>'+label+'</option>').join('')+'</select>';
    return '<div class="combo-series"><strong>'+esc(boardFieldName(m))+'</strong>'+select('type',{bar:'柱形',line:'折线'})+select('axis',{left:'左轴',right:'右轴'})+'</div>';
  }).join(''):'';
  const group=(key,title,body)=>'<details class="studio-tool" data-section="'+key+'" '+(boardSections.has(key)?'open':'')+'><summary>'+title+'</summary>'+body+'</details>';
  const chart='<div class="chart-options">'+types+'</div>'+style+group('appearance','显示设置',check('legend','显示图例',q.legend)+check('grid','显示网格线',q.grid)+check('labels','数据标签',q.labels));
  const dated=q.dimensions.includes('date'),canShare=additiveMeasure(q,q.rankMetric);
  const rank=boardSelect('board-rank-metric','分析指标',Object.fromEntries(q.metrics.map(k=>[k,boardFieldName(k)])),q.rankMetric)+boardSelect('board-sort','顺序',{default:'默认顺序',desc:'降序',asc:'升序'},q.sort)+boardSelect('board-limit','显示项数',{'0':'全部','3':'前 3 项','5':'前 5 项','10':'前 10 项'},q.limit);
  const p=boardPeriod(q,latest),periodUnit=p.days===1?'day':p.days===7&&grainStart(p.start,'week')===p.start?'week':p.start.endsWith('-01')&&revDay(p.end,1)===monthOffset(p.start,1)?'month':'range';
  const periodControl=boardSelect('board-period-unit','对比区间',{...(periodUnit==='range'?{range:'所选日期范围'}:{}),day:'完整自然日',week:'完整自然周',month:'完整自然月'},periodUnit);
  const analysis=group('rank','排序与排名',rank)+group('share','占比',check('share','计算占比',q.share&&canShare,!canShare)+boardSelect('board-share-base','分母范围',{all:'筛选后全部分组',visible:'当前展示分组'},q.shareBase)+check('others','其余合并为其他',q.others,q.limit==='0'||dated||q.dimensions.length!==1||!q.metrics.every(k=>additiveMeasure(q,k)))+(!canShare?'<small>请选择可加总的指标。</small>':''))+
    group('compare','同比 / 环比','<p>时间字段 · '+esc(spec.hive?.date||'统计日')+'</p>'+periodControl+check('previous','环比 · 上一周期',q.previous)+check('yoy','同比 · 去年同期',q.yoy)+'<small>整月按自然月对齐，其他范围环比取前一等长时段。</small>')+
    group('window','时间计算',check('running','累计值',dated&&canShare&&q.running,!dated||!canShare)+check('average','7 期移动平均',dated&&q.average,!dated)+(!dated?'<small>将统计日加入维度以启用。</small>':''))+template;
  const config='<div class="explore-config">'+(boardPanel==='chart'?chart:analysis)+'</div>';
  return {library,config,query,scope};
}
// null follows available space. A manual choice or saved view takes precedence.
let boardEditing=null,boardReadMode='chart',boardPanel='chart';
let boardSpaceObserver;
function boardColumns(width){
  // Reserve a 600px plot plus panel padding, borders, fields, inspector and gaps.
  if(width>=600+54+164+218+20)return 3;
  if(width>=600+30+164+10)return 2;
  return 1;
}
function boardLayout(space){
  if(!boardSpaceObserver&&typeof ResizeObserver!=='undefined'){
    boardSpaceObserver=new ResizeObserver(()=>{
      if(space.hidden||!space.clientWidth)return;
      const grid=space.querySelector('#board-explorer-layout');
      if(grid&&Number(grid.dataset.columns)!==boardColumns(space.clientWidth))renderDataBoard();
    });
    boardSpaceObserver.observe(space);
  }
  const columns=boardColumns(space.clientWidth);
  return {columns,editing:boardEditing??(columns===3)};
}
const boardSections=new Set(['rank','compare','appearance']);
document.addEventListener('toggle',e=>{const key=e.target.dataset?.section;if(key&&e.target.matches('.studio-tool')){if(e.target.open)boardSections.add(key);else boardSections.delete(key);}},true);
const analysisViews={
  trend:{label:'收入趋势',dimensions:['date'],metrics:['revenue'],display:'line',sort:'default'},
  placement:{label:'场景收入排名',dimensions:['scene'],metrics:['revenue'],display:'horizontal',sort:'desc'},
  efficiency:{label:'流量变现效率',dimensions:['date'],metrics:['impressions','ecpm'],display:'line',sort:'default'}
};
function boardPanelTabs(){
  return '<div class="board-panel-tabs" role="group" aria-label="查询配置">'+[['chart','图表'],['analysis','分析']].map(([k,label])=>
    '<button type="button" data-board-panel="'+k+'" aria-pressed="'+(boardPanel===k)+'">'+label+'</button>').join('')+'</div>';
}
function renderDataBoard(){
  const picker=captureMetricPicker();
  ensureHiveCatalog();
  const scroll=document.querySelector('.board-shortcuts')?.scrollLeft||0;
  destroyBoardChart();
  const endOfData=revDay(reportToday(),-1),sourceData=boardSource(),{records}=sourceData,q=dataBoard;
  const period=boardPeriod(q,endOfData);
  let rows=analysisGroups(records,q,period),coverage,pending='';
  if(q.dataset==='revenue'){
    const selected=records.filter(r=>boardAccept(q.adType,r.adType1||'未标注')&&boardAccept(q.scene,r.scene));
    const current=businessRange(selected,period.end,period.days);

    coverage=revenueSourceLabel(sourceData)+' · '+boardDateLabel(current.start,current.end)+' · 有记录 '+current.days+' / '+period.days+' 天';
  }else{

    if(q.dataset==='experiments'){
      const missing=boardPendingExperiments(trackedExperiments(),rows,q,period);
      if(missing.length)pending='<details class="board-missing pool"><summary>待出数 '+missing.length+' 项 · 所选期间无完整分组数据</summary>'+
        missing.map(item=>'<button type="button" class="scene-link" data-id="'+esc(item.id)+'">AD-'+esc(item.id)+' · '+esc(item.title)+'</button>').join('')+'</details>';
    }
    coverage=boardDatasets[q.dataset].name+' · '+boardDateLabel(period.start,period.end);
    if(q.dataset==='experiments')coverage+=' · 实验状态：'+(q.filters.includes('experimentState')&&q.criteria.experimentState||'全部');
  }
  let waiting=sourceData.loading,error=sourceData.error,stale=sourceData.stale;
  const totalsNeeded=q.previous||q.yoy||q.share;
  const allQuery={...q,dimensions:[]};
  boardTotal=totalsNeeded&&rows.length?periodGroups(records,allQuery,period)[0]||null:null;
  if(boardTotal&&q.share&&q.shareBase!=='visible'&&additiveMeasure(q,q.rankMetric)&&boardTotal.values[q.rankMetric])boardTotal.share=100;
  for(const kind of ['previous','yoy']){
    if(!q[kind]&&!Object.values(q.metricCalc||{}).includes(kind))continue;
    const prior=comparisonRange(period,kind);
    const history=boardDatasets[q.dataset].hive?hiveSource(q,prior):sourceData;
    waiting=waiting||history.loading;error=error||history.error;stale=stale||history.stale;
    if(!history.loading&&!history.error){
      comparisonValues(rows,analysisGroups(history.records,q,prior),q,period,prior,kind);
      if(boardTotal)boardTotal[kind]=periodGroups(history.records,allQuery,prior)[0]?.values||{};
    }
  }
  applyMetricCalculations(rows,q);
  if(boardTotal)applyMetricCalculations([boardTotal],q);
  renderedBoardRows=prepareAnalysis(rows,q);
  const {library,config,query,scope}=explorerMarkup(records,endOfData);
  const space=$('#dataset-space'),{columns,editing}=boardLayout(space);
  const toggle='<button type="button" class="studio-launch" data-board-config aria-controls="board-editor" aria-expanded="'+editing+'">'+icon('sliders')+esc(explorerTypes[explorerDraft.display])+'　›</button>';
  const result=error?'<p class="pool as-empty" role="alert">'+esc(error)+(stale?' <button type="button" class="outline" data-hive-reload>重新加载字段</button>':' <button type="button" class="outline" data-hive-retry>重试</button>')+'</p>':waiting?'<p class="pool as-empty" role="status">正在读取 Hive 数据…</p>':boardMarkup(renderedBoardRows,coverage,q.dataset==='revenue'&&!records.length&&!sourceData.demo&&!sourceData.mock);
  const selector=boardSelect('board-dataset','数据集',Object.fromEntries(Object.entries(boardDatasets).map(([k,v])=>[k,v.name])),q.dataset);
  const save=(mode)=>'<button type="button" class="outline" data-save-board="'+mode+'">'+boardSaveLabel(mode)+'</button>';
  const shortcuts='<div class="board-collection">'+savedBoardChoices()+'<div class="board-bar-actions">'+(openedBoardView?save('update'):'')+save('new')+'</div></div>';
  const fieldList=columns===1?'<details class="mobile-fields"><summary>数据字段</summary>'+library+'</details>':library;
  const datasetInfo=canViewSchedules()?'<a class="dataset-info-link" href="'+dataLink('datasets',{id:q.dataset})+'">数据集详情</a>':'';
  const fields='<aside class="studio-library"><div class="studio-source">'+selector+datasetInfo+'<div><span>图表类型</span>'+toggle+'</div></div>'+fieldList+'</aside>';
  const editor=editing?'<aside id="board-editor" class="studio-inspector"><header>'+boardPanelTabs()+'<button type="button" data-board-config aria-label="收起配置栏">«</button></header>'+config+'</aside>':'';
  space.innerHTML=shortcuts+boardBasisNotice()+'<div id="board-explorer-layout" class="studio-grid'+(editing?' editing':'')+'" data-columns="'+columns+'" data-panel="'+boardPanel+'">'+fields+editor+
    '<div class="studio-canvas"><div class="studio-shelves">'+query+scope+'</div>'+result+pending+'</div></div>';
  const strip=document.querySelector('.board-shortcuts');if(strip)strip.scrollLeft=scroll;
  restoreMetricPicker(picker);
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
  Object.assign(explorerDraft,analysisDefaults,query);runBoardQuery();
  boardPast.length=0;boardFuture.length=0;explorerUi.message='';
  revenueView.expanded=false;$('#revenue-monitor').classList.remove('expanded');
  view.nav='数据看板';history.pushState(null,'',window.location.pathname+window.location.search+'#dataset');render();
  document.getElementById('pagetitle')?.focus();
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
  Object.assign(explorerDraft,analysisDefaults,{dataset,criteria:{},dimensions:['date'],metrics:[metric],rankMetric:metric,filters:dataset==='revenue'?['adType']:[],
    adType:'',scene:'',tag:'',sort:'default',limit:'0',selected:null,display:'auto'},dataset==='experiments'?experimentBoardPreset():{});
  boardFromMockMonitor=false;openedBoardView='';explorerUi.search='';explorerUi.message='';
  boardPast.length=0;boardFuture.length=0;
  runBoardQuery();renderDataBoard();
}
function editFilterValue(key,value){
  const q=explorerDraft;
  if(q.dataset!=='revenue'){editBoard({criteria:{...q.criteria,[key]:value}});return;}
  const change={[key]:value},records=boardSource().records;
  for(const child of key==='adType'?['scene','tag']:key==='scene'?['tag']:[]){
    if(!q[child])continue;
    const options=boardFilterValues(records,{...q,...change})[child];
    const selected=[].concat(q[child]),keep=selected.filter(v=>Object.hasOwn(options,v));
    if(keep.length<selected.length){change[child]=keep.length>1?keep:keep[0]||'';explorerUi.message='已移除不适用的'+boardFieldName(child)+'筛选值';}
  }
  editBoard(change);
}
document.addEventListener('change',e=>{
  const el=e.target,id=el.id;
  if(el.dataset?.boardMetric){
    const key=el.dataset.boardMetric;
    if(el.checked)placeBoardField(key,'metric');else clearBoardField(key,'metric');
    return;
  }
  if(el.dataset?.boardAgg||el.dataset?.boardCalc){
    const agg=!!el.dataset.boardAgg,key=el.dataset.boardAgg||el.dataset.boardCalc,field=agg?'metricAgg':'metricCalc';
    const options={...explorerDraft[field]};
    if(el.value)options[key]=el.value;else delete options[key];
    editBoard({[field]:options});
    const next=document.querySelector('[data-board-'+(agg?'agg':'calc')+'="'+CSS.escape(key)+'"]');
    if(next){next.closest('details').open=true;next.focus({preventScroll:true});}return;
  }
  if(el.dataset?.filterMulti){
    const key=el.dataset.filterMulti,values=[...el.closest('details').querySelectorAll('input:checked')].map(input=>input.value);
    editFilterValue(key,values.length>1?values:values[0]||'');
    const menu=document.getElementById('board-filter-'+key)?.closest('details');
    if(menu){menu.open=true;[...menu.querySelectorAll('[data-filter-multi]')].find(input=>input.value===el.value)?.focus();}
    return;
  }
  if(el.dataset?.studioOption){editBoard({[el.dataset.studioOption]:el.checked});return;}
  if(el.dataset?.seriesKey){
    const m=el.dataset.seriesKey;
    editBoard({seriesStyle:{...explorerDraft.seriesStyle,[m]:{...comboSeries(explorerDraft,m,explorerDraft.metrics.indexOf(m)),[el.dataset.seriesProp]:el.value}}});return;
  }
  if(id==='board-dataset'){selectBoardDataset(el.value);document.getElementById(id)?.focus({preventScroll:true});return;}
  if(id==='board-period-unit'){
    const end=boardPeriod(explorerDraft,revDay(reportToday(),-1)).end;
    const grain=el.value;
    if(grain==='range')return;
    const current=grainStart(end,grain),last=revDay(grainNext(current,grain),-1);
    const through=last===end?end:revDay(current,-1),start=grainStart(through,grain);
    editBoard({grain,end:through,days:String(rangeOf(start,through).days)});return;
  }
  if(id==='board-template'){
    const recipe=analysisViews[el.value];if(!recipe)return;
    openedBoardView='';
    editBoard({dimensions:[...recipe.dimensions],metrics:[...recipe.metrics],display:recipe.display,sort:recipe.sort,rankMetric:recipe.metrics[0],limit:'0'});
    runBoardQuery();renderDataBoard();document.getElementById(id)?.focus({preventScroll:true});return;
  }
  const fields={'board-share-base':'shareBase','board-grain':'grain','board-sort':'sort','board-rank-metric':'rankMetric','board-limit':'limit','board-grid':'grid','board-legend':'legend'};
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
    boardPanel=tab.dataset.boardPanel;renderDataBoard();document.querySelector('[data-board-panel="'+boardPanel+'"]')?.focus({preventScroll:true});return;
  }
  const mode=e.target.closest('[data-board-read]');
  if(mode){
    boardReadMode=mode.dataset.boardRead;renderDataBoard();
    document.querySelector('[data-board-read="'+boardReadMode+'"]')?.focus({preventScroll:true});return;
  }
  if(e.target.closest('[data-board-table-jump]')){boardReadMode='detail';renderDataBoard();document.querySelector('#board-detail-heading')?.focus();return;}
  const config=e.target.closest('[data-board-config]');
  if(config){
    boardEditing=config.getAttribute('aria-expanded')==='false';renderDataBoard();
    document.querySelector('[data-board-config]').focus({preventScroll:true});return;
  }
  const opened=document.querySelector('details[name="board-shelf-menus"][open]');
  if(opened&&!opened.contains(e.target))opened.open=false;
  const b=e.target.closest('[data-board-pick],[data-filter-key],#board-custom-range,[data-board-days],[data-board-earlier],[data-board-history],[data-board-field],[data-add-filter],[data-clear-board],[data-board-type],[data-board-run],[data-board-row]');if(!b)return;
  explorerUi.message='';
  const d=b.dataset;
  if(d.boardPick){
    const slot=d.boardPick;
    placeBoardField(d.key,slot);
    const shelf=document.querySelector('[data-board-drop="'+slot+'"]');
    (shelf?.querySelector('.board-row-label')||shelf?.querySelector('[data-clear-board][data-key="'+CSS.escape(d.key)+'"]'))?.focus({preventScroll:true});
  }else if(b.id==='board-custom-range'){b.closest('details').open=false;openBoardDates(b);}
  else if(d.boardDays||d.filterKey){
    b.closest('details').open=false;
    const key=d.filterKey||'date';
    if(d.boardDays)editBoard({days:d.boardDays,end:''});
    else editFilterValue(key,d.value);
    document.querySelector('#board-filter-'+key)?.focus({preventScroll:true});
  }else if(d.boardEarlier){
    const list=d.boardEarlier==='metric'?'metrics':'dimensions',keys=[...explorerDraft[list]],i=keys.indexOf(d.key);
    if(i>0){[keys[i-1],keys[i]]=[keys[i],keys[i-1]];editBoard({[list]:keys});
      const selector='[data-key="'+CSS.escape(d.key)+'"]';
      (document.querySelector('[data-board-earlier]'+selector)||document.querySelector('[data-clear-board]'+selector))?.focus({preventScroll:true});
    }
  }else if(d.boardHistory)boardHistory(d.boardHistory==='undo');
  else if(d.boardField){
    const dimension=Object.hasOwn(boardDims,d.boardField);
    if(!dimension&&explorerDraft.metrics.includes(d.boardField))clearBoardField(d.boardField,'metric');
    else placeBoardField(d.boardField,dimension?'dimension':'metric');
    document.querySelector('[data-board-field="'+CSS.escape(d.boardField)+'"]')?.focus({preventScroll:true});
  }
  else if(d.addFilter)placeBoardField(d.addFilter,'filter');
  else if(d.clearBoard){
    clearBoardField(d.key,d.clearBoard);
    if(d.clearBoard==='filter')document.querySelector('#board-filter-add')?.focus({preventScroll:true});
  }
  else if(d.boardType){editBoard({display:d.boardType});document.querySelector('[data-board-type="'+d.boardType+'"]')?.focus({preventScroll:true});}
  else if('boardRun' in d){if(runBoardQuery()){
    if(boardDatasets[dataBoard.dataset].hive)resetHiveReads();
    renderDataBoard();
    document.querySelector('[data-board-run]')?.focus({preventScroll:true});
    if(window.matchMedia('(max-width:760px)').matches)document.querySelector('.studio-canvas .dataset-panel')?.scrollIntoView({block:'start'});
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

const boardMenuSelector='details[name="board-shelf-menus"]';
function positionBoardMenu(menu){
  const anchor=menu.firstElementChild.getBoundingClientRect(),panel=menu.lastElementChild;
  const width=document.documentElement.clientWidth,height=document.documentElement.clientHeight,gap=4,edge=8;
  const below=height-anchor.bottom-gap-edge,above=anchor.top-gap-edge;
  const up=below<Math.min(240,panel.scrollHeight+2)&&above>below;
  panel.style.maxHeight=Math.max(32,Math.min(300,up?above:below))+'px';
  panel.style.left=Math.max(edge,Math.min(anchor.left,width-panel.offsetWidth-edge))+'px';
  panel.style.top=(up?Math.max(edge,anchor.top-panel.offsetHeight-gap):anchor.bottom+gap)+'px';
}
document.addEventListener('toggle',e=>{
  if(e.target.open&&e.target.matches?.(boardMenuSelector))positionBoardMenu(e.target);
},true);
function repositionBoardMenu(e){
  const menu=document.querySelector(boardMenuSelector+'[open]');
  if(menu&&!menu.lastElementChild.contains(e.target instanceof Node?e.target:null))positionBoardMenu(menu);
}
window.addEventListener('resize',repositionBoardMenu);
document.addEventListener('scroll',repositionBoardMenu,true);
document.addEventListener('keydown',e=>{
  const menu=e.target.closest(boardMenuSelector+'[open]');
  if(e.key==='Escape'&&menu){menu.open=false;menu.firstElementChild.focus();e.preventDefault();}
});
document.addEventListener('focusin',e=>{
  const menu=document.querySelector(boardMenuSelector+'[open]');
  if(menu&&!menu.contains(e.target))menu.open=false;
});

// Store only the meaning of the fields this board consumes. A rename or reordering
// must not flag an unrelated change. Do not store connection strings or credentials.
function boardBasis(query){
  const spec=boardDatasets[query.dataset],def=spec?.hive;
  if(!def)return null;
  const keys=new Set(query.metrics);
  return {revision:def.revision||0,table:def.table,date:def.date,format:def.format,
    metrics:spec.measures.flatMap((id,i)=>keys.has(id)?[{id,agg:def.metrics[i].agg,unit:def.units?.[def.metrics[i].field]||''}]:[])};
}
function boardBasisChanges(saved){
  const prior=saved?.hiveBasis,now=saved&&boardBasis(saved.query);
  if(!prior||!now)return [];
  const changes=[];
  if(prior.table!==now.table)changes.push('底表 '+prior.table+' → '+now.table);
  if(prior.date!==now.date||prior.format!==now.format)changes.push('日期 '+prior.date+' ('+prior.format+') → '+now.date+' ('+now.format+')');
  const describe=m=>[hiveAggNames[m.agg]||m.agg,m.unit].filter(Boolean).join(' / ');
  for(const m of now.metrics){
    const old=Array.isArray(prior.metrics)&&prior.metrics.find(x=>x?.id===m.id);
    if(old&&(old.agg!==m.agg||old.unit!==m.unit))
      changes.push(boardFieldName(m.id)+' · '+describe(old)+' → '+describe(m));
  }
  return changes;
}
function boardBasisNotice(){
  const saved=openedBoardView&&databaseRecords('boardViews').find(v=>v.id===openedBoardView);
  if(!saved||saved.query.dataset!==dataBoard.dataset)return '';
  if(!saved.hiveBasis&&boardDatasets[saved.query.dataset]?.hive)return '<aside class="basis-change" role="status">此看板未留存历史口径，当前使用最新数据集。核对后可更新配置。</aside>';
  const changes=boardBasisChanges(saved);
  return changes.length?'<aside class="basis-change" role="status"><strong>已按当前数据集计算</strong> '+esc(changes.join(' / '))+
    '<small>核对后可更新看板配置，或另存为新看板。</small></aside>':'';
}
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
  const record=renameOnly?{...target,name}:{id:targetId||(crypto.randomUUID?.()||activityUuid()),name,query,source:boardSourceKind(),savedAt:new Date().toISOString()};
  if(!renameOnly&&boardDatasets[query.dataset]?.hive){
    record.hiveBasis=boardBasis(query);
    record.fieldLabels=Object.fromEntries([...query.dimensions,...query.metrics,...query.filters].map(k=>[k,boardFieldName(k)||k]));
  }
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
const hiveShelves={dimensions:'横轴',metrics:'指标',filters:'筛选'};
function hiveMissingFields(query,spec){
  return Object.entries(hiveShelves).flatMap(([shelf,label])=>{
    const available=shelf==='metrics'?spec.measures:spec.dims.filter(k=>shelf!=='filters'||k!=='date');
    return query[shelf].filter(k=>!available.includes(k)).map(key=>({shelf,label,key,available}));
  });
}
function repairHiveQuery(original,missing,choices){
  const query=boardSnapshot(original);
  for(const [i,{shelf,key,available}] of missing.entries()){
    const choice=choices[i];
    if(!choice||choice.field!==null&&!available.includes(choice.field))throw Error('请逐项选择替换字段或移除。');
    const field=choice.field;
    query[shelf]=query[shelf].flatMap(k=>k!==key?[k]:field?[field]:[]);
    if(shelf==='filters'){
      delete query.criteria[key];
      if(field)query.criteria[field]=choice.values;
    }
    if(shelf==='metrics'){
      for(const option of ['metricAgg','metricCalc','seriesStyle']){
        if(field&&Object.hasOwn(query[option],key))query[option][field]=query[option][key];
        delete query[option][key];
      }
      if(query.rankMetric===key)query.rankMetric=field;
    }
  }
  if(!query.metrics.length||!query.dimensions.length)throw Error('至少保留一个横轴和一个指标。');
  for(const shelf of Object.keys(hiveShelves))if(new Set(query[shelf]).size!==query[shelf].length)throw Error('同一栏不能重复使用一个字段。');
  if(!query.rankMetric)query.rankMetric=query.metrics[0];
  return query;
}
function reviewHiveFields(saved,spec,missing){
  const original=saved.query;
  const fields=missing.map(({shelf,label,key,available},i)=>{
    const fallback=key.replace(original.dataset+'_','');
    const name=saved.fieldLabels?.[key]||spec.hive.retiredLabels?.[fallback]||boardFieldName(key)||('旧字段 '+fallback);
    const raw=original.criteria?.[key],values=(Array.isArray(raw)?raw:[raw]).filter(v=>v!=null&&v!=='');
    const options=available.filter(k=>!original[shelf].includes(k)).map(k=>'<option value="'+esc(k)+'">'+esc(boardFieldName(k)||k)+'</option>').join('');
    return '<fieldset><legend>'+esc(label+' · '+name+'（已移除）')+'</legend>'+
      '<label class="field">处理方式<select name="field'+i+'" required><option value="">请选择</option>'+options+'<option value="remove">'+(shelf==='filters'?'移除此筛选，放开该限制':'移除这项')+'</option></select></label>'+
      (shelf==='filters'?'<label class="field">筛选值（每行一个）<textarea name="values'+i+'" rows="2">'+esc(values.join('\n'))+'</textarea></label>':'')+'</fieldset>';
  }).join('');
  openDialog(dhead('修复看板字段',saved.name)+'<form id="board-repair"><div class="dbody"><p>底表字段已变化。请核对下面各项，再运行查询。</p>'+fields+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button type="button" class="outline" data-close>取消</button><button class="primary">按此配置查看</button></div></form>');
  const form=dialog.querySelector('#board-repair');
  form.onchange=()=>missing.forEach(({shelf},i)=>{if(shelf==='filters')form.elements['values'+i].disabled=form.elements['field'+i].value==='remove';});
  form.onsubmit=e=>{
    e.preventDefault();
    try{
      if(boardDatasets[original.dataset]!==spec||!saved.live&&databaseRecords('boardViews').find(v=>v.id===saved.id)!==saved)throw Error('配置已更新，请重新打开看板。');
      const choices=missing.map(({shelf,key},i)=>{
        const value=form.elements['field'+i].value,field=value==='remove'?null:value;
        const raw=original.criteria?.[key],old=(Array.isArray(raw)?raw:[raw]).filter(v=>v!=null&&v!=='');
        const text=shelf==='filters'?form.elements['values'+i].value:'';
        const values=text===old.join('\n')?old:text.split('\n').map(s=>s.trim()).filter(Boolean);
        if(shelf==='filters'&&field&&old.length&&!values.length)throw Error('请填写替换后的筛选值，或明确选择移除此筛选。');
        return {field,values};
      });
      const query=repairHiveQuery(original,missing,choices);
      dialog.close();openSavedBoardQuery(saved,query);
      toast('已按修复配置查看。可在编辑中更新原看板或另存。');
    }catch(error){form.querySelector('[role=alert]').textContent=error.message;}
  };
}
function activateSavedBoard(id){
  const saved=databaseRecords('boardViews').find(v=>v.id===id);
  if(!saved)return;
  if(saved.source==='hiveDemo'&&!demoMode||saved.source==='workspace'&&demoMode){
    toast('此配置使用'+(saved.source==='hiveDemo'?'模拟 Hive':'工作区经营日报')+'，请在对应空间打开。');return;
  }
  if(saved.query.dataset&&!Object.hasOwn(boardDatasets,saved.query.dataset)){
    toast(hiveCatalog?.loading?'正在读取数据集，请稍后重试':hiveCatalog?.error||'当前空间找不到这个数据集');return;
  }
  const query=saved.query,spec=boardDatasets[query.dataset];
  const missing=spec?.hive?hiveMissingFields(query,spec):[];
  if(missing.length){reviewHiveFields(saved,spec,missing);return;}
  openSavedBoardQuery(saved,query);
}
function openSavedBoardQuery(saved,query){
  rememberBoardSession(query.dataset||'revenue');
  boardFromMockMonitor=saved.source==='monitorSample';
  openedBoardView=saved.id;
  boardPast.length=0;boardFuture.length=0;explorerUi.search='';explorerUi.message='';
  Object.assign(explorerDraft,boardSnapshot({...query,selected:null}));runBoardQuery();
  boardEditing=false;boardReadMode='chart';renderDataBoard();
  document.getElementById('board-view-'+saved.id)?.focus({preventScroll:true});
}
document.addEventListener('click',e=>{
  const shortcut=e.target.closest('[data-open-board]');
  if(shortcut)activateSavedBoard(shortcut.dataset.openBoard);
});
