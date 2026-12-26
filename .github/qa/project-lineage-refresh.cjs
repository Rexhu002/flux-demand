// Isolated rehearsal. Revoke an ancestor while its old response is in transit,
// after backgrounding a document, and without ever changing the active tab.
const {chromium}=require('playwright-core');
const {existsSync}=require('node:fs');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
async function verify({url,owner,password}){
  const memory=(id,view,body)=>owner('/api/project-memory?id='+id+(view?'&view='+view:''),body);
  const version=async id=>(await memory(id,'versions')).version;
  const child=await version(1002),text='仅限上期的验证结论';
  const note=(await memory(1001,'',{op:'add',eventId:randomUUID(),demandVersion:await version(1001),kind:'decision',text})).item;
  async function visibility(visibility,id=1001){
    const {revision,access,records}=await owner('/api/workspace');
    const row=records.demands.find(d=>d.id===id);
    await owner('/api/workspace',{revision,assignmentRevision:access.assignmentRevision,
      changes:[{c:'demands',k:String(id),v:{...row,visibility}}]});
  }
  async function cite(){
    const base={demandVersion:child,parentVersion:await version(1001)};
    const {edge}=await memory(1002,'lineage',{...base,op:'link',parent:'1001'});
    await memory(1002,'citations',{...base,op:'cite',edge,thread:note.id,version:1,doc:'plan',edition:1});
  }
  await cite();
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser']
    .find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password}});
  try{
    const base=url+'/?edition=v2#projects/1002/',errors=[],batches=[];
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.clock.install();
    let hold='lineage';
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url()),view=u.searchParams.get('view');
      if(u.origin!==url)return route.abort();
      if(view==='signals'&&u.searchParams.get('ids')?.split(',').includes('1001'))batches.push(u.searchParams.get('ids'));
      if(hold&&view===hold){
        hold=false;
        const previous=await route.fetch();
        assert.ok((await previous.text()).includes(text));
        await visibility('private');
        await route.fulfill({response:previous});
      }else await route.continue();
    });
    await page.addInitScript(secret=>{
      window.leaks=[];
      new MutationObserver(()=>{
        if([...document.querySelectorAll('[data-lineage],[data-project-citations],[data-handover]')].some(e=>e.textContent.includes(secret)))
          window.leaks.push('rendered');
      }).observe(document,{subtree:true,childList:true});
    },text);
    const source=page.locator('[data-project-citations] [data-citation]');
    const chain=page.locator('[data-lineage]');
    await page.goto(base+'follow');
    await page.waitForLoadState('networkidle');
    assert.equal(hold,false);
    assert.deepEqual(await page.evaluate(()=>window.leaks),[]);
    assert.equal(await source.count(),0);
    assert.equal(batches.length,1);
    assert.deepEqual(batches[0].split(',').sort(),['1001','1002']);
    console.log('PASS one shared visibility read for the graph and both citation lists, no obsolete response rendered');
    await visibility('workspace');await cite();
    hold='handover';
    await page.goto(base+'docs/new');
    await page.getByText('暂时无法核对上期经验。',{exact:false}).first().waitFor();
    assert.equal(hold,false);
    assert.deepEqual(await page.evaluate(()=>window.leaks),[]);
    console.log('PASS a handover received after revocation never appears in the plan editor');
    await visibility('workspace');await cite();
    await page.goto(base+'docs/plan');await page.reload();
    await source.getByText(text,{exact:true}).waitFor();
    const resume=hidden=>page.evaluate(value=>{
      Object.defineProperty(document,'hidden',{configurable:true,value});
      document.dispatchEvent(new Event('visibilitychange'));
    },hidden);
    await resume(true);
    assert.equal(await source.count(),0);
    await visibility('private');
    const loaded=page.waitForResponse(r=>new URL(r.url()).searchParams.get('view')==='citations');
    await resume(false);await loaded;
    assert.equal(await source.count(),0);
    console.log('PASS a background document clears its source immediately and rechecks on return');
    await visibility('workspace');await cite();
    await page.goto(base+'follow');await page.reload();
    await source.getByText(text,{exact:true}).waitFor();
    await chain.getByRole('button',{name:'引用到文档'}).click();
    await chain.locator('[data-cite-note]').waitFor();
    await visibility('private');
    await page.clock.fastForward(61000);
    await chain.getByText(/还没有关联上期/).waitFor();
    await source.waitFor({state:'detached'});
    assert.doesNotMatch(await chain.innerText(),/仅限上期的验证结论|推荐卡排序/);
    assert.equal(await chain.locator('[data-cite-note]').count(),0);
    console.log('PASS a visible project clears stale links, citation receipts and the pending selection');
    await visibility('workspace');await cite();
    await page.goto(url+'/?edition=v2#projects/1001/follow');await page.reload();
    await chain.locator('[data-used-list] [data-citation]').waitFor();
    const impact=()=>page.evaluate(async thread=>{
      try{
        const data=await ProjectLineage.checkedImpact(rows.find(p=>p.id===1001),{thread,version:1});
        return data.items.length;
      }catch(e){return e.message;}
    },note.id);
    assert.equal(await impact(),1);
    const outgoing=()=>page.evaluate(async()=>{
      try{
        const data=await ProjectLineage.checkedCitations(rows.find(p=>p.id===1001),{direction:'out',page:1});
        return data.items.length;
      }catch(e){return e.message;}
    });
    assert.equal(await outgoing(),1);
    await page.route('**/api/project-memory?*',async route=>{
      const params=new URL(route.request().url()).searchParams;
      if(params.get('view')!=='citations'||params.get('direction')!=='out')return route.fallback();
      const response=await route.fetch();
      await visibility('private',1002);
      await route.fulfill({response});
    });
    assert.match(await outgoing(),/权限已变化/);
    assert.equal(await impact(),0);
    await page.route('**/api/project-memory?*',async route=>{
      if(new URL(route.request().url()).searchParams.get('view')!=='impact')return route.fallback();
      const response=await route.fetch();
      await visibility('private',1001);
      await route.fulfill({response});
    });
    assert.match(await impact(),/权限已变化/);
    console.log('PASS a local-only impact response is also discarded if access changed in flight');
    assert.deepEqual(errors,[]);
    console.log('PASS independent impact checks also reauthorize every downstream project before returning a citation');
  }finally{await browser.close();}
}
import(pathToFileURL(resolve('adapters/project/check.mjs')).href).then(m=>m.rehearseProject(verify))
  .catch(e=>{console.error(e);process.exitCode=1;});
