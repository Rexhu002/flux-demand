import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/project-citations.js';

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
