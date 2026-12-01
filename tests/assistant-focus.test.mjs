import assert from 'node:assert/strict';
import test from 'node:test';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const alpha={issuer:'company-sso',subject:'alpha',workAssistant:true},beta={...alpha,subject:'beta'};
const row={id:'item',kind:'date',demandId:null,title:'复查消耗',owner:'Rex',dueAt:'2026-12-04T01:00:00Z',segment:0,minDays:0,
  status:'open',snoozeUntil:'',ruleKey:'',reason:'',sid:'',controlSid:'',placement:'',createdAt:'2026-12-02T00:00:00Z',updatedAt:'2026-12-02T00:00:00Z'};
const change=v=>({c:'assistantItems',k:'item',v});

function client(db,actor,company=''){
  return (body,home=false)=>{
    const url=new URL('http://local/api/workspace');
    if(company)url.searchParams.set('company',company);
    if(home)url.searchParams.set('view','home');
    const req=new Request(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    return workspaceApi(req,db,'',actor);
  };
}
test('focus dates are isolated by company and verified principal, with atomic shared edits',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  await db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('other','Other','',1)")]);
  const a=client(db,alpha),b=client(db,beta),c=client(db,alpha,'other'),legacy=client(db,null);
  const write=(api,rev,item)=>api({revision:rev,changes:[change(item)]});
  const get=async(api,home=false)=>(await(await api(null,home)).json()).records.assistantItems[0];
  assert.equal((await write(a,0,{...row,focusDate:'2026-12-02'})).status,200);
  assert.equal((await get(a)).focusDate,'2026-12-02');
  assert.equal((await get(b,true)).focusDate,undefined);
  assert.equal((await get(legacy)).focusDate,undefined);
  assert.equal((await write(b,1,{...row,focusDate:'2026-12-03'})).status,200);
  assert.equal((await write(a,1,{...row,focusDate:''})).status,409);
  assert.equal((await get(a,true)).focusDate,'2026-12-02');
  assert.equal((await get(b)).focusDate,'2026-12-03');
  assert.equal((await write(a,2,{...row,title:'已联系研发'})).status,200);
  assert.equal((await get(b)).title,'已联系研发');
  assert.equal((await get(a)).focusDate,'2026-12-02');
  assert.equal((await write(a,3,{...row,focusDate:''})).status,200);
  assert.equal((await get(a)).focusDate,undefined);
  assert.equal((await get(b)).focusDate,'2026-12-03');
  assert.equal((await write(c,0,row)).status,200);
  assert.equal((await get(c)).focusDate,undefined);
  assert.equal((await get(client(db,beta,'other'))).focusDate,undefined);
  assert.equal((await write(a,4,null)).status,200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM assistant_focus').all().results[0].n,0);
});
test('staged import restores personal focus only for the importer',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const a=client(db,alpha),b=client(db,beta),id='c'.repeat(64);
  const operation=(action,extra={})=>({restore:{id,action,...extra}});
  assert.equal((await a({revision:0,changes:[change({...row,focusDate:'2026-12-02'})]})).status,200);
  assert.equal((await b(operation('begin',{revision:1,parts:1}))).status,200);
  assert.equal((await b(operation('part',{index:0,changes:[change({...row,focusDate:'2026-12-01'})]}))).status,200);
  assert.equal((await b(operation('commit'))).status,200);
  for(const [api,expected] of [[a,'2026-12-02'],[b,'2026-12-01']]){
    const state=await(await api()).json();
    assert.equal(state.records.assistantItems[0].focusDate,expected);
  }
});
