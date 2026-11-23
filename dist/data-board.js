'use strict';

const dataBoard={dimensions:['date'],metrics:['revenue'],rankMetric:'revenue',selected:null,days:'7',end:'',adType:'详情页',scene:'',display:'auto',tag:'',filters:['adType'],sort:'default',limit:'0',compare:'default',legend:true,grid:true};
const boardDims={adType:'广告类型',scene:'广告场景',date:'统计日',tag:'客户 showtag'};
const boardMeasures={
  revenue:['日均收入','元/日'],impressions:['日均展现','次/日'],clicks:['日均有效点击','次/日'],
  ecpm:['展示 eCPM','元'],ctr:['有效点击率','%'],acp:['ACP','元']
};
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

function boardComparison(current,prior,coverage,dimensions,metrics,filterTag=''){
  const byDay=dimensions.includes('date'),byTag=dimensions.includes('tag');
  const days=byDay?1:current.daily.length;
  const groups=new Map(), categories=new Map(), scenesByType=new Map();
  function group(fields){
    const id=JSON.stringify(dimensions.map(k=>fields[k]));
    if(!groups.has(id))groups.set(id,{id,fields,a:[],b:[]});
    return groups.get(id);
  }
  for(const [side,range] of [['a',prior],['b',current]]){
    const dates=new Map(range.daily.map((d,i)=>[d.date,current.daily[i].date]));
    for(const r of range.selected){
      const adType=r.adType1||'未标注';
      if(!scenesByType.has(adType))scenesByType.set(adType,new Set());
      scenesByType.get(adType).add(r.scene);
      const entries=byTag||filterTag?(r.customers||[]).filter(c=>!filterTag||c.tag===filterTag):[r];
      for(const source of entries){
        const fields={adType,scene:r.scene,date:dates.get(r.date),tag:source.tag};
        categories.set(JSON.stringify(dimensions.filter(k=>k!=='date').map(k=>fields[k])),fields);
        group(fields)[side].push({date:r.date,scene:r.scene,adType,tag:source.tag,revenue:source.revenue,
          impressions:source===r?r.impressions:null,clicks:source===r?r.traffic?.effectiveClicks:source.clicks});
      }
    }
  }
  if(byDay){
    if(dimensions.length===1 && !categories.size)categories.set('[]',{});
    for(const fields of categories.values())for(const {date} of current.daily)group({...fields,date});
  }
  const baselineDates=new Map(current.daily.map((d,i)=>[d.date,prior.daily[i].date]));
  return [...groups.values()].map(g=>{
    const scenes=dimensions.includes('scene')?1:dimensions.includes('adType')?scenesByType.get(g.fields.adType).size:coverage.names.length;
    const expected=days*scenes;
    const values={};
    for(const metric of metrics){
      const before=expected>0&&g.a.length===expected?boardValue(g.a,metric,days):null;
      const after=expected>0&&g.b.length===expected?boardValue(g.b,metric,days):null;
      values[metric]={before,after,diff:before!=null&&after!=null?after-before:null};
    }
    return {...g,expected,values,label:dimensions.map(k=>g.fields[k]).join(' / '),baseline:byDay?baselineDates.get(g.fields.date):null};
  });
}

function boardSelect(id,label,items,value){
  return '<label>'+label+' <select id="'+id+'">'+Object.entries(items).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}
function boardDetail(g){
  const customer=dataBoard.dimensions.includes('tag')||!!dataBoard.tag;
  const headers=['周期','统计日','广告类型','广告场景',...(customer?['客户 showtag']:[]),'收入（元）',...(customer?[]:['展现']),'有效点击'];
  const body=[['本期',g.b],['基期',g.a]].flatMap(([period,rows])=>[...rows].sort((a,b)=>b.date.localeCompare(a.date)||a.scene.localeCompare(b.scene)).map(r=>
    [period,r.date,r.adType,r.scene,...(customer?[r.tag]:[]),groupNumber(r.revenue),...(customer?[]:[groupNumber(r.impressions)]),groupNumber(r.clicks)]));
  return '<div class="board-raw"><h3>'+esc(g.label)+' · 来源明细</h3>'+monitorTable(headers,body)+'</div>';
}
function boardMarkup(rows){
  const {dimensions,metrics}=dataBoard,customer=dimensions.includes('tag')||!!dataBoard.tag;
  const tableRows=rows.map((g,i)=>{
    const opened=dataBoard.selected===g.id;
    const fields=dimensions.map((key,j)=>{
      const label=esc(g.fields[key])+(key==='date'?' / '+esc(g.baseline):'');
      return j?'<td>'+label+'</td>':'<th scope="row"><button type="button" class="scene-link" data-board-row="'+i+'" aria-expanded="'+opened+'">'+label+'</button></th>';
    }).join('');
    const cells=metrics.map(metric=>{
      const {before,after,diff}=g.values[metric];
      return [groupNumber(before),groupNumber(after),groupNumber(diff,metric==='ctr'?' pp':'',true),groupNumber(relativeLift(before,after),'%',true)].map(v=>'<td>'+v+'</td>').join('');
    }).join('');
    const coverage=g.a.length+'/'+g.expected+' · '+g.b.length+'/'+g.expected;
    return '<tr>'+fields+cells+'<td>'+coverage+'</td></tr>'+(opened?'<tr><td colspan="'+(dimensions.length+metrics.length*4+1)+'">'+boardDetail(g)+'</td></tr>':'');
  }).join('');
  const heading=dimensions.map(k=>boardDims[k]).join(' × ')+' · '+metrics.map(k=>boardMeasures[k][0]).join('、');
  const dimensionHeaders=dimensions.map(k=>'<th rowspan="2" scope="col">'+boardDims[k]+(k==='date'?'（本期 / 基期）':'')+'</th>').join('');
  const metricHeaders=metrics.map(k=>'<th colspan="4" scope="colgroup">'+boardMeasures[k].join(' · ')+'</th>').join('');
  const valueHeaders=metrics.map(()=>['基期','本期','绝对变化','相对变化'].map(s=>'<th scope="col">'+s+'</th>').join('')).join('');
  const table='<div class="monitor-scroll dataset-table"><table><thead><tr>'+dimensionHeaders+metricHeaders+'<th rowspan="2" scope="col">覆盖（基期 · 本期）</th></tr><tr>'+valueHeaders+'</tr></thead><tbody>'+tableRows+'</tbody></table></div>';
  const unavailable=customer&&metrics.some(k=>['ecpm','impressions','ctr'].includes(k));
  const caption=[customer?'客户侧明细':'流量侧经营数据',dimensions.includes('date')?'两期按相对日期对齐':'',dataBoard.limit!=='0'?'Top '+dataBoard.limit:'',unavailable?'客户明细缺少展现量，相关指标显示 —':''].filter(Boolean).join(' · ');
  return '<section class="pool monitor-panel dataset-panel"><h2>'+esc(heading)+'</h2><p>'+caption+'</p>'+
    (rows.length?(dataBoard.display==='table'?'':'<div class="dataset-plot"><canvas id="dataset-plot" role="img" aria-label="基期与本期对比，详细数值见下表"></canvas></div><div id="board-series"></div>')+
      '<h3>对比明细</h3><p>点击第一列查看原始记录。缺记录、缺指标或分母为零时显示 —。</p>'+table:'<p class="rev-empty">所选范围没有可比较的记录。</p>')+'</section>';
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
let renderedBoardRows=[];
function showBoardRow(index,scroll=false){
  const row=renderedBoardRows[index];if(!row)return;
  dataBoard.selected=dataBoard.selected===row.id?null:row.id;
  renderDataBoard();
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
  const units=[...new Set(dataBoard.metrics.map(k=>boardMeasures[k][1]))];
  units.forEach((unit,i)=>{
    scales[valAxis+i]={axis:valAxis,type:'linear',position:horizontal?(i%2?'top':'bottom'):(i%2?'right':'left'),
      beginAtZero:true,grid:{display:dataBoard.grid&&i===0},title:{display:true,text:unit}};
  });
  const colors=['#aa5934','#527255','#416d8b','#966184','#987631','#4b8181','#755b9d','#966152'];
  const datasets=[];
  for(const group of series.values())for(const metric of dataBoard.metrics){
    const [name,unit]=boardMeasures[metric],color=colors[(datasets.length/2)%colors.length];
    for(const [period,key] of [['基期','before'],['本期','after']]){
      const prior=key==='before',area=dataBoard.display==='area';
      datasets.push({label:[group.label,name,period].filter(Boolean).join(' · '),unit,rowIndices:group.indices,
        data:group.indices.map(i=>i===null?null:rows[i].values[metric][key]),[valAxis+'AxisID']:valAxis+units.indexOf(unit),
        borderColor:prior?color+'90':color,backgroundColor:area?color+(prior?'0d':'20'):color+(prior?'50':'dd'),
        borderDash:prior?[5,3]:[],borderWidth:2,fill:area,spanGaps:false,pointRadius:3,pointHoverRadius:5});
    }
  }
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
    boardChart=new Chart(canvas,{type:line?'line':'bar',data:{labels,datasets},
      options:{indexAxis:dataBoard.display==='horizontal'?'y':'x',responsive:true,maintainAspectRatio:false,animation:false,
        interaction:{mode:'index',intersect:false},scales,
        plugins:{legend:{display:dataBoard.legend&&!externalLegend},tooltip:{mode:datasets.length>8?'nearest':'index',callbacks:{
          label:item=>item.dataset.label+'　'+groupNumber(item.parsed[dataBoard.display==='horizontal'?'x':'y'])+' '+item.dataset.unit,
          afterLabel:item=>{const row=rows[item.dataset.rowIndices[item.dataIndex]];return row?.baseline?'基期日期 '+row.baseline:'';}
        }}},
        onClick:event=>{
          const hit=boardChart.getElementsAtEventForMode(event,'nearest',{intersect:true},false)[0];
          if(hit){const index=datasets[hit.datasetIndex].rowIndices[hit.index];if(index!=null)showBoardRow(index,true);}
        }
      }});
    if(externalLegend){
      const legend=document.querySelector('#board-series');
      legend.innerHTML=datasets.map((s,i)=>'<button type="button" data-series="'+i+'" aria-pressed="true"><i style="background:'+s.borderColor+'"></i>'+esc(s.label)+'</button>').join('');
      legend.onclick=e=>{
        const b=e.target.closest('[data-series]');if(!b)return;
        const i=Number(b.dataset.series),visible=!boardChart.isDatasetVisible(i);
        boardChart.setDatasetVisibility(i,visible);b.setAttribute('aria-pressed',String(visible));boardChart.update();
      };
    }
  }catch{if(canvas.isConnected)canvas.parentElement.textContent='图表暂时无法显示，可在下方明细表核对数值。';}
}
