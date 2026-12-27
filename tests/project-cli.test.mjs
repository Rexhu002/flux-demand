import {execFile} from 'node:child_process';
import {test} from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {rehearseProject} from '../adapters/project/check.mjs';

async function run(command,env={},body,error){
  const input=typeof body==='string'?body:JSON.stringify(body);
  // Keep the parent event loop free to retire loopback sockets during a
  // sequence of CLI invocations; do not reuse a connection closed while blocked.
  const {status,stdout,stderr}=await new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,['adapters/project/cli.mjs',...command.split(' ')],
      {cwd:new URL('../',import.meta.url),env,encoding:'utf8',timeout:20000,maxBuffer:1024*1024},
      (err,stdout,stderr)=>resolve({status:err?err.code:0,stdout,stderr}));
    child.stdin.on('error',err=>{if(err.code!=='EPIPE')reject(err);});
    child.stdin.end(input);
  });
  for(const key of ['LOCAL_FLOWDESK_URL','LOCAL_FLOWDESK_TOKEN','LOCAL_FLOWDESK_READER','LOCAL_FLOWDESK_INBOX_DIR'])if(env[key])assert.ok(!(stdout+stderr).includes(env[key]));
  assert.equal(status,error?1:0,stderr);
  if(error){
    assert.equal(stdout,'');
    const data=JSON.parse(stderr);
    assert.equal(data.code,error);
    assert.doesNotMatch(stderr,/trace|sensitive|mock-1|secret|at .*mjs/i);
    return;
  }
  assert.equal(stderr,'');
  if(command.startsWith('review-report --check')||command.startsWith('review-report --verify')&&command.includes('--text'))return stdout;
  return JSON.parse(stdout);
}

test('Flowdesk CLI rejects credentials in URLs, unknown routes and oversized or inconsistent input without echoing sensitive material',async()=>{
  assert.ok((await run('--help')).read.includes('capabilities'));
  await run('context 1001',{},null,'CONFIG_REQUIRED');
  const env={LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_URL:'http://127.0.0.1:1',LOCAL_FLOWDESK_TOKEN:'x'.repeat(48)};
  for(const url of ['https://sensitive:secret@site.example','http://site.example','https://site.example/?secret=1'])
    await run('projects',{...env,LOCAL_FLOWDESK_URL:url},null,'CONFIG_REQUIRED');
  for(const command of ['approve 1001','context 0','review 1001/decision','context 1001 --all','history 1001 0',
    'questions 1001 -1','evidence 1001 ../secret','projects --all 1','submit 1001 --url',
    'note 1001 ../secret 1','note 1001 thread','note 1001 thread 0','note 1001 thread 9007199254740992','note 1001 thread 1 --all']){
    await run(command,env,null,'INVALID_ARGUMENT');
  }
  await run('submit 1001',env,'{"sensitive":','INVALID_INPUT');
  await run('submit 1001',env,{demandId:'1002',secret:'sensitive'},'INVALID_INPUT');
  await run('submit 1001',env,{demandId:'1001',secret:'sensitive'.repeat(3500)},'TOO_LARGE');
  await run('propose 1001',env,{demandId:'1001',action:'demand.status',approve:true},'INVALID_ARGUMENT');
  await run('observe 1001',env,{demandId:'1001',generated:false},'INVALID_ARGUMENT');
});

test('real CLI reads a minimal project, receives independent evidence, and queues only human-reviewed proposals',async()=>{
  await rehearseProject(async({url,apps,snapshot,result,owner})=>{
    const as=token=>(command,body,error)=>run(command,{LOCAL_FLOWDESK_URL:url,LOCAL_FLOWDESK_COMPANY:'default',
      LOCAL_FLOWDESK_TOKEN:token},body,error);
    const get=as(apps.reader),write=as(apps.token),propose=as(apps.proposer);
    assert.equal((await get('capabilities')).canDecide,false);
    assert.deepEqual((await get('projects')).items.map(r=>r.demandId),['1001']);
    assert.equal((await get('projects 2 --all')).items.length,0);
    assert.doesNotMatch(JSON.stringify(await write('context 1001')),/sids|materials|memory|A1|B1/);
    assert.deepEqual((await write('context 1001 --sids')).experiment.arms,snapshot.experiment.arms);
    await get('context 1001 --sids',null,'MISSING_GRANT');await write('context 1001 --memory',null,'MISSING_GRANT');
    await get('context 1002',null,'HTTP_404');await write('questions 1001',null,'HTTP_403');
    const review=await get('review 1001');
    assert.equal(review.active,true);assert.equal(review.coverage.pairedDays,0);
    assert.equal(review.leadEvidence,undefined);
    assert.equal((await get('review 1001 --leads')).leadEvidence.state,'unconfigured');
    await get('review 1001 --leads --leads',null,'INVALID_ARGUMENT');
    const b={...result,analysisId:'cli-evidence',generatedAt:new Date().toISOString(),qualityChecks:[],limitations:[],
      question:{id:'evidence',label:'有效率有多少'}};
    const rejected={...b,configVersion:'changed'};
    await write('submit 1001',rejected,'HTTP_409');
    await get('submit 1001',b,'HTTP_409'); // another connector's snapshot cannot be reused
    await get('submit 1001',{...b,configVersion:(await get('context 1001')).experiment.configVersion},'HTTP_403');
    assert.deepEqual(await write('validate 1001',b),{valid:true,coveredDays:3,eligibleDays:3});
    assert.equal((await get('questions 1001')).items.length,1);
    const receipt=await write('submit 1001',b);
    assert.equal((await write('submit 1001',b)).replayed,true);
    const all=await get('questions 1001');
    assert.deepEqual(all.items.map(c=>c.status),['ready','needs_review']);
    const signals=await get('attention 1001');
    assert.equal(signals.projects['1001'].review,1);
    assert.equal(signals.items[0].key,all.items[1].key);
    const selection=await get('question 1001 '+signals.items[0].receipt+' '+signals.items[0].key);
    assert.equal(selection.selection.total,2);
    assert.deepEqual(selection.items,[all.items[1]]);
    assert.doesNotMatch(JSON.stringify(selection),/jobRef|facts|recommendations/);
    await get('question 1001 '+signals.items[0].receipt+' '+'a'.repeat(64),null,'HTTP_409');
    await get('question 1001',null,'INVALID_ARGUMENT');
    await get('question 1001 '+signals.items[0].receipt+' bad',null,'INVALID_ARGUMENT');
    const signalsOnly=as(apps.signals);
    const digest=await signalsOnly('digest');
    assert.deepEqual(digest.projects.map(p=>p.demandId),['1001']);
    assert.equal(digest.projects[0].items[0].key,signals.items[0].key);
    assert.equal(digest.requiresHumanDecision,true);
    assert.doesNotMatch(JSON.stringify(digest),/jobRef|facts|inferences|recommendations|A1|B2|\.example/);
    assert.equal((await signalsOnly('digest 2')).state,'empty');
    await signalsOnly('digest 0',null,'INVALID_ARGUMENT');
    await signalsOnly('digest 1 --all',null,'INVALID_ARGUMENT');
    await signalsOnly('question 1001 '+signals.items[0].receipt,null,'HTTP_403');
    await get('digest',null,'MISSING_GRANT');
    const daily=await get('inspect 1001');
    assert.equal(daily.demandVersion,review.demandVersion);
    assert.equal(daily.coverage.pairedDays,0);
    assert.equal(daily.attention.total,2);
    for(const field of ['key','period','sourceLabel','generatedAt','receivedAt','attemptCount']){
      assert.ok(signals.items[0][field]);
      assert.deepEqual(daily.attention.items[0][field],signals.items[0][field]);
    }
    assert.equal(daily.leadEvidence.state,'unconfigured');
    assert.equal(daily.checks.state,'missing_grant');assert.equal(daily.references.state,'missing_grant');
    assert.equal(daily.requiresHumanDecision,true);
    assert.doesNotMatch(JSON.stringify(daily),/jobRef|facts|inferences|recommendations|A1|B2|\.example/);
    await write('inspect 1001',null,'MISSING_GRANT');
    await get('inspect 1002',null,'HTTP_404');
    await get('inspect 1001 --all',null,'INVALID_ARGUMENT');
    await get('attention 1001 2',null,'INVALID_ARGUMENT');
    await write('attention 1001',null,'HTTP_403');
    assert.doesNotMatch(JSON.stringify(all),/jobRef|facts|inferences|recommendations|A1|B2/);
    const focus=all.items[0].latestAttempt.id;
    assert.equal(focus,receipt.id);
    const log=await get('history 1001 1 '+focus);
    assert.equal(log.items.length,1);assert.equal(log.items[0].status,'ready');
    const evidence=await get('evidence 1001 '+focus);
    assert.equal(evidence.id,receipt.id);assert.deepEqual(evidence.facts,result.facts);
    assert.equal(evidence.historical,false);
    assert.equal(log.items[0].currentAttempt,true);assert.equal(evidence.currentAttempt,true);
    // One human captures a decision. A different, read-only identity can
    // follow the exact reference only with explicit journal and analysis grants.
    const both=as(apps.evidenceReader);
    await owner('/api/project-memory?id=1001',{op:'capture',demandVersion:evidence.demandVersion,
      eventId:'hold-for-review',analysisReceipt:focus,parts:[{kind:'decision',text:'暂不调整'}]});
    await get('context 1001 --memory',null,'MISSING_GRANT');
    assert.equal((await both('context 1001')).memory,undefined);
    const withNotes=await both('context 1001 --memory'),note=withNotes.memory[0];
    assert.equal(note.analysisReceipt,focus);assert.equal(note.text,'暂不调整');
    const changes='changes 1001 '+note.id+' '+note.version;
    assert.equal((await both(changes)).comparison.state,'waiting');
    assert.doesNotMatch(JSON.stringify(withNotes),/jobRef|facts|inferences|recommendations|A1|B2/);
    assert.equal((await both('evidence 1001 '+note.analysisReceipt)).currentAttempt,true);
    await write('submit 1001',{...b,analysisId:'later-gap',generatedAt:new Date().toISOString(),facts:[],
      qualityChecks:[],inferences:[],recommendations:[],limitations:['待补齐'],
      provenance:{...b.provenance,coverage:'pending',dataThrough:null}});
    const revised=await both('history 1001 1 '+focus);
    const comparison=await both(changes);
    assert.equal(comparison.comparison.state,'incomplete');
    assert.doesNotMatch(JSON.stringify(comparison),/jobRef|inferences|recommendations|A1|B2|disposition|暂不调整/);
    assert.equal(comparison.comparison.original.id,focus);
    assert.equal(comparison.comparison.latest.id,revised.items[0].id);
    assert.deepEqual(revised.items.map(a=>[a.status,a.currentAttempt]),[['pending',true],['ready',false]]);
    const pinned=await both('evidence 1001 '+note.analysisReceipt);
    assert.equal(pinned.currentAttempt,false);assert.deepEqual(pinned.facts,result.facts);
    for(let i=0;i<6;i++)await owner('/api/project-memory?id=1001',{op:'add',eventId:'later-'+i,demandVersion:evidence.demandVersion,
      kind:'progress',text:'项目同步 '+i});
    assert.ok((await both('context 1001 --memory')).memory.every(n=>n.kind==='progress'));
    const lookup='note 1001 '+note.id+' ';
    assert.deepEqual((await both(lookup+note.version)).note,note);
    await both(lookup+2,null,'HTTP_404');
    await get(lookup+note.version,null,'HTTP_403');
    const demandId='1001',occurredAt=new Date().toISOString();
    const candidate=await write('observe 1001',{demandId,type:'meeting',sourceId:'local-source',version:'3',occurredAt,summary:'继续核对完整日'});
    assert.equal(candidate.status,'pending');
    const inbox=await owner('/api/agent/v1/observations?demandId=1001');
    assert.equal(inbox.items.find(i=>i.id===candidate.id).kind,'hypothesis');
    const p={demandId,action:'demand.status',eventId:'cli-pause',occurredAt,values:{state:'暂停'}};
    await get('propose 1001',p,'HTTP_403');
    const first=await propose('propose 1001',p);
    assert.equal(first.status,'pending');assert.equal((await propose('propose 1001',p)).id,first.id);
    const groups=await propose('propose 1001',{...p,action:'experiment.groups',eventId:'cli-arms',values:{
      segment:1,effectiveDate:b.scope.endDate,reason:'模拟建议',changes:[{name:'基线',share:55},{name:'策略 B',sid:'C',share:45}]}});
    assert.equal(groups.status,'pending');
    assert.equal((await propose('propose 1001',{...p,action:'schedule.update',eventId:'cli-plan',
      values:{planStart:b.scope.startDate,planEnd:b.scope.endDate}})).status,'pending');
    assert.equal((await owner('/api/workspace')).revision,1);
    assert.deepEqual((await write('context 1001 --sids')).experiment,snapshot.experiment);
  });
});

test('self-hosted CLI prepares all shared comparisons only after three paired days, then rechecks the cited version',async t=>{
  assert.ok((await run('--help')).read.includes('materials id [revision]'));
  await rehearseProject(async({apps,url,owner,snapshot})=>{
    const env={LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_URL:url,LOCAL_FLOWDESK_TOKEN:apps.preparer};
    await run('materials 1001 bad',env,undefined,'INVALID_ARGUMENT');
    await run('materials 1001',{...env,LOCAL_FLOWDESK_TOKEN:apps.evidenceReader},undefined,'HTTP_403');
    const path='/api/project-memory?id=1001';
    await owner(path,{op:'capture',parts:[{kind:'decision',text:'先不放量'},{kind:'action',text:'等够三天再看'}],
      via:'chat',eventId:crypto.randomUUID(),demandVersion:(await owner(path)).version});
    const start=Date.parse(snapshot.experiment.ordinary.startDate);
    async function supply(n){
      const state=await owner('/api/workspace'),row=state.records.demands.find(d=>d.id===1001);
      const sidDaily=Array.from({length:n},(_,i)=>new Date(start+i*86400000).toISOString().slice(0,10))
        .flatMap(date=>['A1','A2','B1','B2'].map(sid=>({date,sid,placement:'推荐卡',impressions:1000,clicks:100,
          deep:sid.startsWith('A')?10:12,spend:50,updatedAt:new Date().toISOString()})));
      await owner('/api/workspace',{revision:state.revision,changes:[{c:'demands',k:'1001',v:{...row,sidDaily}}]});
    }
    await supply(2);
    await run('review-brief 2',env,undefined,'INVALID_ARGUMENT');
    const base=await run('review-changes --start',env);
    assert.equal(base.mode,'baseline');assert.deepEqual(base.items,[]);
    const morning=await run('review-daily --start',env);
    assert.equal(morning.items[0].priority,'wait');assert.ok(morning.text.includes('2/3'));
    assert.deepEqual(morning.checkpoint,base.checkpoint);
    await run('review-daily',env,'','INVALID_INPUT');
    await run('review-daily --all',env,undefined,'INVALID_ARGUMENT');
    await run('review-daily',env,morning,'CHECKPOINT_INVALID');
    const local={...env,LOCAL_FLOWDESK_READER:'opaque-local-reader'};
    await run('review-inbox --start',env,undefined,'READER_REQUIRED');
    await run('review-inbox --all',local,undefined,'INVALID_ARGUMENT');
    await run('review-inbox',local,{start:true},'INVALID_ARGUMENT');
    await run('review-inbox',local,{state:morning.checkpoint},'INBOX_INVALID');
    await run('review-inbox',local,' '.repeat(98305),'TOO_LARGE');
    const dir=mkdtempSync(join(tmpdir(),'local-inbox-cli-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const store={...local,LOCAL_FLOWDESK_INBOX_DIR:dir};
    const box='review-inbox --local';
    await run(box+' --start',local,undefined,'INBOX_STORAGE');
    await run(box+' --apply',store,' '.repeat(4097),'TOO_LARGE');
    await run(box+' --apply',store,'[]','INVALID_INPUT');
    const ready=await run(box+' --start',store);
    assert.equal(ready.items[0].priority,'wait');
    assert.ok(!('state' in ready));
    const action={...ready.controls[0],op:'ignore'};
    assert.equal((await run(box+' --apply',store,action)).totals.ignored,1);
    await run(box+' --apply',store,action,'INBOX_STALE');
    assert.equal((await run(box,store)).totals.ignored,1);
    const first=await run('review-inbox --start',local);
    assert.equal(first.items[0].priority,'wait');
    const handled=await run('review-inbox',local,{state:first.state,action:{...first.controls[0],op:'snooze'}});
    assert.equal(handled.totals.snoozed,1);assert.ok(handled.quiet);
    assert.equal(handled.items.length,0);
    await run('review-changes',env,'','INVALID_INPUT');
    await run('review-changes',env,' '.repeat(65537),'TOO_LARGE');
    await run('review-changes',env,base,'CHECKPOINT_INVALID');
    await run('review-changes wrong',env,undefined,'INVALID_ARGUMENT');
    const initial=await run('review-brief',env);
    assert.equal(initial.counts.waiting,1);
    const waiting=await run('materials 1001',env);
    const read='review-trace 1001';
    const held=await run(read,env);
    const early=await run('review-report --from 1001',env,morning);
    assert.equal(early.items[0].state,'waiting');assert.equal(early.items[0].figures,null);
    assert.equal(held.state,'waiting');assert.equal(held.draft,null);assert.equal(held.revision,waiting.revision);
    for(const suffix of [' --notes',' '+held.revision+' --notes --notes',' '+held.revision+' --pin bad',' '+held.revision+' thread'])
      await run(read+suffix,env,undefined,'INVALID_ARGUMENT');
    await run(read,{...env,LOCAL_FLOWDESK_TOKEN:apps.evidenceReader},undefined,'HTTP_403');
    assert.equal(initial.items[0].revision,waiting.revision);
    assert.equal(waiting.state,'waiting');assert.equal(waiting.coverage.pairedDays,2);assert.equal(waiting.draft,null);
    await supply(3);
    await run('review-report --check',env,early,'HTTP_409');
    await run('review-report --verify --text',env,early,'HTTP_409');
    await run('review-report --from 1001',env,morning,'HTTP_409');
    const refreshed=await run('review-report --refresh',env,early);
    assert.match(refreshed.text,/相对变化 \+20\.00%/);
    assert.ok(refreshed.updates.items[0].reasons.includes('复核进度'));
    const guide=await run('review-report --check',env,refreshed);
    assert.match(guide,/AD-1001.*复核进度/);assert.doesNotMatch(guide,/signature|相对变化|checkpoint|ticket/);
    assert.equal(await run('review-report --verify --text',env,refreshed),refreshed.text+'\n');
    await run('materials 1001 '+waiting.revision,env,undefined,'HTTP_409');
    await run(read+' '+held.revision,env,undefined,'HTTP_409');
    await run('review-inbox',local,{state:handled.state,action:{...handled.controls[0],op:'restore'}},'INBOX_STALE');
    const woken=await run('review-inbox',local,{state:handled.state});
    const recovered=await run(box,store);
    assert.equal(recovered.freshCount,1);
    assert.equal(recovered.items[0].revision,woken.items[0].revision);
    assert.equal(woken.freshCount,1);assert.equal(woken.totals.pending,1);
    assert.equal(woken.items[0].evidence.comparisons[0].relative,20);
    assert.match(woken.text,/已有约定满足条件/);
    assert.doesNotMatch(JSON.stringify(woken),/先不放量|mock-1|"assigned"|"eventId"/);
    await run('review-brief 1 '+initial.revision,env,undefined,'HTTP_409');
    const brief=await run('review-brief',env);
    assert.equal(brief.counts.ready,1);
    const changed=await run('review-changes',env,base.checkpoint);
    assert.equal(changed.changedCount,1);
    const daily=await run('review-daily',env,base.checkpoint);
    assert.equal(daily.items[0].revision,changed.items[0].revision);
    assert.equal(daily.items[0].priority,'ready');
    assert.match(daily.text,/转化数/);assert.match(daily.text,/相对变化 \+20\.00%/);
    assert.match(daily.text,/计划分流不等/);
    assert.deepEqual(daily.checkpoint,changed.checkpoint);
    assert.equal((await run('review-daily',env,daily.checkpoint)).quiet,true);
    assert.equal(changed.items[0].revision,brief.items[0].revision);
    assert.ok(changed.items[0].reasons.some(r=>r.code==='became_ready'));
    assert.deepEqual((await run('review-changes',env,changed.checkpoint)).items,[]);
    const all=await run('review-brief --all',env);
    assert.deepEqual(all.items,brief.items);assert.equal(all.pages,1);
    const packet=await run('materials 1001 '+brief.items[0].revision,env);
    assert.equal(packet.state,'ready');assert.equal(packet.coverage.pairedDays,3);
    assert.deepEqual(packet.draft.facts.comparisons,[{control:1,treatment:1,controlValue:60,treatmentValue:72,relative:20}]);
    assert.match(packet.draft.body,/计划分流不等/);
    assert.deepEqual(await run('materials 1001 '+packet.revision,env),packet);
    const {id,version}=woken.items[0].examples[0].note;
    const traceCmd=[read,woken.items[0].revision,id,version,'--notes'].join(' ');
    const trace=await run(traceCmd,env);
    assert.equal(trace.state,'ready');assert.deepEqual(trace.draft.facts,packet.draft.facts);
    assert.ok(trace.draft.body.endsWith(packet.draft.body));
    assert.match(trace.draft.body,/未授权回查手记原文/);
    assert.deepEqual(trace.records,{state:'missing_grant'});
    assert.doesNotMatch(JSON.stringify(trace),/先不放量|mock-1|eventId/);
    assert.deepEqual(await run(traceCmd+' --pin '+trace.traceRevision,env),trace);
    await run(traceCmd+' --pin '+held.traceRevision,env,undefined,'HTTP_409');
    const discussion=await run('review-report --from 1001',env,woken);
    assert.deepEqual(await run('review-report 1001',env),discussion);
    assert.deepEqual(discussion.items[0].figures.comparisons,packet.draft.facts.comparisons);
    assert.equal(await run('review-report --verify --text',env,discussion),discussion.text+'\n');
    const scoped=await run('review-report --verify --questions',env,discussion);
    assert.equal(scoped.view,'review-report-questions');assert.equal(scoped.state,'missing_grant');
    assert.match(scoped.text,/未获项目分析读取权限/);
    assert.equal(await run('review-report --verify --text --questions',env,discussion),scoped.text+'\n');
    assert.doesNotMatch(await run('review-report --check --questions',env,discussion),/相对变化/);
    await run('review-report --verify --questions --questions',env,discussion,'INVALID_ARGUMENT');
    await run('review-report --check --text --questions',env,discussion,'INVALID_ARGUMENT');
    await run('review-report --verify --questions',env,scoped,'REPORT_INVALID');
    const analyst={...env,LOCAL_FLOWDESK_TOKEN:apps.analyst};
    await run('review-report --verify --questions',analyst,discussion,'REPORT_INVALID');
    const prepared=await run('review-report 1001',analyst);
    const guideWithQuestions=await run('review-report --check --questions',analyst,prepared);
    assert.match(guideWithQuestions,/AD-1001.*需核对 1/);
    assert.doesNotMatch(guideWithQuestions,/相对变化|推算日均/);
    const detailed=await run('review-report --verify --questions --text',analyst,prepared);
    assert.match(detailed,/相对变化 \+20\.00%/);assert.match(detailed,/质量项待核对/);
    assert.doesNotMatch(detailed,/mock-1|不可公开|sample-job|未关联记录|A1|B2/);
    await run('review-report --topics 1001 --text',analyst,prepared,'INVALID_ARGUMENT');
    await run('review-report --topics 1002',analyst,prepared,'INVALID_ARGUMENT');
    await run('review-report --topics 1001',env,discussion,'MISSING_GRANT');
    const topics=await run('review-report --topics 1001',analyst,prepared);
    assert.equal(topics.items[0].label,'线索有效率');
    assert.equal(topics.items[0].checkLabel,'未关联');
    assert.deepEqual(await run('review-report --topics 1001 '+topics.revision,analyst,prepared),topics);
    await run('review-report --topics 1001 '+'0'.repeat(64),analyst,prepared,'HTTP_409');
    assert.doesNotMatch(JSON.stringify(topics),/mock-1|不可公开|sample-job|未关联记录|A1|B2|signature|相对变化/);
    await run('review-report --verify',analyst,topics,'REPORT_INVALID');
    assert.match(discussion.text,/转化数/);assert.match(discussion.text,/相对变化 \+20\.00%/);
    assert.doesNotMatch(JSON.stringify(discussion),/先不放量|A1|B2|ticket|checkpoint|mock-1/);
    await run('review-report --verify',env,{...discussion,text:'sensitive'},'REPORT_INVALID');
    await run('review-report --verify --text',env,' '.repeat(1048577),'TOO_LARGE');
    await owner(path,{op:'capture',parts:[{kind:'decision',text:'先不放量'},{kind:'action',text:'等满五个完整日再复核'}],
      via:'chat',eventId:crypto.randomUUID(),demandVersion:(await owner(path)).version});
    const choose=await run('review-report 1001',env);
    assert.equal(choose.state,'choose');
    const options=await run('review-report --check',env,choose);
    assert.ok(options.includes(choose.text));assert.match(options,/--pick/);
    await run('review-report --check --text',env,choose,'INVALID_ARGUMENT');
    await run('review-report --check',env,{...choose,text:'sensitive'},'REPORT_INVALID');
    await run('review-report --verify --text',env,choose,'REPORT_INVALID');
    await run('review-report --pick 1001=1 1001=2',env,choose,'INVALID_ARGUMENT');
    const chosen=await run('review-report --pick 1001=2',env,choose);
    assert.match(chosen.text,/最近目标 5 天/);
    assert.deepEqual(await run('review-report --verify',env,chosen),chosen);
    assert.equal((await owner('/api/workspace')).revision,3);
  },{materials:true});
});
