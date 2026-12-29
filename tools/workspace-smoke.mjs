// Run after node scripts/build-worker.mjs. Never starts a real company connector.
// Load the archive's own server + SQLite migrations, and the generated Worker.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=join(import.meta.dirname,'..'),archive=join(root,'outputs/flowdesk.tar.gz');
const temporary=mkdtempSync(join(tmpdir(),'flowdesk-workspace-'));
const runtime=join(temporary,'app'),user='sample-owner',proxy=crypto.randomUUID();
const files='/api/workspace-files',threads='/api/workspace-threads';
const draft='明日确认本段数据是否完整',question='继续核对这一版草稿';
const binary=Buffer.alloc(400*1024+1); // more than one encoded chunk, including zeros and invalid UTF-8
for(let i=0;i<binary.length;i++)binary[i]=i%256;

function client(send){
  return async(path,body,status=200,identity=user)=>{
    const response=await send(path,identity,body?{method:'POST',body:JSON.stringify(body)}:{});
    assert.equal(response.status,status,path+' HTTP '+response.status);
    if(response.status!==200&&response.status!==201){await response.arrayBuffer();return;}
    assert.match(response.headers.get('cache-control'),/\bno-store\b/);
    if(path==='/api/workspace-client.mjs'){
      assert.match(response.headers.get('content-type'),/^text\/javascript/);
      assert.equal(await response.text(),readFileSync(join(runtime,'adapters/workspace/client.mjs'),'utf8'));
    }else if(response.headers.get('content-type')==='application/octet-stream'){
      assert.match(response.headers.get('content-disposition'),/^attachment;/);
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(binary),'original binary bytes');
    }else return response.json();
  };
}

async function local(dir,run){
  const processEnv={HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,FLOWDESK_REVIEW_INTERVAL_MS:'0',
    FLOWDESK_PROXY_KEY:proxy,FLOWDESK_OWNER_SUBJECT:user};
  const child=spawn(process.execPath,['server/local.mjs'],{cwd:runtime,env:processEnv,stdio:['ignore','pipe','inherit']});
  const closed=once(child,'close');
  try{
    const [line]=await Promise.race([once(child.stdout,'data',{signal:AbortSignal.timeout(10000)}),closed]);
    const url=/^Flowdesk listening on (127\.0\.0\.1:\d+)$/m.exec(String(line))?.[1];
    assert.ok(url,'local release did not start on loopback');
    await run((path,identity,options)=>fetch('http://'+url+path,{...options,
      signal:AbortSignal.timeout(10000),redirect:'error',headers:{'content-type':'application/json',
        ...(identity?{'x-flowdesk-proxy-key':proxy,'x-flowdesk-subject':identity}:{})}}));
  }finally{
    child.kill('SIGTERM');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);
    try{await closed;}finally{clearTimeout(timer);}
  }
}

const projectId=1,dates=['2025-01-05','2025-01-06','2025-01-07'];
function sampleProject(){
  const experimentArms=['control','treatment'].map((role,i)=>({role,name:i?'实验组':'对照组',
    sid:'mock-'+i,share:50,strategy:'模拟排序'}));
  // The middle day inflates the raw uplift from 20% to 40%.
  const sidDaily=dates.flatMap((date,i)=>experimentArms.map(({sid,role})=>({date,sid,placement:'卡片',
    impressions:1000,clicks:100,deep:2,spend:role==='control'?100:i===1?180:120,updatedAt:date+'T16:01:00Z'})));
  return {id:projectId,title:'模拟排序',owner:'',priority:'P1 高',cat:'广告体验',state:'实验中',logs:[],
    created:'2025-01-01',updated:'2025-01-01',experimentArms,sidDaily,placements:['卡片'],analysisMetric:'cost',
    sidStart:'2025-01-04',expStart:dates[0],expEnd:dates[2]};
}

async function planAndAnalyze(sdk){
  const create={projectId,change:{operation:'create',version:0,title:'排序方案',body:'## 目标\n改善点击'}};
  const first=await sdk.previewPrd(create);
  assert.equal(first.preview.body,create.change.body);
  assert.deepEqual((await sdk.listPrds({projectId})).items,[]);
  const save={...create,approval:first.approval,confirmed:true,eventId:crypto.randomUUID()};
  const {id,version}=await sdk.applyPrd(save);
  assert.equal(version,1);
  assert.equal((await sdk.applyPrd(save)).replayed,true);
  const change={operation:'replace',id,version,before:'改善点击',after:'核对消耗变化'};
  const edit=await sdk.previewPrd({projectId,change});
  assert.equal(edit.preview.body,'## 目标\n核对消耗变化');
  const second=await sdk.applyPrd({projectId,change,approval:edit.approval,confirmed:true,eventId:crypto.randomUUID()});
  assert.equal(second.version,2);
  const selection={excluded:[dates[1]]};
  const report=await sdk.analyzeExperiment({projectId,selection});
  const {analysis,markdown}=report;
  assert.equal(analysis.state,'exploratory');
  assert.equal(analysis.defaultAnalysis.coverage.pairedDays,3);
  assert.equal(analysis.defaultAnalysis.summary.comparisons[0].relative,40);
  assert.equal(analysis.selectedCoverage.pairedDays,2);
  assert.equal(analysis.summary.comparisons[0].relative,20);
  assert.ok(markdown.includes(dates[1]),'exclusion is disclosed');
  const saveDraft={report,eventId:crypto.randomUUID(),draft};
  const receipt=await sdk.saveAnalysisDraft(saveDraft);
  assert.equal(receipt.replayed,false);
  assert.equal((await sdk.saveAnalysisDraft(saveDraft)).replayed,true);
  const append={projectId,change:{operation:'append',id,version:second.version},source:{type:'analysis',selection}};
  const third=await sdk.previewPrd(append);
  assert.ok(third.preview.body.includes(markdown));
  const saved=await sdk.applyPrd({...append,approval:third.approval,confirmed:true,eventId:crypto.randomUUID()});
  assert.equal(saved.version,3);
  return {id,bodies:[create.change.body,edit.preview.body,third.preview.body],draftId:receipt.id,markdown};
}

async function exercise(label,start,workspaceClient){
  const open=run=>start(send=>run(client(send),workspaceClient({fetcher:(path,options)=>send(path,user,options)})));
  let download,resume,plan;
  await open(async(call,sdk)=>{
    await call(threads,null,401,null);
    await call('/api/workspace-client.mjs',null,401,null);
    await call('/api/workspace-client.mjs');
    await call(files,null,403,'sample-member');
    await call(threads+'?company=absent',null,403);
    await call('/api/team-access',{revision:0,operation:{type:'saveMember',id:'peer',subject:'peer',displayName:'模拟同事',
      roleId:'system:super',demandIds:[],revenueScopes:[],expiresAt:null}});
    const row=sampleProject();
    await call('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:row}]});
    const {items}=await call('/api/workspace-projects');
    assert.equal(items[0].title,row.title);
    plan=await planAndAnalyze(sdk);
    const {file}=await call(files,{op:'save',name:'演练.bin',base64:binary.toString('base64')},201);
    download=files+'?view=download&id='+file.id+'&version='+file.version;
    await call(download);
    const {thread}=await call(threads,{op:'create',work:{projectIds:[1],files:[{id:file.id,version:file.version}],draft}},201);
    resume=threads+'?id='+thread.id;
    await call(threads,{op:'note',id:thread.id,revision:thread.revision,eventId:crypto.randomUUID(),question});
  });
  await open(async(call,sdk)=>{
    const {items}=await sdk.listPrds({projectId,q:'排序'});
    assert.equal(items.length,1);
    assert.equal(items[0].version,3);
    const old=await sdk.resumeThread({id:plan.draftId});
    assert.equal(old.live.draftCheck.state,'current');
    assert.equal(old.thread.work.draft,draft);
    assert.equal(old.turns[0].evidence.markdown,plan.markdown);
    await call(threads+'?id='+plan.draftId,null,404,'peer');
    for(const [index,text] of plan.bodies.entries()){
      const {document}=await sdk.readDocument({projectId,id:plan.id,version:index+1});
      assert.equal(document.text,text);
    }
    const {analysis}=await sdk.analyzeExperiment({projectId});
    assert.equal(analysis.coverage.pairedDays,3);
    assert.equal(analysis.summary.comparisons[0].relative,40);
    const {thread,live,turns}=await call(resume);
    assert.equal(thread.work.draft,draft);
    assert.equal(live.files[0].state,'current');
    assert.equal(live.projects[0].changed,false);
    assert.deepEqual(turns.map(t=>t.question),[question]);
    await call(download);
    assert.deepEqual((await call(threads,null,200,'peer')).items,[]);
    for(const path of [download,resume]){
      await call(path+'&company=west',null,404);
      await call(path,null,403,'sample-member');
      await call(path,null,404,'peer');
    }
    assert.deepEqual((await call(threads+'?company=west')).items,[]);
    // Reload a persisted V3.2 quote, then correct a synthetic observation.
    // The historical edition must remain identical after the two new writes.
    const pointer={projectId,id:plan.id};
    const check=async()=>sdk.checkPrdAnalyses({projectId});
    assert.equal((await check()).items[0].state,'current');
    const quotes=await sdk.listPrdAnalyses(pointer);
    assert.equal(quotes.items.length,1);
    assert.deepEqual(quotes.items[0].selection.excluded,[dates[1]]);
    const {records,revision}=await call('/api/workspace');
    const row=records.demands[0];
    row.sidDaily.find(d=>d.date===dates[0]&&d.sid==='mock-1').spend=150;
    await call('/api/workspace',{revision,changes:[{c:'demands',k:'1',v:row}]});
    const refresh={projectId,change:{operation:'refresh',id:plan.id,version:3,priorVersion:3}};
    const [found]=(await check()).items;
    assert.deepEqual([found.id,found.state,found.version,found.priorVersion,found.pairedDays],[plan.id,'changed',3,3,2]);
    const review=await sdk.reviewPrdAnalysis(found.review);
    assert.deepEqual(review.target,found.review);
    const [all,filtered]=review.comparison.ranges;
    assert.match(all.before,/\+40.00%/);
    assert.match(all.after,/\+50.00%/);
    assert.match(filtered.before,/\+20.00%/);
    assert.match(filtered.after,/\+35.00%/);
    const reopened=await sdk.resumeThread({id:plan.draftId});
    assert.equal(reopened.live.draftCheck.state,'changed');
    assert.match(reopened.live.draftCheck.markdown,/\+50\.00%[\s\S]*\+35\.00%/);
    assert.deepEqual(reopened.turns,old.turns);
    assert.equal(reopened.thread.work.draft,draft);
    console.log('PASS '+label+' — private weekly draft, replay, restart, unchanged evidence and current correction');
    const {thread:reviewThread}=await sdk.createThread({work:{projectIds:[projectId],documents:[{...pointer,version:3}]}});
    const preview=await sdk.preview({id:reviewThread.id,revision:reviewThread.revision,model:'demo',
      question:'复核两种范围',quoteReview:review.target});
    assert.deepEqual(preview.prompt.context,{quoteReview:review.comparison});
    const previous=await sdk.listThreads({projectId});
    const first=await sdk.previewFirst({work:{projectIds:[projectId],documents:[{...pointer,version:3}]},
      model:'demo',question:'复核两种范围',quoteReview:review.target});
    assert.deepEqual(first.prompt,preview.prompt);
    assert.deepEqual(await sdk.listThreads({projectId}),previous);
    refresh.change.reviewKey=review.target.reviewKey;
    const changed=await sdk.previewPrd(refresh);
    assert.match(changed.preview.body,/\+50.00%[\s\S]*\+35.00%/);
    await sdk.applyPrd({...refresh,approval:changed.approval,confirmed:true,eventId:crypto.randomUUID()});
    assert.equal((await check()).items[0].state,'current');
    const compared=await sdk.comparePrdVersions({...pointer,from:3,to:4});
    assert.match(compared.diff.removed,/\+20.00%/);
    assert.match(compared.diff.added,/\+35.00%/);
    const restore={projectId,change:{operation:'restore',id:plan.id,version:4,priorVersion:1}};
    const before=await sdk.previewPrd(restore);
    assert.equal(before.preview.body,plan.bodies[0]);
    await sdk.applyPrd({...restore,approval:before.approval,confirmed:true,eventId:crypto.randomUUID()});
    assert.deepEqual((await sdk.listPrdVersions(pointer)).items.map(d=>d.version),[5,4,3,2,1]);
    assert.equal((await sdk.readDocument({...pointer,version:3})).document.text,plan.bodies[2]);
    assert.deepEqual((await sdk.listPrdAnalyses(pointer)).items,[]);
    assert.equal((await check()).total,0);
  });
  console.log('PASS '+label+' — projects, five PRD revisions, project quote checks and private review and unsaved first preview, scoped refresh and restore, experiment analysis, binary upload/download, thread, note, restart, company and user isolation');
}

try{
  mkdirSync(runtime);
  execFileSync('tar',['-xzf',archive,'-C',runtime]);
  const {workspaceClient}=await import(pathToFileURL(join(runtime,'adapters/workspace/client.mjs')));
  const {openDatabase}=await import(pathToFileURL(join(runtime,'server/sqlite.mjs')));
  const worker=(await import('../dist/server/index.js')).default;
  const bundle=await worker.fetch(new Request('https://example.invalid/download/flowdesk.tar.gz'),{});
  assert.ok(readFileSync(archive).equals(Buffer.from(await bundle.arrayBuffer())),'rebuild Worker and package together');
  for(const label of ['HTTP','Worker']){
    const dir=join(temporary,label),path=join(dir,'flowdesk.sqlite');
    const seed=openDatabase(path);
    try{seed.batch([seed.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);}
    finally{seed.close();}
    await exercise(label,async run=>{
      if(label==='HTTP')return local(dir,run);
      const db=openDatabase(path);
      try{
        await run((route,identity,options)=>worker.fetch(new Request('https://example.invalid'+route,{
          ...options,headers:{'content-type':'application/json',...(identity?{'oai-authenticated-user-id':identity}:{})}
        }),{DB:db,FLOWDESK_OWNER_SUBJECT:user}));
      }finally{db.close();}
    },workspaceClient);
  }
}finally{rmSync(temporary,{recursive:true,force:true});}
