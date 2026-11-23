'use strict';

const dataBoard={dimension:'scene',metric:'revenue',selected:null,days:'7',end:'',adType:'详情页',scene:'',display:'auto'};
const boardDims={scene:'广告场景',date:'统计日',tag:'客户 showtag'};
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
  if(key==='ecpm')return ratioOf(sum('revenue')*1000,sum('impressions'));
  if(key==='ctr'){
    const clicks=sum('clicks');return clicks==null?null:ratioOf(clicks*100,sum('impressions'));
  }
  return ratioOf(sum('revenue'),sum('clicks'));
}

function boardComparison(current,prior,coverage,dimension,metric){
  const groups=new Map(),span=current.daily.length;
  function group(id){
    if(!groups.has(id))groups.set(id,{id,a:[],b:[]});
    return groups.get(id);
  }
  if(dimension==='date')current.daily.forEach((d,i)=>group(String(i)));
  for(const [side,range] of [['a',prior],['b',current]]){
    const offsets=new Map(range.daily.map((d,i)=>[d.date,String(i)]));
    for(const r of range.selected){
      const base={date:r.date,scene:r.scene};
      if(dimension==='tag'){
        for(const c of r.customers||[])group(c.tag)[side].push({...base,revenue:c.revenue,clicks:c.clicks});
      }else{
        group(dimension==='date'?offsets.get(r.date):r.scene)[side].push({...base,revenue:r.revenue,impressions:r.impressions,clicks:r.traffic?.effectiveClicks});
      }
    }
  }
  const days=dimension==='date'?1:span;
  const expected=days*(dimension==='scene'?1:coverage.names.length);
  const result=[...groups.values()].map(g=>{
    const before=expected&&g.a.length===expected?boardValue(g.a,metric,days):null;
    const after=expected&&g.b.length===expected?boardValue(g.b,metric,days):null;
    const diff=before!=null&&after!=null?after-before:null;
    const label=dimension==='date'?current.daily[Number(g.id)].date:g.id;
    return {...g,before,after,diff,expected,label,baseline:dimension==='date'?prior.daily[Number(g.id)].date:null};
  });
  if(dimension!=='date')result.sort((x,y)=>(Math.abs(y.diff??0)-Math.abs(x.diff??0))||x.label.localeCompare(y.label,'zh-CN'));
  return result;
}

function boardSelect(id,label,items,value){
  return '<label>'+label+' <select id="'+id+'">'+Object.entries(items).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}
function boardDetail(g,dimension){
  const tag=dimension==='tag';
  const headers=['周期','统计日','广告场景','收入（元）',...(tag?[]:['展现']), '有效点击'];
  const body=[['本期',g.b],['基期',g.a]].flatMap(([label,rows])=>[...rows].sort((a,b)=>b.date.localeCompare(a.date)||a.scene.localeCompare(b.scene)).map(r=>
    [label,r.date,r.scene,groupNumber(r.revenue),...(tag?[]:[groupNumber(r.impressions)]),groupNumber(r.clicks)]));
  return '<div class="board-raw"><h3>'+esc(g.label)+' · 来源明细</h3>'+
    (body.length?monitorTable(headers,body):'<p>两期均无该项记录。</p>')+'</div>';
}
function boardMarkup(rows){
  const {dimension,metric}=dataBoard;
  const chartCount=dimension==='date'?rows.length:Math.min(rows.length,10);
  const tableRows=rows.map((g,i)=>{
    const opened=dataBoard.selected===g.id;
    const label=g.baseline?g.label+' / '+g.baseline:g.label;
    const status=g.a.length+'/'+g.expected+' · '+g.b.length+'/'+g.expected;
    return '<tr><th scope="row"><button type="button" class="scene-link" data-board-row="'+i+'" aria-expanded="'+opened+'">'+esc(label)+'</button></th><td>'+groupNumber(g.before)+'</td><td>'+groupNumber(g.after)+'</td><td>'+groupNumber(g.diff,metric==='ctr'?' pp':'',true)+'</td><td>'+groupNumber(relativeLift(g.before,g.after),'%',true)+'</td><td>'+status+'</td></tr>'+
      (opened?'<tr><td colspan="6">'+boardDetail(g,dimension)+'</td></tr>':'');
  }).join('');
  return '<section class="pool monitor-panel dataset-panel"><h2>'+esc(boardDims[dimension])+' · '+esc(boardMeasures[metric][0])+'</h2>'+
    '<p>'+esc(boardMeasures[metric].join(' · '))+'　'+(dimension==='tag'?'客户侧明细':'流量侧经营数据')+(dimension==='date'?' · 按两期相对日期对齐':' · 按变化金额或指标差值的绝对值排序')+'</p>'+
    (rows.length?(dataBoard.display==='table'?'':'<div class="dataset-plot"><canvas id="dataset-plot" role="img" aria-label="基期与本期对比；详细数值见下表"></canvas></div>')+
      (dataBoard.display!=='table'&&chartCount<rows.length?'<p>图中展示变化最大的 '+chartCount+' 项，明细表包含全部 '+rows.length+' 项。</p>':'')+
      '<h3>对比明细</h3><p>点击第一列查看原始记录。覆盖按统计日与场景核对；缺记录、缺指标或分母为零时显示 —。</p>'+
      '<div class="monitor-scroll dataset-table"><table><thead><tr>'+[dimension==='date'?'统计日（本期 / 基期）':boardDims[dimension],'基期','本期','绝对变化','相对变化','覆盖（基期 · 本期）'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+tableRows+'</tbody></table></div>':
      '<p class="rev-empty">'+(tag?'所选范围未取得客户 showtag 明细。':'所选范围没有可比较的记录。')+'</p>')+'</section>';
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
async function mountBoardChart(rows){
  const canvas=document.querySelector('#dataset-plot');
  if(!canvas?.getContext)return;
  try{
    const Chart=await loadBoardLibrary();
    if(!canvas.isConnected||view.nav!=='数据看板')return;
    const daily=dataBoard.dimension==='date',display=daily?rows:rows.slice(0,10);
    const line=dataBoard.display==='line'||(dataBoard.display==='auto'&&daily&&display.length>1);
    boardChart=new Chart(canvas,{type:line?'line':'bar',data:{
      labels:display.map(r=>r.label),datasets:[['基期','before','#81937d'],['本期','after','#aa5934']].map(([label,key,color])=>({
        label,data:display.map(r=>r[key]),borderColor:color,backgroundColor:color,borderWidth:2,spanGaps:false,
        pointRadius:3,pointHoverRadius:5
      }))},options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
      scales:{y:{beginAtZero:true,title:{display:true,text:boardMeasures[dataBoard.metric][1]}},x:{ticks:{autoSkip:true,maxTicksLimit:12}}},
      plugins:{tooltip:{callbacks:{afterTitle:items=>daily?'基期日期 '+display[items[0].dataIndex].baseline:''}}},
      onClick:(_event,items)=>{if(items.length)showBoardRow(items[0].index,true);}
    }});
  }catch{if(canvas.isConnected)canvas.parentElement.textContent='图表暂时无法显示，可在下方明细表核对数值。';}
}
function renderDataBoard(){
  destroyBoardChart();
  const latest=revDay(reportToday(),-1), earliest=revDay(latest,-59);
  const records=demoRevenue(latest);
  const options=items=>Object.fromEntries([...new Set(items)].sort().map(x=>[x,x]));
  const types=options(records.map(r=>r.adType1));
  const byType=records.filter(r=>!dataBoard.adType||r.adType1===dataBoard.adType);
  const scenes=options(byType.map(r=>r.scene));
  if(!Object.hasOwn(scenes,dataBoard.scene))dataBoard.scene='';
  const selected=byType.filter(r=>!dataBoard.scene||r.scene===dataBoard.scene);
  const days=Number(dataBoard.days),end=dataBoard.end||latest;
  const current=businessRange(selected,end,days);
  const prior=businessRange(selected,revDay(end,days===1?-7:-days),days);
  const coverage=assessRevenueCoverage(current,prior,dataBoard.scene);
  renderedBoardRows=boardComparison(current,prior,coverage,dataBoard.dimension,dataBoard.metric);
  const measures=Object.fromEntries(Object.entries(boardMeasures).filter(([key])=>dataBoard.dimension!=='tag'||['revenue','clicks','acp'].includes(key)).map(([key,[label]])=>[key,label]));
  const filters='<div class="pool board-query"><h2>查询设置</h2>'+
    boardSelect('board-days','观察窗口',{'1':'单日','7':'近 7 天','30':'近 30 天'},dataBoard.days)+
    '<label>截至日期<input type="date" id="board-end" min="'+earliest+'" max="'+latest+'" value="'+end+'"></label>'+
    boardSelect('board-type','广告类型',{'':'全部类型',...types},dataBoard.adType)+
    boardSelect('board-scene','广告场景',{'':'全部场景',...scenes},dataBoard.scene)+
    boardSelect('board-dim','拆分维度',boardDims,dataBoard.dimension)+boardSelect('board-metric','指标',measures,dataBoard.metric)+
    boardSelect('board-display','可视化',{'auto':'自动','bar':'柱状图','line':'折线图','table':'明细表'},dataBoard.display)+'</div>';
  $('#dataset-space').innerHTML='<div class="board-layout">'+filters+'<div class="board-output">'+
    '<div class="board-period"><strong>本期 '+current.start+' 至 '+current.end+'</strong><span>基期 '+prior.start+' 至 '+prior.end+'</span></div>'+
    boardMarkup(renderedBoardRows)+'</div></div>';
  if(dataBoard.display!=='table'&&renderedBoardRows.length)mountBoardChart(renderedBoardRows);
}

document.addEventListener('change',e=>{
  const fields={'board-dim':'dimension','board-metric':'metric','board-display':'display','board-days':'days','board-end':'end','board-type':'adType','board-scene':'scene'};
  const id=e.target.id;
  if(!Object.hasOwn(fields,id)||!e.target.validity.valid)return;
  dataBoard[fields[id]]=e.target.value;
  if(dataBoard.dimension==='tag'&&!['revenue','clicks','acp'].includes(dataBoard.metric))dataBoard.metric='revenue';
  dataBoard.selected=null;renderDataBoard();document.getElementById(id)?.focus({preventScroll:true});
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-board-row]');if(b)showBoardRow(Number(b.dataset.boardRow));
});
