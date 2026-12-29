// Public UI examples only. Exercise the real SDK and API against synthetic
// in-memory data. No connection, login, company file or live database needed.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {workspaceClient} from '../adapters/workspace/client.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import {historyFixture,doc,owner} from '../tests/history-fixture.mjs';
import {experiment,day} from '../tests/review-fixture.mjs';

const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
const status=item=>pick(item,['id','version','line','method','state','reason','message','pairedDays','expectedDays','gaps']);
function report({selection,analysis}){
  const range=a=>({...pick(a,['state','coverage','selectedCoverage']),
    summary:pick(a.summary,['scale','relativeUnit','comparisons'])});
  return {selection,analysis:{...range(analysis),...(analysis.defaultAnalysis?
    {defaultAnalysis:range(analysis.defaultAnalysis)}:{})}};
}
async function collect(did){
  const cleanup=[];
  const h=await historyFixture({after:fn=>cleanup.push(fn)});
  try{
    const client=workspaceClient({fetcher:(path,init)=>
      workbenchApi(new Request('https://local.example'+path,init),h.db,h.env,'',owner)});
    const projectId=1,selection=did?{method:'did'}:{method:'ordinary',excluded:[day(6)]};
    await h.save({...experiment({did}),projectDocs:[doc]});
    const append={projectId,change:{operation:'append',id:doc.id,version:1},source:{type:'analysis',selection}};
    const {approval}=await client.previewPrd(append);
    await client.applyPrd({...append,approval,eventId:crypto.randomUUID(),confirmed:true});
    const row=(await h.api('/api/workspace')).records.demands[0];
    const check=async state=>{
      const {items}=await client.checkPrdAnalyses({projectId});
      assert.equal(items[0].state,state);
      return items[0];
    };
    const analyze=async conditions=>report(await client.analyzeExperiment({projectId,selection:conditions}));
    const current=await check('current');
    const initial=await client.analyzeExperiment({projectId,selection});
    const input={report:initial,eventId:crypto.randomUUID(),draft:'等线索质量核对后再决定。'};
    const receipt=await client.saveAnalysisDraft(input);
    const reopen=async state=>{
      const {thread,live,turns}=await client.resumeThread({id:receipt.id,before:2,limit:1});
      assert.equal(thread.work.draft,input.draft);
      assert.equal(turns[0].evidence.markdown,initial.markdown);
      assert.equal(live.draftCheck.state,state);
      return live.draftCheck;
    };
    const saved=await reopen('current');
    if(did){
      const dual=await analyze(selection);
      await h.save({...row,sidDaily:row.sidDaily.filter(r=>r.date!==day(2))});
      const waiting=await check('waiting');
      assert.ok(waiting.gaps.includes('BASELINE_GAP'));
      const gap=await reopen('waiting');
      await h.save({...row,state:'暂停'});
      const paused=await reopen('unavailable');
      return {dual,gap,paused,waiting:status(waiting),manual:status(await check('manual'))};
    }
    const preview=async change=>{
      const {preview:p}=await client.previewPrd({projectId,change:{id:doc.id,version:2,...change}});
      assert.equal(typeof p.body,'string');
      assert.equal(typeof p.diff.added,'string');
      assert.equal(typeof p.diff.removed,'string');
      return {preview:pick(p,['operation','version','body','diff'])};
    };
    const replace=await preview({operation:'replace',before:doc.body,after:'再次核对线索'});
    const restore=await preview({operation:'restore',priorVersion:1});
    await h.save({...row,sidDaily:row.sidDaily.map(r=>r.date===day(5)&&r.sid===row.experimentArms[1].sid?
      {...r,spend:r.spend+9}:r)});
    const changed=await check('changed');
    const {target,comparison}=await client.reviewPrdAnalysis(changed.review);
    for(const r of comparison.ranges){
      assert.equal(typeof r.before,'string');
      assert.equal(typeof r.after,'string');
    }
    const {priorVersion,reviewKey}=target;
    const refresh=await preview({operation:'refresh',priorVersion,reviewKey});
    const ordinary=await analyze({method:'ordinary'});
    const exploratory=await analyze({...ordinary.selection,excluded:[day(6)]});
    const restored=await analyze({...exploratory.selection,excluded:exploratory.selection.excluded.filter(d=>d!==day(6))});
    assert.deepEqual([ordinary.analysis.coverage.pairedDays,exploratory.analysis.selectedCoverage.pairedDays,
      restored.analysis.coverage.pairedDays],[3,2,3]);
    assert.deepEqual(restored,ordinary);
    const corrected=await reopen('changed');
    const replay=await client.saveAnalysisDraft(input);
    assert.ok(replay.replayed&&replay.id===receipt.id);
    await h.save({...row,analysisMetric:'click'});
    const scope=await reopen('scope_changed');
    const draft={receipt:pick(receipt,['revision','replayed']),original:initial.markdown,saved,corrected,scope};
    return {draft,current:status(current),changed:status(changed),comparison:pick(comparison,['segment','ranges']),
      replace,restore,refresh,ordinary,exploratory};
  }finally{for(const close of cleanup)close();}
}

const a=await collect(false),b=await collect(true);
const sample={
  checkPrdAnalyses:{current:a.current,changed:a.changed,waiting:b.waiting,manual:b.manual},
  reviewPrdAnalysis:{comparison:a.comparison},
  previewPrd:{replace:a.replace,restore:a.restore,refresh:a.refresh},
  analyzeExperiment:{ordinary:a.ordinary,exploratory:a.exploratory,did:b.dual},
  saveAnalysisDraft:{...a.draft,gap:b.gap,paused:b.paused}
};
// Retain the original types but never publish volatile version stamps.
const json=JSON.stringify(sample,null,2).replace(/核对日 \d{4}-\d\d-\d\d/g,'核对日 <日期>')
  .replace(/[0-9a-f]{64}/gi,'<数据版本>')+'\n';
assert.doesNotMatch(json,/fixture-sid|approval|reviewKey|token|credential|https?:\/\//i);
if(process.argv[2]==='--check'){
  const file=new URL('../docs/design/workspace-samples.json',import.meta.url);
  assert.equal(await readFile(file,'utf8'),json,'Workspace 样例有变化，请核对 SDK 返回和前端使用方式。');
  console.log('Workspace 协作样例与当前 SDK 一致');
}else{
  process.stdout.write(json);
}
