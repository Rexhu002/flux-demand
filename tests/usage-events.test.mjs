import assert from 'node:assert/strict';
import test from 'node:test';
import {openDatabase} from '../server/sqlite.mjs';
import {pruneUsage,usageApi,usageDemandEditStatement} from '../server/usage.mjs';

const owner={issuer:'company-sso',subject:'someone',owner:true},day=new Date('2026-12-01T10:00:00Z');
const draft=crypto.randomUUID(),otherDraft=crypto.randomUUID();
function post(db,body,{who=owner,company='default',at=day,headers={}}={}){
  return usageApi(new Request('https://workbench.local/api/usage/events',{method:'POST',
    headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)}),db,company,who,at);
}
function event(action,objectId){
  return {eventId:crypto.randomUUID(),action,...(objectId?{objectId}:{})};
}
function summary(db,{who=owner,company='default',at=day,days=7}={}){
  return usageApi(new Request('https://workbench.local/api/usage/summary?days='+days),db,company,who,at);
}

test('usage events deduplicate retries and draft adoption, count actual actors and Shanghai calendar days',async()=>{
  const db=openDatabase(':memory:');
  try {
    const opened=event('standup.open',draft);
    const attempts=await Promise.all([post(db,opened),post(db,opened)]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,201]);
    assert.equal((await post(db,{...opened,objectId:otherDraft})).status,409);
    await post(db,event('standup.open',draft));
    await post(db,event('standup.copy',draft));
    await post(db,event('standup.copy',draft));
    await post(db,event('standup.open',otherDraft));
    await post(db,event('standup.copy',otherDraft),{who:{...owner,subject:'other'}});
    await post(db,event('experiment.view','123'),{who:{...owner,issuer:'sites'}});
    await post(db,event('revenue.view'),{company:'another'});
    await post(db,event('revenue.view'),{at:new Date('2026-11-24T15:59:59Z')});
    await post(db,event('revenue.view'),{at:new Date('2026-11-24T16:00:00Z')});
    const s=await (await summary(db)).json();
    assert.equal(s.start,'2026-11-25');assert.equal(s.end,'2026-12-01');
    assert.equal(s.activeUsers,3);
    assert.deepEqual(s.funnel,{openedDrafts:2,copiedDrafts:1});
    const data=Object.fromEntries(s.features.map(v=>[v.action,v]));
    assert.equal(data['standup.open'].events,3);assert.equal(data['standup.copy'].users,2);
    assert.equal(data['revenue.view'].events,1);
    const long=await (await summary(db,{days:30})).json();
    assert.equal(long.features.find(v=>v.action==='revenue.view').events,2);
    const other=await (await summary(db,{company:'another'})).json();
    assert.equal(other.activeUsers,1);assert.deepEqual(other.funnel,{openedDrafts:0,copiedDrafts:0});
  } finally {db.close();}
});

test('usage accepts structured events only and cannot be used to spoof identity or demand edits',async()=>{
  const db=openDatabase(':memory:');
  try {
    for(const payload of [event('standup.copy','report contents'),event('experiment.view','customer name'),
      event('demand.edit','123'),{...event('revenue.view'),actor:'fake'},event('revenue.view','scope text'),{}]){
      assert.equal((await post(db,payload)).status,400);
    }
    assert.equal((await post(db,event('standup.open',draft),{headers:{Origin:'https://elsewhere.local'}})).status,403);
    assert.equal((await post(db,event('standup.open',draft),{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
    const executive={...owner,owner:false,allowedUsageActions:['revenue.view']};
    assert.equal((await post(db,event('experiment.view','42'),{who:executive})).status,403);
    assert.equal((await post(db,event('revenue.view'),{who:executive})).status,201);
    assert.equal((await summary(db,{who:executive})).status,403);
    assert.equal((await summary(db,{days:365})).status,400);
    assert.equal((await post(db,event('revenue.view'),{who:{}})).status,401);
    const {results}=await db.prepare('SELECT actor_id FROM usage_events').all();
    assert.deepEqual(results.map(r=>JSON.parse(r.actor_id)),[['company-sso','someone']]);
  } finally {db.close();}
});

test('guarded demand usage participates in the business transaction, ranks and retries do not multiply it',async()=>{
  const db=openDatabase(':memory:');
  try{
    const payload={companyId:'default',actor:owner,eventId:crypto.randomUUID(),demandId:null,
      guardSql:'SELECT 1 WHERE ?=1',guardArgs:[0],at:day.toISOString()};
    const insert=()=>usageDemandEditStatement(db,payload);
    db.batch([insert()]);payload.guardArgs=[1];
    assert.throws(()=>db.batch([insert(),db.prepare('INSERT INTO non_existent_table VALUES(1)')]));
    assert.equal((await db.prepare('SELECT COUNT(*) n FROM usage_events').all()).results[0].n,0);
    db.batch([insert(),insert()]);
    const {results:[row]}=await db.prepare('SELECT COUNT(*) n,object_id,action FROM usage_events').all();
    assert.equal(row.n,1);assert.equal(row.object_id,'');assert.equal(row.action,'demand.edit');
  }finally{db.close();}
});

test('retention finalizes full month totals before bounded deletion and preserves cross-day unique user counts',async()=>{
  const db=openDatabase(':memory:');
  try{
    const stmt=(company,actor,id,action,day)=>db.prepare('INSERT INTO usage_events VALUES(?,?,?,?,?,?,?)')
      .bind(company,actor,id,action,'',day+'T00:00:00Z',day);
    db.batch([
      db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1001)
        INSERT INTO usage_events SELECT 'default','actor1',CAST(i AS TEXT),'revenue.view','','2026-09-01T00:00:00Z','2026-09-01' FROM n`),
      stmt('default','actor1','later1','revenue.view','2026-09-05'),
      stmt('default','actor2','later2','demand.edit','2026-09-04'),
      stmt('second','actor1','x','revenue.view','2026-09-02')
    ]);
    const pass=await pruneUsage(db,day);
    assert.equal(pass.deleted,1000);assert.equal(pass.more,true);
    while((await pruneUsage(db,day)).more){}
    const archive=await db.prepare("SELECT action,events,users FROM usage_monthly WHERE company_id='default' ORDER BY action").all();
    assert.deepEqual(archive.results.map(r=>[r.action,r.events,r.users]),[
      ['*',1003,2],['demand.edit',1,1],['revenue.view',1002,1]]);
    const {results}=await db.prepare('SELECT day FROM usage_events ORDER BY day').all();
    assert.deepEqual(results.map(r=>r.day),['2026-09-04','2026-09-05']);
    const totals=await (await summary(db)).json();
    assert.deepEqual(totals.months,[{month:'2026-09',activeUsers:2,events:1003}]);
    assert.equal(totals.activeUsers,0);
    const older=new Date('2027-01-01T00:00:00Z');
    while((await pruneUsage(db,older)).more){}
    assert.equal((await db.prepare('SELECT COUNT(*) n FROM usage_events').all()).results[0].n,0);
    const unchanged=await (await summary(db,{at:older})).json();
    assert.deepEqual(unchanged.months,totals.months);
  }finally{db.close();}
});
