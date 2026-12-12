'use strict';

function buildAnalysisInput(key, scene, periodDays, demo, current, prior) {
  const pack=range=>({
    start:range.start, end:range.end, coveredDays:range.days,
    value:range.days?range.total[key]:null,
    totals:range.days?range.total:null,
    days:range.daily.map(p=>({date:p.date,totals:p.total})),
    sceneDays:range.selected.map(({date,scene,adType1,revenue,impressions,traffic})=>({
      date,scene,adType1,revenue,impressions,
      traffic:traffic&&{requests:traffic.requests,recall:traffic.recall,effectiveClicks:traffic.effectiveClicks}
    }))
  });
  return {
    schemaVersion:1, metric:{key,label:businessMetrics[key].label,unit:businessMetrics[key].unit},
    scene:scene||null, periodDays, timezone:'Asia/Shanghai',currency:'CNY',
    source:demo?'demo':'business_report',current:pack(current),prior:pack(prior)
  };
}

// The adapter receives only daily totals for the selected scope. Keep raw records local.
function diagnosticRequest(input){
  const {schemaVersion,metric,scene,adType1,periodDays,timezone,currency,source,coverage}=input;
  const metrics=t=>t&&({revenue:t.revenue,impressions:t.impressions,ecpm:t.ecpm});
  const period=({start,end,coveredDays,value,totals,days})=>({start,end,coveredDays,value,totals:metrics(totals),
    days:days.map(d=>({date:d.date,totals:metrics(d.totals)}))});
  return {schemaVersion,metric,scene,adType1,periodDays,timezone,currency,source,
    coverage:coverage&&{complete:coverage.complete,basis:coverage.basis},
    current:period(input.current),prior:period(input.prior)};
}

let analyzeWithSkill=null;
let analysisRun=null;
let experimentFollowupAgent=null;

// The host adapter receives only the dates and business observations in scope.
// analyze(input, {signal}) resolves to {summary: string, findings?: string[]}.
window.FlowdeskDiagnostics=Object.freeze({
  registerFollowup(analyze) {
    if(typeof analyze!=='function')throw new TypeError('analyze must be a function');
    experimentFollowupAgent=analyze;
  },
  register(analyze) {
    if(typeof analyze!=='function')throw new TypeError('analyze must be a function');
    analyzeWithSkill=analyze;
  }
});

function comparisonText(input) {
  const {metric,current,prior,periodDays}=input;
  if(input.coverage && !input.coverage.complete)return '逐日场景覆盖不足，请先核对缺失日期与场景。';
  if(current.coveredDays!==periodDays || prior.coveredDays!==periodDays)
    return '当期覆盖 '+current.coveredDays+' / '+periodDays+' 天，上期覆盖 '+prior.coveredDays+' / '+periodDays+' 天。补齐日报后可比较两个周期。';
  if(current.value==null||prior.value==null)return '指标分母为零，当前周期无法计算有效对比。';
  if(prior.value===0)return '上期基数为零。当期为 '+displayBusiness(metric.key,current.value)+' '+metric.unit+'。';
  const label=periodDays<=7&&prior.end===revDay(current.end,-7)?'周同比':'较对照期';
  return metric.label+' '+compareBusiness(metric.key,current.value,prior.value,true,label)+'（对照 '+esc(prior.start)+(prior.start===prior.end?'':' 至 '+esc(prior.end))+'）。';
}

function analysisEvidence(input) {
  const {current,prior,metric}=input;
  const val=(k,value,unit)=>value==null?'—':displayBusiness(k,value)+' '+unit;
  const show=(label,key,unit)=>'<tr><td>'+label+'</td><td>'+val(key,current.totals?.[key],unit)+'</td><td>'+val(key,prior.totals?.[key],unit)+'</td></tr>';
  const rows=Object.entries(businessMetrics).map(([k,m])=>show(m.label,k,m.unit)).join('');
  return '<div class="dbody"><p class="muted">'+esc(input.scene||'全部场景')+' · '+metric.label+' · '+(input.source==='demo'?'示例数据':'经营日报')+'</p>'+
    '<h3>周期对比</h3><p>'+comparisonText(input)+'</p><div class="detailgrid diagnumbers"><div><small>当期 · '+current.start+' 至 '+current.end+'</small><b>'+val(metric.key,current.value,metric.unit)+'</b></div>'+
    '<div><small>对照期 · '+prior.start+' 至 '+prior.end+'</small><b>'+val(metric.key,prior.value,metric.unit)+'</b></div></div>'+
    '<h3>变现指标拆解</h3><div class="analysis-table"><table><thead><tr><th>指标</th><th>当期</th><th>上期</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
    revenueDrivers(input)+'<section id="skill-analysis" aria-live="polite"><h3>'+(demoMode?'模拟 Agent · 规则分析':'Skill 分析')+'</h3><p class="muted">'+(analyzeWithSkill?'正在分析所选数据…':'待接入诊断 skill。上方对比按经营日报计算。')+'</p></section></div>';
}

async function showMetricAnalysis(input) {
  analysisRun?.abort();
  const controller=new AbortController();
  analysisRun=controller;
  openDialog(dhead('经营指标诊断')+analysisEvidence(input));
  if(!analyzeWithSkill)return;
  const target=dialog.querySelector('#skill-analysis');
  try {
    const result=await analyzeWithSkill(structuredClone(diagnosticRequest(input)),{signal:controller.signal});
    if(controller.signal.aborted || !target.isConnected || !dialog.open)return;
    if(typeof result?.summary!=='string'||!result.summary.trim() ||
      (result.findings!==undefined && !(Array.isArray(result.findings)&&result.findings.every(s=>typeof s==='string'))))
      throw new Error('结果格式不正确');
    target.innerHTML='<h3>'+(demoMode?'模拟 Agent · 规则分析':'Skill 分析')+'</h3><p>'+esc(result.summary)+'</p>'+
      (result.findings?.length?'<ul>'+result.findings.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'');
  } catch {
    if(controller.signal.aborted || !target.isConnected || !dialog.open)return;
    target.innerHTML='<h3>'+(demoMode?'模拟 Agent · 规则分析':'Skill 分析')+'</h3><p>本次分析未成功。</p><button class="outline" type="button">重试分析</button>';
    target.querySelector('button').onclick=()=>showMetricAnalysis(input);
  }
}
document.querySelector('#detail').addEventListener('close',()=>{
  if(!document.querySelector('#detail').open){analysisRun?.abort();analysisRun=null;}
});
