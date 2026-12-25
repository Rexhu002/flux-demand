import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rehearseProject} from '../adapters/project/check.mjs';

function run(command,env={},body,error){
  const input=typeof body==='string'?body:JSON.stringify(body);
  const {status,stdout,stderr}=spawnSync(process.execPath,['adapters/project/cli.mjs',...command.split(' ')],
    {cwd:new URL('../',import.meta.url),env,encoding:'utf8',input,timeout:20000,maxBuffer:1024*1024});
  for(const key of ['LOCAL_FLOWDESK_URL','LOCAL_FLOWDESK_TOKEN'])if(env[key])assert.ok(!(stdout+stderr).includes(env[key]));
  assert.equal(status,error?1:0,stderr);
  if(error){
    assert.equal(stdout,'');
    const data=JSON.parse(stderr);
    assert.equal(data.code,error);
    assert.doesNotMatch(stderr,/trace|sensitive|mock-1|secret|at .*mjs/i);
    return;
  }
  assert.equal(stderr,'');
  return JSON.parse(stdout);
}

test('Flowdesk CLI rejects credentials in URLs, unknown routes and oversized or inconsistent input without echoing sensitive material',()=>{
  assert.ok(run('--help').read.includes('capabilities'));
  run('context 1001',{},null,'CONFIG_REQUIRED');
  const env={LOCAL_FLOWDESK_COMPANY:'default',LOCAL_FLOWDESK_URL:'http://127.0.0.1:1',LOCAL_FLOWDESK_TOKEN:'x'.repeat(48)};
  for(const url of ['https://sensitive:secret@site.example','http://site.example','https://site.example/?secret=1'])
    run('projects',{...env,LOCAL_FLOWDESK_URL:url},null,'CONFIG_REQUIRED');
  for(const command of ['approve 1001','context 0','review 1001/decision','context 1001 --all','history 1001 0',
    'questions 1001 -1','evidence 1001 ../secret','projects --all 1','submit 1001 --url']){
    run(command,env,null,'INVALID_ARGUMENT');
  }
  run('submit 1001',env,'{"sensitive":','INVALID_INPUT');
  run('submit 1001',env,{demandId:'1002',secret:'sensitive'},'INVALID_INPUT');
  run('submit 1001',env,{demandId:'1001',secret:'sensitive'.repeat(3500)},'TOO_LARGE');
  run('propose 1001',env,{demandId:'1001',action:'demand.status',approve:true},'INVALID_ARGUMENT');
  run('observe 1001',env,{demandId:'1001',generated:false},'INVALID_ARGUMENT');
});

test('real CLI reads a minimal project, receives independent evidence, and queues only human-reviewed proposals',async()=>{
  await rehearseProject(async({url,apps,snapshot,result,owner})=>{
    const as=token=>(command,body,error)=>run(command,{LOCAL_FLOWDESK_URL:url,LOCAL_FLOWDESK_COMPANY:'default',
      LOCAL_FLOWDESK_TOKEN:token},body,error);
    const get=as(apps.reader),write=as(apps.token),propose=as(apps.proposer);
    assert.equal(get('capabilities').canDecide,false);
    assert.deepEqual(get('projects').items.map(r=>r.demandId),['1001']);
    assert.equal(get('projects 2 --all').items.length,0);
    assert.doesNotMatch(JSON.stringify(write('context 1001')),/sids|materials|memory|A1|B1/);
    assert.deepEqual(write('context 1001 --sids').experiment.arms,snapshot.experiment.arms);
    get('context 1001 --sids',null,'MISSING_GRANT');write('context 1001 --memory',null,'MISSING_GRANT');
    get('context 1002',null,'HTTP_404');write('questions 1001',null,'HTTP_403');
    const review=get('review 1001');
    assert.equal(review.active,true);assert.equal(review.coverage.pairedDays,0);
    const b={...result,analysisId:'cli-evidence',generatedAt:new Date().toISOString(),qualityChecks:[],limitations:[],
      question:{id:'evidence',label:'有效率有多少'}};
    const rejected={...b,configVersion:'changed'};
    write('submit 1001',rejected,'HTTP_409');
    get('submit 1001',b,'HTTP_409'); // another connector's snapshot cannot be reused
    get('submit 1001',{...b,configVersion:get('context 1001').experiment.configVersion},'HTTP_403');
    assert.deepEqual(write('validate 1001',b),{valid:true,coveredDays:3,eligibleDays:3});
    assert.equal(get('questions 1001').items.length,1);
    const receipt=write('submit 1001',b);
    assert.equal(write('submit 1001',b).replayed,true);
    const all=get('questions 1001');
    assert.deepEqual(all.items.map(c=>c.status),['ready','needs_review']);
    assert.doesNotMatch(JSON.stringify(all),/jobRef|facts|inferences|recommendations|A1|B2/);
    const focus=all.items[0].latestAttempt.id;
    assert.equal(focus,receipt.id);
    const log=get('history 1001 1 '+focus);
    assert.equal(log.items.length,1);assert.equal(log.items[0].status,'ready');
    const evidence=get('evidence 1001 '+focus);
    assert.equal(evidence.id,receipt.id);assert.deepEqual(evidence.facts,result.facts);
    assert.equal(evidence.historical,false);
    const demandId='1001',occurredAt=new Date().toISOString();
    const candidate=write('observe 1001',{demandId,type:'meeting',sourceId:'local-source',version:'3',occurredAt,summary:'继续核对完整日'});
    assert.equal(candidate.status,'pending');
    const inbox=await owner('/api/agent/v1/observations?demandId=1001');
    assert.equal(inbox.items.find(i=>i.id===candidate.id).kind,'hypothesis');
    const p={demandId,action:'demand.status',eventId:'cli-pause',occurredAt,values:{state:'暂停'}};
    get('propose 1001',p,'HTTP_403');
    const first=propose('propose 1001',p);
    assert.equal(first.status,'pending');assert.equal(propose('propose 1001',p).id,first.id);
    const groups=propose('propose 1001',{...p,action:'experiment.groups',eventId:'cli-arms',values:{
      segment:1,effectiveDate:b.scope.endDate,reason:'模拟建议',changes:[{name:'基线',share:55},{name:'策略 B',sid:'C',share:45}]}});
    assert.equal(groups.status,'pending');
    assert.equal(propose('propose 1001',{...p,action:'schedule.update',eventId:'cli-plan',
      values:{planStart:b.scope.startDate,planEnd:b.scope.endDate}}).status,'pending');
    assert.equal((await owner('/api/workspace')).revision,1);
    assert.deepEqual(write('context 1001 --sids').experiment,snapshot.experiment);
  });
});
