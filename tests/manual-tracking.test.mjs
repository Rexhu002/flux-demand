import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';

function page(){
  const handlers=[];
  const ctx=vm.createContext({document:{addEventListener:(name,fn)=>{if(name==='submit')handlers.push(fn);},querySelectorAll:()=>[]},
    window:{addEventListener(){}},reportToday:()=>'2026-11-30',esc:s=>String(s??''),URL,crypto,icon:()=>'×',toast(){}});
  for(const name of ['experiment-core','segment-model','segments','did','experiments','revenue','group-report','monitor-diagnostics','manual-tracking']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
  }
  return {ctx,submit:handlers.at(-1)};
}
const date=d=>'2026-11-'+d;
const w={baseStart:date(20),baseEnd:date(22),abStart:date(23),abEnd:date(30)};
function demand(){
  const group={name:'新版排序',sid:'B',controlSid:'A',change:'新排序',screenshot:'',note:'',share:20,controlShare:20,custom:false,
    days:[20,21,22,23,24,25,26,27,30].map(n=>({date:date(n),updatedAt:n===24?date(n)+'T10:00:00+08:00':'2026-12-01T12:00:00+08:00',
      values:[100,120,20,21,1000,n<23?1100:1200,3,4]}))};
  return {id:19,title:'实验',owner:'产品',state:'实验中',priority:'P1 高',cat:'流量策略',updated:date(28),created:date(20),logs:[],
    sid:'B',sidStart:date(22),launchDate:date(22),expEnd:date(25),experimentId:'E',primaryMetric:'消耗',unit:'元',
    partitionDelays:[{dt:date(26),sid:'B'}],metricGroups:[group],didWindows:[{experimentId:'E',metric:'消耗',unit:'元',start:date(23),intervention:date(25),end:date(29)}]};
}
test('manual windows use paired full days; ordinary observation end and DID intervention stay independent',()=>{
  const {ctx}=page(),row=demand(),g=row.metricGroups[0],auto=ctx.groupDays(row,g).map(d=>d.date).join();
  const did=ctx.didEstimate(row,row.didWindows[0],date(29));
  row.manualWindow=w;
  const s=ctx.activeSegment(row),source=ctx.manualSources(s)[0];
  const base=ctx.manualPeriodDays(s,source,w.baseStart,w.baseEnd,true),ab=ctx.manualPeriodDays(s,source,w.abStart,w.abEnd,false);
  assert.equal(base.map(d=>d.date).join(),[date(20),date(21)].join());
  assert.equal(ab.map(d=>d.date).join(),[date(23),date(25),date(27)].join());
  assert.equal(ctx.manualMetrics(source,base)[0].change,10);
  assert.equal(ctx.manualMetrics(source,ab)[0].change,20);
  assert.equal(ctx.groupDays(row,g).map(d=>d.date).join(),auto);
  assert.deepEqual(ctx.didEstimate(row,row.didWindows[0],date(29)),did);
  assert.match(ctx.manualResults(s),/CPA/);
  assert.match(ctx.manualTrackingButton(row,s),/data-manual-open/);
  assert.match(ctx.segmentOptions(row,1),/历史自定义对照/);
  const next=ctx.switchSegment(row,{sid:'C',original:'B',start:date(30),reason:'换组',expEnd:''},'2026-11-30T12:00:00Z',date(30));
  assert.equal(next.manualWindow,null);
  assert.deepEqual(next.segmentHistory[0].manualWindow,w);
  assert.doesNotMatch(ctx.manualDialogBody(next,next.segmentHistory[0],ctx.manualRecords(next.segmentHistory[0])[0]),/<form/);
  assert.equal(ctx.manualPeriodDays({...s,number:2},source,w.baseStart,w.baseEnd,true).length,0);
});
test('manual modal appends named SID queries through SQLite and rejects overlap and impossible dates',async()=>{
  const db=openDatabase(':memory:'),{ctx,submit}=page();
  try{
    const patch=async(revision,v)=>workspaceApi(new Request('http://local/api/workspace',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision,changes:[{c:'demands',k:String(v.id),v}]})}),db);
    const stored=async()=>(await (await workspaceApi(new Request('http://local/api/workspace'),db)).json()).records.demands[0];
    const original=demand();assert.equal((await patch(0,original)).status,200);
    let revision=1;ctx.rows=[original];ctx.save=async next=>{
      const res=await patch(revision,next[0]);assert.equal(res.status,200,await res.text());revision++;ctx.rows=[await stored()];return true;
    };
    const error={},elements=Object.fromEntries(Object.entries(w).map(([k,value])=>[k,{value}]));
    Object.assign(elements,{controlSids:{value:'A'},treatmentSids:{value:'B'},name:{value:'首次观察'}});
    elements.mergePlacements={checked:false};
    const arm={querySelector:selector=>selector==='[data-treatment-name]'?{value:'排序组'}:selector==='[data-treatment-sids]'?elements.treatmentSids:{checked:false}};
    const picker={querySelectorAll:()=>[]};
    const form={id:'manual-observation-form',dataset:{trackingRow:'19',run:'1'},elements,querySelector:sel=>sel==='.exp-error'?error:picker,querySelectorAll:()=>[arm]};
    await submit({target:form,preventDefault(){}});
    const saved=await stored();
    assert.equal(saved.manualObservations.length,1);
    assert.equal(saved.manualObservations[0].name,'首次观察');
    assert.deepEqual(saved.manualObservations[0].controlSids,['A']);
    for(const k of ['expEnd','launchDate','sidStart','metricGroups','didWindows'])assert.deepEqual(saved[k],original[k]);
    elements.abStart.value=w.baseEnd;
    await submit({target:form,preventDefault(){}});
    assert.match(error.textContent,/重叠/);
    assert.equal((await patch(revision,{...saved,manualWindow:{...w,baseStart:'2026-02-30'}})).status,400);
    elements.abStart.value=w.abStart;elements.controlSids.value='B';elements.treatmentSids.value='A';
    await submit({target:form,preventDefault(){}});
    const second=await stored();
    assert.deepEqual(second.manualObservations[0],saved.manualObservations[0]);
    assert.deepEqual(second.manualObservations[1].controlSids,['B']);
    assert.notEqual(second.manualObservations[0].id,second.manualObservations[1].id);
    assert.deepEqual(second.metricGroups,original.metricGroups);assert.deepEqual(second.didWindows,original.didWindows);
    assert.match(ctx.segmentOptions(second,1),new RegExp(second.manualObservations[1].id));
    elements.abStart.value=date(24);
    ctx.chooseExperimentStart=async(sid,start,launch,manual)=>{
      assert.equal(sid,date(22));assert.equal(start,date(24));assert.equal(manual,true);return 'cancel';
    };
    await submit({target:form,preventDefault(){}});assert.equal((await stored()).manualObservations.length,2);
    ctx.chooseExperimentStart=async()=>'follow';
    await submit({target:form,preventDefault(){}});
    const corrected=await stored();
    assert.equal(corrected.manualObservations.at(-1).abStart,date(23));
    assert.equal(corrected.expStart,original.expStart);assert.equal(corrected.sidStart,original.sidStart);
    elements.controlSids.value='A';await submit({target:form,preventDefault(){}});assert.match(error.textContent,/一次/);
  }finally{db.close();}
});

test('SID queries regroup sides, count shared controls once, isolate placements and withhold incomplete or aggregate-only facts',()=>{
  const {ctx}=page(),row=demand(),original=row.metricGroups[0];
  const copy={...original,sid:'C',days:original.days.map(d=>({...d,values:d.values.map((v,i)=>i%2?v*2:v)}))};
  row.metricGroups.push(copy);
  const read=(a,b)=>ctx.manualSidSources(ctx.activeSegment(row),{controlSids:a,treatmentSids:b});
  const one=read(['A'],['B','C'])[0].days[0];
  assert.equal(one.values[4],1000);assert.equal(one.values[5],3300);
  assert.equal(read(['C'],['B'])[0].days[0].values[4],2200);
  copy.placement='侧栏';assert.equal(read(['A'],['B','C']).length,0);
  original.sid='B1,B2';assert.equal(read(['A'],['B1']).length,0);
  assert.equal(read(['A'],['B1','B2'])[0].days[0].values[5],1100);
  row.sidDaily=[{date:date(20),sid:'B1',placement:'',impressions:5,clicks:2,spend:260,deep:1,assigned:10,updatedAt:'2026-11-21T12:00:00+08:00'}];
  assert.equal(read(['A'],['B1'])[0].days[0].values[5],260);
});

test('Hive rehearsal restores saved observations only to the same demand and SID segment',()=>{
  const {ctx}=page(),row=demand(),stage=ctx.activeSegment(row);
  ctx.companyId='demo';
  const record={...w,id:'test-id',name:'留存记录',controlSids:['A'],treatmentSids:['B']};
  const key=ctx.demoObservationKey(row,stage)+record.id;
  ctx.localStorage={length:1,key:()=>key,getItem:()=>JSON.stringify(record)};
  const other={...row,id:row.id+1},different={...row,sid:'new'};
  ctx.restoreDemoObservations([row,other,different]);
  assert.equal(row.manualObservations[0].name,'留存记录');
  assert.equal(other.manualObservations,undefined);assert.equal(different.manualObservations,undefined);
});

test('multi-SID named groups can share a control, merge selected arms and combine only complete matched placements',()=>{
  const {ctx}=page(),row=demand();
  row.metricGroups=[];row.sidDaily=[];
  for(const [n,p,f] of [[23,'信息流',1],[23,'详情页',2],[24,'信息流',1],[24,'详情页',2]]){
    for(const [sid,spend] of [['A1',40],['A2',60],['B1',55],['B2',65],['C1',70],['C2',80]]){
      if(n===24&&p==='详情页'&&sid==='C2')continue;
      row.sidDaily.push({date:date(n),placement:p,sid,impressions:100*f,clicks:10*f,deep:2*f,spend:spend*f,assigned:50*f,updatedAt:'2026-11-26T00:00:00+08:00'});
    }
  }
  const stage=ctx.activeSegment(row),groups=[{name:'策略乙',sids:['B1','B2'],merge:true},{name:'策略丙',sids:['C1','C2'],merge:true}];
  const record={...w,placements:['信息流','详情页'],mergePlacements:true,controlSids:['A1','A2'],treatmentGroups:groups};
  assert.equal(ctx.observationError(record),'');
  const sources=ctx.manualSidSources(stage,{controlSids:record.controlSids,treatmentSids:groups.flatMap(g=>g.sids),treatmentParts:groups.map(g=>g.sids)});
  const merged=ctx.mergePlacementSources(sources,record.placements);
  assert.equal(merged[0].days.length,1);assert.equal(merged[0].days[0].date,date(23));
  assert.equal(merged[0].days[0].values[4],300);assert.equal(merged[0].days[0].values[5],810);
  assert.deepEqual(Array.from(merged[0].days[0].traffic),[300,600]);
  const html=ctx.manualResults(stage,record);
  assert.match(html,/策略乙/);assert.match(html,/实验组合计 · 策略乙、策略丙/);assert.match(html,/版位合计 · 信息流、详情页/);
  assert.match(ctx.observationError({...record,treatmentGroups:[groups[0],{...groups[1],sids:['A2']}]}),/一次/);
  assert.match(ctx.manualResults(stage,{...record,placements:['信息流'],mergePlacements:false}),/信息流/);
  assert.doesNotMatch(ctx.manualResults(stage,{...record,placements:['信息流'],mergePlacements:false}),/详情页/);
  const history=ctx.switchSegment({...row,manualObservations:[{...record,id:'obs',name:'两版位'}],placements:record.placements,trackingPlacements:['信息流']},
    {sid:'NEW',original:'B',start:date(30),reason:'调整流量',expEnd:''},'2026-11-30T12:00:00Z',date(30)).segmentHistory[0];
  assert.equal(history.manualObservations[0].treatmentGroups.length,2);assert.deepEqual(history.trackingPlacements,['信息流']);
});

test('merged placements use complete actual traffic and show the basis of partial or estimated comparisons',()=>{
  const {ctx}=page();
  const placements=['信息流','详情页'];
  const sample=(n,traffic)=>({date:date(n),updatedAt:'2026-11-28T01:00:00+08:00',
    values:[400,100,40,10,400,100,4,1],...(traffic?{traffic}:{})});
  const groups=placements.map(placement=>({name:'排序',placement,sid:'B',controlSid:'A',share:50,controlShare:50,
    days:[sample(23,[400,100]),sample(24,[400,100])]}));
  const row={...demand(),metricGroups:groups,trackingPlacements:placements,mergeTrackingPlacements:true};
  const stage=ctx.activeSegment(row);
  const record={...w,placements,mergePlacements:true,controlSids:['A'],treatmentGroups:[{name:'排序',sids:['B']}]};
  const result=()=>{
    const sources=ctx.manualSidSources(stage,{controlSids:['A'],treatmentSids:['B']});
    const [merged]=ctx.mergePlacementSources(sources,placements);
    return ctx.periodMetrics(merged.group,merged.days);
  };
  assert.deepEqual(Array.from(result().traffic),[1600,400]);
  assert.equal(result().metrics.cost.change,0);
  assert.match(ctx.automaticPlacementTotals(stage),/按各版位实际入组量之和折算/);
  assert.match(ctx.manualResults(stage,record),/A\/B 期：按各版位实际入组量之和折算/);

  delete groups[1].days[1].traffic;
  assert.equal(result().metrics.cost.change,null);
  assert.equal(result().metrics.ctr.change,0);
  assert.match(ctx.automaticPlacementTotals(stage),/仅覆盖部分版位或日期/);
  delete groups[0].days[1].traffic;
  assert.equal(result().metrics.cost.change,null);
  for(const group of groups)delete group.days[0].traffic;
  assert.equal(result().metrics.cost.change,-75);
  assert.match(ctx.manualResults(stage,record),/按各版位一致的计划分流比例估算/);
  groups[1].share=20;
  assert.equal(result().metrics.cost.change,null);
  assert.match(result().basis,/缺少各版位一致且有效的计划分流比例/);
  for(const group of groups)for(const day of group.days)day.traffic=[400,0];
  assert.equal(result().metrics.cost.change,null);
  assert.match(result().basis,/实际入组量为零/);
});

test('workspace persists multiple placements and named arms, rejects duplicate SID assignments and placements atomically',async()=>{
  const db=openDatabase(':memory:');
  try{
    const obs={...w,id:'12345678-1234-4234-a123-123456789012',savedAt:'2026-11-30T12:00:00Z',name:'组合',
      placements:['信息流','详情页'],mergePlacements:true,controlSids:['A1','A2'],treatmentGroups:[{name:'乙',sids:['B1','B2'],merge:true},{name:'丙',sids:['C1','C2'],merge:true}]};
    const row={...demand(),placements:obs.placements,trackingPlacements:obs.placements,mergeTrackingPlacements:true,manualObservations:[obs]};
    const post=(rev,v)=>workspaceApi(new Request('http://local/api/workspace',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision:rev,changes:[{c:'demands',k:String(v.id),v}]})}),db);
    assert.equal((await post(0,row)).status,200);
    assert.equal((await post(1,{...row,placements:['详情页','详情页']})).status,400);
    assert.equal((await post(1,{...row,manualObservations:[{...obs,treatmentGroups:[obs.treatmentGroups[0],{name:'丙',sids:['B2']}]}]})).status,400);
    const saved=await (await workspaceApi(new Request('http://local/api/workspace'),db)).json();
    assert.equal(saved.revision,1);assert.deepEqual(saved.records.demands[0].manualObservations,[obs]);
  }finally{db.close();}
});
