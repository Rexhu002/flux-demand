// Retained edition access in real loopback tabs. Temporary SQLite data only.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {existsSync,mkdirSync,readFileSync}=require('node:fs');
const {resolve,join}=require('node:path');
require('../../dist/project-docs.js');

async function verify({url,password,owner}){
  const dir=resolve(process.argv[2]||'outputs/qa/project-editions');
  mkdirSync(dir,{recursive:true});
  const workspace=()=>owner('/api/workspace'),original=(await workspace()).records.demands.find(r=>r.id===1002);
  const doc=original.projectDocs[0],base=url+'/?edition=v2#projects/1002/docs/plan',pinned=base+'/v1';
  async function change(fields){
    const {revision,access,records}=await workspace(),row=records.demands.find(r=>r.id===1002);
    await owner('/api/workspace',{revision,assignmentRevision:access.assignmentRevision,
      changes:[{c:'demands',k:'1002',v:{...row,...fields}}]});
  }
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser']
    .find(p=>p&&existsSync(p));
  const browser=await chromium.launch({executablePath,headless:true});
  try{
    const context=await browser.newContext({httpCredentials:{username:'owner',password},timezoneId:'Asia/Shanghai'});
    const errors=[],traffic=[],files=[];
    context.setDefaultTimeout(12000);
    const fresh=async()=>{
      const tab=await context.newPage();
      tab.on('pageerror',e=>errors.push(e.message));
      tab.on('download',d=>files.push(d));
      return tab;
    };
    const page=await fresh();
    await page.clock.install();
    const edition=p=>p.locator('[data-editions="1"]'),button=p=>edition(p).locator('[data-edition-download]');
    const body=p=>edition(p).locator('.vw-article');
    const denied=async(p,reason=/已不可见/)=>{
      await edition(p).getByText(reason).waitFor();
      assert.equal(await button(p).count(),0);
      assert.ok(!(await edition(p).innerText()).includes(doc.body));
    };
    let disabled=false,hold,afterBody;
    await context.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),q=u.searchParams;
      if(u.origin!==url)return route.abort();
      if(q.get('view')==='editions'){
        traffic.push(req.method()==='POST'?'pin':q.get('match')||q.get('revision')||'list');
        if(disabled&&q.has('match')){
          const response=await route.fetch();
          return route.fulfill({json:{...await response.json(),enabled:false,items:[]}});
        }
        if(hold&&q.has('match')){
          const h=hold;hold=null;
          const response=await route.fetch();h.start.resolve();
          await h.finish.promise;await route.fulfill({response});h.done.resolve();return;
        }
        if(afterBody&&q.has('revision')){
          const response=await route.fetch(),action=afterBody;
          afterBody=null;assert.ok((await response.text()).includes(doc.body));
          await action();return route.fulfill({response});
        }
      }
      return route.continue();
    });
    await page.goto(base);
    const switcher=page.locator('[data-open-editions]'),list=page.locator('[data-editions]');
    await switcher.waitFor();await page.clock.fastForward(61000);
    assert.deepEqual(traffic,[]);
    await switcher.click();
    const pin=list.locator('[data-pin-edition="1"]');
    await pin.waitFor();await page.clock.fastForward(61000);
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(traffic,['list'],'empty list does not poll');
    await pin.click();await list.getByText('当前版已固定',{exact:true}).waitFor();
    assert.deepEqual(traffic,['list','pin','list']);
    await switcher.click();await page.clock.fastForward(61000);
    assert.equal(await list.textContent(),'');assert.equal(traffic.length,3);
    await switcher.click();await list.getByText('当前版已固定',{exact:true}).waitFor();
    await page.locator('[data-vw=edit]').click();
    const draft=page.locator('.vw-editor textarea');await draft.fill('未提交的草稿');
    let docs=original.projectDocs;
    for(const body of ['第二版','第三版']){
      docs=ProjectDocs.put(docs,{...docs[0],body},new Date().toISOString());await change({projectDocs:docs});
    }
    await page.clock.fastForward(61000);
    assert.equal(await draft.inputValue(),'未提交的草稿');assert.equal(traffic.length,4);
    console.log('PASS explicit version pin, no idle or empty reads, editing survives another client updating the project');

    const reader=await fresh();await reader.goto(pinned);await button(reader).waitFor();
    assert.ok((await body(reader).innerText()).includes(doc.body));
    const file=reader.waitForEvent('download');
    await button(reader).click();
    assert.equal(readFileSync(await (await file).path(),'utf8'),'# '+doc.title+'\n\n'+doc.body);
    assert.deepEqual(traffic.slice(4),['1','plan.1','plan.1']);
    const hidden=value=>reader.evaluate(v=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:v});
      document.dispatchEvent(new Event('visibilitychange'));
    },value);
    const wait=hold={start:Promise.withResolvers(),finish:Promise.withResolvers(),done:Promise.withResolvers()};
    await button(reader).click();await wait.start.promise;
    await hidden(true);wait.finish.resolve();await wait.done.promise;
    await reader.clock.fastForward(61000);
    assert.equal(await body(reader).count(),0);assert.equal(files.length,1);assert.equal(traffic.length,8);
    await hidden(false);await button(reader).waitFor();
    disabled=true;await reader.clock.fastForward(61000);await denied(reader,/已停用版本留存/);
    assert.equal(traffic.filter(s=>s==='1').length,2,'a visible edition rechecks only its grant');
    await reader.screenshot({path:join(dir,'edition-disabled.png')});
    disabled=false;await edition(reader).getByRole('button',{name:'重试'}).click();await button(reader).waitFor();
    const slow=hold={start:Promise.withResolvers(),finish:Promise.withResolvers(),done:Promise.withResolvers()};
    await button(reader).click();await slow.start.promise;
    assert.ok(await button(reader).isDisabled());
    await reader.clock.fastForward(12500);await denied(reader,/暂时无法核对/);
    slow.finish.resolve();await slow.done.promise;
    await edition(reader).getByRole('button',{name:'重试'}).click();await button(reader).waitFor();
    assert.equal(files.length,1,'a late download response cannot export a timed-out edition');
    console.log('PASS authorized export uses exact v1, hiding cancels in-flight download, foreground rechecks, policy off clears content');

    const other=await fresh();await other.goto(pinned);await button(other).waitFor();
    const before=traffic.length;
    await other.evaluate(()=>{companyId='other-company';document.dispatchEvent(new Event('visibilitychange'));});
    assert.equal(await body(other).count(),0);assert.equal(traffic.length,before);
    await other.close();
    const active=await fresh();await active.goto(pinned);await button(active).waitFor();
    const stale=await fresh();
    await stale.addInitScript(()=>{
      window.rendered=false;
      new MutationObserver(()=>{if(document.querySelector('[data-edition-download]'))window.rendered=true;})
        .observe(document,{childList:true,subtree:true});
    });
    afterBody=()=>change({visibility:'private'});
    await stale.goto(pinned);await denied(stale);
    assert.equal(await stale.evaluate(()=>window.rendered),false);
    await button(reader).click();await denied(reader);
    await active.clock.fastForward(61000);await denied(active);
    assert.equal(files.length,1);
    assert.deepEqual(errors,[]);
    assert.equal(traffic.filter(s=>s==='pin').length,1);
    assert.equal(await draft.inputValue(),'未提交的草稿');
    console.log('PASS switch clears local content, real revocation blocks an old response, fresh download and visible retained edition');
  }finally{await browser.close();}
}
import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(verify)).catch(e=>{console.error(e);process.exitCode=1;});
