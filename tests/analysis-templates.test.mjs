import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function session(store=new Map()){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},companyId:'acme',reportToday:()=> '2026-12-12',
    esc:v=>String(v??'').replaceAll('<','&lt;'),workspaceState:{access:{preferenceOwner:'A'}},
    localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}});
  for(const name of ['experiment-core','revenue','did','segment-model','segments','group-report','experiments','report-dates','analysis-templates','experiment-summary','segment-overview']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name});
  }
  return {ctx,api:vm.runInContext('analysisTemplates',ctx)};
}
const plain=value=>JSON.parse(JSON.stringify(value));
const segment={number:2,start:'2026-11-28',expStart:'2026-11-29',placements:['feed','search'],experimentArms:[
  {role:'control',sid:'new-c',name:'对照'},{role:'treatment',sid:'new-t',name:'实验'}]};
test('analysis templates store only view settings across reloads and isolate accounts, companies and demo',()=>{
  const store=new Map(),{api}=session(store);
  const key=api.storageKey('acme','A',false);
  api.write(key,[{...api.presets[0],...segment,name:'  转化  ',query:'secret',sidDaily:[{spend:4}],title:'hidden',places:['feed','feed']}]);
  const reload=session(store).api,stored=plain(reload.read(key));
  assert.deepEqual(stored,[{...plain(api.presets[0]),name:'转化',places:['feed']}]);
  assert.doesNotMatch(store.get(key),/secret|new-c|new-t|2026|hidden|spend/);
  for(const other of [['acme','B',false],['acme','A',true],['other','A',false]])assert.equal(reload.read(api.storageKey(...other)).length,0);
  assert.throws(()=>api.write('',[]));
  for(const settings of [{span:200},{order:['cost']},{name:' '},{method:'invalid'},{places:[null]}])assert.equal(api.clean({...api.presets[0],...settings}),null);
  store.set(key,'bad json');assert.equal(api.read(key).length,0);
});
test('templates rebind to the target segment, never broaden unmatched placements, and reset without touching demand data',()=>{
  const {ctx,api}=session(),stage=structuredClone(segment),scope=()=>ctx.reportPlacementScope('acme',5,stage);
  const t={...api.presets[1],places:['feed','other']};
  assert.deepEqual(plain(api.match(t,stage.placements)),{missing:['other'],selected:['feed'],blocked:false});
  assert.equal(api.apply(scope(),t),true);
  assert.equal(api.apply(scope(),{...t,places:['missing']}),false);
  const filtered=api.stageView(stage,scope(),'ordinary');
  assert.deepEqual(plain(filtered.placements),['feed']);assert.equal(filtered.reportTrend,'cpa');
  assert.equal(filtered.experimentArms[1].sid,'new-t');
  assert.equal(api.resolve(scope(),stage,'did'),null);
  for(const args of [['other',5,stage],['acme',6,stage],['acme',5,{...stage,number:3}]]){
    const other=ctx.reportPlacementScope(...args);assert.equal(api.resolve(other,args[2],'ordinary'),null);assert.equal(other.selected.length,2);
  }
  api.apply(scope(),null);assert.equal(api.resolve(scope(),stage,'ordinary'),null);assert.equal(scope().selected.length,2);
  assert.deepEqual(stage,segment);
});
test('ordinary date rules cap yesterday, month boundaries, launch, closed segments and shorter experiments, while DID keeps its original dates',()=>{
  const {ctx,api}=session();
  assert.deepEqual(plain(api.period(segment,7)),{start:'2026-12-05',through:'2026-12-11'});
  assert.deepEqual(plain(api.period({...segment,closed:'2026-12-06'},7)),{start:'2026-11-29',through:'2026-12-05'});
  assert.deepEqual(plain(api.period({...segment,launchDate:'2026-12-08',expEnd:'2026-12-10'},30)),{start:'2026-12-09',through:'2026-12-10'});
  const stage={...segment,didWindows:[{start:'2026-11-01',intervention:'2026-11-28',end:'2026-12-10'}]};
  const scope=ctx.reportPlacementScope('acme',5,stage);
  const did=api.clean({...api.presets[2],span:7});assert.equal(did.span,0);
  api.apply(scope,did);
  const result=api.stageView(stage,scope,'did');
  assert.equal(result.reportPeriod,null);assert.deepEqual(result.didWindows,stage.didWindows);assert.equal(result.expStart,stage.expStart);
});
test('the same template filters workspace and adapter days and reorders both matrices without changing raw data',()=>{
  const {ctx,api}=session(),scope=ctx.reportPlacementScope('acme',5,segment);
  const dates=['2026-12-04','2026-12-05','2026-12-11'];
  const group={placement:'feed',name:'实验',controlSid:'new-c',sid:'new-t',
    days:dates.map(date=>({date,values:[100,120,10,11,50,40,3,4],updatedAt:'2026-12-12T02:00:00Z'}))};
  api.apply(scope,{...api.presets[1],places:['feed']});
  const view=api.stageView({...segment,metricGroups:[group]},ctx.reportPlacementScope('acme',5,segment),'ordinary');
  assert.equal(ctx.groupDays(view,group).length,2);assert.equal(group.days.length,3);
  const snapshot={placement:'feed',arms:segment.experimentArms.map(a=>({...a,id:a.sid})),days:dates.map(date=>({date,status:'ready',
    control:{impressions:100,clicks:10,spend:50,deep:3},treatment:{impressions:120,clicks:11,spend:40,deep:4}}))};
  for(const run of [ctx.workspaceSegmentOverview(view),ctx.overviewFromSnapshot(view,snapshot)]){
    assert.equal(run.overview.pairs[0].n,2);assert.equal(run.overview.pairs[0].a.spend,100);
    assert.match(ctx.overviewPanel(run,2,'ordinary',['feed'],view.reportOrder),/<tbody><tr><th scope="row">CPA/);
  }
  assert.equal(snapshot.days.length,3);
});

test('pinned templates follow rename and deletion, support three slots, and stay in one account',()=>{
  const store=new Map(),{api}=session(store),key=api.storageKey('acme','A',false);
  for(const name of ['效率','收入','转化'])assert.equal(api.togglePin(key,name),'');
  assert.match(api.togglePin(key,'第四个'),/最多/);
  api.updateLinks(key,'效率','每日效率');api.updateLinks(key,'收入',null);
  const reload=session(store).api;
  assert.deepEqual(plain(reload.preferences(key).pins),['每日效率','转化']);
  assert.equal(reload.preferences(api.storageKey('acme','B',false)).pins.length,0);
  reload.togglePin(key,'转化');
  assert.deepEqual(plain(reload.preferences(key).pins),['每日效率']);
});

test('reopening remembers the selected template per segment, recalculates dates and protects explicit links',()=>{
  const store=new Map(),{ctx,api}=session(store),scope=ctx.reportPlacementScope('acme',5,segment);
  const key=api.storageKey('acme','A',false),t={...api.presets[1],name:'我的效率',places:['feed','other']};
  api.write(key,[t]);api.restore(scope,segment,'ordinary');api.apply(scope,t);
  assert.doesNotMatch(store.get(key+'/views'),/new-c|new-t|2026|other/);
  const reload=session(store);
  reload.ctx.reportToday=()=> '2026-12-13';
  const target=reload.ctx.reportPlacementScope('acme',5,segment);
  assert.equal(reload.api.restore(target,segment,'ordinary'),'ordinary');
  assert.deepEqual(plain(target.selected),['feed']);
  assert.equal(reload.api.resolve(target,segment,'ordinary').period.start,'2026-12-06');
  reload.api.bypass(target);
  assert.equal(reload.api.restore(target,segment,'did'),'did');
  assert.equal(reload.api.resolve(target,segment,'ordinary'),null);
  const other=reload.ctx.reportPlacementScope('acme',5,{...segment,number:3});
  reload.api.restore(other,segment,'ordinary');
  assert.equal(reload.api.resolve(other,segment,'ordinary'),null);
  reload.api.restore(target,segment,'ordinary');
  assert.equal(reload.api.resolve(target,segment,'ordinary').name,'我的效率');
  reload.api.apply(target,null);
  assert.equal(reload.api.preferences(key).views.length,0);
});

test('no unavailable template is silently restored if a placement or DID window disappears',()=>{
  const store=new Map(),{ctx,api}=session(store);
  const scope=ctx.reportPlacementScope('acme',5,segment);
  api.apply(scope,api.presets[1]);
  api.adjustPlaces(scope,['feed']);
  const reload=session(store),updated={...segment,placements:['search']};
  const current=reload.ctx.reportPlacementScope('acme',5,updated);
  reload.api.restore(current,updated,'ordinary');
  assert.match(current.restoreNotice,/未恢复/);
  assert.equal(reload.api.resolve(current,updated,'ordinary'),null);
  assert.match(api.eligibility(api.presets[2],api.reportInfo(scope,segment)).reason,/未配置 DID/);
  const didStage={...segment,didWindows:[{experimentId:'',metric:'消耗',unit:'元',start:'2026-11-29',intervention:'2026-12-02',end:'2026-12-20',placements:['feed']}]};
  const info=api.reportInfo(scope,didStage);
  assert.match(info.didRange,/2026-11-29 至 2026-12-01 · 干预后 2026-12-03 至 2026-12-11/);
  assert.match(api.eligibility(api.presets[2],info).reason,/search/);
  assert.equal(api.eligibility({...api.presets[2],places:['feed']},info).reason,'');
});

test('report filters reject invalid or empty ranges and keep both DID phases',()=>{
  const {ctx}=session(),dates=vm.runInContext('reportDates',ctx);
  const b=dates.limits(segment,'ordinary');
  assert.deepEqual(plain(b),{start:'2026-11-29',through:'2026-12-11',blocked:[]});
  assert.ok(dates.inspect(b,b.through,b.start,[]).error);
  assert.ok(dates.inspect(b,b.start,b.start,[b.start]).error);
  const did={...b,cut:'2026-12-03',preEnd:'2026-12-01',blocked:['2026-12-03']};
  const data=dates.inspect(did,'2026-11-30','2026-12-06',['2026-11-30','2026-12-02','2026-12-03','2026-12-05']);
  assert.deepEqual(plain(data.period.excluded),['2026-11-30','2026-12-05']);
  assert.deepEqual([data.pre,data.post],[1,2]);
  assert.ok(dates.inspect(did,'2026-12-01',b.through,['2026-12-01']).error);
  assert.ok(dates.inspect(did,b.start,'2026-12-04',['2026-12-04']).error);
});
test('excluded outliers drop from workspace and external totals, scoped to segment and method, clearing restores the input',()=>{
  const {ctx,api}=session(),dates=vm.runInContext('reportDates',ctx);
  const days=['2026-12-01','2026-12-02','2026-12-03','2026-12-04'],spend=[500,50,9999,0];
  const group={placement:'feed',name:'实验',controlSid:'new-c',sid:'new-t',days:days.map((date,i)=>({date,values:[100,120,10,11,40,spend[i],3,4],updatedAt:'2026-12-12T02:00:00Z'}))};
  const row={...segment,metricGroups:[group],placements:['feed']},original=structuredClone(row);
  const snapshot={placement:'feed',arms:segment.experimentArms.map(a=>({...a,id:a.sid})),days:days.map((date,i)=>({date,status:'ready',
    control:{impressions:100,clicks:10,spend:40,deep:3},treatment:{impressions:120,clicks:11,spend:spend[i],deep:4}}))};
  const scope=ctx.reportPlacementScope('acme',5,row),period=dates.inspect(dates.limits(row,'ordinary'),days[1],days[3],[days[2]]).period;
  dates.set(scope,'ordinary',period);
  for(const other of [['acme',6,row],['acme',5,{...row,number:3}],['other',5,row]])
    assert.equal(dates.get(ctx.reportPlacementScope(...other),'ordinary'),undefined);
  assert.equal(dates.get(scope,'did'),undefined);
  const view=api.stageView(row,scope,'ordinary');
  assert.equal(ctx.groupDays(view,group).length,2);
  for(const run of [ctx.workspaceSegmentOverview(view),ctx.overviewFromSnapshot(view,snapshot)]){
    const p=run.overview.pairs[0];assert.deepEqual([p.n,p.a.spend,p.b.spend],[2,80,50]);
  }
  dates.clear(scope,'ordinary');
  assert.equal(ctx.workspaceSegmentOverview(api.stageView(row,scope,'ordinary')).overview.pairs[0].b.spend,10549);
  assert.deepEqual(row,original);
});

test('DID filters preserve a confirmed earlier baseline, trim both phases and keep the original window',()=>{
  const {ctx,api}=session(),dates=vm.runInContext('reportDates',ctx);
  const w={start:'2026-12-01',intervention:'2026-12-05',end:'2026-12-10',metric:'消耗',unit:'元',experimentId:'',baselineScope:'same-sids'};
  const days=Array.from({length:10},(_,i)=>({date:ctx.revDay(w.start,i),values:[100,120,10,11,10,[3,7].includes(i)?900:i<4?20:30,3,4],updatedAt:'2026-12-12T14:00:00Z'}));
  const group={placement:'feed',name:'实验',controlSid:'new-c',sid:'new-t',days};
  const row={...segment,number:1,start:w.intervention,expStart:'2026-12-06',placements:['feed'],didWindows:[w],metricGroups:[group]};
  const scope=ctx.reportPlacementScope('acme',5,row),b=dates.limits(row,'did');
  assert.equal(b.start,w.start);
  const period=dates.inspect(b,'2026-12-02','2026-12-09',['2026-12-04','2026-12-08']).period;
  dates.set(scope,'did',period);
  const view=api.stageView(row,scope,'did'),pair=ctx.workspaceSegmentOverview(view).overview.didPairs[0];
  assert.deepEqual([pair.pre,pair.post,pair.values.cost.effect],[2,3,10]);
  const estimate=ctx.didEstimate(view,w,'2026-12-11');
  assert.deepEqual([estimate.pre.count,estimate.post.count,estimate.effect],[2,3,10]);
  assert.equal(view.didWindows[0],w);
  assert.equal(row.metricGroups[0].days.length,10);
  api.bypass(scope,{method:'did',period,places:['feed']});
  assert.equal(dates.get(scope,'did'),period);
  api.bypass(scope);assert.equal(dates.get(scope,'did'),undefined);
});
