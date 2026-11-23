'use strict';

const dataBoard={dimension:'date',metric:'revenue',selected:null,days:'7',end:'',adType:'详情页',scene:'',display:'auto',tag:'',filters:['date','adType'],sort:'default',limit:'0',compare:'default',legend:true,grid:true};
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
  if(key==='ecpm')return ratioOf(sum('revenue')*1000,sum('impressions'));
  if(key==='ctr'){
    const clicks=sum('clicks');return clicks==null?null:ratioOf(clicks*100,sum('impressions'));
  }
  return ratioOf(sum('revenue'),sum('clicks'));
}

function boardComparison(current,prior,coverage,dimension,metric,filterTag=''){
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
      const customer=(r.customers||[]).find(c=>c.tag===filterTag);
      const values=filterTag?(customer?{revenue:customer.revenue,clicks:customer.clicks}:null):
        {revenue:r.revenue,impressions:r.impressions,clicks:r.traffic?.effectiveClicks};
      if(dimension==='tag'){
        for(const c of r.customers||[])if(!filterTag||c.tag===filterTag)group(c.tag)[side].push({...base,revenue:c.revenue,clicks:c.clicks});
      }else{
        const key=dimension==='date'?offsets.get(r.date):dimension==='adType'?(r.adType1||'未标注'):r.scene;
        const g=group(key);if(values)g[side].push({...base,...values});
      }
    }
  }
  const days=dimension==='date'?1:span;
  const scenesByType=new Map();
  if(dimension==='adType')for(const r of [...current.selected,...prior.selected]){
    const type=r.adType1||'未标注';if(!scenesByType.has(type))scenesByType.set(type,new Set());
    scenesByType.get(type).add(r.scene);
  }
  const result=[...groups.values()].map(g=>{
    const expected=days*(dimension==='scene'?1:dimension==='adType'?scenesByType.get(g.id).size:coverage.names.length);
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
  const tag=dimension==='tag'||!!dataBoard.tag;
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
    '<p>'+esc(boardMeasures[metric].join(' · '))+'　'+(dimension==='tag'||dataBoard.tag?'客户侧明细':'流量侧经营数据')+(dimension==='date'?' · 两期按相对日期对齐':'')+(dataBoard.limit!=='0'?' · Top '+dataBoard.limit:'')+'</p>'+
    (rows.length?(dataBoard.display==='table'?'':'<div class="dataset-plot"><canvas id="dataset-plot" role="img" aria-label="基期与本期对比；详细数值见下表"></canvas></div>')+
      (dataBoard.display!=='table'&&chartCount<rows.length?'<p>图中展示排序靠前的 '+chartCount+' 项，明细表包含全部 '+rows.length+' 项。</p>':'')+
      '<h3>对比明细</h3><p>点击第一列查看原始记录。覆盖按统计日与场景核对；缺记录、缺指标或分母为零时显示 —。</p>'+
      '<div class="monitor-scroll dataset-table"><table><thead><tr>'+[dimension==='date'?'统计日（本期 / 基期）':boardDims[dimension],'基期','本期','绝对变化','相对变化','覆盖（基期 · 本期）'].map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+tableRows+'</tbody></table></div>':
      '<p class="rev-empty">'+(dimension==='tag'||dataBoard.tag?'所选范围未取得客户 showtag 明细。':'所选范围没有可比较的记录。')+'</p>')+'</section>';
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
    const line=['line','area'].includes(dataBoard.display)||(dataBoard.display==='auto'&&daily&&display.length>1);
    boardChart=new Chart(canvas,{type:line?'line':'bar',data:{
      labels:display.map(r=>r.label),datasets:[['基期','before','#81937d'],['本期','after','#aa5934']].map(([label,key,color])=>({
        label,data:display.map(r=>r[key]),borderColor:color,backgroundColor:dataBoard.display==='area'?color+'38':color,fill:dataBoard.display==='area',borderWidth:2,spanGaps:false,
        pointRadius:3,pointHoverRadius:5
      }))},options:{indexAxis:dataBoard.display==='horizontal'?'y':'x',responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
      scales:{
        [dataBoard.display==='horizontal'?'x':'y']:{grid:{display:dataBoard.grid},beginAtZero:true,title:{display:true,text:boardMeasures[dataBoard.metric][1]}},
        [dataBoard.display==='horizontal'?'y':'x']:{grid:{display:dataBoard.grid},ticks:{autoSkip:true,maxTicksLimit:12}}
      },
      plugins:{legend:{display:dataBoard.legend},tooltip:{callbacks:{afterTitle:items=>daily?'基期日期 '+display[items[0].dataIndex].baseline:''}}},
      onClick:(_event,items)=>{if(items.length)showBoardRow(items[0].index,true);}
    }});
  }catch{if(canvas.isConnected)canvas.parentElement.textContent='图表暂时无法显示，可在下方明细表核对数值。';}
}
