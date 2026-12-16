'use strict';

const dataBoard={dataset:'revenue',criteria:{},dimensions:['date'],metrics:['revenue'],rankMetric:'revenue',selected:null,days:'7',end:'',adType:'',scene:'',display:'auto',tag:'',filters:['adType'],sort:'default',limit:'0',legend:true,grid:true};
const boardDims={adType:'广告类型',scene:'广告场景',date:'统计日',tag:'客户 showtag'};
const boardMeasures={
  revenue:['日均收入','元/日'],impressions:['日均展现','次/日'],clicks:['日均有效点击','次/日'],
  ecpm:['展示 eCPM','元'],ctr:['有效点击率','%'],acp:['ACP','元']
};
const boardDatasets={
  revenue:{name:'经营日报',dims:Object.keys(boardDims),measures:Object.keys(boardMeasures),metric:'revenue'},
  demands:{name:'需求登记明细',dims:['date','state','priority','category','demand'],measures:['demandCount'],metric:'demandCount'},
  experiments:{name:'实验分组日报',dims:['date','demand','stage','pair','placement','experimentState'],measures:['controlCost','treatmentCost','spendDiff','completeDays','cpaDiff','samples','demandCount'],metric:'spendDiff'}
};
Object.assign(boardDims,{state:'当前状态',priority:'优先级',category:'策略方向',demand:'需求编号',stage:'实验段',pair:'对照 / 实验 SID',experimentState:'实验状态',placement:'流量版位'});
Object.assign(boardMeasures,{demandCount:['需求数','个'],samples:['分组观测数','条'],controlCost:['对照组日均消耗','元'],treatmentCost:['实验组日均消耗','元'],completeDays:['完整观测日','天'],spendDiff:['等流量消耗变化','%'],cpaDiff:['CPA 相对变化','%']});
const boardDatasetCache=new Map();
function boardDatasetRecords(dataset,demands,through){
  const cache=boardDatasetCache.get(dataset);
  if(cache?.demands===demands&&cache.through===through)return cache.records;
  const records=[];
  for(const row of demands){
    const demand='AD-'+row.id,title=row.title;
    if(dataset==='demands'){
      const created=new Date(row.created);
      if(!Number.isFinite(created.getTime()))continue;
      const date=activityDayFormat.format(created);
      if(date<=through)records.push({date,demand,title,state:row.state,priority:row.priority,category:row.cat||'未标注'});
    }else{
      for(const stage of allSegments(row))for(const group of scopedMetricGroups(stage)){
        for(const day of groupDays(stage,group,{start:stage.start||'',through})){
          const {metrics}=periodMetrics(group,[day]);
          records.push({date:day.date,demand,title,experimentState:row.state,stage:'第 '+stage.number+' 段',pair:group.controlSid+' / '+group.sid,
            group,day,placement:group.placement||'未标注',spendDiff:metrics.cost.change,cpaDiff:metrics.cpa.change});
        }
      }
    }
  }
  boardDatasetCache.set(dataset,{demands,through,records});
  return records;
}
function boardAccept(selection,value){
  return Array.isArray(selection)?!selection.length||selection.includes(value):!selection||selection===value;
}
function boardPendingExperiments(demands,groups,q,period){
  const withData=new Set(groups.flatMap(g=>g.records.map(r=>r.demand)));
  const filter=k=>q.filters.includes(k)?q.criteria?.[k]:'';
  return demands.filter(row=>{
    const demand='AD-'+row.id;
    if(row.archived||!hasLinkedExperiment(row)||withData.has(demand)||
      !boardAccept(filter('demand'),demand)||!boardAccept(filter('experimentState'),row.state))return false;
    return allSegments(row).some(stage=>{
      const start=[stage.expStartMode!=='inherit'&&stage.start,stage.launchDate,stage.expStart].filter(Boolean).sort().at(-1);
      const end=[stage.closed,stage.expEnd].filter(Boolean).sort()[0];
      if(start&&start>period.end||end&&end<period.start||!boardAccept(filter('stage'),'第 '+stage.number+' 段'))return false;
      const place=filter('placement'),pair=filter('pair'),arms=knownArms(stage);
      const knownPlace=!place||trackPlacements(stage).some(p=>boardAccept(place,p))||(stage.metricGroups||[]).some(g=>boardAccept(place,g.placement));
      return knownPlace&&(!pair||arms.some(a=>a.role==='control'&&arms.some(b=>b.role==='treatment'&&boardAccept(pair,a.sid+' / '+b.sid))));
    });
  });
}
function workspaceBoardGroups(records,q,period){
  const groups=new Map();
  for(const record of records){
    if(record.date<period.start||record.date>period.end||q.filters.some(k=>!boardAccept(q.criteria?.[k],record[k])))continue;
    const id=JSON.stringify(q.dimensions.map(k=>record[k]));
    if(!groups.has(id))groups.set(id,{id,fields:record,label:q.dimensions.map(k=>record[k]).join(' / '),records:[]});
    groups.get(id).records.push(record);
  }
  for(const group of groups.values()){
    const data=group.records;
    if(boardDatasets[q.dataset]?.hive){group.values=hiveValues(boardDatasets[q.dataset],data,q.metricAgg);continue;}
    group.values={samples:data.length,demandCount:new Set(data.map(r=>r.demand)).size,
      spendDiff:data.length===1?data[0].spendDiff:null,cpaDiff:data.length===1?data[0].cpaDiff:null};
    if(q.dataset==='experiments'&&data.every(r=>r.group===data[0].group)){
      const {metrics}=periodMetrics(data[0].group,data.map(r=>r.day));
      Object.assign(group.values,{controlCost:metrics.cost.control,treatmentCost:metrics.cost.treatment,
        spendDiff:metrics.cost.change,cpaDiff:metrics.cpa.change,completeDays:data.length});
    }else if(q.dataset==='experiments')group.mixed=true;
    for(const [key,op] of Object.entries(q.metricAgg||{})){
      group.values[key]=aggregateBoardRecords(data,record=>{
        if(['samples','completeDays','demandCount'].includes(key))return 1;
        if(key==='controlCost'||key==='treatmentCost'){
          const {metrics}=periodMetrics(record.group,[record.day]);
          return key==='controlCost'?metrics.cost.control:metrics.cost.treatment;
        }
        return record[key];
      },op);
    }
  }
  return [...groups.values()];
}
let boardChart=null,chartLibrary=null;
function destroyBoardChart(){boardChart?.destroy();boardChart=null;}

function boardValue(observations,key,days){
  if(!observations.length)return null;
  const sum=k=>observations.every(x=>Number.isFinite(x[k]))?observations.reduce((n,x)=>n+x[k],0):null;
  if(['revenue','impressions','clicks'].includes(key)){
    const total=sum(key);return total==null?null:total/days;
  }
  if(key==='ecpm'){const revenue=sum('revenue');return revenue==null?null:ratioOf(revenue*1000,sum('impressions'));}
  if(key==='ctr'){
    const clicks=sum('clicks');return clicks==null?null:ratioOf(clicks*100,sum('impressions'));
  }
  return ratioOf(sum('revenue'),sum('clicks'));
}

function boardGroups(current,dimensions,metrics,filterTag='',metricAgg={}){
  const byDay=dimensions.includes('date'),byTag=dimensions.includes('tag');
  const days=byDay?1:current.daily.length;
  const groups=new Map(),categories=new Map(),expectedSlices=new Map();
  const coverageDimensions=dimensions.filter(key=>key==='scene'||key==='adType');
  const coverageKey=fields=>JSON.stringify(coverageDimensions.map(key=>fields[key]));
  function group(fields){
    const id=JSON.stringify(dimensions.map(k=>fields[k]));
    if(!groups.has(id))groups.set(id,{id,fields,records:[]});
    return groups.get(id);
  }
  for(const r of current.selected){
    const adType=r.adType1||'未标注';
    const coverage=coverageKey({adType,scene:r.scene});
    if(!expectedSlices.has(coverage))expectedSlices.set(coverage,new Set());
    expectedSlices.get(coverage).add(revenueSliceKey(r));
    let entries=byTag||filterTag?(r.customers||[]).filter(c=>boardAccept(filterTag,c.tag)):[r];
    if(Array.isArray(filterTag)&&!byTag&&entries.length){
      const total=key=>entries.every(c=>Number.isFinite(c[key]))?entries.reduce((s,c)=>s+c[key],0):null;
      entries=[{tag:filterTag.join('、'),revenue:total('revenue'),clicks:total('clicks')}];
    }
    for(const source of entries){
      const fields={adType,scene:r.scene,date:r.date,tag:source.tag};
      categories.set(JSON.stringify(dimensions.filter(k=>k!=='date').map(k=>fields[k])),fields);
      group(fields).records.push({date:r.date,scene:r.scene,adType,workstreamId:r.workstreamId,tag:source.tag,revenue:source.revenue,
        impressions:source===r?r.impressions:null,clicks:source===r?r.traffic?.effectiveClicks:source.clicks});
    }
  }
  if(byDay){
    if(dimensions.length===1 && !categories.size)categories.set('[]',{});
    for(const fields of categories.values())for(const {date} of current.daily)group({...fields,date});
  }
  return [...groups.values()].map(g=>{
    const expected=days*(expectedSlices.get(coverageKey(g.fields))?.size||0);
    const values={};
    for(const metric of metrics){
      const op=metricAgg?.[metric];
      values[metric]=expected>0&&g.records.length===expected?(op?aggregateBoardRecords(g.records,r=>boardValue([r],metric,1),op):boardValue(g.records,metric,days)):null;
    }
    return {...g,expected,values,label:dimensions.map(k=>g.fields[k]).join(' / ')};
  });
}

function boardSelect(id,label,items,value){
  return '<label>'+label+' <select id="'+id+'">'+Object.entries(items).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}
function boardDetail(g){
  if(boardDatasets[dataBoard.dataset]?.hive)return hiveDetails(g,boardDatasets[dataBoard.dataset]);
  if(dataBoard.dataset!=='revenue'){
    const keys=boardDatasets[dataBoard.dataset].dims;
    const experiment=dataBoard.dataset==='experiments';
    const headers=[...keys.map(k=>boardDims[k]),'需求名称',...(experiment?['消耗相对变化（%）','CPA 相对变化（%）']:[])];
    const records=g.records.map(r=>[...keys.map(k=>r[k]),r.title,...(experiment?[groupNumber(r.spendDiff),groupNumber(r.cpaDiff)]:[])]);
    return '<div class="board-raw"><h3>来源明细</h3>'+monitorTable(headers,records)+'</div>';
  }
  const customer=dataBoard.dimensions.includes('tag')||!!dataBoard.tag;
  const showScope=g.records.some(r=>r.workstreamId);
  const headers=['统计日','广告类型','广告场景',...(showScope?['业务线']:[]),...(customer?['客户 showtag']:[]),'收入（元）',...(customer?[]:['展现']),'有效点击'];
  const body=[...g.records].sort((a,b)=>b.date.localeCompare(a.date)||a.scene.localeCompare(b.scene)||a.adType.localeCompare(b.adType)||(a.workstreamId||'').localeCompare(b.workstreamId||'')).map(r=>
    [r.date,r.adType,r.scene,...(showScope?[r.workstreamId||'未指定']:[]),...(customer?[r.tag]:[]),groupNumber(r.revenue),...(customer?[]:[groupNumber(r.impressions)]),groupNumber(r.clicks)]);
  return '<div class="board-raw"><h3>'+esc(g.label)+' · 来源明细</h3>'+monitorTable(headers,body)+'</div>';
}
function boardValueCoverage(rows,q,period){
  // Count visible cells after calculation, not raw records. A genuine zero is present.
  const daily=q.dimensions.length===1&&q.dimensions[0]==='date'&&(!q.grain||q.grain==='day')&&q.limit==='0';
  const total=daily?period.days:rows.length;
  return q.metrics.map(key=>({key,total,daily,count:rows.reduce((n,row)=>n+Number(Number.isFinite(row.values[key])),0)}));
}
function boardMarkup(rows,coverageLabel,unconnected=false){
  const {dimensions,metrics}=dataBoard,customer=dimensions.includes('tag')||!!dataBoard.tag;
  const detail=dataBoard.display==='table'||boardReadMode==='detail';
  const period=boardPeriod(dataBoard,revDay(reportToday(),-1)),columns=analysisColumns(dataBoard,period);
  const tableRows=(detail||columns.length)?rows.map((g,i)=>{
    const opened=dataBoard.selected===g.id;
    const fields=dimensions.map((key,j)=>{
      const label=esc(key==='demand'&&g.fields.title?g.fields[key]+' · '+g.fields.title:g.fields[key]);
      return j?'<td>'+label+'</td>':'<th scope="row"><button type="button" class="scene-link" data-board-row="'+i+'" aria-expanded="'+opened+'">'+label+'</button></th>';
    }).join('');
    const cells=metrics.map(k=>'<td>'+groupNumber(g.values[k])+'</td>').join('');
    const coverage=dataBoard.dataset==='revenue'?g.records.length+'/'+g.expected:g.records.length;
    return '<tr>'+fields+cells+columns.map(c=>'<td>'+esc(c.value(g))+'</td>').join('')+'<td>'+coverage+'</td></tr>'+(opened?'<tr><td colspan="'+(dimensions.length+metrics.length+columns.length+1)+'">'+boardDetail(g)+'</td></tr>':'');
  }).join(''):'';
  const headers=[...dimensions.map(k=>boardDims[k]),...metrics.map(k=>metricPresentation(dataBoard,k).filter(Boolean).join(' · ')+(dataBoard.yoy||dataBoard.previous?' · '+boardDateLabel(period.start,period.end):'')),...columns.map(c=>c.label),dataBoard.dataset==='revenue'?'记录覆盖':'来源记录数'];
  const foot=boardTotal&&columns.length?'<tfoot><tr><th colspan="'+dimensions.length+'">全部分组汇总</th>'+metrics.map(k=>'<td>'+groupNumber(boardTotal.values[k])+'</td>').join('')+columns.map(c=>'<td>'+esc(c.value(boardTotal))+'</td>').join('')+'<td>'+boardTotal.records.length+'</td></tr></tfoot>':'';
  const table='<div class="monitor-scroll dataset-table"><table><thead><tr>'+headers.map(name=>'<th scope="col">'+esc(name)+'</th>').join('')+'</tr></thead><tbody>'+tableRows+'</tbody>'+foot+'</table></div>';
  const single=dataBoard.display==='auto'&&rows.length===1&&metrics.length===1;
  const value=single?'<div class="board-single"><strong>'+esc(groupNumber(rows[0].values[metrics[0]],metricPresentation(dataBoard,metrics[0])[1]))+'</strong><span>'+
    esc(rows[0].label)+' · '+(dataBoard.dataset==='revenue'?'记录覆盖 '+rows[0].records.length+'/'+rows[0].expected:'来源记录 '+rows[0].records.length+' 条')+'</span></div>':'';
  const unavailable=customer&&metrics.some(k=>['ecpm','impressions','ctr'].includes(k));
  const caption=[coverageLabel,boardDatasets[dataBoard.dataset].hive?'按当前指标口径聚合':dataBoard.dataset==='experiments'?'每条为一个实验段、SID 配对和版位的完整日观测。同一 SID 配对和版位按完整日汇总；不同实验分组分别计算':dataBoard.dataset==='demands'?'按登记日统计，状态为当前状态':customer?'客户侧明细':'流量侧经营数据',dataBoard.limit!=='0'?'Top '+dataBoard.limit:'',unavailable?'客户明细缺少展现量，相关指标显示 —':''].filter(Boolean).join(' · ');
  const viewName=openedBoardView&&databaseRecords('boardViews').find(v=>v.id===openedBoardView)?.name;
  const title=viewName||metrics.map(k=>metricPresentation(dataBoard,k)[0]).join('、');
  const axes='按'+dimensions.map(k=>boardDims[k]).join(' / ')+'查看';
  const modes=rows.length&&dataBoard.display!=='table'?'<div class="board-read-switch" role="group" aria-label="结果显示方式">'+
    [['chart','图表','chart'],['detail','明细','list']].map(([k,label,glyph])=>'<button type="button" data-board-read="'+k+'" aria-pressed="'+((detail?'detail':'chart')===k)+'">'+icon(glyph)+label+'</button>').join('')+'</div>':'';
  const exportButton=rows.length&&boardCanDownload()?'<button type="button" class="outline" data-board-xlsx="'+period.end+'" title="导出当前查询结果和筛选条件（Excel）">'+icon('download')+'导出数据</button>':'';
  const header='<header class="board-result-heading"><div><div class="board-grain">'+esc(axes)+'</div><h2>'+esc(title)+'</h2></div><div class="board-result-tools">'+modes+exportButton+'</div></header>';
  const notes='<footer class="board-result-notes">'+esc(caption)+'</footer>';
  const drill=rows.some(g=>g.mixed)?'<p>当前粒度包含多个实验分组。<button type="button" class="scene-link" data-expand-sid>按 SID 和版位展开</button></p>':'';
  let content='<p class="rev-empty">所选范围没有记录。可调整日期或筛选条件后重新查询。</p>';
  if(unconnected)content='<p class="rev-empty">尚未接入经营数据。'+(canViewSchedules()?'<a href="#data/sources">查看数据源设置</a>':'请联系管理员接入经营数据。')+'</p>';
  const counts=boardValueCoverage(rows,dataBoard,period);
  const coverage=rows.length&&counts.some(m=>m.count<m.total)?'<div class="board-coverage" role="status">'+counts.map(m=>
    '<span class="'+(m.count<m.total?'incomplete':'')+'">'+esc(metricPresentation(dataBoard,m.key)[0])+' '+m.count+'/'+m.total+(m.daily?' 天':' 组')+'有值</span>').join('')+'</div>':'';
  if(rows.length){
    if(detail)content='<div class="board-detail-intro"><h3 id="board-detail-heading" tabindex="-1">指标明细 · '+rows.length+' 项</h3><small>点击第一列查看来源记录。缺数或无法计算时显示 —</small></div>'+table;
    else if(['pivot','heat'].includes(dataBoard.display))content=boardMatrix(rows,dataBoard.display==='heat');
    else if(!counts.some(m=>m.count))content='<p class="rev-empty">有来源记录，但所选指标都缺值或无法计算。请查看明细核对。</p>';
    else if(single)content=value;
    else content=boardMetricSummary(rows)+'<div class="dataset-plot"><small class="board-load" role="status">图表加载中…</small><canvas id="dataset-plot" role="img" aria-label="指标图表，切换到明细可查看具体数值"></canvas></div><div id="board-series"></div>';
  }
  if(!detail&&columns.length&&rows.length)content+='<h3>分析明细</h3>'+table;
  return '<section class="pool monitor-panel dataset-panel">'+header+'<small class="board-pending" '+(boardChanged()?'':'hidden')+'>当前结果来自上次查询</small>'+drill+coverage+content+notes+'</section>';
}

function boardMetricSummary(rows){
  // A dated aggregate has a single value per metric only at daily grain.
  if(dataBoard.grain&&dataBoard.grain!=='day'||dataBoard.dimensions.length!==1||dataBoard.dimensions[0]!=='date'||dataBoard.limit!=='0')return '';
  const latest=rows.reduce((last,row)=>row.records.length&&(!last||row.fields.date>last.fields.date)?row:last,null);
  if(!latest)return '';
  const items=dataBoard.metrics.map(key=>{
    const [name,unit]=metricPresentation(dataBoard,key);
    return '<div><dt>'+esc(name)+'</dt><dd>'+esc(groupNumber(latest.values[key]))+' <small>'+esc(unit||'')+'</small></dd></div>';
  }).join('');
  return '<div class="board-latest"><span>最近数据日 <time>'+esc(latest.fields.date)+'</time></span><dl>'+items+'</dl></div>';

}

function loadBoardLibrary(){
  if(window.Chart)return Promise.resolve(window.Chart);
  if(!chartLibrary)chartLibrary=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='chartjs-vendor.js';
    script.onload=()=>window.Chart?resolve(window.Chart):reject(Error('图表库不可用'));
    script.onerror=()=>reject(Error('图表加载失败'));document.head.appendChild(script);
  }).catch(error=>{chartLibrary=null;throw error;});
  return chartLibrary;
}
let renderedBoardRows=[],boardTotal=null;
function showBoardRow(index,scroll=false){
  const row=renderedBoardRows[index];if(!row)return;
  dataBoard.selected=dataBoard.selected===row.id?null:row.id;
  boardReadMode='detail';renderDataBoard();
  const item=document.querySelector('[data-board-row="'+index+'"]');
  item?.focus({preventScroll:true});if(scroll)item?.scrollIntoView({block:'center'});
}
function boardChartSeries(rows){
  const [axis,...breakdowns]=dataBoard.dimensions;
  const labels=[...new Set(rows.map(row=>row.fields[axis]))];
  if(axis==='date')labels.sort();
  const positions=new Map(labels.map((v,i)=>[v,i]));
  const series=new Map();
  rows.forEach((row,index)=>{
    const group=breakdowns.map(key=>row.fields[key]);
    const key=JSON.stringify(group);
    if(!series.has(key))series.set(key,{label:group.join(' / '),indices:Array(labels.length).fill(null)});
    series.get(key).indices[positions.get(row.fields[axis])]=index;
  });
  const horizontal=dataBoard.display==='horizontal',valAxis=horizontal?'x':'y',scales={};
  scales[horizontal?'y':'x']={grid:{display:dataBoard.grid},ticks:{autoSkip:true,maxTicksLimit:12}};
  const visibleMetrics=dataBoard.metrics.filter(k=>rows.some(r=>Number.isFinite(r.values[k])));
  const units=[...new Set(visibleMetrics.map(k=>metricPresentation(dataBoard,k)[1]))];
  units.forEach((unit,i)=>{
    scales[valAxis+i]={axis:valAxis,type:'linear',position:horizontal?(i%2?'top':'bottom'):(i%2?'right':'left'),
      beginAtZero:true,grid:{display:dataBoard.grid&&i===0},title:{display:true,text:unit}};
  });
  const colors=['#aa5934','#527255','#416d8b','#966184','#987631','#4b8181','#755b9d','#966152'];
  const datasets=[];
  for(const group of series.values())for(const metric of visibleMetrics){
    if(!group.indices.some(i=>i!=null&&Number.isFinite(rows[i].values[metric])))continue;
    const [name,unit]=metricPresentation(dataBoard,metric),color=colors[datasets.length%colors.length],area=dataBoard.display==='area';
    const combo=dataBoard.display==='combo'?comboSeries(dataBoard,metric,dataBoard.metrics.indexOf(metric)):null;
    const axisId=combo?'combo'+combo.axis+units.indexOf(unit):valAxis+units.indexOf(unit);
    if(combo)scales[axisId]={...scales[valAxis+units.indexOf(unit)],position:combo.axis};
    datasets.push({...(combo?{type:combo.type,order:combo.type==='line'?0:1}:{}),label:[group.label,name].filter(Boolean).join(' · '),unit,rowIndices:group.indices,
      data:group.indices.map(i=>i===null?null:rows[i].values[metric]),[valAxis+'AxisID']:axisId,
      borderColor:color,backgroundColor:color+(area?'20':'dd'),borderWidth:2,fill:area,spanGaps:false,pointRadius:3,pointHoverRadius:5});
  }
  if(dataBoard.display==='combo')units.forEach((_,i)=>delete scales[valAxis+i]);
  return {labels,datasets,scales};
}
async function mountBoardChart(rows){
  const canvas=document.querySelector('#dataset-plot');
  if(!canvas?.getContext)return;
  try{
    const Chart=await loadBoardLibrary();
    if(!canvas.isConnected||view.nav!=='数据看板')return;
    const {labels,datasets,scales}=boardChartSeries(rows);
    const line=['line','area'].includes(dataBoard.display)||(dataBoard.display==='auto'&&dataBoard.dimensions[0]==='date'&&labels.length>1);
    const externalLegend=dataBoard.legend&&datasets.length>8;
    boardChart=new Chart(canvas,{type:line?'line':'bar',data:{labels,datasets},plugins:dataBoard.labels?[{
      id:'boardDataLabels',afterDatasetsDraw(chart){
        const ctx=chart.ctx;ctx.save();ctx.fillStyle='#39483d';ctx.font='11px sans-serif';ctx.textAlign='center';
        chart.data.datasets.forEach((ds,i)=>{if(chart.isDatasetVisible(i))chart.getDatasetMeta(i).data.forEach((point,j)=>{
          if(Number.isFinite(ds.data[j]))ctx.fillText(groupNumber(ds.data[j]),point.x,Math.max(12,point.y-6));
        });});ctx.restore();
      }
    }]:[],
      options:{indexAxis:dataBoard.display==='horizontal'?'y':'x',responsive:true,maintainAspectRatio:false,animation:false,
        interaction:{mode:'index',intersect:false},scales,
        plugins:{legend:{display:dataBoard.legend&&!externalLegend},tooltip:{mode:datasets.length>8?'nearest':'index',callbacks:{
          label:item=>item.dataset.label+'　'+groupNumber(item.parsed[dataBoard.display==='horizontal'?'x':'y'])+' '+item.dataset.unit
        }}},
        onClick:event=>{
          const hit=boardChart.getElementsAtEventForMode(event,'nearest',{intersect:true},false)[0];
          if(hit){const index=datasets[hit.datasetIndex].rowIndices[hit.index];if(index!=null)showBoardRow(index,true);}
        }
      }});
    canvas.parentElement.querySelector('.board-load')?.remove();
    if(externalLegend){
      const legend=document.querySelector('#board-series');
      legend.innerHTML=datasets.map((s,i)=>'<button type="button" data-series="'+i+'" aria-pressed="true"><i style="background:'+s.borderColor+'"></i>'+esc(s.label)+'</button>').join('');
      legend.onclick=e=>{
        const b=e.target.closest('[data-series]');if(!b)return;
        const i=Number(b.dataset.series),visible=!boardChart.isDatasetVisible(i);
        boardChart.setDatasetVisibility(i,visible);b.setAttribute('aria-pressed',String(visible));boardChart.update();
      };
    }
  }catch{if(canvas.isConnected)canvas.parentElement.innerHTML='图表暂时无法显示。<button type="button" class="outline" data-board-table-jump>查看指标明细</button>';}
}

function boardCanDownload(){
  if(typeof sheetExport==='undefined'||typeof workspaceState==='undefined')return false;
  const a=workspaceState.access;
  return !a?.restricted&&(!a?.publicReadOnly||demoMode);
}
function boardWorkbook(q,period,groups,total,title,caption){
  const {dimensions,metrics,dataset}=q;
  const analysis=analysisColumns(q,period);
  const unitCell=(value,unit)=>!Number.isFinite(value)?null:unit==='%'?[value/100,'percent']:value;
  const label=(name,unit)=>[name,unit].filter(Boolean).join(' · ');
  const head=dimensions.map(k=>[boardDims[k],k==='date'&&q.grain==='day'?'day':'text',k==='date'?18:28]);
  const facts=[...metrics.map(k=>[label(...metricPresentation(q,k)),'number']),
    ...analysis.map(c=>[label(c.label,c.unit),'number']),['来源记录数','integer']];
  if(dataset==='revenue')facts.push(['预期记录数','integer']);
  const values=g=>[...metrics.map(k=>unitCell(g.values[k],metricPresentation(q,k)[1])),
    ...analysis.map(c=>unitCell(c.read(g),c.unit)),g.records.length,...(dataset==='revenue'?[g.expected]:[])];
  const rows=groups.map(g=>[...dimensions.map(k=>k==='demand'&&g.fields.title?g.fields[k]+' · '+g.fields.title:g.fields[k]),...values(g)]);
  const sheets=[{name:'看板明细',columns:[...head,...facts],rows,freeze:Math.min(2,head.length)}];
  if(total&&analysis.length)sheets.push({name:'全部分组汇总',columns:facts,rows:[values(total)],filter:false,freeze:0});
  const info=[['看板',title],['数据集',boardDatasets[dataset].name],['统计日期',boardDateLabel(period.start,period.end)],
    ['维度',dimensions.map(k=>boardDims[k]+(k==='date'?' · '+boardGrains[q.grain]:'' )).join(' / ')],
    ['指标',metrics.map(k=>label(...metricPresentation(q,k))).join('、')],['展示范围',q.limit!=='0'?'Top '+q.limit+(q.others?' · 其余项按看板设置合并':''):'全部分组']];
  for(const key of q.filters){
    const selection=dataset==='revenue'?q[key]:q.criteria[key];
    const value=Array.isArray(selection)?selection.join('、'):selection;
    info.push(['筛选 · '+boardDims[key],value||'全部']);
  }
  info.push(['数据说明',caption],['明细行数',String(rows.length)],['缺失值','无法计算或无值时留空，真实 0 按数值保留。']);
  sheets.push({name:'查询条件',columns:[['项目','text',26],['内容','text',90]],rows:info,filter:false});
  return sheets;
}
document.addEventListener('click',e=>{
  const action=e.target.closest?.('#dataset-space [data-board-xlsx]');
  if(!action||!action.isConnected||!boardCanDownload())return;
  if(boardChanged()){toast('筛选或字段已修改，请先点击查询，再导出结果。');return;}
  const panel=action.closest('.dataset-panel');
  if(!panel||!renderedBoardRows.length)return;
  const period=boardPeriod(dataBoard,action.dataset.boardXlsx);
  const title=panel.querySelector('.board-result-heading h2').textContent;
  const caption=panel.querySelector('.board-result-notes').textContent;
  try{
    const sheets=boardWorkbook(dataBoard,period,renderedBoardRows,boardTotal,title,caption);
    sheetExport.save('看板-'+title+'-'+period.start+'至'+period.end,sheets);
    toast('已导出 Excel，共 '+renderedBoardRows.length+' 行看板明细。');
  }catch(e){toast(e.message);}
});
