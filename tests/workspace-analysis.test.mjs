import test from 'node:test';
import assert from 'node:assert/strict';
import {day,experiment,owner,reviewHost,json} from './review-fixture.mjs';
import {readWorkspaceProject} from '../server/workspace-projects.mjs';
import {workspaceReport} from '../server/workspace-report.mjs';
import {workspaceSelection,workspaceAnalysis,captureSelection} from '../server/workspace-analysis.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';
import {tickExperimentSources} from '../server/experiment-sources.mjs';
import {mockExperimentResult} from '../scripts/mock-experiment-source.mjs';

const scope={company:'default',principal:visibilityPrincipal(owner),
  actor:{...owner,workAssistant:true,managementRole:globalThis.FlowTeam.superRole}};
const project={id:1,segment:1,primaryMetric:'cost',placements:['卡片','列表']};

test('a saved workspace selection has one canonical scope and never accepts forged coverage',()=>{
  const input={groups:['arm-2','arm-1'],source:'workspace',start:day(5),through:day(7),excluded:[day(6)],placements:['卡片']};
  const saved=workspaceSelection({...input,primaryMetric:'deep'},project);
  assert.deepEqual(saved,{...input,projectId:1,segment:1,primaryMetric:'cost',metric:'cost',method:'ordinary',groups:['arm-1','arm-2']});
  assert.deepEqual(workspaceSelection(saved,project),saved);
  assert.deepEqual(input.groups,['arm-2','arm-1']);
  for(const invalid of [null,[],{projectId:2},{segment:2},{source:'unknown'},{coverage:{pairedDays:3}},
    {context:'raw notes'},{groups:['sid-1']},{groups:['arm-2','arm-2']},{groups:[1]},{metric:'money'},
    {method:'custom'},{placements:['其他']},{excluded:['2026-02-29']},{start:day(5)},
    {start:day(7),through:day(5)},{start:day(5),through:day(7),excluded:[day(4)]}])
    assert.throws(()=>workspaceSelection(invalid,project),{status:400});
});

test('resuming a workspace reads live DID coverage from raw observations without writing or exposing private fields',async t=>{
  const h=reviewHost(t);
  await h.save(experiment({last:6}));
  await h.capture();
  const p=await readWorkspaceProject(h.db,scope,1);
  const bookmark=workspaceSelection({method:'did'},p);
  const unchanged=h.sql('SELECT total_changes() n')[0].n;
  const result=await workspaceAnalysis(h.db,scope,bookmark);
  assert.equal(h.sql('SELECT total_changes() n')[0].n,unchanged);
  assert.equal(result.state,'current');
  assert.equal(result.coverage.baselineDays,3);
  assert.equal(result.coverage.period.intervention,day(4));
  assert.equal(result.coverage.period.through,day(7));
  assert.equal(result.coverage.pairedDays,2);
  assert.equal(result.coverage.allocation,'unknown');
  assert.ok(result.coverage.gaps.includes('PAIR_GAP'));
  assert.doesNotMatch(JSON.stringify(result),/fixture-sid|先不放量|owner|watchKey|策略|卡片|SELECT|测试排序/);
  await h.save(experiment());
  const updated=await workspaceAnalysis(h.db,scope,bookmark);
  assert.equal(updated.coverage.pairedDays,3);
  assert.equal(updated.coverage.incomplete,false);
  assert.equal(updated.coverage.pairedThrough,day(7));
  const changed=await workspaceAnalysis(h.db,scope,workspaceSelection({method:'did',excluded:[day(4)]},p));
  assert.equal(changed.state,'stale');
  const missingPre=await workspaceAnalysis(h.db,scope,workspaceSelection({method:'did',start:day(5),through:day(7)},p));
  assert.equal(missingPre.state,'stale');
});

test('workspace bookmarks never assign whole-project values to user filters or stale experiment scopes',async t=>{
  const h=reviewHost(t),row=experiment({did:false,places:project.placements,arms:3});
  row.sidDaily=row.sidDaily.filter(d=>!(d.date===day(7)&&d.sid.endsWith('2')&&d.placement==='列表'));
  await h.save(row);
  const bookmark=workspaceSelection({},project);
  const raw=await workspaceAnalysis(h.db,scope,bookmark);
  assert.equal(raw.coverage.required,2);
  assert.equal(raw.coverage.pairedDays,2);
  for(const filter of [{placements:['卡片']},{groups:['arm-1','arm-3']},{metric:'ctr'},{excluded:[day(5)]},
    {start:day(6),through:day(7)}]){
    const view=await workspaceAnalysis(h.db,scope,workspaceSelection(filter,project));
    assert.equal(view.state,'exploratory');
    assert.equal(view.coverage,undefined);
  }
  for(const changed of [{source:'external'},{segment:2},{primaryMetric:'deep'},{placements:['其他']},{method:'did'}]){
    const view=await workspaceAnalysis(h.db,scope,{...bookmark,...changed});
    assert.equal(view.state,'stale');
    assert.equal(view.coverage,undefined);
  }
  await h.save({...row,analysisMetric:'deep'});
  assert.equal((await workspaceAnalysis(h.db,scope,bookmark)).state,'stale');
});

test('workspace analysis cannot bypass company, identity, grant freshness or project visibility on resume',async t=>{
  const h=reviewHost(t),row=experiment({did:false});
  await h.save(row);
  const saved=workspaceSelection({},project);
  for(const change of [{company:'west'},{principal:'different'},{actor:{...scope.actor,kind:'service'}},
    {actor:{...scope.actor,workAssistant:false}},{actor:{...scope.actor,entitlement:{revision:5,expiresAt:null}}},
    {actor:{...scope.actor,entitlement:{revision:0,expiresAt:1}}}]){
    const view=await workspaceAnalysis(h.db,{...scope,...change},saved);
    assert.equal(view.state,'unavailable');
    assert.equal(view.coverage,undefined);
  }
  await h.save({...row,visibility:'private'});
  assert.equal((await workspaceAnalysis(h.db,scope,saved)).state,'unavailable');
});

test('ordinary selections recompute paired raw SID observations and retain defaults, zeroes, gaps and revisions',async t=>{
  const row=experiment({did:false,arms:3,places:project.placements});
  for(const d of row.sidDaily){
    if(d.placement==='列表')d.spend=500;
    if(d.sid.endsWith('2')&&d.placement==='卡片')d.spend=d.date===day(6)?80:0;
  }
  row.sidDaily=row.sidDaily.filter(d=>!(d.date===day(7)&&d.sid.endsWith('1')&&d.placement==='列表'));
  row.experimentArms.reverse(); // Canonical slots never use display order.
  const h=reviewHost(t);
  await h.save(row);
  const p=await readWorkspaceProject(h.db,scope,1);
  const custom={placements:['卡片'],groups:['arm-1','arm-3'],excluded:[day(6)]};
  const selected=await captureSelection(h.db,scope,custom,p);
  const saved=h.sql('SELECT total_changes() n')[0].n;
  const a=await workspaceAnalysis(h.db,scope,selected);
  assert.equal(a.state,'exploratory');
  assert.equal(a.defaultAnalysis.summary,null);
  assert.equal(a.defaultAnalysis.coverage.pairedDays,2);
  assert.equal(a.defaultAnalysis.coverage.required,2);
  assert.equal(a.selectedCoverage.required,1);
  assert.equal(a.selectedCoverage.pairedDays,2);
  assert.equal(a.selectedCoverage.period.excludedCount,1);
  assert.deepEqual(a.groupOptions.find(o=>o.role==='treatment'),{id:'arm-3',role:'treatment',index:1});
  assert.deepEqual(a.summary.comparisons,[{control:1,treatment:1,controlValue:12,treatmentValue:0,relative:-100}]);
  assert.equal(a.summary.plannedSplit,'unequal');
  assert.doesNotMatch(JSON.stringify(a),/fixture-sid|owner|watchKey|策略|卡片|SELECT|测试排序|overviewKey/);
  const b=await workspaceAnalysis(h.db,scope,{...selected,excluded:[]});
  assert.equal(b.selectedCoverage.pairedDays,3);
  assert.equal(b.summary.comparisons[0].treatmentValue,80);
  assert.notEqual(a.dataVersion,b.dataVersion);
  assert.deepEqual(a.defaultAnalysis,b.defaultAnalysis);
  const c=await workspaceAnalysis(h.db,scope,{...selected,metric:'ctr'});
  assert.equal(c.summary.comparisons[0].treatmentValue,10);
  const d=await workspaceAnalysis(h.db,scope,{...selected,metric:'ctr',excluded:[day(5)]});
  assert.deepEqual(c.summary,d.summary);
  assert.notEqual(c.dataVersion,d.dataVersion);
  assert.equal(saved,h.sql('SELECT total_changes() n')[0].n);
  row.sidDaily.find(d=>d.date===day(5)&&d.sid.endsWith('2')&&d.placement==='卡片').spend=40;
  await h.save(row);
  const e=await workspaceAnalysis(h.db,scope,selected);
  assert.notEqual(e.dataVersion,a.dataVersion);
  assert.equal(e.summary.comparisons[0].treatmentValue,40);
  assert.equal(a.summary.comparisons[0].treatmentValue,0);
  await h.save({...row,experimentArms:row.experimentArms.map((a,i)=>({...a,share:[35,25,40][i]}))});
  assert.equal((await workspaceAnalysis(h.db,scope,selected)).state,'stale');
});

test('DID selection clips both windows, keeps intervention out and never promotes missing denominators to zero',async t=>{
  const h=reviewHost(t),row=experiment({arms:3,places:project.placements});
  for(const d of row.sidDaily){
    if(d.sid.endsWith('2')){
      if(d.date<day(4))d.spend+=d.date===day(2)?2:150;
      if(d.date>day(4))d.spend+=d.date===day(5)?4:100;
    }
    if(d.date===day(5))d.deep=0;
  }
  await h.save(row);
  const p=await readWorkspaceProject(h.db,scope,1);
  const selection=await captureSelection(h.db,scope,{start:day(2),through:day(5),excluded:[day(3)],
    groups:['arm-1','arm-3'],placements:['卡片']},p);
  const a=await workspaceAnalysis(h.db,scope,selection);
  assert.equal(a.selectedCoverage.baselineDays,1);
  assert.equal(a.selectedCoverage.pairedDays,1);
  assert.equal(a.selectedCoverage.period.intervention,day(4));
  assert.equal(a.defaultAnalysis.coverage.baselineDays,3);
  assert.equal(a.defaultAnalysis.summary.comparisons.length,2);
  assert.equal(a.summary.comparisons[0].reference,7);
  assert.equal(a.summary.comparisons[0].effect,2);
  const b=await workspaceAnalysis(h.db,scope,{...selection,metric:'cpa'});
  assert.equal(b.summary,null);
  assert.ok(b.selectedCoverage.gaps.includes('METRIC_GAP'));
  assert.equal(b.selectedCoverage.pairedDays,0);
  const ordinary=await workspaceAnalysis(h.db,scope,{...selection,method:'ordinary',start:day(5),excluded:[]});
  assert.equal(ordinary.summary.comparisons[0].treatmentValue,9);
  assert.equal(ordinary.selectedCoverage.method,'ordinary');
  assert.equal(ordinary.defaultAnalysis.coverage.method,'did');
  assert.equal((await workspaceAnalysis(h.db,scope,{...selection,method:'ordinary'})).state,'stale');
  for(const groups of [['arm-2'],['arm-1','arm-4']]){
    await assert.rejects(captureSelection(h.db,scope,{groups},p),{status:409});
  }
});

const external={FLOWDESK_EXPERIMENT_SOURCES:JSON.stringify({default:[
  {id:'mock',label:'演示取数',url:'http://127.0.0.1:8091/v1/experiment-data/query',token:'fixture-token'}]})};
for(const mode of ['groups','merged'])test('selected external '+mode+' results read only stored days, never borrow merged arms or workspace values',async t=>{
  const row=experiment({arms:3,places:['feed','search']});
  const h=reviewHost(t,{env:external}),ctx={...scope,env:external};
  await h.save(row);
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  const p=await readWorkspaceProject(h.db,ctx,1);
  const selected=await captureSelection(h.db,ctx,{groups:['arm-1','arm-3'],placements:['feed'],
    start:day(2),through:day(6),excluded:[day(5)]},p);
  const waiting=await workspaceAnalysis(h.db,ctx,selected);
  assert.equal(waiting.summary,null);
  assert.ok(waiting.selectedCoverage.gaps.includes('NO_RESULT'));
  await tickExperimentSources(h.db,h.env,async(url,options)=>{
    const response=mockExperimentResult(JSON.parse(options.body),day(7),mode);
    for(const dayRow of response.days){
      const arm=dayRow.placements.feed.groups?.['arm-3'];
      if(arm)arm.spend=dayRow.date===day(6)?100:0;
      const control=dayRow.placements.feed.groups?.['arm-1'];
      if(control)control.spend=dayRow.date===day(6)?50:20;
    }
    return Response.json(response);
  });
  const n=h.sql('SELECT total_changes() n')[0].n;
  const a=await workspaceAnalysis(h.db,ctx,selected);
  assert.equal(a.selectedCoverage.source,'external');
  assert.equal(a.defaultAnalysis.summary,null);
  assert.doesNotMatch(JSON.stringify(a),/fixture-sid|fixture-token|127\.0|演示取数|SELECT|overviewKey/);
  if(mode==='groups'){
    assert.equal(a.selectedCoverage.baselineDays,2);
    assert.equal(a.selectedCoverage.pairedDays,1);
    assert.equal(a.summary.comparisons[0].effect,70);
    const b=await workspaceAnalysis(h.db,ctx,{...selected,method:'ordinary',start:day(5)});
    assert.equal(b.summary.comparisons[0].controlValue,50);
    assert.equal(b.summary.comparisons[0].treatmentValue,100);
  }else{
    assert.equal(a.summary,null);
    assert.equal(a.selectedCoverage.pairedDays,0);
  }
  assert.equal(n,h.sql('SELECT total_changes() n')[0].n);
});

test('a source revision during selection is fenced before either result or commit metadata is delivered',async t=>{
  const h=reviewHost(t,{env:external}),ctx={...scope,env:external};
  await h.save(experiment({did:false}));
  await json(h.call('/api/experiment-data?view=settings',{source:'mock'}));
  await tickExperimentSources(h.db,h.env,async(url,options)=>
    Response.json(mockExperimentResult(JSON.parse(options.body),day(7),'groups')));
  const project=await readWorkspaceProject(h.db,ctx,1);
  const picked=await captureSelection(h.db,ctx,{excluded:[day(5)]},project);
  let verified=0,read=0;
  const check=(stamp,version)=>{
    assert.equal(version,project.version);
    assert.equal(JSON.parse(stamp)[0],version);
    verified++;
  };
  const db={prepare(sql){
    const statement=h.db.prepare(sql);
    if(!sql.includes('WITH windows AS MATERIALIZED'))return statement;
    return {bind(...args){return {all(){
      const result=statement.bind(...args).all();
      if(++read===2)h.db.batch([h.db.prepare('UPDATE experiment_runs SET success=success+1')]);
      return result;
    }}}};
  }};
  const interrupted=await workspaceAnalysis(db,ctx,picked,check);
  assert.equal(read,2);
  assert.equal(interrupted.state,'unavailable');
  assert.equal(verified,0);
  const fresh=await workspaceAnalysis(h.db,ctx,picked,check);
  assert.equal(verified,1);
  assert.equal(fresh.selectedCoverage.pairedDays,2);
  assert.equal(fresh.defaultAnalysis.coverage.pairedDays,3);
  assert.doesNotMatch(JSON.stringify(fresh),/stamp|127\.0|fixture-/);
});

test('one report read binds live defaults and keeps assignment risks only for affected placements',async t=>{
  const h=reviewHost(t),row=experiment({did:false,places:project.placements});
  for(const d of row.sidDaily){
    d.assignmentUnit='device';
    d.assigned=d.sid.endsWith('0')?4000:d.date===day(6)&&d.placement==='卡片'?300:6000;
  }
  await h.save(row);
  const p=await readWorkspaceProject(h.db,scope,1);
  let reads=0;
  const db={prepare(sql){
    if(sql.includes('json_remove(d.payload'))reads++;
    return h.db.prepare(sql);
  }};
  const conditions={placements:['卡片'],excluded:[day(6)],groups:['arm-1','arm-2']};
  const {report}=await workspaceReport(db,scope,p,conditions);
  assert.equal(reads,1);
  assert.equal(report.analysis.selectedCoverage.allocation,'suspect');
  assert.equal(report.analysis.defaultAnalysis.coverage.allocation,'suspect');
  assert.match(report.markdown,/调整日期不能消除风险/);
  assert.match(report.markdown,/手动排除 2025-01-06/);
  const saved=await workspaceReport(h.db,scope,p,report.selection,true);
  assert.deepEqual(saved.report,report);
  assert.equal((await workspaceReport(h.db,scope,p,report.selection)).report.analysis.dataVersion,report.analysis.dataVersion);
  const other=await workspaceReport(h.db,scope,p,{...conditions,placements:['列表']});
  assert.equal(other.report.analysis.selectedCoverage.allocation,'clear');
  await assert.rejects(workspaceReport(h.db,scope,p,workspaceSelection(conditions,p),true),{status:409});
});
