'use strict';

const revenueKey='flowdesk-business-report-v1';
const revenueView={period:7,scene:'',end:'',metric:'revenue',expanded:false};
const businessMetrics={
  revenue:{label:'广告收入',unit:'元',icon:'bid'},
  opportunities:{label:'可售机会',unit:'次',icon:'layers'},
  impressions:{label:'广告展示',unit:'次',icon:'chart'},
  fillRate:{label:'填充率',unit:'%',icon:'target'},
  ecpm:{label:'展示 eCPM',unit:'元',icon:'sliders'},
  opportunityRevenue:{label:'每千次可售机会收入',unit:'元',icon:'bid'}
};
function revDay(date,offset) {
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+offset);
  return value.toISOString().slice(0,10);
}
function demoRevenue(end) {
  const scenes=['推荐流','直播间','激励视频'];
  const result=[];
  for(let i=0;i<60;i++) {
    for(const [j,scene] of scenes.entries()){
      const wave=Math.sin(i*0.65+j)*0.09+Math.cos(i*0.26)*0.05;
      const opportunities=Math.round([950000,410000,195000][j]*(1+i/260+wave));
      const filled=Math.round(opportunities*([.92,.87,.95][j]+wave/8));
      const impressions=Math.round(filled*[.93,.90,.97][j]);
      const revenue=Math.round(impressions/1000*[23,31,47][j]*(1+wave)*100)/100;
      result.push({date:revDay(end,i-59),scene,opportunities,filled,impressions,revenue});
    }
  }
  return result;
}
function reportKey(row){return JSON.stringify([row.date,row.scene]);}
function validateRevenue(payload) {
  if(payload?.schemaVersion!==1 || payload.currency!=='CNY' || payload.timezone!=='Asia/Shanghai' ||
    !Array.isArray(payload.records)||!payload.records.length) throw new Error('请使用版本 1 的经营日报，币种 CNY，时区 Asia/Shanghai。');
  const seen=new Set();
  return payload.records.map((r,i)=>{
    const fail=reason=>{throw new Error('第 '+(i+1)+' 条：'+reason)};
    if(!r || typeof r.scene!=='string'||!r.scene.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||
      !Number.isFinite(Date.parse(r.date+'T00:00:00Z'))||revDay(r.date,0)!==r.date)fail('请填写有效统计日和广告场景。');
    for (const key of ['opportunities','filled','impressions']) if(!Number.isSafeInteger(r[key])||r[key]<0)fail('流量计数须为非负整数。');
    if(!Number.isFinite(r.revenue)||r.revenue<0||r.impressions>r.filled||r.filled>r.opportunities)fail('请检查收入金额和机会、填充、展示的漏斗顺序。');
    const out={date:r.date,scene:r.scene.trim(),revenue:r.revenue,opportunities:r.opportunities,filled:r.filled,impressions:r.impressions};
    const key=reportKey(out);
    if(seen.has(key))fail('同一统计日和场景在文件中重复。');seen.add(key);return out;
  });
}
function revenueSource() {
  const stored=localStorage.getItem(revenueKey);
  if(stored)return {records:JSON.parse(stored),demo:false};
  return {records:demoRevenue(revDay(reportToday(),-1)),demo:true};
}
function importRevenue(payload) {
  const batch=validateRevenue(payload);
  const current=localStorage.getItem(revenueKey);
  const merged=new Map((current?JSON.parse(current):[]).map(r=>[reportKey(r),r]));
  for(const r of batch)merged.set(reportKey(r),r);
  localStorage.setItem(revenueKey,JSON.stringify([...merged.values()]));
  revenueView.scene='';revenueView.end='';return batch.length;
}
function totals(records) {
  const sum={revenue:0,opportunities:0,filled:0,impressions:0};
  for(const r of records) for(const key of ['revenue','opportunities','filled','impressions']) sum[key]+=r[key];
  sum.fillRate=sum.opportunities?sum.filled/sum.opportunities*100:null;
  sum.ecpm=sum.impressions?sum.revenue/sum.impressions*1000:null;
  sum.opportunityRevenue=sum.opportunities?sum.revenue/sum.opportunities*1000:null;
  return sum;
}
function displayBusiness(key,n,compact=false) {
  if(n==null)return '—';
  if(compact && n>=100000)return (n/10000).toLocaleString('zh-CN',{maximumFractionDigits:1})+'万';
  return n.toLocaleString('zh-CN',{maximumFractionDigits:['ecpm','revenue','opportunityRevenue'].includes(key)?2:key==='fillRate'?1:0});
}
function compareBusiness(key,value,prior,covered) {
  if(!covered||value==null||prior==null)return '上期数据不足';
  if(key!=='fillRate' && !prior)return '上期基数为零';
  const diff=key==='fillRate'?value-prior:(value-prior)/prior*100;
  return '较上期 '+(diff>0?'+':'')+diff.toFixed(1)+(key==='fillRate'?' 个百分点':'%');
}
function businessRange(records,end,span){
  const start=revDay(end,1-span);
  const selected=records.filter(r=>r.date>=start&&r.date<=end);
  const byDay=new Map();
  for(const r of selected){if(!byDay.has(r.date))byDay.set(r.date,[]);byDay.get(r.date).push(r)}
  const daily=Array.from({length:span},(_,i)=>{const date=revDay(start,i);return {date,total:byDay.has(date)?totals(byDay.get(date)):null}});
  return {selected,total:totals(selected),daily,days:byDay.size,start,end};
}
function revenueChart(points,key) {
  const metric=businessMetrics[key], values=points.map(p=>p.total?.[key]).filter(v=>v!=null);
  if(!values.length)return '<p class="rev-empty">所选时段没有可绘制的日报。</p>';
  const scale=Math.max(...values,1),x=i=>points.length===1?365:76+i*600/(points.length-1),y=v=>158-v/scale*120;
  const ticks=[0,.5,1].map(k=>'<path d="M76 '+y(k*scale)+' H676" class="rev-gridline"/><text x="66" text-anchor="end" y="'+(y(k*scale)+4)+'">'+displayBusiness(key,k*scale,true)+'</text>').join('');
  let path='',dots='';
  points.forEach((p,i)=>{
    const v=p.total?.[key];if(v==null)return;
    path+=(i===0||points[i-1].total?.[key]==null?'M':'L')+x(i)+' '+y(v)+' ';
    dots+='<circle cx="'+x(i)+'" cy="'+y(v)+'" r="'+(points.length>10?2.5:4)+'"><title>'+p.date+' · '+esc(metric.label)+' '+displayBusiness(key,v)+metric.unit+'</title></circle>';
  });
  const bands=chartInspectionBands(points.map((p,i)=>{
    const value=p.total?.[key];
    const reading=value==null?(p.total?'暂无有效分母':'暂无日报'):displayBusiness(key,value)+' '+metric.unit;
    return {x:x(i),text:p.date+'\n'+metric.label+'　'+reading};
  }),76,676,30,160);
  const idx=[...new Set([0,Math.floor((points.length-1)/2),points.length-1])];
  return '<svg class="rev-chart" viewBox="0 0 715 195" role="group" aria-label="'+metric.label+'逐日趋势"><text x="76" y="16">'+metric.unit+'</text>'+ticks+
    '<path d="'+path+'" fill="none" stroke="#bb6741" stroke-width="3" stroke-linejoin="round"/><g fill="#bb6741" stroke="white" stroke-width="1.3">'+dots+'</g>'+bands+
    idx.map(i=>'<text x="'+x(i)+'" y="184" text-anchor="middle">'+points[i].date.slice(5)+'</text>').join('')+'</svg>';
}
let analysisInput=null;

function metricSnapshot(key,scene,span,demo,current,prior) {
  const pack=range=>({start:range.start,end:range.end,days:range.days,
    value:range.days?range.total[key]:null});
  return {key,scene,span,demo,current:pack(current),prior:pack(prior)};
}

function diagnosisValue(snapshot,period) {
  const value=period.value;
  return value==null?'暂无数值':displayBusiness(snapshot.key,value)+' '+businessMetrics[snapshot.key].unit;
}

function snapshotSummary(d) {
  const label=businessMetrics[d.key].label;
  const period=(name,r)=>'<div><small>'+name+' · '+r.start+' 至 '+r.end+'</small><b>'+diagnosisValue(d,r)+'</b><small>覆盖 '+r.days+' / '+d.span+' 天</small></div>';
  return '<h3>创建时的指标快照</h3><p>'+esc(d.scene||'全部场景')+' · '+label+' · '+(d.demo?'示例数据':'经营日报')+'</p>'+
    '<div class="detailgrid diagnumbers">'+period('当期',d.current)+period('上期',d.prior)+'</div><p class="muted">'+
    compareBusiness(d.key,d.current.value,d.prior.value,d.current.days===d.span&&d.prior.days===d.span)+'</p>';
}

function latestDiagnosis(d) {
  const source=revenueSource();
  if(source.demo!==d.demo)return {reason:'当前数据来源已切换，原始快照已保留。'};
  const matching=source.records.filter(r=>!d.scene||r.scene===d.scene);
  if(!matching.length)return {reason:'该场景暂无后续日报。'};
  const end=matching.reduce((v,r)=>r.date>v?r.date:v,'');
  const current=businessRange(matching,end,d.span);
  const prior=businessRange(matching,revDay(end,-d.span),d.span);
  return {snapshot:metricSnapshot(d.key,d.scene,d.span,d.demo,current,prior),daily:current.daily};
}

function diagnosisDetail(row) {
  const d=row.diagnosis;
  if(!d)return '';
  const latest=latestDiagnosis(d);
  let live;
  if(latest.reason)live='<p>'+latest.reason+'</p>';
  else {
    const s=latest.snapshot;
    live='<p>'+s.current.start+' 至 '+s.current.end+' · '+diagnosisValue(s,s.current)+' · 覆盖 '+s.current.days+' / '+s.span+' 天</p>'+
      revenueChart(latest.daily,s.key)+'<button type="button" class="outline" data-open-monitor="'+row.id+'">在大屏查看</button>';
  }
  return '<section class="diag-context">'+snapshotSummary(d)+'<h3>同一指标的最新表现</h3>'+live+'</section>';
}

function renderRevenue() {
  const {records,demo}=revenueSource();
  const scenes=[...new Set(records.map(r=>r.scene))].sort();
  if(!scenes.includes(revenueView.scene))revenueView.scene='';
  const selected=records.filter(r=>!revenueView.scene||r.scene===revenueView.scene);
  const latest=selected.reduce((v,r)=>r.date>v?r.date:v,'');
  const end=revenueView.end||latest, span=revenueView.period;
  const current=businessRange(selected,end,span), prior=businessRange(selected,revDay(end,-span),span);
  const complete=current.days===span&&prior.days===span;
  const key=revenueView.metric, metric=businessMetrics[key], hasData=current.days>0;
  analysisInput=buildAnalysisInput(key,revenueView.scene,span,demo,current,prior);
  const stats=Object.entries(businessMetrics).filter(([id])=>id!=='opportunityRevenue').map(([id,m])=>{
    const value=hasData?current.total[id]:null;
    return '<button class="rev-stat '+(id===key?'selected':'')+'" data-rev-metric="'+id+'" aria-pressed="'+(id===key)+'"><span>'+icon(m.icon)+m.label+'</span><strong>'+displayBusiness(id,value,true)+'</strong><small>'+m.unit+'</small><em>'+compareBusiness(id,value,prior.total[id],complete)+'</em></button>';
  }).join('');
  const funnel=[['可售机会','opportunities'],['成功填充','filled'],['广告展示','impressions']].map(([label,id])=>{
    const share=current.total.opportunities?current.total[id]/current.total.opportunities*100:0;
    return '<div class="funnel-line"><div><span>'+label+'</span><b>'+displayBusiness(id,hasData?current.total[id]:null,true)+'</b></div><div class="funnel-rail"><i style="width:'+share+'%"></i></div></div>';
  }).join('');
  const grouped=new Map();
  for(const r of current.selected){if(!grouped.has(r.scene))grouped.set(r.scene,[]);grouped.get(r.scene).push(r);}
  const breakdown=[...grouped].map(([scene,data])=>({scene,...totals(data)})).sort((a,b)=>b.revenue-a.revenue);
  const rows=breakdown.map(r=>'<tr><td><button class="scene-link" data-drill-scene="'+esc(r.scene)+'" aria-label="查看'+esc(r.scene)+'的经营趋势">'+esc(r.scene)+icon('right')+'</button></td><td>¥'+displayBusiness('revenue',r.revenue)+'</td><td>'+ (current.total.revenue?(r.revenue/current.total.revenue*100).toFixed(1)+'%':'—')+'</td><td>'+displayBusiness('impressions',r.impressions)+'</td><td>'+displayBusiness('fillRate',r.fillRate)+(r.fillRate==null?'':'%')+'</td><td>'+displayBusiness('ecpm',r.ecpm)+'</td></tr>').join('');
  $('#revenue-monitor').classList.toggle('expanded',revenueView.expanded);
  $('#revenue-monitor').innerHTML=(revenueView.expanded?'<div class="rev-screen-head"><h1 class="rev-screen-title">经营监控</h1><button id="rev-expand" class="outline">退出大屏</button></div>':'')+'<div class="rev-toolbar"><div class="rev-source"><b>'+(demo?'示例数据':'已导入日报')+'</b><span>最近统计日 '+latest+'</span></div><div class="rev-controls">'+
    '<div class="seg">'+[1,7,30].map(n=>'<button data-rev-period="'+n+'" class="'+(span===n?'active':'')+'">'+(n===1?'单日':'近 '+n+' 天')+'</button>').join('')+'</div>'+
    inputs('全部场景',scenes,'rev-scene',revenueView.scene)+'<label class="rev-date">截至 <input type="date" id="rev-end" aria-label="截至日期" value="'+end+'"></label><button id="rev-import" class="outline">'+icon('download')+'导入日报</button>'+(revenueView.expanded?'':'<button id="rev-expand" class="outline">大屏模式</button>')+'</div></div>'+
    '<div class="rev-stats">'+stats+'</div><div class="rev-charts"><section class="pool rev-trend"><div class="rev-heading"><h2 id="trend-title" tabindex="-1">'+(revenueView.scene?esc(revenueView.scene)+' · ':'')+metric.label+'趋势</h2><span>'+current.start+' 至 '+end+'</span>'+(revenueView.scene?'<button class="outline" data-reset-scene>返回全部场景</button>':'')+'<button class="outline" id="analyze-metric" '+(hasData?'':'disabled')+'>诊断分析</button></div>'+revenueChart(current.daily,key)+
    '<p class="rev-caption">已覆盖 '+current.days+' / '+span+' 个统计日 · 北京时间</p></section><section class="pool rev-funnel"><div class="rev-heading"><h2>流量变现漏斗</h2></div>'+funnel+
    '<p class="rev-caption"><button class="outline" data-rev-metric="opportunityRevenue" aria-pressed="'+(key==='opportunityRevenue')+'">每千次可售机会收入　'+(current.total.opportunityRevenue==null?'—':'¥'+displayBusiness('opportunityRevenue',current.total.opportunityRevenue))+'</button></p></section></div>'+
    '<section class="pool rev-breakdown"><div class="rev-heading"><h2>分场景收入</h2><span>人民币 CNY</span></div>'+
    (rows?'<div class="tablewrap"><table><thead><tr><th>广告场景</th><th>广告收入</th><th>收入占比</th><th>展示量</th><th>填充率</th><th>展示 eCPM</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="rev-empty">该时段暂无日报。</p>')+
    '<details class="rev-defs"><summary>指标口径</summary><p>填充率 = 成功填充数 ÷ 可售机会数。展示 eCPM = 广告收入 ÷ 展示量 × 1,000。周期指标按累计量计算，环比使用前一个等长周期。缺失日期在趋势图上留空。</p></details></section>';
}

function revenueExample(){
  return {schemaVersion:1,currency:'CNY',timezone:'Asia/Shanghai',records:[
    {date:revDay(reportToday(),-1),scene:'推荐流',revenue:2400,opportunities:120000,filled:108000,impressions:100000}
  ]};
}
function revenueImportDialog() {
  openDialog(dhead('导入经营日报')+'<div class="dbody"><p>按统计日和广告场景提交汇总数据。首次导入后，大屏会切换到你的业务数据。再次导入相同日期和场景时更新该条记录。</p>'+
    '<pre class="exp-json">'+esc(JSON.stringify(revenueExample(),null,2))+'</pre><p>revenue 为广告收入（人民币元）；opportunities、filled、impressions 分别为可售机会、成功填充和展示次数。每次机会最多对应一次展示。</p>'+
    '<form id="rev-upload"><label class="field">经营日报 JSON<input type="file" name="file" accept=".json,application/json" required></label><p class="exp-error" role="alert"></p>'+
    '<div class="exp-actions"><button type="button" class="outline" id="rev-template">下载模板</button><button type="submit" class="primary">导入日报</button></div></form></div>');
}
function setRevenueExpanded(expanded) {
  revenueView.expanded=expanded;
  renderRevenue();
  document.getElementById('rev-expand')?.focus();
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-drill-scene],[data-reset-scene],[data-rev-period],[data-rev-metric],#rev-import,#rev-template,#rev-expand,#analyze-metric,[data-open-monitor]');
  if(!b)return;
  if('drillScene' in b.dataset || 'resetScene' in b.dataset){
    // Keep the reporting window fixed when comparing a scene with the whole business.
    revenueView.end=$('#rev-end').value;
    revenueView.scene=b.dataset.drillScene||'';
    renderRevenue();
    $('#trend-title').focus();return;
  }
  if(b.dataset.revPeriod){revenueView.period=Number(b.dataset.revPeriod);renderRevenue();}
  if(b.dataset.revMetric){revenueView.metric=b.dataset.revMetric;renderRevenue();}
  if(b.id==='analyze-metric' && analysisInput?.current.coveredDays)showMetricAnalysis(analysisInput);
  if(b.dataset.openMonitor){
    const d=rows.find(r=>r.id===Number(b.dataset.openMonitor))?.diagnosis;
    if(d){dialog.close();Object.assign(revenueView,{scene:d.scene,period:d.span,metric:d.key,end:'',expanded:false});view.nav='经营监控';render();}
  }
  if(b.id==='rev-import')revenueImportDialog();
  if(b.id==='rev-expand')setRevenueExpanded(!revenueView.expanded);
  if(b.id==='rev-template'){
    const url=URL.createObjectURL(new Blob([JSON.stringify(revenueExample(),null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='媒体经营日报模板.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&revenueView.expanded&&!dialog.open)setRevenueExpanded(false);
});
document.addEventListener('change',event=>{
  if(event.target.id==='rev-scene'){revenueView.scene=event.target.value;renderRevenue();}
  if(event.target.id==='rev-end'&&(!event.target.value||/^\d{4}-\d{2}-\d{2}$/.test(event.target.value))){revenueView.end=event.target.value;renderRevenue();}
});
document.addEventListener('submit',async event=>{
  if(event.target.id!=='rev-upload')return;
  event.preventDefault();const form=event.target,button=form.querySelector('[type=submit]');button.disabled=true;
  try{
    const file=new FormData(form).get('file');
    if(!file?.size)throw new Error('请选择非空的 JSON 文件。');
    let json;try{json=JSON.parse(await file.text());}catch{throw new Error('文件不是有效的 JSON。');}
    const count=importRevenue(json);dialog.close();renderRevenue();toast('已导入 '+count+' 条经营日报');
  }catch(error){form.querySelector('.exp-error').textContent=error.message;button.disabled=false;}
});
window.addEventListener('storage',event=>{if(event.key===revenueKey&&view.nav==='经营监控')renderRevenue()});
