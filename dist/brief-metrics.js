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
  return Object.freeze({defaults,valid,ordered,select,effective});
})();
