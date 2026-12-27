// Only local synthetic data. Narrowing a selection must never open or copy the draft.
'use strict';
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {parseArgs}=require('node:util');
const {values:{ui}}=parseArgs({options:{ui:{type:'string'}}});
const base=resolve(ui||join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright-core',{paths:[join(base,'.github/qa')]}));

async function check(browser,{url,password},width){
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},
    serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Asia/Shanghai',locale:'zh-CN',
    viewport:{width,height:width===320?640:840}});
  const q=s=>page.locator(s),button=k=>q('[data-vt-act="'+k+'"]');
  const box=id=>q('[data-vt-pick="'+id+'"]'),only=id=>q('[data-vt-row="'+id+'"] [data-vt-act=only]');
  const picked=()=>q('[data-vt-pick]:checked').evaluateAll(nodes=>nodes.map(n=>n.dataset.vtPick));
  const ready=q('[data-vt][aria-busy=false] .vt-range'),day=button('day'),errors=[];
  const focused=async el=>assert.ok(await el.evaluate(async e=>{
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const r=e.getBoundingClientRect();
    return document.activeElement===e&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }),'Focus missing or covered');
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===url&&['GET','HEAD'].includes(req.method()))return r.continue();
    errors.push('unexpected request');return r.abort();
  });
  await page.addInitScript(()=>{
    window.copies=0;Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{window.copies++;}}});
  });
  try{
    await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    await button('tab-review').click();assert.equal(await button('only').count(),0);
    await button('select-open').press('Enter');await box('2304').waitFor();
    const initial=await picked(),id=initial[width===320?0:1],other=initial.find(x=>x!==id);
    assert.equal(initial.length,4);assert.equal(await button('only').count(),4);
    await focused(box('2304'));
    const control=only(id),name=await control.getAttribute('aria-label');
    assert.ok(name.includes(id)&&name.includes(await q('[data-vt-row="'+id+'"] .vt-title').innerText()));
    if(width===320)await control.click();else await control.press('Enter');
    await focused(control);assert.equal(await control.getAttribute('aria-disabled'),'true');
    await page.keyboard.press('Space');assert.deepEqual(await picked(),[id]);
    assert.equal(await q('[data-vb-id]').count(),0);
    await day.click();await q('[data-vb-id="'+id+'"]:checked').waitFor();
    assert.equal(await q('[data-vb-id]:checked').count(),1);
    await q('.v-crumb a[href="#projects"]').first().click();await ready.waitFor();
    await q('[data-vt-act=day]:focus').waitFor();await focused(day);
    assert.equal(await button('tab-review').getAttribute('aria-pressed'),'true');
    assert.deepEqual(await picked(),[id]);
    await box(other).check();assert.deepEqual((await picked()).sort(),[id,other].sort());
    await only(other).click();assert.deepEqual(await picked(),[other]);
    await button('select-all').click();assert.deepEqual(await picked(),initial);
    // The displayed button may outlive a project's eligibility.
    await page.evaluate(key=>{rows.find(r=>String(r.id)===key).visibility='private';},id);
    await only(id).click();assert.deepEqual(await picked(),initial.filter(x=>x!==id));
    assert.equal(await only(id).count(),0);assert.equal(await q('[data-vb-id]').count(),0);
    await page.keyboard.press('Escape');await q('[data-vt-act=select-open]:focus').waitFor();
    assert.equal(await button('only').count(),0);
    assert.equal(await page.evaluate(()=>window.copies),0);assert.deepEqual(errors,[]);
    console.log('PASS single project, repeated activation, return and eligibility change',width);
  }finally{await page.close();}
}
async function main(){
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    await run({base,scale:true},async env=>{
      for(const width of [1360,320])await check(browser,env,width);
    });
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
