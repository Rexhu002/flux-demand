import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
test('company settings and business data survive independent edits without crossing workspaces',async()=>{
  const db=openDatabase(':memory:');
  const req=(path,body)=>workspaceApi(new Request('http://local'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,template);
  try{
    const a=crypto.randomUUID(),b=crypto.randomUUID(),md=template.replace('媒体商业化示例公司','测试甲');
    for(const id of [a,b])assert.equal((await req('/api/companies',{id,markdown:md,version:0})).status,200);
    assert.equal((await req('/api/companies',{id:a,markdown:md,version:0})).status,409);
    const v={id:'one',name:'部门文档',url:'https://example.org/'},changes=[{c:'tools',k:'one',v}];
    assert.equal((await req('/api/workspace?company='+a,{revision:0,changes})).status,200);
    assert.equal((await req('/api/workspace?company='+a,{revision:0,changes})).status,409);
    assert.deepEqual((await (await req('/api/workspace?company='+a)).json()).records.tools,[v]);
    for(const q of ['','?company='+b])assert.deepEqual((await (await req('/api/workspace'+q)).json()).records.tools,[]);
    assert.equal(await (await req('/api/companies?md='+a)).text(),md);
    const edited=md.replace('primary_metric: cost','primary_metric: cvr');
    assert.equal((await req('/api/companies',{id:a,markdown:edited,version:1})).status,200);
    assert.equal(await (await req('/api/companies?md='+a)).text(),edited);
    assert.equal(await (await req('/api/companies?md=default')).text(),template);
  }finally{db.close();}
});
