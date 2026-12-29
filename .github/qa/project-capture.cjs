// Only the existing signed-in human page approves these localhost candidates.
const {chromium}=require('playwright-core');
const {existsSync,mkdirSync}=require('node:fs');
const {resolve,join}=require('node:path');
const assert=require('node:assert/strict');

async function verify({url,client,apps,owner,password}){
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const id='1001',inbox='/api/agent/v1/observations?demandId='+id;
  const out=resolve(process.argv[2]||'outputs/qa/project-bridge','capture');
  mkdirSync(out,{recursive:true});
  const draft=await client.prepareCapture(id,{demandId:id,type:'prd',notes:[
    '不发送本地讨论原文','假设：推荐卡省一步或能提升有效线索','下一步：直接调整排序'
  ].join('\n')});
  const sent=await client.submitCapture(id,draft);
  const resume=()=>projectClient({url,company:'default',token:apps.evidenceReader}).resume(id);
  assert.equal((await resume()).total,0);
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({executablePath,headless:true});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:850},
    locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const errors=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
  try{
    await page.goto(url+'/?edition=v2#projects/'+id);
    const open=page.locator('[data-va-inline] [data-kind=intake] [data-va=act]');
    await open.waitFor();
    assert.doesNotMatch(await page.locator('#project-space').innerText(),/直接调整排序|省一步/);
    await open.click();
    const dialog=page.locator('.vi-dialog[open]'),q=s=>dialog.locator(s);
    async function select(phrase,count){
      const choices=q('select[name=choice]');
      await choices.locator('option').nth(count-1).waitFor({state:'attached'});
      await choices.selectOption(await choices.locator('option').filter({hasText:phrase}).getAttribute('value'));
      assert.ok((await q('textarea').inputValue()).includes(phrase));
      assert.equal(await q('.vi-kind').textContent(),'待验证');
      assert.equal(await q('select[name=kind]').count(),0);
    }
    await select('省一步',4);
    for(const width of [1360,390]){
      await page.setViewportSize({width,height:850});
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await page.screenshot({path:join(out,'intake-'+width+'.png')});
    }
    const edited='先验证简化推荐卡路径对有效线索的影响';
    await q('textarea').fill(edited);
    const posted=slot=>page.waitForResponse(r=>r.url().includes('/observations/'+sent.items.find(s=>s.slot===slot).id+'/decision')&&r.request().method()==='POST');
    const decision=posted('hypothesis');
    await q('[type=submit]').click();assert.ok((await decision).ok());
    await q('select[name=choice] option').nth(3).waitFor({state:'detached'});
    await select('直接调整排序',3);
    const ignored=posted('next');
    await q('[data-vi=skip]').click();await q('[data-vi=ignore]').click();assert.ok((await ignored).ok());
    await q('select[name=choice] option').nth(2).waitFor({state:'detached'});
    await q('[data-vi=close]').first().click();
    await page.setViewportSize({width:1360,height:850});
    await page.goto(url+'/?edition=v2#projects/1001/memory');
    await page.reload();
    await page.locator('.vm-form').waitFor();
    await page.getByText(edited,{exact:true}).first().waitFor();
    assert.match(await page.locator('#project-space').innerText(),/AI 推断[\s\S]*收录时有调整/);
    await page.screenshot({path:join(out,'approved.png')});
    assert.deepEqual(errors,[]);
    await page.close();
    const receipt=await client.captureStatus(id,sent.ref);
    assert.deepEqual(receipt.items.map(n=>n.status),['accepted','ignored']);
    const shared=await resume();
    assert.equal(shared.total,1);assert.equal(shared.items[0].text,edited);
    assert.equal(shared.items[0].capture.tag,sent.tag);assert.equal(shared.items[0].generated,true);
    assert.equal(shared.items[0].category,'hypothesis');
    assert.doesNotMatch(JSON.stringify(shared),/直接调整排序|省一步|本地讨论原文/);
    assert.equal((await owner(inbox)).count,2);
    assert.equal((await owner('/api/workspace')).revision,1);
    console.log('PASS local PRD selection → human edit and ignore → closed browser → fresh, read-only agent sees one reviewed AI hypothesis');
  }catch(e){
    if(!page.isClosed())await page.screenshot({path:join(out,'failure.png')});
    throw e;
  }finally{await browser.close();}
}
module.exports=verify;
if(require.main===module)import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(verify))
  .catch(e=>{console.error(e);process.exitCode=1;});
