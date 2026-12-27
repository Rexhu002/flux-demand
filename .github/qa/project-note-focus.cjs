// Rehearse an actual project, including the foreground reload that replaces its record button.
'use strict';
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');

async function check({url,password,action}){
  await action('more');
  const failures=[],out=process.argv[2];
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    for(const [width,height,scale,save] of [[390,844,100,false],[320,480,125,true]]){
      const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
        viewport:{width,height},timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
      const label=width+'x'+height+' '+scale+'%';
      page.setDefaultTimeout(8000);
      let reads=0,writes=0;
      page.on('pageerror',e=>failures.push(label+' '+e.message));
      await page.route('**/*',r=>{
        const path=new URL(r.request().url()),method=r.request().method();
        if(path.origin===url){
          if(method==='GET'&&path.pathname.endsWith('/analysis-results'))reads++;
          if(['GET','HEAD'].includes(method))return r.continue();
          if(save&&path.pathname==='/api/project-memory'&&method==='POST'){writes++;return r.continue();}
        }
        failures.push(label+' unexpected request');return r.abort();
      });
      async function focused(state,target){
        const ok=await target.evaluate(async el=>{
          await document.fonts.ready;
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          const control=document.activeElement;
          if(!el.contains(control))return false;
          const box=control.getBoundingClientRect();
          return control.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
        });
        if(!ok)failures.push(label+' '+state+' focus lost or occluded');
        if(out)await page.screenshot({path:resolve(out,width+'-'+state+'.png'),animations:'disabled'});
      }
      const slot=page.locator('[data-vb-slot]'),record=slot.locator('[data-vb=record]');
      const ready=page.locator('[data-vt][aria-busy=false] .vt-range'),link=page.locator('[data-vt-row="2304"] .vt-primary');
      const modal=page.locator('dialog.va-note[open]'),decision=modal.locator('[name=decision]'),next=modal.locator('[name=action]');
      await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
      if(scale!==100)await page.evaluate(s=>{document.documentElement.style.fontSize=s+'%';},scale);
      await page.locator('[data-vt-act=tab-review]').press('Enter');await link.press('Enter');
      await slot.getByText(/未关联 3 条/).first().waitFor();
      const original=page.url();
      await record.scrollIntoViewIfNeeded();await record.press('Enter');
      await decision.waitFor();await focused('open',modal);
      await decision.fill('暂不放量');await next.fill('等够三个完整日再看');
      const before=reads;
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await modal.locator('.va-number').waitFor();await record.waitFor();
      assert.equal(reads,before+1);assert.equal(await decision.inputValue(),'暂不放量');
      assert.equal(await next.inputValue(),'等够三个完整日再看');await focused('resume',next);
      if(save){
        await modal.locator('[type=submit]').press('Enter');await modal.getByText('已记入项目记忆').waitFor();
        await focused('saved',modal);
        await modal.locator('footer [data-va=close]').press('Enter');
      }else await page.keyboard.press('Escape');
      await modal.waitFor({state:'hidden'});await record.waitFor();await focused('close',record);
      assert.equal(page.url(),original);assert.equal(writes,save?1:0);
      // Escape before the shared read completes. A late response must respect
      // a deliberate move to another control while still restoring a lost opener.
      if(!save)for(const move of [false,true]){
        await record.press('Enter');await decision.waitFor();
        let release;
        const held=new Promise(resolveHold=>{release=resolveHold;});
        const analysis=u=>u.pathname.endsWith('/analysis-results');
        await page.route(analysis,async r=>{await held;await r.fallback();},{times:1});
        const started=page.waitForRequest(r=>analysis(new URL(r.url())));
        const target=page.locator('#project-space [data-experiment-link="2304"]:visible').first();
        try{
          await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await started;
          await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
          if(move){await target.scrollIntoViewIfNeeded();await target.focus();}
        }finally{release();}
        await record.waitFor();
        await focused(move?'other-control':'early-escape',move?target:record);
        assert.equal(writes,0);assert.equal(page.url(),original);
      }
      await slot.locator('[data-vb=back-today]').press('Enter');await ready.waitFor();await link.and(page.locator(':focus')).waitFor();
      await focused('today',link);await page.close();
    }
  }finally{await browser.close();}
  assert.deepEqual(failures,[]);
  console.log('PASS 390px cancel and 320px enlarged save, one shared read, drafts, visible focus and return to Today');
}
import('../../tools/project-rehearsal.mjs').then(m=>m.run({base:resolve(__dirname,'../..')},check))
  .catch(error=>{console.error(error);process.exitCode=1;});
