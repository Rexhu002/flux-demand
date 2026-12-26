import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function app(method='did'){
  const c=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},demoMode:false,
    companyId:'demo',companyProfile:{primary_metric:'cost',metricLabel:'消耗'},esc:String,reportToday:()=> '2026-12-13'});
  for(const file of ['experiment-core','revenue','segment-model','segments','did','group-report','experiments','manual-tracking','analysis-templates',
    'workflow','inspect','experiment-summary','experiment-report','segment-overview','standup','report-reference']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),c,{filename:file});
  }
  vm.runInContext('experimentAnalysisMethod='+JSON.stringify(method),c);
  return c;
}
const series={experimentId:'exp',metric:'消耗',unit:'元'};
const updatedAt='2026-12-13T00:00:00+08:00';
const key=i=>JSON.stringify([i,'A','B']);
const day=(date,cost,deep=5)=>({date:'2026-12-'+date,values:[1000,1000,20,20,100,cost,5,deep],updatedAt});
const sample=(date,treatment)=>({...series,date:'2026-12-'+date,control:100,treatment,placement:'feed',updatedAt});
const detail=observation=>({querySelector:s=>s.startsWith('[data-did-result]')?{dataset:{observation}}:null});
function stage(placements=['feed']){
  return {id:42,number:1,start:'2026-12-08',launchDate:'2026-12-10',expStart:'2026-12-11',
    experimentId:series.experimentId,primaryMetric:series.metric,unit:series.unit,placements,
    experimentArms:['A','B'].map((sid,i)=>({sid,name:sid,role:i?'treatment':'control'})),
    metricGroups:placements.map(placement=>({sid:'B',controlSid:'A',name:'B',placement,days:[day('09',100),day(11,120)]})),
    didWindows:[{...series,start:'2026-12-09',intervention:'2026-12-10',end:'2026-12-12',placements,observationSource:key(0)}]};
}
for(const dailyOnly of [false,true])test('workspace DID reads the same zero and days across all summaries and quotes, daily only = '+dailyOnly,()=>{
  const c=app(),s=stage();
  if(dailyOnly){
    s.metricGroups=[];s.didWindows[0].observationSource='daily';
    s.dailyMeasurements=[sample('09',100),sample(11,120),sample(12,0)];
  }else{
    // Group values win over a conflicting daily sample. A daily zero still fills a gap.
    s.dailyMeasurements=[sample(11,999),sample(12,0)];
  }
  const run=c.workspaceSegmentOverview(s),pair=run.overview.didPairs[0];
  assert.equal(pair.split,!dailyOnly);
  assert.equal(pair.values.cost.effect,-40);
  assert.equal(run.overview.didEmpty,undefined);
  assert.equal(c.externalDidCandidates(run)[0].date,'2026-12-12');
  assert.match(c.compactWorkspaceResult(s),/消耗 -40%/);
  assert.match(c.overviewPanel(run,1,'did'),/干预前 1 天 . 后 2 天.*-40.00 元/);
  const observation=s.didWindows[0].observationSource;
  const q=c.referenceSummary(s,s,detail(observation));
  assert.match(q.lines.at(-1),/DID 估计值 -40 元.*1\/1、2\/2/);
  assert.equal(c.workspaceDidChanged(q,s,s.id),false);
  assert.equal(c.standupOutput({referenceItems:[q],experiment:'ordinary',stage:'第 1 段'}).experiment,null);
});
test('a closed demand clips observations and references to the same last day',()=>{
  const c=app(),s=stage();
  s.dailyMeasurements=[sample(12,0)];
  const row={...s,state:'已结束',demandEnd:'2026-12-11'};
  const run=c.workspaceSegmentOverview(row),ref=c.referenceSummary(row,s,detail(key(0)));
  assert.equal(run.overview.didPairs[0].values.cost.effect,20);
  assert.match(ref.lines.at(-1),/估计值 \+20 元.*统计截至 2026-12-11/);
  assert.doesNotMatch(ref.lines.at(-1),/干预后纳入 .*2026-12-12/);
});
test('a daily-only observation never lends valid days to another metric',()=>{
  const c=app(),s=stage();
  s.metricGroups=[];s.didWindows[0].observationSource='daily';
  s.dailyMeasurements=[sample('09',100),sample(11,120)];
  assert.match(c.overviewPanel(c.workspaceSegmentOverview(s),1,'did'),/消耗 有效日 · 干预前 1 天 . 后 1 天/);
  c.companyProfile.primary_metric='cpa';
  assert.match(c.overviewPanel(c.workspaceSegmentOverview(s),1,'did'),/CPA 有效日 · 干预前 0 天 . 后 0 天/);
  assert.match(c.referenceSummary(s,s,detail('daily')).lines.at(-1),/CPA：缺少干预前和干预后/);
  const partial={...s,dailyMeasurements:[...s.dailyMeasurements,{...sample('09',20),metric:'CPA'}]};
  assert.match(c.overviewPanel(c.workspaceSegmentOverview(partial),1,'did'),/CPA 有效日 · 干预前 1 天 . 后 0 天/);
  assert.match(c.referenceSummary(partial,partial,detail('daily')).lines.at(-1),/CPA：缺少干预后/);
});
test('an ordinary historical citation follows the old segment, then keeps its own metric after defaults change',()=>{
  const c=app('ordinary'),s=stage(),row={...s,number:2,analysisMetric:'cpa'};
  const ref=c.referenceSummary(row,s,detail());
  assert.equal(ref.analysisMetric,'cost');
  assert.match(ref.lines[0],/消耗 .*\+20%/);
  const scope=c.reportPlacementScope('demo',s.id,s),templates=vm.runInContext('analysisTemplates',c);
  templates.bypass(scope,ref);
  c.companyProfile.primary_metric='cpa';
  assert.equal(templates.stageView(s,scope,'ordinary').analysisMetric,'cost');
  assert.equal(c.referenceSummary(row,s,detail()).analysisMetric,'cost');
  templates.apply(scope,null);
  assert.equal(c.referenceSummary(row,s,detail()).analysisMetric,'cpa');
});
test('DID uses the analysis metric independently from the stored series and drops invalid denominators',()=>{
  const c=app(),s=stage();
  s.analysisMetric='cpa';
  s.metricGroups[0].days.push(day(12,300,0));
  const run=c.workspaceSegmentOverview(s),pair=run.overview.didPairs[0];
  assert.equal(pair.post,2);
  assert.equal(pair.metricDays.cpa.post,1);
  assert.equal(c.externalDidCandidates(run)[0].date,'2026-12-11');
  assert.match(c.overviewPanel(run,1,'did'),/CPA 有效日 · 干预前 1 天 . 后 1 天.*\+4.00 元/);
  const q=c.referenceSummary(s,s,detail(key(0)));
  assert.equal(q.analysisMetric,'cpa');
  assert.equal(q.windowSpec.metric,'CPA');
  assert.match(q.lines.at(-1),/CPA：DID 估计值 \+4 元.*1\/1、1\/2/);
  assert.equal(c.currentDidWindow(s).metric,'消耗');
  assert.equal(c.workspaceDidChanged(q,{...s,analysisMetric:'cost'},s.id),false);
  const template=vm.runInContext('analysisTemplates',c),scope=c.reportPlacementScope('demo',42,s);
  template.bypass(scope,q);
  assert.equal(template.stageView({...s,analysisMetric:'cost'},scope,'did').analysisMetric,'cpa');
  assert.match(c.externalReportControls(42,1,'demo',null,{...s,analysisMetric:'cost'}),/"primaryMetric":"CPA"/);
  template.bypass(scope,{...q,analysisMetric:undefined});
  assert.equal(template.stageView({...s,analysisMetric:'cost'},scope,'did').analysisMetric,'cpa');
});
test('narrowing a placement remaps only a unique default with the same SID pair, never a stale citation',()=>{
  const c=app(),s=stage(['feed','search','video']),scope={options:s.placements,selected:['search']};
  const one=c.workspacePlacementStage(s,scope);
  assert.equal(c.currentDidWindow(one).observationSource,key(1));
  assert.equal(c.currentDidWindow(s).observationSource,key(0));
  assert.doesNotMatch(c.didPanel(one),/已保存的分组|请确认版位和分组/);
  assert.match(c.didPanel(one,false,'',key(0)),/请确认版位和分组/);
  const many=c.workspacePlacementStage(s,{...scope,selected:['search','video']});
  assert.match(c.didPanel(many),/请确认版位和分组/);
  vm.runInContext('reportPlacementSelections.set(JSON.stringify(["demo",42,1]),["search"])',c);
  assert.throws(()=>c.referenceSummary(s,s,detail(key(0))),/确认要引用的版位和分组/);
  assert.match(c.referenceSummary(s,s,detail(key(1))).lines.at(-1),/search.*20 元|20 元.*search/);
});
test('only a complete repeat of the same dated snapshot and destinations is a duplicate',()=>{
  const c=app(),ref={id:'old',at:'old',segment:2,date:'2026-12-13',method:'ordinary',places:['feed'],source:'workspace',
    meeting:true,week:false,checks:[{place:'feed',version:'v1'}],lines:['+2%'],analysisMetric:'cost'};
  const next={...ref,id:'new',at:'new',checks:[{version:'v1',place:'feed'}]};
  assert.equal(c.duplicateReference([ref],next),ref);
  for(const change of [{date:'2026-12-14'},{meeting:false,week:true},{analysisMetric:'cpa'},{checks:[]},{places:['search']},
    {lines:['+3%']},{source:'external'},{method:'did'},{segment:3},{period:{start:'2026-12-11',through:'2026-12-12'}}])
    assert.equal(c.duplicateReference([ref],{...next,...change}),undefined);
});
