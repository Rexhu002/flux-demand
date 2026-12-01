import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';

function page(){
  const handlers=[];
  const ctx=vm.createContext({document:{addEventListener:(name,fn)=>{if(name==='submit')handlers.push(fn);},querySelectorAll:()=>[]},
    window:{addEventListener(){}},reportToday:()=>'2026-11-30',esc:s=>String(s??''),URL,toast(){}});
  for(const name of ['segments','did','experiments','revenue','group-report','monitor-diagnostics','manual-tracking']){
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
  assert.match(ctx.manualTrackingPanel(row,s),/清除手动日期/);
  const next=ctx.switchSegment(row,{sid:'C',original:'B',start:date(30),reason:'换组',expEnd:''},'2026-11-30T12:00:00Z',date(30));
  assert.equal(next.manualWindow,null);
  assert.deepEqual(next.segmentHistory[0].manualWindow,w);
  assert.doesNotMatch(ctx.manualTrackingPanel(next,next.segmentHistory[0]),/<form/);
  assert.equal(ctx.manualPeriodDays({...s,number:2},source,w.baseStart,w.baseEnd,true).length,0);
});
test('manual editor persists and clears only the manual window through SQLite; rejects overlap and impossible dates',async()=>{
  const db=openDatabase(':memory:'),{ctx,submit}=page();
  try{
    const patch=async(revision,v)=>workspaceApi(new Request('http://local/api/workspace',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revision,changes:[{c:'demands',k:String(v.id),v}]})}),db);
    const stored=async()=>(await (await workspaceApi(new Request('http://local/api/workspace'),db)).json()).records.demands[0];
    const original=demand();assert.equal((await patch(0,original)).status,200);
    let revision=1;ctx.rows=[original];ctx.save=async next=>{
      const res=await patch(revision,next[0]);assert.equal(res.status,200,await res.text());revision++;ctx.rows=[await stored()];return true;
    };
    const error={},elements=Object.fromEntries(Object.entries(w).map(([k,value])=>[k,{value}]));
    const form={matches:()=>true,dataset:{trackingRow:'19',run:'1'},elements,querySelector:()=>error,querySelectorAll:()=>[]};
    await submit({target:form,preventDefault(){}});
    const saved=await stored();
    assert.deepEqual(saved.manualWindow,w);
    for(const k of ['expEnd','launchDate','sidStart','metricGroups','didWindows'])assert.deepEqual(saved[k],original[k]);
    elements.abStart.value=w.baseEnd;
    await submit({target:form,preventDefault(){}});
    assert.match(error.textContent,/重叠/);
    assert.equal((await patch(revision,{...saved,manualWindow:{...w,baseStart:'2026-02-30'}})).status,400);
    await submit({target:form,submitter:{name:'clear'},preventDefault(){}});
    const cleared=await stored();assert.equal(cleared.manualWindow,null);
    assert.deepEqual(cleared.metricGroups,original.metricGroups);assert.deepEqual(cleared.didWindows,original.didWindows);
  }finally{db.close();}
});
