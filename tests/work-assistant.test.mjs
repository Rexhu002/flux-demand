import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {demoApi} from '../server/demo.mjs';

const read = name => readFileSync(new URL('../dist/' + name, import.meta.url), 'utf8');
const today = '2025-04-21';
const now = Date.parse(today + 'T12:00:00+08:00');
class DemoClock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}

async function openAssistant(storage = new Map(), workAssistant = true) {
  const elements = new Map(), clickHandlers = [];
  const noop = () => {};
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', dataset: {}, value: '', classList: {add:noop, remove:noop, toggle:noop, contains:()=>false},
      querySelector:element, querySelectorAll:()=>[], addEventListener:noop, setAttribute:noop, removeAttribute:noop, contains:()=>false, focus:noop,
      showModal(){ this.open=true; }, close(){ this.open=false; },
    });
    return elements.get(selector);
  }
  const location = new URL('http://local/?demo=hive#assistant');
  const ctx = vm.createContext({
    FormData:class extends FormData { constructor(){super();} },
    window:{location, addEventListener:noop, matchMedia:()=>({matches:false, addEventListener:noop})},
    document:{body:element('body'), querySelector:element, querySelectorAll:()=>[], getElementById:id=>element('#'+id),
      addEventListener:(type,fn)=>{if(type==='click')clickHandlers.push(fn);}},
    localStorage:{getItem:key=>storage.get(key)??null, setItem:(key,value)=>storage.set(key,value)},
    fetch:async path=>{
      if(path.startsWith('/api/account?'))return Response.json({workAssistant});
      if (path === '/workspace.md') return new Response(read('workspace.md'));
      if (path === '/api/demo/hive') return demoApi(new URL('/api/demo/hive?asOf=2025-04-20',location), 'GET');
      throw Error('Unexpected request: ' + path);
    },
    crypto, URL, URLSearchParams, Intl, Date:DemoClock, setTimeout:noop, clearTimeout:noop,
  });
  for (const [,file] of read('index.html').matchAll(/<script defer src="([^"]+)"/g)) {
    vm.runInContext(read(file), ctx, {filename:file});
  }
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(element('#db-message').textContent, '');
  async function clickAction(key, action) {
    const target = {dataset:{asAction:action, asKey:key}, matches:()=>false, hasAttribute:()=>false, closest:selector=>
      selector.split(',').some(s=>['button','[data-as-action]'].includes(s.trim())) ? target : null};
    for (const click of clickHandlers) await click({target,preventDefault:noop});
  }
  return {element, clickAction, eval:source=>vm.runInContext(source,ctx)};
}

test('the assistant opens by direct link with actionable, demand-linked mock Hive evidence', async () => {
  const page = await openAssistant();
  assert.equal(page.eval('view.nav'), '工作助理');
  assert.equal(page.element('#assistant-space').hidden, false);
  assert.equal(page.element('#home-space').hidden, true);
  assert.match(page.element('#mainnav').innerHTML, /data-nav="工作助理"/);
  const body = page.element('#assistant-space').innerHTML;
  assert.match(body, /data-as-new/);
  assert.match(body, /data-experiment-link="1001"/);
  const items = page.eval('assistantCurrent()');
  assert.ok(items.some(i=>i.demandId === 1001 && i.segment === 2 && i.sid === 'B2' && i.title.includes('零消耗')));
  assert.ok(items.some(i=>i.demandId === 1001 && i.segment === 2 && i.sid === 'C'));
  assert.ok(items.some(i=>i.demandId === 1009 && i.reason.includes('今日研发开始')));
  assert.ok(!items.some(i=>i.demandId === 1008 || i.sid === 'B1'));
  const mine = page.eval("assistantInbox(rows, [], '周宁')");
  assert.ok(mine.length && mine.every(i=>i.owner === '周宁'));
});

test('time reminders enter the inbox at the chosen instant; experiment reminders count full days for their SID pair and segment only', async () => {
  const page = await openAssistant();
  const {rows, assistantInbox, assistantDayProgress, switchSegment} =
    page.eval('({rows, assistantInbox, assistantDayProgress, switchSegment})');
  const row = rows.find(r=>r.id === 1001);
  const pair = row.metricGroups.find(g=>g.sid === 'C');
  const item = {id:crypto.randomUUID(), kind:'days', status:'open', demandId:row.id, title:'核对分组', owner:row.owner,
    segment:2, controlSid:'A', sid:'C', placement:pair.placement, minDays:4, dueAt:'', snoozeUntil:''};
  const date = {...item, id:crypto.randomUUID(), kind:'date', title:'跟进评审', dueAt:new Date(now).toISOString()};
  const lookup = (record, reminder, at=now) => assistantInbox([record], [reminder], '', today, at).find(i=>i.key === reminder.id);
  assert.equal(lookup(row,date,now-1).bucket, 'waiting');
  assert.equal(lookup(row,date,now).bucket, 'today');
  assert.equal(assistantDayProgress(item,row).count, 3); // no switch day or delayed C partition
  assert.equal(lookup(row,item).bucket, 'waiting');
  assert.equal(lookup(row,{...item,minDays:3}).bucket, 'today');
  const next = switchSegment(row,{sid:'D',original:'B2',start:today,reason:'新策略'},new Date(now).toISOString(),today);
  assert.equal(lookup(next,item).bucket, 'handled');
  assert.equal(assistantDayProgress(item,next).count, 3);
  assert.equal(assistantDayProgress({...item,segment:3,sid:'D'},next).count, 0);
});

test('snoozing and completing generated items survives reopening the assistant', async () => {
  const storage = new Map();
  const page = await openAssistant(storage);
  const items = page.eval('assistantCurrent()');
  const zero = items.find(i=>i.demandId===1001 && i.sid==='B2');
  const development = items.find(i=>i.demandId===1009);
  await page.clickAction(zero.key, 'snooze');
  await page.clickAction(development.key, 'done');
  const reopened = await openAssistant(storage);
  const get = (inbox,key) => {
    const matches = inbox.filter(i=>i.key===key);
    assert.equal(matches.length,1,'a saved action must replace its original rule');
    return matches[0];
  };
  const after = reopened.eval('assistantCurrent()');
  const snoozed = get(after,zero.key);
  assert.equal(snoozed.bucket, 'waiting');
  assert.ok(Date.parse(snoozed.snoozeUntil)>now);
  assert.equal(get(after,development.key).bucket, 'handled');
  assert.equal(get(after,development.key).status, 'done');
  const nextDay = reopened.eval('({rows, assistantInbox, saved:databaseRecords("assistantItems")})');
  const due = nextDay.assistantInbox(nextDay.rows,nextDay.saved,'','2025-04-22',Date.parse(snoozed.snoozeUntil));
  assert.equal(get(due,zero.key).bucket, 'today');
});

test('creating reminders through the form saves the chosen time or current experiment group', async () => {
  const page = await openAssistant();
  const {assistantSubmit, assistantPairs, assistantCurrent, row} =
    page.eval('({assistantSubmit, assistantPairs, assistantCurrent, row:rows.find(r=>r.id===1001)})');
  function form(values) {
    const elements = Object.fromEntries(Object.entries({owner:'Rex',reason:'', ...values}).map(([k,value])=>[k,{value}]));
    const controls = {'[type=submit]':{}, '[role=alert]':{}};
    return {elements, dataset:{segment:'2'}, querySelector:k=>controls[k]};
  }
  const pair = assistantPairs(row).find(g=>g.sid==='C');
  const grouped = form({title:'复核 C 组消耗', trigger:'days', demandId:'1001', minDays:'4', pair:pair.key});
  grouped.dataset.segment='1';
  await assistantSubmit(grouped);
  assert.match(grouped.querySelector('[role=alert]').textContent, /分组已调整/);
  assert.ok(!assistantCurrent().some(i=>i.title==='复核 C 组消耗'));
  grouped.dataset.segment='2';
  await assistantSubmit(grouped);
  const watch = assistantCurrent().find(i=>i.title==='复核 C 组消耗');
  assert.equal(watch.sid, 'C');
  assert.equal(watch.controlSid, 'A');
  assert.equal(watch.segment, 2);
  assert.equal(watch.placement, pair.placement);
  assert.equal(watch.bucket, 'waiting');
  await assistantSubmit(form({title:'评审准备', trigger:'date', demandId:'', due:'2025-04-21T14:30'}));
  const scheduled = assistantCurrent().find(i=>i.title==='评审准备');
  assert.equal(scheduled.dueAt, '2025-04-21T06:30:00.000Z');
  assert.equal(scheduled.demandId, null);
  assert.equal(scheduled.bucket, 'waiting');
});

test('private demand stays marked in the pool and is omitted from shared reports, standups and company AI inputs', async()=>{
  const page=await openAssistant();
  page.eval("rows=rows.map(r=>({...r,visibility:'private'})); view.nav='需求空间'; render(); form(rows[0])");
  assert.match(page.element('#detail').innerHTML,/name="privateDemand" checked/);
  assert.match(page.eval('poolTable(rows)'),/仅自己可见/);
  assert.equal(page.eval("getStandupContext(new Date()).demands.length"),0);
  assert.equal(page.eval('followupContext().completeDayResults.length'),0);
  assert.equal(page.eval('aiBriefItems([{demandId:rows[0].id}]).length'),0);
  assert.equal(page.eval("createWorkReport(currentWorkPeriod(),revenueSource(),rows,'全部').demandRows.length"),0);
});

test('an assistant deep link renders home without assistant navigation or shortcuts for a regular admin',async()=>{
  const page=await openAssistant(new Map(),false);
  assert.equal(page.eval('view.nav'),'首页');
  assert.equal(page.element('#assistant-space').hidden,true);
  assert.doesNotMatch(page.element('#mainnav').innerHTML+page.element('#home-followups').innerHTML,/工作助理/);
  assert.equal(page.eval('assistantReminderButton(rows[0])'),'');
  assert.match(page.element('#home-followups').innerHTML,/data-standup-open/);
});

test('a reminder can be unsnoozed, restored after completion and reached from its result notice',async()=>{
  const page=await openAssistant();
  const item=page.eval("assistantCurrent().find(i=>i.sid==='B2'&&i.bucket==='today')");
  assert.match(page.element('#assistant-space').innerHTML,/触发原因/);
  assert.match(page.element('#assistant-space').innerHTML,/下一步/);
  for(const [action,bucket] of [['snooze','waiting'],['unsnooze','today'],['done','handled'],['restore','today']]){
    await page.clickAction(item.key,action);
    assert.equal(page.eval('assistantView.notice.tab'),bucket);
    assert.equal(page.eval('assistantView.notice.key'),item.key);
  }
});

test('saving rules recalculates the assistant and restores company-scoped settings on reload',async()=>{
  const storage=new Map(),page=await openAssistant(storage);
  assert.match(page.element('#assistant-space').innerHTML,/data-as-rules/);
  page.eval('openAssistantRules()');
  assert.match(page.element('#detail').innerHTML,/主指标不利变动阈值/);
  const form=page.element('#as-rules-form');
  form.elements=Object.fromEntries(page.eval('Object.values(assistantConditions).flatMap(group=>Object.keys(group))').map(key=>[key,{checked:false}]));
  Object.assign(form.elements,{threshold:{value:'12.5'},streak:{value:'1'},overdueDays:{value:'1'},cpa:{value:''},placement:{value:''}});
  page.eval("previewAssistantRules(document.getElementById('as-rules-form'))");
  assert.match(page.element('[data-rule-result]').innerHTML,/0 个需求命中/);
  await page.eval("saveAssistantRules(document.getElementById('as-rules-form'))");
  const reloaded=await openAssistant(storage);
  for(const load of [page,reloaded]){
    assert.equal(load.eval("assistantSettings(databaseRecords('assistantItems')).threshold"),12.5);
    assert.equal(load.eval("assistantCurrent().some(i=>!i.rollout&&['实验监控','需求进度'].includes(i.sourceLabel))"),false);
    assert.equal(load.eval("assistantCurrent().some(i=>i.kind==='ruleSettings')"),false);
  }
});

test('demo offers both report sources for the selected experiment and preserves read-only member controls',async()=>{
  const app=await openAssistant();
  const result=app.eval(`(()=>{
    const row=rows.find(r=>r.id===1001),stage=activeSegment(row);
    const preview=demoExternalReportControls(row,stage,companyId,false);
    const readout=memberStageReport(stage,row);
    return {preview,readout,privatePreview:demoExternalReportControls({...row,visibility:'private'},stage,companyId)};
  })()`);
  assert.match(result.preview,/data-report-source="external"/);
  assert.match(result.preview,/data-preview=.*模拟外部数据源/);
  assert.match(result.preview,/&quot;canDownload&quot;:false/);
  assert.match(result.preview,/&quot;status&quot;:&quot;pending&quot;/);
  assert.match(result.readout,/experiment-takeaway/);
  assert.match(result.readout,/核心指标 · 本段全部完整日/);
  assert.match(result.readout,/逐日趋势/);
  assert.doesNotMatch(result.readout,/data-group-(?:add|edit)/);
  assert.equal(result.privatePreview,'');
});

test('workspace and simulated Hive compare every arm on the same completed dates',async()=>{
  const app=await openAssistant();
  const checks=app.eval(`(()=>{
    const result=[];
    for(const row of rows.filter(r=>r.experimentArms?.length)){
      for(const stage of allSegments(row)){
        const snapshot=demoExternalSnapshot(row,stage);
        if(!snapshot)continue;
        const groups=scopedMetricGroups(stage);
        for(const {entries,shared} of workspaceComparisonScopes(stage,groups)){
          for(const {group,days} of entries){
            const data=snapshot.byPlacement?.[group.placement]||snapshot;
            const ready=data.days.filter(d=>d.status==='ready');
            const control=data.arms.find(a=>a.role==='control'&&a.sids.join(',')===group.controlSid);
            const treatment=snapshot.arms.find(a=>a.role==='treatment'&&a.sids.join(',')===group.sid);
            const actual=days.filter(d=>shared.has(d.date));
            const external=ready.map(d=>({values:['impressions','clicks','spend','deep'].flatMap(k=>[d.groups[control.id][k],d.groups[treatment.id][k]])}));
            result.push({id:row.id,run:stage.number,sid:group.sid,dates:actual.map(d=>d.date),expectedDates:ready.map(d=>d.date),
              actual:[0,1].map(i=>groupTotals(actual,i,false)),external:[0,1].map(i=>groupTotals(external,i,false)),
              extraZero:days.some(d=>!shared.has(d.date)&&d.values[5]===0)});
          }
        }
      }
    }
    return result;
  })()`);
  assert.ok(checks.some(c=>c.id===1001&&c.run===2&&c.sid==='B2'&&c.extraZero));
  assert.ok(checks.some(c=>c.id===1001&&c.run===1));
  for(const check of checks){
    assert.deepEqual(check.dates,check.expectedDates);
    assert.deepEqual(check.actual,check.external);
  }
});

test('ordinary, DID, home and directory use a demand-specific metric; mixed outcomes do not hide the losing arm',async()=>{
  const page=await openAssistant();
  const result=page.eval(`(()=>{
    const v=spend=>({spend,deep:10,impressions:100,clicks:20});
    const run={analysisMetric:'cpa',aggregation:'source_group_sum',arms:[{role:'control',id:'a',name:'对照'},{role:'treatment',id:'b',name:'B'},{role:'treatment',id:'c',name:'C'}],
      overview:{pairs:['b','c'].map((id,i)=>({split:true,control:'a',treatment:id,first:'2025-04-18',last:'2025-04-20',a:v(100),b:v(i?140:90)}))}};
    const ordinary=[compactExternalResult(run,'ordinary'),externalDirectionBadge(run),homeExternalReadings(run,null)[0]];
    run.did={start:'2025-04-16',end:'2025-04-20'};
    run.overview.didPairs=run.overview.pairs.map(p=>({...p,values:{cpa:{effect:p.b.spend-100,reference:100}}}));
    return [...ordinary,compactExternalResult(run,'did'),homeExternalReadings(run,run.did)[0]];
  })()`);
  for(const i of [0,1,3]){
    assert.match(result[i],/正向.*-10%/);
    assert.match(result[i],/1 组正向 · 1 组负向/);
  }
  assert.equal(result[2].metric,'CPA');assert.equal(result[4].change,-10);
});
test('monitor uses matching arms, raw external daily values and excludes merged multi-arm days without writing back',async()=>{
  const page=await openAssistant();
  const result=page.eval(`(()=>{
    const row=rows.find(r=>r.id===1001),before=JSON.stringify(row),data=demoMonitorRun(row);
    const c=spend=>({spend,deep:10,clicks:50,impressions:500});
    const place=data.placements[0];
    data.days=[{date:'2025-04-19',control:c(100),treatment:c(0),status:'ready'},
      {date:'2025-04-20',status:'ready',groups:Object.fromEntries(data.arms.map(a=>[a.id,c(a.sids[0]==='B2'?70:100)]))}];
    const projected=monitorProjection(row,data),group=projected.metricGroups.find(g=>g.sid==='B2');
    const rules=assistantRuleItems([projected],reportToday());
    const check=rolloutCheck(projected,{metric:'cost',direction:'down',threshold:15,days:1},reportToday());
    return [group.days.length,group.mergedDay,periodMetrics(group,group.days).metrics.cost.change,
      rules.some(r=>r.sid==='B2'&&r.externalEvidence&&r.reason.includes('外部组总量')),check.status,before===JSON.stringify(row),
      monitorProjection(row,{...data,segment:1})===row,aiBriefItems(rules).some(r=>r.externalEvidence)];
  })()`);
  assert.deepEqual(Array.from(result),[1,'2025-04-19',-30,true,'护栏越线',true,true,false]);
});
test('standup HTML, plain copy and Markdown snapshot suppress duplicate workspace values for an external quote',async()=>{
  const page=await openAssistant();
  const variants=page.eval(`(()=>{
    const draft={title:'日会',scope:'昨日',items:[{id:1,title:'推荐',plan:'继续',status:'实验中',references:['外部数据 +10%'],
      referenceItems:[{id:'quote',source:'external',segment:1,places:['推荐']}],followups:['明天复查'],
      experiment:'工作区 +20%',evidence:'旧依据',stage:'旧阶段',groups:[{rows:[],name:'旧对照'}]}]};
    return [standupText(draft),standupText(draft,true),standupBody(draft),standupBody(draft,true)];
  })()`);
  for(const html of variants){
    assert.match(html,/外部数据 \+10%/);assert.match(html,/明天复查/);
    assert.doesNotMatch(html,/工作区|旧依据|旧阶段|旧对照/);
  }
});
test('named views restore multiple filters, widths and layout under a personal key; search explains historical SID hits',async()=>{
  const page=await openAssistant();
  const result=page.eval(`(()=>{
    restoreDemandPreferences('owner-a');
    Object.assign(view,{layout:'board',status:['实验中','待排期'],q:'B1'});poolWidths.set('title',450);
    storeNamedViews([{name:'重点',settings:demandViewSnapshot()}]);
    restoreDemandPreferences('owner-b');const isolated=!namedViews().length;
    restoreDemandPreferences('owner-a');poolWidths.clear();applyNamedView(namedViews()[0].settings);
    const row=rows.find(r=>r.id===1001);
    return [isolated,view.layout,view.status.join(','),view.q,poolWidths.get('title'),demandMatch(row,'b1').label,demandMatch(row,'hive-rank').label];
  })()`);
  assert.deepEqual(Array.from(result).slice(0,5),[true,'board','实验中,待排期','B1',450]);
  assert.match(result[5],/第 1 段 · SID · B1/);assert.match(result[6],/实验编号/);
});
test('home changes compare like-for-like, skip private rows and never persist names or SID strings',async()=>{
  const storage=new Map(),page=await openAssistant(storage);
  const result=page.eval(`(()=>{
    view.nav='首页';restoreDemandPreferences('reader');
    const row={...rows.find(r=>r.id===1001),title:'敏感标题',sid:'敏感SID'},secret={...row,id:999,title:'隐藏',visibility:'private'};
    const run=(n,source='external')=>glanceChanges([row,secret],[{row,readings:[{source,method:'ordinary',pairKey:'a',metric:'消耗',change:n}]}],false);
    const initial=run(8),changed=run(12),switched=run(12,'workspace');
    row.planEnd='2025-05-01';row.state='开发中';
    return [initial,changed,switched,run(8)];
  })()`);
  assert.equal(result[0],'');assert.match(result[1],/\+8% → \+12%/);assert.equal(result[2],'');
  assert.match(result[3],/实验中 → 开发中.*排期调整/);
  const value=[...storage.entries()].find(([key])=>key.endsWith('/glance-v1'))[1];
  assert.doesNotMatch(value,/敏感|隐藏|999|推荐卡/);
});
