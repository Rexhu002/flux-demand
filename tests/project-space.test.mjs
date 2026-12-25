import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import '../dist/project-docs.js';
const sample={id:'p-doc',title:'分段复盘',kind:'实验分析',body:'## 结论\n- **保持观察**',version:0};
const at='2026-12-21T04:00:00.000Z';
test('V2 documents guard stale versions, keep previous body, and accept empty optional content',()=>{
  const list=ProjectDocs.put([],sample,at);
  assert.throws(()=>ProjectDocs.put(list,sample,at),/新版本/);
  const next=ProjectDocs.put(list,{...list[0],body:''},at);
  assert.equal(next[0].version,2);assert.equal(next[0].previous.body,sample.body);
  assert.equal(ProjectDocs.put(next,{...next[0],body:'next'},at)[0].previous.previous,undefined);
  assert.throws(()=>ProjectDocs.put([], {...sample,body:'x'.repeat(30001)},at));
  assert.throws(()=>ProjectDocs.validate([...list,...list]));
});
test('V2 markdown renders a safe subset and leaves unsupported content inert',()=>{
  assert.equal(ProjectDocs.markdown(sample.body),'<h3>结论</h3><ul><li><strong>保持观察</strong></li></ul>');
  const html=ProjectDocs.markdown('<svg onload=alert()> [x](javascript:test) [a](https://example.org) [b](http://user:pass@example.org)');
  assert.match(html,/&lt;svg/);assert.doesNotMatch(html,/<svg|href="javascript:|href="http:\/\/user/);
  assert.match(html,/href="https:\/\/example.org\/"/);
});
test('V2 documents round-trip with authorized workspace records, omit bodies from home and reject malformed changes',async t=>{
  const db=openDatabase(':memory:'); t.after(()=>db.close());
  const projectDocs=ProjectDocs.put([],sample,at);
  const row={id:1001,state:'实验中',priority:'P1 高',owner:'',title:'项目',cat:'流量策略',created:at,updated:at,logs:[],projectDocs};
  const request=(query='',change)=>workspaceApi(new Request('https://local.test/api/workspace'+query,
    change?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(change)}:{}),db);
  const write=(revision,v)=>request('',{revision,changes:[{c:'demands',k:'1001',v}]});
  assert.equal((await write(0,row)).status,200);
  assert.equal((await write(1,{...row,projectDocs:[{...projectDocs[0],body:11}]})).status,400);
  assert.equal((await write(0,{...row,title:'过期'})).status,409);
  const saved=await (await request('?view=work')).json();
  assert.deepEqual(saved.records.demands[0].projectDocs,projectDocs);
  const home=await (await request('?view=home')).json();
  assert.equal(home.records.demands[0].projectDocs,undefined);
});

test('project follow-up records retain the source revision without copying document text',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const sourceDoc={id:sample.id,version:1};
  const feedback={id:'doc-review',text:'确认覆盖',sourceDoc,meeting:'',meetingDate:'2026-12-21',demandId:1001,
    owner:'',dueDate:'2026-12-22',status:'待跟进',createdAt:at,updatedAt:at,updates:[]};
  const post=v=>workspaceApi(new Request('https://local.test/api/workspace',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:0,changes:[{c:'feedback',k:v.id,v}]})}),db);
  for(const bad of [null,{...sourceDoc,version:0},{...sourceDoc,id:'../invalid'},{...sourceDoc,body:'unwanted'}])
    assert.equal((await post({...feedback,sourceDoc:bad})).status,400);
  assert.equal((await post(feedback)).status,200);
  const data=await (await workspaceApi(new Request('https://local.test/api/workspace?view=work'),db)).json();
  assert.deepEqual(data.records.feedback[0].sourceDoc,sourceDoc);
});
