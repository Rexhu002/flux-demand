// node --test tests/project-history-scale.test.mjs
// FLOWDESK_HISTORY_SCALE=320 node --test tests/project-history-scale.test.mjs
// Counts and access paths are assertions. Recorded time is diagnostic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,project,owner,member} from './history-fixture.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';

const requested=Number(process.env.FLOWDESK_HISTORY_SCALE);
const size=Number.isSafeInteger(requested)&&requested>=36&&requested<=500?requested:36;
const ids=Array.from({length:size},(_,i)=>String(i+1));
const actor=visibilityPrincipal(owner),at='2026-12-08T12:00:00.000Z';
const inbox='/api/project-memory?view=corrections&inbox=1';

// Check the actual statements on a fresh database without matching entire
// explain plans, timings, statement text or parameter values.
function observe(db){
  const original=db.prepare,plans=[];
  db.prepare=sql=>{
    const statement=original(sql);
    if(!sql.startsWith('WITH')||!(sql.includes('project_links')||sql.includes('project_corrections')))return statement;
    return {...statement,bind:(...args)=>{
      plans.push(original('EXPLAIN QUERY PLAN '+sql).bind(...args).all().results.map(x=>x.detail));
      return statement.bind(...args);
    }};
  };
  return plans;
}
async function fixture(t){
  const grant={id:'trial',company:'default',token:crypto.randomUUID(),label:'模拟来源',
    actions:['project.context.read','analysis.submit'],demandIds:ids.slice(0,-1)};
  const h=await historyFixture(t,{env:{FLOWDESK_HISTORY_POLICY:'{"default":{"corrections":true}}',
    FLOWDESK_AGENT_CONNECTORS:JSON.stringify([grant])}});
  await h.api('/api/agent/v1/connectors',{connector:grant.id,enabled:true,generation:''});
  // Synthetic bulk history. Use a real grant, include one out-of-scope
  // project, two revisions per note and unrelated older analysis receipts.
  const {db}=h;
  const add=(s,...args)=>db.batch([db.prepare(s).bind(...args)]);
  const list=JSON.stringify(ids);
  add("INSERT INTO workspace_records(collection,record_id,payload) SELECT 'demands',value->>'$.id',value FROM json_each(?)",
    JSON.stringify(ids.map(id=>project(Number(id),{state:'已结束'}))));
  add(`INSERT INTO project_memory(company,demand,thread,revision,event_id,actor,kind,state,at,payload,command_hash,nonce)
    SELECT 'default',value,'note',1,'capture',?,'decision','open',?,
      json_object('id','note','text','模拟决定','segment',1,'analysisReceipt','proof-'||value),'test','test' FROM json_each(?)`,actor,at,list);
  add(`INSERT INTO project_analysis(company,connector,generation,fingerprint,event_key,input_hash,demand,segment,receipt,generated_at,received_at,payload,superseded)
    SELECT a.company,a.connector,a.generation,a.fingerprint,'test-'||i.value||'-'||v.value,'test',i.value,1,
      CASE WHEN v.value=1 THEN 'proof-'||i.value ELSE 'older-'||i.value||'-'||v.value END,?,?,
      '{"sourceLabel":"模拟来源"}',1 FROM agent_connectors a,json_each(?) i,json_each('[1,2,3,4,5]') v`,at,at,list);
  add(`INSERT INTO project_corrections
    SELECT p.company,p.demand,m.seq,p.seq,v.value,'batch-'||v.value,'{}',?,'模拟核查',?,'fixture'
    FROM project_memory m JOIN project_analysis p ON p.receipt=m.payload->>'$.analysisReceipt'
    JOIN json_each('[1,2]') v`,actor,at);
  return {...h,add,plans:observe(db)};
}
test('lineage starts at the current frontier in both directions and enumerates each visible project once',async t=>{
  const {call,add,plans}=await fixture(t);
  const edges=[];
  for(let i=2;i<=size;i++){
    const parent=Math.floor(i/2);
    edges.push([i,parent]);
    if(parent>1)edges.push([i,parent-1]);
  }
  add(`INSERT INTO project_links SELECT 'default',value->>0,value->>1,'edge-'||key,?,?,NULL,'fixture'
    FROM json_each(?)`,actor,at,JSON.stringify(edges));
  const start=performance.now(),seen=new Set();
  for(let page=1;page;){
    const data=await call(1,'view=lineage&direction=children&page='+page);
    assert.equal(data.total,size-1);assert.ok(data.items.length<=16);
    for(const item of data.items){
      assert.ok(!seen.has(item.id));seen.add(item.id);
      assert.equal(item.noteCount,1);assert.equal(item.notes[0].pending,true);
    }
    page=data.next;
  }
  assert.equal(seen.size,size-1);
  const up=await call(size,'view=lineage');
  const context=await call(size,'view=handover');
  assert.equal(context.projects,up.total);
  assert.equal(context.total,up.total);
  assert.equal(context.items.every(n=>n.evidence==='pending'&&!('text' in n)),true);
  assert.ok(plans.at(-1).some(s=>s.includes('linked_project_parents')));
  assert.equal(up.items.filter(n=>n.depth===1).length,2);
  t.diagnostic(size+' projects, '+edges.length+' edges, '+plans.length+' reads: '+Math.round(performance.now()-start)+' ms');
  assert.ok(plans[0].some(v=>v.includes('linked_project_children')));
  assert.ok(plans.at(-1).some(v=>v.includes('linked_project_parents')&&!v.includes('LEFT-JOIN')));
});
test('the correction inbox counts each authorized latest change once, reading only cited receipts',async t=>{
  const {api,add,plans,env,db,select}=await fixture(t);
  const count=()=>api(inbox+'&count=1');
  const start=performance.now(),seen=new Set();
  assert.equal((await count()).total,size-1);
  for(let page=1;page;){
    const data=await api(inbox+'&page='+page);
    assert.equal(data.total,size-1);assert.ok(data.items.length<=16);
    for(const n of data.items){
      assert.equal(n.revision,2);assert.equal(n.pending,true);
      assert.ok(!seen.has(n.demandId));seen.add(n.demandId);
    }
    page=data.next;
  }
  t.diagnostic(size*5+' receipts, '+size*2+' corrections, '+plans.length+' reads: '+Math.round(performance.now()-start)+' ms');
  assert.deepEqual(seen,new Set(ids.slice(0,-1)));
  assert.ok(plans.length>=2);
  for(const plan of plans)assert.ok(plan.some(v=>v.includes('project_analysis_receipt')&&/\breceipt\s*=\s*\?/.test(v)));
  await api(inbox,null,403,'default',member);
  add("UPDATE project_analysis SET generation='revoked' WHERE demand='1'");
  add("UPDATE project_analysis SET fingerprint='mismatch' WHERE demand='2'");
  add("UPDATE project_memory SET actor='other' WHERE demand=3");
  assert.equal((await count()).total,size-4);
  assert.equal((await api(inbox)).total,size-4);
  const registry=env.FLOWDESK_AGENT_CONNECTORS;
  env.FLOWDESK_AGENT_CONNECTORS='[]';
  assert.equal((await count()).total,0);
  env.FLOWDESK_AGENT_CONNECTORS=registry;
  // Change the live binding after grant resolution without deleting any
  // historical rows. The same statement as the count must check it again.
  const prepare=db.prepare;
  let changed=false;
  db.prepare=sql=>{
    if(sql.includes('JOIN project_corrections c')){
      db.prepare=prepare;
      add("UPDATE agent_connectors SET fingerprint='rotated'");
      changed=true;
    }
    return prepare(sql);
  };
  assert.equal((await count()).total,0);
  assert.equal(changed,true);
  assert.equal(select('SELECT count(*) n FROM project_corrections')[0].n,2*size);
});

test('forward evidence pages stop at 32 exact hops and an invisible gap stops both directions',async t=>{
  const {call,add,plans}=await fixture(t);
  add(`UPDATE project_memory SET payload=json_set(payload,'$.doc',json_object('id','plan','version',1)) WHERE demand>1`);
  add(`INSERT INTO project_editions SELECT 'default',record_id,'plan',1,payload->'$.projectDocs[0]','reference',?,?,'fixture'
    FROM workspace_records WHERE collection='demands'`,actor,at);
  add(`INSERT INTO project_links SELECT 'default',demand,demand-1,'ln-'||demand,?,?,NULL,'fixture'
    FROM project_memory WHERE demand BETWEEN 2 AND 35`,actor,at);
  add(`INSERT INTO project_citations SELECT 'default','ln-'||(demand+1),'c-'||demand,seq,'plan',1,?,?,NULL,'fixture'
    FROM project_memory WHERE demand BETWEEN 1 AND 34`,actor,at);
  const query='view=impact&thread=note&version=1',start=performance.now(),seen=[];
  for(let page=1;page;){
    const data=await call(1,query+'&page='+page);
    assert.equal(data.truncated,true);
    assert.deepEqual(data.counts,{projects:32,documents:32,records:32,weeks:0,tasks:0});
    assert.equal(data.total,64);assert.equal(data.items.length,16);
    seen.push(...data.items.map(n=>[n.type,n.depth,n.id]));
    page=data.next;
  }
  assert.deepEqual(seen,Array.from({length:32},(_,i)=>[['document',i+1,String(i+2)],['record',i+1,String(i+2)]]).flat());
  assert.ok(plans[0].some(s=>s.includes('citing_memory')&&s.includes('source_seq=?')),plans[0].filter(s=>/citation|citing|links|SEARCH c /.test(s)).join('\n'));
  const up=await call(35,'view=handover');
  assert.equal(up.truncated,true);
  assert.equal(up.items[0].upstream.id,'33');assert.equal(up.items[0].upstream.total,32);
  assert.equal(up.items[0].upstreamTruncated,true);
  assert.equal(up.items[1].upstreamTruncated,undefined);
  const ref=(await call(35,'view=citations')).items[0];
  assert.equal(ref.upstreamTruncated,true);
  assert.equal(ref.upstream.total,32);
  t.diagnostic('34 explicit hops, 4 forward pages + 2 reverse checks: '+Math.round(performance.now()-start)+' ms');
  add(`UPDATE workspace_records SET payload=json_set(payload,'$.visibility','private') WHERE record_id='3' AND collection='demands'`);
  const down=await call(1,query);
  assert.equal(down.truncated,false);assert.equal(down.total,2);
  assert.equal((await call(4,'view=handover')).total,0);
});
