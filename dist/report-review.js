'use strict';

// The overview, Excel export and saved references share one comparison. The
// raw outcome is always primary. Never reconstruct assignments from outcomes.
const reportReview=(()=>{
  const volumes=new Set(['cost','imp','click','deep']);
  const states={unknown:'分流暂不能判断',suspect:'疑似分流异常',clear:'本次未见明显偏离'};
  const name=flow=>flow.actual?'按入组量':'计划估算';
  const format=(v,unit='')=>groupNumber(v[0],unit)+' / '+groupNumber(v[1],unit);
  function assess(run,pair){
    const unavailable=why=>({scale:null,basis:'仅看原值',review:{state:'unknown',why}});
    if(!pair.split)return unavailable('合并组缺少独立的分流依据');
    if(run.aggregation==='source_group_mean')return unavailable('源端为组均值，不重复折算');
    if(run.aggregation==='workspace'&&pair.flow?.review?.places&&pair.flow.review.state==='suspect')return pair.flow;
    if(run.overview.places>1)return unavailable('不同版位入组可能重叠，请选择单个版位');
    if(pair.flow)return pair.flow;
    if(run.aggregation!=='source_group_sum')return unavailable('缺少可核对的入组与计划信息');
    const share=id=>run.plan?.[id]??run.arms.find(a=>a.id===id)?.share;
    // An adapter sum is an outcome. Even with a complete plan it tells us
    // nothing about sample allocations, so this can only be a plan estimate.
    return groupTraffic({controlShare:share(pair.control),share:share(pair.treatment),
      planSwitch:run.planSwitch},[{date:pair.first}]);
  }
  function change(flow,key,a,b){
    if(!volumes.has(key)||!Number.isFinite(flow?.scale)||flow.scale<=0||!Number.isFinite(b))return null;
    const lift=relativeLift(a,b*flow.scale);
    return Number.isFinite(lift)?lift:null;
  }
  function detail(flow,key){
    const r=flow.review;
    const plan=Array.isArray(r.plan)&&validAssignmentPlan(r.plan)?'计划 '+format(r.plan,'%'):'';
    const actual=flow.actual?'入组 '+format(flow.traffic):'';
    const percent=v=>Number((v*100).toFixed(2))+'%';
    const share=r.total?'两组合计 '+groupNumber(r.total.n)+'，对照占比预期 '+percent(r.total.q)+'、实际 '+percent(r.total.p):'';
    const basis=r.postOnly?'DID 不折算':key&&!volumes.has(key)?'比率不折算':flow.scale===1?'按原值比较':
      Number.isFinite(flow.scale)?name(flow)+' ×'+Number(flow.scale.toPrecision(6)):r.block?'暂停折算':'仅看原值';
    return [plan,actual,share,basis,states[r.state]+'（'+r.why+'）'].filter(Boolean).join(' · ');
  }
  function quote(run,pair,key){
    const flow=assess(run,pair),lift=change(flow,key,overviewValue(pair.a,key),overviewValue(pair.b,key));
    const adjusted=lift===null||flow.scale===1?'':' · '+name(flow)+'变化 '+groupNumber(lift,'%',true);
    return detail(flow,key)+adjusted;
  }
  function cell(flow,key,a,b){
    const adjusted=change(flow,key,a,b);
    if(adjusted===null||flow.scale===1)return '';
    const tone=adjusted>0?'up':adjusted<0?'down':'flat';
    return '<small class="review-lift exp-delta-'+tone+'">'+name(flow)+' '+esc(groupNumber(adjusted,'%',true))+'</small>';
  }
  function verdict(pairs,eligible){
    const statesInScope=new Set(pairs.map(p=>p.flow.review.state));
    const status=statesInScope.has('suspect')?'suspect':statesInScope.has('unknown')?'unknown':'clear';
    const basis=new Set(pairs.map(({flow})=>flow.scale===1?'原值':Number.isFinite(flow.scale)?name(flow):'仅看原值'));
    const gaps=pairs.filter(p=>Number.isInteger(eligible)&&p.totalDays<eligible);
    const gap=pairs.length===1&&Number.isInteger(eligible)?' · 配对 '+pairs[0].totalDays+'/'+eligible+' 天':
      gaps.length?' · '+gaps.length+' 组有缺口':'';
    const where=FlowExperimentCore.placementRiskLabel(pairs.flatMap(p=>p.flow.review.places||[]));
    return states[status]+(where?' · '+where:'')+(status==='suspect'?' · 请先核对入组':' · '+[...basis].join(' / '))+gap;
  }
  function highlight(container,pair){
    const panel=container.querySelector('.review-split');
    if(!panel)return;
    const options=[...panel.querySelectorAll('[data-review-pair]')];
    const selected=options.filter(li=>li.dataset.reviewPair===pair);
    const current=selected.length===1?selected[0]:null;
    for(const li of options)li.hidden=Boolean(current&&li!==current);
    const summary=panel.querySelector('summary');
    summary.textContent=current?current.dataset.verdict:summary.dataset.all;
  }
  function panel(run,pairs,did=false){
    const flows=pairs.map(p=>p.flow);
    const flags=flows.filter(f=>f.review.state==='suspect').length;
    const eligible=did?undefined:run.eligible,title=did?'干预后分流　':'分流与覆盖　';
    const summary=title+verdict(pairs,eligible);
    const items=pairs.map(p=>{
      const n=Number.isInteger(eligible)?' · 配对 '+p.totalDays+'/'+eligible+' 天':'';
      const others=flags-Number(p.flow.review.state==='suspect');
      const single=title+verdict([p],eligible)+(others?' · 另有 '+others+' 组需复核':'');
      return '<li data-review-pair="'+esc(p.pairKey)+'" data-verdict="'+esc(single)+'"><strong>'+esc(p.label+n)+'</strong><br>'+esc(detail(p.flow))+'</li>';
    }).join('');
    const known=flows.some(f=>f.review.total);
    const expanded=globalThis.FlowPreferences?.current()?.showCoverage?' open':'';
    const note=did?'<p>仅按版位核对干预后的首次入组。入组风险不改变 DID 净变化。</p>':
      '<p>顺序为对照 / 实验。规模指标保留原值，折算时只把实验值换算到对照规模。CTR、CVR、CPA 不折算。曝光、点击、消耗均为结果，不能代替入组量。</p>'+
      (known?'<p>在同一版位、同一分配规则下核对首次入组。两组合计至少 100，各组期望至少 10。整段及逐日分别筛查，逐日校正天数。反复筛选、比较多组时仅供复核。</p>':'')+
      '<p>计划估算假设两组按计划分流。折算和分流检查都不能证明因果效果。</p>';
    return '<details class="review-split'+(flags?' needs-check':'')+'"'+expanded+'><summary data-all="'+esc(summary)+'">'+esc(summary)+'</summary>'+
      '<ul>'+items+'</ul>'+note+'</details>';
  }
  // Screen one raw series at a time. Never mix placements, arms, DID phases or
  // distribution changes. Median/MAD are descriptive review cues, not a test.
  function dailySignals(c,observations,key){
    const issues=new Map(),series=new Map(),seen=new Set(),outliers=new Set();
    const add=(date,text)=>{
      if(!issues.has(date))issues.set(date,new Set());
      issues.get(date).add(text);
    };
    const boundaries=c.stage.expStartMode==='inherit'?
      [...(c.stage.priorSwitchDays||[]),c.stage.start||c.stage.sidStart].filter(Boolean):[];
    for(const item of observations){
      const {date,place,role,id,metric,phase,status}=item;
      if(metric&&metric!==key)continue;
      seen.add(date);
      if(item.values==null||status!=='已产出'&&status!=='已产出 · 合并组'&&!status?.startsWith('日观测 · ')){
        add(date,[place,status].filter(Boolean).join(' · '));continue;
      }
      const value=metric?item.values:overviewValue(item.values,key);
      if(!Number.isFinite(value))continue;
      const interval=boundaries.filter(d=>d<date).length;
      const k=JSON.stringify([place,role,id,metric,phase,interval]);
      if(!series.has(k))series.set(k,{label:[place,item.name,phase].filter(Boolean).join(' · '),values:new Map()});
      const values=series.get(k).values;
      if(values.has(date)){
        values.set(date,null);
        add(date,place+' · 同一分组有多条记录，请核对');
      }else values.set(date,value);
    }
    const delays=new Set(c.stack?[]:matchingPartitionDelays(c.stage).map(v=>v.date));
    // List gaps without expanding a malformed, unbounded legacy date range.
    const first=[c.start,revDay(c.through,-3659)].sort().at(-1);
    for(let d=first;d<=c.through;d=revDay(d,1)){
      if(!c.phase(d))continue;
      if(delays.has(d))add(d,'工作区分区延迟');
      else if(!seen.has(d))add(d,'缺少配对记录');
    }
    const median=list=>{
      const a=list.sort((x,y)=>x-y),mid=Math.floor(a.length/2);
      return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;
    };
    let examined=0;
    for(const {label,values} of series.values()){
      const valid=[...values.values()].filter(Number.isFinite);
      if(valid.length<7)continue;
      const center=median(valid);
      if(!(center>0))continue;
      const mad=median(valid.map(n=>Math.abs(n-center)));
      const threshold=Math.max(center*0.5,4*1.4826*mad);
      examined++;
      const unit=['cost','cpa'].includes(key)?' 元':['ctr','cvr'].includes(key)?'%':'';
      const fmt=n=>groupNumber(n,unit,false,key);
      for(const [date,n] of values){
        if(!Number.isFinite(n)||Math.abs(n-center)<threshold)continue;
        outliers.add(date);
        add(date,label+' · '+overviewMetrics[key]+' '+fmt(n)+'，同期中位数 '+fmt(center));
      }
    }
    return {examined,outliers,issues,truncated:first>c.start};
  }
  function showDaily(c,observations){
    const dialog=document.createElement('dialog');
    dialog.className='analysis-modal rd-impact rd-diagnostics';
    dialog.setAttribute('aria-labelledby','ri-title');
    const options=Object.entries(overviewMetrics).map(([k,label])=>'<option value="'+k+'" '+(k===c.primary?'selected':'')+'>'+esc(label)+'</option>').join('');
    const scope=['第 '+c.stage.number+' 段',c.stack?'外部取数':'工作区数据',c.did?'DID 分析':'普通实验',c.scope.selected.join('、'),c.pairLabel,c.start+' 至 '+c.through].filter(Boolean);
    dialog.innerHTML='<div class="dhead"><h2 id="ri-title">逐日核对</h2><button type="button" class="close" data-dismiss aria-label="关闭">×</button></div>'+
      '<div class="at-scroll"><p>'+esc(scope.join(' · '))+'</p><label>核对指标 <select>'+options+'</select></label>'+
      '<div data-results aria-live="polite"></div><details><summary>如何识别突变</summary>'+
      '<p>按版位、分组和阶段分别看原值。至少需要 7 个有效日且中位数大于零。偏离中位数至少 50%，且达到 4 倍经换算的中位绝对偏差，列为复核线索。真实的 0 参与判断。没有自动剔除任何异常值。</p></details></div>'+
      '<footer><button type="button" class="outline" data-dates>调整日期</button><button type="button" class="primary" data-dismiss>完成</button></footer>';
    const select=dialog.querySelector('select'),output=dialog.querySelector('[data-results]');
    function render(){
      const {examined,outliers,issues,truncated}=dailySignals(c,observations,select.value);
      const days=[...issues.keys()].sort((a,b)=>Number(outliers.has(b))-Number(outliers.has(a))||b.localeCompare(a));
      const count=outliers.size?'有 '+outliers.size+' 天数值突变，建议核对实际事件。':examined?'未发现达到提示条件的突变。':'可比日不足或中位数为零，暂不判断突变。';
      output.innerHTML='<p class="ri-omitted">'+count+'下列线索不会自动改变统计范围。'+(truncated?'缺失日期仅列最近 3660 个自然日。':'')+'</p>'+
        (days.length?'<ul>'+days.slice(0,60).map(date=>'<li><div><strong>'+esc(date)+'</strong>'+
          [...issues.get(date)].map(s=>'<p>'+esc(s)+'</p>').join('')+'</div>'+
          (outliers.has(date)?'<button class="outline" type="button" data-omit="'+esc(date)+'">排除这天</button>':'')+'</li>').join('')+'</ul>':
          '<p>当前条件下没有待核对的日期。</p>')+
        (days.length>60?'<p>共 '+days.length+' 天，先显示 60 天。请缩短日期范围继续核对。</p>':'');
    }
    select.onchange=render;render();
    dialog.onclick=e=>{
      const b=e.target.closest('button');if(!b)return;
      dialog.close();
      if(b.hasAttribute('data-dismiss'))return;
      try{c.check();}catch{toast('实验已更新，请重新核对。');return;}
      const target=document.querySelector('#exp-content .rd-open');
      if(!target||target.disabled)return;
      reportDates.openDay(target,b.dataset.omit);
    };
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
  }

  return {assess,change,detail,cell,panel,highlight,quote,name,dailySignals,showDaily,
    stateLabel:flow=>states[flow.review?.state]||states.unknown};
})();
