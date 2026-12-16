import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {ingestApi} from '../server/ingest.mjs';
import {workspaceApi,workspaceBodyLimit,workspaceRecordLimit} from '../server/api.mjs';
import {splitSidChange,sidPageLimit} from '../server/sid-storage.mjs';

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
function afterMerge(row,records){
  const next=structuredClone(row);
  for(const {segment,demandId,...sample} of records){
    const stage=segment===1?next.segmentHistory[0]:next;
    (stage.sidDaily??=[]).push({...sample,updatedAt:at});
  }
  return next;
}
// Size the stored core including SID references, independently of the full
// workspace request. The timestamp value varies but its width does not.
async function sized(id,target,records=[observation(id)]){
  const row=demand(id),next=afterMerge(row,records);
  const n=target-bytes((await splitSidChange(change(next))).change);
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
  async function send(records,feed='experiments',scope=company){
    const response=await ingestApi(new Request('https://test/api/integrations/v1/'+feed+'?company='+scope,{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({schemaVersion:1,timezone:'Asia/Shanghai',currency:'CNY',records})
    }),db,env);
    return {status:response.status,body:await response.json()};
  }
  const one=sql=>db.prepare(sql).all().results[0];
  async function workspace(body,scope=company){
    const req=new Request('https://test/api/workspace?company='+scope,body?
      {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
    const response=await workspaceApi(req,db,'',{issuer:'local',subject:'owner',owner:true});
    const result=await response.json();
    assert.equal(response.status,200,result.error);
    return result;
  }
  return {db,seed,send,one,workspace,env};
}

test('SID ingest measures the stored core at 80% and 900000 bytes even when the expanded record exceeds the limit',async t=>{
  const {seed,send,one}=fixture(t);
  const mixed=[observation(2),observation(2,'A',2),observation(2,'B')];
  seed(await sized(1,719999),await sized(2,720000,mixed),await sized(3,900000));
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
  const oversized=[await sized(7,900001),await sized(9,900042)];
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
  seed(await sized(1,900001),{...await sized(2,890000),visibility:'private'});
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
  const demands=await Promise.all(records.map(({demandId})=>sized(demandId,850000)));
  seed(...demands);
  const expanded=await send(records);
  assert.equal(expanded.status,413);assert.equal(expanded.body.code,'WORKSPACE_BATCH_TOO_LARGE');
  assert.equal(expanded.body.limitBytes,workspaceBodyLimit);
  assert.equal(expanded.body.projectedBytes,bytes({revision:0,changes:demands.map((row,i)=>change(afterMerge(row,[records[i]])))}));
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
  const smaller=await send(records.slice(0,8));
  assert.equal(smaller.status,200,smaller.body.error);
  const warning=smaller.body.warnings.find(w=>w.code==='WORKSPACE_BATCH_NEAR_LIMIT');
  assert.equal(warning.usedBytes,bytes({revision:0,changes:demands.slice(0,8).map((row,i)=>change(afterMerge(row,[records[i]])))}));
  assert.equal(warning.remainingBytes,workspaceBodyLimit-warning.usedBytes);
});

test('a single historical observation at the page boundary migrates, oversized legacy fields are never truncated',async t=>{
  const {seed,send,workspace,one}=fixture(t);
  const legacy=(id,excess)=>{
    const row=afterMerge(demand(id),[observation(id)]),sample=row.segmentHistory[0].sidDaily[0];
    sample.legacyField='';
    sample.legacyField='x'.repeat(sidPageLimit+excess-bytes([sample]));
    return row;
  };
  const exact=legacy(1,0),over=legacy(2,1);
  seed(exact,over);
  assert.equal((await send([observation(2)])).body.unchanged,1);
  const rejected=await send([observation(1,'B'),observation(2,'B')]);
  assert.equal(rejected.status,413);
  assert.equal(rejected.body.code,'SID_OBSERVATION_TOO_LARGE');
  assert.equal(rejected.body.demandId,2);
  assert.equal(rejected.body.limitBytes,256*1024);
  assert.equal(one('SELECT count(*) n FROM workspace_sid_pages').n,0);
  assert.equal((await send([observation(1,'B')])).body.inserted,1);
  assert.equal(one('SELECT count(*) n FROM workspace_sid_pages').n,2);
  const [first,second]=(await workspace()).records.demands;
  assert.deepEqual(first.segmentHistory[0].sidDaily[0],exact.segmentHistory[0].sidDaily[0]);
  assert.deepEqual(second,over);
});

test('one fully expanded demand a byte over 8 MiB reports the affected ID without advising batch splitting',async t=>{
  const {send,workspace,one}=fixture(t);
  const row=demand(1),incoming=observation(1);
  // Synthetic legacy fields exercise the HTTP boundary without a long date range.
  const sample=afterMerge(row,[observation(1,'A',2)]).sidDaily[0];
  row.sidDaily=Array.from({length:32},(_,i)=>({...sample,date:new Date(Date.UTC(2025,1,1+i)).toISOString().slice(0,10),
    legacyField:'x'.repeat(260000)}));
  const nextBytes=bytes({revision:1,changes:[change(afterMerge(row,[incoming]))]});
  row.logs[0].text='x'.repeat(workspaceBodyLimit+1-nextBytes);
  await workspace({revision:0,changes:[change(row)]});
  const rejected=await send([incoming]);
  assert.equal(rejected.status,413);
  assert.equal(rejected.body.code,'WORKSPACE_BATCH_TOO_LARGE');
  assert.equal(rejected.body.projectedBytes,workspaceBodyLimit+1);
  assert.deepEqual(rejected.body.records,[{demandId:1,projectedBytes:workspaceBodyLimit+1}]);
  assert.doesNotMatch(rejected.body.recovery,/分批/);
  assert.equal(one('SELECT revision FROM workspace_head').revision,1);
  assert.equal(one('SELECT count(*) n FROM workspace_sid_pages').n,32);
  assert.equal(one('SELECT count(*) n FROM source_read_health').n,0);
});

test('365 days × 9 SIDs × 2 placements ingest and round-trip through workspace, including day 322',async t=>{
  const {send,workspace,one}=fixture(t);
  const days=Array.from({length:365},(_,i)=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10));
  const experimentArms=Array.from({length:3},(_,i)=>({name:'第 '+(i+1)+' 组',role:i?'treatment':'control',
    strategy:'策略'+i,sid:[0,1,2].map(j=>'S'+i+j).join('、')}));
  const row={id:1,title:'审计用合成实验',owner:'',cat:'流量策略',priority:'P1 高',state:'实验中',
    created:'2024-12-20',updated:'2024-12-30',logs:[],placements:['信息流','底部卡片'],sidStart:'2024-12-31',
    expStart:days[0],expEnd:days.at(-1),experimentArms};
  const sids=experimentArms.flatMap(g=>g.sid.split('、'));
  const records=days.flatMap(date=>row.placements.flatMap(placement=>sids.map(sid=>({
    demandId:1,segment:1,date,sid,placement,impressions:10000,clicks:111,deep:3,spend:122.12
  }))));
  let {revision}=await workspace({revision:0,changes:[change(row)]});
  // Exercise the exact single-day boundary that failed in the legacy layout.
  for(let start=0;start<365;){
    const end=Math.min(start+30,start<321?321:start===321?322:365);
    const batch=records.slice(start*18,end*18);
    assert.deepEqual(await send(batch),{status:200,body:{inserted:batch.length,unchanged:0,partition:days[end-1]}});
    revision++;
    start=end;
  }
  const full=await workspace(),saved=full.records.demands[0];
  assert.equal(full.revision,revision);
  assert.equal(saved.sidDaily.length,6570);
  assert.ok(bytes(change(saved))>workspaceRecordLimit);
  const core=JSON.parse(one("SELECT payload FROM workspace_records WHERE collection='demands'").payload);
  assert.ok(bytes(change(core))<workspaceRecordLimit);
  assert.equal(Array.isArray(core.sidDaily),false);
  assert.deepEqual(saved.sidDaily.map(({updatedAt,...sample})=>{
    assert.ok(Number.isFinite(Date.parse(updatedAt)));
    return {demandId:1,segment:1,...sample};
  }),records);
  assert.deepEqual(await send(records.slice(-18)),{status:200,body:{inserted:0,unchanged:18,partition:days.at(-1)}});
  const conflict=await send([{...records.at(-1),spend:777}]);
  assert.equal(conflict.status,409);assert.match(conflict.body.error,/已有 SID 观测/);
  assert.equal(one('SELECT revision FROM workspace_head').revision,revision);
  await workspace({revision,changes:[change({...saved,title:'全年复核'})]});
  const edited=(await workspace()).records.demands[0];
  assert.equal(edited.title,'全年复核');
  assert.deepEqual(edited.sidDaily,saved.sidDaily);
});

test('a concurrent workspace edit rejects every SID page and can be retried intact',async t=>{
  const {db,send,workspace,one}=fixture(t);
  const row=demand(1),other=demand(2);
  await workspace({revision:0,changes:[change(row),change(other)]});
  assert.equal((await send([observation(1)])).status,200);
  const before=await workspace(),health=one('SELECT * FROM source_read_health');
  const records=[observation(1,'B'),observation(1,'A',2),observation(2)];
  // Interleave a real competing write immediately before the ingest CAS.
  const batch=db.batch;
  let raced=false;
  db.batch=async statements=>{
    if(!raced&&statements.some(s=>s.sql.startsWith('UPDATE workspace_head SET revision='))){
      raced=true;
      await workspace({revision:before.revision,changes:[change({...other,title:'并发更新'})]});
    }
    return batch(statements);
  };
  const stale=await send(records);
  db.batch=batch;
  assert.equal(raced,true);assert.equal(stale.status,409);
  const after=await workspace();
  assert.equal(after.revision,before.revision+1);
  assert.deepEqual(after.records.demands[0],before.records.demands[0]);
  assert.equal(after.records.demands[1].title,'并发更新');
  assert.equal(after.records.demands[1].segmentHistory[0].sidDaily,undefined);
  assert.deepEqual(one('SELECT * FROM source_read_health'),health);
  assert.equal((await send(records)).body.inserted,3);
  const [first,second]=(await workspace()).records.demands;
  assert.deepEqual(first.segmentHistory[0].sidDaily.map(d=>d.sid),['A','B']);
  assert.equal(first.sidDaily.length,1);assert.equal(second.segmentHistory[0].sidDaily.length,1);
  assert.equal(second.title,'并发更新');
});

test('company policy receives full prior SID history and failures never expose private or cross-company data',async t=>{
  const {send,workspace,env}=fixture(t,'other');
  const otherSource=afterMerge(demand(1),[{...observation(1),spend:42}]);
  await workspace({revision:0,changes:[change(otherSource)]},'default');
  await workspace({revision:0,changes:[change(demand(1)),change({...demand(2),visibility:'private'})]});
  const original=observation(1);
  assert.equal((await send([original])).body.inserted,1);
  const before=await workspace();
  const prior=before.records.demands[0].segmentHistory[0].sidDaily;
  assert.equal(prior.length,1);
  assert.equal(prior[0].spend,original.spend);
  const next=observation(1,'B');
  assert.equal((await send([next,observation(2)])).status,404);
  let oldDaily,newDaily;
  env.companyPolicies=new Map([['other',{needsPrevious:true,validate(actor,old,row){
    oldDaily=old.segmentHistory[0].sidDaily;newDaily=row.segmentHistory[0].sidDaily;
    throw Object.assign(Error('公司暂停接入'),{status:422});
  }}]]);
  const denied=await send([next]);
  assert.equal(denied.status,422,denied.body.error);
  assert.deepEqual(oldDaily,prior);assert.deepEqual(newDaily.map(d=>d.sid),['A','B']);
  assert.deepEqual(await workspace(),before);
  assert.equal((await send([next],'experiments','default')).status,401);
  assert.deepEqual((await workspace(null,'default')).records.demands,[otherSource]);
});

test('only declared first assignment units travel with workspace SID counts, through storage and replay',async t=>{
  const {seed,send,workspace}=fixture(t);
  seed(demand(30));
  const part={...observation(30,'A',2),assignmentUnit:'user'};
  assert.equal((await send([{...part,assignmentUnit:'impressions'}])).status,400);
  assert.equal((await send([{...part,assigned:undefined}])).status,400);
  assert.equal((await send([part])).body.inserted,1);
  assert.equal((await send([part])).body.unchanged,1);
  assert.equal((await send([{...part,assignmentUnit:'device'}])).status,409);
  const row=(await workspace()).records.demands[0];
  assert.equal(row.sidDaily[0].assignmentUnit,'user');
  assert.equal(row.sidDaily[0].assigned,5000);
});

test('a manual report with no allocation can save the original data. Invalid supplied shares remain rejected',async t=>{
  const {workspace,db}=fixture(t);
  const g={name:'实验',controlSid:'A',sid:'B',controlStrategy:'原策略',change:'新策略',note:'',screenshot:'',placement,
    custom:false,days:[{date:'2025-01-06',updatedAt:'2025-01-07T12:00:00Z',values:[50,33,1,2,10,0,0,0]}]};
  const row={...demand(39),metricGroups:[g]};
  const {revision}=await workspace({revision:0,changes:[change(row)]});
  const saved=(await workspace()).records.demands[0];
  assert.deepEqual(saved.metricGroups,[g]);
  for(const invalid of [{share:'50'},{share:null},{share:-1},{controlShare:102},{controlShare:50,share:51}]){
    const req=new Request('https://test/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision,changes:[change({...saved,metricGroups:[{...g,...invalid}]})]})});
    const res=await workspaceApi(req,db,'',{issuer:'local',subject:'owner',owner:true});
    assert.equal(res.status,400,JSON.stringify(invalid));
  }
  assert.equal((await workspace()).revision,revision);
});
