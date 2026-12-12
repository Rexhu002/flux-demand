import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {ingestApi} from '../server/ingest.mjs';
import {workspaceBodyLimit,workspaceRecordLimit} from '../server/api.mjs';

const at='2025-01-02T12:34:56.000Z';
const placement='信息流📊';
const arms=[{role:'control',name:'对照',strategy:'原策略',sid:'A'},{role:'treatment',name:'实验',strategy:'新策略',sid:'B'}];
const observation=(demandId,sid='A',segment=1)=>({demandId,segment,sid,placement,date:segment===1?'2025-01-02':'2025-01-05',
  impressions:3333,clicks:30,spend:1.32,deep:3,assigned:5000});
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const change=v=>({c:'demands',k:String(v.id),v});
function demand(id){
  return {id,title:'合成容量测试',state:'实验中',owner:'',cat:'流量策略',priority:'P1 高',created:at,updated:at,
    logs:[{at,text:''}],experimentArms:arms,placements:[placement],sidStart:'2025-01-04',
    segmentHistory:[{number:1,start:'2025-01-01',closed:'2025-01-04',experimentArms:arms,placements:[placement]}]};
}
// Pad the old log so the canonical UTF-8 change including next observations is
// exactly the requested size. The timestamp value varies but its width does not.
function sized(id,target,records=[observation(id)]){
  const row=demand(id),next=structuredClone(row);
  for(const {segment,demandId,...sample} of records){
    const stage=segment===1?next.segmentHistory[0]:next;
    (stage.sidDaily??=[]).push({...sample,updatedAt:at});
  }
  const n=target-bytes(change(next));
  row.logs[0].text='测'.repeat(Math.floor(n/3))+'x'.repeat(n%3);
  assert.ok(bytes(change(row))<=workspaceRecordLimit);
  return row;
}
function fixture(t,company='default'){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const scoped=company!=='default',key='server-only'.repeat(4);
  const env={FLOWDESK_INGEST_KEYS:JSON.stringify({[company]:{experiments:key,revenue:key}})};
  if(scoped)db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,'',1)").bind(company,company)]);
  function seed(...rows){
    db.batch(rows.map(row=>scoped?
      db.prepare("INSERT INTO company_records(company_id,collection,record_id,payload) VALUES(?,'demands',?,?)").bind(company,String(row.id),JSON.stringify(row)):
      db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands',?,?)").bind(String(row.id),JSON.stringify(row))));
  }
  async function send(records,feed='experiments'){
    const response=await ingestApi(new Request('https://test/api/integrations/v1/'+feed+'?company='+company,{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({schemaVersion:1,timezone:'Asia/Shanghai',currency:'CNY',records})
    }),db,env);
    return {status:response.status,body:await response.json()};
  }
  const one=sql=>db.prepare(sql).all().results[0];
  return {db,seed,send,one};
}

test('SID ingest warns once per demand at 80%, accepts the exact limit and preserves replay semantics',async t=>{
  const {seed,send,one}=fixture(t);
  const mixed=[observation(2),observation(2,'A',2),observation(2,'B')];
  seed(sized(1,719999),sized(2,720000,mixed),sized(3,900000));
  const below=await send([observation(1)]);
  assert.deepEqual(below,{status:200,body:{inserted:1,unchanged:0,partition:'2025-01-02'}});
  const records=[mixed[0],observation(3),...mixed.slice(1)];
  for(const inserted of [4,0]){
    const {status,body}=await send(records);
    assert.equal(status,200,body.error);
    assert.equal(body.inserted,inserted);assert.equal(body.unchanged,4-inserted);
    assert.equal(body.partition,'2025-01-05');
    assert.deepEqual(body.warnings.map(w=>[w.code,w.demandId,w.usedBytes,w.remainingBytes,w.limitBytes]),[
      ['WORKSPACE_RECORD_NEAR_LIMIT',2,720000,180000,900000],
      ['WORKSPACE_RECORD_NEAR_LIMIT',3,900000,0,900000]
    ]);
  }
  assert.equal(one('SELECT revision FROM workspace_head').revision,2);
  assert.equal(one('SELECT failed_batches FROM ingest_status').failed_batches,0);
  assert.equal(bytes(change(JSON.parse(one("SELECT payload FROM workspace_records WHERE record_id='3'").payload))),900000);
});

test('one byte over rejects the whole batch, keeps history and watermarks, and identifies every oversized demand',async t=>{
  const {seed,send,one}=fixture(t);
  const oversized=[sized(7,900001),sized(9,900042)];
  seed(demand(1),...oversized);
  assert.equal((await send([observation(1)])).status,200);
  const health=one('SELECT * FROM source_read_health'),events=one('SELECT count(*) n FROM audit_events').n;
  for(let i=1;i<=2;i++){
    const {status,body}=await send([observation(1,'A',2),observation(7),observation(9)]);
    assert.equal(status,413);assert.equal(body.error,'单条记录超过 900 KB');
    assert.equal(body.code,'WORKSPACE_RECORD_TOO_LARGE');assert.equal(body.retryable,false);
    assert.equal(body.limitBytes,900000);assert.match(body.recovery,/请勿逐条重试/);
    assert.deepEqual(body.records,oversized.map((row,i)=>({demandId:row.id,currentBytes:bytes(change(row)),
      projectedBytes:900000+[1,42][i],excessBytes:[1,42][i]})));
    assert.doesNotMatch(JSON.stringify(body),/合成容量测试|信息流|server-only/);
    assert.equal(one('SELECT revision FROM workspace_head').revision,1);
    assert.equal(one('SELECT count(*) n FROM audit_events').n,events);
    assert.equal(one("SELECT count(*) n FROM workspace_records WHERE json_type(payload,'$.sidDaily') IS NOT NULL").n,0);
    assert.equal(one("SELECT count(*) n FROM workspace_records WHERE json_type(payload,'$.segmentHistory[0].sidDaily') IS NOT NULL").n,1);
    assert.deepEqual(one('SELECT * FROM source_read_health'),health);
    const statusRow=one('SELECT * FROM ingest_status');
    assert.equal(statusRow.failed_batches,i);assert.equal(statusRow.last_partition,'2025-01-02');
    assert.match(statusRow.last_error,/本批未写入/);
  }
});

test('scoped capacity reports exclude private demands and only measure the authorized company',async t=>{
  const {db,seed,send,one}=fixture(t,'other');
  db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','1',?)").bind(JSON.stringify(demand(1)))]);
  seed(sized(1,900001),{...sized(2,890000),visibility:'private'});
  const hidden=await send([observation(1),observation(2)]);
  assert.deepEqual(hidden,{status:404,body:{error:'找不到可接收数据的共享需求'}});
  const known=await send([observation(1)]);
  assert.equal(known.status,413);assert.equal(known.body.records[0].projectedBytes,900001);
  assert.equal(one('SELECT revision FROM company_profiles').revision,0);
  assert.equal(one('SELECT count(*) n FROM workspace_head').n,0);
});

test('expanded workspace batch and transport caps are distinct from a single oversized change',async t=>{
  const {seed,send,one}=fixture(t);
  const records=Array.from({length:10},(_,i)=>observation(i+1));
  seed(...records.map(({demandId})=>sized(demandId,850000)));
  const expanded=await send(records);
  assert.equal(expanded.status,413);assert.equal(expanded.body.code,'WORKSPACE_BATCH_TOO_LARGE');
  assert.equal(expanded.body.limitBytes,workspaceBodyLimit);
  assert.equal(expanded.body.projectedBytes,8500000+9+bytes({revision:0,changes:[]}));
  assert.equal(one('SELECT count(*) n FROM workspace_head').n,0);
  const tooBig=await send([{...records[0],padding:'x'.repeat(2*1024*1024)}]);
  assert.equal(tooBig.status,413);assert.equal(tooBig.body.code,'INGEST_BATCH_TOO_LARGE');
  assert.equal(tooBig.body.limitBytes,2*1024*1024);
  const income={date:'2025-01-02',scene:'首页',revenue:1,impressions:10};
  const revenue=await send([income,{...income,scene:'其他',customers:[{tag:'x'.repeat(900000),clicks:1,revenue:1}]}],'revenue');
  assert.equal(revenue.status,413);assert.equal(revenue.body.code,'WORKSPACE_RECORD_TOO_LARGE');
  assert.equal(revenue.body.records[0].recordIndex,2);
  assert.equal(one("SELECT count(*) n FROM workspace_records WHERE collection='revenue'").n,0);
  assert.equal(one('SELECT count(*) n FROM source_read_health').n,0);
});
