import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';

const read = name => readFileSync(new URL('../dist/'+name,import.meta.url),'utf8');
const noop = () => {};
const currentDay = '2025-04-17';
const now = Date.parse(currentDay+'T11:00:00+08:00');
class ReportClock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
const legacy = {
  id:'legacy-report',mode:'day',start:'2025-04-14',end:'2025-04-14',scope:'实验中',
  markdown:'# 上线前的旧日报\n\n以前保存的内容仍可读取。',savedAt:'2025-04-15T00:00:00Z',
};

async function newDb(t) {
  const db=openDatabase(':memory:');
  t.after(()=>db.close());
  const changes=[{c:'reportHistory',k:legacy.id,v:legacy}];
  for(const [date,revenue] of [[currentDay,168],['2025-04-16',120],['2025-04-10',84]]) {
    const row={date,scene:'导航',revenue,opportunities:100,filled:80,impressions:60};
    changes.push({c:'revenue',k:JSON.stringify([date,row.scene]),v:row});
  }
  const response=await workspaceApi(new Request('http://local/api/workspace',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,changes}),
  }),db);
  assert.equal(response.status,200,await response.text());
  return db;
}

async function eventually(check) {
  const deadline=Date.now()+2500;
  do {
    const result=check();
    if(result)return result;
    await new Promise(resolve=>setTimeout(resolve,10));
  } while(Date.now()<deadline);
  assert.fail('Timed out waiting for the report to be rendered or archived');
}

async function openReports(db, rejectAppend=()=>false) {
  const nodes=new Map(),handlers=new Map();
  function element(selector) {
    if(selector.includes('[open]')||selector.includes('[data-saving='))return null;
    if(!nodes.has(selector))nodes.set(selector,{
      innerHTML:'',textContent:'',dataset:{},value:'',validity:{valid:true},
      classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
      querySelector:element,querySelectorAll:()=>[],addEventListener:noop,setAttribute:noop,removeAttribute:noop,focus:noop,contains:()=>false,
    });
    return nodes.get(selector);
  }
  const document={
    body:element('body'),querySelector:element,querySelectorAll:()=>[],getElementById:id=>element('#'+id),
    addEventListener(type,fn) {
      if(!handlers.has(type))handlers.set(type,[]);
      handlers.get(type).push(fn);
    },
  };
  const location=new URL('http://local/#reports');
  const ctx=vm.createContext({
    window:{location,addEventListener:noop,matchMedia:()=>({matches:false,addEventListener:noop})},
    document,localStorage:{getItem:()=>null,setItem:noop},crypto,Intl,URL,URLSearchParams,TextEncoder,Blob,Date:ReportClock,
    // Real short timers allow asynchronous archiving; the fake clock never advances to tomorrow's reminder.
    setTimeout:(fn,delay)=>delay<2000?setTimeout(fn,delay):null,clearTimeout,
    fetch:async (path,options)=>{
      if(path==='/workspace.md')return new Response(read('workspace.md'));
      if(options?.body&&JSON.parse(options.body).appendReport&&rejectAppend())return Response.json({error:'临时不可用'},{status:503});
      return workspaceApi(new Request(new URL(path,location),options),db,read('workspace.md'));
    },
  });
  const evaluate=source=>vm.runInContext(source,ctx);
  for(const [,file] of read('index.html').matchAll(/<script defer src="([^"]+)"/g))vm.runInContext(read(file),ctx,{filename:file});
  const html=()=>element('#work-reports').innerHTML;
  await eventually(()=>html()||element('#db-message').textContent);
  assert.equal(element('#db-message').textContent,'');
  assert.equal(evaluate('view.nav'),'工作报告');
  const history=()=>evaluate('databaseRecords("reportHistory")');
  async function dispatch(type,selector,value) {
    const key=selector.match(/^\[data-([a-z-]+)\]$/)?.[1];
    const target=element(selector);
    target.id=selector.startsWith('#')?selector.slice(1):'';
    target.value=value;
    target.dataset=key?{[key.replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]:value??''}:{};
    target.hasAttribute=attr=>selector==='['+attr+']';
    target.matches=selectors=>selectors.split(',').some(s=>s.trim()===selector);
    target.closest=selectors=>target.matches(selectors)?target:null;
    for(const fn of handlers.get(type)||[])await fn({target,preventDefault:noop,stopPropagation:noop});
  }
  return {html,history,evaluate,dispatch,element};
}

test('a generated daily report keeps both comparison choices and preserves its source values after a revision and reload',async t=>{
  const db=await newDb(t),page=await openReports(db);
  assert.match(page.html(),/id="report-comparison"/);
  const saved=(page,kind)=>page.history().filter(r=>r.mode==='day'&&r.start===currentDay&&r.comparison?.kind===kind);
  const original=await eventually(()=>saved(page,'weekAgo')[0]);
  assert.equal(original.comparison.start,'2025-04-10');
  assert.equal(original.comparison.end,'2025-04-10');
  assert.ok(original.markdown.includes(currentDay)&&original.markdown.includes('2025-04-10'));
  await page.dispatch('change','#report-comparison','previous');
  const prior=await eventually(()=>saved(page,'previous')[0]);
  assert.equal(prior.comparison.end,'2025-04-16');
  assert.notEqual(prior.markdown,original.markdown);
  await page.dispatch('click','#report-generate');
  await page.dispatch('click','#report-archive');
  assert.equal(saved(page,'previous').length,1);

  await page.evaluate(`writeCollections({revenue:databaseRecords('revenue').map(r=>r.date==='${currentDay}'?{...r,revenue:567}:r)})`);
  await page.dispatch('click','#report-generate');
  await eventually(()=>saved(page,'previous').length===2);
  const reopened=await openReports(db);
  await reopened.evaluate('workReportView.drafts.get(currentWorkPeriod().key).savePromise');
  await reopened.dispatch('click','[data-report-library]','history');
  assert.ok(reopened.html().includes(prior.id)&&reopened.html().includes(legacy.id));
  await reopened.dispatch('click','[data-history-open]',prior.id);
  assert.ok(reopened.html().includes('2025-04-16')&&reopened.html().includes('168'));
  assert.ok(!reopened.html().includes('567 元'));
  assert.equal(reopened.history().find(r=>r.id===prior.id).markdown,prior.markdown);
  await reopened.dispatch('click','[data-history-back]');
  await reopened.dispatch('click','[data-history-open]',legacy.id);
  assert.ok(reopened.html().includes('以前保存的内容仍可读取'));
  assert.equal(reopened.history().find(r=>r.id===legacy.id).markdown,legacy.markdown);
});

test('a partial weekly report compares the same number of days and retains preselected and custom historical periods',async t=>{
  const db=await newDb(t),page=await openReports(db);
  await page.dispatch('click','[data-report-mode]','week');
  const saved=kind=>page.history().filter(r=>r.mode==='week'&&r.comparison?.kind===kind);
  const weekly=await eventually(()=>saved('previous')[0]);
  assert.deepEqual([weekly.start,weekly.through,weekly.comparison.start,weekly.comparison.end],['2025-04-14','2025-04-17','2025-04-07','2025-04-10']);
  await page.dispatch('change','#report-comparison','fourWeeks');
  const older=await eventually(()=>saved('fourWeeks')[0]);
  assert.equal(older.comparison.start,'2025-03-17');
  await page.dispatch('change','#report-comparison','custom');
  assert.match(page.html(),/id="report-comparison-date"/);
  assert.equal(page.evaluate('currentWorkPeriod().comparison.kind'),'fourWeeks');
  assert.equal(saved('custom').length,0);
  await page.dispatch('change','#report-comparison-date','2025-04-04');
  const custom=await eventually(()=>saved('custom').find(r=>r.comparison.end==='2025-04-04'));
  assert.equal(custom.comparison.start,'2025-04-01');
  assert.ok(custom.markdown.includes('2025-04-01')&&custom.markdown.includes('2025-04-04'));
  await page.dispatch('change','#report-comparison-date',currentDay);
  assert.equal(page.evaluate('currentWorkPeriod().comparison.end'),'2025-04-04');
  await page.dispatch('click','[data-report-library]','history');
  assert.ok(page.html().includes(weekly.id)&&page.html().includes(older.id)&&page.html().includes(custom.id));
});


test('an archive failure is visible and the retry button saves the displayed report',async t=>{
  const db=await newDb(t);
  let offline=true;
  const page=await openReports(db,()=>offline);
  await eventually(()=>page.element('#report-save-status').textContent.includes('失败'));
  assert.equal(page.element('#report-archive').hidden,false);
  assert.deepEqual([...page.history()].map(record=>record.id),[legacy.id]);
  offline=false;
  await page.dispatch('click','#report-archive');
  await eventually(()=>page.element('#report-archive').hidden);
  assert.ok(!page.element('#report-save-status').textContent.includes('失败'));
  assert.ok(page.history().some(r=>r.start===currentDay&&r.comparison?.kind==='weekAgo'));
});

test('changing the company metric regenerates the preview and keeps the earlier archive',async t=>{
  const page=await openReports(await newDb(t));
  await page.evaluate('rows=exampleExperiments([],reportToday())');
  await page.dispatch('click','[data-report-mode]','week');
  const previous=await eventually(()=>page.history().find(r=>r.mode==='week'&&r.markdown.includes('主指标 消耗')));
  await page.evaluate("companyProfile={...companyProfile,primary_metric:'ctr',metricLabel:'CTR'};renderWorkReports()");
  const next=await eventually(()=>page.history().find(r=>r.mode==='week'&&r.markdown.includes('主指标 CTR')));
  assert.notEqual(previous.id,next.id);
  assert.equal(page.history().find(r=>r.id===previous.id).markdown,previous.markdown);
});

test('weekly writing survives refresh, copy, pin, omission, reload and the next marked briefing',async t=>{
  const db=await newDb(t),page=await openReports(db);
  const sample=id=>({id,title:'需求 '+id,state:'开发中',cat:'流量策略',priority:'P1 高',rank:id,owner:'',created:currentDay,updated:currentDay,
    logs:[{at:currentDay+'T01:00:00Z',text:'完成联调'}]});
  await page.evaluate('writeCollections({demands:'+JSON.stringify([sample(1),sample(2)])+'}).then(updateRowsFromDatabase)');
  await page.dispatch('click','[data-report-mode]','week');
  const orig=await eventually(()=>page.history().find(r=>r.mode==='week'&&r.markdown.includes('需求 2')));
  const note={judgment:'消耗提高，暂缓放量',nextStep:'周五复核详情页',pinned:true,hidden:false},week='2025-04-14';
  await page.evaluate('persistWeekNote(2,"'+week+'","null",'+JSON.stringify(note)+')');
  await page.dispatch('click','#report-generate');
  const edited=await eventually(()=>page.history().find(r=>r.markdown?.includes(note.nextStep)));
  assert.ok(edited.markdown.indexOf('### AD-2 ')<edited.markdown.indexOf('### AD-1 '));
  assert.match(edited.markdown,/消耗提高，暂缓放量；下一步：周五复核详情页/);
  assert.notEqual(edited.id,orig.id);
  await assert.rejects(()=>page.evaluate('persistWeekNote(2,"'+week+'","null",'+JSON.stringify(note)+')'),/已被更新/);
  await page.evaluate('markBriefVersion(databaseRecords("reportHistory").find(r=>r.id==="'+edited.id+'"),true)');
  const reopened=await openReports(db);
  await reopened.dispatch('click','[data-report-mode]','week');
  assert.match(reopened.html(),/周五复核详情页/);
  assert.equal(reopened.evaluate('weekNoteAt(readWeekNote(rows.find(r=>r.id===2),"'+week+'"),"2025-04-15")'),null);
  const omitted={...note,hidden:true};
  await reopened.evaluate('persistWeekNote(2,"'+week+'",'+JSON.stringify(reopened.evaluate('JSON.stringify(readWeekNote(rows.find(r=>r.id===2),"'+week+'"))'))+','+JSON.stringify(omitted)+')');
  await reopened.dispatch('click','#report-generate');
  assert.match(reopened.html(),/本周略过（1）/);
  assert.doesNotMatch(reopened.evaluate('workMarkdown(workReportView.drafts.get(currentWorkPeriod().key))'),/### AD-2 |周五复核/);
  // Even without new activity, the prior week's marked next step is still available.
  const later=reopened.evaluate('generateWorkDraft(workPeriod("week","2025-04-22","2025-04-23")).weeklyItems.find(r=>r.id===2).lines');
  assert.ok([...later].some(line=>line.startsWith('上次判断')&&line.includes(note.nextStep)));
});

test('archived experiment links export with company, segment and placement on the sharing deployment',()=>{
  const c=vm.createContext({URL,URLSearchParams,companyId:'east',demoMode:false,document:{addEventListener(){}},
    window:{location:{href:'https://workspace.test/internal/?company=east&login=temporary#reports'}}});
  vm.runInContext(read('project-docs.js'),c);
  vm.runInContext(read('report-reference.js'),c);
  const ref={id:'ref-1',source:'external',method:'did',segment:2,at:'2026-12-08T01:00:00Z',places:['信息流','详情页']};
  const fragment=c.referenceLink({id:8},ref);
  const archive='[核对实验引用]('+fragment+')',url='https://workspace.test/internal/?company=east'+fragment;
  assert.equal(c.reportShareMarkdown(archive),'[核对实验引用]('+url+')');
  assert.ok(fragment.startsWith('#experiments/8/2?'));assert.ok(fragment.includes('method=did'));
  assert.equal(new URL(url).searchParams.has('login'),false);
  assert.deepEqual(new URLSearchParams(fragment.split('?')[1]).getAll('placement'),ref.places);
  const memory='#projects/1001/memory/marked/v2',marker='[核对决定 · v2]('+memory+')';
  assert.equal(c.reportShareMarkdown(marker),'[核对决定 · v2](https://workspace.test/internal/?company=east&edition=v2'+memory+')');
  c.window.location.href='https://demo.test/?demo=hive';c.demoMode=true;c.companyId='default';
  assert.equal(c.reportShareMarkdown(marker),'[核对决定 · v2](https://demo.test/?demo=hive&edition=v2'+memory+')');
  assert.equal(c.reportShareMarkdown(archive),'[核对实验引用](https://demo.test/?demo=hive'+fragment+')');
});

test('report citations and follow-ups have independent controls and preserve each other when edited',async()=>{
  let html='',form,keys=0,savedRow;
  const row={id:9,title:'推荐卡排序',owners:['rd'],engineers:[]};
  const sample={segment:1,source:'workspace',method:'ordinary',places:['推荐'],lines:['对照 10 元 · 实验 12 元'],checks:[]};
  const storage=new Map(),error={},submit={disabled:false},preview={};
  const c=vm.createContext({URLSearchParams,companyId:'north',demoMode:true,workspaceState:{access:{}},document:{addEventListener:noop,getElementById:()=>form},
    esc:String,icon:()=>'',dhead:(_,title)=>'<h2>'+title+'</h2>',activityUuid:()=>String(++keys),reportToday:()=>'2026-12-10',revDay:()=>'2026-12-11',assignmentDisplay:String,
    storedDemandOwners:r=>r.owners,assignmentPeople:()=>[{id:'rd',label:'研发'}],window:{location:{hash:''}},dialog:{close(){}},
    workReportView:{drafts:new Map()},toast(){},render(){},databaseRecords:()=>[row],
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>{storage.set(k,v);savedRow=JSON.parse(v);}},
    openDialog:markup=>{
      html=markup;const elements={};
      for(const m of markup.matchAll(/<(input|select|textarea)\b[^>]* name="(\w+)"[^>]*>/g))
        elements[m[2]]={checked:/ checked/.test(m[0]),value:'',focus(){}};
      form={elements,querySelector:q=>q==='.primary'?submit:q.includes('alert')?error:preview};
    }});
  vm.runInContext(read('project-docs.js'),c);
  vm.runInContext(read('report-reference.js'),c);
  const send=()=>form.onsubmit({preventDefault(){}});
  c.openReference(row,null,sample,null,'cite');
  assert.match(html,/将引用的内容/);assert.ok(form.elements.meeting.checked);assert.equal(form.elements.week.checked,false);
  assert.equal(form.elements.action,undefined);await send();
  assert.equal(savedRow[0].meeting,true);assert.equal(savedRow[0].action,'');
  c.openReference(row,null,sample,null,'follow');assert.equal(form.elements.week,undefined);assert.ok(form.elements.action);
  Object.assign(form.elements.action,{value:'确认实验组回收'});form.elements.owner.value='';form.elements.review.value='2026-12-11';
  await send();assert.match(error.textContent,/负责人/);assert.equal(savedRow.length,1);
  form.elements.owner.value='rd';await send();
  const ref=savedRow[1];assert.equal(ref.week,false);assert.equal(ref.meeting,false);assert.equal(ref.action,'确认实验组回收');
  c.openReference(row,ref,sample,null,'cite');form.elements.meeting.checked=false;form.elements.week.checked=true;await send();
  assert.equal(savedRow[1].action,ref.action);assert.equal(savedRow[1].owner,'rd');assert.equal(savedRow[1].week,true);
  assert.equal(savedRow[1].previous.length,1);assert.deepEqual(savedRow[1].lines,sample.lines);
  assert.equal(c.referenceToolbar({...row,visibility:'private'}, {number:1}),'');
});

test('weekly export saves unsent edits before generating the file and labels earlier rollout decisions',async t=>{
  const db=await newDb(t),page=await openReports(db);
  const demands=[1,2].map(id=>({id,title:'需求 '+id,state:'开发中',cat:'流量策略',priority:'P1 高',rank:id,owner:'',created:currentDay,updated:currentDay,
    logs:[{at:currentDay+'T01:00:00Z',text:'放量检查 · 按计划放量'}]}));
  await page.evaluate('writeCollections({demands:'+JSON.stringify(demands)+'}).then(updateRowsFromDatabase)');
  await page.dispatch('click','[data-report-mode]','week');
  await eventually(()=>page.history().some(r=>r.mode==='week'));
  page.evaluate(`
    globalThis.fileBody='';
    downloadReportText=text=>fileBody=text;
    for(const id of [1,2]){
      weekScratchMemory.set(weekScratchKey(id,currentWorkPeriod().start),{base:'null',
        fields:{judgment:'暂缓放量'+id,nextStep:'核查回传'+id,pinned:false,hidden:false}});
    }
    showWeekChanges();
  `);
  assert.match(page.element('#week-changes').textContent,/2 条/);
  await page.dispatch('click','#report-download');
  const text=page.evaluate('fileBody');
  assert.match(text,/暂缓放量1.*核查回传1/);
  assert.match(text,/暂缓放量2.*核查回传2/);
  assert.match(text,/历史决定 · 2025-04-17 · 放量检查/);
  assert.ok(text.indexOf('暂缓放量1')<text.indexOf('按计划放量'));
  assert.ok(page.history().some(r=>r.mode==='week'&&r.markdown===text));
  assert.equal(page.evaluate('weekScratchMemory.size'),0);
  page.evaluate(`
    fileBody='';
    weekScratchMemory.set(weekScratchKey(1,currentWorkPeriod().start),{base:'null',
      fields:{judgment:'不能覆盖别人的判断',nextStep:'',pinned:false,hidden:false}});
  `);
  await page.dispatch('click','#report-download');
  assert.equal(page.evaluate('fileBody'),'');
  assert.equal(page.evaluate('weekScratchMemory.size'),1);
});

test('moving across New Year can be undone, but a newer edit blocks stale undo',async t=>{
  const page=await openReports(await newDb(t));
  page.evaluate(`
    globalThis.performance={now:()=>0};globalThis.cancelAnimationFrame=()=>{};
    rows=[{id:7,planStart:'2026-12-28',planEnd:'2027-01-05',logs:[]}];
    globalThis.undo=null;
    toast=(msg,action)=>{if(action)undo=action.run;};
    save=async records=>{rows=records;return true;};
    render=()=>{};
    globalThis.move=()=>{
      gesture={active:true,inside:true,row:rows[0],track:'dev',patch:shiftTimeline(rows[0],'dev','move',-3),
        source:{style:{},classList:{remove(){}},hasPointerCapture:()=>false},hint:{remove(){}},scroll:{scrollLeft:80}};
      return finishDrag(true);
    };
  `);
  await page.evaluate('move()');
  assert.equal(page.evaluate('rows[0].planStart'),'2026-12-25');
  assert.equal(page.evaluate('rows[0].planEnd'),'2027-01-02');
  await page.evaluate('undo()');
  assert.equal(page.evaluate('rows[0].planEnd'),'2027-01-05');
  await page.evaluate('move()');
  await page.evaluate('rows[0].updated="another edit";undo()');
  assert.equal(page.evaluate('rows[0].planStart'),'2026-12-25');
});

test('new demand blocks only while there are no eligible owners, preserving the existing form',async t=>{
  const page=await openReports(await newDb(t));
  page.evaluate(`
    globalThis.enroll={button:{},panel:{remove(){},querySelector(){return {};}}};
    const draftForm={dataset:{creating:'1'},querySelector(s){
      if(s.includes('submit'))return enroll.button;
      if(s.includes('hidden'))return null;
      if(s.includes('body'))return {insertAdjacentHTML(_,text){enroll.message=text;}};
      return enroll.panel;
    }};
    assignmentOptions=()=>[];
    showOwnerSetup(draftForm);
  `);
  assert.equal(page.evaluate('enroll.button.disabled'),true);
  assert.match(page.evaluate('enroll.message'),/暂无可选负责人/);
  page.evaluate("assignmentOptions=()=>[['dev','成员']];showOwnerSetup(draftForm)");
  assert.equal(page.evaluate('enroll.button.disabled'),false);
});

test('copy one week card includes pending text and never commits skip, pin or judgment',async t=>{
  const db=await newDb(t),page=await openReports(db);
  const demand={id:1,title:'推荐卡',state:'开发中',cat:'流量策略',priority:'P1 高',rank:1,owner:'',
    created:currentDay,updated:currentDay,logs:[{at:currentDay+'T01:00:00Z',text:'放量检查'}]};
  await page.evaluate('writeCollections({demands:'+JSON.stringify([demand])+'}).then(updateRowsFromDatabase)');
  await page.dispatch('click','[data-report-mode]','week');
  await eventually(()=>page.history().some(r=>r.mode==='week'));
  page.evaluate(`
    globalThis.copied=[];
    copyReportRich=async text=>{copied.push(text);return true};
    weekScratchMemory.set(weekScratchKey(1,currentWorkPeriod().start),{base:'null',
      fields:{judgment:'暂缓放量',nextStep:'核查回传',pinned:true,hidden:true}});
  `);
  await page.dispatch('click','[data-copy-brief]','1');
  assert.match(page.evaluate('copied[0]'),/暂缓放量.*核查回传/);
  assert.equal(page.evaluate('weekScratchMemory.size'),1);
  assert.equal(page.evaluate('rows.find(r=>r.id===1).weeklyNotes'),undefined);
  assert.equal(page.evaluate('workReportView.drafts.get(currentWorkPeriod().key).weeklyItems.length'),1);
});

test('weekly note sources stay versioned through cutoffs, copying, rebasing and cross-deployment export',async t=>{
  const db=await newDb(t),page=await openReports(db),run=page.evaluate;
  const a={id:'first',version:1,kind:'decision'},b={id:'later',version:2,kind:'decision'},c={id:'next',version:1,kind:'action'};
  const prior={judgment:'先不放量',nextStep:'',analysisLinks:[a],updatedAt:'2025-04-14T08:00:00Z'};
  const note={...prior,analysisLinks:[a,b,c],previous:[prior],updatedAt:'2025-04-16T16:01:00Z'};
  const item={id:1,title:'模拟实验',note,lines:['状态　实验中','本周判断与下一步　先不放量','上次判断　无'],
    refs:[],details:[],progressLines:[]};
  const arg=JSON.stringify(item);
  const output=run('weeklyBriefText('+arg+')');
  assert.match(output,/\[核对决定 1 · v1\]\(#projects\/1\/memory\/first\/v1\)/);
  assert.match(output,/\[核对决定 2 · v2\]\(#projects\/1\/memory\/later\/v2\)/);
  const copy=run('weeklyBriefText(weeklyCopyItem('+arg+','+JSON.stringify(prior)+'))');
  assert.match(copy,/\[核对决定 · v1\]/);assert.doesNotMatch(copy,/\/later\/|\/next\//);
  const saved=run('weeklyBriefText({...'+arg+',note:weekNoteAt('+arg+'.note,"2025-04-16")})');
  assert.equal(saved,copy);
  const fragment='#projects/1/memory/later/v2',url='http://local/?edition=v2'+fragment;
  const html=run('snapshotBody('+JSON.stringify(output)+')');
  assert.ok(html.includes('href="'+fragment+'"'));
  assert.ok(run('snapshotBody('+JSON.stringify(output)+',true)').includes('href="'+url+'"'));
  assert.ok(run('reportShareMarkdown('+JSON.stringify(output)+')').includes('('+url+')'));
  const rendered=run('weekSourceChoices('+arg+'.note,{analysisLinks:[]},'+JSON.stringify(JSON.stringify(prior))+')');
  assert.equal((rendered.match(/ checked/g)||[]).length,2,'new links checked but an explicit removal survives rebase');
  assert.ok(rendered.indexOf(' checked')>rendered.indexOf('决定 1'));
  for(const invalid of ['[核对决定 · v3]('+fragment+')','[核对决定 · v2]('+fragment+'?secret)',
    '[核对决定 · v2](https://example.test/path)','[核对下一步 · v1](#projects/1/memory/../v1)']){
    assert.doesNotMatch(run('snapshotBody('+JSON.stringify(invalid)+')'),/<a /);
    assert.equal(run('reportShareMarkdown('+JSON.stringify(invalid)+')'),invalid);
  }
  assert.equal(run('reportReferenceCount(['+arg+'])'),' · 实验引用 0 条 · 关联手记 3 条');
});
