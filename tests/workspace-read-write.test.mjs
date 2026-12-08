import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const row=id=>({id,title:'需求 '+id,owner:'产品',rank:id,priority:'P1 高',cat:'流量策略',state:'开发中',updated:'2026-01-02',created:'2026-01-01',logs:[]});
const change=v=>({c:'demands',k:String(v.id),v});
function request(db,query='',body,key){
  const headers={'Content-Type':'application/json'};
  if(key)headers['Idempotency-Key']=key;
  return workspaceApi(new Request('http://local/api/workspace'+query,body?{method:'POST',headers,body:JSON.stringify(body)}:{}),db);
}
for(const company of ['', 'sample'])test('independent demand edits, stale same-row edits, replay and bulk rank protection '+(company||'default'),async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  if(company)db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version,revision,token) VALUES(?,'测试','',1,0,'')").bind(company)]);
  const call=(...args)=>request(db,company?'?company='+company:'',...args);
  assert.equal((await call({revision:0,changes:[change(row(1)),change(row(2))]})).status,200);
  const {revision,access}=await(await call()).json();
  const edit=id=>({revision,demandVersion:access.demandVersions[id],changes:[change({...row(id),title:'新标题 '+id})]});
  const edits=[edit(1),edit(2)];
  const result=await Promise.all(edits.map((body,i)=>call(body,'request-'+i)));
  assert.deepEqual(result.map(r=>r.status),[200,200]);
  const first=await result[0].json();
  assert.deepEqual(await(await call(edits[0],'request-0')).json(),first);
  assert.equal((await call({...edits[0],changes:[change({...row(1),owner:'开发'})]})).status,409);
  const live=await(await call()).json();
  assert.equal(live.revision,3);assert.equal(live.access.demandVersions[1],first.demandVersion);
  assert.deepEqual(live.records.demands.map(r=>r.title),['新标题 1','新标题 2']);
  assert.equal((await call({...edits[0],demandVersion:live.access.demandVersions[1],changes:[change({...row(1),rank:3})]})).status,409);
  assert.equal((await call({revision,changes:[change({...row(1),rank:2}),change({...row(2),rank:1})]})).status,409);
});

test('home response is independent of report history and defers raw experiment details to the full read',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const d={...row(1),sidDaily:[{sid:'A',date:'2026-01-02',placement:'导航',impressions:1,clicks:1,spend:1,deep:1,updatedAt:'2026-01-03'}]};
  assert.equal((await request(db,'',{revision:0,changes:[change(d)]})).status,200);
  const before=await(await request(db,'?view=home')).text();
  const history=[];
  for(let i=0;i<365;i++){
    const record={id:'report-'+i,mode:'day',start:'2026-01-01',end:'2026-01-01',scope:'实验中',savedAt:'2026-02-01T00:00:00Z',markdown:'归档正文'.repeat(1000)};
    history.push(db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('reportHistory',?,?)").bind(record.id,JSON.stringify(record)));
  }
  await db.batch(history);
  assert.equal(await(await request(db,'?view=home')).text(),before);
  assert.equal(JSON.parse(before).records.demands[0].sidDaily,undefined);
  const full=await(await request(db)).json();
  assert.equal(full.records.reportHistory.length,365);assert.deepEqual(full.records.demands[0].sidDaily,d.sidDaily);
});

test('home retains all current-stage SID days for active and ended experiments',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const daily=[{sid:'A',date:'2026-01-02',placement:'导航',impressions:1,clicks:0,spend:0,deep:0,updatedAt:'2026-01-03'}];
  for(const [i,state] of ['实验中','已结束'].entries()){
    const demand={...row(i+1),state,experimentArms:[{role:'control',sid:'A'},{role:'treatment',sid:'B'}],sidDaily:daily};
    await db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands',?,?)").bind(String(demand.id),JSON.stringify(demand))]);
  }
  const home=await(await request(db,'?view=home')).json();
  assert.deepEqual(home.records.demands.map(r=>r.sidDaily),[daily,daily]);
});

test('Hive matches control by placement and date, handles zero and skips incomplete pairs',()=>{
  const ctx=vm.createContext({window:{location:{search:''}},URLSearchParams,document:{addEventListener(){}}});
  vm.runInContext(readFileSync(new URL('../dist/demo.js',import.meta.url),'utf8'),ctx);
  const fact=(placement,sid,spend_yuan,dt='2026-11-01')=>({dt,placement,sid,spend_yuan});
  const facts=[fact('首页','A',100),fact('首页','B',110),fact('详情','A',200),fact('详情','B',0),fact('首页','B',120,'2026-11-02')];
  for(const sequence of [facts,[...facts].reverse()]){
    const get=ctx.hiveGroupReader(sequence,'2026-11-03');
    for(const [p,expected] of [['首页',[100,110]],['详情',[200,0]]]){
      const days=get(p,'B','A','2026-11-01','');assert.equal(days.length,1);
      assert.deepEqual(Array.from(days[0].values.slice(4,6)),expected);
    }
  }
  assert.throws(()=>ctx.hiveGroupReader([...facts,facts[0]],'2026-11-03'),/重复/);
});
