// Deterministic daily partitions for the isolated integration rehearsal.
function demoDate(date,offset){
  return new Date(Date.parse(date+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
}
function demoSnapshot(asOf){
  const operating=[],experiment=[],switchDate=demoDate(asOf,-4);
  for(let i=0;i<65;i++){
    const dt=demoDate(asOf,i-64);
    for(const [scene,adType,base] of [['周边推荐卡','详情页',1200],['大家还在看','详情页',900],['视频结束页','激励视频',1600]]){
      const revenue=Math.round((base+i*2)*(dt===asOf&&scene==='周边推荐卡'?0.72:1));
      operating.push({dt,scene,ad_type:adType,income_yuan:revenue,impressions:base*80+i*30});
    }
    if(i<54)continue;
    for(const [sid,n] of [['A',800], [dt<switchDate?'B1':'B2',850], ['C',400]]){
      if(dt===asOf&&sid==='C')continue;
      const cost=dt===asOf&&sid==='B2'?0:n+i;
      experiment.push({dt,sid,placement:'周边推荐卡',impressions:n*10,clicks:n/2,spend_yuan:cost,deep:Math.round(n/15),assigned:n*15});
    }
  }
  return {asOf,switchDate,batch:'demo-'+asOf,operating,experiment,delayed:[{dt:asOf,sid:'C'}]};
}
export function demoApi(url,method){
  if(method!=='GET')return Response.json({error:'仅支持读取模拟数据'}, {status:405});
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
  const asOf=url.searchParams.get('asOf')||demoDate(today,-1);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||!Number.isFinite(Date.parse(asOf))||new Date(asOf).toISOString().slice(0,10)!==asOf||asOf<'2000-01-01'||asOf>=today)return Response.json({error:'无效的模拟分区日期'},{status:400});
  const data=demoSnapshot(asOf),reply=v=>Response.json(v,{headers:{'Cache-Control':'no-store'}});
  if(url.pathname==='/api/demo/hive')return reply(data);
  if(url.pathname!=='/api/demo/agent')return Response.json({error:'未知接口'},{status:404});
  const param=k=>url.searchParams.get(k)||'',metric=param('metric');
  const metrics={revenue:['广告收入','元'],impressions:['广告展示','次'],ecpm:['展示 eCPM','元']};
  if(!Object.hasOwn(metrics,metric))return Response.json({error:'未知指标'},{status:400});
  const scoped=data.operating.filter(r=>(!param('scene')||r.scene===param('scene'))&&(!param('adType')||r.ad_type===param('adType')));
  const calc=(rows,key)=>{
    const revenue=rows.reduce((sum,r)=>sum+r.income_yuan,0),imp=rows.reduce((sum,r)=>sum+r.impressions,0);
    return !rows.length?null:key==='revenue'?revenue:key==='impressions'?imp:imp?revenue*1000/imp:null;
  };
  const [start,end,priorStart,priorEnd]=['start','end','priorStart','priorEnd'].map(param);
  const rows=(a,b)=>scoped.filter(r=>r.dt>=a&&r.dt<=b),cur=rows(start,end),prev=rows(priorStart,priorEnd);
  const complete=(set,a,b)=>set.length>0&&new Set(set.map(r=>r.dt)).size===(Date.parse(b)-Date.parse(a))/86400000+1;
  const fmt=n=>Number(n.toFixed(2)).toLocaleString('zh-CN'),[label,unit]=metrics[metric];
  const findings=['来源：模拟 Hive · ads_business_day · 批次 '+data.batch,'范围：'+[param('adType')||'全部类型',param('scene')||'全部场景',start+' 至 '+end,'对照 '+priorStart+' 至 '+priorEnd].join(' / ')];
  if(!complete(cur,start,end)||!complete(prev,priorStart,priorEnd))return reply({summary:'所选时段缺少模拟分区，暂不计算周期变化。',findings});
  const a=calc(cur,metric),b=calc(prev,metric);
  const contributions=[...new Set(cur.map(r=>r.scene))].map(s=>[s,calc(cur.filter(r=>r.scene===s),'revenue')-(calc(prev.filter(r=>r.scene===s),'revenue')||0)]).sort((x,y)=>Math.abs(y[1])-Math.abs(x[1]));
  findings.push('收入变化最大的场景：'+contributions[0][0]+'，差额 '+fmt(contributions[0][1])+' 元。','下一步：在数据看板核对该场景的逐日收入、展现和 eCPM。');
  return reply({summary:label+'从 '+fmt(b)+' '+unit+' 变为 '+fmt(a)+' '+unit+'，变化 '+(b?fmt((a/b-1)*100)+'%':'无法计算（基数为零）')+'。',findings});
}
