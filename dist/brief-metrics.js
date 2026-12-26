'use strict';

// Shared between server brief projections and the full receipt in the web app.
// A preference chooses which supplied fact to show. It never changes evidence.
globalThis.FlowBriefMetrics=(()=>{
  const defaults=Object.freeze(['spend','impressions','clicks','ctr','deep','cvr','cpa']);
  const allowed=[...defaults,'valid_cpa'];
  const valid=order=>Array.isArray(order)&&order.length>0&&order.length<=allowed.length&&
    new Set(order).size===order.length&&order.every(k=>allowed.includes(k));
  // Explicit v1 fact bindings only. Do not guess from translated labels,
  // conversion counts or cost. Preserve both keys on the original receipt.
  const slot=f=>f.key==='valid-cpa'?'valid_cpa':f.key;
  const effective=f=>slot(f)==='valid_cpa';
  function ordered(facts,order){
    if(!order)return facts;
    const rank=f=>order.includes(slot(f))?order.indexOf(slot(f)):order.length;
    return [...facts].sort((a,b)=>rank(a)-rank(b));
  }
  function select(a,order){
    const rows=ordered(a.facts,order),primary=f=>!f.aggregation||f.aggregation===a.scope.aggregation;
    let lead=rows.find(primary),validCpa;
    if(rows.length&&order?.includes('valid_cpa')){
      const main=rows.filter(f=>primary(f)&&effective(f));
      if(!main.length)validCpa=rows.some(effective)?'audit':'missing';
      else if(main.length>1){
        validCpa='conflict';
        lead=rows.find(f=>primary(f)&&!effective(f));
      }else validCpa=a.arms.some(x=>!Number.isFinite(main[0].values[x.id]))?'partial':'present';
    }
    return {rows,lead,validCpa};
  }
  // Only the authorized receipt page gets pairs and days. A compact brief
  // may display the server summary, never rebuild a comparison from one fact.
  function leadPanel(a){
    const r=a.leadReview;
    if(!r?.pairs?.length)return '';
    const escape=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const pct=(v,s='%')=>Number.isFinite(v)?(v>0?'+':'')+v.toFixed(2)+s:'—';
    const name=id=>escape(a.arms.find(arm=>arm.id===id)?.name||id);
    const table=(label,cols,rows)=>'<div class="vb-scroll" role="region" tabindex="0" aria-label="'+label+'"><table><thead><tr>'+
      cols.map(c=>'<th scope="col">'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
    const pairRows=r.pairs.map(p=>'<tr><th scope="row">'+name(p.treatment)+'<small>对比 '+name(p.control)+'</small></th>'+
      '<td>'+pct(p.ordinary)+'</td><td>'+pct(p.effective)+'</td><td>'+pct(p.ratePoints,' 个百分点')+'</td>'+
      (r.rule?'<td>'+({crossed:'连续越线',not_crossed:'未连续越线',insufficient:'待核对'})[p.status]+'</td>':'')+'</tr>');
    const rule=r.rule,policy=rule?'按当前放量计划，截至 '+rule.through+' 连续 '+rule.days+' 日有效 CPA '+
      (rule.direction==='up'?'上涨':'下降')+' ≥ '+rule.threshold+'%'+(rule.minDeep?'，每日各组深转化 ≥ '+rule.minDeep:'')+'。':'';
    const evidence=a.leadDays?'<details class="vb-provenance"><summary>核对逐日依据 · '+a.leadDays.length+' 天</summary>'+
      '<small>每组依次为消耗（元） / 深转化 / 去重有效线索。关联异常依次为未关联 / 重复 / 跨组冲突。</small>'+
      table('有效线索逐日依据',['日期',...a.arms.map(x=>name(x.id)),'关联异常'],
        [...a.leadDays].sort((x,y)=>y.date.localeCompare(x.date)).map(d=>'<tr><th scope="row">'+escape(d.date)+'</th>'+
          a.arms.map(({id})=>{const g=d.groups[id];return '<td>'+escape([g.spend,g.deep,g.valid].join(' / '))+'</td>';}).join('')+
          '<td>'+escape([d.unlinked,d.duplicates,d.conflicts].map(n=>n??'未知').join(' / '))+'</td></tr>'))+'</details>':'';
    return '<div class="vb-quality"><b>线索质量</b><span class="'+(r.attention?'vb-check':'')+'">'+escape(r.summary)+'</span></div>'+
      '<small>'+escape(policy)+(r.gap?escape(r.gap)+'，不能据此判断连续越线。':'')+
      (r.pairCount>r.pairs.length?'优先列出 '+r.pairs.length+'/'+r.pairCount+' 组。':'')+'缺少指标或可比基数显示 —。</small>'+
      table('各实验组对照变化',['组别','普通 CPA','有效 CPA','线索有效率',...(rule?['逐日核查']:[])],pairRows)+evidence;
  }
  return Object.freeze({defaults,valid,ordered,select,effective,leadPanel});
})();
