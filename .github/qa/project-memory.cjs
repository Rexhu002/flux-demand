// Localhost only. The app and the credentials are disposable; no IM network calls.
const {chromium}=require('playwright-core');
const {join,resolve}=require('node:path');
const {existsSync,mkdtempSync,rmSync,mkdirSync}=require('node:fs');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const projects='/?edition=v2&demo=hive#projects';
// Keep the order of all persistent scenarios. Each lane uses its own local
// server, temp DB, browser and evidence directory; no page crosses lanes.
const scenarios=[
  'attention','story','extract','lessons','proof','journal','sync',
  'reading','resolution','reply','replacement','queue','matches','decisions',
  'recall','change','long','trail','browse','handoff','citations',
  'recency','present','switching','convert','reconcile','sharing','measurement',
  'minutes','boundary','versions','materials','recent','feed','period',
  'snapshot','visit','model-fresh','paper','paper-follow','paper-pages','library',
  'directory','passage','sense'
];
const requested=process.argv.find(v=>v.startsWith('--only='))?.slice(7).split(',');
if(requested?.some(name=>!scenarios.includes(name)))throw Error('Unknown scenario in --only');
const demoOnly=new Set(['story','reply','replacement','queue']);
const sqliteOnly=new Set(['boundary','versions','materials','model-fresh','passage']);
const multiTab=new Set(['sync','boundary','versions']);
async function basics(page,url,query,out){
  const errors=[];page.on('pageerror',error=>console.error(error.stack)||errors.push(error.message));
  page.setDefaultTimeout(6000);
  const q=selector=>page.locator(selector);
  const shot=async name=>page.screenshot({path:join(out,name+'.png')});
  const target='/#projects/1001';
  const section=async name=>{
    const tab='.v-tabs a[href$="/'+name+'"]';
    await q(tab).click();
    await q(tab+'[aria-current=page]').waitFor();
  };
  const box=q('.vm-form textarea'),submit=q('.vm-form button'),output=q('.vm-output'),latest=q('.vm-list .vm-note').first();
  const contains=(target,pattern)=>target.getByText(pattern).first().waitFor();
  const enter=async (text,action)=>{
    await box.fill(text);assert.equal(await submit.innerText(),action,'inferred mode for '+text);await submit.click();
  };
  const checkSize=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const verifyNoError=async()=>{
    const err=await q('.vm-error:visible').allTextContents();assert.deepEqual(err,[]);assert.deepEqual(errors,[]);
  };
  const demo=projects+'/1001';
  const outside=[];
  page.on('request',r=>{if(/\/api\/(?:project-memory|assistant\/chat|agent\/v1)/.test(r.url()))outside.push(r.url());});
  await page.goto(url+projects);
  await q('.v-list [aria-label="搜索项目"]').fill('推荐卡排序');
  await contains(q('[data-memory-row="1001"]'),/待验证 1/);
  await q('.v-table-row').click();
  await contains(q('.v-priority'),/等数据齐全/);
  await checkSize();await shot('brief');
  await enter('上次为什么换 SID？','提问');
  await contains(output,/已发生的分段切换/);
  assert.match(await output.innerText(),/第 1 段.*第 2 段/);
  assert.doesNotMatch(await output.innerText(),/B3/);
  await shot('reason');
  await enter('这段效果怎么样？','提问');
  await contains(output,/当前实验概览/);
  assert.match(await output.innerText(),/DID/);assert.match(await output.innerText(),/策略 C/);
  assert.match(await output.innerText(),/干预后.*1\/2/);
  await verifyNoError();await shot('metrics');
  await section('memory');await latest.waitFor();
  assert.equal(await q('.vm-note').count(),2);
  await contains(q('.vm-evidence'),/变更建议 · 1 条待确认/);
  assert.doesNotMatch(await q('.vm-evidence').innerText(),/策略 B B3/);
  await shot('memory');
  await enter('我怀疑点击波动与流量来源有关','记下');
  await contains(output,/已记录 · 待验证/);await contains(latest,/流量来源/);
  await latest.locator('[data-memory=verify]').click();
  await q('.vm-dialog select[name=state]').selectOption('refuted');
  await q('.vm-dialog select[name=doc]').selectOption('sample-review');
  await q('.vm-dialog textarea').fill('已按分组核对，暂时没有证据。');
  await shot('verify');
  await q('.vm-dialog [type=submit]').click();await contains(latest,/未获支持/);
  await enter('还有哪些待验证？','提问');await contains(output,/策略 C/);
  assert.doesNotMatch(await output.innerText(),/流量来源/);
  await latest.locator('[data-memory=versions]').click();await contains(q('.vm-dialog'),/复核记录|复核 · v2/);
  assert.equal(await q('.vm-dialog .vm-note').count(),2);await shot('versions');
  await q('.vm-dialog .iconbtn').click();
  await latest.locator('[data-memory=reopen]').click();await q('.vm-dialog [type=submit]').click();
  await contains(latest,/待验证/);
  await latest.locator('[data-memory=correct]').click();
  await q('.vm-dialog textarea').fill('目前卡在分组数据核对，等明天补齐');
  await q('.vm-dialog select[name=kind]').selectOption('blocker');
  await q('.vm-dialog [type=submit]').click();await contains(latest,/分组数据核对/);
  await page.reload();await contains(latest,/分组数据核对/);
  await q('[data-memory=summary]').click();await contains(output,/分组数据核对/);await verifyNoError();
  await output.locator('[data-memory=draft]').click();
  const draft=q('.vw-editor textarea');
  await draft.waitFor();assert.match(await draft.inputValue(),/助理整理[\s\S]*分组数据核对[\s\S]*依据/);
  await q('.vw-editor [type=submit]').click();await contains(q('.vw-article'),/助理整理/);
  await shot('draft');
  await q('.vw-article a[href*="/memory/"]').first().click();
  await contains(latest,/分组数据核对/);
  await latest.locator('[data-memory=follow]').click();
  assert.equal(await q('#feedback-form textarea[name=text]').inputValue(),'目前卡在分组数据核对，等明天补齐');
  await q('#feedback-form textarea[name=text]').fill('核对分组数据');
  await q('#feedback-form .primary').click();
  await contains(latest,/跟进 · 待跟进/);await section('follow');
  await q('.v-task a[href*="/memory/"]').first().click();
  await contains(latest,/分组数据核对/);assert.equal(await q('.vm-list .vm-note').count(),1);
  await latest.locator('[data-memory=withdraw]').click();
  await q('.vm-dialog [type=submit]').click();await contains(latest,/流量来源|策略 C/);
  await enter('现在卡在哪里？','提问');await contains(output,/没有人记录/);
  assert.doesNotMatch(await output.innerText(),/分组数据核对/);
  await q('[data-memory-filter]').selectOption('withdrawn');await contains(latest,/已撤回/);
  await q('.vm-tabs [data-memory=sources]').click();
  await contains(q('.vm-list'),/如流/);await shot('sources');
  await q('.vm-list [data-memory=pending]').first().click();
  await q('#project-inbox .pi-diff').first().waitFor();await q('[data-dismiss]').last().click();
  await box.fill('状态改为暂停');
  await section('overview');
  assert.equal(await box.inputValue(),'状态改为暂停');
  assert.equal(await submit.innerText(),'生成建议');
  await enter('状态改为暂停','生成建议');
  await q('#project-inbox .pi-diff').waitFor();
  await contains(q('#project-inbox .pi-diff'),/暂停/);
  assert.match(await q('.v-title').innerText(),/实验中/);
  await shot('preview');
  await q('#project-inbox [data-dismiss]').click();
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox .pc-compose textarea');
  await chat.waitFor();
  await chat.fill('最近做了哪些决定？');await q('.pc-compose [type=submit]').click();
  await contains(q('.pc-assistant'),/先保留基线/);
  await shot('chat');await q('#project-inbox [data-dismiss]').click();
  await box.fill('新想法尚未提交');await section('memory');await q('.vm-list').waitFor();
  assert.equal(await box.inputValue(),'新想法尚未提交');
  await q('[data-v-switch]').selectOption('1002');await q('.v-title h1').filter({hasText:'激励视频底价分层'}).waitFor();
  assert.equal(await box.inputValue(),'');assert.doesNotMatch(await q('.vm-list').innerText(),/保留基线/);
  await q('[data-v-switch]').selectOption('1001');await q('.v-title h1').filter({hasText:'推荐卡排序'}).waitFor();
  assert.equal(await box.inputValue(),'新想法尚未提交');await box.fill('');
  await page.setViewportSize({width:390,height:844});await contains(latest,/策略 C/);
  await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>null))));
  await checkSize();await shot('mobile');
  await latest.locator('[data-memory=verify]').click();await checkSize();
  await shot('mobile-verify');await q('.vm-dialog .iconbtn').click();
  await verifyNoError();
  assert.deepEqual(outside,[],'public rehearsal must not connect to private systems');
  console.log('PASS demo sources, questions, review, version trail, linked follow-up, draft, IM boundary, mobile');
  await page.setViewportSize({width:1360,height:840});
  await page.goto(url+target);
  await q('.v-title h1').filter({hasText:'推荐卡排序'}).waitFor();
  const before=await query();
  await enter('今天决定等数据对齐再放量','记下');
  await contains(output,/已记录 · 决定/);
  const after=await query();
  assert.equal(after.revision,before.revision);
  assert.deepEqual(after.records.demands,before.records.demands);
  await page.reload();await contains(q('.v-priority'),/今天决定/);
  await section('memory');await contains(latest,/今天决定/);await shot('sqlite');
  await enter('上次为什么换组？','提问');await contains(output,/没有可核对/);
  await enter('目前卡在排期核对','记下');await contains(output,/已记录 · 阻塞/);
  await q('.v-crumb a').click();await contains(q('[data-memory-row="1001"]'),/阻塞 1 · 目前卡在排期核对/);
  await q('.v-table-row').first().click();await section('memory');await contains(latest,/排期核对/);
  await enter('先检查 <script>alert(1)<\/script>','记下');await contains(latest,/alert\(1\)/);
  assert.equal(await latest.locator('script').count(),0);
  await q('.vm-filter input').fill('今天决定');await contains(latest,/今天决定/);
  const saved=await Promise.all([page.waitForEvent('download'),q('[data-memory=export]').click()]);
  const body=require('node:fs').readFileSync(await saved[0].path(),'utf8');
  assert.match(body,/今天决定/);
  assert.doesNotMatch(body,/排期核对|alert\(1\)/);
  await verifyNoError();
  await section('overview');
  await enter('项目已暂停','记下');
  await output.locator('[data-memory=propose]').click();
  await chat.waitFor();assert.equal(await chat.inputValue(),'状态改为暂停');
  assert.equal((await query()).records.demands[0].state,'待排期','the suggestion did not change project state');
  await q('#project-inbox [data-dismiss]').click();
  await shot('propose');
  // No actual model. Capture the browser's outbound context on the local origin.
  const mocked=[];
  await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['stub']}}));
  await page.route('**/api/assistant/chat**',r=>{
    mocked.push(r.request().postDataJSON());return r.fulfill({json:{model:'stub',answer:'这是测试回答，等待人工确认。'}});
  });
  await q('.v-heading [data-agent-chat]').click();
  await q('[data-talk-mode]').selectOption('ai');
  await q('select[data-assistant-model]').waitFor();
  await chat.fill('给我整理讨论要点');await q('.pc-compose [type=submit]').click();
  await contains(q('.pc-assistant'),/这是测试回答/);
  assert.equal(mocked.length,1);
  assert.doesNotMatch(mocked[0].context,/今天决定|已暂停|alert/);
  await q('.pc-context summary').click();
  await q('.pc-context label').filter({hasText:'今天决定'}).locator('input').check();
  await chat.fill('带上我刚才的决定');await q('.pc-compose [type=submit]').click();
  await q('.pc-assistant').nth(1).waitFor();assert.equal(mocked.length,2);
  assert.match(mocked[1].context,/今天决定/);assert.doesNotMatch(mocked[1].context,/项目已暂停|alert/);
  await shot('ai');
  await q('[data-pc-write]').last().click();await draft.waitFor();
  assert.match(await draft.inputValue(),/公司 AI 生成[\s\S]*这是测试回答/);
  assert.match(await draft.inputValue(),/本次输入.*\[手记 1 v1\]\(#projects\/1001\/memory\/[\w-]+\/v1\)/);
  await q('.vw-editor [type=submit]').click();await contains(q('.vw-article'),/公司 AI 生成/);
  await verifyNoError();
  console.log('PASS explicit status preview and opt-in mocked company model with document provenance');
  console.log('PASS SQLite round-trip, readout, no demand mutation, XSS-safe rendering, search and export');
}
async function run(mode){
  const demo=mode==='demo';
  const dir=mkdtempSync(join(tmpdir(),'project-v2')),password=randomUUID();
  const dest=process.argv.slice(2).find(arg=>!arg.startsWith('--'));
  const out=resolve(dest||'outputs/qa/project-memory',mode);mkdirSync(out,{recursive:true});
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),env:{DATA_DIR:dir,PORT:'0',
    FLOWDESK_OWNER_PASSWORD:password}});
  let browser,page;
  try{
    const [ready]=await once(app.stdout,'data',{signal:AbortSignal.timeout(10000)});
    const url='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0],auth='Basic '+Buffer.from('owner:'+password).toString('base64');
    const query=async body=>{
      const res=await fetch(url+'/api/workspace',{method:body?'POST':'GET',headers:{authorization:auth,'content-type':'application/json'},body:body&&JSON.stringify(body)});
      assert.equal(res.status,200);return res.json();
    };
    await query({revision:0,changes:[{c:'demands',k:'1001',v:{id:1001,title:'推荐卡排序',owner:'',cat:'广告体验',priority:'P1 高',
      state:'待排期',placements:['feed'],sidStart:'2020-11-19',sid:'b',expStart:'2020-11-20',
      experimentArms:[{role:'control',name:'对照组',sid:'a',strategy:'原策略',share:50},{role:'treatment',name:'实验组',sid:'b',strategy:'调整',share:50}],
      created:'2026-12-01',updated:'2026-12-01',logs:[],rank:1,planStart:'2026-12-21',planEnd:'2026-12-23'}}]});
    const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
    browser=await chromium.launch({executablePath,headless:true});
    const fresh=async(shared=false)=>{
      const options={httpCredentials:{username:'owner',password},viewport:{width:1360,height:840},locale:'zh-CN',timezoneId:'Asia/Shanghai'};
      const next=shared?await (await browser.newContext(options)).newPage():await browser.newPage(options);
      await next.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
      return next;
    };
    if(!demo){
      page=await fresh();
      // Includes the original same-tab transition from demo to authenticated.
      await basics(page,url,query,out);
    }
    for(const name of scenarios){
      if(requested&&!requested.includes(name))continue;
      if((demo?sqliteOnly:demoOnly).has(name))continue;
      if(page)await page.context().close();
      page=await fresh(multiTab.has(name));
      const check=require('./project-'+name+'.cjs');
      try{
        if(demo)await check(page,url+projects,out);
        else if(name==='attention')await check.database(page,url,query,out);
        else await check(page,url+'/?edition=v2#projects',out,query);
      }catch(error){
        console.error('Failed project browser scenario',mode,name);
        throw error;
      }
    }
  }catch(e){
    if(page&&!page.isClosed()){
      console.log((await page.locator('body').innerText().catch(()=>'')).slice(-460));
      await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
    }
    throw e;
  }finally{
    await browser?.close();
    app.kill();await once(app,'exit',{signal:AbortSignal.timeout(4000)}).catch(()=>app.kill('SIGKILL'));
    rmSync(dir,{recursive:true,force:true});
  }
}
async function main(){
  const modes=['demo','sqlite'];
  if(process.argv.includes('--serial')||require('node:os').availableParallelism()<2){
    for(const mode of modes)await run(mode);
    return;
  }
  const results=await Promise.allSettled(modes.map(run));
  const failures=results.filter(r=>r.status==='rejected');
  if(failures.length)throw new AggregateError(failures.map(r=>r.reason),'Project rehearsal failed');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
