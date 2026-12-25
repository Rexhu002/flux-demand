import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function session(){
  const elements=new Map();
  const c=vm.createContext({document:{addEventListener(){},getElementById(){return null;}},
    HTMLElement:class{},customElements:{define:(k,v)=>elements.set(k,v),get:k=>elements.get(k)},
    window:{addEventListener(){},location:{href:'https://demo.test/',pathname:'/',search:'',hash:''}},URL,URLSearchParams,
    history:{state:null,pushState(){}},experimentKeys:['experimentId'],
    companyId:'acme',companyProfile:{primary_metric:'cost',metricLabel:'消耗'},workspaceState:{access:{}},
    demoMode:false,esc:String,reportToday:()=> '2026-12-11',icon:()=>'',view:{nav:'首页'},dialog:{close(){}},render(){}});
  for(const file of ['experiment-core','revenue','segment-model','segments','did','group-report','experiments','manual-tracking','analysis-templates',
    'experiment-summary','experiment-report','segment-overview','standup','report-reference','reports','pool']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),c,{filename:file});
  }
  return c;
}
const windowSpec={experimentId:'x',metric:'消耗',unit:'元',start:'2026-12-07',intervention:'2026-12-08',
  end:'2026-12-10',placements:['feed'],observationSource:'[0,"A","B"]'};
const day=(date,treatment)=>({date,values:[1000,1000,20,20,100,treatment,5,5],updatedAt:'2026-12-11T03:00:00Z'});
function demand(did=false){
  return {id:31,title:'素材优选',state:'实验中',segmentHistory:[{}],sidStart:'2026-12-06',launchDate:windowSpec.intervention,
    experimentId:'x',primaryMetric:'消耗',unit:'元',placements:['feed'],didWindows:did?[windowSpec]:[],
    experimentArms:['A','B','C'].map((sid,i)=>({role:i?'treatment':'control',sid,name:'组'+sid})),
    metricGroups:['B','C'].map((sid,i)=>({sid,controlSid:'A',name:'组'+sid,placement:'feed',
      days:[day('2026-12-07',100),day('2026-12-09',i?80:120)]}))};
}
function reopen(c,row,quote){
  const ref={...quote,id:'quote',at:'2026-12-11T02:00:00Z'};
  const saved={...row,reportReferences:[ref]};
  c.trackedExperiments=()=>[saved];
  c.window.location.hash=c.referenceLink(saved,ref);
  c.restoreExperimentRoute();
  return c.reportChoiceFor('acme',row.id,quote.segment,quote.source,'feed');
}
test('home ordinary preview freezes just the selected pair and restores it for both sources',async()=>{
  for(const external of [false,true]){
    const c=session(),row=demand(),stage=c.activeSegment(row);
    const run={...c.workspaceSegmentOverview(row),...(external?{aggregation:'source_group_sum',configVersion:'v1'}:{})};
    c.externalRequest=async()=>run;
    const reading=c.homeExternalReadings(run,null)[1];
    const q=await c.homeReadingReference(row,reading);
    assert.equal(q.segment,2);
    assert.equal(q.method,'ordinary');
    assert.equal(q.source,external?'external':'workspace');
    assert.match(q.lines[0],/组C 对比 组A.*-20%/);
    assert.doesNotMatch(q.lines.join(' '),/组B/);
    const recheck=external?await c.externalOverviewRecheck('acme',row,stage,q):c.workspaceRecheck(row,stage,q);
    assert.deepEqual(recheck,q.lines);
    assert.equal(reopen(c,row,q).pair,reading.pairKey);
    await assert.rejects(c.homeReadingReference(row,{...reading,control:1000}),/已更新/);
    assert.throws(()=>c.overviewQuoteLines(run,'cost','[true,"A","gone"]'),/原比较组/);
  }
});
test('home DID uses the clicked workspace observation even when the stored default is another arm',async()=>{
  const c=session(),row=demand(true),run=c.workspaceSegmentOverview(row);
  const reading=c.homeExternalReadings(run,windowSpec)[1],q=await c.homeReadingReference(row,reading);
  assert.equal(q.observation,'[1,"A","C"]');
  assert.match(q.lines.at(-1),/估计值 -20 元.*组C/);
  assert.equal(reopen(c,row,q).observation,q.observation);
  assert.equal(c.workspaceDidChanged(q,c.activeSegment(row),row.id),false);
  await assert.rejects(c.homeReadingReference(row,{...reading,effect:20}),/已更新/);
  await assert.rejects(c.homeReadingReference(row,{...reading,pairKey:'[true,"A","gone"]'}),/已更新/);
});
test('external DID reads the matching placement and does not substitute an updated estimate or a partial placement',async()=>{
  const c=session(),row=demand(true);
  const m=spend=>({impressions:1000,clicks:20,spend,deep:5});
  const snapshot={enabled:true,configVersion:'v1',placement:'feed',source:'测试源',didWindow:windowSpec,
    arms:row.experimentArms.map(a=>({...a,id:a.sid,sids:[a.sid]})),aggregation:'source_group_sum',
    days:['2026-12-07','2026-12-09'].map((date,i)=>({status:'ready',date,groups:{A:m(100),B:m(i?120:100),C:m(i?80:100)}}))};
  const run=c.overviewFromSnapshot(c.activeSegment(row),snapshot);
  const reading=c.homeExternalReadings(run,windowSpec)[1];
  c.externalRequest=async(company,query)=>{
    assert.equal(company,'acme');assert.equal(query.placement,'feed');assert.equal(query.segment,2);assert.equal(query.view,'did');
    return snapshot;
  };
  const q=await c.homeReadingReference(row,reading);
  assert.equal(q.checks[0].pair,reading.pairKey);
  assert.match(q.lines.join(' '),/组C 相对 组A · DID 消耗净变化 -20 元/);
  assert.equal(reopen(c,row,q).pair,reading.pairKey);
  snapshot.days[1].groups.C.spend=180;
  await assert.rejects(c.homeReadingReference(row,reading),/已更新/);
  row.placements.push('video');
  assert.equal(c.homeCitationButton(row,reading),'');
  await assert.rejects(c.homeReadingReference(row,reading),/已更新/);
});
test('citation entry requires a writable, attributable reading and no stale-source warning',()=>{
  const c=session(),row=demand(),r=c.homeExternalReadings(c.workspaceSegmentOverview(row),null)[0];
  assert.match(c.homeCitationButton(row,r),/data-home-cite="31"/);
  assert.equal(c.homeCitationButton(row,null),'');
  assert.equal(c.homeCitationButton({...row,visibility:'private'},r),'');
  c.workspaceState.access.restricted=true;
  assert.equal(c.homeCitationButton(row,r),'');
  c.workspaceState.access.restricted=false;
  vm.runInContext('homeFeeds',c).set(row,{readWarning:'外部读取失败'});
  assert.equal(c.homeCitationButton(row,r),'');
});
test('saved links use the original version and placement or show an explicit unavailable notice',async()=>{
  const c=session(),row=demand(),r=c.homeExternalReadings(c.workspaceSegmentOverview(row),null)[1];
  const q=await c.homeReadingReference(row,r);
  const ref={...q,meeting:true,id:'quote',at:'2026-12-11T02:00:00Z'};
  row.reportReferences=[ref];
  c.window.location.hash=c.referenceLink(row,ref);
  assert.equal(c.unavailableReferenceNotice(row),'');
  assert.match(c.referenceReviewBanner(row,c.activeSegment(row)),/给这条引用补跟进/);
  const changed={...row,placements:['other']};
  assert.match(c.unavailableReferenceNotice(changed),/原版位已变更.*组C.*-20%/);
  assert.match(c.unavailableReferenceNotice({...row,reportReferences:[]}),/引用版本已不可用/);
  assert.match(c.unavailableReferenceNotice({...row,segmentHistory:[]}),/分段或引用版本已不可用/);
  assert.throws(()=>c.referenceSummary(row,c.activeSegment(row),{querySelector:()=>({dataset:{sourceUnavailable:'true'}})}),/原外部来源不可用/);
});
test('only a dual-destination citation links standup to its week, with no UI controls in copied HTML',()=>{
  const c=session(),ref={id:'quote',date:'2026-12-11',at:'2026-12-11T02:00:00Z',meeting:true,week:true,source:'workspace',
    method:'ordinary',segment:2,places:['feed'],lines:['组C -20%']};
  const draft={items:[{id:31,title:'素材优选',status:'实验中',plan:'观察',experiment:null,groups:[],
    references:['组C -20%'],referenceItems:[ref]}]};
  assert.match(c.standupBody(draft),/data-reference-week="quote"/);
  assert.doesNotMatch(c.standupBody(draft,true),/data-reference-week/);
  ref.week=false;
  assert.doesNotMatch(c.standupBody(draft),/data-reference-week/);
  ref.week=true;ref.meeting=false;
  const row={id:31,reportReferences:[ref]};
  const html=c.referenceToolbar(row,{number:2});
  assert.doesNotMatch(html,/data-standup-open/);
  assert.match(html,/查看周报草稿/);
  vm.runInContext("workReportView.weekCutoff='2026-12-08';workReportView.weekThroughYesterday=true;viewingReportHistory=true",c);
  c.showWeeklyReference(row,ref);
  assert.equal(c.view.nav,'工作报告');
  assert.equal(c.currentWorkPeriod().through,ref.date);
  assert.equal(vm.runInContext('reportReader.demand',c),'31');
  assert.equal(vm.runInContext('reportReader.section',c),'weekly');
});
