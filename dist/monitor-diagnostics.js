'use strict';

const monitorViews=[['overview','异动总览'],['traffic','流量诊断'],['customers','客户供给'],['evidence','证据与缺口']];
const ratioOf=(a,b)=>a==null||b==null||b===0?null:a/b;
function monitorTable(headers,rows){
  return '<div class="monitor-scroll"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(cells=>'<tr>'+cells.map((v,i)=>i?'<td>'+esc(v)+'</td>':'<th scope="row">'+esc(v)+'</th>').join('')+'</tr>').join('')+'</tbody></table></div>';
}
function periodTraffic(range){
  const records=range.selected,n=range.daily.length;
  const sum=k=>records.length&&records.every(r=>Number.isFinite(r.traffic?.[k]))?records.reduce((s,r)=>s+r.traffic[k],0):null;
  const req=sum('requests'),recall=sum('recall'),clicks=sum('effectiveClicks'),t=range.total;
  const daily=v=>v==null?null:v/n;
  return {factors:[daily(req),ratioOf(recall,req),ratioOf(t.impressions,recall),ratioOf(clicks,t.impressions),ratioOf(t.revenue,clicks)],
    volume:[daily(req),daily(recall),daily(t.impressions),daily(clicks),daily(t.revenue)]};
}
function trafficDiagnosis(current,prior,coverage){
  const a=periodTraffic(prior),b=periodTraffic(current);
  const labels=['商业请求','召回率','每次召回展现数','有效点击率','ACP'];
  const amount=(v,ok)=>ok?groupNumber(v):'—';
  const okA=coverage.prior.full===prior.daily.length,okB=coverage.current.full===current.daily.length;
  const quantities=['商业请求','召回 EPV','广告展现','计费有效点击','收入（元）'].map((label,i)=>[label,amount(a.volume[i],okA),amount(b.volume[i],okB)]);
  const close=(x,y)=>Math.abs(x-y)<=1e-8*Math.max(1,Math.abs(y));
  const closed=x=>x.factors.every(v=>v!=null)&&close(x.factors.reduce((p,v)=>p*v,1),x.volume[4]);
  const reconciled=coverage.complete&&closed(a)&&closed(b);
  const positive=reconciled&&[...a.factors,...b.factors].every(v=>v>0);
  const delta=b.volume[4]-a.volume[4];
  const canSplit=positive&&!close(a.volume[4],b.volume[4]);
  const factors=labels.map((label,i)=>{
    const pct=i===1||i===3,fmt=(v,ok)=>ok&&v!=null?groupNumber(v*(pct?100:1),pct?'%':''):'—';
    const x=a.factors[i],y=b.factors[i];
    const part=canSplit?delta*Math.log(y/x)/Math.log(b.volume[4]/a.volume[4]):null;
    return [label,fmt(x,okA),fmt(y,okB),coverage.complete&&x!=null&&y!=null?groupNumber((y-x)*(pct?100:1),pct?' pp':'',true):'—',groupNumber(part,'',true)];
  });
  return '<section class="pool monitor-panel"><h2>流量漏斗</h2><p>数量取日均；点击与 ACP 统一使用计费有效点击。</p>'+monitorTable(['节点','基期日均','本期日均'],quantities)+
    '<details><summary>经营日报的可售机会与填充</summary>'+monitorTable(['指标','基期','本期'],[
      ['日均可售机会',amount(prior.total.opportunities/prior.daily.length,okA),amount(current.total.opportunities/current.daily.length,okB)],
      ['日均成功填充',amount(prior.total.filled/prior.daily.length,okA),amount(current.total.filled/current.daily.length,okB)],
      ['填充率',okA?groupNumber(prior.total.fillRate,'%'):'—',okB?groupNumber(current.total.fillRate,'%'):'—']
    ])+'</details>'+
    '<h3>收入因子拆解</h3><p>'+ (reconciled?'五因子乘积已还原两期日均收入。':'五因子闭合待核验。')+(canSplit?' 下表按对数变化拆分日均收入差额。':' 零值、收入持平或数据不齐时仅列原始变化。')+' 页面 PV 未取得，暂从商业请求开始。</p>'+
    monitorTable(['因子','基期','本期','差值','贡献（元/日）'],factors)+'</section>';
}
function customerPeriod(range,tag,records){
  const amount={revenue:0,clicks:0};
  for(const row of range.selected){
    const item=row.customers?.find(c=>c.tag===tag);
    if(!item)return null;
    amount.revenue+=item.revenue;amount.clicks+=item.clicks;
  }
  if(!range.selected.length)return null;
  let poi=0;
  for(const day of range.daily){
    const values=new Set((records.get(JSON.stringify([day.date,tag]))||[]));
    if(values.size!==1){poi=null;break;}
    poi+=[...values][0];
  }
  return {daily:amount.revenue/range.daily.length,acp:ratioOf(amount.revenue,amount.clicks),poiDays:poi,arpu:ratioOf(amount.revenue,poi)};
}
function customerObjects(range,tag){
  const objects=new Map(),types=new Set();
  for(const row of range.selected){
    const group=row.customers?.find(c=>c.tag===tag);
    if(!group?.entities || !['customer','poi'].includes(group.entityType))return null;
    types.add(group.entityType);
    let clicks=0,revenue=0;
    for(const obj of group.entities){
      const item=objects.get(obj.id)||{clicks:0,revenue:0};
      item.clicks+=obj.clicks;item.revenue+=obj.revenue;objects.set(obj.id,item);
      clicks+=obj.clicks;revenue+=obj.revenue;
    }
    if(clicks!==group.clicks||Math.abs(revenue-group.revenue)>0.000001)return null;
  }
  if(types.size!==1)return null;
  return {objects,type:[...types][0],clicks:[...objects.values()].reduce((s,o)=>s+o.clicks,0)};
}
function acpDecomposition(prior,current,tag){
  const a=customerObjects(prior,tag),b=customerObjects(current,tag);
  if(!a?.clicks||!b?.clicks||a.type!==b.type)return null;
  const result={mix:0,rate:0,entered:0,exited:0,unclicked:0};
  for(const id of new Set([...a.objects.keys(),...b.objects.keys()])){
    const x=a.objects.get(id),y=b.objects.get(id);
    if(x?.clicks&&y?.clicks){
      const ax=x.revenue/x.clicks,by=y.revenue/y.clicks;
      result.mix+=(y.clicks/b.clicks-x.clicks/a.clicks)*ax;
      result.rate+=y.clicks/b.clicks*(by-ax);
    }else if(y?.clicks)result.entered+=y.revenue/b.clicks;
    else if(x?.clicks)result.exited-=x.revenue/a.clicks;
    if(x&&!x.clicks)result.unclicked-=x.revenue/a.clicks;
    if(y&&!y.clicks)result.unclicked+=y.revenue/b.clicks;
  }
  return result;
}

function customerDiagnosis(current,prior,coverage,source){
  const tags=new Set([...current.selected,...prior.selected].flatMap(r=>(r.customers||[]).map(c=>c.tag)));
  const poi=new Map();
  for(const r of source)for(const c of r.customers||[])if(c.poiScope==='daily-tag-all-placements'&&Number.isSafeInteger(c.activePoi)){
    const key=JSON.stringify([r.date,c.tag]);if(!poi.has(key))poi.set(key,new Set());poi.get(key).add(c.activePoi);
  }
  const completeA=coverage.prior.full===prior.daily.length,completeB=coverage.current.full===current.daily.length;
  if(!tags.has(monitorFilters.customerTag))monitorFilters.customerTag='';
  const visibleTags=monitorFilters.customerTag?[monitorFilters.customerTag]:[...tags];
  const tagFilter='<div class="monitor-filters"><label>客户 showtag '+inputs('全部标签',[...tags].sort(),'monitor-customer-tag',monitorFilters.customerTag)+'</label>'+filterResetButton('customers')+'</div>';
  const rows=visibleTags.map(tag=>{
    const a=completeA?customerPeriod(prior,tag,poi):null,b=completeB?customerPeriod(current,tag,poi):null;
    return {tag,a,b,diff:a&&b?b.daily-a.daily:null};
  }).sort((x,y)=>(x.diff??Infinity)-(y.diff??Infinity)||x.tag.localeCompare(y.tag));
  const fmt=(a,b,key)=>groupNumber(a?.[key])+' / '+groupNumber(b?.[key]);
  const body=rows.map(({tag,a,b,diff})=>[tag,fmt(a,b,'daily'),groupNumber(diff,'',true),fmt(a,b,'acp'),fmt(a,b,'poiDays'),revenueView.scene?fmt(a,b,'arpu'):'选择单场景']);
  const mixes=coverage.complete?rows.flatMap(({tag})=>{
    const m=acpDecomposition(prior,current,tag);
    return m?[[tag,...[m.mix,m.rate,m.entered,m.exited,m.unclicked].map(v=>groupNumber(v,'',true))]]:[];
  }):[];
  return '<section class="pool monitor-panel"><h2>客户供给</h2><p>按客户 showtag 的日均收入差额从低到高排列。各列双值依次为基期、本期。</p>'+tagFilter+
    (body.length?monitorTable(['客户 showtag','日均收入（元）','差额（元/日）','ACP（元）','在投 POI 日数','单场景 ARPU（元）'],body):
    '<p class="rev-empty">未取得该范围的客户 showtag 明细。可通过「导入数据」补充客户侧收入、有效点击和在投 POI。</p>')+
    '<p>POI 日数按无卡位约束的日期和客户标签去重后逐日相加。缺行或分母冲突时留空。</p><h3>标签内 ACP 结构拆解</h3>'+
    (mixes.length?monitorTable(['客户标签','持续对象结构','持续对象单价','新增有点击','退出有点击','零点击收入'],mixes)+'<p>单位为元/有效点击。持续对象单价变化也可能包含对象内部结构变化。</p>':'<p>待取得两期同一粒度的客户或 POI 明细，并核对点击、收入与客户标签汇总闭合。</p>')+'</section>';
}
function evidencePanel(current,prior,coverage){
  const changes=sceneRevenueChanges(current,prior,coverage),top=changes.find(x=>x.diff!==0);
  const records=[...current.selected,...prior.selected],has=key=>records.length&&records.every(r=>key==='customers'?r.customers?.length:r[key]!=null);
  const tags=new Set(records.flatMap(r=>(r.customers||[]).map(c=>c.tag)));
  const analyzed=coverage.complete?[...tags].filter(tag=>acpDecomposition(prior,current,tag)).length:0;
  const delta=current.total.revenue/current.daily.length-prior.total.revenue/prior.daily.length;
  const facts=coverage.complete?'已核对所见场景的逐日记录。日均收入差额 '+groupNumber(delta,' 元',true)+'。':'覆盖部分完成。请在下方核对缺失日期、场景。';
  const suspect=r=>r.revenue>0&&(r.impressions===0||r.traffic?.effectiveClicks===0);
  const anomalies=records.filter(suspect);
  const sensitivity=range=>range.selected.filter(r=>!suspect(r)).reduce((sum,r)=>sum+r.revenue,0)/range.daily.length;
  const adjusted=sensitivity(current)-sensitivity(prior);
  const audit=anomalies.length?'<h3>异常口径对照</h3><p>有收入且展现或已知有效点击为零，共 '+anomalies.length+' 条。'+
    (coverage.complete?'含异常日均差额 '+groupNumber(delta,' 元',true)+'，剔除异常行后 '+groupNumber(adjusted,' 元',true)+'。'+(Math.sign(delta)*Math.sign(adjusted)<0?'涨跌方向翻转。':''):'待覆盖齐备后比较差额。')+'</p><details><summary>查看异常日期与场景</summary><ul>'+
    anomalies.map(r=>'<li>'+esc(r.date)+' · '+esc(r.scene)+' · 收入 '+groupNumber(r.revenue,' 元')+'</li>').join('')+'</ul></details>':'';
  const sources=[
    ['场景日覆盖',coverage.complete?'已验证':'部分完成','两期所见场景 × 日期'],
    ['流量扩展字段',has('traffic')?'已取得':'未完整取得','商业请求、召回 EPV、计费有效点击'],
    ['客户供给明细',has('customers')?'已取得':'未完整取得','客户侧收入和有效点击，按客户 showtag'],
    ['跨源标签桥','未取得','需要已核验的标签映射、业务范围和计数口径'],
    ['客户或 POI 的 mix / rate',analyzed?(analyzed===tags.size?'已验证':'部分完成'):'未验证',analyzed+' 个标签具备可闭合的两期对象明细'],
    ['源表完整性','待核验','源表更新时间、分页及场景全集']
  ];
  const state=monitorFilters.evidenceState;
  const visible=sources.filter(([,status])=>{
    if(!state)return true;
    const ready=['已验证','已取得'].includes(status);
    return state==='待补齐或核验'?!ready:ready;
  });
  const evidenceControls='<div class="monitor-filters"><label>证据状态 '+inputs('全部状态',['待补齐或核验','已取得或已验证'],'monitor-evidence-state',state)+'</label>'+filterResetButton('evidence')+
    '<span role="status">显示 '+visible.length+' / '+sources.length+' 项</span></div>';
  return '<section class="pool monitor-panel"><h2>证据与缺口</h2><dl class="monitor-evidence">'+[
    ['事实',facts],['诊断线索',top?'优先核查「'+top.scene+'」，其日均收入差额为 '+groupNumber(top.diff,' 元',true)+'。':'当前没有可定位的非零场景变化。'],
    ['待验证假设','对照配置变更、客户状态及关联实验，核验量价变化的业务原因。'],
    ['下一步',!coverage.complete?'先补齐缺失场景日，然后复算差额。':!has('traffic')?'补充商业请求、召回及有效点击，核验流量链路。':!has('customers')?'补充客户 showtag 明细，定位供给侧跌点。':'核验客户与流量标签映射，再补充客户或 POI 明细做结构拆解。']
  ].map(([label,v])=>'<div><dt>'+label+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+
  evidenceControls+(visible.length?monitorTable(['证据来源','状态','核验范围'],visible):'<p class="rev-empty">当前范围没有此状态的证据项。</p>')+audit+(!coverage.complete?'<ul>'+[['本期',coverage.current],['基期',coverage.prior]].flatMap(([label,v])=>v.missing.map(m=>'<li>'+label+' '+esc(m.date)+' · '+esc(m.scenes.join('、')||'无记录')+'</li>')).join('')+'</ul>':'')+'</section>';
}
