// A slow question read must not scroll a control away after the user has moved on.
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');

async function check({url,password}){
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
      viewport:{width:320,height:700},timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    let hold=false,release;
    const gate=new Promise(r=>release=r);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async r=>{
      const u=new URL(r.request().url());
      if(u.origin!==url||r.request().method()!=='GET'){errors.push('unexpected request '+u.pathname);return r.abort();}
      if(hold&&u.pathname.endsWith('/analysis-results'))await gate;
      return r.continue();
    });
    const slot=page.locator('[data-vb-slot]');
    await page.goto(url+'/?edition=v2#projects');
    await page.locator('[data-vt][aria-busy=false] .vt-range').waitFor();
    await page.addStyleTag({content:':root{font-size:20px!important}'});
    await page.locator('[data-vt-act=tab-review]').press('Enter');
    await page.locator('[data-vt-row="1001"] .vt-primary').press('Enter');
    await slot.getByText('28.4%').first().waitFor();
    const original=page.url();
    assert.match(original,/#projects\/1001\/experiments\/q-/);
    const memory=page.locator('#project-space .v-tabs a[aria-label="项目记忆"]');
    await memory.press('Enter');
    await page.waitForURL(/#projects\/1001\/memory$/);
    hold=true;
    const visible=()=>memory.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return document.activeElement===el&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    try{
      await Promise.all([
        page.waitForRequest(r=>new URL(r.url()).pathname.endsWith('/analysis-results')),
        page.goBack()
      ]);
      await page.waitForURL(original);
      await page.locator('[data-vb-slot][aria-busy=true]').waitFor();
      await memory.scrollIntoViewIfNeeded();
      await memory.focus();
      assert.ok(await visible(),'project memory starts in view');
    }finally{hold=false;release();}
    await slot.getByText('28.4%').first().waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(errors,[]);
    assert.ok(await visible(),'late question read must leave the chosen project memory tab visible and focused');
    console.log('PASS delayed question read respects the focused project tab');
  }finally{await browser.close();}
}
import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(check))
  .catch(e=>{console.error(e);process.exitCode=1;});
