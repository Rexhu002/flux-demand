// Loopback only. The real Node maintenance pass must find the changed
// receipt while no browser exists. No model call, external site or IM.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {existsSync,mkdirSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');

async function verify({url,password,client,snapshot,result,owner}){
  const out=resolve(process.argv[2]||'outputs/qa/project-bridge','decision');mkdirSync(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  let browser,page;
  const errors=[],writes=[],start=url+'/?edition=v2#projects';
  async function open(path){
    browser=await chromium.launch({headless:true,executablePath});
    page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:890},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request(),target=new URL(req.url());
      if(target.origin!==url)return route.abort();
      if(req.method()!=='GET'&&/^\/api\/(agent|assistant|experiment-data|workspace)/.test(target.pathname))
        writes.push(target.pathname);
      return route.continue();
    });
    await page.goto(start+path);
  }
  const q=s=>page.locator(s),modal=()=>q('dialog.va-note[open]');
  const capture=async name=>{
    assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.va-compare,.va-compare-row,.va-note .vm-scroll,.va-note footer,.va-body')]
      .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[]);
    await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
  };
  const close=()=>modal().getByRole('button',{name:'关闭',exact:true}).first().click();
  const row=()=>q('[data-va-id][data-kind=decisionReview]');
  const feed=()=>owner('/api/project-memory?view=reviews');
  const note='先不放量，等 3 条未关联线索核实后再决定。';
  try{
    await open('/1001/experiments');
    await q('[data-vb=record]').click();
    const initial='先不放量，等够三天再看。';
    const words=modal().locator('[name=decision]'),step=modal().locator('[name=action]');
    await words.fill(initial);
    const split=modal().locator('[data-va=split]');
    await split.click();
    assert.equal(await words.inputValue(),'先不放量');
    assert.equal(await step.inputValue(),'等够三天再看');
    await modal().locator('.va-watch').getByText(/3 个完整日/).waitFor();
    await capture('00-split');
    await split.click();
    assert.equal(await words.inputValue(),initial);assert.equal(await step.inputValue(),'');
    await step.fill('已有安排');
    assert.ok(!await split.isVisible());
    await step.fill('');await words.fill(note);
    const toggle=modal().locator('[name=notify]');
    assert.ok(await toggle.isChecked());
    await modal().locator('[name=action]').fill('满三个完整日再看');
    assert.ok(!await toggle.isVisible());await modal().locator('.va-watch').waitFor();
    await modal().locator('[name=action]').fill('');
    await toggle.waitFor();await capture('01-confirm');
    await modal().locator('[type=submit]').click();
    await modal().getByText(/已关注这条决定/).waitFor();
    await close();
    await q('[data-vb=record]').click();
    await words.fill('保留当前设置，后续自己检查。');
    await toggle.uncheck();
    await modal().locator('[type=submit]').click();
    await modal().getByText('已记入项目记忆').waitFor();
    assert.doesNotMatch(await modal().innerText(),/已关注这条决定/);
    const saved=await owner('/api/project-memory?id=1001');
    assert.equal(saved.items.find(n=>n.text==='保留当前设置，后续自己检查。')?.watchChanges,false);
    await close();await browser.close();
    assert.equal((await feed()).items.length,0);
    const resolved={...result,generatedAt:new Date().toISOString(),analysisId:'recovered',
      qualityChecks:result.qualityChecks.map(c=>({...c,status:'ok',value:0})),
      facts:[{...result.facts[0],values:{'arm-1':26.2,'arm-2':29.1}},{...result.facts[1]}],
      limitations:[],inferences:[],recommendations:[]};
    const a=await client.analysis(snapshot,resolved);
    let receipt;
    for(let i=0;i<50;i++){
      receipt=(await feed()).items[0];if(receipt)break;
      await delay(150);
    }
    assert.equal(receipt?.evidence.comparison.latest.id,a.id);
    console.log('PASS closed browser, two confirmed decisions, explicit opt-out, one reminder from the maintenance pass');
    await open('');
    // The shortcut from Today is scoped to this project and this visit.
    // Reading a receipt must not acknowledge it or change the normal inbox.
    const shortcut=q('[data-vt-act=attention-1001]:visible').first(),reviewTab=q('[data-vt-act=tab-review]');
    await shortcut.waitFor();
    await reviewTab.click();
    await shortcut.press('Enter');
    await row().locator('.va-proof').getByText(note,{exact:false}).waitFor();
    assert.equal((await feed()).items[0].disposition,'open');
    await capture('01b-today-evidence');
    await q('.v-crumb a[href="#projects"]').click();
    await q('[data-vt-act=attention-1001]:focus').waitFor();
    assert.equal(await reviewTab.getAttribute('aria-pressed'),'true');
    await q('[data-va-pending]').filter({hasText:'1 条复核'}).click();
    await row().getByText(/未关联 3 条 → 0 条/).waitFor();
    assert.equal(await row().locator('[data-va=evidence]').getAttribute('aria-expanded'),'false');
    console.log('PASS Today opens the single receipt without acknowledging it, restores focus and leaves normal inbox collapsed');
    await q('[aria-label=提醒类型]').selectOption('decisionReview');
    await row().locator('[data-va=evidence]').click();
    await row().getByText(note,{exact:false}).waitFor();
    assert.equal(await row().count(),1);
    await capture('02-reason');
    await row().locator('[data-va=act]').click();
    await modal().getByRole('cell',{name:'29.1%',exact:true}).waitFor();
    assert.match(await modal().innerText(),/触发时[\s\S]*3 条 · 需核对[\s\S]*0 条 · 核查通过/);
    await capture('03-trigger');
    await modal().locator('[data-va=original]').click();
    await modal().getByRole('cell',{name:'28.4%',exact:true}).waitFor();
    assert.doesNotMatch(await modal().innerText(),/29\.1%/);
    await capture('04-original');
    await modal().locator('[data-va=trigger]').click();
    await modal().locator('[data-va=ack]').waitFor();
    await client.analysis(snapshot,{...resolved,analysisId:'later',generatedAt:new Date().toISOString(),
      qualityChecks:[{...result.qualityChecks[0],status:'unknown',value:null},result.qualityChecks[1]],limitations:['核查任务等待复算']});
    // A new result arrived while the previous one was open. The old click
    // must not acknowledge its successor or lose the human's place.
    await modal().locator('[data-va=ack]').click();
    await modal().getByText(/未标记为已核对/).waitFor();
    await modal().getByText(/核查任务等待复算/).waitFor();
    assert.equal((await feed()).items[0].disposition,'open');
    await capture('04b-stale');await close();
    console.log('PASS late receipt kept open; stale acknowledgement rejected and latest evidence loaded');
    await q('[data-va=refresh]').click();
    await row().locator('.va-proof').getByText(/触发后又有更新/).waitFor();
    await row().locator('[data-va=act]').click();
    await modal().getByText(/触发后又有更新/).waitFor();
    assert.equal(await modal().locator('[data-va=latest]').getAttribute('aria-pressed'),'true');
    await modal().getByText(/核查任务等待复算/).waitFor();
    assert.match(await modal().innerText(),/暂不能确认变化/);
    await capture('05-latest');
    await page.setViewportSize({width:390,height:844});
    await modal().locator('[data-va=trigger]').click();
    await modal().getByRole('cell',{name:'29.1%',exact:true}).waitFor();
    assert.equal(await modal().locator('[data-va=ack]').count(),0);
    await capture('06-phone');await close();
    await page.setViewportSize({width:320,height:760});
    if(!await row().locator('[data-va=skip]').isVisible())await row().locator('[data-va=evidence]').click();
    await capture('07-narrow');
    await row().locator('[data-va=skip]').click();
    await q('[data-va=later]').filter({hasText:'已收起 1'}).waitFor();
    await page.reload();await q('[data-va=later]').filter({hasText:'已收起 1'}).click();
    await row().locator('[data-va=restore]').click();
    await row().locator('[data-va=act]').waitFor();
    await page.setViewportSize({width:1360,height:890});
    await page.goto(start+'/1001');
    await q('[data-va-inline]').getByText(/未关联 3 条 → 0 条/).waitFor();
    await capture('08-inline');
    await row().locator('[data-va=act]').click();
    await modal().locator('[data-va=ack]').click();
    await modal().waitFor({state:'detached'});
    assert.equal((await feed()).items[0].disposition,'reviewed');
    await page.goto(start+'/attention');
    await q('[data-va=later]').filter({hasText:'已收起 1'}).click();
    await row().getByText('已核对',{exact:true}).waitFor();
    await capture('09-reviewed');
    const history=async()=>row().getByRole('button',{name:'回看核对版本'}).click();
    await history();
    await modal().getByText(/核对了这一版/).waitFor();
    assert.equal(await modal().locator('[data-va=latest],[data-va=ack]').count(),0);
    await close();
    await client.analysis(snapshot,{...resolved,analysisId:'after-review',generatedAt:new Date().toISOString(),
      facts:[{...result.facts[0],values:{'arm-1':26.2,'arm-2':31.7}}]});
    await page.reload();
    await q('[data-va=later]').filter({hasText:'已收起 1'}).click();
    await history();
    await modal().getByText(/核对了这一版。此后又有更新/).waitFor();
    assert.equal(await modal().locator('[data-va=reviewed]').getAttribute('aria-pressed'),'true');
    await modal().getByText(/核查任务等待复算/).waitFor();
    assert.doesNotMatch(await modal().innerText(),/31\.7%/);
    await capture('10-archive');
    await page.setViewportSize({width:320,height:790});
    await modal().locator('[data-va=latest]').click();
    await modal().getByRole('cell',{name:'31.7%',exact:true}).waitFor();
    assert.doesNotMatch(await modal().innerText(),/核对了这一版/);
    assert.equal(await modal().locator('[data-va=ack]').count(),0);
    await capture('11-versions');await close();
    assert.equal((await feed()).items[0].disposition,'reviewed');
    console.log('PASS exact acknowledged receipt survives newer data without reopening the reminder or marking the successor');
    const {connectors}=await owner('/api/agent/v1/connectors');
    await owner('/api/agent/v1/connectors',{connector:'local',enabled:false,generation:connectors.find(c=>c.id==='local').generation});
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await row().waitFor({state:'detached'});
    assert.equal((await feed()).items.length,0);
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
    assert.equal((await owner('/api/workspace')).revision,1);
    console.log('PASS original / trigger / newer evidence, unknown check, personal state, project view, 1360/390/320px, producer revocation');
  }catch(err){
    if(page&&!page.isClosed()){
      console.error(errors,(await q('body').innerText()).slice(-700));
      await page.screenshot({path:join(out,'failure.png')});
    }
    throw err;
  }finally{await browser?.close();}
}
module.exports=verify;
if(require.main===module)import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(verify,{fastReview:true}))
  .catch(e=>{console.error(e);process.exitCode=1;});
