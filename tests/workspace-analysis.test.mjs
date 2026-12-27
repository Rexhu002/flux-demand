import test from 'node:test';
import assert from 'node:assert/strict';
import {day,experiment,owner,reviewHost} from './review-fixture.mjs';
import {readWorkspaceProject} from '../server/workspace-projects.mjs';
import {workspaceSelection,workspaceAnalysis} from '../server/workspace-analysis.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';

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
