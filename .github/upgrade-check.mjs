// Exercise the previous upstream implementation and the candidate distribution against one temporary SQLite database.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';

const root=fileURLToPath(new URL('../',import.meta.url));
const supported=readFileSync(new URL('upgrade-from',import.meta.url),'utf8').trim().split(/\s+/);
if(!process.argv[2]){
  for(const sha of supported)execFileSync(process.execPath,[fileURLToPath(import.meta.url),sha],{stdio:'inherit'});
  process.exit(0);
}
const baseline=process.argv[2];
assert.ok(supported.includes(baseline));
const legacy=baseline.startsWith('4d458d9');
assert.match(baseline,/^[a-f0-9]{40}$/);
const scratch=mkdtempSync(join(tmpdir(),'flowdesk-upgrade-'));
const oldDir=join(scratch,'previous'),newDir=join(scratch,'candidate'),database=join(scratch,'mock.sqlite');
const admin={issuer:'company-sso',subject:'test-owner',owner:true};
const member={issuer:'company-sso',subject:'test-member'};
const demand={id:1,title:'模拟分组切换',owner:member.subject,state:'实验中',cat:'广告体验',priority:'P1 高',created:'2026-01-01',updated:'2026-01-05',
  logs:[],sid:'second',sidStart:'2026-01-04',segmentHistory:[{number:1,sid:'first',start:'2026-01-01',closed:'2026-01-04',dailyMeasurements:[{date:'2026-01-02',control:4}]}]};
const report={id:'qa-week',mode:'week',start:'2026-01-05',end:'2026-01-11',scope:'全部',savedAt:'2026-01-12T08:00:00Z',markdown:'# 模拟周报\n历史实验结果'};
const income={date:'2026-01-02',scene:'信息流',adType1:'图片',workstreamId:'样例',revenue:42,impressions:100};

const sidRehearsal=baseline.startsWith('f6d7cc1');
if(sidRehearsal){
  const day={date:'2026-01-06',sid:'second',placement:'推荐',impressions:100,clicks:1,spend:1.2,deep:0,updatedAt:'2026-01-09T00:00:00Z'};
  demand.sidDaily=[day];
  demand.segmentHistory[0].sidDaily=[{...day,sid:'first',date:'2026-01-02',spend:0}];
}
function convert(input,output,...options){
  const info=JSON.parse(execFileSync(process.execPath,['scripts/sid-storage-copy.mjs','--input',input,'--output',output,...options],{cwd:newDir,encoding:'utf8'}));
  assert.equal(info.changed,2);
  assert.equal(info.observations,4);
  return output;
}
async function open(rootDir,dbpath=database,env={}){
  const load=name=>import(pathToFileURL(join(rootDir,'server',name)));
  const {openDatabase}=await load('sqlite.mjs'),{workbenchApi}=await load('member-access.mjs');
  const db=openDatabase(dbpath);
  const request=(path,options={},actor=admin)=>workbenchApi(new Request(new URL(path,'https://local.test'),options),db,env,'',actor);
  async function api(path,body,actor){
    const res=await request(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{},actor);
    const data=await res.json();assert.equal(res.status,200,JSON.stringify(data));return data;
  }
  async function importIncome(){
    const context=vm.createContext({Blob,crypto,console,companyId:'default',demoMode:false,rows:[],activityUuid:()=>crypto.randomUUID(),
      document:{addEventListener(){},querySelector(){return null;}},rankPool:x=>x,readDemands:JSON.parse,render(){},toast(){},fetch:request});
    for(const name of ['database.js','revenue.js'])vm.runInContext(readFileSync(join(rootDir,'dist',name),'utf8'),context);
    await vm.runInContext('workspaceRequest().then(state=>{workspaceState=state;})',context);
    await context.importRevenue({schemaVersion:1,currency:'CNY',timezone:'Asia/Shanghai',records:[income]});
  }
  return {db,api,request,importIncome,close:()=>db.close()};
}
// Use both real versions of the v1 client and server. An old receipt has no
// explicit question; upgrading and rolling back must not rewrite its payload.
async function checkAnalysisUpgrade(){
  const filename=join(scratch,'analysis.sqlite'),company='default',token=crypto.randomUUID(),url='https://local.test';
  const app={company,token,id:'synthetic',label:'演练',demandIds:['7'],actions:['project.context.read','analysis.submit']};
  const env={FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app]),FLOWDESK_OWNER_SUBJECT:admin.subject,FLOWDESK_PROXY_KEY:'fixture'};
  const openVersion=async(rootDir,fn)=>{
    const lib=name=>import(pathToFileURL(join(rootDir,name)));
    const {agentApi}=await lib('server/agent.mjs'),{projectClient}=await lib('adapters/project/client.mjs');
    const h=await open(rootDir,filename,env);
    const client=projectClient({company,url,token},(u,o)=>agentApi(new Request(u,o),h.db,env));
    try{await fn(h.api,client,h.db);}finally{h.close();}
  };
  const endpoint='/api/agent/v1/analysis-results?';
  const journal='/api/project-memory?id=7',week='2020-01-06';
  let original,record,note;
  await openVersion(oldDir,async(api,client)=>{
    const row={id:7,title:'历史分析',state:'实验中',owner:'',cat:'广告体验',priority:'P1 高',created:'2020-01-01',
      updated:'2020-01-01',sidStart:'2020-01-01',expStart:'2020-01-02',expEnd:'2020-01-03',placements:['卡片'],logs:[],
      experimentArms:[{name:'基线',role:'control',sid:'sample-1',strategy:'模拟对照',share:50},
        {name:'实验',role:'treatment',sid:'sample-2',strategy:'模拟实验',share:50}]};
    await api('/api/workspace',{revision:0,changes:[{c:'demands',k:'7',v:row}]});
    await api('/api/agent/v1/connectors',{connector:app.id,generation:'',enabled:true});
    const context=await client.context('7'),e=context.experiment;
    original={schemaVersion:1,demandId:'7',analysisId:'original',segment:e.segment,configVersion:e.configVersion,
      generatedAt:new Date().toISOString(),skill:{id:'quality',version:'1'},
      scope:{...e.ordinary,armIds:e.arms.map(a=>a.id),placements:e.placements,aggregation:'group_sum'},
      provenance:{provider:'fixture',jobRef:'old',coverage:'complete',dataThrough:e.ordinary.endDate},
      facts:[{key:'value',label:'消耗',unit:'元',values:{'arm-1':0,'arm-2':3}}],
      qualityChecks:[],limitations:[],inferences:[],recommendations:[]};
    await client.analysis(context,original);
    record=(await api(endpoint+'demandId=7')).items[0];
  });
  await openVersion(newDir,async(api,client)=>{
    assert.deepEqual((await api(endpoint+'ids=7')).items,[record]);
    const ctx=await client.context('7');
    assert.equal((await client.analysis(ctx,original)).replayed,true);
    // Attach the original v1 result before a later incomplete run arrives.
    const capture=await api(journal,{op:'capture',eventId:'manual-upgrade',demandVersion:record.demandVersion,
      analysisReceipt:record.id,parts:[{kind:'decision',text:'先不放量'}]});
    const {id,version,kind,text,analysisReceipt}=capture.items[0];
    assert.equal(analysisReceipt,record.id);
    note={judgment:text,nextStep:'',hidden:false,pinned:false,analysisLinks:[{id,version,kind}]};
    await client.analysis(ctx,{...original,analysisId:'second',facts:[],limitations:['等待产出'],
      provenance:{...original.provenance,coverage:'pending',dataThrough:null}});
    await client.analysis(ctx,{...original,analysisId:'another',question:{id:'other',label:'另一个问题'}});
  });
  await openVersion(newDir,async api=>{
    const {items}=await api(endpoint+'view=questions&demandId=7');
    assert.deepEqual(items.map(q=>q.status),['ready','pending']);
    assert.equal(items[1].latestValidResult.id,record.id);
    assert.deepEqual((await api(endpoint+'view=history&demandId=7&receipt='+record.id)).items,[{...record,status:'ready',currentAttempt:false}]);
  });
  await openVersion(oldDir,async api=>{
    const {items}=await api(endpoint+'demandId=7');
    assert.equal(items.length,3);assert.deepEqual(items.at(-1),record);
    assert.equal(items[0].question.id,'other');
    assert.equal((await api(journal)).items[0].text,note.judgment);
  });
  await openVersion(newDir,async api=>{
    const {revision,records}=await api('/api/workspace');
    const v={...records.demands[0],weeklyNotes:{[week]:note}};
    await api('/api/workspace',{revision,changes:[{c:'demands',k:'7',v}]});
  });
  for(const dir of [oldDir,newDir])await openVersion(dir,async api=>{
    assert.deepEqual((await api('/api/workspace')).records.demands[0].weeklyNotes[week],note);
    assert.equal((await api(journal)).items[0].analysisReceipt,record.id);
  });
  console.log('PASS v1 analysis receipt, question upgrade, restart and previous-binary readback');
  console.log('PASS linked decision and weekly note survive restart, downgrade read and re-upgrade');
  const {tickProjectReviews}=await import(pathToFileURL(join(newDir,'server/review-events.mjs')));
  const feed='/api/project-memory?view=reviews';
  let receipt;
  await openVersion(newDir,async(api,client,db)=>{
    assert.equal((await tickProjectReviews(db,env)).created,0);
    const context=await client.context('7');
    receipt=await client.analysis(context,{...original,analysisId:'revised',configVersion:context.experiment.configVersion,
      generatedAt:new Date().toISOString(),facts:[{...original.facts[0],values:{'arm-1':3,'arm-2':0}}]});
    assert.equal((await tickProjectReviews(db,env)).created,1);
    const {items:[event]}=await api(feed);
    assert.deepEqual(event.evidence.comparison.changes[0].before,[0,3]);
    await api(feed,{op:'acknowledge',receipt:receipt.id,version:event.version,eventId:event.eventId});
  });
  await openVersion(oldDir,async api=>{
    assert.equal((await api(journal)).items[0].analysisReceipt,record.id);
    assert.equal((await api(endpoint+'demandId=7')).items[0].id,receipt.id);
  });
  await openVersion(newDir,async(api,client,db)=>{
    assert.deepEqual(await tickProjectReviews(db,env),{examined:0,created:0,errors:0});
    const {items}=await api(feed);
    assert.equal(items.length,1);assert.equal(items[0].disposition,'reviewed');
    assert.equal(items[0].reviewedReceipt,receipt.id);
    assert.equal(items[0].evidence.comparison.original.id,record.id);
    assert.deepEqual(items[0].evidence.comparison.changes[0].after,[3,0]);
    assert.equal((await api(journal)).items[0].text,note.judgment);
  });
  console.log('PASS unlabelled v1 question, notified change and personal acknowledgement survive downgrade and re-upgrade');
}
// V3.1 Markdown lacked scoped quote receipts. Upgrading must not fabricate a
// receipt for it. A downgrade can still read a new quotation as ordinary text.
async function checkPrdUpgrade(hasReceipts){
  const checks='/api/workspace-prds?view=analysis-checks&projectId=1';
  const path=join(scratch,'prd.sqlite'),endpoint='/api/workspace-prds';
  const list=endpoint+'?view=analyses&projectId=1&id=plan';
  const read='/api/workspace-projects?view=document&projectId=1&id=plan&version=';
  const {experiment,day}=await import(pathToFileURL(join(oldDir,'tests/review-fixture.mjs')));
  const {doc}=await import(pathToFileURL(join(oldDir,'tests/history-fixture.mjs')));
  const insert=async(app,version,selection)=>{
    const input={projectId:1,change:{operation:'append',version,id:'plan'},source:{type:'analysis',selection}};
    const {approval,preview}=await app.api(endpoint,{op:'preview',...input});
    await app.api(endpoint,{op:'apply',...input,approval,eventId:crypto.randomUUID(),confirmed:true});
    return preview.body;
  };
  const old=await open(oldDir,path);
  let first,second;
  try{
    const row={...experiment({did:false}),projectDocs:[doc]};
    await old.api('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:row}]});
    first=await insert(old,1,{});
  }finally{old.close();}
  const upgraded=await open(newDir,path);
  try{
    assert.deepEqual((await upgraded.api(list)).items.map(i=>i.version),hasReceipts?[2]:[]);
    assert.deepEqual((await upgraded.api(checks)).items.map(i=>i.reason),[hasReceipts?'same_data':'unverified']);
    assert.equal((await upgraded.api(read+2)).document.text,first);
    second=await insert(upgraded,2,{excluded:[day(6)]});
    assert.ok(second.startsWith(first));
  }finally{upgraded.close();}
  const rollback=await open(oldDir,path);
  try{assert.equal((await rollback.api(read+3)).document.text,second);}
  finally{rollback.close();}
  const reopened=await open(newDir,path);
  try{
    const {items}=await reopened.api(list);
    assert.deepEqual(items.map(item=>item.version),hasReceipts?[3,2]:[3]);
    assert.deepEqual((await reopened.api(checks)).items.map(i=>i.reason),[hasReceipts?'same_data':'unverified','same_data']);
    assert.deepEqual(items[0].selection.excluded,[day(6)]);
    assert.equal((await reopened.api(read+2)).document.text,first);
    const {records,revision}=await reopened.api('/api/workspace');
    const row=records.demands[0];
    row.sidDaily.find(d=>d.date===day(6)&&d.sid.endsWith('1')).spend+=9;
    await reopened.api('/api/workspace',{revision,changes:[{c:'demands',k:'1',v:row}]});
    const [original,later]=(await reopened.api(checks)).items;
    assert.equal(!!original.review,hasReceipts);
    const review=ref=>reopened.api(endpoint+'?view=analysis-review&'+new URLSearchParams(ref));
    if(hasReceipts)assert.match((await review(original.review)).comparison.ranges[0].after,/\+50\.00%/);
    assert.deepEqual((await review(later.review)).comparison.ranges.map(r=>r.changed),[true,false]);
    assert.equal((await reopened.api(read+3)).document.text,second);
  }finally{reopened.close();}
  console.log('PASS '+(hasReceipts?'retained PRD proof':'V3.1 PRD text')+', quote review, rollback and re-upgrade');
}
// Read a real prior client's notes and draft through both versions. Neither
// starting nor cancelling an unsaved preview may alter this database.
async function checkThreadUpgrade(){
  const path=join(scratch,'threads.sqlite');
  let saved;
  for(const dir of [oldDir,newDir,oldDir]){
    const {workspaceClient}=await import(pathToFileURL(join(dir,'adapters/workspace/client.mjs')));
    const host=await open(dir,path);
    try{
      const sdk=workspaceClient({fetcher:host.request});
      if(!saved){
        const {thread}=await sdk.createThread({work:{draft:'历史草稿',nextStep:'再核对一天'}});
        await sdk.note({id:thread.id,revision:1,eventId:'prior',question:'确认后再讨论'});
        saved=await sdk.resumeThread({id:thread.id});
        assert.equal(saved.turns.length,1);
      }
      if(dir===newDir){
        const preview=await sdk.previewFirst({work:{draft:'待定'},model:'demo',question:'需要补充什么'});
        assert.ok(preview.approval.id);
      }
      assert.deepEqual(await sdk.resumeThread({id:saved.thread.id}),saved);
      assert.deepEqual((await sdk.listThreads()).items.map(item=>item.id),[saved.thread.id]);
    }finally{host.close();}
  }
  console.log('PASS previous private notes and draft, unsaved first preview and rollback');
}

// Old personal clients can still edit the note. Neither that edit nor the
// upstream correction may rewrite the new server's first-turn evidence.
async function checkAnalysisDraftUpgrade(){
  const path=join(scratch,'analysis-draft.sqlite');
  const {experiment}=await import(pathToFileURL(join(oldDir,'tests/review-fixture.mjs')));
  const row=experiment({did:false});
  let id,report;
  for(const [step,dir] of [oldDir,newDir,oldDir,newDir].entries()){
    const {workspaceClient}=await import(pathToFileURL(join(dir,'adapters/workspace/client.mjs')));
    const host=await open(dir,path);
    try{
      const sdk=workspaceClient({fetcher:host.request});
      const write=revision=>host.api('/api/workspace',{revision,changes:[{c:'demands',k:'1',v:row}]});
      if(step===0){
        await write(0);
        report=await sdk.analyzeExperiment({projectId:1,selection:{excluded:['2025-01-06']}});
      }else if(step===1){
        const saved=await sdk.saveAnalysisDraft({report,draft:'个人判断',eventId:'first-draft'});
        id=saved.id;
      }else{
        const opened=await sdk.resumeThread({id});
        assert.equal(opened.turns[0].evidence.markdown,report.markdown);
        assert.deepEqual(opened.turns[0].evidence.analysis,report.analysis);
        if(step===2){
          assert.equal(opened.thread.work.draft,'个人判断');
          await sdk.updateThread({id,revision:opened.thread.revision,work:{draft:'更新判断'}});
          row.sidDaily.at(-1).spend+=9;
          await write((await host.api('/api/workspace')).revision);
        }else{
          assert.equal(opened.thread.work.draft,'更新判断');
          assert.equal(opened.live.draftCheck.state,'changed');
          assert.match(opened.live.draftCheck.markdown,/\+75\.00%/);
        }
      }
    }finally{host.close();}
  }
  console.log('PASS previous review, private weekly draft, rollback edit and correction on re-upgrade');
}
// The same decision-only reader keeps its old projection. Discovering work
// requires fresh consent even when reusing its connector ID and token.
async function checkResumeUpgrade(existingIndex=false){
  // #51 and #52 already issued grant-specific cursors. Exercise both SDKs.
  const file=join(scratch,'resume.sqlite'),company='default',url='https://local.test';
  const reader={id:'previous',token:crypto.randomUUID(),company,label:'接续演练',demandIds:['1'],decisionIndex:true,
    actions:['project.context.read','project.memory.read','project.memory.lookup']};
  const writer={id:'drafts',token:crypto.randomUUID(),company,label:'交接演练',demandIds:['1'],
    actions:['project.context.read','memory.propose']};
  const inbox='/api/agent/v1/observations';
  const settings={FLOWDESK_OWNER_SUBJECT:admin.subject,FLOWDESK_PROXY_KEY:'fixture'};
  if(existingIndex)reader.resumeIndex=true;
  const visit=async(dir,run,clientDir=dir)=>{
    const env={...settings,FLOWDESK_AGENT_CONNECTORS:JSON.stringify([reader,writer])};
    const {agentApi}=await import(pathToFileURL(join(dir,'server/agent.mjs')));
    const {projectClient}=await import(pathToFileURL(join(clientDir,'adapters/project/client.mjs')));
    const h=await open(dir,file,env);
    const client=app=>projectClient({url,company,token:app.token},(u,o)=>agentApi(new Request(u,o),h.db,env));
    try{await run(h.api,client(reader),client(writer));}finally{h.close();}
  };
  const enable=async(api,app=reader)=>{
    const path='/api/agent/v1/connectors',{connectors}=await api(path);
    const {generation}=connectors.find(c=>c.id===app.id);
    await api(path,{connector:app.id,generation,enabled:true});
  };
  let decisions,preview,receipt,original;
  await visit(oldDir,async(api,client)=>{
    await api('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:{...demand,owner:''}}]});
    await enable(api);
    await enable(api,writer);
    const journal='/api/project-memory?id=1';
    const {version}=await api(journal+'&view=versions');
    for(const [kind,text] of [['decision','暂缓调整'],['blocker','等待验证']])
      await api(journal,{op:'add',eventId:'previous-'+kind,demandVersion:version,kind,text});
    decisions=await client.decisions('1');
    assert.equal(decisions.total,1);
    if(existingIndex)original=await client.resume('1');
  });
  if(existingIndex){
    let packet;
    const unchanged=async client=>assert.deepEqual(await client.resume('1',{revision:original.revision}),original);
    await visit(newDir,async(_,client)=>unchanged(client),oldDir);
    await visit(newDir,async(_,client)=>{
      await unchanged(client);
      packet=await client.handoff('1');
      assert.equal(packet.total,2);
    });
    await visit(oldDir,async(_,client)=>{
      await unchanged(client);
      await assert.rejects(client.handoff('1'),{cliCode:'HANDOFF_UNAVAILABLE'});
    },newDir);
    await visit(newDir,async(_,client)=>{
      await unchanged(client);
      assert.deepEqual(await client.handoff('1'),packet);
    });
    console.log('PASS previous resume cursor, unchanged response and optional handoff across restart and rollback');
    return;
  }
  await visit(newDir,async(api,client)=>{
    assert.deepEqual(await client.decisions('1',{revision:decisions.revision}),decisions);
    await assert.rejects(client.resume('1'),{status:403});
  });
  reader.resumeIndex=true;
  await visit(newDir,async(api,client,publisher)=>{
    await assert.rejects(client.resume('1'),{status:401});
    await enable(api);
    const reading=await client.resume('1');
    assert.equal(reading.counts.blocker,1);
    preview=await publisher.prepareCapture('1',{demandId:'1',basis:reading,type:'discussion',
      risk:'需要复核范围',next:'安排复盘'});
    receipt=await publisher.submitCapture('1',preview);
    assert.equal((await client.resume('1')).revision,reading.revision);
    await api(inbox+'/'+receipt.items[0].id+'/decision',{decision:'accept',demandVersion:preview.demandVersion,
      kind:'hypothesis',text:'人工调整后的范围'});
  });
  await visit(oldDir,async(api,client)=>{
    await assert.rejects(client.decisions('1'),{status:401});
    await enable(api);
    assert.deepEqual((await client.decisions('1')).items,decisions.items);
    // The legacy fixture has an SID and history but no queryable experiment.
    // The old context omits these notes. Check its actual project journal.
    assert.equal((await client.context('1')).experiment,null);
    const approved=(await api('/api/project-memory?id=1')).items.find(n=>n.text==='人工调整后的范围');
    assert.equal(approved.origin.kind,'agent');
    assert.equal(approved.segment,preview.segment);
    const queue=await api(inbox+'?demandId=1');
    assert.equal(queue.count,1);
    assert.equal(queue.items[0].id,receipt.items[1].id);
    assert.equal(queue.items[0].origin,'agent');
    await api(inbox+'/'+receipt.items[1].id+'/decision',{decision:'ignore',demandVersion:preview.demandVersion});
  });
  await visit(newDir,async(api,client,publisher)=>{
    await assert.rejects(client.resume('1'),{status:401});
    await enable(api);
    const items=(await client.resume('1')).items;
    assert.deepEqual(items.map(n=>n.text),['等待验证','暂缓调整','人工调整后的范围']);
    assert.equal(items[2].capture.tag,receipt.tag);
    const checked=await publisher.captureStatus('1',receipt.ref);
    assert.deepEqual(checked.items.map(n=>n.status),['accepted','ignored']);
    assert.deepEqual(await publisher.submitCapture('1',preview),checked);
    assert.equal((await api(inbox+'?demandId=1')).count,0);
  });
  console.log('PASS approved hypothesis, pending queue and ignored slot survive rollback without re-queuing');
  console.log('PASS previous decision reader, resume opt-in, rollback consent and re-upgrade');
}
try{
  mkdirSync(oldDir);mkdirSync(newDir);
  execFileSync('git',['merge-base','--is-ancestor',baseline,'HEAD'],{cwd:root});
  const oldTar=join(scratch,'old.tar');
  execFileSync('git',['archive','--output',oldTar,baseline],{cwd:root});
  execFileSync('tar',['-xf',oldTar,'-C',oldDir]);
  execFileSync(process.execPath,['scripts/package.mjs'],{cwd:root});
  execFileSync('tar',['-xzf',join(root,'outputs/flowdesk.tar.gz'),'-C',newDir]);
  if(baseline.startsWith('90127e760725'))await checkResumeUpgrade();
  if(baseline.startsWith('3c39a70e7adc')||baseline.startsWith('d94e164dea9a'))await checkResumeUpgrade(true);
  if(baseline.startsWith('1604d14214d7'))await checkAnalysisDraftUpgrade();
  if(baseline.startsWith('fad5ed80c58c'))await checkThreadUpgrade();
  if(baseline.startsWith('f6a57ac'))await checkAnalysisUpgrade();
  if(baseline.startsWith('4f719b214908'))await checkPrdUpgrade(false);
  if(baseline.startsWith('fe75c3d60847')||baseline.startsWith('b6617f1cb8e1'))await checkPrdUpgrade(true);
  const old=await open(oldDir);
  let before;
  try{
    await old.api('/api/team-access',{revision:0,operation:{type:'saveMember',id:'grant',roleId:legacy?'engineer':'system:member',subject:member.subject,displayName:'样例成员',expiresAt:null,demandIds:legacy?[1]:[],revenueScopes:[]}});
    if(!legacy)await old.api('/api/team-access',{revision:1,operation:{type:'saveMember',id:'second-grant',roleId:'system:member',subject:'other-owner',displayName:'其他负责人',expiresAt:null,demandIds:[],revenueScopes:[]}});
    await old.api('/api/workspace',{revision:0,changes:[
      {c:'demands',k:'1',v:demand},{c:'demands',k:'2',v:{...demand,id:2,title:'未分配项目',owner:legacy?admin.subject:'other-owner'}},
      ...(legacy?[
        {c:'demands',k:'3',v:{...demand,id:3,owner:'示例甲、示例乙',engineers:['示例丙']}},
        {c:'demands',k:'4',v:{...demand,id:4,owner:'',owners:[]}},
        {c:'demands',k:'5',v:{...demand,id:5,owner:'示例乙'}}
      ]:[]),{c:'reportHistory',k:report.id,v:report}
    ]});
    await old.importIncome();
    before=(await old.api('/api/workspace')).records;
  }finally{old.close();}
  const candidate=sidRehearsal?convert(database,join(scratch,'paged.sqlite')):database;
  for(let pass=0;pass<2;pass++){
    const current=await open(newDir,candidate);
    try{
      const records=(await current.api('/api/workspace')).records;
      assert.deepEqual(records.demands,before.demands);
      assert.deepEqual(records.reportHistory,before.reportHistory);
      assert.deepEqual(records.revenue,before.revenue);
      if(legacy&&pass===0){
        await current.api('/api/team-access',{revision:1,operation:{type:'saveMember',id:'grant',roleId:'system:member',subject:member.subject,displayName:'样例成员',expiresAt:null,demandIds:[],revenueScopes:[]}});
        const snap=await current.api('/api/workspace');
        await current.api('/api/workspace',{revision:snap.revision,changes:records.demands.filter(d=>d.id>=3).map(d=>({c:'demands',k:String(d.id),v:{...d,title:'已编辑 '+d.id}}))});
        before.demands=(await current.api('/api/workspace')).records.demands;
      }
      const scoped=await current.api('/api/workspace',null,member);
      assert.deepEqual(Object.keys(scoped.records),['demands']);
      assert.deepEqual(scoped.records.demands.map(row=>row.id),[1]);
      assert.equal(scoped.records.demands[0].segment,2);
      assert.ok(!('segmentHistory' in scoped.records.demands[0]));
      if(sidRehearsal){
        assert.equal(scoped.records.demands[0].latestDay,'2026-01-06');
        const detail=await current.api('/api/workspace?view=member-experiment&id=1',null,member);
        assert.deepEqual(detail.experiment.sidDaily,demand.sidDaily);
      }
      if(pass===0)await current.importIncome();
    }finally{current.close();}
  }
  if(sidRehearsal){
    const reverted=await open(oldDir,convert(candidate,join(scratch,'rollback.sqlite'),'--inline'));
    try{assert.deepEqual((await reverted.api('/api/workspace')).records,before);}
    finally{reverted.close();}
    console.log('PASS previous binary opens the converted rollback copy, all workspace records identical');
  }
  console.log('PASS previous release '+baseline+' → candidate package, including restart, assignments, daily reimport, SID history and saved weekly report');
}finally{rmSync(scratch,{recursive:true,force:true});}
