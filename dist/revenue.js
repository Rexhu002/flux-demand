'use strict';

const revenueKey='flowdesk-business-report-v1';
const revenueView={period:1,scene:'',adType:'',panel:'trend',baseline:'',end:'',metric:'revenue',expanded:false};
const monitorFilters={direction:'',minChange:0,customerTag:'',evidenceState:''};
function filterResetButton(panel){
  return '<button type="button" class="outline" data-reset-monitor-filters="'+panel+'">清除筛选</button>';
}
function resetMonitorFilters(panel){
  if(panel==='overview'){monitorFilters.direction='';monitorFilters.minChange=0;}
  if(panel==='customers')monitorFilters.customerTag='';
  if(panel==='evidence')monitorFilters.evidenceState='';
}
const businessMetrics={
  revenue:{label:'广告收入',unit:'元',icon:'bid'},
  impressions:{label:'广告展示',unit:'次',icon:'chart'},
  ecpm:{label:'展示 eCPM',unit:'元',icon:'sliders'}
};
function revDay(date,offset) {
  const value=new Date(date+'T00:00:00Z');
  value.setUTCDate(value.getUTCDate()+offset);
  return value.toISOString().slice(0,10);
}
function demoRevenue(end) {
  const scenes=['大家还在看','周边推荐卡','激励视频'];
  const result=[];
  for(let i=0;i<60;i++) {
    for(const [j,scene] of scenes.entries()){
      const wave=Math.sin(i*0.65+j)*0.09+Math.cos(i*0.26)*0.05;
      const requests=Math.round([950000,410000,195000][j]*(1+i/260+wave));
      const recall=Math.round(requests*([.92,.87,.95][j]+wave/8));
      const impressions=Math.round(recall*[.93,.90,.97][j]);
      const revenue=Math.round(impressions/1000*[23,31,47][j]*(1+wave)*100)/100;
      const clicks=Math.round(impressions*(0.012+j/500+wave/100));
      const first=Math.round(revenue*(0.55+wave)*100)/100,firstClicks=Math.round(clicks*0.60);
      const partClicks=Math.round(firstClicks*(0.4+wave)),partRevenue=Math.round(first*(0.35+wave)*100)/100;
      result.push({date:revDay(end,i-59),scene,adType1:j<2?'详情页':'激励视频',impressions,revenue,
        traffic:{requests,recall,effectiveClicks:clicks},
        customers:[{tag:'餐饮',revenue:first,clicks:firstClicks,entityType:'customer',entities:[
          {id:'示例客户甲',clicks:partClicks,revenue:partRevenue},{id:'示例客户乙',clicks:firstClicks-partClicks,revenue:Math.round((first-partRevenue)*100)/100}],activePoi:900+i,poiScope:'daily-tag-all-placements'},
          {tag:'休闲',revenue:Math.round((revenue-first)*100)/100,clicks:clicks-firstClicks,activePoi:620+i,poiScope:'daily-tag-all-placements'}]});
    }
  }
  return result;
}
function reportKey(row){
  const dimensions=[row.date,row.scene];
  if(row.adType1||row.workstreamId)dimensions.push(row.adType1||'',row.workstreamId||'');
  return JSON.stringify(dimensions);
}
function validateRevenue(payload) {
  if(payload?.schemaVersion!==1 || payload.currency!=='CNY' || payload.timezone!=='Asia/Shanghai' ||
    !Array.isArray(payload.records)||!payload.records.length) throw new Error('请使用版本 1 的经营日报，币种 CNY，时区 Asia/Shanghai。');
  const seen=new Set();
  return payload.records.map((r,i)=>{
    const fail=reason=>{throw new Error('第 '+(i+1)+' 条：'+reason)};
    if(!r || typeof r.scene!=='string'||!r.scene.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||
      !Number.isFinite(Date.parse(r.date+'T00:00:00Z'))||revDay(r.date,0)!==r.date)fail('请填写有效统计日和广告场景。');
    if(!Number.isSafeInteger(r.impressions)||r.impressions<0)fail('展示次数须为非负整数。');
    if(!Number.isFinite(r.revenue)||r.revenue<0)fail('收入金额须为非负数。');
    const out={date:r.date,scene:r.scene.trim(),revenue:r.revenue,impressions:r.impressions};
    for(const key of ['adType1','workstreamId']){
      if(r[key]==null||key==='workstreamId'&&r[key]==='')continue;
      if(typeof r[key]!=='string'||!r[key].trim())fail(key+' 须填写有效名称。');
      if(key==='workstreamId'&&(r[key]!==r[key].trim()||r[key].length>200))fail('业务线 ID 须为 1–200 字符且首尾没有空格。');
      out[key]=r[key];
    }
    for(const key of ['traffic','customers'])if(r[key]!=null)out[key]=r[key];
    const key=reportKey(out);
    if(seen.has(key))fail('相同统计日、场景、广告类型和业务线的明细重复。');seen.add(key);return out;
  });
}
function revenueSourceLabel({records,demo,mock}){
  if(mock)return '模拟经营数据';
  return demo?'模拟 Hive 分区':records.length?'已导入经营日报':'尚未接入经营数据';
}
function revenueSource(allowMonitorMock=false) {
  const records=databaseRecords('revenue');
  if(allowMonitorMock&&!demoMode&&!records.length){
    return {records:demoRevenue(revDay(reportToday(),-1)),demo:true,mock:true};
  }
  return {records,demo:demoMode};
}
function revenuePartition(row){return JSON.stringify([row.date,row.scene]);}
async function importRevenue(payload,{replacePartitions=false}={}) {
  const batch=validateRevenue(payload);
  const current=databaseRecords('revenue');
  const replaced=replacePartitions?new Set(batch.map(revenuePartition)):null;
  const retained=replaced?current.filter(r=>!replaced.has(revenuePartition(r))):current;
  const merged=new Map(retained.map(r=>[reportKey(r),r]));
  for(const r of batch)merged.set(reportKey(r),r);
  await writeCollections({revenue:[...merged.values()]});
  revenueView.scene='';revenueView.end='';revenueView.adType='';revenueView.baseline='';return batch.length;
}
function totals(records) {
  const sum={revenue:0,impressions:0};
  for(const r of records){sum.revenue+=r.revenue;sum.impressions+=r.impressions;}
  sum.ecpm=sum.impressions?sum.revenue/sum.impressions*1000:null;
  return sum;
}
function displayBusiness(key,n,compact=false) {
  if(n==null)return '—';
  if(compact && n>=100000)return (n/10000).toLocaleString('zh-CN',{maximumFractionDigits:1})+'万';
  return n.toLocaleString('zh-CN',{maximumFractionDigits:key==='ecpm'||key==='revenue'?2:0});
}
function compareBusiness(key,value,prior,covered,label='较上期') {
  if(!covered||value==null||prior==null)return '上期数据不足';
  if(!prior)return '上期基数为零';
  const diff=(value-prior)/prior*100;
  return label+' '+groupNumber(diff,'%',true);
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
  if(!d||!Object.hasOwn(businessMetrics,d.key))return '';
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

function revenueSliceKey(row){
  return JSON.stringify([row.scene,row.adType1||'',row.workstreamId||'']);
}
function revenueSliceLabel(row){
  return [row.scene,row.adType1&&'广告类型 '+row.adType1,row.workstreamId&&'业务线 '+row.workstreamId].filter(Boolean).join(' / ');
}
function observedRevenueSlices(records,scene){
  const slices=new Map();
  for(const row of records){
    if(!scene||row.scene===scene)slices.set(revenueSliceKey(row),row);
  }
  if(scene&&!slices.size)slices.set(revenueSliceKey({scene}),{scene});
  return slices;
}
// One exact revenue slice per line. Optional boundaries are inclusive Shanghai dates.
function revenueSchedule(value){
  const valid=d=>!d||(/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&revDay(d,0)===d);
  if(!value?.trim())return [];
  return value.trim().split(/\r?\n/).filter(s=>s.trim()).map((line,i)=>{
    const fields=line.split('|').map(v=>v.trim());
    const [scene,adType1='',workstreamId='',from='',until='']=fields;
    if(!scene||fields.length>5||fields.some(v=>v.length>200)||!valid(from)||!valid(until)||from&&until&&from>until)
      throw Error('经营应到清单第 '+(i+1)+' 行无效，请核对场景和起止日期。');
    return {scene,adType1,workstreamId,from,until};
  });
}
function revenueScheduleText(){
  if(typeof companyProfile==='undefined'||!companyProfile?.revenue_schedule)return '';
  try{const text=JSON.parse(companyProfile.revenue_schedule);return typeof text==='string'?text:'';}catch{return '';}
}
function checkRevenueDays(range,slices,schedule=[]){
  const dailySlices=new Map(),missing=[],incompleteScenes=new Set();
  for(const row of range.selected){
    if(!dailySlices.has(row.date))dailySlices.set(row.date,new Set());
    dailySlices.get(row.date).add(revenueSliceKey(row));
  }
  for(const {date} of range.daily){
    const absent=[];
    const expected=new Map(slices);
    for(const row of schedule){
      if((row.from&&date<row.from)||(row.until&&date>row.until))continue;
      expected.set(revenueSliceKey(row),row);
    }
    for(const [key,row] of expected){
      if(dailySlices.get(date)?.has(key))continue;
      incompleteScenes.add(row.scene);
      absent.push(revenueSliceLabel(row));
    }
    if(!expected.size||absent.length)missing.push({date,scenes:absent.sort()});
  }
  return {full:range.daily.length-missing.length,missing,expected:range.daily.length,incompleteScenes:[...incompleteScenes]};
}
function assessRevenueCoverage(current,prior={daily:[],selected:[]},scene='',adType='',ignoreSchedule=false){
  let schedule=[],invalid=false;
  try{schedule=ignoreSchedule?[]:revenueSchedule(revenueScheduleText()).filter(r=>(!scene||r.scene===scene)&&(!adType||r.adType1===adType));}
  catch{invalid=true;}
  const slices=observedRevenueSlices([...prior.selected,...current.selected],scene);
  // Retired slices must not be required outside their effective dates.
  const dates=[...prior.daily,...current.daily].map(d=>d.date);
  const applies=(r,date)=>(!r.from||date>=r.from)&&(!r.until||date<=r.until);
  const active=schedule.filter(r=>dates.some(date=>applies(r,date)));
  const names=[...new Set([...slices.values(),...active].map(row=>row.scene))].sort();
  // Adjacent validity windows for one slice may cover both periods together.
  const windows=new Map();
  for(const row of schedule){
    const key=revenueSliceKey(row);
    if(!windows.has(key))windows.set(key,[]);
    windows.get(key).push(row);
  }
  const changedScenes=new Set();
  for(const [key,rules] of windows){
    const observed=slices.delete(key);
    const expected=dates.filter(date=>rules.some(r=>applies(r,date))).length;
    if((observed||expected)&&expected!==dates.length)changedScenes.add(rules[0].scene);
  }
  const sameScope=!changedScenes.size;
  const a=checkRevenueDays(prior,slices,active),b=checkRevenueDays(current,slices,active);
  const complete=!invalid&&sameScope&&!!names.length&&!a.missing.length&&!b.missing.length;
  const basis=invalid?'应到清单格式异常':!sameScope?'应到范围发生变化':!active.length?'按已到明细':complete?'应到明细已齐':'应到明细未齐';
  return {names,prior:a,current:b,complete,basis,invalid,changedScenes:[...changedScenes]};
}

function sceneRevenueChanges(current,prior,coverage){
  if(coverage.invalid)return [];
  const group=range=>{
    const map=new Map();
    for(const r of range.selected){
      map.set(r.scene,(map.get(r.scene)||0)+r.revenue);
    }
    return map;
  };
  const a=group(prior),b=group(current),changes=[];
  const incomplete=new Set([...coverage.current.incompleteScenes,...coverage.prior.incompleteScenes,...(coverage.changedScenes||[])]);
  for(const scene of coverage.names){
    if(incomplete.has(scene)||!a.has(scene)||!b.has(scene))continue;
    const before=a.get(scene)/prior.daily.length,after=b.get(scene)/current.daily.length;
    const diff=after-before;
    changes.push({scene,before,after,diff});
  }
  return changes.sort((x,y)=>Math.abs(y.diff)-Math.abs(x.diff)||x.scene.localeCompare(y.scene));
}

function revenuePulse(current,prior,coverage){
  const money=v=>displayBusiness('revenue',v),signed=v=>(v>0?'+':'')+money(v);
  const changes=sceneRevenueChanges(current,prior,coverage);
  const heading=(r)=>r.start===r.end?r.end:r.start+' 至 '+r.end;
  const gaps=(label,c)=>c.missing.map(m=>'<li>'+label+' '+m.date+' · '+esc(m.scenes.join('、')||'当天无记录')+'</li>').join('');
  const health='<details class="pulse-health"><summary>'+ (coverage.complete?'观测场景覆盖完整':'暂不可比')+' · 基期 '+coverage.prior.full+'/'+prior.daily.length+' 天，本期 '+coverage.current.full+'/'+current.daily.length+' 天</summary>'+
    '<p>按场景、广告类型和业务线逐日核对。已配置应到清单的组合按生效日期核对，其余组合按两期已到明细核对。</p>'+
    (coverage.changedScenes?.length?'<p>应到范围变化的场景 · '+esc(coverage.changedScenes.join('、'))+'</p>':'')+
    (coverage.prior.missing.length||coverage.current.missing.length?'<ul>'+gaps('基期',coverage.prior)+gaps('本期',coverage.current)+'</ul>':'')+'</details>';
  const kpis=[['日均广告收入','revenue','元'],['日均展现','impressions','次'],['周期 eCPM','ecpm','元']];
  const cards=kpis.map(([label,key,unit])=>{
    const read=(range,check)=>check.full===check.expected && check.full>0?(key==='ecpm'?range.total.ecpm:range.total[key]/range.daily.length):null;
    const before=read(prior,coverage.prior),after=read(current,coverage.current);
    const value=v=>v==null?'—':displayBusiness(key,v)+' '+unit;
    let diff='待核对可比数据';
    if(coverage.complete&&before!=null&&after!=null)diff='差值 '+signed(after-before)+' '+unit+' · '+(before===0?'基期为 0':groupNumber(relativeLift(before,after),'%',true));
    return '<div class="pulse-kpi"><span>'+label+'</span><strong>'+value(after)+'</strong><small>基期 '+value(before)+'</small><small>'+diff+'</small></div>';
  }).join('');
  const rankFilter='<form id="rank-filter-form" class="monitor-filters"><label>涨跌方向 '+inputs('全部方向',['增长','下降'],'rank-direction',monitorFilters.direction)+'</label>'+
    '<label>最小日均差额（绝对值） <input id="rank-minimum" type="number" min="0" step="any" placeholder="0" value="'+(monitorFilters.minChange||'')+'"> 元/日</label>'+
    '<button class="outline" type="submit">应用</button>'+filterResetButton('overview')+'</form>';
  const ranks=(title,all)=>{
    if(monitorFilters.direction && monitorFilters.direction!==title)return '';
    const list=all.filter(row=>Math.abs(row.diff)>=monitorFilters.minChange);
    const total=all.reduce((s,r)=>s+Math.abs(r.diff),0);
    return '<section><h3>'+title+'</h3>'+(list.length?'<ol>'+list.map(r=>'<li><button type="button" data-pulse-scene="'+esc(r.scene)+'"><span><b>'+esc(r.scene)+'</b><small>基期 '+money(r.before)+' · 本期 '+money(r.after)+'</small></span><span><b>'+signed(r.diff)+' 元/日</b><small>占'+title+' '+groupNumber(Math.abs(r.diff)/total*100,'%')+'</small></span></button></li>').join('')+'</ol>':'<p>'+(!changes.length?'暂无覆盖完整的可比场景':all.length?'没有达到所设差额的场景':'可比场景无'+title)+'</p>')+'</section>';
  };
  return '<section class="pool rev-pulse"><header><h2>收入异动</h2><span>'+esc(revenueView.scene||'全部场景')+' · 北京时间</span></header><p>本期 '+heading(current)+'　对比　基期 '+heading(prior)+'</p>'+health+
    '<div class="pulse-kpis">'+cards+'</div><h3>场景贡献</h3><p>按日均收入差额排序，占比以筛选前全部可比场景的增长或下降金额为分母。点击场景查看量价诊断。</p>'+
    rankFilter+'<div class="pulse-ranks'+(monitorFilters.direction?' one-direction':'')+'">'+ranks('增长',changes.filter(r=>r.diff>0))+ranks('下降',changes.filter(r=>r.diff<0))+'</div>'+
    (coverage.complete?'':'<p>已排除明细缺失或应到范围变化的场景，贡献仅代表可比场景。</p>')+'</section>';
}

function revenueDrivers(input){
  const a=input.prior.totals,b=input.current.totals;
  if(input.metric.key!=='revenue'||!a||!b||!input.coverage?.complete)return '';
  const span=input.periodDays,delta=(b.revenue-a.revenue)/span;
  const price=v=>displayBusiness('revenue',v);
  const row=(label,x,y)=>'<li>'+label+'　基期 '+price(x)+'，本期 '+price(y)+'</li>';
  let evidence='基期或本期的收入、展现为零，无法做对数拆解。';
  if([a.revenue,b.revenue,a.impressions,b.impressions].every(x=>x>0)){
    const logChange=Math.log(b.revenue/a.revenue);
    const scale=logChange===0?a.revenue/span:delta/logChange;
    const volume=scale*Math.log(b.impressions/a.impressions);
    const unitPrice=scale*Math.log(b.ecpm/a.ecpm);
    evidence='按展现 × eCPM / 1000 拆解，展现变化对应 '+price(volume)+' 元/日，eCPM 变化对应 '+price(unitPrice)+' 元/日。两项合计 '+price(volume+unitPrice)+' 元/日。';
  }
  return '<section class="pulse-driver"><h3>场景量价诊断</h3><ul>'+row('日均收入（元）',a.revenue/span,b.revenue/span)+row('日均展现（次）',a.impressions/span,b.impressions/span)+row('周期 eCPM（元）',a.ecpm,b.ecpm)+'</ul><p>'+evidence+'</p><p class="muted">此处解释指标贡献。判断业务原因还需要卡位、客户供给或实验记录。</p></section>';
}

let mobileRevenueFilters=false;
document.addEventListener('click',event=>{
  const toggle=event.target.closest('[data-mobile-rev-filters]');if(!toggle)return;
  mobileRevenueFilters=!mobileRevenueFilters;renderRevenue();
  document.querySelector('[data-mobile-rev-filters]').focus({preventScroll:true});
});
function renderRevenue() {
  const source=revenueSource(true),{records,demo}=source;
  const types=[...new Set(records.map(r=>r.adType1).filter(Boolean))].sort();
  if(!types.includes(revenueView.adType))revenueView.adType='';
  const scoped=records.filter(r=>!revenueView.adType||r.adType1===revenueView.adType);
  const scenes=[...new Set(scoped.map(r=>r.scene))].sort();
  if(!scenes.includes(revenueView.scene))revenueView.scene='';
  const selected=scoped.filter(r=>!revenueView.scene||r.scene===revenueView.scene);
  const latest=selected.reduce((v,r)=>r.date>v?r.date:v,'');
  const yesterday=revDay(reportToday(),-1);
  const lastClosed=selected.reduce((v,r)=>r.date<=yesterday&&r.date>v?r.date:v,'');
  const end=revenueView.end||lastClosed||yesterday, span=revenueView.period;
  const current=businessRange(selected,end,span), prior=businessRange(selected,revenueView.baseline||revDay(end,span===1?-7:-span),span);
  const coverage=assessRevenueCoverage(current,prior,revenueView.scene,revenueView.adType,source.mock);
  const complete=coverage.complete;
  const key=revenueView.metric, metric=businessMetrics[key], hasData=current.days>0;
  analysisInput=buildAnalysisInput(key,revenueView.scene,span,demo,current,prior);
  analysisInput.coverage=coverage;analysisInput.adType1=revenueView.adType||null;
  const stats=Object.entries(businessMetrics).map(([id,m])=>{
    const value=hasData?current.total[id]:null;
    return '<button class="rev-stat '+(id===key?'selected':'')+'" data-rev-metric="'+id+'" aria-pressed="'+(id===key)+'"><span>'+icon(m.icon)+esc([revenueView.adType,revenueView.scene,m.label].filter(Boolean).join(' · '))+'</span><strong>'+displayBusiness(id,value,true)+'</strong><small>'+m.unit+'</small><em>'+(complete?compareBusiness(id,value,prior.total[id],true,span<=7&&prior.end===revDay(end,-7)?'周同比':'较对照期'):'场景覆盖不足')+'</em></button>';
  }).join('');
  const grouped=new Map();
  for(const r of current.selected){if(!grouped.has(r.scene))grouped.set(r.scene,[]);grouped.get(r.scene).push(r);}
  const breakdown=[...grouped].map(([scene,data])=>({scene,...totals(data)})).sort((a,b)=>b.revenue-a.revenue);
  const rows=breakdown.map(r=>'<tr><td><button class="scene-link" data-drill-scene="'+esc(r.scene)+'" aria-label="查看'+esc(r.scene)+'的经营趋势">'+esc(r.scene)+icon('right')+'</button></td><td>¥'+displayBusiness('revenue',r.revenue)+'</td><td>'+ (current.total.revenue?(r.revenue/current.total.revenue*100).toFixed(1)+'%':'—')+'</td><td>'+displayBusiness('impressions',r.impressions)+'</td><td>'+displayBusiness('ecpm',r.ecpm)+'</td></tr>').join('');
  $('#revenue-monitor').classList.toggle('expanded',revenueView.expanded);
  const controls=(revenueView.expanded?'<div class="rev-screen-head"><h1 class="rev-screen-title">经营监控</h1><button id="rev-expand" class="outline">退出大屏</button></div>':'')+'<button type="button" class="outline rev-filter-toggle" data-mobile-rev-filters aria-controls="rev-filter-panel" aria-expanded="'+mobileRevenueFilters+'">'+icon('sliders')+(mobileRevenueFilters?'收起筛选':'调整筛选')+'</button><div id="rev-filter-panel" class="rev-toolbar '+(mobileRevenueFilters?'mobile-open':'')+'"><div class="rev-source">'+(source.mock?'':'<b>'+revenueSourceLabel(source)+'</b>')+'<span>最近统计日 '+latest+'</span></div><div class="rev-controls">'+
    '<div class="seg">'+[1,7,14,30].map(n=>'<button data-rev-period="'+n+'" class="'+(span===n?'active':'')+'">'+(n===1?'单日':'近 '+n+' 天')+'</button>').join('')+'</div>'+
    (types.length?inputs('全部广告类型',types,'rev-type',revenueView.adType):'')+inputs('全部场景',scenes,'rev-scene',revenueView.scene)+'<label class="rev-date">截至 <input type="date" id="rev-end" aria-label="截至日期" max="'+yesterday+'" value="'+end+'"></label><label class="rev-date">基期截至 <input type="date" id="rev-base" max="'+yesterday+'" value="'+prior.end+'"></label>'+(revenueView.baseline?'<button class="outline" data-auto-base>自动基期</button>':'')+'<button id="rev-import" class="outline">'+icon('download')+'导入数据</button>'+(revenueView.expanded?'':'<button id="rev-expand" class="outline">大屏模式</button>')+'</div></div>'+
    '<div class="monitor-scope"><span class="coverage-basis">'+esc(coverage.basis)+'</span>'+(source.mock?'<b class="monitor-mock-label">模拟经营数据</b>':'')+'<strong>'+esc(revenueView.adType||'全部广告类型')+' · '+esc(revenueView.scene||'全部场景')+'</strong><span>统计 '+current.start+(span>1?' 至 '+current.end:'')+'　/　对照 '+prior.start+(span>1?' 至 '+prior.end:'')+'</span><button class="outline" data-monitor-board="'+end+'" '+(source.mock?'data-monitor-mock':'')+'>在数据看板查看明细</button>'+(canViewSchedules()&&!source.mock?'<a class="dataset-info-link" href="#data/datasets?id=revenue">数据集详情</a>':'')+'</div>'+
    '<nav class="monitor-nav" aria-label="经营诊断视图">'+monitorViews.map(([id,label])=>'<button type="button" data-monitor-panel="'+id+'" aria-pressed="'+(revenueView.panel===id)+'">'+label+'</button>').join('')+'</nav>';
  const monitor=$('#revenue-monitor');
  let content;
  if(revenueView.panel==='overview')content=revenuePulse(current,prior,coverage);
  else if(revenueView.panel==='traffic')content=trafficDiagnosis(current,prior,coverage)+
    (coverage.complete?'<section class="pool monitor-panel">'+revenueDrivers({...analysisInput,metric:{key:'revenue'}})+'</section>':'');
  else if(revenueView.panel==='customers')content=customerDiagnosis(current,prior,coverage,records);
  else if(revenueView.panel==='evidence')content=evidencePanel(current,prior,coverage)+'<button class="outline" id="analyze-metric" '+(hasData?'':'disabled')+'>查看指标诊断</button>';
  else content='<div class="rev-stats">'+stats+'</div><section class="pool rev-trend monitor-panel"><div class="rev-heading"><h2 id="trend-title" tabindex="-1">'+(revenueView.scene?esc(revenueView.scene)+' · ':'')+metric.label+(span===1?'单日对照':'趋势')+'</h2><button class="outline" id="analyze-metric" '+(hasData?'':'disabled')+'>诊断分析</button></div>'+(span===1?'<dl class="rev-day-pair">'+[[current,'统计日'],[prior,'对照日']].map(([range,name])=>'<div><dt>'+name+' · '+range.end+'</dt><dd>'+displayBusiness(key,range.days?range.total[key]:null)+' '+esc(metric.unit)+'</dd></div>').join('')+'</dl>':revenueChart(current.daily,key))+
    '<p class="rev-caption">有数据 '+current.days+' / '+span+' 天 · 明细齐全 '+coverage.current.full+' 天 · 北京时间</p></section>'+
    '<section class="pool rev-breakdown"><div class="rev-heading"><h2>分场景收入</h2><span>人民币 CNY</span></div>'+
    (rows?'<div class="tablewrap"><table><thead><tr><th>广告场景</th><th>广告收入</th><th>收入占比</th><th>展示量</th><th>展示 eCPM</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="rev-empty">该时段暂无日报。</p>')+
    '<details class="rev-defs"><summary>指标口径</summary><p>展示 eCPM = 广告收入 ÷ 展示量 × 1,000。单日与上周同星期对比，多日范围与前一等长周期对比。缺失日期在趋势图上留空。</p></details></section>';
  const adapterNotice=typeof analyzeWithSkill==='function'&&hasData&&['trend','evidence'].includes(revenueView.panel)?
    '<p class="rev-caption">诊断分析将向'+(demoMode?'模拟 Agent':'已注册的经营诊断适配器')+'发送所选场景和广告类型两期的收入、展现、eCPM 日汇总及覆盖情况，不含客户明细。</p>':'';
  monitor.innerHTML=controls+adapterNotice+content;
}

function revenueExample(){
  return {schemaVersion:1,currency:'CNY',timezone:'Asia/Shanghai',records:[
    {date:revDay(reportToday(),-1),scene:'周边推荐卡',adType1:'详情页',workstreamId:'推荐广告',revenue:2400,impressions:100000,
      traffic:{requests:118000,recall:105000,effectiveClicks:1200},
      customers:[{tag:'餐饮',revenue:1500,clicks:800,activePoi:300,poiScope:'daily-tag-all-placements'}]}
  ]};
}
function revenueImportDialog() {
  if(demoMode){toast('演练使用固定模拟分区，请退出演练后导入经营日报。');return;}
  openDialog(dhead('导入经营日报')+'<div class="dbody"><p>同一统计日、场景可以包含多种广告类型和业务线。默认按完整维度更新单条记录。首次导入后，大屏显示你的经营数据。</p>'+
    '<pre class="exp-json">'+esc(JSON.stringify(revenueExample(),null,2))+'</pre><p>revenue 为广告收入（人民币元）；impressions 为广告展示次数。</p><p>可选字段：adType1 为广告类型，workstreamId 为成员授权使用的业务线 ID。未填业务线时按场景授权。traffic 为同源商业请求、召回 EPV 和计费有效点击。customers 按客户 showtag 提供客户侧收入与有效点击。activePoi 仅填同日期、同标签、无卡位约束的每日去重在投 POI，并注明模板中的 poiScope。可选 entityType（customer 或 poi）和 entities 数组，每个对象含 id、clicks、revenue。缺失字段可省略。不同卡位使用不同的 scene 名称。旧汇总升级为拆分明细时，请导入完整分区并核对替换范围。</p>'+
    '<form id="rev-upload"><label class="field">经营日报 JSON<input type="file" name="file" accept=".json,application/json" required></label><label><input type="checkbox" name="replacePartitions"> 用文件替换所含日期、场景的全部记录</label><p class="exp-error" role="alert"></p>'+
    '<div class="exp-actions"><button type="button" class="outline" id="rev-template">下载模板</button><button type="submit" class="primary">导入日报</button></div></form></div>');
}
function setRevenueExpanded(expanded) {
  revenueView.expanded=expanded;
  renderRevenue();
  document.getElementById('rev-expand')?.focus();
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-reset-monitor-filters],[data-monitor-panel],[data-auto-base],[data-pulse-scene],[data-drill-scene],[data-reset-scene],[data-rev-period],[data-rev-metric],#rev-import,#rev-template,#rev-expand,#analyze-metric,[data-open-monitor]');
  if(!b)return;
  if(b.dataset.resetMonitorFilters){
    const panel=b.dataset.resetMonitorFilters;
    resetMonitorFilters(panel);renderRevenue();
    document.querySelector('[data-reset-monitor-filters="'+panel+'"]')?.focus({preventScroll:true});return;
  }
  if(b.dataset.monitorPanel){
    revenueView.panel=b.dataset.monitorPanel;renderRevenue();
    document.querySelector('[data-monitor-panel="'+revenueView.panel+'"]')?.focus({preventScroll:true});return;
  }
  if('autoBase' in b.dataset){revenueView.baseline='';renderRevenue();return;}
  if(b.dataset.pulseScene){
    revenueView.scene=b.dataset.pulseScene;revenueView.end=analysisInput.current.end;revenueView.panel='traffic';
    renderRevenue();document.querySelector('[data-monitor-panel="traffic"]')?.focus({preventScroll:true});return;
  }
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
    if(d&&Object.hasOwn(businessMetrics,d.key)){dialog.close();Object.assign(revenueView,{scene:d.scene,adType:'',baseline:'',panel:'trend',period:d.span,metric:d.key,end:'',expanded:false});view.nav='经营监控';render();}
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
  if(event.target.id==='monitor-customer-tag'||event.target.id==='monitor-evidence-state'){
    const id=event.target.id;
    monitorFilters[id==='monitor-customer-tag'?'customerTag':'evidenceState']=event.target.value;
    renderRevenue();document.getElementById(id)?.focus({preventScroll:true});return;
  }
  if(event.target.id==='rev-type'){revenueView.adType=event.target.value;revenueView.scene='';revenueView.end=analysisInput.current.end;renderRevenue();return;}
  if(event.target.id==='rev-base'&&event.target.validity.valid){revenueView.baseline=event.target.value;renderRevenue();return;}
  if(event.target.id==='rev-scene'){revenueView.scene=event.target.value;revenueView.end=analysisInput.current.end;renderRevenue();}
  if(event.target.id==='rev-end'&&event.target.validity.valid&&(!event.target.value||/^\d{4}-\d{2}-\d{2}$/.test(event.target.value))){revenueView.end=event.target.value;renderRevenue();}
});
document.addEventListener('submit',async event=>{
  if(event.target.id==='rank-filter-form'){
    event.preventDefault();
    const form=event.target;if(!form.reportValidity())return;
    monitorFilters.direction=form.querySelector('#rank-direction').value;
    monitorFilters.minChange=Number(form.querySelector('#rank-minimum').value);
    renderRevenue();document.querySelector('#rank-filter-form [type="submit"]')?.focus({preventScroll:true});return;
  }
  if(event.target.id!=='rev-upload')return;
  event.preventDefault();const form=event.target,button=form.querySelector('[type=submit]');button.disabled=true;
  try{
    const file=new FormData(form).get('file');
    if(!file?.size)throw new Error('请选择非空的 JSON 文件。');
    let json;try{json=JSON.parse(await file.text());}catch{throw new Error('文件不是有效的 JSON。');}
    const replacePartitions=form.elements.replacePartitions.checked;
    if(replacePartitions){
      const batch=validateRevenue(json),partitions=new Set(batch.map(revenuePartition));
      const previous=databaseRecords('revenue').filter(row=>partitions.has(revenuePartition(row)));
      if(previous.length){
        const describe=rows=>rows.length+' 条，收入 '+displayBusiness('revenue',totals(rows).revenue)+' 元，展示 '+displayBusiness('impressions',totals(rows).impressions)+' 次';
        const message='替换 '+partitions.size+' 个日期和场景的全部记录？\n当前：'+describe(previous)+'\n文件：'+describe(batch)+'\n这些分区中未列入文件的广告类型和业务线也将被移除。';
        if(!window.confirm(message)){button.disabled=false;return;}
      }
    }
    const count=await importRevenue(json,{replacePartitions});dialog.close();renderRevenue();toast('已导入 '+count+' 条经营日报');
  }catch(error){form.querySelector('.exp-error').textContent=error.message;button.disabled=false;}
});
