// Deterministic daily partitions for the isolated integration rehearsal.
function demoDate(date,offset){
  return new Date(Date.parse(date+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
}
// Each row describes a distinct demand and the arms reported by the mock Hive source.
function demoPortfolio(asOf){
  const today=demoDate(asOf,1);
  const make=(id,title,placement,prefix,owner,baseline,variants,dates={})=>({
    id,title,placement,owner,baseline,state:'实验中',launch:demoDate(asOf,-7),
    control:prefix+'0',experimentId:'HIVE-'+prefix,
    arms:variants.map(([name,strategy,lift,ratio=1],i)=>({sid:prefix+(i+1),name,strategy,lift,ratio})),...dates
  });
  return [
    make(1002,'激励视频底价分层','视频结束页','F','陈昊',1250,[['分层底价','按广告竞争度调整底价',-0.14]]),
    make(1003,'详情页商品图优先','大家还在看','M','沈悦',800,[['商品图','商品图优先于头像',0.08]],{expEnd:today}),
    make(1004,'信息流广告频控优化','信息流','Q','林可',1500,[['频控放宽','缩短同类广告的最小展示间隔',-0.02]],{expEnd:asOf}),
    make(1005,'相关推荐双策略分流','周边推荐卡','R','周宁',1000,[['相似商品','优先推荐相似商品',0.04],['相似品牌','按品牌相关性排序',0.06,0.5]]),
    make(1006,'搜索结果页广告重排','搜索结果页','S','许言',600,[['新版排序','增加相关性权重',0.05]],{launch:asOf}),
    make(1007,'视频结束页素材优选','视频结束页','V','沈悦',900,[['素材优选','优先展示高质量短素材',0.03]],{placements:['视频结束页','视频暂停页']}),
    make(1008,'首刷广告保护','信息流首刷','N','林可',700,[['首刷保护','延后首条广告展示',-0.01]],{state:'已结束',expEnd:asOf,collected:today})
  ];
}
function demoPortfolioPartitions(portfolio,dt,asOf){
  const result=[];
  for(const spec of portfolio){
    if(dt<spec.launch||spec.expEnd&&dt>spec.expEnd)continue;
    const age=(Date.parse(asOf)-Date.parse(dt))/86400000;
    const spend=spec.baseline-age*7,traffic=16000-age*100;
    const arms=[{sid:spec.control,lift:0,ratio:1},...spec.arms];
    for(const arm of arms){
      const assigned=Math.round(traffic*arm.ratio),impressions=Math.round(assigned*(1+arm.lift/5));
      const clicks=Math.round(impressions*(0.035+arm.lift/30));
      const fact={dt,sid:arm.sid,placement:spec.placement,assigned,impressions,clicks,deep:Math.round(clicks*0.13),spend_yuan:Math.round(spend*arm.ratio*(1+arm.lift)*100)/100};
      result.push(fact);
      if(spec.placements&&dt<asOf){
        const second={...fact,placement:spec.placements[1]};
        for(const k of ['assigned','impressions','clicks','deep','spend_yuan'])second[k]=Math.round(second[k]*0.6);
        result.push(second);
      }
    }
  }
  return result;
}
function demoSnapshot(asOf){
  const portfolio=demoPortfolio(asOf);
  const operating=[],experiment=[],supplement=[],switchDate=demoDate(asOf,-4);
  for(let i=0;i<65;i++){
    const dt=demoDate(asOf,i-64);
    for(const [scene,adType,base] of [['周边推荐卡','详情页',1200],['大家还在看','详情页',900],['视频结束页','激励视频',1600]]){
      const revenue=Math.round((base+i*2)*(dt===asOf&&scene==='周边推荐卡'?0.72:1));
      operating.push({dt,scene,ad_type:adType,income_yuan:revenue,impressions:base*80+i*30});
    }
    if(i<54)continue;
    for(const [sid,n] of [['A',800], [dt<switchDate?'B1':'B2',850], ['C',400]]){
      const cost=dt===asOf&&sid==='B2'?0:n+i;
      // Keep the late partition separate from the base snapshot. Only the
      // optional V2 rehearsal can reveal it; actual zeros stay in experiment.
      const facts=dt===asOf&&sid==='C'?supplement:experiment;
      facts.push({dt,sid,placement:'周边推荐卡',impressions:n*10,clicks:n/2,spend_yuan:cost,deep:Math.round(n/15),assigned:n*15});
    }
    experiment.push(...demoPortfolioPartitions(portfolio,dt,asOf));
  }
  return {asOf,switchDate,portfolio,batch:'demo-'+asOf,operating,experiment,supplement,delayed:[{dt:asOf,sid:'C'},{dt:asOf,sid:'V1',placement:'视频暂停页'}]};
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
