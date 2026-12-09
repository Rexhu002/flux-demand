import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';

test('copied standups persist in SQLite and only an explicitly presented snapshot advances the cutoff', async () => {
  const db = openDatabase(':memory:');
  const records = {reportHistory:[], assistantItems:[]};
  const demand = {id:11, state:'开发中', logs:[
    {at:'2026-11-30T15:59:59Z', text:'前一天的进展'},
    {at:'2026-12-01T02:00:00Z', text:'更新研发排期'}
  ]};
  const ctx = vm.createContext({
    rows:[demand, {id:12, state:'暂停', logs:[]}], document:{addEventListener(){}}, crypto, Blob,
    databaseRecords:collection => records[collection],
    homeStandupDemandIds:() => [],canUseWorkAssistant:()=>false,
    activeSegment:row => row, standupCurrentGroups:() => [], completeSpendDays:() => [],
    persistReportSnapshot: async record => {
      const result = await post(record);
      assert.ok(result.ok);
      const {added,record:saved} = await result.json();
      if (added) records.reportHistory.push(saved);
    }
  });
  const files = readFileSync(new URL('../dist/standup-store.js',import.meta.url),'utf8');
  vm.runInContext(files,ctx);
  const contextAt = iso => vm.runInContext('getStandupContext(new Date('+JSON.stringify(iso)+'))',ctx);
  const url = 'https://workspace/api/workspace';
  const post = record => workspaceApi(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({appendReport:record})}),db);
  try {
    const first = contextAt('2026-12-01T02:30:00Z');
    assert.equal(first.since,null);
    assert.deepEqual(Array.from(first.changes.get(11)),['更新研发排期']);
    demand.logs.push({at:'2026-12-01T02:31:00Z',text:'确定上线日期'});
    ctx.draft = first;
    await vm.runInContext('saveStandupSnapshot(draft, "第一版")',ctx);
    await vm.runInContext('saveStandupSnapshot(draft, "第一版")',ctx);
    const stored = (await (await workspaceApi(new Request(url),db)).json()).records.reportHistory;
    assert.equal(stored.length,1);
    assert.equal(stored[0].observedThroughAt,first.cutoff);
    assert.equal(contextAt('2026-12-01T03:00:00Z').since,null);
    assert.equal(contextAt('2026-12-02T03:00:00Z').changes.get(11).length,2);
    const mark=async id=>{
      const r=await workspaceApi(new Request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({markReport:{id,used:true}})}),db);
      assert.equal(r.status,200);
      records.reportHistory=(await (await workspaceApi(new Request(url),db)).json()).records.reportHistory;
    };
    await mark(stored[0].id);
    const next = contextAt('2026-12-01T03:00:00Z');
    assert.deepEqual(Array.from(next.changes.get(11)),['确定上线日期']);
    ctx.draft = next;
    await vm.runInContext('saveStandupSnapshot(draft, "第二版")',ctx);
    assert.equal(contextAt('2026-12-01T04:00:00Z').since,first.cutoff);
    await mark(records.reportHistory.find(r=>r.markdown==='第二版').id);
    assert.equal(contextAt('2026-12-01T04:00:00Z').demands.length,0);
    assert.equal((await post({...stored[0],markdown:'不同内容'})).status,409);
    assert.equal((await post({...stored[0],sinceAt:'2027-01-01T00:00:00.000Z'})).status,400);
    assert.equal((await post({...stored[0],observedThroughAt:'2026-11-30T15:59:59.000Z'})).status,400);
    assert.equal((await post({...stored[0],mode:'day'})).status,400);
  } finally { db.close(); }
});

test('shared standup groups selected reminders by demand and restricts notes to the reporting window',()=>{
  const cutoff='2026-12-01T03:00:00Z',date='2026-12-01';
  const rows=[{id:1,title:'推荐流',state:'实验中'},{id:2,title:'仅我可见',state:'实验中',visibility:'private'},
    {id:3,title:'历史变动',state:'开发中',logs:[{at:'2026-12-01T02:30:00Z',text:'完成联调'}]}];
  const item={key:'selected',kind:'days',status:'open',bucket:'waiting',focusDate:date,title:'复核旧分组',segment:1,
    demandId:1,sid:'T-old',controlSid:'A',placement:'详情页',reviewAt:'2026-12-01T08:30:00Z',
    followups:[{at:'2026-12-01T01:30:00Z',note:'上次已汇报'},
      {at:'2026-12-01T02:45:00Z',note:'样例已复核'},{at:'2026-12-01T04:45:00Z',note:'尚未发生'}]};
  const items=[item,{...item,key:'same',title:'确认结论',followups:[]},{...item,key:'private',demandId:2,title:'私人备注'},
    {...item,key:'solo',demandId:null,title:'独立提醒'},{...item,key:'done',status:'done',bucket:'handled',title:'已完成'},
    {...item,key:'old',focusDate:'2026-11-30',title:'昨天选的'}];
  const history=[{mode:'standup',usedForBriefing:true,observedThroughAt:'2026-12-01T02:00:00Z'}];
  let superuser=true;
  const ctx=vm.createContext({rows,document:{addEventListener(){}},activeSegment:r=>r,
    standupCurrentGroups:()=>[],completeSpendDays:()=>[],assistantCurrent:()=>items,reportToday:()=>date,
    canUseWorkAssistant:()=>superuser,assistantTime:iso=>new Date(Date.parse(iso)+8*3600000).toISOString().slice(0,16).replace('T',' '),
    databaseRecords:k=>{if(k==='reportHistory')return history;assert.ok(superuser,'普通管理员不能读取助理记录');return items;}});
  for(const file of ['home','standup-store'])vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  const run=()=>ctx.getStandupContext(new Date(cutoff));
  const first=run(),follow=Array.from(first.focused.get(1)).join('\n');
  assert.deepEqual(Array.from(first.demands,r=>r.id),[1,3]);
  assert.equal(first.focused.size,1);
  assert.match(follow,/复核旧分组 · 第 1 段 · SID A \/ T-old · 详情页/);
  assert.match(follow,/样例已复核/);assert.match(follow,/确认结论/);assert.match(follow,/复查 2026-12-01 16:30/);
  assert.doesNotMatch(follow,/上次已汇报|尚未发生|私人备注|独立提醒|已完成|昨天选的/);
  history[0].followupKeys=['selected','done','private'];
  item.focusDate='2026-11-30';
  const carried=run();
  assert.match(carried.focused.get(1).join(' '),/上次待办/);
  assert.ok(!carried.focused.has(2));
  superuser=false;
  const basic=run();
  assert.deepEqual(Array.from(basic.demands,r=>r.id),[3]);assert.equal(basic.focused.size,0);
});
