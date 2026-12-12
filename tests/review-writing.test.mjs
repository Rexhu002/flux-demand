import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function writingPage(file) {
  const handlers={},storage=new Map();
  const ctx=vm.createContext({
    companyId:'company-a',demoMode:false,workspaceState:{access:{preferenceOwner:'writer'}},
    rows:[{id:1,title:'联调',logs:[]}],view:{nav:'首页'},defaultExperimentScope:'全部',
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    document:{addEventListener:(type,fn)=>(handlers[type]??=[]).push(fn)},
    reportToday:()=>'2026-12-12',revDay:(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10),
    esc:String,dhead:()=>'',openDialog:html=>{ctx.html=html;},dialog:{open:true,close(){this.open=false;}},toast(){},
  });
  const run=src=>vm.runInContext(src,ctx);
  run(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'));
  const send=async(type,target)=>{for(const fn of handlers[type])await fn({target,preventDefault(){}});};
  return {ctx,run,send};
}

test('daily draft survives closing, failed save and reload in the same tab, scoped per account, company, date and demand',async()=>{
  const {ctx,run,send}=writingPage('demand-daily');
  const row=ctx.rows[0],date='2026-12-11',key=ctx.dailyDraftKey(row.id,date),base=JSON.stringify(ctx.savedProgress(row,date));
  const elements=[],status={},reset={};
  for(const name of Object.keys(JSON.parse(base))){
    elements[name]={value:''};elements.push(elements[name]);
  }
  const form={id:'daily-progress-form',dataset:{row:'1',date,key,base,current:base},elements,isConnected:true,
    querySelector:s=>s.includes('status')?status:reset};
  elements.progress.value='确认首日数据';
  await send('input',{form});
  run('dailyScratch.clear()');
  ctx.openProgressEditor(row,date);
  assert.match(ctx.html,/确认首日数据/);
  assert.match(ctx.html,/已恢复/);
  assert.notEqual(key,ctx.dailyDraftKey(2,date));
  assert.notEqual(key,ctx.dailyDraftKey(1,'2026-12-12'));
  ctx.companyId='other';assert.notEqual(key,ctx.dailyDraftKey(1,date));ctx.companyId='company-a';
  ctx.workspaceState.access.preferenceOwner='other';assert.notEqual(key,ctx.dailyDraftKey(1,date));ctx.workspaceState.access.preferenceOwner='writer';
  ctx.save=async()=>false;
  await send('submit',form);
  assert.equal(ctx.readDailyDraft(key).fields.progress,'确认首日数据');
  assert.equal(elements.progress.disabled,false);
  assert.match(status.textContent,/未保存/);
  row.dailyProgress=[{date,progress:'同事补录'}];
  await send('submit',form);
  assert.match(ctx.html,/同事补录/);assert.match(ctx.html,/确认首日数据/);
  form.dataset.current=JSON.stringify(ctx.savedProgress(row,date));
  ctx.confirm=()=>false;
  ctx.save=async next=>{ctx.rows=next;return true;};
  await send('submit',form);
  assert.equal(ctx.rows[0].dailyProgress[0].progress,'同事补录');
  ctx.confirm=()=>true;
  await send('submit',form);
  assert.equal(ctx.rows[0].dailyProgress[0].progress,'确认首日数据');
  assert.equal(ctx.readDailyDraft(key),null);
  assert.equal(ctx.dialog.open,false);
});

test('weekly date edits retain the visible cutoff on invalid input and ignore stale cutoffs from other weeks',async()=>{
  const {ctx,run,send}=writingPage('reports');
  run("Object.assign(workReportView,{mode:'week',date:'2026-12-12',weekCutoff:'2026-12-09'})");
  const input={id:'report-date',value:'',validity:{valid:false}};
  await send('change',input);
  assert.equal(input.value,'2026-12-12');
  assert.equal(ctx.currentWorkPeriod().through,'2026-12-09');
  run("workReportView.weekCutoff='2026-11-26'");
  const period=ctx.currentWorkPeriod();
  assert.equal(period.days,6);assert.equal(period.through,'2026-12-12');
});

test('weekly save acknowledgement retains edits typed after a rerender during a pending save',()=>{
  const {ctx}=writingPage('reports');
  const before={base:'null',fields:{judgment:'第一版'}},after={base:'null',fields:{judgment:'补记'}};
  ctx.writeWeekScratch('draft',after);
  ctx.finishWeekSave('draft',before,before.fields);
  const next=ctx.readWeekScratch('draft');
  assert.equal(next.fields.judgment,'补记');assert.equal(next.base,JSON.stringify(before.fields));
  ctx.finishWeekSave('draft',next,next.fields);
  assert.equal(ctx.readWeekScratch('draft'),null);
});

test('a private demand link explains its exclusion instead of offering to publish daily progress',()=>{
  const {ctx,run}=writingPage('reports');
  ctx.rows[0].visibility='private';
  run("reportReader.demand='1'");
  const content=ctx.chapterBody({items:[]});
  assert.match(content,/仅自己可见/);
  assert.doesNotMatch(content,/data-progress-edit|联调/);
});

test('standup shows both the daily progress and its next step, without repeating duplicate edit logs',()=>{
  const {ctx}=writingPage('standup-store');
  Object.assign(ctx,{activeSegment:r=>r,standupCurrentGroups:()=>[],completeSpendDays:()=>[]});
  const date='2026-12-12',log={at:date+'T00:10:00Z',text:'填写需求日报 '+date};
  const row={logs:[log,log],dailyProgress:[{date,progress:'联调通过',decision:'下周验收'}]};
  assert.deepEqual([...ctx.standupChanges(row,[],0,Date.parse(log.at),date)],['联调通过','下周验收']);
});
