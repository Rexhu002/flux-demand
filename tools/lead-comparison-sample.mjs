// Read-only comparison on disposable, locally generated receipts. The two
// producers are simulations. No model, warehouse or network access is used.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {workspaceClient} from '../adapters/workspace/client.mjs';
import {fixture} from '../tests/lead-comparison-fixture.mjs';
import {day} from '../tests/review-fixture.mjs';

const clean=[];
try{
  const h=await fixture({after:fn=>clean.push(fn)});
  const samplePaths=process.argv.includes('--registered')?
    JSON.parse(await readFile(new URL('../docs/design/lead-source-sample.json',import.meta.url),'utf8')):null;
  if(samplePaths){
    h.apps[0].leadSource=samplePaths.agent;
    h.apps[1].leadSource=samplePaths.code;
    h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify(h.apps);
  }
  const left=await h.submit(h.report),right=await h.submit(h.warehouse);
  const receipts=[left.id,right.id];
  const report=await h.ws.analyzeExperiment({projectId:1,selection:{method:'ordinary',excluded:[day(6)]}});
  const [before]=h.sql('SELECT total_changes() n');
  const directory=await h.reader.leadChecks('1');
  assert.deepEqual((await h.ws.leadChecks({projectId:1})).items,directory.items);
  const result=await h.ws.compareLeads({report});
  const direct=await h.reader.compareLeads('1',{receipts,excluded:[day(6)]});
  assert.deepEqual(result,direct);
  assert.equal(result.original.pairedDays,3);assert.equal(result.exploration.pairedDays,2);
  assert.equal(result.original.pairs[0].opposite,true);
  const reset=await h.reader.compareLeads('1');
  assert.deepEqual(result.original,reset.original);assert.equal(reset.exploration,null);
  for(const [window,analysis] of [[result.original,report.analysis.defaultAnalysis],[result.exploration,report.analysis]]){
    const [{controlValue,treatmentValue}]=analysis.summary.comparisons;
    for(const side of [window.left,window.right]){
      assert.equal(side['arm-1'].spend,controlValue);
      assert.equal(side['arm-2'].spend,treatmentValue);
    }
  }
  let web;
  if(process.argv.includes('--worker')){
    const worker=(await import('../dist/server/index.js')).default;
    // A restarted host reopens the SQLite handle. Bind the active one on each request.
    const env={...h.env,FLOWDESK_OWNER_SUBJECT:'sample-owner'};
    const send=(path,options,headers)=>worker.fetch(new Request('https://example.invalid'+path,{...options,headers:{...options.headers,...headers}}),{...env,DB:h.db});
    web=workspaceClient({fetcher:(path,opts)=>send(path,opts,{'oai-authenticated-user-id':'sample-owner'})});
    assert.deepEqual((await web.leadChecks({projectId:1})).items,directory.items);
    assert.deepEqual(await web.compareLeads({report}),result);
    const path='/api/agent/v1/analysis-results?view=lead-comparison&company=default&demandId=1';
    for(const view of ['lead-comparison','lead-checks']){
      assert.equal((await send(path.replace('lead-comparison',view),{}, {authorization:'Bearer '+h.apps[2].token})).status,401);
    }
  }
  assert.deepEqual(h.sql('SELECT total_changes() n'),[before]);
  // Only pins are stored. A subsequent read verifies their current grants.
  let opened;
  if(process.argv.includes('--draft')){
    const input={report,draft:'手写意见保留。',eventId:crypto.randomUUID(),leadReceipts:receipts};
    if(web){
      const saved=await web.saveAnalysisDraft(input);
      const drafts=await web.listAnalysisDrafts({projectId:1});
      assert.equal(drafts.items[0].id,saved.id);
      assert.deepEqual((await web.resumeThread({id:saved.id})).live.leadCheck.comparison,result);
    }
    const {id}=await h.ws.saveAnalysisDraft(input);
    h.restart();
    const saved=await h.ws.resumeThread({id});
    assert.deepEqual(saved.live.leadCheck.comparison,result);
    const {selection}=saved.thread.work;
    const reopened=await h.ws.analyzeExperiment({projectId:selection.projectId,selection});
    assert.deepEqual(await h.ws.compareLeads({report:reopened}),result);
    opened={id,saved,reopened};
  }
  await h.submit(h.report,b=>{for(const row of b.leadDays)row.groups['arm-2'].valid=24;});
  await assert.rejects(h.reader.compareLeads('1',{receipts}),{status:409});
  const corrected=await h.reader.compareLeads('1');
  assert.equal(corrected.state,'matched');assert.equal(corrected.lineage.independence,'unknown');
  const {items}=await h.reader.leadChecks('1');
  assert.equal(items[0].recentChange.kind,'aligned');
  assert.equal(items[0].recentChange.changedValues,3);
  assert.equal(items[0].recentChange.examplePair.beforePct,-5.5);
  assert.equal(items[0].recentChange.examplePair.afterPct,26);
  assert.deepEqual((await h.ws.leadChecks({projectId:1})).items,items);
  if(web)assert.deepEqual((await web.leadChecks({projectId:1})).items,items);
  if(opened){
    const {id,saved,reopened}=opened;
    await assert.rejects(h.ws.compareLeads({report:reopened,receipts}),{status:409});
    assert.equal((await h.ws.compareLeads({report:reopened})).state,'matched');
    const back=await h.ws.resumeThread({id});
    assert.equal(back.thread.work.draft,'手写意见保留。');
    assert.deepEqual(back.turns,saved.turns);
    assert.equal(back.live.leadCheck.state,'needs_review');
    assert.ok(!back.live.leadCheck.comparison);
  }
  // Stable view excerpts only. Omit temporary receipt IDs, versions and timestamps.
  const {state,message,lineage,original,exploration,limitations}=result;
  const sample={state,message,lineage,original,exploration,limitations,afterCorrection:corrected.original};
  if(process.argv.includes('--check')){
    const expected=JSON.parse(await readFile(new URL('../docs/design/lead-comparison-sample.json',import.meta.url),'utf8'));
    if(samplePaths)Object.assign(expected.lineage,{check:samplePaths.check,message:samplePaths.check.message});
    assert.deepEqual(sample,expected);
    console.log('PASS 推荐卡排序 · 3 天 → 2 天 → 恢复 3 天。两路有效 CPA -5.5% / +26%，订正后旧引用需重查。');
  }else console.log(JSON.stringify(sample,null,2));
}finally{
  for(const fn of clean)await fn();
}
