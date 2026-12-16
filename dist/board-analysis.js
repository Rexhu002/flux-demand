'use strict';

// The first dimension is the horizontal axis. Subsequent dimensions split the series.
const analysisDefaults={grain:'day',metricAgg:{},metricCalc:{},shareBase:'all',yoy:false,previous:false,share:false,others:false,running:false,average:false,labels:false,seriesStyle:{}};
const boardAggLabels={sum:'求和',avg:'平均值',min:'最小值',max:'最大值',count:'非空计数'};
const boardGrains={day:'按日',week:'按周',month:'按月',quarter:'按季度',year:'按年'};
function metricOperations(q,key){
  if(boardDatasets[q.dataset]?.hive)return Object.keys(boardAggLabels);
  if(['demandCount','samples','completeDays'].includes(key))return ['count'];
  const rate=['ecpm','ctr','acp','spendDiff','cpaDiff'].includes(key);
  return rate?['avg','min','max','count']:Object.keys(boardAggLabels);
}
const boardCalcLabels={previous:'环比变化率',yoy:'同比变化率'};
function metricPresentation(q,key,calculated=true){
  const calc=q.metricCalc?.[key];
  if(calculated&&calc)return [metricPresentation(q,key,false)[0]+' · '+boardCalcLabels[calc],'%'];
  const base=boardMeasures[key],op=q.metricAgg?.[key];
  if(!op)return base;
  const def=boardDatasets[q.dataset]?.hive,field=def?.metrics[boardDatasets[q.dataset].measures.indexOf(key)]?.field;
  const name=field?(def.labels?.[field]||field):base[0].replace('日均','');
  return [name+' · '+boardAggLabels[op],op==='count'?'条':base[1].replace('/日','')];
}
function applyMetricCalculations(rows,q){
  const operations=Object.entries(q.metricCalc||{});
  if(!operations.length)return;
  for(const row of rows){
    row.baseValues=row.values;row.values={...row.baseValues};
    for(const [key,kind] of operations){
      const a=row.baseValues[key],b=row[kind]?.[key];
      row.values[key]=Number.isFinite(a)&&Number.isFinite(b)&&b!==0?(a-b)/Math.abs(b)*100:null;
    }
  }
}
function aggregateBoardRecords(records,valueOf,op){
  let total=0,count=0,extreme=null;
  for(const record of records){
    const value=valueOf(record);
    if(!Number.isFinite(value))continue;
    total+=value;count++;
    if(extreme===null||(op==='min'?value<extreme:value>extreme))extreme=value;
  }
  if(op==='count')return count;
  if(!count)return null;
  return op==='sum'?total:op==='avg'?total/count:extreme;
}
function rangeOf(start,end){return {start,end,days:1+Math.round((Date.parse(end)-Date.parse(start))/86400000)};}
function monthOffset(date,months){
  const d=new Date(date+'T00:00:00Z'),day=d.getUTCDate();
  d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(last,day));return d.toISOString().slice(0,10);
}
function grainStart(date,grain){
  if(grain==='year')return date.slice(0,4)+'-01-01';
  if(grain==='quarter')return date.slice(0,5)+String(Math.floor((Number(date.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01';
  if(grain==='month')return date.slice(0,7)+'-01';
  if(grain==='week')return revDay(date,-((new Date(date+'T00:00:00Z').getUTCDay()+6)%7));
  return date;
}
function grainNext(date,grain){const months={month:1,quarter:3,year:12}[grain];return months?monthOffset(date,months):revDay(date,grain==='week'?7:1);}
function comparisonRange(period,kind){
  const {start,end,days}=period;
  const wholeMonths=start.endsWith('-01')&&revDay(end,1).endsWith('-01');
  if(kind==='yoy')return rangeOf(monthOffset(start,-12),wholeMonths?revDay(monthOffset(revDay(end,1),-12),-1):monthOffset(end,-12));
  if(wholeMonths){
    const months=(Number(end.slice(0,4))-Number(start.slice(0,4)))*12+Number(end.slice(5,7))-Number(start.slice(5,7))+1;
    return rangeOf(monthOffset(start,-months),revDay(start,-1));
  }
  return rangeOf(revDay(start,-days),revDay(start,-1));
}
function periodGroups(records,q,period){
  if(q.dataset!=='revenue')return workspaceBoardGroups(records,q,period);
  const selected=records.filter(r=>boardAccept(q.adType,r.adType1||'未标注')&&boardAccept(q.scene,r.scene));
  const range=businessRange(selected,period.end,period.days);
  return range.days?boardGroups(range,q.dimensions,q.metrics,q.tag,q.metricAgg):[];
}
function analysisGroups(records,q,period){
  if(!q.dimensions.includes('date')||!q.grain||q.grain==='day')return periodGroups(records,q,period);
  const buckets=new Map();
  for(const r of records){
    if(r.date<period.start||r.date>period.end)continue;
    const date=grainStart(r.date,q.grain);
    if(!buckets.has(date))buckets.set(date,[]);
    buckets.get(date).push(r);
  }
  const dims=q.dimensions.filter(k=>k!=='date'),result=[];
  for(const [date,facts] of buckets){
    const start=date<period.start?period.start:date,end=revDay(grainNext(date,q.grain),-1);
    for(const row of periodGroups(facts,{...q,dimensions:dims},rangeOf(start,end>period.end?period.end:end))){
      row.fields={...row.fields,date};const keys=q.dimensions.map(k=>row.fields[k]);row.id=JSON.stringify(keys);row.label=keys.join(' / ');result.push(row);
    }
  }
  return result;
}
function additiveMeasure(q,key){
  const spec=boardDatasets[q.dataset];
  if(q.metricCalc?.[key])return false;
  if(q.metricAgg?.[key])return ['sum','count'].includes(q.metricAgg[key]);
  if(spec.hive)return spec.hive.metrics[spec.measures.indexOf(key)]?.agg==='sum';
  return q.dataset==='revenue'?['revenue','impressions','clicks'].includes(key):q.dataset==='demands'?key==='demandCount':key==='samples';
}
function comparisonValues(rows,priorRows,q,period,prior,kind){
  const previous=new Map(priorRows.map(row=>[row.id,row]));
  for(const row of rows){
    const id=JSON.stringify(q.dimensions.map(k=>{
      if(k!=='date')return row.fields[k];
      const date=row.fields.date<period.start?period.start:row.fields.date;
      const target=kind==='yoy'?monthOffset(date,-12):['month','quarter','year'].includes(q.grain)&&period.start.endsWith('-01')&&revDay(period.end,1).endsWith('-01')?
        monthOffset(date,(Number(prior.start.slice(0,4))-Number(period.start.slice(0,4)))*12+Number(prior.start.slice(5,7))-Number(period.start.slice(5,7))):
        revDay(prior.start,rangeOf(period.start,date).days-1);
      if(target>prior.end||kind==='yoy'&&q.grain==='day'&&target.slice(5)!==date.slice(5))return null;
      return grainStart(target,q.grain);
    }));
    row[kind]=previous.get(id)?.values||{};
  }
}
function prepareAnalysis(rows,q){
  const metric=q.rankMetric;
  const canShare=additiveMeasure(q,metric);
  const shareOn=q.share&&canShare;
  const sum=(list,key)=>list.every(r=>Number.isFinite(r.values[key]))?list.reduce((n,r)=>n+r.values[key],0):null;
  const total=shareOn?sum(rows,metric):null;
  if((q.running||q.average)&&q.dimensions.includes('date')){
    const histories=new Map();
    for(const r of [...rows].sort((a,b)=>a.fields.date.localeCompare(b.fields.date))){
      const key=JSON.stringify(q.dimensions.filter(k=>k!=='date').map(k=>r.fields[k]));
      let h=histories.get(key);
      if(!h){h={total:0,window:[],last:null};histories.set(key,h);}
      const gap=h.last&&grainNext(h.last,q.grain)!==r.fields.date;
      if(gap)h.window=[];
      const v=r.values[metric];
      h.total=h.total!==null&&Number.isFinite(v)&&!gap?h.total+v:null;h.window.push(v);
      if(h.window.length>7)h.window.shift();
      r.running=h.total;r.average=h.window.length===7&&h.window.every(Number.isFinite)?h.window.reduce((a,b)=>a+b,0)/7:null;h.last=r.fields.date;
    }
  }
  if(q.sort!=='default'||q.limit!=='0')rows.sort((a,b)=>{
    const av=a.values[metric],bv=b.values[metric];
    if(av==null||bv==null)return Number(av==null)-Number(bv==null);
    return (q.sort==='asc'?av-bv:bv-av)||a.label.localeCompare(b.label,'zh-CN');
  });else rows.sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'));
  const n=Number(q.limit)||rows.length,shown=rows.slice(0,n),rest=rows.slice(n);
  if(q.others&&rest.length&&q.metrics.every(k=>additiveMeasure(q,k))&&q.dimensions.length===1&&!q.dimensions.includes('date')){
    const values=Object.fromEntries(q.metrics.map(k=>[k,sum(rest,k)]));
    const other={id:'other-group',label:'其他',fields:{[q.dimensions[0]]:'其他'},values,records:rest.flatMap(r=>r.records),expected:rest.reduce((v,r)=>v+(r.expected||0),0)};
    for(const key of ['previous','yoy'])if(q[key])other[key]=Object.fromEntries(q.metrics.map(m=>[m,rest.every(r=>Number.isFinite(r[key]?.[m]))?rest.reduce((s,r)=>s+r[key][m],0):null]));
    shown.push(other);
  }
  const base=q.shareBase==='visible'?sum(shown,metric):total;
  if(shareOn)for(const r of shown)r.share=base&&Number.isFinite(r.values[metric])?r.values[metric]/base*100:null;
  return shown;
}
function analysisColumns(q,period){
  const cols=[];
  // One raw reading feeds the table and the spreadsheet, including empty baselines.
  function add(label,unit,read,suffix='',signed=false){
    cols.push({label,unit,read,value:r=>groupNumber(read(r),suffix,signed)});
  }
  for(const kind of ['previous','yoy'])if(q[kind]){
    const p=comparisonRange(period,kind),label=kind==='previous'?'环比':'同比';
    for(const m of q.metrics){
      const [name,unit]=metricPresentation(q,m,false);
      add(name+' · '+boardDateLabel(p.start,p.end),unit,r=>r[kind]?.[m]);
      add(name+' · '+label,'%',r=>{
        const prior=r[kind]?.[m],v=(r.baseValues||r.values)[m];
        return Number.isFinite(v)&&Number.isFinite(prior)&&prior!==0?(v-prior)/Math.abs(prior)*100:null;
      },'%',true);
    }
  }
  const [name,unit]=metricPresentation(q,q.rankMetric);
  if(q.share&&additiveMeasure(q,q.rankMetric))add(name+(q.shareBase==='visible'?' · 展示项占比':' · 筛选后占比'),'%',r=>r.share,'%');
  if(q.dimensions.includes('date')){
    if(q.running&&additiveMeasure(q,q.rankMetric))add(name+' · 累计',unit,r=>r.running);
    if(q.average)add(name+' · 7 期移动平均',unit,r=>r.average);
  }
  return cols;
}
function boardMatrix(rows,heat){
  const q=dataBoard,[axis,...split]=q.dimensions;
  const matrix=new Map(),groups=new Map();
  for(const [i,row] of rows.entries()){
    const x=row.fields[axis],parts=split.map(k=>row.fields[k]),id=JSON.stringify(parts);
    if(!matrix.has(x))matrix.set(x,new Map());matrix.get(x).set(id,{row,i});groups.set(id,parts.join(' / '));
  }
  const keys=[...groups.keys()],scales=new Map();
  for(const m of q.metrics){
    let min=Infinity,max=-Infinity;
    for(const row of rows){const v=row.values[m];if(Number.isFinite(v)){min=Math.min(min,v);max=Math.max(max,v);}}
    scales.set(m,{min,max});
  }
  const head=keys.flatMap(k=>q.metrics.map(m=>'<th>'+esc([groups.get(k),...metricPresentation(q,m)].filter(Boolean).join(' · '))+'</th>')).join('');
  const body=[...matrix].map(([x,cells])=>'<tr><th>'+esc(x)+'</th>'+keys.flatMap(k=>q.metrics.map(m=>{
    const cell=cells.get(k),v=cell?.row.values[m];if(v==null)return '<td>—</td>';
    const {min,max}=scales.get(m),alpha=.08+.42*(max===min?0.5:(v-min)/(max-min));
    return '<td'+(heat?' style="background:rgba(75,127,87,'+alpha+')"':'')+'><button class="scene-link" data-board-row="'+cell.i+'">'+groupNumber(v)+'</button></td>';
  })).join('')+'</tr>').join('');
  return '<div class="monitor-scroll dataset-table"><table><thead><tr><th>'+esc(boardFieldName(axis))+'</th>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}

function comboSeries(q,m,i){
  const style=q.seriesStyle?.[m];
  return {type:style?.type||(i?'line':'bar'),axis:style?.axis||(i?'right':'left')};
}
