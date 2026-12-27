// The navigation group must fit the analysis panel on both sides of its 720px breakpoint.
'use strict';
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {mkdirSync}=require('node:fs');
const base=resolve(process.env.FLOWDESK_QA_ROOT||join(__dirname,'../..')),out=process.argv[2];
const {chromium}=require(require.resolve('playwright-core',{paths:[join(base,'.github/qa')]}));

async function check(browser,{url,password},title,width,height,scale){
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},
    serviceWorkers:'block',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',viewport:{width,height}});
  page.setDefaultTimeout(9000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin===url&&['GET','HEAD'].includes(r.request().method()))return r.continue();
    errors.push('unexpected request');return r.abort();
  });
  try{
    const q=s=>page.locator(s),ready=q('[data-vt][aria-busy=false] .vt-range');
    await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
    await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',scale);
    await q('[data-vt-act=tab-review]').press('Enter');
    await q('[data-vt-row="2304"] .vt-primary').press('Enter');
    const nav=q('[data-review-navigator]'),next=q('[data-vb=next-review]');
    await next.waitFor();
    assert.ok((await nav.innerText()).includes(title));
    for(let i=0;i<5&&!await next.evaluate(el=>document.activeElement===el);i++)await page.keyboard.press('Tab');
    const state=await nav.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const f=document.activeElement,b=f.getBoundingClientRect(),bar=el.closest('.vb-selection-bar').getBoundingClientRect();
      const fits=r=>r.left>=bar.left-1&&r.right<=bar.right+1&&r.top>=bar.top-1&&r.bottom<=bar.bottom+1;
      const text=document.createRange();text.selectNodeContents(el.firstElementChild);
      return {width:innerWidth,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
        title:[...text.getClientRects()].every(fits),fits:fits(el.getBoundingClientRect()),
        focused:f.dataset.vb==='next-review'&&f.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))};
    });
    if(out)await page.screenshot({path:join(out,width+'.png'),animations:'disabled'});
    assert.deepEqual(state,{width,overflow:0,title:true,fits:true,focused:true});
    await page.keyboard.press('Enter');await nav.getByText(/2\s*\/\s*5/).waitFor();
    await q('[data-vb=back-today]').press('Enter');await ready.waitFor();
    await q('[data-vt-row="2325"] .vt-primary:focus').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS long title, visible next review, return',width,height,scale);
  }finally{await page.close();}
}

async function main(){
  if(out)mkdirSync(out,{recursive:true});
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    await run({base,scale:true},async env=>{
      const path='/api/workspace',ws=await env.request(path),row=ws.records.demands.find(d=>d.id===2304);
      const title=ws.records.demands.find(d=>d.id===2323).title+'20261227_LongReviewCoverage_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
      await env.request(path,{revision:ws.revision,changes:[{c:'demands',k:'2304',v:{...row,title}}]});
      await env.action('reset');
      for(const size of [[320,580,125],[721,640,125],[1024,768,125],[1360,840,100]])await check(browser,env,title,...size);
      assert.equal((await env.request(path)).revision,ws.revision+1);
    });
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
