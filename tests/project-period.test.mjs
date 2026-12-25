import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/memory-story.js';
import '../dist/memory-evidence.js';
import '../dist/memory-context.js';
import '../dist/project-recall.js';
import '../dist/project-recent.js';
import '../dist/project-period.js';

const {request,range,build}=ProjectPeriod;
const row={id:1,title:'推荐卡排序',created:'2024-01-31',updated:'2024-02-29'};
const today='2024-03-04',page={...range('本周',today),version:'s1',cutoff:20,items:[]};
const progress={id:'first',op:'add',kind:'progress',state:'open',version:1,seq:1,text:'已经复核',
  at:'2024-03-03T16:00:00Z',origin:{kind:'message',at:'2024-03-01T09:23:45Z'}};

test('date questions never become progress notes; statements, duties, product changes and experiment queries remain distinct',()=>{
  for(const [text,key] of [['这周做了什么','本周'],['今天有什么进展','今天'],['今天的项目进展','今天'],
    ['昨天项目有什么变化？','昨天'],['上周项目进展呢？','上周'],['本周有哪些新进展？','本周'],
    ['近 7 天有哪些更新','近7天'],['总结一下本月记录','本月'],['请帮我看看这个项目上星期完成了哪些事','上周'],
    ['今天我们都做了些什么','今天'],['这周发生了什么？','本周'],['给我整理下这周的进展','本周'],['这周又发生了什么变动','本周'],
    ['今年我们做了哪些事','今年'],['前天有什么动态','前天'],['上个月的进度','上月']]){
    assert.equal(request(text),key,text);
    assert.equal(FlowMemory.classify(text),'ask',text);
    assert.equal(FlowEvidence.briefQuestion(text),'period',text);
  }
  assert.equal(ProjectPeriod.forProject('推荐卡排序这周有什么变化？',row),'本周');
  assert.equal(ProjectPeriod.forProject('AD-1 上周有什么变化？',row),'上周');
  assert.equal(ProjectPeriod.forProject('AD-2 上周有什么变化？',row),'');
  for(const t of ['今天要关注什么','昨天的数据为什么变了','今天进展不错，已复核完毕','昨天决定延后切换',
    '本周先不放量','今天状态改为暂停','今日项目进展：开发中','请发本周总结到群里','今天记录一条进展','昨天有哪些待办',
    '上周项目进展\n已解决权限问题','这周做了什么我还要再查','上周呢？'])assert.equal(request(t),'',t);
  assert.equal(FlowMemory.classify('今天记录一条进展'),'progress');
  assert.equal(FlowMemory.classify('昨天决定延后切换'),'decision');
  assert.deepEqual(ProjectRecall.plan(row,'那么上周呢？',{period:'本周'}),{demand:1,action:'period',period:'上周'});
  assert.equal(ProjectRecall.plan(row,'那么上周呢？',{}),undefined);
});
test('reports use Shanghai calendar labels, Monday to today, leap day, year change and an inclusive rolling window',()=>{
  assert.deepEqual(range('本周','2027-01-01'),{from:'2026-12-28',through:'2027-01-01'});
  assert.deepEqual(range('上周','2027-01-03'),{from:'2026-12-21',through:'2026-12-27'});
  assert.deepEqual(range('上月','2027-01-02'),{from:'2026-12-01',through:'2026-12-31'});
  assert.deepEqual(range('上月','2024-03-01'),{from:'2024-02-01',through:'2024-02-29'});
  assert.deepEqual(range('昨天','2024-03-01'),{from:'2024-02-29',through:'2024-02-29'});
  assert.deepEqual(range('近7天',today),{from:'2024-02-27',through:today});
  for(const key of ['近0天','近32天','近52天','今年','明天'])assert.equal(range(key,today),null);
});
test('save date governs a dated recap across sources, never an old message clock, scheduled review or future deadline',()=>{
  const data={...page,items:[progress,{...progress,id:'old',at:'2024-03-03T15:59:59Z',text:'本周之前'},
    {...progress,id:'other',personal:true,seq:23,text:'私人手记'}]};
  const material={docs:[{id:'draft',version:2,updated:'2024-03-04T11:20:00Z',assistant:'company',title:'项目周会文档',body:'不可复述正文'}],
    feedback:[{demandId:1,id:'one',updatedAt:'2024-03-04T11:10:00Z',text:'核对计划',status:'已处理'},
      {demandId:2,id:'two',text:'其他项目',updatedAt:'2024-03-04T00:00:00Z'},
      {demandId:1,id:'three',text:'仅到期',dueDate:today,updatedAt:'2024-02-26T11:10:00Z'}],
    refs:[{id:'ref',lines:['不要原始结果'],method:'ordinary',segment:2,at:'2024-03-04T11:06:00Z'}]};
  const result=build(row,'本周',today,data,material);
  assert.deepEqual(result.lines.map(r=>r.source.id),['draft','one','ref','first']);
  assert.equal(result.lines[1].source.status,'已处理');
  assert.equal(result.lines.at(-1).local,'2024-03-04 00:00:00');
  assert.match(result.lines.at(-1).title,/原消息 2024-03-01 17:23/);
  assert.doesNotMatch(FlowEvidence.text(result),/不可复述正文|私人手记|本周之前|其他项目|仅到期|不要原始结果/);
  assert.equal(result.cutoff,20);
  const empty=build(row,'本周',today,page,{docs:[],feedback:[],refs:[]});
  assert.match(empty.notice,/没有可见/);assert.equal(empty.lines.length,0);
  const more=build(row,'本周',today,{...page,items:Array.from({length:15},(_,i)=>({...progress,id:'id-'+i,seq:i+1}))},
    {docs:[],feedback:[],refs:[]});
  assert.equal(more.lines.length,6);assert.match(more.notice,/15 条/);
  assert.equal(more.lines[0].source.id,'id-14');
});
