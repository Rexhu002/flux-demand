// After a changed analysis, the two explicit confirmations must land in the right project or weekly report.
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');

async function exercise(page,{url,client,snapshot,result,owner},mode){
  const state=()=>owner('/api/workspace');
  const journal=async()=>(await owner('/api/project-memory?id=1001')).items;
  const decision='本轮先不放量，保留当前策略。',action='等够三个完整日再看';
  const modal=page.locator('dialog.va-note[open]'),submit=modal.locator('[type=submit]');
  await page.goto(url+'/?edition=v2#projects/1001/experiments');
  await page.locator('[data-vb-slot]').getByText('28.4%').first().waitFor();
  await page.locator('[data-vb=record]').press('Enter');
  await modal.locator('[name=decision]').fill(decision);
  await modal.locator('[name=action]').fill(action);
  await modal.locator('.va-watch').waitFor();
  const corrected=await client.analysis(snapshot,{...result,analysisId:'verified',generatedAt:new Date().toISOString(),
    facts:[{...result.facts[0],values:{'arm-1':0,'arm-2':31.5}}],qualityChecks:[],limitations:[],inferences:[],recommendations:[]});
  await submit.press('Enter');
  await modal.locator('[role=alert]').getByText(/本题已有新结果/).waitFor();
  assert.equal((await journal()).length,0);
  await modal.locator('[data-va=retry]').press('Enter');
  await modal.getByRole('cell',{name:'31.5%',exact:true}).waitFor();
  await submit.press('Enter');
  await modal.getByText('已记入项目记忆').waitFor();
  const notes=await journal(),next=notes.find(n=>n.kind==='action');
  assert.equal(notes.length,2);
  assert.ok(notes.every(n=>n.analysisReceipt===corrected.id&&n.version===1));
  const before=await state();
  await modal.locator('[data-va='+mode+']').press('Enter');
  if(mode==='follow'){
    const form=page.locator('#feedback-form');
    assert.equal(await form.locator('[name=text]').inputValue(),action);
    assert.equal((await state()).records.feedback.length,0);
    await form.locator('[type=submit]').first().press('Enter');
    await form.waitFor({state:'hidden'});
    const feedback=(await state()).records.feedback;
    assert.equal(feedback.length,1);
    assert.deepEqual(feedback[0].sourceMemory,{id:next.id,version:1});
    assert.equal(feedback[0].demandId,1001);
    assert.equal(feedback[0].status,'待跟进');
    await page.locator('[data-vb-slot][aria-busy=true]').waitFor({state:'hidden'});
    assert.ok((await page.locator('.vb-provenance').first().textContent()).includes(corrected.id));
  }else{
    await modal.locator('.va-pick input').first().waitFor();
    assert.equal((await state()).revision,before.revision);
    await submit.press('Enter');
    await page.locator('#report-save-status').getByText(/已自动存入报告历史/).waitFor();
    await page.waitForURL(/#reports$/);
    const after=await state(),week=Object.values(after.records.demands.find(r=>r.id===1001).weeklyNotes)[0];
    assert.equal(week.judgment,decision);
    assert.equal(week.nextStep,action);
    assert.deepEqual(week.analysisLinks.map(n=>n.id).sort(),notes.map(n=>n.id).sort());
    assert.equal(await page.locator('#reader-demand').inputValue(),'1001');
  }
  // Sample after the delayed render as well as after a real keyboard step. Never focus a target in the test.
  await page.waitForTimeout(600);
  const inspect=()=>page.evaluate(()=>{
    const a=document.activeElement,r=a.getBoundingClientRect();
    const item=a.closest('#reader-section .reader-item[open]');
    return {control:a.tagName+(a.id?'#'+a.id:''),inProject:!!a.closest('#project-space'),
      inQuestion:!!a.closest('[data-vb-slot]'),inWeek:!!item?.querySelector('[data-copy-brief="1001"]'),
      visible:a!==document.body&&a!==document.documentElement&&!!r.width&&!!r.height&&a.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
      dialogs:document.querySelectorAll('dialog[open]').length};
  });
  const landing=await inspect(),previous=await page.evaluateHandle(()=>document.activeElement);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(200);
  const tab=await inspect();
  assert.equal((await journal()).length,2);
  const scoped=mode==='follow'?landing.inQuestion&&tab.inProject:landing.inWeek&&tab.inWeek;
  const advanced=await previous.evaluate(a=>a!==document.activeElement);
  await previous.dispose();
  assert.ok(landing.visible&&scoped&&!landing.dialogs&&advanced&&tab.visible&&!tab.dialogs,
    mode+' needs visible focus in the destination and on first Tab '+JSON.stringify({landing,tab}));
}
async function run(){
  const {rehearseProject}=await import('../../adapters/project/check.mjs');
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  const modes=process.argv.slice(2);
  try{
    for(const mode of modes.length?modes:['follow','week']){
      assert.ok(['follow','week'].includes(mode));
      for(const width of [320,1360]){
        await rehearseProject(async args=>{
          const errors=[];
          const page=await browser.newPage({httpCredentials:{username:'owner',password:args.password,origin:args.url},serviceWorkers:'block',
            viewport:{width,height:width===320?700:844},timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
          page.setDefaultTimeout(10000);
          page.on('pageerror',e=>errors.push(e.message));
          await page.route('**/*',r=>new URL(r.request().url()).origin===args.url?r.continue():r.abort());
          try{await exercise(page,args,mode);assert.deepEqual(errors,[]);}
          finally{await page.close();}
        });
        console.log('PASS keyboard destination',mode,width);
      }
    }
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
