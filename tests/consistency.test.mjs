import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {experiment,day} from './review-fixture.mjs';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {hiveBoardApi} from '../server/hive-board.mjs';

function browser(files,env={}){
  const c=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},esc:String,...env});
  for(const file of files)vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),c,{filename:file});
  return c;
}

test('DID references preserve the affected arm, placement and dated inputs without spreading the warning to another comparison',()=>{
  const c=browser(['experiment-core','revenue','did','segment-model','segments','group-report','experiments',
    'report-dates','report-review','experiment-summary','segment-overview','report-reference'],{reportToday:()=>'2026-12-12'});
  const dates=vm.runInContext('reportDates',c);
  const stage=experiment({arms:3,places:['卡片','推荐']});
  for(const d of stage.sidDaily){
    d.assignmentUnit='user';
    d.assigned=d.sid.endsWith('0')?4000:3000;
  }
  const flagged=structuredClone(stage);
  flagged.sidDaily.find(d=>d.sid.endsWith('2')&&d.date===day(6)&&d.placement==='卡片').assigned=15000;
  const period={range:'filter',start:day(1),through:day(7),excluded:[day(6)]};
  const view=(row,places)=>dates.project(c.workspacePlacementStage(row,{options:row.placements,selected:places}),period,'did');
  const combined=view(flagged,flagged.placements);
  const snapshot=c.workspaceSegmentOverview(combined);
  const lines=c.didOverviewLines(snapshot,{analysisMetric:'cost',windowSpec:c.currentDidWindow(combined)});
  assert.doesNotMatch(lines[1],/疑似分流异常/);
  assert.match(lines[2],/实验 2.*干预前 3 天 \/ 后 2 天.*DID 不折算.*疑似分流异常.*卡片/);
  assert.doesNotMatch(lines[2],/推荐|按入组量|计划估算/);
  const quote=(row,place)=>{
    const single=view(row,[place]),w=c.currentDidWindow(single);
    const observation=c.didSources(single,w).find(o=>o.group.sid.endsWith('2')).key;
    const {lines,facts}=c.workspaceDidQuote(single,row.id,w,observation);
    return {lines:[...lines],didFacts:facts,observation};
  };
  const ref=quote(stage,'卡片'), prior=structuredClone(ref);
  assert.doesNotMatch(ref.lines.at(-1),/疑似分流异常/);
  assert.match(quote(flagged,'卡片').lines.at(-1),/疑似分流异常.*卡片/);
  assert.deepEqual(quote(stage,'推荐'),quote(flagged,'推荐'));
  assert.equal(c.workspaceDidChanged(ref,view(flagged,['卡片']),stage.id),true);
  assert.equal(c.workspaceDidChanged(quote(flagged,'卡片'),view(flagged,['卡片']),stage.id),false);
  assert.deepEqual(ref,prior);
});

test('workspace overview, detail, citations and freshness agree when an arm misses a day, including a true zero',()=>{
  const c=browser(['experiment-core','group-report','experiments','did','segment-overview','report-reference','experiment-summary'],{
    knownArms:r=>r.experimentArms,trackPlacements:()=>['feed'],reportToday:()=>'2026-12-12',
    revDay:(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10)
  });
  const w={experimentId:'T',metric:'消耗',unit:'元',start:'2026-12-08',intervention:'2026-12-09',end:'2026-12-11'};
  const obs=(date,x,y)=>({date:'2026-12-'+date,values:[500,500,15,15,x,y,2,2],updatedAt:'2026-12-12T06:00:00Z'});
  const group=(sid,days)=>({name:sid,sid,controlSid:'A',placement:'feed',days});
  const a={id:11,number:2,experimentId:'T',sidStart:'2026-12-07',placements:['feed'],didWindows:[w],
    experimentArms:['A','B','C'].map((sid,i)=>({sid,name:sid,role:i?'treatment':'control'})),
    metricGroups:[group('B',[obs('08',861,911),obs(10,863,913),obs(11,864,0)]),group('C',[obs('08',861,461),obs(10,863,463)])]};
  const key=c.didSources(a,w)[0].key;
  function check(row,count,effect){
    const overview=c.workspaceSegmentOverview(row).overview;
    const d=c.didEstimate(row,{...w,observationSource:key},'2026-12-12');
    const pair=overview.didPairs.find(p=>p.treatment==='B');
    assert.equal(pair.post,count);assert.equal(d.post.count,count);
    assert.equal(pair.values.cost.effect,effect);assert.equal(d.effect,effect);
    return overview;
  }
  assert.deepEqual([...check(a,1,0).omittedDays],['2026-12-11']);
  const quote=c.workspaceDidQuote(a,a.id,w,key),ref={observation:key,didFacts:quote.facts,lines:quote.lines};
  assert.match(ref.lines[1],/DID 估计值 0 元/);
  assert.equal(c.workspaceDidChanged(ref,a,a.id),false);
  assert.equal(c.workspaceDidChanged({...ref,didFacts:undefined},a,a.id),false);
  assert.equal(c.workspaceDidChanged({...ref,lines:['仅调整文案']},a,a.id),false);
  assert.equal(c.workspaceDidChanged(ref,{...a,didWindows:[{...w,end:'2026-12-10'}]},a.id),true);
  const b=structuredClone(a);
  b.metricGroups[1].days.push(obs(11,864,460));
  check(b,2,-457);
  assert.equal(c.workspaceDidChanged(ref,b,b.id),true);
});

test('Hive reordered fields never populate a stale chart and explicit retry also invalidates the comparison',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const env={FLOWDESK_HIVE_CONNECTIONS:JSON.stringify({default:{url:'https://trino.test',catalog:'hive',schemas:['ads']}})};
  let reads=0;
  const send=body=>hiveBoardApi(new Request('https://test/api/hive-board',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),db,env,'default',async(_,o)=>{
    if(o.body.startsWith('SHOW'))return Response.json({data:[['dt','date'],['clicks','bigint'],['cost','double']]});
    reads++;
    return Response.json({data:[['2026-11-11',...(o.body.indexOf('"clicks"')<o.body.indexOf('"cost"')?[20,1,85,1]:[85,1,20,1])]]});
  });
  const def={name:'样例',table:'ads.daily',date:'dt',format:'iso',dimensions:[],metrics:[{field:'cost',agg:'sum'},{field:'clicks',agg:'sum'}]};
  const old=await (await send({...def,action:'create'})).json();
  const {id,revision}=old;
  const c=browser(['hive-fields','hive-board'],{companyId:'default',boardDatasets:{},boardDims:{},boardMeasures:{},demoMode:false,view:{nav:'其他'},fetch:(_,opts)=>send(JSON.parse(opts.body))});
  const period={start:'2026-11-11',end:'2026-11-11',days:1};
  async function read(){
    const state=c.hiveSource({dataset:id},period);
    for(let i=0;state.loading&&i<20;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(state.loading,false);
    return state;
  }
  c.hiveRegister(old);
  const initial=await read();
  assert.deepEqual(Object.values(c.hiveValues(c.boardDatasets[id],initial.records)),[85,20]);
  assert.equal(await read(),initial);assert.equal(reads,1);
  const updated=await (await send({...def,id,revision,action:'update',metrics:[...def.metrics].reverse()})).json();
  c.resetHiveReads();
  const stale=await read();
  assert.equal(stale.stale,true);assert.equal(stale.records.length,0);assert.equal(reads,1);
  c.hiveRegister(updated);
  const now=await read();
  const values=c.hiveValues(c.boardDatasets[id],now.records);
  assert.equal(values[id+'_'+old.keys.cost],85);assert.equal(values[id+'_'+old.keys.clicks],20);
  const r=await (await send({action:'read',id,revision:updated.revision,...period})).json();
  assert.throws(()=>c.orderedHiveRows(c.boardDatasets[id],{...r,metrics:['unknown','unknown']}),/字段已变更/);
});

test('work and reporting opt-in transport preserves every current and historical SID fact, legacy reads unchanged',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const daily=Array.from({length:36},(_,i)=>({sid:String(i%2),date:'2026-11-'+String(1+(i>>1)).padStart(2,'0'),spend:i%2?0:i/13,placement:'feed'}));
  const row={id:1,title:'测试',state:'实验中',sidDaily:daily,segmentHistory:[{number:1,sidDaily:daily},{number:2,sidDaily:[{sid:'older'}]}]};
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify(row))]);
  const get=async path=>(await workspaceApi(new Request('https://test/api/workspace?view='+path),db)).json();
  for(const mode of ['work','reporting']){
    const initial=await get(mode),wire=await get(mode+'&series=1');
    assert.equal(wire.seriesFormat,1);assert.ok(JSON.stringify(wire).length<JSON.stringify(initial).length);
    FlowHomeSeries.expandWorkspace(wire.records.demands);delete wire.seriesFormat;
    assert.deepEqual(JSON.parse(JSON.stringify(wire)),initial);
    assert.deepEqual(await get(mode),initial);
  }
});
