'use strict';
// Only the independent fixture editor changes this isolated workspace.
const assert=require('node:assert/strict');
const {existsSync}=require('node:fs');
const {chromium}=require('playwright-core');

async function check({url,owner,password}){
  const initial=await owner('/api/workspace');
  const seed=initial.records.demands.find(row=>row.id===1003);
  const target=initial.records.demands.find(row=>row.id===1002);
  const demand=v=>({c:'demands',k:String(v.id),v});
  const extra=Array.from({length:11},(_,i)=>demand({...seed,id:2001+i,title:'跨页核对 '+(i+1)}));
  await owner('/api/workspace',{revision:initial.revision,changes:extra});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser']
    .find(f=>f&&existsSync(f));
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block'});
    const errors=[],batches=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.copies=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copies.push(text);}}});
    });
    let confirming=false,archived=false;
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==url||!['HEAD','GET'].includes(req.method())){
        errors.push('unexpected request');return route.abort();
      }
      if(confirming&&u.pathname==='/api/project-memory'&&u.searchParams.get('brief')==='1'){
        batches.push(u.searchParams.get('ids').split(','));
        if(batches.length===2){
          const {revision}=await owner('/api/workspace');
          await owner('/api/workspace',{revision,changes:[demand({...target,archived:true})]});
          archived=true;
        }
      }
      return route.continue();
    });
    const q=s=>page.locator(s),button=k=>q('[data-vb="'+k+'"]'),all=q('[data-vb-all]');
    const preview=q('.vb-review pre');
    const done=()=>page.waitForFunction(()=>{
      const text=document.querySelector('[data-vb-status]')?.innerText;
      return text&&!text.startsWith('正在');
    });
    await page.goto(url+'/?edition=v2#projects/morning');
    await q('[data-vb-id="1002"]').waitFor();
    await button('day').click();await done();await all.check();
    await button('next').click();await done();await all.check();
    await button('copy').click();await preview.waitFor();
    assert.ok((await preview.innerText()).includes(target.title));
    confirming=true;
    await button('confirm').click();await done();confirming=false;
    assert.ok(archived&&batches[0].includes('1002')&&!batches[1].includes('1002'));
    assert.deepEqual(await page.evaluate(()=>copies),[]);
    assert.equal(await preview.count(),0);
    await button('read').click();
    await q('[data-vb-summary]').getByText(/已选 13 项/).waitFor();await done();
    await button('copy').click();await preview.waitFor();
    const updated=await preview.innerText();
    assert.ok(!updated.includes(target.title)&&updated.includes(extra[0].v.title));
    assert.deepEqual(await page.evaluate(()=>copies),[]);
    await button('confirm').click();await done();
    assert.deepEqual(await page.evaluate(()=>copies),[updated]);
    assert.deepEqual(errors,[]);
    console.log('PASS concurrent archive stops the old draft, reread restores 13 items and only the new draft is copied');
  }finally{await browser.close();}
}
import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(check)).catch(e=>{
  console.error(e);process.exitCode=1;
});
