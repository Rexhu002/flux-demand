import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {workspaceApi} from '../server/api.mjs';
import {openDatabase} from '../server/sqlite.mjs';

test('copied standups persist in SQLite and only advance through the reviewed data', async () => {
  const db = openDatabase(':memory:');
  const records = {reportHistory:[], assistantItems:[]};
  const demand = {id:11, state:'开发中', logs:[
    {at:'2026-11-30T15:59:59Z', text:'前一天的进展'},
    {at:'2026-12-01T02:00:00Z', text:'更新研发排期'}
  ]};
  const ctx = vm.createContext({
    rows:[demand, {id:12, state:'暂停', logs:[]}], document:{addEventListener(){}}, crypto, Blob,
    databaseRecords:collection => records[collection],
    homeStandupDemandIds:() => [],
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
    const next = contextAt('2026-12-01T03:00:00Z');
    assert.deepEqual(Array.from(next.changes.get(11)),['确定上线日期']);
    ctx.draft = next;
    await vm.runInContext('saveStandupSnapshot(draft, "第二版")',ctx);
    assert.equal(contextAt('2026-12-01T04:00:00Z').demands.length,0);
    assert.equal((await post({...stored[0],markdown:'不同内容'})).status,409);
    assert.equal((await post({...stored[0],sinceAt:'2027-01-01T00:00:00.000Z'})).status,400);
    assert.equal((await post({...stored[0],observedThroughAt:'2026-11-30T15:59:59.000Z'})).status,400);
    assert.equal((await post({...stored[0],mode:'day'})).status,400);
  } finally { db.close(); }
});
