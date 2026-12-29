// A disposable HTTP + SQLite instance. Chromium is restricted to its loopback origin.
const {chromium}=require('playwright-core');
const {existsSync,mkdirSync}=require('node:fs');
const {resolve,join}=require('node:path');
const assert=require('node:assert/strict');

async function verify({url,password,client,snapshot,result,owner}){
  const out=resolve(process.argv[2]||'outputs/qa/project-bridge');
  mkdirSync(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:860},
    permissions:['clipboard-read','clipboard-write'],locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const errors=[],requests=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==url)return r.abort();
    if(u.pathname.startsWith('/api/agent/'))requests.push([r.request().method(),u.pathname]);
    return r.continue();
  });
  const q=s=>page.locator(s);
  const shot=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled',fullPage:true});
  const check=async()=>{
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  };
  try{
    await page.goto(url+'/?edition=v2#projects');
    await q('[href="#projects/morning"]').first().click();
    const brief=q('[data-vb-content]');
    await brief.getByText(/28\.4%/).waitFor();
    await brief.getByText('待收录 2',{exact:true}).waitFor();
    assert.doesNotMatch(await brief.innerText(),/私密样本|归因数据仍在复核|批注提到|来源结构/);
    await check();await shot('morning');
    const copy=q('[data-vb="copy"]');
    await copy.click();await page.getByText(/本页简报已复制/).waitFor();
    const text=await page.evaluate(()=>navigator.clipboard.readText());
    assert.match(text,/SID 宏平均/);assert.match(text,/3 条未关联/);
    assert.doesNotMatch(text,/批注提到|归因数据仍在复核|可能受|先复查|A1|B2|私密样本|sample-job/);
    await q('[aria-label=简报项目范围]').selectOption('running');
    await brief.getByText(/28\.4%/).waitFor();
    assert.equal(await q('.vb-row').count(),1);
    await q('.vb-actions a[href$="/experiments"]').first().click();
    const analysis=q('[data-vb-slot]');
    await analysis.getByText('28.4%').waitFor();await check();await shot('analysis');
    assert.match(await analysis.innerText(),/审计 · 合并加权/);
    assert.match(await analysis.innerText(),/跨组冲突 0 条/);
    await q('[data-vb=topic]').click();
    await q('[aria-label=查看历次分析]').selectOption({index:1});
    assert.match(await analysis.innerText(),/仅发现分区/);
    assert.doesNotMatch(await analysis.innerText(),/28\.4%/);
    await q('[aria-label=查看历次分析]').selectOption({index:0});
    await analysis.getByText('28.4%').waitFor();
    await analysis.locator('[data-vb=read]').click();
    await analysis.getByText('28.4%').waitFor();
    await page.setViewportSize({width:390,height:844});
    await check();await shot('analysis-mobile');
    await page.goto(url+'/?edition=v2#projects/morning');
    await brief.getByText(/28\.4%/).waitFor();await check();await shot('morning-mobile');
    const changed={...result,analysisId:'data-delay',generatedAt:new Date().toISOString(),
      facts:[],qualityChecks:[],inferences:[],provenance:{...result.provenance,coverage:'pending',dataThrough:null},
      limitations:['水位校验中'],recommendations:[]};
    await client.analysis(snapshot,changed);
    await copy.click();await page.getByText(/内容有更新/).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),text);
    assert.match(await brief.innerText(),/水位校验中/);
    assert.doesNotMatch(await brief.innerText(),/28\.4%/);
    await check();
    // Same project, independent questions. Reuse the same Skill on purpose.
    const at=new Date().toISOString(),values=(a,b)=>({'arm-1':a,'arm-2':b});
    const numeric={...result,generatedAt:at,qualityChecks:[],inferences:[],limitations:[],recommendations:[]};
    const spend={...numeric,analysisId:'daily',question:{id:'cost',label:'日均消耗'},
      facts:[{key:'cost',label:'日均消耗',unit:'元',values:values(828,863)}]};
    const older={...numeric,analysisId:'clicks-old',question:{id:'clicks',label:'点击变化'},
      facts:[{key:'clicks',label:'点击',unit:'次',values:values(0,889)}]};
    const wait={...changed,generatedAt:at,question:older.question,analysisId:'wait',limitations:['点击分区尚未确认。']};
    await client.analysis(snapshot,older);await client.analysis(snapshot,wait);
    await client.analysis(snapshot,spend);
    await client.analysis(snapshot,{...result,analysisId:'review',generatedAt:at});
    await page.setViewportSize({width:1360,height:860});
    await q('[data-vb=read]').click();
    await brief.getByText('点击变化',{exact:true}).waitFor();
    assert.equal(await q('.vb-measurement').count(),3);
    for(const status of ['待复核','待产出','已出数'])await brief.getByText(status,{exact:true}).waitFor();
    await check();await shot('questions-morning');
    await copy.click();await page.getByText(/本页简报已复制/).waitFor();
    const shared=await page.evaluate(()=>navigator.clipboard.readText());
    assert.match(shared,/28\.4%/);assert.match(shared,/863 元/);assert.match(shared,/点击分区尚未确认/);
    assert.doesNotMatch(shared,/889|先复查|可能受|sample-job|私密/);
    await client.analysis(snapshot,{...result,analysisId:'proof-renewed',generatedAt:at});
    await copy.click();await page.getByText(/内容有更新/).waitFor();
    await brief.getByText('点击变化',{exact:true}).click();
    await analysis.getByText('点击分区尚未确认。',{exact:true}).waitFor();
    assert.equal(await q('[data-vb-question]').count(),3);
    assert.match(await q('[data-vb-question][aria-pressed=true]').innerText(),/点击变化/);
    assert.doesNotMatch(await analysis.innerText(),/889|863|28\.4%/);
    await check();await shot('questions-pending');
    await q('[data-vb=reference]').click();await analysis.getByText('889 次').waitFor();
    assert.match(await analysis.innerText(),/上次同口径结果/);assert.match(await analysis.innerText(),/0 次/);
    await check();await shot('questions-reference');
    await analysis.locator('[data-vb=read]').click();
    const pick=label=>q('[data-vb-question]').filter({hasText:label}).click();
    await pick('日均消耗');await analysis.getByText('863 元').waitFor();
    await pick('线索有效率');await analysis.getByText('28.4%').waitFor();
    assert.match(await analysis.innerText(),/跨组冲突 0 条/);
    await check();await shot('questions');
    await q('[data-vb=topic]').click();
    await q('[aria-label=查看历次分析]').waitFor();
    assert.doesNotMatch(await q('[aria-label=查看历次分析]').innerText(),/点击变化|日均消耗/);
    await analysis.locator('[data-vb=read]').click();
    await q('[data-vb=all]').click();
    await q('[aria-label=查看历次分析]').waitFor();
    assert.match(await q('[aria-label=查看历次分析]').innerText(),/点击变化/);
    await analysis.locator('[data-vb=read]').click();
    await page.setViewportSize({width:390,height:844});
    await pick('日均消耗');await analysis.getByText('863 元').waitFor();
    await check();await shot('questions-mobile');
    await page.goto(url+'/?edition=v2#projects/morning');
    await brief.getByText('点击变化',{exact:true}).waitFor();
    await check();await shot('questions-morning-mobile');
    await client.analysis(snapshot,{...wait,analysisId:'scope-change',generatedAt:new Date().toISOString(),
      scope:{...wait.scope,excludedDates:[wait.scope.startDate]}});
    await q('[data-vb=read]').click();await brief.getByText('排除日',{exact:true}).waitFor();
    await q('[aria-label=简报项目范围]').selectOption('running');
    await brief.getByText('点击变化',{exact:true}).waitFor();
    // A new delivery after reading the brief should never silently replace
    // the clicked receipt, even when the question itself hasn't changed.
    await client.analysis(snapshot,{...wait,analysisId:'scope-late',generatedAt:new Date().toISOString(),
      limitations:['最新批次延迟'],scope:{...wait.scope,excludedDates:[wait.scope.startDate]}});
    await brief.getByText('点击变化',{exact:true}).click();
    await analysis.getByText('最新批次延迟').waitFor();
    await analysis.locator('[data-vb=brief]').click();
    await analysis.getByText('点击分区尚未确认。',{exact:true}).waitFor();
    assert.doesNotMatch(await analysis.innerText(),/最新批次延迟/);
    assert.equal(await analysis.locator('[data-vb=record]').count(),0);
    await analysis.locator('[data-vb=read]').click();
    await q('[data-vb=reference]').click();await analysis.getByText('889 次').waitFor();
    assert.match(await analysis.innerText(),/其他口径，仅供回看.*排除日不同/);
    await page.goBack();
    await brief.getByText('点击变化',{exact:true}).waitFor();
    assert.equal(await q('[aria-label=简报项目范围]').inputValue(),'running');
    assert.equal(await q('.vb-row').count(),1);
    await brief.getByText('点击变化',{exact:true}).click();
    await analysis.getByText('最新批次延迟').waitFor();
    assert.equal(await analysis.locator('[data-vb=brief]').count(),0);
    await q('[data-vb=reference]').click();await analysis.getByText('889 次').waitFor();
    console.log('PASS brief filter survives return; clicked receipt, latest attempt and older numeric reference remain distinct');
    await shot('questions-different-scope');
    await check();
    console.log('PASS three independent questions, scoped references, history, deep links and copy freshness across receipts');
    // More than one page of questions, with a long upstream label. The brief
    // must show its limit. Clear retired data in both cases below, retaining
    // the notice and reload action only for an explicitly disabled source.
    for(let i=0;i<7;i++)await client.analysis(snapshot,{...spend,analysisId:'page-'+i,generatedAt:new Date().toISOString(),
      question:{id:'page-'+i,label:i===6?'<img src=x> '+'测试长标签'.repeat(12):'模拟问题 '+i}});
    await page.setViewportSize({width:320,height:820});
    await page.goto(url+'/?edition=v2#projects/morning');
    await brief.getByText(/另有 6 个分析问题/).waitFor();
    assert.equal(await q('.vb-measurement').count(),4);
    assert.equal(await q('.vb-measurement img').count(),0);
    await check();await copy.click();await page.getByText(/本页简报已复制/).waitFor();
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/另有 6 个分析问题/);
    let failPage=true;
    await page.route('**/api/agent/v1/analysis-results?*',r=>{
      const params=new URL(r.request().url()).searchParams;
      if(failPage&&params.get('view')==='questions'&&params.get('page')==='2'){
        failPage=false;
        return r.fulfill({status:503,json:{error:'synthetic outage'}});
      }
      return r.fallback();
    });
    await brief.getByText(/另有 6 个分析问题/).click();
    await analysis.getByText(/第 2 页读取中断/).first().waitFor();
    assert.match(await analysis.innerText(),/已核对 8\/10 题的状态.*2 题未核对/);
    assert.equal(await analysis.locator('[data-vb=record]').count(),0);
    await check();await shot('questions-interrupted');
    await analysis.locator('[data-vb=resume]').click();
    await analysis.getByText(/已核对 10\/10 题的状态/).first().waitFor();
    await analysis.getByText(/<img src=x>/).first().waitFor();
    assert.equal(await q('[data-vb-question]').count(),8);
    await check();
    await analysis.locator('[data-vb=next]').click();
    await analysis.locator('[data-vb=prev]').waitFor();
    assert.equal(await q('[data-vb-question]').count(),2);
    await check();await analysis.locator('[data-vb=prev]').click();
    await analysis.locator('[data-vb=next]').waitFor();
    await client.analysis(snapshot,{...spend,analysisId:'new-head',generatedAt:new Date().toISOString()});
    await analysis.locator('[data-vb=next]').click();
    await analysis.getByText(/已回到新版本的第一页/).waitFor();
    assert.match(await analysis.innerText(),/已核对 8\/10 题的状态/);
    await analysis.locator('[data-vb=scan]').click();
    await analysis.getByText(/已核对 10\/10 题的状态/).first().waitFor();
    await check();await shot('questions-coverage');
    console.log('PASS 4/10 brief, interrupted 8/10 scan, resume, changed ordering invalidates the previous count and rescan');
    const connectors=await owner('/api/agent/v1/connectors');
    await owner('/api/agent/v1/connectors',{connector:'local',enabled:false,
      generation:connectors.connectors.find(c=>c.id==='local').generation});
    const reload=async button=>{
      const [response]=await Promise.all([page.waitForResponse(r=>{
        const u=new URL(r.url()),s=u.searchParams;
        return u.origin===url&&u.pathname==='/api/agent/v1/analysis-results'&&s.get('view')==='questions'&&
          s.get('company')==='default'&&s.get('demandId')==='1001';
      }),button.click()]);
      assert.equal(response.status(),200);
      const data=await response.json();
      assert.equal(data.enabled,false);
      assert.deepEqual(data.items,[]);
      return data;
    };
    // A confirmed disabled source has a visible, empty panel. The retired
    // questions and every action using their evidence must be gone.
    const off=await reload(analysis.locator('[data-vb=read]'));
    assert.equal(off.sourceState,'disabled');
    const panel=analysis.locator('[data-vb-disabled]');
    await panel.getByText(/分析来源已停用/).waitFor();
    await panel.locator('[data-vb=reload]').waitFor();
    assert.equal(await analysis.locator(':scope > *').count(),1);
    assert.equal(await analysis.locator('[data-vb-question],[data-vb]:not([data-vb=reload])').count(),0);
    assert.doesNotMatch(await analysis.textContent(),/28\.4%|863 元|889 次|点击变化|日均消耗|测试长标签/);
    await check();
    // A legacy response with no state does not warrant a disabled notice.
    await page.route('**/api/agent/v1/analysis-results?*',r=>{
      const {sourceState,...legacy}=off;
      return r.fulfill({status:200,json:legacy});
    },{times:1});
    const old=await reload(panel.locator('[data-vb=reload]'));
    assert.equal(old.sourceState,undefined);
    await analysis.waitFor({state:'hidden'});
    assert.equal(await analysis.textContent(),'');
    await page.setViewportSize({width:390,height:844});
    console.log('PASS 320px question paging, explicit brief truncation, untrusted label as text, revocation clears the details');
    assert.equal((await owner('/api/workspace')).revision,1);
    assert.deepEqual(requests.filter(r=>r[0]!=='GET'),[]);
    console.log('PASS morning page → reviewed copy → current analysis → pending history, fresh check, no mutation, desktop and mobile');
    const count=requests.length;
    await page.goto(url+'/?edition=v2&demo=hive#projects/morning');
    await brief.getByText(/25\.3%/).waitFor();await check();
    assert.equal(requests.length,count);
    console.log('PASS isolated public rehearsal, no connector access');
  }catch(error){
    console.log(errors,await q('#project-space').innerText().catch(()=>''));await shot('failure');throw error;
  }finally{await browser.close();}
}
// The public edge still refuses Bearer traffic. Exercise its signed-in reading
// paths against a temporary DB seeded through the self-hosted source API.
async function verifyWorker(){
  const {randomUUID}=require('node:crypto');
  const {openDatabase}=await import('../../server/sqlite.mjs');
  const {agentApi}=await import('../../server/agent.mjs');
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const {json,experiment}=await import('../../tests/review-fixture.mjs');
  const {default:worker}=await import('../../dist/server/index.js');
  const db=openDatabase(':memory:'),url='https://fixture.example',company='default',token=randomUUID();
  const app={company,token,id:'writer',label:'分析替身',demandIds:['1'],actions:['project.context.read','analysis.submit']};
  const env={DB:{prepare:db.prepare,batch:db.batch},FLOWDESK_OWNER_SUBJECT:'owner',FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app])};
  const call=(path,body,extra={})=>worker.fetch(new Request(url+'/api/'+path,{
    headers:{'oai-authenticated-user-id':'owner','Content-Type':'application/json',...extra},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})}),env,{});
  try{
    await json(call('workspace',{revision:0,changes:[{c:'demands',k:'1',v:experiment({did:false})}]}));
    await json(call('agent/v1/connectors',{connector:app.id,enabled:true,generation:''}));
    const client=projectClient({url,company,token},(u,o)=>agentApi(new Request(u,o),db,env));
    const snapshot=await client.context('1'),e=snapshot.experiment;
    const b={schemaVersion:1,analysisId:'worker-one',demandId:'1',segment:e.segment,configVersion:e.configVersion,
      question:{id:'cost',label:'消耗变化'},generatedAt:new Date().toISOString(),skill:{id:'analysis',version:'1'},
      scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
      provenance:{provider:'synthetic',jobRef:'opaque',coverage:'complete',dataThrough:e.ordinary.endDate},
      facts:[{key:'cost',label:'消耗',unit:'元',values:{'arm-1':0,'arm-2':15}}],
      qualityChecks:[],limitations:[],recommendations:[],inferences:[]};
    const first=await client.analysis(snapshot,b);
    const memory='project-memory?id=1',cmd={op:'capture',eventId:'worker-decision',demandVersion:'r1',analysisReceipt:first.id,
      parts:[{kind:'decision',text:'不调整流量'},{kind:'action',text:'满三个完整日再看'}]};
    const marked=await json(call(memory,cmd));
    assert.deepEqual(marked.items.map(n=>n.analysisReceipt),[first.id,first.id]);
    assert.ok(marked.items[1].watchKey);
    const batch='project-memory?view=attention&brief=1&ids=1';
    const brief=await json(call(batch));
    assert.equal(brief.company,company);
    assert.deepEqual(brief.projects[0].updates.map(n=>n.id),[marked.items[1].id,marked.items[0].id]);
    assert.doesNotMatch(JSON.stringify(brief),/不调整流量|完整日|analysisReceipt|reviewed|author/);
    await client.analysis(snapshot,{...b,analysisId:'worker-two',facts:[],limitations:['尚未产出'],
      provenance:{...b.provenance,coverage:'pending',dataThrough:null}});
    const path='agent/v1/analysis-results?view=';
    const {items:[card]}=await json(call(path+'questions&demandId=1'));
    assert.equal(card.status,'pending');assert.equal(card.latestValidResult.id,first.id);
    const past=await json(call(path+'history&demandId=1&receipt='+first.id));
    assert.equal(past.items[0].facts[0].values['arm-1'],0);
    assert.equal(past.items[0].currentAttempt,false);
    assert.equal((await call(memory,{...cmd,eventId:'stale'})).status,409);
    assert.equal((await json(call(memory))).items.length,2);
    const note={judgment:'不调整流量',nextStep:'',hidden:false,pinned:false,
      analysisLinks:[{id:cmd.eventId,version:1,kind:'decision'}]};
    await json(call('workspace',{revision:1,changes:[{c:'demands',k:'1',v:{...experiment({did:false}),weeklyNotes:{'2025-01-06':note}}}]}));
    assert.deepEqual((await json(call('workspace'))).records.demands[0].weeklyNotes['2025-01-06'],note);
    assert.equal((await call(path+'questions&ids=1',null,{authorization:'Bearer '+token})).status,401);
    const byId='agent/v1/projects/1/memory?thread=worker-decision&version=1';
    assert.equal((await call(byId,null,{authorization:'Bearer '+token})).status,401);
    assert.equal((await call(byId)).status,403);
    assert.equal((await json(call(path+'questions&ids=1'))).items[0].attemptCount,2);
    const current=await client.context('1');
    const pending=await client.analysis(current,{...b,analysisId:'worker-gap',configVersion:current.experiment.configVersion,
      facts:[],limitations:['仅有分区'],provenance:{...b.provenance,coverage:'pending',dataThrough:null}});
    const {items:[n]}=await json(call(memory,{...cmd,eventId:'worker-review',demandVersion:(await json(call(memory))).version,
      analysisReceipt:pending.id,parts:cmd.parts.slice(0,1)}));
    const changes='agent/v1/projects/1/decision-review?thread='+n.id+'&version=1';
    await client.analysis(current,{...b,analysisId:'worker-refill',configVersion:current.experiment.configVersion});
    assert.equal((await json(call(changes))).comparison.state,'changed');
    assert.equal((await call(changes,null,{authorization:'Bearer '+token})).status,401);
    await worker.scheduled({},env);await worker.scheduled({},env);
    const feed=await json(call('project-memory?view=reviews'));
    assert.equal(feed.items.filter(i=>i.evidence.type==='analysis_change').length,1);
    assert.deepEqual(feed.items.find(i=>i.note.id===n.id).evidence.comparison.changes,[{type:'coverage'}]);
    console.log('PASS bundled Worker identifies one decision change across two scheduled checks with no browser');
    env.FLOWDESK_OWNER_SUBJECT='other';
    assert.equal((await call(changes)).status,403);
    assert.equal((await call(path+'questions&ids=1')).status,403);
    assert.equal((await call(memory,cmd)).status,403);
    console.log('PASS Worker captures confirmed note links, rejects stale evidence and checks the signed-in account');
    console.log('PASS bundled Worker reads scoped questions and previous evidence without accepting service tokens');
  }finally{db.close();}
}
verifyWorker().then(()=>import('../../adapters/project/check.mjs')).then(async m=>{
  await m.rehearseProject(verify);
  await m.rehearseProject(require('./project-capture.cjs'));
  await m.rehearseProject(require('./project-brief-drafts.cjs'));
  await m.rehearseProject(require('./project-analysis-notes.cjs'));
  await m.rehearseProject(require('./project-decision-review.cjs'),{fastReview:true});
  await require('./project-explorer.cjs')();
}).catch(e=>{console.error(e);process.exitCode=1;});
