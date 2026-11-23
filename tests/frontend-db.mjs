import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';
const db=openDatabase(':memory:'), legacy=new Map();
const elements=new Map();
function element(selector){
  if(!elements.has(selector))elements.set(selector,{innerHTML:'',textContent:'',dataset:{},focus(){},getBoundingClientRect(){return {bottom:80}},addEventListener(){},querySelector:element,querySelectorAll(){return []},classList:{toggle(){},add(){},remove(){}}});
  return elements.get(selector);
}
const ctx=vm.createContext({fetch:(_url,options)=>workspaceApi(new Request('http://workspace/api/workspace',options),db),
  document:{addEventListener(){},querySelector:element,querySelectorAll(){return []}},
  window:{addEventListener(){}},localStorage:{getItem:k=>legacy.get(k)||null},
  Intl,URL,Blob,setTimeout(){},clearTimeout(){},alert(message){throw Error(message);},assert});
const read=name=>readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
for(const [,name] of read('index.html').matchAll(/<script defer src="([^"]+)"/g))vm.runInContext(read(name),ctx,{filename:name});
await new Promise(resolve=>setImmediate(resolve));
await vm.runInContext(`(async()=>{
  assert.ok(workspaceState);assert.equal(rows.length,0);assert.equal($('#app').hidden,false);
  const original=seed();await mergeBackup({demands:original,revenue:[],tools:[]});
  assert.equal(rows.length,original.length);
  const edited={...rows[0],state:'已结束'};
  assert.ok(await save(rows.map(row=>row.id===edited.id?edited:row)));
  const again=await workspaceRequest();assert.equal(again.records.demands.find(r=>r.id===edited.id).state,'已结束');
  view.nav='需求工作台';render();
  assert.ok($('#results').innerHTML.includes('data-resize-column="experiment"'));
  assert.ok($('#results').innerHTML.includes('data-daily-add='));
  view.experiment='已关联实验';draw();
  assert.ok(overviewRows().every(hasLinkedExperiment));
  const source=rows.find(r=>r.dailyMeasurements?.length);
  assert.ok(source);assert.ok(poolExperimentCell(source).includes('data-experiment-link'));
  assert.ok(poolBoardExperiment(source).includes('实验数据'));
  const testDay=revDay(reportToday(),-1), launch=revDay(testDay,-1), now=new Date().toISOString();
  const g={name:'验证组',custom:false,days:[{date:testDay,values:[100,100,10,20,10,12,1,2],updatedAt:now}]};
  const groupOnly={id:25,launchDate:launch,metricGroups:[g],state:'开发中'};
  assert.ok(poolExperimentCell(groupOnly).includes('消耗 +20%'));
  assert.ok(workflowDetail(groupOnly).includes('验证组 · 分组指标'));
  assert.ok(poolExperimentSummary({...groupOnly,sidStart:testDay}).label.includes('等待完整日'));
  view.experiment='';view.layout='gantt';draw();assert.ok($('#results').innerHTML.includes('gscroll'));
  assert.ok(await save(rows.map((r,i)=>i<2?{...r,state:'实验中'}:r)));
  view.nav='实验数据';render();const directory=$('#experiments').innerHTML;
  assert.ok(directory.includes('aria-labelledby="exp-directory-title"'));
  assert.ok(directory.includes('id="exp-picker"'));
  const other=trackedExperiments().find(r=>r.id!==selectedExperiment);assert.ok(other);
  viewingSegment={id:selectedExperiment,number:1};chooseExperiment(other.id);
  assert.equal(selectedExperiment,other.id);assert.equal(viewingSegment,null);
  assert.equal($('#exp-picker').value,String(other.id));
  assert.ok($('#exp-content').innerHTML.includes(esc(other.title)));
  assert.equal($('#experiments').innerHTML,directory);
  experimentScope='实验中';renderExperiments();
  assert.equal(selectedExperiment,trackedExperiments().find(r=>r.state==='实验中'&&r.id===other.id)?.id??trackedExperiments().find(r=>r.state==='实验中')?.id??null);
  const date=reportToday(),values={progress:'观察中',plan:'方案甲',design:'对照比较',decision:'复核'};
  assert.ok(await save(rows.map(r=>r.id===other.id?writeDailyProgress(r,date,values,new Date().toISOString()):r)));
  const saved=await workspaceRequest();assert.equal(saved.records.demands.find(r=>r.id===other.id).dailyProgress[0].plan,'方案甲');
  view.nav='工作报告';generateWorkDraft(currentWorkPeriod());render();
  assert.ok($('#work-reports').innerHTML.includes('方案甲'));assert.ok($('#work-reports').innerHTML.includes('data-progress-edit='));
  view.nav='常用工具箱';render();assert.ok($('#toolbox').innerHTML.includes('db-export'));
  const record={date:'2026-11-20',scene:'直播',revenue:137,opportunities:50,filled:42,impressions:37};
  await importRevenue({schemaVersion:1,currency:'CNY',timezone:'Asia/Shanghai',records:[record]});
  assert.equal(revenueSource().records[0].revenue,137);
  assert.equal(revenueSource().demo,false);
})()`,ctx);
db.close();console.log('PASS app startup, database migration, demand editing, Gantt, toolbox and revenue import');
