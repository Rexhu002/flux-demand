import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/demand-timeline.js';

test('confirmed status change and manual edit use the same state timeline without leaking actors or labels',()=>{
  const at='2026-12-05T16:01:37.981Z';
  const model={at,actor:'confirming-admin',text:'确认需求状态（工作台（本地）） 实验中 → 暂停'};
  const logs=[model,{at,text:'确认需求状态（其他接入） 暂停 → 已结束，外部取数截至 2026-12-05'},
    {at,text:'确认需求状态（模拟） 暂停 → 其他状态'},{at,text:'项目暂停'},
    {at,text:'状态由「开发中」调整为「实验中」；更新标题'},{at,text:'待确认需求状态（待审批） 已结束 → 暂停'},
    {...model,at:'bad'}];
  assert.deepEqual(DemandTimeline.statusChange(model),{
    at,actor:model.actor,from:'实验中',to:'暂停',label:'工作台（本地）',externalEnd:''});
  const result=DemandTimeline.events({logs});
  assert.deepEqual(result.map(r=>r.title),['实验中 → 暂停','暂停 → 已结束','开发中 → 实验中']);
  assert.ok(result.every(r=>r.day==='2026-12-06'&&r.kind==='状态'));
  assert.doesNotMatch(JSON.stringify(result),/confirming-admin|工作台|更新标题|其他接入/);
});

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

test('详情按分段合并排期，部分日期可读，进展与排期均由早到晚',()=>{
  globalThis.esc=String;
  const items=DemandTimeline.events({
    state:'暂停',created:'2026-09-02',planEnd:'2026-11-25',demandEnd:'2027-01-02',
    segmentHistory:[{start:'2026-11-04',expStart:'2026-11-05',expEnd:'2026-11-08',closed:'2026-11-11'}],
    sidStart:'2026-11-11',expStart:'2026-11-12',
    logs:[{at:'2026-12-01',text:'状态由「实验中」调整为「暂停」'}]
  });
  const html=DemandTimeline.render(items,'暂停');
  const [history,plan]=html.split('<div class="timeline-plan">');
  assert.match(html,/当前状态 · 暂停/);
  assert.match(html,/value="history" checked/);
  assert.ok(history.indexOf('创建需求')<history.indexOf('实验中 → 暂停'));
  assert.doesNotMatch(history,/2027-01-02|研发结束/);
  assert.match(plan,/2026-11-05 至 2026-11-08.*?第 1 段/);
  assert.match(plan,/2026-11-12 起.*?第 2 段/);
  assert.match(plan,/2026-11-25 截止/);
  assert.doesNotMatch(plan,/创建需求|实验中 → 暂停/);
  assert.match(DemandTimeline.render(DemandTimeline.events({created:'2026-12-01',planStart:'2026-12-05'}),'待排期'),/value="plan" checked/);
  assert.match(DemandTimeline.render([],'已结束'),/当前状态 · 已结束.*暂无进展记录或计划排期/);
  delete globalThis.esc;
});

test('实验配置按真实保存日进入进展，可读取旧日志且不会带出策略和备注',()=>{
  const at='2026-12-02T17:00:00Z';
  const logs=['设置实验分组：机密名称 (SID-PRIVATE)；生效日 2026-11-20',
    '更新第 1 段分组名称','更新第 1 段实验设置','更新第 2 段实验设置：分组名称、护栏指标与表现',
    '切换流量组：机密 SID；原因','更新实验分组草稿',
    '调整实验追踪版位：内部版位 · 更新实验分组草稿 · 更新实验设置：日报指标、观察结束、内部备注',
    '记录决策：放量','只改需求标题'].map(text=>({at,text}));
  const items=DemandTimeline.events({sidStart:'2026-11-20',logs});
  assert.equal(items[0].day,'2026-11-20');
  assert.deepEqual(items.slice(1).map(e=>e.title),['登记实验分组','修改实验分组名称','修改实验配置',
    '修改实验配置 · 分组名称、护栏指标与表现','保存新流量组配置','修改实验配置 · 分组草稿',
    '修改实验配置 · 追踪版位、分组草稿、日报指标、观察结束']);
  assert.ok(items.slice(1).every(e=>e.kind==='记录'&&e.day==='2026-12-03'));
  assert.equal(items[4].stage,2);
});
