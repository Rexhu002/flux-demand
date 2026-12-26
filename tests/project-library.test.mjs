import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-docs.js';
import '../dist/project-paper.js';
import '../dist/project-library.js';
import '../dist/memory-model.js';

const {parse,search,move,read,current}=ProjectLibrary;
const entry=(id,body,extra={})=>({id,version:3,title:'复核会',kind:'会议纪要',updated:'2026-12-01T00:00:00Z',body,...extra});
test('explicit project document search keeps punctuation and outranks status and traffic keywords',()=>{
  for(const [q,kind,term] of [
    ['哪份纪要里提到过「放量前核对弱网素材」？','会议纪要','放量前核对弱网素材'],
    ['请帮我在项目文档里搜索 A/B SID-7','','A/B SID-7'],
    ['「流量改为 10%」在哪份文档里？','','流量改为 10%'],
    ['搜文档：AD-0008 转开发中','','AD-0008 转开发中'],
    ['哪几篇分析稿写过“显著差异”','实验分析','显著差异'],
    ['搜笔记：『更新』','笔记','更新'],
    ['哪一篇方案里讨论过版本？','方案','版本']
  ]){
    assert.deepEqual(parse(q),{kind,term},q);
    assert.equal(FlowMemory.classify(q),'ask',q);
  }
  for(const text of ['搜文档','搜文档：','新建文档','项目进度','哪些文档有引用更新','哪些文档有变化？','哪份文档引用过这条手记',
    '本文的待办','参考文档里的配置改为暂停','切换 SID','查找文档：第一行\n第二行','搜文档：'+'长'.repeat(121)])assert.equal(parse(text),undefined,text);
});
test('matches first literal prose line in current saved docs, excluding code, quote, hidden URLs and linked or AI derived content',()=>{
  const body=['> A/B 内容','~~~code','A/B 旧例','~~~','    A/B 缩进','[字段](https://example.test/A/B)',
    '## 分组','- 对照 **Ａ／Ｂ**   口径','A/B 第二处'].join('\r\n');
  const docs=[entry('a',body),entry('b','A/B',{archived:true}),entry('c','A/B',{assistant:'local'}),
    entry('d','> 公司 AI 生成\nA/B'),entry('e','[回查](#projects/1001/memory/abc/v3)\nA/B'),entry('f','提示',{title:'A/B 复核'}),
    entry('g','无',{previous:[{body:'A/B'}]}),entry('h','示例 AB',{kind:'笔记'})];
  const r=search(docs,{term:'a/b'});
  assert.deepEqual(r.lines.map(i=>[i.source.id,i.source.line]),[['a',8],['e',2],['f',undefined]]);
  assert.equal(r.lines[0].text,'对照 Ａ／Ｂ 口径');
  assert.match(r.notice,/已查 7 份文档.*2 份助理稿/);
  assert.equal(r.lines[0].source.mark,ProjectPaper.mark(docs[0]));
  assert.equal(search(docs,{term:'ab',kind:'会议纪要'}).lines.length,0);
  assert.equal(search(docs,{term:'example.test'}).lines.length,0);
});
test('prose excerpts are bounded, newest first, with stable paging and no search from ungrounded follow-ups',()=>{
  const docs=Array.from({length:12},(_,n)=>entry('item-'+n,'前'.repeat(250)+'复核原始口径'+'后'.repeat(120),
    {updated:new Date(Date.UTC(2026,11,n+1)).toISOString()}));
  const result=search(docs,{term:'复核原始口径'});
  assert.equal(result.lines.length,5);
  assert.equal(result.lines[0].source.id,'item-11');
  assert.ok(result.lines[0].text.length<135);
  assert.match(result.lines[0].text,/^…前+复核原始口径后+…$/);
  assert.equal(move('还有呢？'),undefined);
  assert.equal(move('更多文档',result.library).offset,5);
  const last=search(docs,result.library,10);
  assert.equal(last.lines.length,2);
  assert.equal(move('下一页',last.library),undefined);
  assert.equal(move('上页文档',last.library).offset,5);
  assert.equal(move('改为暂停',last.library),undefined);
});
test('only project versions go over the wire, a changed version or failed permission check never returns cached matches',async t=>{
  const requests=[],docs=[entry('doc','材料原文')],row={id:1001};
  const store={expected:'v1',current:()=>true,load:async q=>{requests.push(q);return {version:'v1',personal:false,archived:false};}};
  globalThis.FlowMemoryStore={open:()=>store};
  globalThis.workspaceState={access:{}};
  globalThis.ProjectWriter={docs:()=>docs};
  t.after(()=>{delete globalThis.FlowMemoryStore;delete globalThis.workspaceState;delete globalThis.ProjectWriter;});
  const result=await read(row,{term:'原文'});
  assert.deepEqual(requests,[{view:'versions'}]);
  assert.ok(current(row,result));
  docs[0].body='最新内容';
  assert.ok(!current(row,result));
  assert.match((await read(row,result.library)).notice,/范围有变化/);
  store.expected='v2';
  await assert.rejects(read(row,result.library),{staleWorkspace:true});
  store.load=async()=>{throw Object.assign(new Error('not authorized'),{status:403});};
  await assert.rejects(read(row,result.library),{staleEvidence:true});
  workspaceState.access.restricted=true;
  store.load=async()=>{throw Error('must not be called');};
  await assert.rejects(read(row,result.library),{staleWorkspace:true});
});
test('adding a project link never hides surrounding saved prose or promotes the quoted title to a fact',()=>{
  const term='需要核对线索去重',link='[待核实依据](#projects/3/memory/n1/v1)';
  for(const body of [term+'\n'+link,link+'\n'+term,term+' '+link,link+' '+term]){
    const d=entry('doc',body);
    const result=search([d],{term});
    assert.equal(result.lines.length,1);
    assert.equal(result.lines[0].text,term);
    for(const term of ['待核实依据','n1','projects/3'])assert.equal(search([d],{term}).lines.length,0);
    assert.equal(search([{...d,assistant:'company'}],{term}).lines.length,0);
  }
});
