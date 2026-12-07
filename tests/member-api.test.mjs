import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {localAuthenticator} from '../server/local-auth.mjs';
import {workbenchApi,siteIdentity} from '../server/member-access.mjs';

const settings={FLOWDESK_SITE_OWNER_EMAIL:'owner@example.test',FLOWDESK_MEMBERS:JSON.stringify([
  {subject:'dev',companyId:'default',role:'engineer',workstreams:['广告体验'],demandIds:[1]},
  {subject:'lead',companyId:'default',role:'executive',workstreams:['导航页']}
])};
const owner={issuer:'sites',subject:'owner',owner:true};
const dev={issuer:'sites',subject:'dev'},lead={issuer:'sites',subject:'lead'};
test('server enforces company membership and returns separate engineer and executive projections',async()=>{
  const db=openDatabase(':memory:');
  const call=(path,actor,body)=>workbenchApi(new Request('https://work.test'+path,body?{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,settings,'template',actor);
  try{
    const demand=id=>({id,title:'需求 '+id,cat:'广告体验',priority:'P1 高',state:'开发中',created:'2026-11-01',updated:'2026-11-02',owner:dev.subject,logs:[],guardrail:'只对所有者可见'});
    const income=(scene,revenue)=>({date:'2026-11-24',scene,revenue,impressions:10});
    const changes=[1,2].map(id=>({c:'demands',k:String(id),v:demand(id)}));
    for(const row of [income('导航页',20),income('详情页',50)])changes.push({c:'revenue',k:JSON.stringify([row.date,row.scene]),v:row});
    assert.equal((await call('/api/workspace',owner,{revision:0,changes})).status,200);
    assert.equal((await call('/api/companies',null)).status,401);
    assert.equal((await call('/api/companies',dev)).status,200);
    assert.equal((await call('/api/companies?md=default',dev)).status,403);
    assert.equal((await call('/api/workspace?company=other',dev)).status,403);
    assert.equal((await call('/api/assistant/models',lead)).status,403);
    const schedules=await (await call('/api/workspace',dev)).json();
    assert.deepEqual(schedules.records.demands.map(d=>d.id),[1]);
    assert.equal(schedules.records.demands[0].guardrail,undefined);
    assert.deepEqual(schedules.records.revenue,[]);
    const executive=await (await call('/api/workspace',lead)).json();
    assert.deepEqual(executive.records.revenue,[{date:'2026-11-24',revenue:20}]);
    assert.deepEqual(executive.records.demands,[]);
    const patch={revision:1,deliveryUpdate:{id:1,planStart:'2026-12-01',planEnd:'2026-12-04'}};
    assert.equal((await call('/api/workspace',lead,patch)).status,403);
    assert.equal((await call('/api/workspace',dev,{restore:{action:'begin'}})).status,403);
    assert.equal((await call('/api/workspace',dev,patch)).status,200);
    assert.equal((await call('/api/workspace',dev,patch)).status,409);
    const current=await (await call('/api/workspace',owner)).json();
    assert.equal(current.records.demands[0].guardrail,'只对所有者可见');
    assert.equal(current.records.demands[0].logs.at(-1).actor,'dev');
    const engineer=await(await call('/api/workspace?view=home',dev)).json();
    assert.deepEqual(Object.keys(engineer.access.demandVersions),['1']);
    const elsewhere={...demand(2),title:'另一条需求已更新'};
    assert.equal((await call('/api/workspace',owner,{revision:current.revision,changes:[{c:'demands',k:'2',v:elsewhere}]})).status,200);
    const scoped={...patch,revision:engineer.revision,demandVersion:engineer.access.demandVersions[1]};
    assert.equal((await call('/api/workspace',dev,scoped)).status,200);
    assert.equal((await call('/api/workspace',dev,scoped)).status,409);
  }finally{db.close();}
});

test('self-host owner credential survives restart; SSO and hosted identity use their configured authorities',()=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-access-'));
  try{
    const first=localAuthenticator({},dir),second=localAuthenticator({},dir);
    const password=readFileSync(join(dir,'owner-password'),'utf8').trim();
    const headers=new Headers({Authorization:'Basic '+Buffer.from('owner:'+password).toString('base64')});
    assert.equal(first.identify(headers).owner,true);assert.equal(second.identify(headers).owner,true);
    const proxy=localAuthenticator({FLOWDESK_PROXY_KEY:'test-fixture-key',FLOWDESK_OWNER_SUBJECT:'principal'},dir);
    assert.equal(proxy.identify(headers),null);
    const verified=proxy.identify(new Headers({'X-Flowdesk-Subject':'principal','X-Flowdesk-Proxy-Key':'test-fixture-key'}));
    assert.equal(verified.owner,true);
    const profile=siteIdentity(new Request('https://work.test',{headers:{'oai-authenticated-user-id':'staff',
      'oai-authenticated-user-full-name':encodeURIComponent('林宁'),'oai-authenticated-user-full-name-encoding':'percent-encoded-utf-8'}}),settings);
    assert.equal(profile.displayName,'林宁');assert.equal(profile.owner,false);
    assert.equal(siteIdentity(new Request('https://work.test'),settings),null);
    assert.equal(siteIdentity(new Request('https://work.test',{headers:{'oai-authenticated-user-id':'owner-id',
      'oai-authenticated-user-email':'Owner@Example.Test'}}),settings).owner,true);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('activity follows real company and demand permissions and retries keep one scheduling edit',async()=>{
  const db=openDatabase(':memory:');
  const call=(path,actor,body,key)=>workbenchApi(new Request('https://work.test'+path,body?{
    method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify(body)}:{}),db,settings,'template',actor);
  try{
    const changes=[1,2].map(id=>({c:'demands',k:String(id),v:{id,title:'排期 '+id,cat:'广告体验',priority:'P1 高',state:'开发中',
      created:'2026-11-01',updated:'2026-11-01',owner:dev.subject,logs:[]}}));
    assert.equal((await call('/api/workspace',owner,{revision:0,changes})).status,200);
    const patch={revision:1,deliveryUpdate:{id:1,planStart:'2026-12-01',planEnd:'2026-12-04'}};
    for(let i=0;i<2;i++)assert.equal((await call('/api/workspace',dev,patch,'retry-delivery')).status,200);
    const url='/api/audit?demand=1';
    const result=await (await call(url,dev)).json();
    assert.equal(result.events.filter(e=>e.action==='demand.schedule').length,1);
    assert.equal(result.events[0].actor.label,'dev');
    assert.equal((await call('/api/audit?demand=2',dev)).status,403);
    assert.equal((await call(url+'&company=other',dev)).status,403);
    assert.equal((await call(url,lead)).status,403);
    assert.equal((await call(url,null)).status,401);
    assert.equal((await call('/api/usage/summary',dev)).status,403);
    const event={action:'revenue.view',eventId:crypto.randomUUID()};
    assert.equal((await call('/api/usage/events',dev,event)).status,403);
    assert.equal((await call('/api/usage/events',lead,event)).status,201);
    const summary=await (await call('/api/usage/summary',owner)).json();
    assert.equal(summary.activeUsers,3);
    assert.equal(summary.features.find(row=>row.action==='demand.edit').events,2);
  }finally{db.close();}
});

test('an assigned engineer cannot open, reschedule or inspect an owner-only demand',async()=>{
  const db=openDatabase(':memory:');
  const req=(path,actor,body)=>workbenchApi(new Request('https://work.test'+path,body?{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,settings,'',actor);
  try{
    const row={id:1,title:'个人草稿',owner:'dev',cat:'广告体验',priority:'P1 高',state:'开发中',created:'2026-12-01',updated:'2026-12-01',logs:[],visibility:'private'};
    assert((await req('/api/workspace',owner,{revision:0,changes:[{c:'demands',k:'1',v:row}]})).ok);
    assert.deepEqual((await (await req('/api/workspace',dev)).json()).records.demands,[]);
    assert.equal((await req('/api/audit?demand=1',dev)).status,403);
    assert.equal((await req('/api/workspace',dev,{revision:1,deliveryUpdate:{id:1,planStart:'2026-12-01',planEnd:'2026-12-03'}})).status,403);
  }finally{db.close();}
});
