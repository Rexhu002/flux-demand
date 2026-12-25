import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-docs.js';
import '../dist/memory-model.js';
import '../dist/project-citations.js';
import '../dist/memory-extract.js';
import '../dist/project-paper.js';

const {question,read}=ProjectPaper;
const row={id:1001},doc={id:'minutes',title:'回收会议',version:2,kind:'会议纪要',
  body:'## 已确认事项\r\n- 复核有效日\r\n\r\n## 待跟进\r\n- 核对分区\r\n- [x] 已完成\r\n> 待办：演示\r\n## 待验证\r\n- 差异可能来自覆盖'};
const parse=(d,mode='summary',list=[],items=[])=>ProjectPaper.page(read(row,d,mode,[d],{list,other:false},{items,feedback:[]},ProjectCitations.batch(list)));
test('reader questions refer specifically to the open document, never generic project tasks or change requests',()=>{
  for(const [q,mode] of [
    ['这篇文档还有哪些待办？','follow'],['本次纪要的决定是什么','decision'],['请帮我修改这份文档',''],
    ['本文有哪些假设？','hypothesis'],['这份材料有哪些要点','summary'],['核对本文的依据','sources'],
    ['当前文档的进展','progress'],['这份方案的卡点','blocker'],['这周做了什么？',''],
    ['项目有哪些待办',''],['文档引用有变化吗',''],['状态改为暂停',''],['这篇文档的决定改为取消','']
  ])assert.equal(question(q),mode,q);
});
test('local document answers use original line numbers and the same candidate definitions as the document reader',()=>{
  const result=parse(doc);
  assert.deepEqual(result.lines.map(r=>[r.source.line,r.source.id,r.source.version,r.text]),
    [[2,'minutes',2,'复核有效日'],[5,'minutes',2,'核对分区'],[9,'minutes',2,'差异可能来自覆盖']]);
  assert.deepEqual(parse(doc,'follow').lines.map(r=>r.source.line),[5]);
  assert.equal(result.paper.reviewOnly,false);
  assert.match(parse(doc,'blocker').notice,/未找到明确的阻塞/);
  const html=ProjectDocs.markdown(doc.body,true);
  assert.match(html,/<li data-vw-line="5">核对分区<\/li>/);
  assert.doesNotMatch(ProjectDocs.markdown(doc.body),/data-vw-line/);
  const outline=parse({...doc,body:'~~~\n## 示例\n~~~\n## 业务背景\n普通文字\n## 结果'});
  assert.deepEqual(outline.lines.map(r=>r.source.line),[4,6]);
  const many=parse({...doc,body:Array.from({length:9},(_,i)=>'待办：核对素材 '+i).join('\n')});
  assert.equal(many.lines.length,6);assert.match(many.notice,/共 9 条/);
});
test('derived drafts and stale links expose citation status only, never turn withdrawn words into active claims',()=>{
  for(const assistant of ['local','company']){
    const reply=parse({...doc,assistant},'decision');
    assert.ok(reply.paper.reviewOnly);
    assert.doesNotMatch(JSON.stringify(reply),/复核有效日|差异可能来自覆盖/);
  }
  const stale=parse(doc,'summary',[
    {type:'memory',id:'r',version:1},{type:'memory',id:'s',version:1},{type:'docs',id:'other',version:1}
  ],[{id:'r',state:'withdrawn',version:2},{id:'s',state:'open',version:3}]);
  assert.match(stale.notice,/3 条需回看/);
  assert.match(JSON.stringify(stale.lines),/已撤回.*新版 v3.*来源不可见/);
  assert.doesNotMatch(JSON.stringify(stale),/复核有效日|差异可能来自覆盖/);
  assert.equal(parse(doc,'sources').paper.reviewOnly,true);
});

test('edited task text keeps its document-specific source, other records do not match and duplicates are not guessed',()=>{
  const work={demandId:row.id,id:'taskA',text:'核对修改后的事项',status:'已处理',sourceDoc:{id:doc.id,version:1},
    sourceDocMark:FlowExtract.taskKey(doc,'核对分区')};
  const candidate={text:'核对分区'};
  const legacy={...work,id:'legacy',text:candidate.text,sourceDocMark:undefined};
  const others=[{...work,demandId:7},{...work,sourceDoc:{id:'other',version:1}},
    {...work,sourceDoc:{id:doc.id,version:3}},{...work,text:candidate.text,sourceDocMark:FlowExtract.taskKey(doc,'另一行')}];
  const inspect=(tasks,mark=FlowMemory.workMark(tasks),create=true)=>
    ProjectPaper.attachWork(parse(doc,'follow'),row,doc,tasks,mark,create).lines[0];
  const line=inspect([work,...others]);
  assert.match(line.title,/已处理.*源自 v1/);
  assert.equal(line.text,candidate.text);
  assert.equal(line.source.offer,undefined);
  assert.equal(line.task.id,'taskA');
  assert.equal(inspect([legacy]).task.id,legacy.id);
  const conflict=inspect([work,{...legacy,status:'跟进中'}]);
  assert.match(conflict.title,/已处理 1\/2/);
  assert.equal(conflict.task.id,undefined);
  assert.equal(conflict.source.offer,undefined);
  assert.equal(inspect(others).source.offer,true);
  assert.equal(inspect(others,FlowMemory.workMark(others),false).source.offer,undefined);
  assert.equal(inspect(others,'').source.offer,undefined);
  assert.notEqual(FlowMemory.workMark([work]),FlowMemory.workMark([{...work,sourceDocMark:'different'}]));
  assert.throws(()=>inspect([work],FlowMemory.workMark([])),e=>e.staleWorkspace);
});

test('long minutes filter before pagination, including mixed tasks and retaining a single final item',()=>{
  const all=Array.from({length:13},(_,i)=>({text:String(i+1),...(i===1?{done:true,task:{id:'t'}}:i===5?{task:{id:'f'}}:{})}));
  const page=(filter,index)=>ProjectPaper.page({lines:all,paper:{mode:'follow',workMark:'v'},notice:''},filter,index);
  assert.deepEqual(page('all',2).lines.map(r=>r.text),['13']);
  assert.match(page('all',2).notice,/第 13 条/);
  assert.deepEqual(page('missing',1).lines.map(r=>r.text),['9','10','11','12','13']);
  assert.deepEqual(page('done',3).lines.map(r=>r.text),['2']);
  assert.deepEqual(page('open',0).lines.map(r=>r.text),['1','3','4','5','6','7']);
  assert.deepEqual(ProjectPaper.move('还有呢',page('open',0).paper),{filter:'open',index:1});
  assert.equal(ProjectPaper.move('还有呢',page('open',1).paper),undefined);
  assert.equal(ProjectPaper.filterFor('本文有哪些未登记的待办'), 'missing');
  assert.equal(ProjectPaper.filterFor('只看尚未处理'), 'open');
  assert.equal(ProjectPaper.filterFor('已处理'), 'done');
});
