// Local, read-only summary of the current ordinary lead questions. Keep
// evidence here. No question, page version or value goes into a handoff.
import {isDeepStrictEqual} from 'node:util';

const previewLimit=8;
const changeLabels={valid:'有效线索',deep:'深转化',spend:'消耗'};

// The short text is only a rendering of confirmed fields from the server.
// Missing figures must not turn into a clean check or a fabricated direction.
function validExample({original:r,state}){
  if(!r)return true;
  const {firstChange:d,examplePair:p}=r;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const rate=n=>n===null||Number.isFinite(n);
  if(![r.pairedDays,r.changeCount,r.pairCount,r.oppositePairs,r.missingPairs].every(count)||
    !r.pairedDays||!r.pairCount||r.oppositePairs+r.missingPairs>r.pairCount||
    !p?.control||!p.treatment||p.control===p.treatment||!rate(p.leftPct)||!rate(p.rightPct)||
    (r.oppositePairs>0)!==(p.opposite===true))return false;
  const {leftPct:left,rightPct:right}=p;
  const crosses=left===null||right===null?null:left<0&&right>0||left>0&&right<0;
  if(p.withinAmountTolerance!==undefined){
    if(p.withinAmountTolerance!==true||!crosses||p.opposite!==false)return false;
  }else if(p.opposite!==crosses||p.opposite===null&&!r.missingPairs)return false;
  if(state!=='different')return d===null&&!r.changeCount&&!r.oppositePairs&&(state==='missing_base')===!!r.missingPairs;
  return r.changeCount>0&&!!d?.armId&&Object.hasOwn(changeLabels,d.field)&&
    typeof d.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(d.date)&&d.date>=r.startDate&&d.date<=r.endDate&&
    Array.isArray(r.excludedDates)&&!r.excludedDates.includes(d.date)&&
    [d.left,d.right].every(v=>Number.isFinite(v)&&v>=0)&&d.left!==d.right&&d.delta===d.right-d.left;
}

async function firstPage({api,readCheckPage},id,options){
  try{return await readCheckPage(id,options,false,4);}
  catch(e){
    if(e.status!==422&&e.status!==403)throw e;
    // Only the previous lead-checks release may lack grouped pages.
    // A denied read is never retried as a different view or identity.
    const info=await api('capabilities');
    if(info.schemaVersion!==1||info.canDecide!==false||!Array.isArray(info.actions)||
      !info.actions.includes('project.analysis.read')||info.features?.leadCheckScan)throw e;
    if(!info.features?.leadChecks)throw Object.assign(Error('当前服务未提供逐日线索核对，请先核实服务版本。'),
      {cliCode:'LEAD_CHECKS_UNAVAILABLE'});
    if(e.status!==422)throw e;
    return readCheckPage(id,options);
  }
}

// Count questions, not arm pairs. One question may have several flags.
// For example a mixed pair can have opposite signs AND a missing base.
function flags(item){
  const {state,original,recentChange,lineage}=item;
  const kinds=[];
  if(original?.oppositePairs)kinds.push('opposite');
  if(state!=='matched')kinds.push(state);
  if(original?.missingPairs&&state!=='missing_base')kinds.push('missing_base');
  if(recentChange)kinds.push(recentChange.kind==='unavailable'?'history_gap':'value_changed');
  if(lineage?.check?.upstreams==='overlap'||['same_job','same_connector'].includes(lineage?.relation))
    kinds.push('shared');
  return kinds;
}

function preview(rows){
  const locations={},firsts=new Map(),attention=[];
  for(const item of rows){
    if(!validExample(item))throw Object.assign(
      Error('第 '+item.page+' 页实验摘要缺失或矛盾。请核对服务版本和原始回执，本轮结果不可用。'),
      {cliCode:'INVALID_LEAD_SUMMARY'});
    const reasons=flags(item);
    if(!reasons.length)continue;
    attention.push(item);
    for(const reason of reasons){
      if(!firsts.has(reason))firsts.set(reason,item);
      const entry=locations[reason]??={count:0,pages:new Set()};
      entry.count++;
      entry.pages.add(item.page);
    }
  }
  for(const entry of Object.values(locations))entry.pages=[...entry.pages].sort((a,b)=>a-b);
  // The batch is already ordered by risk. Reserve space across different
  // reasons before showing more examples of a single, frequent problem.
  const picks=new Set(firsts.values());
  for(const item of attention){
    if(picks.size>=previewLimit)break;
    picks.add(item);
  }
  const items=attention.filter(item=>picks.has(item)).slice(0,previewLimit);
  return {attention:attention.length,omitted:attention.length-items.length,locations,items};
}

const source=(row,i)=>{
  const routes=row.lineage?.check?.routes;
  if(Array.isArray(routes)&&routes.length===2&&routes.includes('code')&&routes.includes('agent'))return routes[i]==='code'?'固定代码':'Agent 查询';
  return i===0?'回执一':'回执二';
};
function percent(x){
  if(!Number.isFinite(x))return '缺少基数';
  if(x!==0&&Math.abs(x)<0.005)return x>0?'上涨不足 0.01%':'下跌不足 0.01%';
  return (x>0?'+':'')+x.toFixed(2)+'%';
}
function firstFinding(item){
  if(!item)return '';
  const label=String(item.question.label||'').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」]/gu,' ').replace(/\s+/g,' ').trim();
  const lead='先查「'+(label||item.question.id)+'」（第 '+item.page+' 页）。';
  const {original:r,recentChange:c}=item;
  if(r?.firstChange){
    // The first changed arm and the example pair need not be related.
    const d=r.firstChange,p=r.examplePair,left=source(item,0),right=source(item,1);
    const unit=d.field==='spend'?' 元':' 条';
    return lead+'首个差异出现在 '+d.date+'，'+d.armId+' 的'+changeLabels[d.field]+'分别为 '+
      left+' '+d.left+unit+'、'+right+' '+d.right+unit+'。'+
      '按 '+r.pairedDays+' 个配对日计算，实验组 '+p.treatment+' 相对对照组 '+p.control+' 的有效 CPA 变化为 '+
      (p.withinAmountTolerance?'接近持平，金额尾差不计为反向变化。':left+' '+percent(p.leftPct)+'、'+right+' '+percent(p.rightPct)+'。');
  }
  if(c?.firstChange){
    const d=c.firstChange;
    return lead+source(item,c.sourceIndex)+' 在 '+d.date+' 的 '+d.armId+' '+changeLabels[d.field]+
      '从 '+d.from+' 变为 '+d.to+'，请回查引用旧数值的判断。';
  }
  if(c?.kind==='unavailable')return lead+'前后依据不可比，请核对来源与统计范围。';
  return lead+({choose:'候选超过两份，请先确认两条取数路径。',waiting:'请核对双方回执与数据截止日。',
    missing_base:'缺少有效线索或对照基数，不计算相应涨幅。',needs_review:'请核实数据质量与来源登记。',
    not_comparable:'请先核对两份回执的分析口径。',matched:'两份结果存在共同依赖，请核实独立来源。'})[item.state];
}

function explain({items,attention,omitted,locations,checked,total,partial,from,through,next}){
  if(!total)return '本段没有可见的逐日线索问题，无法判断两路数据是否一致。';
  const scope=partial?'共 '+total+' 题，本次只核对第 '+from+' 至 '+through+' 题，':'本段 '+checked+' 题已全部核对，';
  const focus=attention?attention+' 题需关注。':'本次未发现逐日差异或待补项。';
  return scope+focus+
    (locations.opposite?locations.opposite.count+' 题的两路有效 CPA 变化方向相反。':'')+
    (locations.shared?locations.shared.count+' 题共用作业、提交应用或上游。':'')+
    firstFinding(items[0])+
    (omitted?'列出 '+items.length+' 题，其余 '+omitted+' 题请按 locations 页码回查。':'')+
    (next?'请带本端的 next 和 revision 继续。':'')+'来源独立性和业务结论仍需人工核实。';
}

export async function scanLeadChecks(client,id,options){
  const first=await firstPage(client,id,options);
  const {company,demandVersion,segment,timezone,page,revision}=first;
  if(page>1&&!first.items.length)throw Object.assign(Error('页码已超出本段问题清单。'),{cliCode:'INVALID_ARGUMENT'});
  const {items:rows,...summary}=await client.checkBatch(id,first,first,true);
  if(rows.length>first.items.length){
    // A final ordinary read validates the complete scoped revision. Do not
    // return a partial list from a stale, revoked or interrupted scan.
    const proof=await client.readCheckPage(id,{page,revision});
    if(proof.total!==first.total||proof.segment!==segment||proof.demandVersion!==demandVersion||
      !isDeepStrictEqual(proof.items,first.items.slice(0,8)))
      throw Object.assign(Error('取数依据变化，请从第一页重新核对。'),{status:409});
  }
  const start=(page-1)*8;
  const result={schemaVersion:1,view:'lead-checks-scan',company,demandId:id,demandVersion,segment,timezone,page,
    ...summary,from:summary.total?start+1:null,through:summary.total?start+summary.checked:null,
    partial:page!==1||summary.partial,...preview(rows)};
  return {...result,message:explain(result)};
}
