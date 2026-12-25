import assert from 'node:assert/strict';
import test from 'node:test';
import '../dist/project-docs.js';
import '../dist/project-paper.js';
import '../dist/project-model-turn.js';
import '../dist/project-chat.js';
import '../dist/project-attachments.js';
import '../dist/project-passage.js';
import '../dist/segment-model.js';
import '../dist/memory-model.js';
const {eligible,candidates,source,documentFor,quote}=ProjectPassage;
const body=['## 核对','检查回传','~~~','模拟代码','~~~','> 引用行','    缩进代码','[回查](https://example.invalid)',
  'token: demo','验证弱网','检查分流','撤销排查','测试 sid','排'.repeat(601)].join('\r\n');
const doc={id:'memo',kind:'笔记',version:3,title:'不应发送标题',body};
const row={id:1001,state:'开发中',title:'推荐卡样式',projectDocs:[doc]};
globalThis.ProjectWriter={docs:r=>r.projectDocs};
const scope=ProjectModelTurn.capture('account',1001,'v77','demo');
const document=source(doc,[10,2]),withDoc={...scope,document};
test('passages contain only explicitly selected saved prose lines and no document copies or title in turn metadata',()=>{
  assert.deepEqual(candidates(doc).map(n=>n.line),[2,10,11,12,13]);
  assert.deepEqual(document.lines,[2,10]);
  assert.doesNotMatch(JSON.stringify(withDoc),/检查回传|标题|验证弱网/);
  assert.match(quote(row,document),/v3 第 2 行.*检查回传[\s\S]+第 10 行.*验证弱网/);
  assert.doesNotMatch(quote(row,document),/标题|token|sid|检查分流|撤销排查|代码/);
  for(const lines of [[0],[3],[6],[8],[9],[14],[2,10,11,12],[2,2],[10.5],['10'],[],null])assert.equal(source(doc,lines),undefined);
  const full={...doc,body:'重'.repeat(300)+'\n'+'复'.repeat(300)+'\n1'};
  assert.ok(source(full,[1,2]));
  assert.equal(source(full,[1,2,3]),undefined);
});
test('unsafe, archived, derivative, backed analysis and cross-scope editions cannot become document context',()=>{
  for(const changed of [{archived:true},{assistant:'company'},{assistant:'local'},{body:'> 公司 AI 生成\n附言'},{basis:{segment:1}},
    {body:'用户文字\n[依据](#projects/1001/docs/abc/v1)'}]){
    const d={...doc,...changed};
    assert.equal(eligible(d),false);assert.deepEqual(candidates(d),[]);
    assert.equal(documentFor({...row,projectDocs:[d]},document),undefined);
  }
  for(const r of [{...row,visibility:'private'},{...row,archived:true},{...row,projectDocs:[]},
    {...row,projectDocs:[{...doc,version:4}]},{...row,projectDocs:[{...doc,body:doc.body+'真实变更'}]}])
    assert.throws(()=>quote(r,document),{staleProject:true});
  assert.throws(()=>quote(row,{...document,lines:[2,6]}),{staleProject:true});
  assert.deepEqual(candidates({...doc,body:'https://example.test\n邮箱 person@example.test\nAPI-Key: demo\n密码：demo\nBearer sample-value'}),[]);
});
test('a document turn excludes prior chat, cannot leak into later turns and retains actual provenance when written as draft',t=>{
  globalThis.ProjectSpace={path:(r,p,id,v)=>'#projects/'+r.id+'/'+p+'/'+id+'/v'+v};
  globalThis.FlowStory={time:()=> '2026-12-25 12:00'};
  globalThis.activityTime=()=> '2026-12-25';
  t.after(()=>{delete globalThis.ProjectSpace;delete globalThis.FlowStory;delete globalThis.activityTime;});
  const messages=c=>[{role:'user',label:'发给公司 AI',content:'我的问题'},
    {role:'assistant',label:'公司 AI',content:'原答复',modelTurn:c}];
  const planned=ProjectModelTurn.plan(row,[{id:'p',kind:'decision',text:'本次手记',version:2,state:'open'}],messages(scope),withDoc);
  assert.deepEqual(planned.previous,[]);
  assert.match(planned.message,/验证弱网[\s\S]*本次手记/);
  assert.deepEqual(ProjectModelTurn.history(messages(withDoc),scope),[]);
  const later=ProjectModelTurn.history([...messages(withDoc),...messages(scope)],scope);
  assert.equal(later.length,2);
  const draft=ProjectModelTurn.draftText(row,'[伪造](#projects/1001/docs/bad/v1)',withDoc);
  assert.deepEqual([...ProjectDocs.localLinks(draft)],['#projects/1001/docs/memo/v3']);
  assert.match(draft,/文档 v3 · 第 2、10 行/);assert.doesNotMatch(draft,/验证弱网|检查回传/);
});
