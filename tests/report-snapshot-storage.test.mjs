import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
const snapshot={id:'r-'+'0'.repeat(64),mode:'day',start:'2026-12-01',end:'2026-12-01',through:'2026-12-01',
  scope:'实验中',comparison:{kind:'weekAgo',start:'2026-11-24',end:'2026-11-24'},markdown:'# 日报\n\n回收数据。',savedAt:'2026-12-01T08:00:00Z'};
const revised={...snapshot,id:'r-'+'1'.repeat(64),markdown:'# 日报\n\n修订后的回收数据。'};
const legacy={id:'old',mode:'week',start:'2026-11-23',end:'2026-11-29',scope:'全部',savedAt:snapshot.savedAt,markdown:'# 旧周报'};
function request(db,path,body){
  const init=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  return workspaceApi(new Request('https://local'+path,init),db,template);
}
const importOne=(revision,row)=>({revision,changes:[{c:'reportHistory',k:row.id,v:row}]});

test('concurrent append, retry, workspace CAS and old backup imports preserve all saved reports after restart',async()=>{
  const tmp=mkdtempSync(join(tmpdir(),'reports-')),file=join(tmp,'workspace.sqlite');
  let db=openDatabase(file);
  const api=body=>request(db,'/api/workspace',body);
  try{
    const results=await Promise.all([snapshot,revised,{...snapshot,savedAt:'2026-12-02T08:00:00Z'}].map(row=>api({appendReport:row})));
    assert.deepEqual(results.map(r=>r.status),[201,201,200]);
    assert.deepEqual(await results[2].json(),{added:false,record:snapshot});
    assert.equal((await api({appendReport:{...snapshot,markdown:'另一个内容'}})).status,409);
    assert.equal((await api({appendReport:{...snapshot,comparison:{kind:'custom',start:'2026-11-22',end:'2026-11-24'}}})).status,400);
    assert.equal((await api(importOne(0,legacy))).status,200);
    const other={id:'another',name:'无关记录',url:'https://example.org/'};
    assert.equal((await api({revision:0,changes:[{c:'tools',k:other.id,v:other}]})).status,409);
    assert.equal((await api({revision:1,changes:[{c:'tools',k:other.id,v:other},{c:'reportHistory',k:snapshot.id,v:{...snapshot,markdown:'覆盖'}}]})).status,409);
    assert.equal((await api({revision:1,changes:[{c:'reportHistory',k:snapshot.id,v:null}]})).status,409);
    db.close();db=openDatabase(file);
    const saved=await (await api()).json();
    assert.equal(saved.revision,1);
    assert.deepEqual(saved.records.tools,[]);
    assert.deepEqual(saved.records.reportHistory,[legacy,snapshot,revised]);
  }finally{db.close();rmSync(tmp,{recursive:true,force:true});}
});

test('each company keeps its own immutable versions',async()=>{
  const db=openDatabase(':memory:');
  try{
    const company=crypto.randomUUID(),path='/api/workspace?company='+company;
    assert.equal((await request(db,path,{appendReport:snapshot})).status,404);
    assert.equal((await request(db,'/api/companies',{id:company,version:0,markdown:template})).status,200);
    assert.equal((await request(db,path,{appendReport:snapshot})).status,201);
    assert.equal((await request(db,path,{appendReport:snapshot})).status,200);
    assert.equal((await request(db,path,importOne(0,legacy))).status,200);
    assert.equal((await request(db,path,importOne(1,{...legacy,markdown:'替换历史'}))).status,409);
    assert.equal((await (await request(db,path)).json()).records.reportHistory.length,2);
    assert.deepEqual((await (await request(db,'/api/workspace')).json()).records.reportHistory,[]);
  }finally{db.close();}
});

test('browser snapshots from two tabs coexist with legacy arrays, other saved collections and backup imports',async()=>{
  const source=readFileSync(new URL('../dist/database.js',import.meta.url),'utf8');
  const store=new Map([['flowdesk-demo-library-a',JSON.stringify({reportHistory:[legacy],boardViews:[]})]]);
  const localStorage={get length(){return store.size;},key:i=>[...store.keys()][i]??null,getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)};
  async function open(companyId){
    const ctx=vm.createContext({companyId,demoMode:true,localStorage,document:{addEventListener(){},querySelector:()=>({})},loadCompanyProfile(){},readCompanyDirectory(){},
      loadHiveDemo:()=>({revision:0,records:{demands:[],tools:[],revenue:[]}}),hiveFixture:{asOf:'2026-12-01'},esc:String,rankPool:a=>a,readDemands:JSON.parse,rows:[],render(){},toast(){}});
    vm.runInContext(source,ctx);
    await vm.runInContext('startWorkspace()',ctx);
    return ctx;
  }
  const a=await open('a'),b=await open('a');
  a.one=snapshot;b.two=revised;
  assert.deepEqual(await Promise.all([vm.runInContext('persistReportSnapshot(one)',a),vm.runInContext('persistReportSnapshot(two)',b)]),[true,true]);
  assert.equal(await vm.runInContext('persistReportSnapshot({...one,savedAt:"2026-12-02T12:00:00Z"})',a),false);
  const reopened=await open('a');
  reopened.copy={...snapshot,savedAt:'2026-12-02T12:00:00Z'};
  await vm.runInContext('writeCollections({boardViews:[]})',reopened);
  await vm.runInContext('mergeBackup({demands:[],tools:[],revenue:[],reportHistory:[copy]})',reopened);
  const saved=vm.runInContext('JSON.stringify(databaseRecords("reportHistory"))',await open('a'));
  assert.deepEqual(JSON.parse(saved),[legacy,snapshot,revised]);
  assert.equal(vm.runInContext('databaseRecords("reportHistory").length',await open('b')),0);
});

test('briefing marks target one visible company version and preserve its archived content',async()=>{
  const db=openDatabase(':memory:'),company=crypto.randomUUID(),path='/api/workspace?company='+company;
  const mark=used=>({markReport:{id:snapshot.id,used}});
  try{
    await request(db,'/api/companies',{id:company,version:0,markdown:template});
    await request(db,'/api/workspace',{appendReport:snapshot});
    for(const row of [snapshot,revised])await request(db,path,{appendReport:row});
    assert.equal((await request(db,path,mark(true))).status,200);
    const versions=(await (await request(db,path)).json()).records.reportHistory;
    assert.deepEqual(versions,[{...snapshot,usedForBriefing:true},revised]);
    assert.deepEqual((await (await request(db,'/api/workspace')).json()).records.reportHistory,[snapshot]);
    assert.equal((await request(db,path,mark('yes'))).status,400);
    assert.equal((await request(db,path,mark(false))).status,200);
    assert.deepEqual((await (await request(db,path)).json()).records.reportHistory,[snapshot,revised]);
    db.batch([db.prepare('INSERT INTO demand_visibility(company_id,demand_id,principal,is_private,titles) VALUES(?,?,?,1,?)').bind(company,123,'creator','["保密需求"]')]);
    const hidden={...snapshot,id:'hidden',demandIds:[123]};
    await request(db,path,{appendReport:hidden});
    assert.equal((await request(db,path,{markReport:{id:hidden.id,used:true}})).status,404);
  }finally{db.close();}
});

test('work reads skip report bodies, the visible index preserves prior decisions, and a version loads on demand',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const weekly={...legacy,id:'decision',usedForBriefing:true,markdown:'# 汇报\n### AD-1001 需求甲\n本周判断与下一步　继续观察\n\n'+ '历史实验明细'.repeat(5000)};
  const hidden={...legacy,id:'legacy-hidden',markdown:'# 旧版日会\n## 原私密标题 · 跟进\n不能列出'};
  assert.equal((await request(db,'/api/workspace',{revision:0,changes:[weekly,hidden].map(v=>({c:'reportHistory',k:v.id,v}))})).status,200);
  const api=query=>request(db,'/api/workspace'+query);
  const before=await (await api('?view=work')).text();
  for(let i=0;i<25;i++){
    assert.equal((await apiAppend({...snapshot,id:'bulk-'+i,markdown:'逐日明细'.repeat(2500)})).status,201);
  }
  function apiAppend(row){return request(db,'/api/workspace',{appendReport:row});}
  assert.equal(await (await api('?view=work')).text(),before);
  for(const privateRow of [false,true]){
    if(privateRow)await db.batch([db.prepare('INSERT INTO demand_visibility(company_id,demand_id,principal,is_private,titles) VALUES(?,?,?,1,?)').bind('default',9153,'some-owner','["原私密标题"]')]);
    const index=(await (await api('?view=report-index')).json()).reports;
    const reporting=(await (await api('?view=reporting')).json()).records.reportHistory;
    assert.deepEqual(index,reporting);
    assert.equal(index.some(row=>row.id===hidden.id),!privateRow);
    assert.equal((await api('?view=report&id='+hidden.id)).status,privateRow?404:200);
    assert.ok(index.every(row=>!('markdown' in row)));
    assert.equal(index.find(row=>row.id===weekly.id).briefingLines,'#\n### AD-1001 \n本周判断与下一步　继续观察');
    assert.equal((await (await api('?view=report&id=decision')).json()).record.markdown,weekly.markdown);
  }
  assert.equal((await api('?view=report')).status,400);
  assert.equal((await api('?view=report&id=unknown')).status,404);
  const backup=(await (await api('')).json()).records.reportHistory;
  assert.equal(backup.find(row=>row.id==='bulk-7').markdown,'逐日明细'.repeat(2500));
});
