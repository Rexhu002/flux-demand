import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function workbench(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},
    reportToday:()=> '2026-11-30',companyProfile:{primary_metric:'cost',metricLabel:'消耗'},
    esc:value=>String(value??'').replaceAll('<','&lt;'),URL});
  for(const name of ['experiment-core','revenue','did','segment-model','segments','experiments','group-report','pool']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
  }
  return ctx;
}
const date=n=>'2026-11-'+n;
const day=(n,traffic=[40,20])=>({date:date(n),values:[100,120,10,11,50,40,3,4],
  updatedAt:'2026-12-01T08:00:00+08:00',...(traffic?{traffic}:{})});
const experiment={experimentId:'E',primaryMetric:'消耗',unit:'元',state:'实验中',launchDate:date(22),expStart:date(23)};
const group={name:'策略乙',sid:'B1, B2',controlSid:'A',controlShare:40,share:20};
const log=e=>JSON.parse(JSON.stringify(e));

test('coverage and traffic use the same complete days as the primary metric, with exact SID and date gaps',()=>{
  const ctx=workbench();
  const g={...group,days:[day(21),day(22),day(23),day(24),{...day(25),confirmedAt:date(25)+'T14:00:00+08:00'},day(27),day(28),day(29),day(30)]};
  const stage={...experiment,start:date(22),closed:date(30),metricGroups:[g],partitionDelays:[
    {dt:date(28),sid:'B2，UNRELATED'},{dt:date(27),sid:'B20'}],didWindows:[{...ctx.didSeries(experiment),intervention:date(24)}]};
  const evidence=ctx.observationEvidence(stage,g);
  assert.equal(evidence.complete,ctx.groupDays(stage,g).length);
  assert.equal(evidence.complete,4);
  assert.equal(evidence.missing,3);
  assert.equal(evidence.basis,'实际入组 160 / 80');
  assert.deepEqual(log(evidence.gaps).map(x=>[x.first,x.sid,x.reason]),[
    [date(25),'SID A / B1, B2','待确认完整日'],[date(26),'SID A / B1, B2','缺配对日报'],[date(28),'SID B2','分区延迟']]);
  const snapshot=ctx.standupEvidence(stage,date(24));
  assert.match(snapshot,/2 个完整日 · 实际入组 80 \/ 40/);
  assert.doesNotMatch(snapshot,/11-(25|26|28)/);
  const afterEnd=ctx.observationEvidence({...stage,expEnd:date(27)},g);
  assert.equal(afterEnd.complete,3);
  assert.equal(afterEnd.missing,2);
  assert.ok(!afterEnd.gaps.some(x=>x.last>date(27)));
});

test('planned, partial, missing, and zero denominators produce distinct explanations',()=>{
  const ctx=workbench();
  const mixed={...group,days:[day(23),day(24,null)]};
  const e=ctx.observationEvidence(experiment,mixed,date(24));
  assert.equal(e.basis,'计划分流 40% / 20%');
  assert.match(e.basisDetail,/实际入组仅覆盖 1\/2 天/);
  assert.match(ctx.observationEvidence(experiment,{...mixed,controlShare:null},date(24)).basis,/缺有效分流分母/);
  const zero=ctx.observationEvidence(experiment,{...group,days:[day(23,[0,30])]},date(23));
  assert.equal(zero.basis,'实际入组 0 / 30（分母含零）');
  assert.match(zero.basisDetail,/含零/);
  assert.doesNotMatch(ctx.evidenceMarkup([zero]),/不显著|显著提升/);
});

test('the stand-up selects the segment in effect and skips a switch day, and missing dates can span a range',()=>{
  const ctx=workbench();
  const old={...experiment,start:date(22),closed:date(26),metricGroups:[{...group,sid:'OLD',days:[day(23)]}]};
  const row={...experiment,sid:'NEW',sidStart:date(26),launchDate:date(26),segmentHistory:[old],
    metricGroups:[{...group,sid:'NEW',days:[day(26),day(28)]}]};
  const historic=ctx.standupEvidence(row,date(25));
  assert.match(historic,/OLD/);
  assert.match(historic,/11-24 至 2026-11-25/);
  assert.doesNotMatch(historic,/NEW/);
  assert.match(ctx.standupEvidence(row,date(26)),/NEW.*0 个完整日/);
  assert.doesNotMatch(ctx.standupEvidence(row,date(26)),/OLD|缺 1 天/);
  const unknown=ctx.observationEvidence({state:'实验中'}, {...group,days:[day(20)]}, date(25));
  assert.equal(unknown.missing,0);
  assert.match(ctx.evidenceMarkup([unknown]),/观察起点未记录/);
  assert.equal(ctx.standupEvidence({state:'开发中'}),'');
});

test('unmapped arms are distinct from a segment-level daily metric and never borrow another arm’s traffic',()=>{
  const ctx=workbench(),arms=[['control','A'],['treatment','B'],['treatment','C']].map(([role,sid])=>({role,sid,name:sid}));
  const stage={...experiment,experimentArms:arms,metricGroups:[{...group,sid:'B',days:[day(23)]}],
    dailyMeasurements:[{...day(23),experimentId:'E',metric:'消耗',unit:'元',control:100,treatment:200}]};
  const result=ctx.experimentEvidence(stage,date(23));
  assert.equal(result.length,3);
  assert.match(result.find(e=>e.group?.sid==='C').gaps[0].sid,/A \/ C/);
  assert.equal(result.find(e=>!e.group).basis,'未提供入组分母');
  assert.equal(ctx.evidenceForReading(result,{metrics:[],sid:'B',controlSid:'A',group:'策略乙（A / B）'}).length,1);
});

test('the evidence link opens the exact stage, SID pair and placement',()=>{
  const ctx=workbench();
  const makePane=placement=>({
    dataset:{controlSid:'A',sid:'B',placement},open:false,
    querySelector(){return {focus:()=>{this.focused=true;}};},
    scrollIntoView(){this.scrolled=true;}
  });
  const first=makePane('推荐卡'),second=makePane('详情页');
  const folded={open:false};second.parentElement={closest:()=>folded};
  const panel={dataset:{run:'2'},querySelectorAll:()=>[first,second]};
  assert.equal(ctx.focusExperimentEvidence({...second.dataset,run:'1'},panel),false);
  assert.equal(ctx.focusExperimentEvidence({...second.dataset,placement:'已移除版位',run:'2'},panel),false);
  assert.equal(ctx.focusExperimentEvidence({...second.dataset,run:'2'},panel),true);
  assert.equal(first.open,false);
  assert.ok(folded.open&&second.open&&second.focused&&second.scrolled);
});

test('home comparison distinguishes normalized spend from raw daily spend in the same list',()=>{
  const ctx=workbench();
  Object.assign(ctx,{icon:()=>'',knownArms:()=>[],runNumber:()=>1,renderDeskInspector(){}});
  const rows=[{id:1,title:'双组需求',readings:[]}];
  const reading={metric:'消耗',unit:'元',control:979,treatment:518.87,change:6,comparison:'等流量变化',sid:'R2',controlSid:'R0',group:'相似品牌'};
  const entry={row:rows[0],readings:[reading]};
  const single=ctx.glanceComparison([entry]);
  assert.match(single,/等流量消耗变化/);
  assert.match(single,/对照组消耗/);
  assert.match(single,/class="delta-evidence"[^>]*>\+6%/);
  assert.match(single,/desk-delta exp-delta-up/);
  const metrics=[{label:'点击',lift:-4},{label:'深转化',lift:0},{label:'CPA',lift:-1}];
  const colored=ctx.glanceComparison([{...entry,readings:[{...reading,metrics}]}]);
  assert.match(colored,/<td class="exp-delta-down">-4%/);
  assert.match(colored,/<td class="exp-delta-down">-1%/);
  assert.match(colored,/<td class="exp-delta-flat">0%/);
  assert.match(colored,/<td class="exp-delta-flat">—/);
  const card=ctx.experimentGlanceReading({...reading,metrics});
  assert.match(card,/<strong class="home-experiment-change exp-delta-up">\+6%/);
  assert.match(card,/<b class="home-experiment-change exp-delta-down">-4%/);
  const mixed=ctx.glanceComparison([{...entry,readings:[reading,{...reading,comparison:'原值变化',sid:'R3',group:'整段汇总'}]}]);
  assert.match(mixed,/<small>等流量变化<\/small>/);
  assert.match(mixed,/<small>原值变化<\/small>/);
  assert.doesNotMatch(mixed,/<th scope="col">等流量消耗变化/);
});
