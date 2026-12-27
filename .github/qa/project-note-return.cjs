// Follow-up handoff from a non-first question. Each run owns a disposable local workspace.
'use strict';
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');

async function check({url,password,action,list,select,request},browser,width,group,position,failures){
  await action('more');
  const id='2304',topic=(await list(id)).flatMap(p=>p.items).find(t=>t.kind===group);
  const {selection,items}=await request(select(topic));
  assert.equal(selection.position,position);
  assert.equal(items[0].latestAttempt.id,topic.receipt);
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    viewport:{width,height:width===320?600:844},reducedMotion:'reduce',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(8000);
  const q=s=>page.locator(s),ready=q('[data-vt][aria-busy=false] .vt-range'),tab=q('[data-vt-act=tab-'+group+']');
  const row=q('[data-vt-row="'+id+'"]'),slot=q('[data-vb-slot]'),back=slot.locator('[data-vb=back-today]');
  const note=q('dialog.va-note[open]'),form=q('#feedback-form'),writes=[];
  const label=width+'px question '+position;
  const same=async()=>assert.ok((await slot.locator('.vb-provenance').first().textContent()).includes(topic.receipt),label+' changed receipt');
  const focused=async(target,where)=>{
    const ok=await target.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const a=document.activeElement,r=a.getBoundingClientRect();
      const toast=document.querySelector('#toast.show')?.getBoundingClientRect();
      const covered=toast&&r.left<toast.right&&toast.left<r.right&&r.top<toast.bottom&&toast.top<r.bottom;
      return !covered&&el.contains(a)&&r.width>0&&r.height>0&&a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    });
    if(!ok)failures.push(label+' '+where+' focus lost or hidden');
  };
  page.on('pageerror',e=>failures.push(label+' '+e.message));
  await page.route('**/*',r=>{
    const u=new URL(r.request().url()),method=r.request().method();
    if(u.origin===url){
      if(['GET','HEAD'].includes(method))return r.continue();
      if(method==='POST'&&['/api/project-memory','/api/workspace'].includes(u.pathname)){
        writes.push(u.pathname);return r.continue();
      }
    }
    failures.push(label+' unexpected request');return r.abort();
  });
  try{
    await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='125%');
    await tab.press('Enter');await row.locator('.vt-primary').press('Enter');
    await back.waitFor();await same();
    const origin=page.url(),text='再核对一次转化口径';
    await slot.locator('[data-vb=record]').press('Enter');
    await note.locator('[name=decision]').fill('暂不放量');await note.locator('[name=action]').fill(text);
    await note.locator('[type=submit]').press('Enter');await note.locator('[data-va=follow]').press('Enter');
    assert.equal(await form.locator('[name=text]').inputValue(),text);
    assert.deepEqual(writes,['/api/project-memory']);
    await form.locator('[type=submit]').first().press('Enter');await form.waitFor({state:'hidden'});
    const notes=(await request('/api/project-memory?id='+id)).items,next=notes.find(n=>n.kind==='action');
    assert.equal(notes.length,2);assert.ok(notes.every(n=>n.analysisReceipt===topic.receipt));
    const {feedback}=(await request('/api/workspace')).records;
    assert.equal(feedback.length,1);assert.equal(feedback[0].demandId,Number(id));assert.equal(feedback[0].text,text);
    assert.deepEqual(feedback[0].sourceMemory,{id:next.id,version:next.version});
    await slot.and(q(':not([aria-busy=true])')).waitFor();await same();assert.equal(page.url(),origin);
    await focused(slot,'after save');
    if(!await back.isVisible())failures.push(label+' missing Return to Today');
    else{
      await back.press('Enter');await ready.waitFor();
      await row.locator(':focus').waitFor();
      assert.equal(await tab.getAttribute('aria-pressed'),'true');await focused(row,'on return');
    }
    assert.deepEqual(writes,['/api/project-memory','/api/workspace']);
  }finally{await page.close();}
}
async function main(){
  const {run}=await import('../../tools/project-rehearsal.mjs'),base=resolve(__dirname,'../..'),failures=[];
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    for(const [width,group,position] of [[320,'review',24],[390,'wait',25]])
      await run({base},env=>check(env,browser,width,group,position,failures));
  }finally{await browser.close();}
  assert.deepEqual(failures,[]);
  console.log('PASS Today questions 24 and 25 retain the receipt, save one follow-up and restore visible project focus');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
