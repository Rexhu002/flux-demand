import test from 'node:test';
import assert from 'node:assert/strict';
import {planPrd} from '../server/workspace-prd.mjs';

const at='2026-12-25T06:05:00Z',id='plan1';
const create={operation:'create',id,version:0,title:'推荐卡二期',body:'## 假设\n改善线索有效性\n\n[上期依据](#projects/7/docs/basis/v3)'};
const plan=(docs,input,extra={})=>planPrd(docs,{id,version:1,...input},{at,...extra});
const original=()=>plan([],create).docs;
const validate=docs=>globalThis.ProjectDocs.validate(docs);

test('PRD planning uses native editions, a literal unique target and a deterministic human-readable change span',()=>{
  const other=Object.freeze({...original()[0],id:'other',kind:'笔记'});
  const docs=Object.freeze([other,Object.freeze(original()[0])]);
  const change={operation:'replace',before:'改善线索有效性',after:'先核实 $& 与 $1\n再复核有效 CPA'};
  const result=plan(docs,change,{assistant:'company'});
  assert.deepEqual(plan(docs,change,{assistant:'company'}),result);
  assert.equal(docs[1].body,create.body);
  assert.equal(result.docs[1],other);
  validate(result.docs);
  const {preview}=result;
  assert.equal(preview.body,'## 假设\n先核实 $& 与 $1\n再复核有效 CPA\n\n[上期依据](#projects/7/docs/basis/v3)');
  assert.deepEqual([...ProjectDocs.localLinks(preview.body)],['#projects/7/docs/basis/v3']);
  assert.deepEqual(preview.diff,{line:2,removed:'改善线索有效性',added:change.after,removedLines:1,addedLines:2,truncated:false});
  assert.deepEqual([preview.previousTitle,preview.title,preview.previousVersion,preview.version,preview.kind,preview.assistant],
    [create.title,create.title,1,2,'方案','company']);
  assert.equal(result.docs[0].previous.body,create.body);
  assert.equal(result.docs[0].previous.assistant,undefined);
  assert.throws(()=>plan(result.docs,change),{status:409});
});

test('rename, full edit, append and restore preserve the previous body, version, markdown and provenance',()=>{
  const start=plan([],{...create,body:'> 公司 AI 生成\r\n\r\n## 目的\r\n'});
  const appended=plan(start.docs,{operation:'append',text:'**复核配对日**'});
  assert.equal(appended.preview.body,start.preview.body+'\r\n**复核配对日**');
  assert.equal(appended.preview.assistant,'company');
  const edited=plan(appended.docs,{operation:'edit',version:2,title:'  修订目标  ',body:'看真实转化'});
  assert.equal(edited.preview.assistant,'company');
  assert.equal(edited.preview.title,'修订目标');
  const restored=plan(edited.docs,{operation:'restore',version:3});
  assert.equal(restored.preview.version,4);
  assert.equal(restored.preview.body,appended.preview.body);
  assert.equal(restored.preview.title,create.title);
  assert.equal(restored.docs[0].previous.title,'修订目标');
  assert.equal(restored.docs[0].previous.previous,undefined);
  const renamed=plan(restored.docs,{operation:'rename',title:'复核方案',version:4});
  assert.equal(renamed.preview.version,5);
  assert.equal(renamed.preview.assistant,'company');
  assert.equal(renamed.preview.body,restored.preview.body);
  assert.equal(renamed.preview.diff.addedLines,0);
  assert.equal(renamed.preview.diff.removedLines,0);
  validate(renamed.docs);
});

test('archive and unarchive preserve the native edition and make repeated or stale actions conflict',()=>{
  const {docs}=plan(original(),{operation:'append',text:'复核'});
  const archive={operation:'archive',version:2};
  const stored=plan(docs,archive);
  assert.equal(stored.preview.archived,true);
  assert.equal(stored.preview.version,2);
  assert.equal(stored.docs[0].previous.body,create.body);
  assert.throws(()=>plan(stored.docs,archive),{status:409});
  assert.throws(()=>plan(stored.docs,{operation:'rename',version:2,title:'修改标题'}),{status:409});
  assert.throws(()=>plan(stored.docs,{operation:'unarchive'}),{status:409});
  const recovered=plan(stored.docs,{operation:'unarchive',version:2});
  assert.equal(recovered.preview.archived,false);
  assert.equal(recovered.preview.version,2);
  assert.equal(recovered.preview.body,docs[0].body);
  assert.equal(recovered.preview.diff.truncated,false);
  validate(recovered.docs);
});

test('unsafe targets, overlapping occurrences, spoofed provenance and unsupported metadata never become edits',()=>{
  const docs=plan([],{...create,body:'aaaa'}).docs;
  for(const input of [
    {operation:'append',text:''},{operation:'edit',body:'x',assistant:'company'},
    {operation:'edit',body:'x',kind:'实验分析'},{operation:'edit',body:'x',updated:at},
    {operation:'edit',body:'x',previous:docs[0]},{operation:'rename',title:'x\ny'},
    {operation:'replace',before:' ',after:''},{operation:'replace',before:'a'},
    {operation:'rename',title:' '},{operation:'delete'},{operation:'toString'},
    {...create,id:'new'},{...create,id:'x/y'},{...create,id:'fresh',title:'a'.repeat(101)},
    {operation:'edit',body:'x\0y'},{operation:'edit',body:'\ud800'},
    {operation:'append',text:'x',version:0}
  ])assert.throws(()=>plan(docs,input),{status:400});
  for(const input of [create,{operation:'replace',before:'aaa',after:'y'},{operation:'restore'},
    {operation:'replace',before:'missing',after:''},{operation:'edit',body:'aaaa'}])
    assert.throws(()=>plan(docs,input),{status:409});
  assert.throws(()=>plan([{...docs[0],kind:'笔记'}],{operation:'edit',body:'覆盖'}),{status:404});
  assert.throws(()=>plan([],{operation:'restore'}),{status:404});
  assert.throws(()=>plan([],{...create},{assistant:'invalid'}),{status:400});
  assert.equal(docs[0].body,'aaaa');
  assert.equal(plan(docs,{operation:'replace',before:'aaaa',after:''}).preview.body,'');
});

test('changed-span clipping never truncates the proposed document and all native size limits apply',()=>{
  const initial=plan([],{...create,body:'a'.repeat(1499)+'🌕'+'x'.repeat(20000)});
  const body='a'.repeat(30000);
  const changed=plan(initial.docs,{operation:'edit',body});
  assert.equal(changed.preview.body,body);
  assert.equal(changed.docs[0].body,body);
  assert.equal(changed.preview.diff.removed.length,1499);
  assert.equal(changed.preview.diff.added.length,1500);
  assert.equal(changed.preview.diff.truncated,true);
  assert.throws(()=>plan(changed.docs,{version:2,operation:'append',text:'多一行'}),{status:400});
  const many=Array.from({length:30},(_,i)=>({...original()[0],id:'p'+i}));
  assert.throws(()=>plan(many,create),{status:400});
  const full=many.slice(0,3).map(d=>({...d,body:'字'.repeat(30000)}));
  assert.throws(()=>plan(full,{...create,body:'字'.repeat(11000)}),{status:400});
  const nearLimit=[...full,...original()];
  nearLimit.at(-1).body+='字'.repeat(Math.floor((300000-new TextEncoder().encode(JSON.stringify(nearLimit)).length)/3));
  validate(nearLimit);
  assert.throws(()=>plan(nearLimit,{operation:'archive'}),{status:400});
});

test('company references outrank local summaries and restoring an edition restores its actual attribution',()=>{
  const local=plan(original(),{operation:'append',text:'实验摘要'},{assistant:'local'});
  const mixed=plan(local.docs,{operation:'append',text:'模型草稿',version:2},{assistant:'company'});
  assert.equal(mixed.preview.assistant,'company');
  assert.equal(mixed.docs[0].previous.assistant,'local');
  const restored=plan(mixed.docs,{operation:'restore',version:3});
  assert.equal(restored.preview.assistant,'local');
  assert.equal(restored.docs[0].previous.assistant,'company');
  const human=plan(local.docs,{operation:'restore',version:2});
  assert.equal(human.preview.assistant,undefined);
  assert.equal(human.docs[0].previous.assistant,'local');
});
