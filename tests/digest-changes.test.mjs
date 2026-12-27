import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {day,experiment,json,reviewHost} from './review-fixture.mjs';

const url='https://digest.example',registry='/api/agent/v1/connectors';
const invalid={cliCode:'CHECKPOINT_INVALID'};
async function fixture(t,n=1){
  const company='default',demandIds=Array.from({length:n},(_,i)=>String(i+1));
  const app={id:'index',token:crypto.randomUUID(),label:'清单',demandIds,company,
    actions:['project.context.read'],optionalActions:['project.attention.read']};
  const producer={id:'author',token:crypto.randomUUID(),label:'模拟来源',demandIds,company,
    actions:['project.context.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app,producer])}});
  const toggle=async(connector,enabled)=>{
    const {connectors}=await json(h.call(registry));
    const {generation}=connectors.find(a=>a.id===connector);
    return json(h.call(registry,{connector,generation,enabled}));
  };
  await toggle(app.id,true);
  await toggle(producer.id,true);
  const row={...experiment({places:['详情','列表']}),title:'推荐卡排序'};
  await h.write(demandIds.map(k=>({c:'demands',k,v:{...row,id:Number(k)}})));
  const send=(u,o)=>agentApi(new Request(u,o),h.db,h.env);
  const writer=projectClient({url,...producer},send);
  const requests=[];
  function reader(handler=send,config={}){
    return projectClient({url,...app,...config},(u,o)=>{
      assert.equal(o.method,'GET');requests.push(u);return handler(u,o);
    });
  }
  const client=reader();
  const since=Date.now()-3600000;
  let seq=0;
  const submit=async(id,kind='review',{label=id,at,did=false,days=3,places,check=3,demandId='1'}={})=>{
    const context=await writer.context(demandId),e=context.experiment;
    const ready=kind!=='wait'&&kind!=='no_data';
    const values={'arm-1':0,'arm-2':22};
    return writer.analysis(context,{
      schemaVersion:1,analysisId:'attempt-'+(++seq),demandId,segment:e.segment,configVersion:e.configVersion,
      generatedAt:new Date(since+(at??seq)*1000).toISOString(),
      skill:{id:'quality',version:'1'},question:{id,label},
      scope:{startDate:day(5),endDate:day(7),excludedDates:[],placements:places||e.placements,
        armIds:e.arms.map(a=>a.id),aggregation:'group_sum',
        ...(days<3?{coveredDates:[day(5),day(6)].slice(0,days)}:{}),
        ...(did?{did:{startDate:day(1),baselineEnd:day(3),intervention:day(4),excludedDates:[],
          ...(ready?{coveredDates:[day(1),day(2),day(3)]}:{})}}:{})},
      provenance:{provider:'mock',jobRef:'hidden-job',coverage:!ready?kind==='wait'?'pending':'no_data':days===3?'complete':'partial',
        dataThrough:kind==='wait'?null:day(7)},
      facts:ready?[{key:'volume',label:'模拟量',unit:'条',values,...(did?{before:values,basis:'daily_mean'}:{})}]:[],
      qualityChecks:kind==='review'?[{key:'quality',label:'需核对',unit:'条',status:check===null?'unknown':'review',value:check}]:[],
      inferences:[],recommendations:[],limitations:['模拟说明']
    });
  };
  return Object.assign(h,{client,app,row,toggle,send,submit,reader,requests,writer});
}

test('same counts, swapped issues and an update hidden by both ordinary digest previews',async t=>{
  const h=await fixture(t),read=h.client.digestChanges;
  await h.submit('quality');
  await h.submit('cost','ok');
  await h.submit('supply','wait');
  const a=await read();
  assert.deepEqual(a.items.map(x=>[x.kind,x.question.id]),[['review','quality'],['wait','supply']]);
  assert.equal(a.mode,'baseline');
  assert.equal(a.totals.changed,0);
  assert.equal(a.requiresHumanDecision,true);
  assert.equal(h.requests.length,5);
  assert.equal(h.requests.filter(u=>u.searchParams.has('track')).length,1);
  assert.doesNotMatch(JSON.stringify(a),/fixture-sid|hidden-job|模拟说明|模拟量|seriesKey|scopeKey|recommendations|configVersion/);
  const saved=JSON.stringify(a.checkpoint);
  for(const text of ['推荐卡','模拟来源','quality','supply',h.app.token,a.items[0].receipt,a.items[0].key,'default',url])
    assert.ok(!saved.includes(text));
  await h.submit('quality','ok');
  const {id}=await h.submit('cost');
  const b=await read({checkpoint:JSON.parse(saved)});
  assert.deepEqual(a.counts,b.counts);
  assert.equal(b.since,a.collectedAt);
  assert.deepEqual(b.totals,{review:1,wait:1,changed:1,unchanged:1,uncompared:0,unlisted:1});
  assert.deepEqual(b.items.map(x=>[x.receipt,x.reason]),[[id,'listed']]);
  assert.match(b.text,/1 题本次未再列出，原因待核实/);
  assert.doesNotMatch(b.text,/已解决|已恢复|允许放量|quality/);
  await h.submit('top','review',{at:100});
  const visible=async()=>{const {items,omitted}= (await h.client.digest()).projects[0];return {items,omitted};};
  const before=await visible(),c=await read({checkpoint:b.checkpoint});
  assert.equal(before.omitted,1);
  const d=await h.submit('cost','review',{check:0});
  assert.deepEqual(await visible(),before);
  const out=await read({checkpoint:c.checkpoint});
  assert.deepEqual(out.items.map(x=>[x.reason,x.differences,x.receipt]),[['updated',['signal'],d.id]]);
  assert.match(out.text,/需核对 0条/);
  assert.equal(out.totals.changed,1);
  h.restart();
  await h.submit('cost','wait',{at:0});
  await h.save({...h.row,title:'仅标题更新'});
  const again=await read({checkpoint:out.checkpoint});
  assert.deepEqual(again.items,[]);
  assert.equal(again.totals.unchanged,3);
  assert.match(again.text,/2 题待复核，1 题等数据/);
  assert.equal(again.projects[0].title,'仅标题更新');
  assert.equal(h.sql('SELECT count(*) n FROM project_analysis')[0].n,8);
});

test('a reader can reopen every still-listed issue without losing the current changes or moving the baseline',async t=>{
  const h=await fixture(t,2),dir=privateDir(t),file=join(dir,'digest-v1-1.sqlite');
  const reader=h.reader(h.send,{reviewReader:'returning-reader'});
  const local=options=>reader.localDigest(dir,options);
  await h.submit('first','wait',{label:'供给结构'});
  await h.submit('second','review',{did:true,check:0,label:'未关联线索'});
  for(let i=1;i<=6;i++)await h.submit('more-'+i,'review',{label:'核查'+i,demandId:'2'});
  const start=await local({start:true}),previous=readFileSync(file);
  assert.equal(start.textOmitted,2);
  assert.equal((await local()).items.length,0);
  const {id}=await h.submit('first','review',{label:'供给结构'});
  const delta=await local();
  assert.equal(delta.items.length,1);
  assert.equal(delta.coverage.omitted,7);
  h.requests.length=0;
  const all=await local({includeUnchanged:true});
  assert.equal(h.requests.length,5);
  assert.deepEqual(all.totals,delta.totals);
  assert.deepEqual(all.advance,delta.advance);
  assert.deepEqual(all.items[0],delta.items[0]);
  assert.equal(all.items[0].receipt,id);
  assert.equal(all.items[0].reason,'to_review');
  assert.equal(all.items.length,8);
  assert.equal(all.coverage.omitted,0);
  assert.equal(all.textOmitted,2);
  assert.deepEqual(all.items.slice(1).map(i=>i.reason),Array(7).fill('unchanged'));
  assert.equal(all.items.find(i=>i.method==='did').check.value,0);
  assert.match(all.text,/提示未变/);
  assert.deepEqual(readFileSync(file),previous);
  await assert.rejects(local({includeUnchanged:1}),{cliCode:'INVALID_ARGUMENT'});
  await assert.rejects(local({advance:all.advance,includeUnchanged:true}),{cliCode:'INVALID_ARGUMENT'});
  await h.save({...h.row,id:2,visibility:'private'});
  const restricted=await local({includeUnchanged:true});
  assert.deepEqual(restricted.items.map(i=>i.question.id),['first','second']);
  assert.doesNotMatch(restricted.text,/核查[1-6]/);
  await assert.rejects(local({advance:all.advance}),{cliCode:'DIGEST_STALE'});
  assert.deepEqual(readFileSync(file),previous);
});

test('same label, same Skill and explicit question retain independent DID and ordinary histories',async t=>{
  const h=await fixture(t),read=h.client.digestChanges;
  const empty=await read();
  assert.equal(empty.projects[0].state,'no_questions');
  assert.match(empty.text,/暂无可核对的本段分析回执/);
  assert.doesNotMatch(empty.text,/0\/0 题|0 题待复核/);
  await h.submit('same','wait');
  await h.submit('same','review',{did:true,check:null});
  const a=await read({checkpoint:empty.checkpoint});
  assert.equal(a.totals.changed,2);
  assert.equal(new Set(a.items.map(x=>x.key)).size,2);
  assert.match(a.text,/空转 2025-01-01 至 2025-01-03（3\/3 天） · 干预后 2025-01-05/);
  assert.match(a.text,/需核对 未知/);
  await h.submit('same','review');
  await h.submit('same','wait',{did:true});
  const moved=await read({checkpoint:a.checkpoint});
  assert.deepEqual(moved.items.map(x=>[x.method,x.reason]),[['ordinary','to_review'],['did','to_wait']]);
  assert.deepEqual(moved.items[0].differences,['coverage','signal']);
  assert.equal(moved.totals.unlisted,0);
  await h.submit('same','review',{label:'标题订正'});
  await h.submit('same','no_data',{did:true});
  const next=await read({checkpoint:moved.checkpoint});
  assert.deepEqual(next.items.map(x=>[x.status,x.reason]),[['no_data','updated'],['needs_review','replaced']]);
  await h.submit('same','review',{days:2,places:['详情']});
  const partial=await read({checkpoint:next.checkpoint});
  assert.deepEqual(partial.items[0].differences,['range','coverage','signal']);
  assert.equal(partial.items[0].coveredDays,2);
  assert.equal(partial.items[0].method,'ordinary');
});

test('changes to the same segment discard old comparisons, including an A-B-A edit with no intervening scan',async t=>{
  const h=await fixture(t),read=h.client.digestChanges;
  await h.submit('quality');
  const before=await read();
  await h.save({...h.row,analysisMetric:'click'});
  await h.save(h.row);
  await h.submit('quality','wait');
  const after=await read({checkpoint:before.checkpoint});
  assert.equal(after.projects[0].comparison,'scope_changed');
  assert.equal(after.totals.changed,0);
  assert.equal(after.totals.uncompared,1);
  assert.equal(after.items[0].reason,'scope_changed');
  assert.ok(!JSON.stringify(after).includes(before.items[0].receipt));
  await h.save({...h.row,segmentHistory:[{...h.row,closed:day(8)}],sidStart:day(8),expStart:day(9),expEnd:day(10)});
  const segment=await read({checkpoint:after.checkpoint});
  assert.equal(segment.projects[0].segment,2);
  assert.equal(segment.projects[0].unlisted,null);
  assert.equal(segment.projects[0].comparison,'scope_changed');
  assert.equal(segment.projects[0].state,'no_questions');
  assert.match(segment.text,/第 2 段 · 请核对本段分析回传/);
  assert.doesNotMatch(segment.text,/已恢复|质量通过|0\/0 题|0 题待复核|没有新增/);
});

test('only the current grant can supply a checkpoint and old project text never survives revocation',async t=>{
  const h=await fixture(t),read=h.client.digestChanges;
  await h.submit('unique-secret');
  const first=await read();
  await h.toggle('author',false);
  const lost=await read({checkpoint:first.checkpoint});
  assert.equal(lost.projects[0].unlisted,null);
  assert.equal(lost.counts.noSource,1);
  assert.equal(lost.projects[0].comparison,'scope_changed');
  assert.match(lost.text,/无可见来源/);
  assert.doesNotMatch(lost.text,/0\/0 题|0 题待复核/);
  assert.doesNotMatch(JSON.stringify(lost),/unique-secret|模拟来源/);
  await h.toggle('author',true);
  await h.submit('after');
  const next=await read({checkpoint:first.checkpoint});
  assert.deepEqual(next.items.map(x=>x.reason),['scope_changed']);
  assert.equal(next.totals.unlisted,0);
  await h.toggle(h.app.id,false);
  await assert.rejects(read({checkpoint:next.checkpoint}),{status:401});
  await h.toggle(h.app.id,true);
  await assert.rejects(read({checkpoint:next.checkpoint}),invalid);
  const reset=await read();
  await h.save({...h.row,visibility:'private'});
  const hidden=await read({checkpoint:reset.checkpoint});
  assert.equal(hidden.state,'empty');
  assert.match(hidden.text,/暂无可见的实验中项目/);
  assert.doesNotMatch(hidden.text,/0\/0 题|0 题待复核/);
  assert.equal(hidden.checkpoint.entries.length,0);
  assert.doesNotMatch(JSON.stringify(hidden),/after|推荐卡|unique-secret|模拟来源|demandId/);
  await h.save({...h.row,visibility:'workspace'});
  const reentry=await read({checkpoint:hidden.checkpoint});
  assert.equal(reentry.projects[0].comparison,'entered');
  assert.equal(reentry.projects[0].unlisted,null);
  assert.equal(reentry.projects[0].state,'no_questions');
});

test('a missing question beyond page eight is not cleared, and a previously unseen one is not called new',async t=>{
  const h=await fixture(t,20),read=h.client.digestChanges;
  await h.submit('tail','review',{at:0});
  const first=await read();
  for(let i=1;i<=64;i++)await h.submit('q'+i,i===1?'review':'ok');
  h.requests.length=0;
  const partial=await read({checkpoint:first.checkpoint});
  assert.equal(h.requests.length,12);
  assert.equal(h.requests.filter(u=>u.searchParams.has('track')).length,1);
  assert.equal(partial.batches[0].next,9);
  assert.equal(partial.counts.partial,1);
  assert.deepEqual([partial.coverage.checked,partial.coverage.questions],[64,65]);
  assert.deepEqual(partial.items.map(x=>[x.question.id,x.reason,x.page]),[['q1','listed',8]]);
  assert.equal(partial.projects[0].unlisted,null);
  assert.equal(partial.totals.unlisted,0);
  assert.match(partial.text,/未查完/);
  await h.submit('tail','review');
  const again=await read({checkpoint:partial.checkpoint});
  assert.deepEqual(again.items.map(x=>[x.question.id,x.reason]),[['tail','unconfirmed']]);
  assert.equal(again.totals.changed,0);
  assert.equal(again.totals.uncompared,1);
  assert.equal(again.totals.unlisted,0);
  const batch=again.batches[0];
  const more=await h.client.attentionBatch(batch.ids,{revision:batch.revision,page:batch.next});
  assert.equal(more.items[0].question.id,'q1');
  assert.equal(more.next,null);
});

test('page binding, corruption, origin, app and tenant mismatch fail before any reads',async t=>{
  const h=await fixture(t,51),read=h.client.digestChanges;
  const first=await read({page:1});
  assert.equal(first.next,2);
  assert.equal(first.batches.length,3);
  await h.submit('next','wait',{demandId:'51'});
  const {checkpoint}=await read({page:2});
  assert.equal(checkpoint.entries.length,1);
  const again=await read({checkpoint:JSON.parse(JSON.stringify(checkpoint))});
  assert.equal(again.page,2);
  assert.equal(again.totals.unchanged,1);
  const [entry]=checkpoint.entries;
  h.requests.length=0;
  for(const bad of [null,false,{},undefined,{...checkpoint,page:1},{...checkpoint,extra:'x'},
      {...checkpoint,entries:[{...entry,marks:[[null]]}]},{...checkpoint,entries:[{...entry,state:'partial'}]},
      {...checkpoint,entries:[{...entry,marks:[]}]}])
    await assert.rejects(read({checkpoint:bad}),invalid);
  for(const bad of [{checkpoint,page:1},{page:0},{page:'1'},{prior:checkpoint},false])
    await assert.rejects(read(bad),invalid);
  for(const config of [{url:'https://other.example'},{company:'another'},{token:crypto.randomUUID()}])
    await assert.rejects(h.reader(h.send,config).digestChanges({checkpoint}),invalid);
  assert.equal(h.requests.length,0);
});

test('one moved version fences the whole scan and old servers still support the ordinary digest',async t=>{
  const h=await fixture(t);
  await h.submit('q');
  const {checkpoint}=await h.client.digestChanges();
  let update=true;
  const c=h.reader(async(u,o)=>{
    const result=await h.send(u,o);
    if(update&&u.searchParams.get('track')){
      update=false;
      await h.submit('q','wait');
    }
    return result;
  });
  await assert.rejects(c.digestChanges({checkpoint}),{status:409});
  const retry=await c.digestChanges({checkpoint});
  assert.equal(retry.items[0].reason,'to_wait');
  const plain=await c.attentionBatch(['1']);
  assert.equal(plain.tracker,undefined);
  assert.equal(plain.projects['1'].scopeKey,undefined);
  assert.equal(plain.projects['1'].seriesKey,undefined);
  const tracked=await c.attentionBatch(['1'],{track:true});
  assert.equal(plain.revision,tracked.revision);
  assert.deepEqual(plain.items,tracked.items);
  assert.doesNotMatch(JSON.stringify(tracked),/first_active|fixture-sid|generation|producer|fingerprint/);
  for(const options of [{track:'yes'},{verify:true,track:true,revision:plain.revision},{page:2,revision:plain.revision,track:true}])
    await assert.rejects(c.attentionBatch(['1'],options));
  await assert.rejects(c.attention('1',{track:true}));
  const route='/api/agent/v1/analysis-results?view=attention&ids=1&track=1';
  await json(h.call(route),422);
  const ask=path=>h.send(url+path+'&company=default',{headers:{authorization:'Bearer '+h.app.token}});
  for(const path of [route+'&track=1',route.replace('ids','demandId'),route.replace('track=1','track=0'),
    route+'&verify=1&revision='+plain.revision,route+'&page=2&revision='+plain.revision])
    await json(ask(path),422);
  for(const mixed of [false,true]){
    const old=h.reader((u,o)=>u.searchParams.has('track')?
      Response.json(mixed?plain:{},{status:mixed?200:422}):h.send(u,o));
    await assert.rejects(old.digestChanges({checkpoint}),{cliCode:'TRACKING_UNAVAILABLE'});
    assert.equal((await old.digest()).projects[0].wait,1);
  }
  await assert.rejects(h.writer.digestChanges(),{cliCode:'MISSING_GRANT'});
});

function privateDir(t){
  const dir=mkdtempSync(join(tmpdir(),'signal-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('domain previews persist only a private reader-bound baseline, preserving unseen updates across restarts and errors',async t=>{
  const h=await fixture(t),dir=privateDir(t),file=join(dir,'digest-v1-1.sqlite');
  const scope={reviewReader:'ownerOfPage'};
  const local=options=>h.reader(h.send,scope).localDigest(dir,options);
  const start={start:true};
  await h.submit('q','wait',{label:'请核实关联'});
  await assert.rejects(local(),{cliCode:'DIGEST_MISSING'});
  await assert.rejects(h.client.localDigest(dir,start),{cliCode:'READER_REQUIRED'});
  const baseline=await local(start);
  assert.equal(baseline.saved,true);
  assert.equal(baseline.state,'scanned');
  assert.equal(baseline.advance,undefined);
  assert.equal(baseline.checkpoint,undefined);
  assert.equal(statSync(file).mode&0o777,0o600);
  await assert.rejects(local(start),{cliCode:'DIGEST_EXISTS'});
  const bytes=readFileSync(file);
  for(const value of ['请核实关联','模拟来源','推荐卡','ownerOfPage',url,'demandId',h.app.token,baseline.items[0].receipt,baseline.items[0].key])
    assert.ok(!bytes.includes(value));
  await h.submit('q','review');
  const a=await local();
  h.restart();
  const b=await local();
  assert.equal(a.items[0].reason,'to_review');
  assert.deepEqual(a.advance,b.advance);
  assert.equal(b.saved,false);
  await h.submit('next','review');
  await assert.rejects(local({advance:b.advance}),{cliCode:'DIGEST_STALE',status:409});
  await assert.rejects(h.reader(h.send,{reviewReader:'other'}).localDigest(dir),invalid);
  await assert.rejects(h.reader(()=>{throw Error('disconnected');},scope).localDigest(dir),/连接失败/);
  for(const options of [{advance:null},{advance:{...b.advance,approve:true}},{advance:b.advance,page:1},{start:'yes'},{page:'../tmp'}])
    await assert.rejects(local(options),{cliCode:'INVALID_ARGUMENT'});
  assert.deepEqual(readFileSync(file),bytes);
  const c=await local();
  assert.equal(c.totals.changed,2);
  const saved=await local({advance:c.advance});
  assert.equal(saved.saved,true);
  assert.ok(!('checkpoint' in saved||'items' in saved));
  await assert.rejects(local({advance:c.advance}),{cliCode:'DIGEST_STALE'});
  const current=await local();
  assert.equal(current.totals.unchanged,2);
  assert.equal(current.since,saved.collectedAt);
  assert.equal((await local({start:true,page:2})).state,'empty');
  assert.deepEqual(readdirSync(dir).sort(),['digest-v1-1.sqlite','digest-v1-2.sqlite']);
});

test('an overlapping local writer cannot swallow a later scan',async t=>{
  const h=await fixture(t),dir=privateDir(t);
  const scope={reviewReader:'test-reader'};
  const r=h.reader(h.send,scope);
  await r.localDigest(dir,{start:true});
  await h.submit('q','review');
  const {advance}=await r.localDigest(dir);
  const gate=Promise.withResolvers(),ready=Promise.withResolvers();
  const slow=h.reader(async(u,o)=>{
    const response=await h.send(u,o);
    if(u.searchParams.has('verify')){
      ready.resolve();await gate.promise;
    }
    return response;
  },scope);
  const losing=slow.localDigest(dir,{advance});
  await Promise.race([ready.promise,losing]);
  assert.equal((await r.localDigest(dir,{advance})).saved,true);
  await h.submit('next','wait');
  gate.resolve();
  await assert.rejects(losing,{cliCode:'DIGEST_CONFLICT'});
  const current=await r.localDigest(dir);
  assert.equal(current.totals.unchanged,1);
  assert.deepEqual(current.items.map(x=>x.question.id),['next']);
});
