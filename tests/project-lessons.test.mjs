import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-docs.js';
import '../dist/memory-extract.js';
import '../dist/memory-model.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/memory-context.js';
import '../dist/memory-lessons.js';
const {select,recall,topic}=FlowLessons;
const row={id:1,cat:'流量策略',placements:['推荐卡'],analysisMetric:'cost',title:'排序策略'};
const other=(id,props={})=>({row:{...row,analysisMetric:'',primaryMetric:'消耗',id,title:'相关实验 '+id,state:'实验中',...props},stages:[{number:1}]});
const shared=other(2,{placements:['推荐卡','其他']});
const note=(id,kind,state,text,result='')=>({id,kind,state,version:2,segment:1,text,result,at:'2026-12-20T12:00:00Z'});
const page={demand:2,items:[
  note('idea','hypothesis','open','没有验证的想法'),
  note('hidden','progress','open','随手写的记录'),
  note('choice','decision','open','保持原计划'),
  note('done','blocker','resolved','素材分层回传延迟','等待补齐后比较'),
  note('yes','hypothesis','supported','样本构成发生了变化','只对齐时间不够'),
  note('no','hypothesis','refuted','素材分层是唯一原因','复核后仍有差异'),
  {...note('private','decision','open','私人决定'),personal:true}
]};
test('only explicit lookups ask for experience, statements are still notes',()=>{
  for(const q of ['类似项目怎么做的？','以前哪些项目遇到过素材分层？','历史上有没有做过这个实验','其他项目「回传延迟」怎么解决的？','像以前的类似需求怎么处理','哪些同类实验未获支持？']){
    assert.equal(FlowEvidence.historyQuestion(q),true,q);assert.equal(FlowMemory.classify(q),'ask',q);
  }
  for(const q of ['项目以前怎么走到今天的？','我们做过哪些决定？','上次换组后遇到过什么问题？','之前做过一个实验，目前计划重新观察','类似项目上周也遇到了延迟']){
    assert.equal(FlowEvidence.historyQuestion(q),false,q);
  }
  assert.equal(FlowMemory.classify('类似项目上周也遇到了延迟'),'progress');
  assert.equal(topic('类似项目怎么做的？'),'');
  assert.equal(topic('其他项目遇到过素材分层吗？'),'素材分层');
  assert.equal(topic('其他项目「回传延迟」怎么解决的？'),'回传延迟');
});
test('a read is bounded, has explicit common facts and validates each source revision before showing conclusions',()=>{
  const candidates=[shared,other(1),other(3,{visibility:'private'}),other(4,{placements:[],primaryMetric:'CTR'}),
    other(5,{placements:['视频']}),other(6,{cat:'其他类别',placements:[]})];
  const selection=select(row,candidates,'以前有哪些类似项目？');
  assert.deepEqual(selection.list.map(c=>c.row.id),[2,5]);
  assert.match(selection.list[0].hit.why,/相同版位 推荐卡/);
  assert.match(selection.list[1].hit.why,/同类 流量策略.*主指标相同/);
  const list=Array.from({length:100},(_,i)=>other(i+2));
  assert.equal(select(row,list,'').list.length,16);
  assert.equal(select({...row,visibility:'private'},list,'').list.length,0);
  const old=other(7,{state:'已结束'});
  old.stages[0].conclusion='原项目结论';
  const scope=select(row,[old],'查找类似项目');
  assert.doesNotMatch(JSON.stringify(recall(scope,[])),/原项目结论/);
  const answer=recall(scope,[{demand:7,items:[]}]);
  assert.match(answer.lines[0].text,/原项目结论/);
  assert.equal(answer.lines[0].source.segment,1);
  assert.throws(()=>ProjectContext.draft(row,answer),/回查/);
});
test('show each direction, scope a lookup by an explicit topic, no unresolved or personal notes',()=>{
  const search=q=>recall(select(row,[shared],q),[page]);
  const summary=search('类似项目怎么做的？');
  assert.ok(summary.privateOnly);assert.ok(summary.lessons);
  assert.equal(summary.lines.length,4);
  assert.deepEqual(new Set(summary.lines.map(n=>n.source.memory)),new Set(['yes','no','choice','done']));
  assert.doesNotMatch(JSON.stringify(summary),/私人决定|没有验证的|随手写的/);
  const targeted=search('其他项目遇到过素材分层吗？');
  assert.deepEqual(targeted.lines.map(c=>c.source.memory),['no','done']);
  assert.match(targeted.lines[0].text,/未获支持.*\n素材分层.*\n复核记录 · 复核后仍有差异/);
  assert.match(targeted.lines[1].text,/已解决.*\n素材分层.*\n处理记录 · 等待补齐后比较/);
  assert.deepEqual(search('哪些同类项目未获支持？').lines.map(c=>c.source.memory),['no']);
  assert.deepEqual(search('其他项目「素材分层」怎么处理？').lines.map(c=>c.source.memory),['done']);
  const miss=search('以往项目遇到过错误配置吗？');
  assert.equal(miss.lines.length,0);assert.match(miss.notice,/没有找到「错误配置」/);
});
test('document source changes, deleted segments, old reviews and archived projects stay distinct',()=>{
  const old=other(8,{archived:true});
  const items=[{...note('changed','decision','open','核对素材覆盖'),doc:{id:'plan',version:2}},
    {...note('deleted','decision','open','已删除段的决定'),segment:2}];
  old.stages.push({number:2,deleted:true,conclusion:'从前的结论'});
  const r=recall(select(row,[old],''),[{demand:8,items}],()=>[{id:'plan',version:3}]);
  assert.equal(r.lines.length,1);
  assert.match(r.lines[0].title,/已归档/);
  assert.match(r.lines[0].text,/文档 v2 已更新至 v3/);
  assert.doesNotMatch(JSON.stringify(r),/已删除段|从前的结论/);
});
