// Synthetic local rehearsal only. Opening a question in the daily draft must not add it.
'use strict';
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {parseArgs}=require('node:util');
const {values:{ui}}=parseArgs({options:{ui:{type:'string'}}});
const base=resolve(ui||join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright-core',{paths:[join(base,'.github/qa')]}));

async function check(browser,{url,password,request,list,select},mode){
  const small=mode==='default',width=mode==='pick'?320:1360;
  const topic=(await list('2304')).flatMap(p=>p.items).find(t=>t.kind==='review');
  const {selection,items}=await request(select(topic));
  assert.deepEqual([selection.position,selection.total],small?[1,2]:[22,25]);
  assert.equal(items[0].latestAttempt.id,topic.receipt);
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    timezoneId:'Asia/Shanghai',locale:'zh-CN',reducedMotion:'reduce',viewport:{width,height:width===320?640:850}});
  page.setDefaultTimeout(8000);
  const q=s=>page.locator(s),row=q('[data-vb-row="2304"]'),status=q('[data-vb-status]');
  const box=row.locator('[data-vb-id="2304"]'),pick=row.locator('input[data-vb-scope-key="'+topic.key+'"]');
  const reads=[],errors=[];
  let release;
  const gate=new Promise(ok=>release=ok);
  const focused=async el=>assert.ok(await el.evaluate(async e=>{
    await document.fonts.ready;
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const r=e.getBoundingClientRect();
    return document.activeElement===e&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }),mode+' lost or hidden focus');
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.copies=0;
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{window.copies++;}}});
  });
  await page.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url()),p=u.searchParams;
    if(u.origin!==url||!['GET','HEAD'].includes(req.method())){errors.push('unexpected request');return r.abort();}
    if(p.get('projection')==='brief'&&p.has('page')){
      const n=Number(p.get('page'));reads.push(n);
      if(n===3&&mode==='moved')await gate;
      if(n===3&&mode==='replaced'){
        const response=await r.fetch({maxRedirects:0}),json=await response.json();
        // Same label, question and display rank. Only the receipt changed.
        json.items[selection.position-json.range.first].latestAttempt.id='d8c74ed7-74d5-48bf-85d0-b63f7903130b';
        return r.fulfill({response,json});
      }
    }
    return r.continue();
  });
  try{
    await page.goto(url+'/?edition=v2#projects');await q('[data-vt][aria-busy=false] .vt-range').waitFor();
    if(width===320)await page.addStyleTag({content:':root{font-size:20px!important}'});
    await q('[data-vt-act=tab-review]').press('Enter');
    await q('[data-vt-row="2304"] .vt-primary').press('Enter');
    await q('[data-vb-slot] .vb-provenance').filter({hasText:topic.receipt}).first().waitFor();
    await q('[data-vb=locate-day]').press('Enter');
    await box.waitFor();
    if(mode==='moved'){await q('.vb-scope-loading').waitFor();await box.focus();release();}
    if(small){
      await status.filter({hasText:/默认|已在|已含|已列/}).waitFor();
      await focused(row.locator('.vb-measurement a[href$="/q-'+topic.key+'"]'));
    }else if(mode==='replaced'){
      await status.filter({hasText:/变化|重新核对|更新|失效/}).waitFor();
      assert.doesNotMatch(await status.innerText(),/已定位|线索有效率/);
      assert.equal(await pick.and(q(':focus')).count(),0);
    }else{
      await pick.waitFor();
      assert.match(await pick.getAttribute('aria-label'),/补入第 22 题 线索有效率/);
      await focused(mode==='moved'?box:pick);
    }
    assert.equal(await q('[data-vb-row]').count(),1);assert.ok(await box.isChecked());
    assert.equal(await q('[data-vb-extra],input[data-vb-scope-pick]:checked').count(),0);
    assert.deepEqual(reads,small?[]:[1,3]);
    if(mode==='pick'){
      const local=row.locator('[data-vb-scope-pos="22"] [data-vb-scope-op=preview]');
      assert.ok(!await local.isVisible());
      await page.keyboard.press('Space');assert.ok(await pick.isChecked());
      await local.press('Enter');
      const preview=await q('.vb-review:not([hidden]) pre').innerText();
      assert.match(preview,/日会草稿.*已选项目.*1 项.*含补入分析 1 题/);
      assert.match(preview,/3 条未关联线索待核对/);
      assert.deepEqual(reads,[1,3,1,3]);
      await q('[data-vb=close]').press('Enter');
      // Forward remounts the draft. Reuse the original receipt on each Back,
      // without choosing the extra question again or replacing the selection.
      for(let trip=0;trip<2;trip++){
        await page.goBack();
        await q('[data-vb-slot] .vb-provenance').filter({hasText:topic.receipt}).first().waitFor();
        assert.ok(await q('[data-vb=back-today]').isVisible(),'missing Return to Today on trip '+(trip+1));
        assert.ok(await q('[data-vb=locate-day]').isVisible(),'missing daily action on trip '+(trip+1));
        await page.goForward();await pick.waitFor();
        assert.ok(await pick.isChecked());assert.ok(await box.isChecked());
        assert.equal(await q('[data-vb-id]:checked').count(),1);
      }
      await q('[data-vb=week]').press('Enter');
      await q('[data-vb=week][aria-pressed=true]').waitFor();
      await row.locator('[data-vb-extra]').waitFor();
      assert.ok(!await local.isVisible()||!await local.isEnabled(),'weekly draft has an active daily-only shortcut');
    }
    assert.equal(await page.evaluate(()=>window.copies),0);assert.deepEqual(errors,[]);
    console.log('PASS daily question locator',mode);
  }finally{release();await page.close();}
}
async function main(){
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    await run({base},env=>check(browser,env,'default'));
    await run({base,scale:true},async env=>{
      await env.action('more');
      for(const mode of ['pick','moved','replaced'])await check(browser,env,mode);
    });
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
