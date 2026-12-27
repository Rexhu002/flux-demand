'use strict';
// The rehearsal owns the temporary workspace. The browser only reads localhost.
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');

async function check({url,password,summary,action,list}){
  assert.deepEqual(summary.counts,{review:9,wait:12,both:4,affected:17});
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},
      serviceWorkers:'block',viewport:{width:1360,height:840},timezoneId:'Asia/Shanghai'});
    const errors=[],reads=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request();
      if(new URL(req.url()).origin!==url||!['HEAD','GET'].includes(req.method())){
        errors.push('unexpected request');return route.abort();
      }
      return route.continue();
    });
    page.on('response',response=>{
      const {pathname,searchParams:p}=new URL(response.url());
      if(pathname.endsWith('/analysis-results')&&p.get('view')==='questions'&&p.get('demandId')==='2304')
        reads.push({receipt:p.get('receipt'),status:response.status()});
    });
    const q=s=>page.locator(s),button=k=>q('[data-vt-act="'+k+'"]'),tab=k=>button('tab-'+k);
    const ready=q('[data-vt][aria-busy=false] .vt-range');
    await page.goto(url+'/?edition=v2#projects');
    await ready.waitFor();
    for(let i=0;i<2&&await button('more').isVisible();i++){
      await button('more').click();await ready.waitFor();
    }
    // Only questions 5 and 8 need attention. Count the actual rows too, so
    // a plausible total cannot conceal projects duplicated across pages.
    async function collect(group,total){
      await tab(group).click();
      assert.equal(Number(await tab(group).locator('b').innerText()),total,group);
      const ids=[];
      do{
        const visible=await q('[data-vt-row]').evaluateAll(rows=>rows.map(row=>row.dataset.vtRow));
        assert.ok(visible.length);
        ids.push(...visible);
        assert.ok(ids.length<=total);
        if(!await button('next').isEnabled())break;
        await button('next').click();
      }while(ids.length<total);
      assert.equal(new Set(ids).size,total);
      return new Set(ids);
    }
    const review=await collect('review',9),wait=await collect('wait',12),all=await collect('all',17);
    assert.equal(review.intersection(wait).size,4);
    assert.deepEqual(review.union(wait),all);

    // Returning from the final page must not shrink coverage to the first batch.
    const finalRow=q('[data-vt-row]').last(),id=await finalRow.getAttribute('data-vt-row');
    const position=await q('.vt-page-num').innerText();
    await finalRow.locator('.vt-primary').click();
    await q('[data-vb=back-today]').click();
    await ready.waitFor();
    assert.equal(await q('.vt-page-num').innerText(),position);
    assert.equal(await tab('all').locator('b').innerText(),'17');
    await q('[data-vt-row="'+id+'"] .vt-primary:focus').waitFor();

    // Push the pending result beyond the first index page, then enter via Today.
    await action('more');
    const pending=(await list('2304')).at(-1).items.find(i=>i.kind==='wait');
    assert.equal(pending.question.id,'q8');
    await page.reload();await ready.waitFor();await tab('wait').click();
    reads.length=0;
    const link=q('[data-vt-row="2304"] .vt-primary'),slot=q('[data-vb-slot]');
    await link.click();
    await slot.locator('[data-vb=reference]').waitFor();
    const text=await slot.innerText();
    assert.match(text,/点击变化/);assert.match(text,/25\s*题|25\s*\/\s*25/);
    assert.doesNotMatch(text,/已核对\s*25\s*\/\s*25|312\s*次|315\s*次/);
    assert.equal(reads.length,1);
    assert.ok(reads[0].receipt===pending.receipt&&reads[0].status===200);
    assert.ok(!page.url().includes(pending.receipt));
    await page.goBack();await link.and(q(':focus')).waitFor();
    assert.equal(await tab('wait').getAttribute('aria-pressed'),'true');

    // Invalidate the displayed link. Never reinterpret it as a request for
    // the first available question or leave a decision action on stale data.
    await action('off');await link.click();
    await slot.locator('[role=status]').waitFor();
    await slot.and(q(':not([aria-busy=true])')).waitFor();
    assert.equal(reads.length,2);
    assert.ok(reads[1].receipt===pending.receipt&&[403,404,409].includes(reads[1].status));
    assert.doesNotMatch(await slot.innerText(),/已出数|312\s*次|315\s*次/);
    assert.equal(await slot.locator('[data-vb=record]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS 25 projects, 200 questions, 17 unique alerts, direct question 25, return and revocation');
  }finally{await browser.close();}
}
import('../../tools/project-rehearsal.mjs').then(m=>m.run({base:resolve(__dirname,'../..'),scale:true},check))
  .catch(error=>{console.error(error);process.exitCode=1;});
