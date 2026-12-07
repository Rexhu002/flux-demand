import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/demand-timeline.js';

test('时间线按北京时间归日，区分排期与实际状态并保留历史实验段',()=>{
  const items=DemandTimeline.events({
    created:'2026-11-01T18:00:00Z',planEnd:'2026-11-31',demandEnd:'2026-11-25',
    segmentHistory:[{start:'2026-11-04',launchDate:'2026-11-05',closed:'2026-11-09',expEnd:'2026-11-15',collected:'2026-11-08'}],
    sidStart:'2026-11-09',expStart:'2026-11-09',expEnd:'2026-11-16',
    logs:[{at:'2026-11-10T19:00:00Z',text:'更新名称；状态由「开发中」调整为「实验中」；私密备注'}]
  });
  assert.deepEqual(items.map(i=>i.title),['创建需求','流量组生效','实验上线','实验数据回收','调整实验分组','实验观察开始','开发中 → 实验中','实验观察结束','需求结束节点']);
  assert.equal(items[0].day,'2026-11-02');
  assert.deepEqual(items[4],{day:'2026-11-09',title:'调整实验分组',kind:'记录',stage:2});
  assert.equal(items[6].day,'2026-11-11');
  assert.equal(items.at(-1).kind,'排期');
  assert.deepEqual(DemandTimeline.events({state:'已结束',updated:'2026-11-10'}),[]);
});

test('实验决策只展示记录的结果，保留历史段号',()=>{
  const row={segmentHistory:[{experimentDecisions:[{at:'2026-11-03',outcome:'放量',reason:'内部备注'}]}]};
  assert.deepEqual(DemandTimeline.events(row),[{day:'2026-11-03',kind:'记录',stage:1,title:'实验决策 · 放量'}]);
});
