// Disposable service, synthetic SID observations and a real closed browser.
// No model, adapter, IM, corporate data or external network.
const {chromium}=require('playwright-core');
const {mkdtempSync,mkdirSync,existsSync,rmSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const {tmpdir}=require('node:os');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const assert=require('node:assert/strict');

async function verify(quality=false){
  const {experiment,sentence,day}=await import('../../tests/review-fixture.mjs');
  const dir=mkdtempSync(join(tmpdir(),'review-browser-')),password=randomUUID();
  const out=resolve(process.argv[2]||'outputs/qa/reviews');mkdirSync(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const errors=[];
  const source={id:'quality-app',token:randomUUID(),company:'default',label:'线索质量核查',demandIds:['1'],
    actions:['project.context.read','analysis.submit']};
  const policy={type:'lead_dedup',connector:source.id,skill:'quality',version:'1',question:'lead-quality',
    provider:'fixture',aggregation:'group_sum',check:'duplicates_left',unit:'条',maxAgeMinutes:60,notBefore:'2025-01-01T00:00:00.000Z'};
  let app,browser,page,base,db;
  async function start(){
    app=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),
      env:{HOST:'127.0.0.1',DATA_DIR:dir,PORT:'0',FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_REVIEW_INTERVAL_MS:'1000',
        ...(quality?{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([source]),FLOWDESK_REVIEW_CHECKS:JSON.stringify({default:policy})}:{})}});
    app.stderr.on('data',b=>errors.push(b.toString()));
    const [ready]=await once(app.stdout,'data',{signal:AbortSignal.timeout(10000)});
    base='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0];
  }
  async function stop(){
    if(app?.exitCode===null){
      const done=once(app,'exit',{signal:AbortSignal.timeout(5000)});
      app.kill();await done.catch(()=>app.kill('SIGKILL'));
    }
  }
  async function open(hash,width=1440){
    browser=await chromium.launch({headless:true,executablePath});
    page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width,height:width<600?812:930},
      locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(11000);
    await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
    await page.goto(base+'/?edition=v2#projects'+(hash?'/'+hash:''));
  }
  const auth='Basic '+Buffer.from('owner:'+password).toString('base64');
  async function save(last,revision,title='推荐卡排序',adjust=false){
    const row={...experiment({last,places:['详情页','推荐卡']}),title};
    if(adjust)for(const n of row.sidDaily)if(n.date===day(7)&&n.sid.endsWith('1'))n.spend+=3;
    const response=await fetch(base+'/api/workspace',{method:'POST',headers:{authorization:auth,'content-type':'application/json'},
      body:JSON.stringify({revision,changes:[{c:'demands',k:'1',v:row}]})});
    assert.equal(response.status,200,await response.text());
  }
  const q=s=>page.locator(s);
  const visible=(s,re)=>q(s).filter({hasText:re}).first().waitFor();
  const card='[data-kind="reviewReady"][data-va-id]';
  async function shot(name){
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.va-host,.va-receipt,dialog[open]')]
      .filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className)),[]);
    await page.screenshot({path:join(out,name+'.png')});
  }
  try{
    await start();await save(quality?7:6,0);
    db=new DatabaseSync(join(dir,'flowdesk.sqlite'),{readOnly:true});
    const count=()=>db.prepare('SELECT count(*) n FROM project_review_events').get().n;
    const compound='先不放量，等有效线索去重通过且干预后满三个完整日再提醒我复核';
    if(quality){
      // Two independent conditions. First prove that three paired days
      // and a same-name failed check cannot create any review notification.
      const {projectClient}=await import('../../adapters/project/client.mjs');
      const enable=await fetch(base+'/api/agent/v1/connectors',{method:'POST',headers:{authorization:auth,'content-type':'application/json'},
        body:JSON.stringify({connector:source.id,enabled:true,generation:''})});
      assert.equal(enable.status,200);
      const client=projectClient({url:base,company:source.company,token:source.token});
      const snapshot=await client.context('1'),e=snapshot.experiment;
      async function report(status,value){
        return client.analysis(snapshot,{schemaVersion:1,analysisId:randomUUID(),demandId:'1',segment:e.segment,configVersion:e.configVersion,
          generatedAt:new Date().toISOString(),skill:{id:policy.skill,version:policy.version},question:{id:policy.question,label:'有效线索核查'},
          scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:policy.aggregation},
          provenance:{provider:policy.provider,jobRef:'sample',coverage:'complete',dataThrough:day(7)},
          facts:[{key:'valid',label:'有效线索数量',unit:'条',values:Object.fromEntries(e.arms.map((a,i)=>[a.id,25+i]))}],
          qualityChecks:[{key:policy.check,label:'残留重复线索',value,unit:policy.unit,status}],
          limitations:[],inferences:[],recommendations:[]});
      }
      await report('review',2);
      await open('1');
      await q('.vm-form textarea').fill(compound);
      await q('.vm-form [type=submit]').click();
      await visible('.vr-plan',/核查来源.*线索质量核查/);
      await visible('.vr-plan',/通过条件为残留重复线索 0 条/);
      assert.equal(await q('.vr-plan input').isChecked(),true);
      await shot('07-combined');
      await q('.vc-review[open] [type=submit]').click();
      await visible('.vc-saved',/已记录 2 项/);
      await visible('[data-va-waiting]',/已配对 3\/3 天.*核查未通过/);
      assert.equal(await q(card).count(),0);
      await shot('08-not-ready');
      await browser.close();browser=null;
      await new Promise(done=>setTimeout(done,1400));
      assert.equal(count(),0);
      await report('ok',0);
      const end=Date.now()+12000;
      while(!count()&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,100));
      assert.equal(count(),1);
      await stop();await start();
      await open('attention');
      await visible(card,/去重/);
      await q(card+' [data-va=evidence]').click();
      for(const match of [/先不放量/,/残留 0 条/,/线索质量核查/,/基线 3\/3 天/,/干预后 3\/3 天/])await visible('.va-receipt',match);
      await shot('09-approved-check');
      assert.equal(count(),1);
      assert.deepEqual(errors,[]);
      console.log('PASS compound condition confirmed from text, with 3 paired days no reminder on failed deduplication, one after a matching check with Chromium closed and restart');
      return;
    }
    await open('1');
    await q('.vm-form textarea').fill(compound);
    await q('.vm-form [type=submit]').click();
    const preview=q('.vc-review[open]');
    await visible('.vr-plan',/去重待核实/);
    await visible('.vr-plan',/2\/3 天/);
    assert.equal(await preview.locator('textarea').last().inputValue(),compound.split('，')[1]);
    assert.ok(!await preview.locator('.vr-plan input').isVisible());
    await shot('00-compound');
    await preview.locator('textarea').last().fill('等干预后满三个完整日且研发确认后再提醒我复核');
    await visible('.vr-plan',/研发确认待核实/);
    await preview.locator('textarea').last().fill('等干预后满三个完整日不用提醒我');
    await visible('.vc-review[open]',/不设提醒/);
    assert.ok(!await preview.locator('.vr-plan').isVisible());
    await preview.getByText('返回原文').click();
    assert.equal(await q('.vm-form textarea').inputValue(),compound);
    assert.equal(db.prepare("SELECT count(*) n FROM project_memory").get().n,0);
    await q('.vm-form textarea').fill(sentence);
    await visible('.vm-form [type=submit]',/分项记下/);
    await q('.vm-form [type=submit]').click();
    const parts=q('.vc-review[open]');
    await parts.waitFor();await visible('.vc-review[open]',/满 3 个完整日/);
    assert.deepEqual(await parts.locator('select').evaluateAll(els=>els.map(e=>e.value)),['decision','action']);
    await shot('01-confirm');
    await parts.locator('[type=submit]').click();
    await visible('.vc-saved',/已记录 2 项/);
    await visible('[data-va-waiting]',/2\/3/);
    await shot('02-waiting');
    await browser.close();browser=null;
    assert.equal(count(),0);
    await save(7,1);
    const until=Date.now()+12000;
    while(!count()&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(count(),1,'the local timer must commit before any new navigation');
    const first=db.prepare('SELECT event_id id,evidence FROM project_review_events').get();
    assert.equal(JSON.parse(first.evidence).coverage.pairedDays,3);
    console.log('PASS closed Chromium, supplied the third day by HTTP, observed the committed event with a read-only SQLite connection');
    await stop();await start();
    await open('');
    await visible('[data-va-pending]',/1 条复核/);
    await visible('.v-record-link',/待办线索/);
    await visible('[data-vt-row="1"]',/个人复核/);
    await shot('03-directory');
    await q('[data-va-pending]').click();
    await visible(card,/干预后已满 3 个完整日/);
    assert.equal(await q(card).count(),1);
    await q(card+' [data-va=evidence]').click();
    for(const match of [/先不放量/,/基线 3\/3 天/,/干预后 3\/3 天/,/暂不能判断分流/,/详情页/,/推荐卡/])
      await visible('.va-receipt',match);
    await shot('03-evidence');
    await q(card+' [data-va=draft]').click();
    let paper=q('dialog.vr-draft[open]');
    await paper.waitFor();
    assert.match(await paper.innerText(),/净变化/);
    await shot('03-draft');
    await page.keyboard.press('Escape');
    assert.equal(await q('dialog.vr-draft[open]').count(),0);
    // A different device changes this project while the inbox is visible.
    // A receipt must not silently disappear or expose stale details.
    await save(7,2,'推荐卡排序 · 更新后');
    await q('[data-va=refresh]').click();
    await visible(card+' [data-v-recheck]',/重新读取项目/);
    assert.equal(await q('.va-receipt').count(),0);
    await q(card+' [data-v-recheck]').click();
    await visible(card,/推荐卡排序 · 更新后/);
    await q(card+' [data-va=evidence]').click();
    await visible(card,/项目已有更新/);
    assert.equal(count(),1);
    await q(card+' [data-va=snooze]').click();
    await visible('[data-va=later]',/已收起 1/);
    await browser.close();browser=null;
    await open('attention',375);
    await visible('[data-va=later]',/已收起 1/);
    await q('[data-va=later]').click();
    await visible(card,/明天再看/);
    await q(card+' [data-va=restore]').click();
    await visible(card,/核对实验/);
    await q(card+' [data-va=evidence]').click();
    await q(card).scrollIntoViewIfNeeded();
    await shot('04-mobile');
    await q(card+' [data-va=skip]').click();
    await visible('[data-va=later]',/已收起 1/);
    await page.reload();
    await visible('[data-va=later]',/已收起 1/);
    await q('[data-va=later]').click();await visible(card,/已忽略本次/);
    await q(card+' [data-va=restore]').click();
    await q(card+' .va-ops a').first().click();
    await page.waitForURL(/#projects\/1\/experiments/);
    await q('.v-tabs').waitFor();
    await page.goto(base+'/?edition=v2#projects/1');
    await visible('[data-va-inline]',/干预后已满 3 个完整日/);
    assert.equal(count(),1);
    const final=db.prepare('SELECT event_id id,version FROM project_review_events').get();
    assert.equal(final.id,first.id);assert.equal(final.version,5);
    assert.equal(db.prepare("SELECT count(*) n FROM project_memory").get().n,2);
    assert.deepEqual(errors,[]);
    console.log('PASS 1440px and 375px, restart, one original receipt, decision, dated evidence, snooze, restore, ignore and return to a linked experiment');
    const original=()=>JSON.parse(db.prepare("SELECT payload FROM workspace_records WHERE collection='demands' AND record_id='1'").get().payload);
    paper=q('dialog.vr-draft[open]');
    await q('[data-va-inline] [data-va=draft]').first().click();
    await paper.waitFor();
    await shot('04-draft');
    await paper.getByText('带入项目文档').click();
    const editor=q('.vw-editor textarea[name=body]');
    await editor.waitFor();
    const text=await editor.inputValue();
    assert.match(text,/触发时快照/);
    assert.match(text,/平行趋势/);
    assert.doesNotMatch(text,/fixture-sid|先不放量/);
    assert.ok(!original().projectDocs?.length);
    const personal='人工核对时再看本段分流';
    await editor.fill(text+personal);
    const revision=(await (await fetch(base+'/api/workspace',{headers:{authorization:auth}})).json()).revision;
    await save(7,revision,'推荐卡排序 · 更新后',true);
    await q('.vw-editor [type=submit]').click();
    await q('[data-draft] a').waitFor();
    assert.equal(await editor.inputValue(),text+personal);
    assert.ok(!original().projectDocs?.length);
    await q('[data-draft] a').click();
    await page.waitForURL(/#projects\/1$/);await page.reload();
    await q('[data-va-inline] [data-va=draft]').first().click();
    await paper.getByText('触发后数据有更新').waitFor();
    await visible('dialog.vr-draft[open] .vw-article',/相对净变化 \+16\.67%/);
    await paper.locator('[data-when=before]').click();
    await visible('dialog.vr-draft[open] .vw-article',/相对净变化 0\.00%/);
    assert.ok(!await paper.locator('[type=submit]').isVisible());
    await paper.locator('[data-when=now]').click();
    await shot('04-revision');
    await paper.getByText('带入项目文档').click();
    await q('[data-vw-recovery] summary').click();
    assert.equal(await q('[data-vw-recovery] p').innerText(),personal);
    assert.ok(!(await editor.inputValue()).includes(personal));
    await shot('04-recovery');
    await q('[data-vw=recover]').click();
    assert.match(await editor.inputValue(),/旧版补充，待按新数据核对/);
    await q('.vw-editor [type=submit]').click();
    await visible('.vw-article',/人工核对时/);
    console.log('PASS a revision during editing keeps the local draft, separates old and updated figures, and recovers only the requested addendum');
    const doc=original().projectDocs[0];
    assert.equal(doc.assistant,'local');
    assert.equal(doc.basis.method,'did');
    const key=await page.evaluate(async()=> (await ProjectWriter.readSnapshot(rows.find(r=>r.id===1))).overviewKey);
    assert.equal(doc.basis.key,key);
    assert.equal(count(),1);
    assert.equal(db.prepare("SELECT count(*) n FROM project_memory").get().n,2);
    console.log('PASS closed-page draft, desktop preview, narrow editable analysis, explicit save and identical browser snapshot');
    // Keep the personal disposition independent of the one shared follow-up.
    await page.goto(base+'/?edition=v2#projects/attention');
    await visible(card,/干预后已满 3 个完整日/);
    await q('[aria-label="提醒类型"]').selectOption('reviewReady');
    await q(card+' [data-va=follow]').click();
    const form=q('#feedback-form');
    assert.match(await form.locator('[name=text]').inputValue(),/三个完整日/);
    await form.locator('[data-close]').click();
    assert.equal(await q('[aria-label="提醒类型"]').inputValue(),'reviewReady');
    await q(card+' [data-va=follow]').click();
    await form.locator('[type=submit]').first().click();await form.waitFor({state:'hidden'});
    const records=async()=> (await (await fetch(base+'/api/workspace',{headers:{authorization:auth}})).json()).records;
    const [task]= (await records()).feedback;
    assert.equal(task.sourceMemory.version,1);assert.equal(task.status,'待跟进');
    await page.goto(base+'/?edition=v2#projects/1/follow/f-'+task.id);
    await visible('.v-task.v-matched',/三个完整日/);
    assert.equal(await q('[data-feedback-id="'+task.id+'"]').count(),1);
    await q('.v-matched [data-feedback-id]').click();
    await form.locator('[name=status]').selectOption('已处理');
    await form.locator('[type=submit]').first().click();await form.waitFor({state:'hidden'});
    const link='#projects/1/memory/'+task.sourceMemory.id+'/v1';
    await q('.feedback-linked a[href="'+link+'"]').waitFor();
    assert.equal(await q('[data-feedback-id="'+task.id+'"]').count(),1);
    await shot('05-finished');
    await page.goto(base+'/?edition=v2'+link);
    await q('.vm-impact button').first().click();
    const trail=q('.vm-impact .vi-trace');
    await trail.locator('a[href="#projects/1/docs/'+doc.id+'/v1"]').waitFor();
    assert.match(await trail.innerText(),/1 篇本期文档/);
    assert.match(await trail.innerText(),/已处理/);
    assert.equal(await trail.evaluate(el=>el.scrollWidth<=el.clientWidth+2),true);
    await trail.scrollIntoViewIfNeeded();await shot('05-references');
    console.log('PASS the exact original watch finds both its saved analysis and completed task on a narrow screen');
    await page.goto(base+'/?edition=v2#projects/attention');
    await q('[data-va-board]:not([aria-busy]) .va-bar').waitFor();
    assert.equal(await q(card+' [data-va=follow]').count(),0);
    assert.deepEqual((await records()).feedback.map(f=>f.status),['已处理']);
    assert.equal(db.prepare("SELECT count(*) n FROM project_memory").get().n,2);
    assert.deepEqual(errors,[]);
    console.log('PASS reminder to one confirmed follow-up, cancellation, completion and exact original note, no repeated task or change in decision');
    await require('./project-daily.cjs')({page,base,shot});
    assert.deepEqual(errors,[]);
  }catch(error){
    if(browser&&page&&!page.isClosed()){
      console.error((await page.locator('body').innerText().catch(()=>'' )).slice(-900));
      await page.screenshot({path:join(out,'failure.png')}).catch(()=>{});
    }
    console.error(errors);throw error;
  }finally{
    await browser?.close();await stop();db?.close();rmSync(dir,{recursive:true,force:true});
  }
}
// Exercise the actual concatenated Worker entry with the same asynchronous
// prepare/batch shape as D1. SQLite is a test double, never a hosted DB.
async function verifyWorker(){
  const {experiment,sentence,reviewPath,memory,json}=await import('../../tests/review-fixture.mjs');
  const {openDatabase}=await import('../../server/sqlite.mjs');
  const {default:worker}=await import('../../dist/server/index.js');
  const db=openDatabase(':memory:'),subject='synthetic-owner';
  const env={DB:{prepare:db.prepare,batch:db.batch},FLOWDESK_OWNER_SUBJECT:subject};
  const call=(path,body,extra={})=>worker.fetch(new Request('https://fixture.example'+path,{
    headers:{'oai-authenticated-user-id':subject,'Content-Type':'application/json',...extra},
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})}),env,{});
  const list='/api/project-memory?view=reviews';
  try{
    await json(call('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:experiment()}]}));
    const {version}=await json(call(memory));
    await json(call(memory,{op:'capture',via:'chat',parts:globalThis.ProjectSense.split(sentence),
      eventId:randomUUID(),demandVersion:version}));
    assert.equal((await json(call(reviewPath))).checks[0].status,'ready');
    assert.equal((await json(call(list))).items.length,0);
    for(const value of [0,'0']){
      env.FLOWDESK_REVIEW_INTERVAL_MS=value;
      assert.equal((await json(call(list))).enabled,false);
      assert.equal((await json(call(reviewPath))).checks[0].status,'ready');
      await worker.scheduled({},env);
    }
    delete env.FLOWDESK_REVIEW_INTERVAL_MS;
    assert.equal((await json(call(list))).items.length,0);
    await worker.scheduled({},env);
    await worker.scheduled({},env);
    const {items}=await json(call(list));
    const draft=await json(call(list+'&id=1&draft='+items[0].eventId));
    assert.equal(draft.state,'current');
    assert.match(draft.trigger.body,/复核约定/);
    assert.equal(items.length,1);
    assert.equal(items[0].evidence.coverage.pairedDays,3);
    assert.equal((await call(reviewPath,null,{authorization:'Bearer test'})).status,401);
    env.FLOWDESK_OWNER_SUBJECT='different-test-account';
    assert.equal((await call(list)).status,403);
    console.log('PASS generated Worker on local SQLite, numeric and text off switches, read-only route, scheduled twice, one event, no app bearer or revoked access');
  }finally{db.close();}
}
verifyWorker().then(()=>verify(true)).then(()=>verify()).catch(e=>{console.error(e);process.exitCode=1;});
