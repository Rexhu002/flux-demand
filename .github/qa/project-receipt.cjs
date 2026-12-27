'use strict';
// Use the rehearsal's disposable data. Never allow browser writes or external requests.
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');
const base=resolve(__dirname,'../..'),ui=resolve(process.argv[2]||base);

async function check({url,password,list,select,request,action}){
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  async function scenario({status,change,legacy,forward,resume,retry}){
    await action('reset');
    const pending=(await list('2304'))[0].items.find(i=>i.kind==='wait');
    assert.equal(pending.question.id,'q8');
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},
      serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Asia/Shanghai'});
    const errors=[],reads=[];
    let denied=false,oldIndex=false;
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const req=route.request(),{origin,pathname,searchParams:p}=new URL(req.url());
      if(origin!==url||!['GET','HEAD'].includes(req.method())){
        errors.push('unexpected request');return route.abort();
      }
      if(pathname.endsWith('/analysis-results')){
        if(legacy&&p.get('view')==='attention'){
          oldIndex=true;return route.fulfill({status:422,json:{}});
        }
        if(p.get('view')==='questions'&&p.get('demandId')==='2304'){
          const exact=p.get('receipt')===pending.receipt;
          reads.push(exact);
          // Older servers always reject receipt lookup. Access failures are transient.
          if(exact&&status&&(!denied||status===422)){
            denied=true;return route.fulfill({status,json:{}});
          }
        }
      }
      return route.continue();
    });
    const ready=page.locator('[data-vt][aria-busy=false] .vt-range'),slot=page.locator('[data-vb-slot]');
    async function verify(expired){
      await slot.locator('h2').waitFor();
      await slot.and(page.locator(':not([aria-busy=true])')).waitFor();
      const provenance=slot.locator('.vb-provenance');
      if(await provenance.count()){
        assert.ok(!expired,'an invalidated link displayed a result');
        assert.ok((await provenance.textContent()).includes(pending.receipt),'another receipt was substituted');
        assert.match(await slot.innerText(),/点击变化/);
        return;
      }
      assert.equal(await slot.locator('[data-vb=record],table').count(),0);
      assert.match(await slot.innerText(),/过期|更新|失效|无权|权限|已变|无法|未能|不在|不支持|重新核对|不再|重新选择/);
    }
    async function invalidate(cmd){
      await action(cmd);
      await request(select(pending),null,cmd==='data'?409:404);
    }
    try{
      await page.goto(url+'/?edition=v2#projects');
      await ready.waitFor();
      await page.locator('[data-vt-act=tab-wait]').click();
      const link=page.locator('[data-vt-row="2304"] a[href$="q-'+pending.key+'"]:visible').first();
      await link.waitFor();
      if(change)await invalidate(change);
      await link.click();
      await verify(Boolean(change||status===401||status===403));
      assert.ok(legacy?oldIndex:reads[0],'expected the original link');
      if(status&&!legacy)assert.ok(denied);
      if(forward||status===422&&resume)assert.equal(await slot.locator('.vb-provenance').count(),1,
        'a valid pending receipt should be readable before the source changes');
      if(retry){
        const button=slot.getByRole('button',{name:/重试|重新读取/});
        if(await button.count()){await button.first().click();await verify(false);}
      }
      if(forward){
        await page.goBack();await ready.waitFor();
        await invalidate('reset');
        await page.goForward();await verify(true);
      }
      if(resume){
        if(status===422)await invalidate('data');
        // Simulate the foreground notification without relying on OS tab suspension.
        await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
        await verify(Boolean(forward||status===422));
      }
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
  const cases=[
    {change:'data'},{status:422,change:'data'},{status:422,change:'reset'},
    {status:422,legacy:true,change:'data'},{status:422,resume:true},
    {status:401,retry:true},{status:403,retry:true},{status:403,resume:true},{forward:true,resume:true}
  ];
  try{
    const failures=[];
    for(const options of cases){
      try{await scenario(options);}
      catch(error){failures.push(new Error('Receipt scenario '+JSON.stringify(options),{cause:error}));}
    }
    if(failures.length)throw new AggregateError(failures,'Failed receipt scenarios');
    console.log('PASS receipt identity after updates, legacy reads, access errors, Forward and foreground refresh');
  }finally{await browser.close();}
}
import('../../tools/project-rehearsal.mjs').then(m=>m.run({base,ui},check))
  .catch(error=>{console.error(error);process.exitCode=1;});
