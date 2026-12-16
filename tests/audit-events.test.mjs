import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {readAudit} from '../server/audit.mjs';

const owner={subject:'rex',issuer:'company',label:'Rex'};
const dev={subject:'engineer-11',issuer:'company',label:'工程师'};
const hive={subject:'sync-3',issuer:'company',kind:'service',label:'Hive',delegatedBy:'rex'};
const date='2026-11-01';
const demand={id:42,title:'测试策略',owner:'Rex',cat:'流量策略',priority:'P1 高',state:'实验中',created:date,updated:date,
  sid:'B1',sidStart:'2026-11-01',logs:[{at:date,text:'未验证的旧记录'}]};
const arm=(sid)=>[{role:'control',sid:'A',name:'线上',strategy:'对照'},{role:'treatment',sid,name:'实验',strategy:'测试'}];
const changes=row=>[{c:'demands',k:String(row.id),v:row}];
function commit(db,revision,rows,key,actor=owner,company='default'){
  const req=new Request('https://local/api/workspace?company='+company,{method:'POST',
    headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify({revision,changes:rows})});
  return workspaceApi(req,db,'',actor);
}
test('request replay and concurrent CAS produce one actor-attributed timeline, redacted by role',async()=>{
  const db=openDatabase(':memory:');
  try{
    // A record predates rollout of the server timeline.
    db.batch([db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('demands','42',?)").bind(JSON.stringify(demand))]);
    const next={...demand,planStart:'2026-11-05',planEnd:'2026-11-10',state:'开发中',rank:2};
    const concurrent=await Promise.all([1,2].map(()=>commit(db,0,changes(next),'edit-1',dev)));
    assert.deepEqual(concurrent.map(r=>r.status),[200,200]);
    assert.equal((await commit(db,1,changes({...next,rank:1}),'edit-1',dev)).status,409);
    assert.equal((await commit(db,0,changes({...next,state:'已结束'}),'stale',dev)).status,409);
    const full=await readAudit(db,'default',42);
    const ordered=await readAudit(db,'default',42,{after:0});
    assert.deepEqual(ordered.events.map(e=>e.id),full.events.map(e=>e.id).reverse());
    assert.deepEqual((await readAudit(db,'default',42,{after:ordered.events[0].id})).events,ordered.events.slice(1));
    assert.equal(full.legacyCount,1);
    assert.equal(full.events.length,3);
    assert(full.events.every(e=>e.actor.label==='工程师'&&e.requestId==='edit-1'));
    assert.deepEqual(full.events.find(e=>e.action==='demand.schedule').changes.map(c=>[c.before,c.after]),[['','2026-11-05'],['','2026-11-10']]);
    const restricted=await readAudit(db,'default',42,{restricted:true});
    assert.deepEqual(restricted.events.map(e=>e.action).sort(),['demand.schedule','demand.status']);
    assert.equal(restricted.legacyCount,0);
    assert.deepEqual((await readAudit(db,'another',42)).events,[]);
    const count=await db.prepare('SELECT COUNT(*) n FROM audit_events').all();
    assert.equal(count.results[0].n,3);
  }finally{db.close();}
});
test('SID changes capture both groups, segment boundary and reason; import summaries omit values',async()=>{
  const db=openDatabase(':memory:');
  try{
    const a={...demand,experimentArms:arm('B1')};
    assert.equal((await commit(db,0,changes(a),'create')).status,200);
    const b={...a,sid:'B2',sidStart:'2026-11-06',experimentArms:arm('B2'),
      segmentHistory:[{number:1,sid:a.sid,start:a.sidStart,closed:'2026-11-06',switchReason:'调整排序',experimentArms:a.experimentArms}]};
    assert.equal((await commit(db,1,changes(b),'switch')).status,200);
    const samples={...b,dailyMeasurements:['2026-11-06','2026-11-07'].map(date=>({date,experimentId:'R',metric:'消耗',unit:'元',control:1234567,treatment:7654321}))};
    assert.equal((await commit(db,2,changes(samples),'import',hive)).status,200);
    const {events}=await readAudit(db,'default',42);
    const e=events.find(x=>x.action==='experiment.group');
    assert.equal(e.effectiveDate,'2026-11-06');assert.equal(e.reason,'调整排序');assert.equal(e.segment,2);
    assert.match(e.changes[0].before,/B1/);assert.match(e.changes[0].after,/B2/);
    const data=events.find(x=>x.action==='experiment.data');
    assert.equal(data.delegatedBy,'rex');assert.equal(data.actor.kind,'service');assert.equal(data.dataStart,'2026-11-06');assert.equal(data.dataEnd,'2026-11-07');
    assert.match(JSON.stringify(data),/1 条，留存/);assert.doesNotMatch(JSON.stringify(data),/1234567|7654321/);
  }finally{db.close();}
});
test('a failing audit insertion rolls back the normal business write and its revision',async()=>{
  const db=openDatabase(':memory:');
  try{
    db.batch([db.prepare("CREATE TRIGGER interrupt_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'模拟磁盘故障'); END")]);
    assert.equal((await commit(db,0,changes(demand),'first')).status,503);
    const snap=await (await workspaceApi(new Request('https://local/api/workspace'),db)).json();
    assert.equal(snap.revision,0);assert.deepEqual(snap.records.demands,[]);
    assert.equal((await readAudit(db,'default',42)).events.length,0);
  }finally{db.close();}
});
test('staged backup restore keeps imported notes, existing demands, and original audit history on retry',async()=>{
  const db=openDatabase(':memory:');
  try{
    const id='f'.repeat(64);
    const restore=op=>workspaceApi(new Request('https://local/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({restore:{id,...op}})}),db,'',owner);
    assert.equal((await restore({action:'begin',revision:0,parts:1})).status,200);
    assert.equal((await restore({action:'part',index:0,changes:changes(demand)})).status,200);
    for(let call=0;call<2;call++)assert.equal((await restore({action:'commit'})).status,200);
    const timeline=await readAudit(db,'default',42);
    assert.equal(timeline.legacyCount,1);assert.equal(timeline.events.length,1);
    assert.equal(timeline.events[0].action,'demand.restore');assert.equal(timeline.events[0].actor.label,'Rex');
  }finally{db.close();}
});
test('a named company keeps its own audit and receipt; revenue audit contains only counts and dates',async()=>{
  const db=openDatabase(':memory:');
  try{
    const company='branch';
    db.batch([db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1)').bind(company,'测试','')]);
    const revenue={date:'2026-11-04',scene:'推荐',revenue:9876543,impressions:50};
    const part={c:'revenue',k:JSON.stringify([revenue.date,revenue.scene]),v:revenue};
    assert.equal((await commit(db,0,[...changes(demand),part],'batch',owner,company)).status,200);
    assert.equal((await readAudit(db,company,42)).events.length,1);
    assert.equal((await readAudit(db,'default',42)).events.length,0);
    assert.equal((await commit(db,1,[part],'same',owner,company)).status,200);
    const rows=(await db.prepare("SELECT detail FROM audit_events WHERE action='revenue.import' AND company_id=?").bind(company).all()).results;
    assert.equal(rows.length,1);assert.match(rows[0].detail,/2026-11-04/);assert.doesNotMatch(rows[0].detail,/9876543/);
  }finally{db.close();}
});
test('conclusion revisions use only a newly supplied reason; removing an old segment does not reuse its switch reason',async()=>{
  const db=openDatabase(':memory:');
  try{
    const initial={...demand,sidChangeReason:'首段原因',segmentHistory:[{sid:'old',closed:date,switchReason:'上次切换原因'}],
      conclusion:'尚待确认',conclusionChangeReason:'上次修改原因',experimentDecisions:[{at:date,outcome:'继续观察',reason:'之前的决策理由'}]};
    assert.equal((await commit(db,0,changes(initial),'initial')).status,200);
    const refined={...initial,conclusion:'继续观察更多天'};
    assert.equal((await commit(db,1,changes(refined),'refined')).status,200);
    assert.equal((await readAudit(db,'default',42)).events[0].reason,'');
    const revised={...refined,conclusion:'回滚',conclusionChangeReason:'新分区证实跌幅'};
    assert.equal((await commit(db,2,changes(revised),'revised')).status,200);
    assert.equal((await readAudit(db,'default',42)).events[0].reason,'新分区证实跌幅');
    const rolled={...revised,experimentDecisions:[...revised.experimentDecisions,{at:'2026-11-02',outcome:'回滚',reason:'验证完成'}]};
    assert.equal((await commit(db,3,changes(rolled),'rolled')).status,200);
    assert.equal((await readAudit(db,'default',42)).events[0].reason,'验证完成');
    const {segmentHistory:removed,...shorter}=rolled;
    assert.equal((await commit(db,4,changes(shorter),'shorter')).status,200);
    const reduced=(await readAudit(db,'default',42)).events.find(e=>e.requestId==='shorter'&&e.action==='experiment.group');
    assert.equal(reduced.segment,1);assert.equal(reduced.reason,'');
  }finally{db.close();}
});

test('a saved exploratory reference records scope, author, date exclusions and destination once without copying the report body',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  assert.equal((await commit(db,0,changes(demand),'initial')).status,200);
  const ref={id:'evidence-01',date,at:date+'T06:00:00Z',segment:1,method:'ordinary',source:'external',
    places:['模拟版位'],basis:'overview',overviewVersion:'v-test',meeting:true,week:true,
    period:{range:'filter',start:'2026-10-01',through:date,excluded:['2026-10-23'],adjustedAt:'2026-11-01T04:00:00.000Z'},
    lines:['不复制数值正文'],action:'不复制任务正文',review:'2026-11-05',result:'',owner:'Rex'};
  const saved={...demand,reportReferences:[ref]};
  for(let i=0;i<2;i++){
    const res=await commit(db,1,changes(saved),'add-ref');
    assert.equal(res.status,200,await res.text());
  }
  const {events}=await readAudit(db,'default',42);
  const audit=events.filter(e=>e.action==='experiment.reference');
  assert.equal(audit.length,1);
  assert.equal(audit[0].actor.label,'Rex');assert.equal(audit[0].referenceId,ref.id);
  assert.equal(audit[0].dataStart,ref.period.start);assert.equal(audit[0].dataEnd,date);
  const text=JSON.stringify(audit);
  assert.match(text,/外部取数.*模拟版位.*探索性筛选.*排除 2026-10-23.*未补充原因.*v-test/);
  assert.match(text,/日会、周报、待跟进/);assert.doesNotMatch(text,/不复制/);
  assert.equal((await commit(db,2,changes({...saved,title:'改名'}),'title')).status,200);
  assert.equal((await readAudit(db,'default',42)).events.filter(e=>e.referenceId).length,1);
  assert.ok((await readAudit(db,'default',42,{restricted:true})).events.every(e=>!e.referenceId));
  assert.deepEqual((await readAudit(db,'other',42)).events,[]);
});
