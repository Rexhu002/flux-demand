// Offline P7 rehearsal. Disposable SQLite and loopback-only browser, no models.
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const {existsSync,mkdirSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {chromium}=require('playwright-core');
const pause=ms=>new Promise(done=>setTimeout(done,ms));

async function main(){
  const {provision,setup}=await import('../../tools/project-rehearsal.mjs');
  const {prepareTrial}=await import('../../tools/workspace-trial.mjs');
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const root=process.cwd(),projectId=2304,scenario=setup(false);
  const out=resolve(process.argv[2]||'outputs/qa/explorer');
  mkdirSync(out,{recursive:true});
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-explorer-'));
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const password=crypto.randomUUID(),errors=[],apps=['sample','other'].map(id=>({
    company:'default',id,token:crypto.randomUUID(),label:id==='sample'?'模拟分析':'模拟观测',demandIds:scenario.ids,
    actions:['project.context.read','analysis.submit']
  }));
  const reader={id:'decisions',company:'default',label:'只读决定',decisionIndex:true,token:crypto.randomUUID(),
    demandIds:[String(projectId)],actions:['project.context.read','project.memory.read','project.memory.lookup']};
  const server=spawn(process.execPath,['server/local.mjs'],{env:{HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,
    FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_REVIEW_INTERVAL_MS:'1000',FLOWDESK_AGENT_CONNECTORS:JSON.stringify([...apps,reader])}});
  server.stderr.resume();
  let browser,db,page;
  try{
    const [banner]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(banner).match(/127\.0\.0\.1:\d+/)[0];
    const config={url,root,password,token:apps[0].token,scenario,signal:AbortSignal.timeout(120000)};
    const {request}=await provision({...config,sampleMember:true});
    const trial=await prepareTrial({...config,request,projectId});
    const load=()=>request('/api/workspace');
    const row=(await load()).records.demands.find(d=>d.id===projectId);
    const dates=[...new Set(row.sidDaily.map(d=>d.date))].sort();
    const save=async v=>request('/api/workspace',{revision:(await load()).revision,changes:[{c:'demands',k:String(projectId),v}]});
    db=new DatabaseSync(join(dir,'flowdesk.sqlite'),{readOnly:true});
    const events=()=>db.prepare('SELECT evidence FROM project_review_events ORDER BY rowid').all();
    const open=async hash=>{
      browser=await chromium.launch({headless:true,executablePath});
      page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
        locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',permissions:['clipboard-read','clipboard-write'],
        viewport:{width:1360,height:850}});
      page.setDefaultTimeout(12000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
      await page.goto(url+'/?edition=v2#projects'+hash);
    };
    const q=s=>page.locator(s),el=s=>q('[data-we-'+s+']'),seen=(l,re)=>l.filter({hasText:re}).first().waitFor();
    const click=name=>el(name).click(),chat=async text=>{await el('chat-input').fill(text);await el('chat-input').press('Enter');};
    const scope=re=>seen(el('chat-log'),re),weekly=re=>seen(el('weekly'),re);
    const enter=async()=>{await q('[data-ws-explorer="2304"] summary').click();await scope(/配对 3 天.*默认完整范围/);};
    const shot=async name=>{
      for(const width of [1360,1024,390,320]){
        await page.setViewportSize({width,height:850});
        const bounds=await q('[data-ws-explorer-body]').evaluate(n=>[n.scrollWidth-n.clientWidth,
          document.documentElement.scrollWidth-document.documentElement.clientWidth,
          ...[...n.querySelectorAll('.ws-result-box,.ws-metric-table')].map(b=>b.scrollWidth-b.clientWidth)]);
        assert.ok(bounds.every(n=>n<=2),name+' at '+width+' overflow '+bounds.join('/'));
        if([1360,390].includes(width))await q('[data-ws-explorer-body]').screenshot({path:join(out,name+'-'+width+'.png'),animations:'disabled'});
      }
      await page.setViewportSize({width:1360,height:850});
    };

    // Actual decision, two days then a third. No browser left open to poll.
    await save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==dates[2])});
    await open('/2304');
    await q('.vm-form textarea').fill('这个实验先不放量，等满三个完整配对日再提醒我复核。');
    const submit=q('.vm-form [type=submit]');
    await seen(submit,/分项记下/);await submit.click();
    await seen(q('.vr-plan'),/2\/3/);await q('.vc-review[open] [type=submit]').click();
    await seen(q('.vc-saved'),/已记录 2 项/);
    await seen(q('[data-va-waiting]'),/2\/3/);
    await browser.close();browser=null;
    assert.equal(events().length,0);
    await save(row);
    for(let n=0;n<120&&!events().length;n++)await pause(100);
    const initial=events();
    assert.equal(initial.length,1);
    assert.equal(JSON.parse(initial[0].evidence).coverage.pairedDays,3);
    const registry='/api/agent/v1/connectors?company=default';
    const grant=(await request(registry)).connectors.find(a=>a.id===reader.id);
    await request(registry,{connector:reader.id,enabled:true,generation:grant.generation});
    const decisions=await projectClient({...reader,url}).decisions(String(projectId));
    assert.ok(decisions.items.some(d=>d.state==='recorded'&&d.text.includes('先不放量')));
    await open('');await q('[data-va-pending]').click();
    const card=q('[data-kind=reviewReady][data-va-id]');
    await seen(card,/推荐卡排序/);await card.locator('[data-va=evidence]').click();
    await seen(q('.va-receipt'),/先不放量/);
    await card.locator('a[href="#projects/2304/experiments"]').first().click();
    await enter();

    // Delay a *real* response to make changing two dates deterministic.
    const held=Promise.withResolvers(),arrived=Promise.withResolvers(),released=Promise.withResolvers();
    // A missing request must fail locally rather than hanging the whole QA job.
    const watchdog=setTimeout(()=>{held.resolve();arrived.resolve(null);released.resolve(false);},30000);
    watchdog.unref();
    const route='**/api/workspace-analysis?*';
    await page.route(route,async r=>{
      const response=await r.fetch();
      arrived.resolve((await response.json()).selection.excluded);
      await held.promise;await r.fulfill({response});released.resolve(true);
    },{times:1});
    await el('ex').first().check();
    assert.deepEqual(await arrived.promise,[dates[0]]);
    assert.ok(await el('weekly-btn').isDisabled());assert.ok(await el('preview-append').isDisabled());
    await chat('写周报');await scope(/请等待/);
    assert.ok(await el('weekly').isHidden());
    await el('ex').nth(1).check();
    await scope(/配对 1 天.*探索性筛选/);
    held.resolve();assert.equal(await released.promise,true);clearTimeout(watchdog);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert.deepEqual(await q('[data-we-ex]:checked').evaluateAll(ns=>ns.map(n=>n.value)),dates.slice(0,2));
    await chat('恢复 13月40日');await scope(/当前选择已保留/);
    assert.equal(await q('[data-we-ex]:checked').count(),2);
    await page.route(route,r=>r.fulfill({status:503,json:{error:'模拟暂不可读'}}),{times:1});
    await el('ex').nth(0).uncheck();await scope(/未生效/);
    assert.ok(await el('weekly-btn').isDisabled());
    assert.ok(await el('preview-append').isDisabled());
    assert.deepEqual(await q('[data-we-ex]:checked').evaluateAll(ns=>ns.map(n=>n.value)),[dates[1]]);
    await click('run');await scope(/配对 2 天.*探索性筛选/);
    assert.match(await el('chat-log').innerText(),new RegExp('已排除 '+dates[1]));
    await click('reset');await scope(/配对 3 天.*默认完整范围/);
    await chat('排除 '+dates[1]);await scope(/配对 2 天.*探索性筛选/);
    assert.ok(await el('ex').nth(1).isChecked());
    await click('weekly-btn');await weekly(/配对 2 天.*探索性筛选/);
    assert.match(await el('weekly').locator('small').first().innerText(),new RegExp(dates[1]));
    await el('ex').nth(1).uncheck();await scope(/配对 3 天.*默认完整范围/);
    await weekly(/配对 2 天.*探索性筛选/);
    assert.deepEqual(events(),initial);
    console.log('PASS review 2/3 → 3/3 while closed, slow response, two exclusions, chat, table, frozen quote');

    await el('start').fill(dates[1]);assert.ok(await el('weekly-btn').isDisabled());
    await el('through').fill(dates[2]);await click('run');await scope(/配对 2 天.*探索性筛选/);
    await chat('写周报');await weekly(/配对 2 天.*探索性筛选/);
    await shot('explore');
    await click('reset');await scope(/配对 3 天.*默认完整范围/);
    await chat('按当前结果写周报');await weekly(/配对 3 天.*默认完整范围/);
    const note='本人意见 · 暂缓放量',text=()=>el('weekly').locator('pre').innerText();
    await el('weekly-note').fill(note);
    const old=await text(),revision=(await load()).revision;
    await click('weekly-close');assert.ok(await el('weekly').isHidden());
    await click('weekly-back');assert.equal(await el('weekly-note').inputValue(),note);
    assert.match(old,/\+4\.00%/);
    await click('weekly-save');await weekly(/已存入个人草稿/);
    assert.equal((await load()).revision,revision);
    await el('weekly-note').fill('再核对广告主成本');
    await click('weekly-save');await weekly(/已存入个人草稿/);
    await el('weekly-note').fill(note);
    await click('weekly-save');await weekly(/已存入个人草稿/);
    await page.reload();await enter();await click('history');
    await el('open').first().click();await weekly(/当时依据与当前结果一致/);
    assert.equal(await text(),old);assert.equal(await el('weekly-note').inputValue(),note);
    await scope(/沿用个人周报范围/);

    const connector='/api/agent/v1/connectors?company=default';
    const toggle=async enabled=>{
      const {generation}=(await request(connector)).connectors.find(a=>a.id==='other');
      await request(connector,{connector:'other',enabled,generation});
    };
    await toggle(true);
    for(const [i,app] of apps.entries()){
      const writer=projectClient({...app,url}),ctx=await writer.context(String(projectId)),e=ctx.experiment;
      const leadDays=dates.map(date=>({date,unlinked:0,duplicates:0,conflicts:0,
        groups:Object.fromEntries(e.arms.map(({id},j)=>{
          const {spend,deep}=row.sidDaily.find(d=>d.date===date&&d.sid===row.experimentArms[j].sid);
          return [id,{spend,deep,valid:j?(i?5:8):6}];
        }))}));
      await writer.analysis(ctx,{schemaVersion:1,demandId:String(projectId),analysisId:crypto.randomUUID(),
        segment:e.segment,configVersion:e.configVersion,generatedAt:new Date().toISOString(),
        skill:{id:'quality-check',version:'1'},question:{id:'quality',label:'有效线索'},
        scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
        provenance:{provider:app.id,jobRef:'temporary',coverage:'complete',dataThrough:dates[2]},
        facts:[{key:'other',label:'模拟样本',unit:'个',values:{'arm-1':10,'arm-2':11}}],
        leadDays,qualityChecks:[{key:'dedup',label:'残余重复',unit:'条',status:'ok',value:0}],
        limitations:[],inferences:[],recommendations:[]});
    }
    await chat('排除 '+dates[1]);await scope(/配对 2 天.*探索性筛选/);
    await click('leads');await seen(el('lead-panel'),/方向相反/);
    const panel=await el('lead-panel').innerText();
    assert.match(panel,/原范围.*配对 3 天/);assert.match(panel,/探索范围.*配对 2 天/);
    assert.match(panel,/-22\.00%.*\+24\.80%|\+24\.80%.*-22\.00%/);
    await click('quote-leads');await weekly(/两路有效线索核对/);
    await click('weekly-save');await weekly(/已存入个人草稿/);
    await page.reload();await enter();await click('history');await el('open').first().click();
    await scope(/沿用个人周报范围.*配对 2 天/);await weekly(/方向相反/);
    assert.ok(await el('ex').nth(1).isChecked());
    await click('weekly-copy');
    await page.waitForFunction(async()=> (await navigator.clipboard.readText()).includes('方向相反'));
    const copied=await page.evaluate(()=>navigator.clipboard.readText());
    assert.ok(copied.includes(note)&&copied.includes(dates[1])&&copied.includes('方向相反'));
    await shot('lead-pair');
    // A transient error hides stale numbers, but retrying the exact pair
    // should work without generating a new weekly or choosing sources again.
    const exactPair=url=>url.pathname==='/api/agent/v1/analysis-results'&&
      url.searchParams.get('view')==='lead-comparison'&&url.searchParams.has('receipts');
    let failedPair;
    await page.route(exactPair,async r=>{
      failedPair=r.request().url();
      await r.fulfill({status:503,json:{error:'模拟暂不可读'}});
    },{times:1});
    await click('weekly-copy');await weekly(/未复制/);
    assert.ok(await el('weekly-copy').isDisabled());
    assert.doesNotMatch(await el('weekly').innerText(),/方向相反|24\.80%/);
    assert.match(await el('weekly').innerText(),/暂时无法读取/);
    const retry=page.waitForRequest(failedPair);
    await click('weekly-recheck');await weekly(/核对完成/);
    assert.equal((await retry).url(),failedPair);
    assert.ok(await el('weekly-copy').isEnabled(),'原两路回执重读成功后应能复制');
    assert.match(await el('weekly').innerText(),/方向相反/);
    assert.equal(await el('weekly-note').inputValue(),note);
    console.log('PASS temporary error hides both sources, same-pair recheck restores copy without changing the note');
    await toggle(false);
    await click('weekly-copy');await weekly(/未复制/);
    assert.doesNotMatch(await el('weekly').innerText(),/方向相反|模拟观测|24\.80%/);
    await page.reload();await enter();await click('history');await el('open').first().click();
    await weekly(/原两路线索依据已更新或不可用/);
    assert.ok(await el('weekly-copy').isDisabled());
    assert.equal(await el('weekly-note').inputValue(),note);
    assert.equal((await load()).revision,revision);
    assert.deepEqual(events(),initial);
    const latest=await projectClient({...reader,url}).decisions(String(projectId));
    assert.deepEqual(latest.items,decisions.items);
    assert.ok(!JSON.stringify(latest).includes(note));
    console.log('PASS saved evidence, copy, exact ranges on reopen, opposite directions and revoked source');

    await trial.command('correct');
    await click('history');await el('open').nth(1).click();await weekly(/上游数据已订正/);
    assert.equal(await text(),old);assert.equal(await el('weekly-note').inputValue(),note);
    await click('weekly-recheck');await weekly(/上游数据已订正/);
    assert.equal(await text(),old);await click('weekly-apply');
    assert.match(await text(),/\+14\.00%/);assert.equal(await el('weekly-note').inputValue(),note);
    await click('weekly-save');await weekly(/已存入个人草稿/);
    await click('history');await el('open').nth(2).waitFor();
    await el('open').nth(2).click();await weekly(/上游数据已订正/);
    assert.equal(await text(),old);
    await page.goto(url+'/?edition=v2#projects/2304/docs/sample-ranking');
    await q('[data-ws-panel=quotes]').click();await q('[data-ws-refresh-idx]').first().click();
    await q('[data-ws-refresh-confirm]').waitFor();
    const preview=await q('[data-ws-refresh-box]').innerText();
    assert.match(preview,/默认范围对照/);assert.match(preview,/探索范围对照/);assert.match(preview,/19\.00%/);
    const done=page.waitForResponse(r=>r.url().includes('/api/workspace-prds?')&&r.request().method()==='POST'&&r.request().postDataJSON()?.op==='apply');
    await q('[data-ws-refresh-confirm]').click();
    assert.equal((await (await done).json()).version,3);
    assert.match(await trial.command('proof'),/v3/);
    assert.deepEqual(errors,[]);
    console.log('PASS original +4%, correction preview, explicit +14% new draft, personal note retained, confirmed PRD v3');
  }finally{
    await browser?.close();db?.close();
    if(server.exitCode===null&&server.signalCode===null){const stopped=once(server,'exit');server.kill();await stopped;}
    rmSync(dir,{recursive:true,force:true});
  }
}
module.exports=main;
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1;});
