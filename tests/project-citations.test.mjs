import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/project-docs.js';
import '../dist/project-citations.js';
import '../dist/project-doc-review.js';

const {reference,batch,describe}=globalThis.ProjectCitations;
const link=(type,id,version='1',project='1001')=>reference(1001,['',project,type,id,version]);
test('readers compare pinned references and live follow-ups only in this project',()=>{
  assert.deepEqual(link('memory','decision_1'),{type:'memory',id:'decision_1',version:1});
  assert.deepEqual(link('docs','plan','2'),{type:'docs',id:'plan',version:2});
  assert.deepEqual(reference(1001,['','1001','follow','f-a1']),{type:'follow',id:'a1'});
  for(const route of [null,[],['','1001','memory','list',null,{}],['','1001','follow','r-any'],['','1001','docs','plan']])
    assert.equal(reference(1001,route),undefined);
  for(const args of [['memory','a','2','2000'],['memory','a','01'],['memory','x','9007199254740993'],
    ['memory','a,other'],['follow','f-x','1'],['docs','a'.repeat(65)],['memory','a'.repeat(81)]])
    assert.equal(link(...args),undefined);
});
test('one bounded request deduplicates across versions, separates tasks and never requests documents',()=>{
  const docs=link('docs','ignored');
  const first=link('memory','a'),second=link('memory','a','2'),task={type:'follow',id:'a'};
  const {params,skipped}=batch([docs,first,second,task]);
  assert.deepEqual(params,{view:'versions',threads:'a',feedback:'a'});assert.equal(skipped,false);
  const full=Array.from({length:30},(_,i)=>link('memory','n'+i));
  assert.equal(batch([...full,full[4],docs]).skipped,false);
  const capped=batch([...full,task]);
  assert.ok(capped.skipped);assert.equal(capped.keys.size,30);assert.equal(capped.params.feedback,undefined);
  assert.equal(capped.params.threads.split(',').length,30);
});
test('version badges are factual, a withdrawn thread never suggests opening its newer text',()=>{
  const n=link('memory','a'),doc=link('docs','intro'),task={type:'follow',id:'task'};
  assert.equal(describe(n,{version:1,state:'open'}),null);
  assert.equal(describe(doc,{version:1}),null);
  assert.match(describe(n,null).text,/不可见/);
  assert.equal(describe(n,{version:3,state:'withdrawn'}).latest,undefined);
  assert.match(describe(n,{version:2,state:'refuted'}).text,/未获支持.*v2/);
  assert.match(describe(n,{version:2,state:'resolved'}).text,/已解决.*v2/);
  assert.equal(describe(n,{version:2,state:'open'}).latest,2);
  assert.doesNotMatch(describe(n,{version:2,state:'unknown'}).text,/undefined|unknown/);
  assert.equal(describe(doc,{version:2,previous:{version:1}}).issue,false);
  assert.match(describe(doc,{version:3,previous:{version:2},archived:true}).text,/旧版未保留.*已归档.*查看新版 v3/);
  assert.match(describe(doc,{version:1,archived:true}).text,/归档/);
  assert.deepEqual(describe(task,{status:'已处理'}),{text:'当前 · 已处理',live:true});
  assert.doesNotMatch(describe(task,{status:'untrusted'}).text,/untrusted/);
});

test('reverse links count each retained document once, distinguish versions and only use real same-project Markdown links',t=>{
  const previous=globalThis.ProjectSpace;
  t.after(()=>{globalThis.ProjectSpace=previous;});
  globalThis.ProjectSpace={route:href=>/^#projects\/(\d+)\/(memory|docs)\/([a-z0-9_-]+)\/v(\d+)$/.exec(href)};
  const current={id:'n',version:2},cite='[手记](#projects/1001/memory/n/v1)',second=cite.replace('v1','v2');
  const docs=[
    {id:'a',title:'更新后的方案',version:3,body:'无此引用',previous:{version:2,body:cite}},
    {id:'b',title:'原交接',version:1,body:'> '+cite,archived:true},
    {id:'c',title:'新记录',version:2,body:[cite,second,second,cite.replace('v1','v50')].join('\n')},
    {id:'d',title:'手工提及',version:2,body:['手记 v1','#projects/1001/memory/n/v1',cite.replace('1001','1002'),
      cite.replace('memory','docs'),cite.replace('#projects','https://example.invalid/#projects'),'**'+cite+'**',String.fromCharCode(96)+cite+String.fromCharCode(96)].join('\n')}
  ];
  const {index,referring,label}=ProjectCitations;
  const list=index({id:1001},docs);
  const all=referring(list,current);
  assert.deepEqual(all.map(v=>[v.id,v.versions]),[['c',[2,1]],['b',[1]]]);
  assert.deepEqual(referring(list,current,true).map(v=>[v.id,v.versions]),[['c',[2]]]);
  assert.equal(referring(list,{id:'unknown',version:1}).length,0);
  assert.match(label(all[0]),/v2、v1/);
  assert.match(label(all[1]),/已归档/);
  assert.doesNotMatch(JSON.stringify(all),/正文|body|previous|手工提及/);
});

test('a document review prompt must ask about outdated references, not create a document or find note uses',()=>{
  const {question}=ProjectDocReview;
  for(const v of ['哪些文档需要更新？','检查文档引用','文档依据有变化吗','看看本项目还有哪些简报需要复核？'])
    assert.ok(question(v),v);
  for(const v of ['今天更新了文档','帮我写文档','哪些文档引用了这条记录？','更新决定','文档里有什么？','哪些文档需要更新？提交变更'])
    assert.ok(!question(v),v);
});

test('catalog checks only live citations, groups issues per document and acknowledges incomplete coverage',t=>{
  const previous=globalThis.ProjectSpace;
  t.after(()=>{globalThis.ProjectSpace=previous;});
  globalThis.ProjectSpace={route:href=>/^#projects\/(\d+)\/(memory|docs)\/([a-z0-9_-]+)\/v(\d+)$/.exec(href)};
  const row={id:1001},cite=(id,n=1)=>'[记录](#projects/1001/memory/'+id+'/v'+n+')';
  const doc=(id,...refs)=>({id,updated:'2026-12-18',version:1,title:id,body:refs.join('\n')});
  const docs=[doc('对照留档',cite('a'),cite('a',2)),doc('已存交接',cite('a'),cite('a')),
    doc('观察期',cite('b'),cite('a'),cite('future',5),cite('unseen')),doc('未查',cite('skipped')),
    {...doc('历史资料',cite('b'),cite('archive')),archived:true}];
  const {entries,changes,coverage,reasons}=ProjectDocReview;
  const list=entries(row,docs),heads=[{id:'a',version:2,state:'open'},{id:'b',version:3,state:'withdrawn'},
    {id:'future',version:1,state:'open'}];
  const {keys}=batch(list.slice(0,4)),result=changes(list,heads,keys);
  assert.equal(result.total,5);assert.equal(result.checked,4);
  assert.match(coverage(result),/4\/5/);
  assert.deepEqual(result.docs.map(d=>d.id),['观察期','已存交接']);
  assert.match(reasons(result.docs[0]),/1 条手记已撤回.*1 条手记有新版.*2 条引用暂不可核对/);
  assert.equal(reasons(result.docs[1]),'1 条手记有新版');
  assert.doesNotMatch(JSON.stringify(result),/body|#projects|对照留档|skipped|历史资料/);
});
