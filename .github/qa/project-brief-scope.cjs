'use strict';
// Run against a fresh localhost demo. No real account, connector or system clipboard.
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {existsSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {chromium}=require('playwright-core');

async function cases(browser,origin,password){
  const failures=[];
  async function test(name,run){
    const page=await browser.newPage({httpCredentials:{username:'owner',password},serviceWorkers:'block',
      viewport:{width:1360,height:880},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
    page.setDefaultTimeout(6000);
    const errors=[],q=s=>page.locator(s),button=k=>q('[data-vb="'+k+'"]'),box=id=>q('[data-vb-id="'+id+'"]');
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.addInitScript(()=>{
      window.copies=[];
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copies.push(text);}}});
    });
    const ready=()=>page.waitForFunction(()=>{
      const status=document.querySelector('[data-vb-status]')?.textContent;
      return status&&!status.startsWith('正在');
    });
    async function open(ids){
      assert.equal(await page.evaluate(ids=>ProjectBrief.openSelection(ids,'day'),ids),true);
      await ready();
      await selected(ids.length,ids);
    }
    async function selected(total,visible){
      const summary=await q('[data-vb-summary]').innerText();
      assert.equal(Number(summary.match(/已选\s*(\d+)\s*项/)?.[1]||0),total,summary);
      const ids=await q('[data-vb-id]:checked').evaluateAll(els=>els.map(el=>Number(el.dataset.vbId)));
      assert.deepEqual(ids.sort(),[...visible].sort());
    }
    async function preview(ids){
      await button('copy').click();
      const text=await q('.vb-review:not([hidden]) pre').innerText();
      assert.deepEqual(titles(text),[...ids].sort());
      return text;
    }
    async function blocked(){
      if(await button('copy').isVisible()&&await button('copy').isEnabled()){
        await button('copy').click();await ready();
      }
      assert.equal(await q('.vb-review:not([hidden]) pre').count(),0);
      assert.deepEqual(await page.evaluate(()=>window.copies),[]);
    }
    // The hash stays on the open draft. A full page reload would hide stale visit state.
    async function update(change){
      await page.evaluate(change);
      await page.evaluate(()=>ProjectSpace.render());
      await ready();
    }
    try{
      await page.goto(origin+'/?edition=v2&demo=hive#projects');
      await q('[data-vt][aria-busy=false]').waitFor();
      await page.evaluate(()=>{
        if(!demoMode)throw Error('Expected a local demo');
        for(const row of rows)row.title='QA-SCOPE-'+row.id;
      });
      await run({page,q,button,box,open,preview,blocked,ready,selected,update});
      assert.deepEqual(errors,[]);
      console.log('PASS',name);
    }catch(e){
      failures.push(name);
      console.error('FAIL',name,e.message,errors);
    }finally{await page.close();}
  }
  const titles=text=>[...text.matchAll(/QA-SCOPE-(\d+)/g)].map(m=>Number(m[1])).sort();

  await test('role change removes only unavailable selections',async({open,update,selected,preview,q})=>{
    await open([1001,1003,1004,1009]);
    await preview([1001,1003,1004,1009]);
    await update(()=>{
      workspaceState.access.managementRole='qa-visitor';
      rows.splice(rows.findIndex(r=>r.id===1001),1);
      rows.find(r=>r.id===1003).visibility='private';
      rows.find(r=>r.id===1004).archived=true;
    });
    assert.equal(await q('.vb-review pre').count(),0);
    await selected(1,[1009]);
    await preview([1009]);
  });

  await test('last selection lost after opening the daily draft',async({page,q,ready,selected,blocked,update})=>{
    await q('[data-vt-act=tab-review]').click();
    await q('[data-vt-act=day]').click();
    await ready();await selected(1,[1001]);
    await update(()=>{
      workspaceState.access.managementRole='qa-visitor';
      rows.splice(rows.findIndex(r=>r.id===1001),1);
    });
    await blocked();
    // Re-rendering again must not silently opt the user into the default page.
    await page.evaluate(()=>ProjectSpace.render());await ready();
    await blocked();await selected(0,[]);
  });

  await test('project ends between preview and confirmation on the full list',async({page,q,open,button,preview,blocked,ready,selected})=>{
    await open([1001]);
    await q('[aria-label=简报项目范围]').selectOption('all');await ready();
    await button('brief').click();await ready();
    await preview([1001]);
    // In this format a blank selection ordinarily copies the page without a preview.
    await page.evaluate(()=>{rows.find(r=>r.id===1001).state='已结束';});
    await button('confirm').click();await ready();
    assert.equal(await q('.vb-review pre').count(),0);
    await blocked();await selected(0,[]);
  });

  await test('valid checks survive pagination, filtering and reconfirmation',async({page,q,box,open,button,ready,update,selected,preview})=>{
    await page.evaluate(()=>{
      const base=rows.find(r=>r.id===1009);
      for(let id=2301;id<=2313;id++)rows.push({...structuredClone(base),id,title:'QA-SCOPE-'+id});
    });
    await open([1001]);
    const filter=q('[aria-label=简报项目范围]');
    await filter.selectOption('all');await ready();
    await button('clear').click();await ready();
    const first=async()=>Number(await q('[data-vb-id]').first().getAttribute('data-vb-id'));
    const a=await first();await box(a).check();
    await button('next').click();await ready();
    const b=await first();assert.notEqual(a,b);await box(b).check();
    await update(()=>{workspaceState.access.managementRole='qa-visitor';});
    await selected(2,[b]);
    await button('prev').click();await ready();await selected(2,[a]);
    await filter.selectOption('picked');await ready();await selected(2,[a,b]);
    const text=await preview([a,b]);
    await button('confirm').click();await page.waitForFunction(()=>window.copies.length);
    assert.deepEqual(await page.evaluate(()=>window.copies),[text]);
  });

  await test('temporary read failure is not a permission change',async({open,update,selected,q,button,preview})=>{
    await open([1001,1003]);
    await update(()=>{
      const read=FlowMemoryStore.brief;
      FlowMemoryStore.brief=async(...args)=>(await read(...args)).filter(m=>m.demand!==1001);
    });
    await selected(2,[1001,1003]);await preview([1003]);
    assert.ok(await q('[data-vb-skip]').isVisible());
    assert.ok(await button('confirm').isDisabled());
  });

  await test('a slow draft return respects keyboard focus on the weekly format',async({page,q,button,ready})=>{
    await q('[data-vt-act=day]').click();await ready();
    await q('.vb-name[href="#projects/1009"]').press('Enter');
    await q('.vb-board').waitFor({state:'detached'});
    assert.equal(new URL(page.url()).hash,'#projects/1009');
    await page.evaluate(()=>{
      const read=FlowMemoryStore.brief;
      const held=new Promise(resolve=>{window.releaseBrief=resolve;});
      FlowMemoryStore.brief=async(...args)=>{
        await held;
        return read(...args);
      };
    });
    await page.goBack();await button('day').waitFor();
    await button('day').press('Tab');
    assert.ok(await button('copy').isDisabled());
    assert.ok(await button('week').evaluate(el=>el===document.activeElement));
    await page.evaluate(()=>window.releaseBrief());await ready();
    assert.ok(await button('week').evaluate(el=>el===document.activeElement),'late return moved focus off the weekly format');
    await page.keyboard.press('Enter');await ready();
    assert.equal(await button('week').getAttribute('aria-pressed'),'true');
  });

  await test('return to the measurement link when the recap has the same href',async({page,open,q,ready})=>{
    await open([1001]);
    const href='#projects/1001/experiments/q-quality',link='a[href="'+href+'"]';
    const measurement=q('.vb-measurement '+link);
    assert.equal(await q('.vb-recap '+link).count(),1);
    await measurement.press('Enter');
    await page.waitForFunction(hash=>location.hash===hash,href);
    // A new hash alone does not establish that the detail view opened.
    await q('[data-vb-question="quality"][aria-pressed=true]').waitFor();
    await page.goBack();await measurement.waitFor();await ready();
    assert.ok(await measurement.evaluate(el=>el===document.activeElement),'focus did not return to the measurement link');
  });

  for(const kind of ['restricted','publicReadOnly','preferenceOwner']){
    await test('discard previous selection on '+kind,async({open,preview,page,q,ready,selected})=>{
      await open([1001]);await preview([1001]);
      await page.evaluate(kind=>{
        window.originalAccess=workspaceState.access;
        workspaceState.access={...workspaceState.access,[kind]:kind==='preferenceOwner'?'qa-other':true};
        ProjectSpace.render();
      },kind);
      assert.equal(await q('.vb-review pre').count(),0);
      if(kind==='preferenceOwner'){await ready();await selected(0,[]);}
      else assert.equal(await q('.vb-board').count(),0);
      await page.evaluate(()=>{workspaceState.access=window.originalAccess;ProjectSpace.render();});
      await ready();await selected(0,[]);
    });
  }

  await test('late preview and confirmation cannot outlive the role',async({page,open,preview,button})=>{
    const stale=[];
    for(const action of ['copy','confirm']){
      await open([1001]);
      if(action==='confirm')await preview([1001]);
      await page.evaluate(()=>{
        const read=FlowMemoryStore.brief;
        FlowMemoryStore.brief=async function(list,signal){
          FlowMemoryStore.brief=read;
          const answer=await read.call(this,list,signal);
          await new Promise(resolve=>{window.releaseBrief=resolve;});
          return answer;
        };
      });
      await button(action).click();
      await page.waitForFunction(()=>typeof window.releaseBrief==='function');
      // No navigation, re-render, project replacement or identity change.
      const result=await page.evaluate(async()=>{
        const before=workspaceState.access.managementRole;
        workspaceState.access.managementRole=before==='qa-visitor'?'qa-editor':'qa-visitor';
        window.releaseBrief();delete window.releaseBrief;
        await new Promise(requestAnimationFrame);
        return {review:!!document.querySelector('.vb-review pre, [data-vb=confirm]:enabled, [data-vb-status] textarea'),
          copies:window.copies.length};
      });
      if(result.review||result.copies)stale.push({action,...result});
    }
    assert.deepEqual(stale,[]);
  });

  await test('403 invalidates the draft and its selection controls',async({open,preview,button,page,q})=>{
    await open([1001,1003]);await preview([1001,1003]);
    await page.evaluate(()=>{
      FlowMemoryStore.brief=async list=>{
        window.denied=list.map(row=>row.id);
        throw Object.assign(Error('Forbidden'),{status:403});
      };
    });
    await button('confirm').click();
    await page.waitForFunction(()=>window.denied);
    assert.deepEqual(await page.evaluate(()=>window.denied.sort()),[1001,1003]);
    assert.deepEqual(await page.evaluate(()=>window.copies),[]);
    assert.equal(await q('.vb-review pre, [data-vb-status] textarea, [data-vb-id]:checked').count(),0);
    const controls=await q('[data-vb=copy]:enabled:visible, [data-vb=confirm]:enabled:visible, [data-vb=clear]:enabled:visible,'+
      ' [data-vb-all]:enabled:visible, .vb-board select:enabled:visible option[value=picked]:enabled')
      .evaluateAll(els=>els.map(el=>el.dataset.vb||el.value));
    const totals=(await q('[data-vb-summary]:visible').allTextContents()).join(' ').match(/\b[12]\b/g)||[];
    assert.deepEqual({controls,totals},{controls:[],totals:[]});
  });
  assert.deepEqual(failures,[]);
}

async function main(){
  const dir=mkdtempSync(join(tmpdir(),'project-brief-scope-')),password=randomUUID();
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),
    env:{HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,FLOWDESK_OWNER_PASSWORD:password}});
  let browser;
  try{
    const [ready]=await once(app.stdout,'data',{signal:AbortSignal.timeout(10000)});
    const origin='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0];
    const executablePath=[process.env.CHROME_BIN,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(path=>path&&existsSync(path));
    browser=await chromium.launch({executablePath,headless:true});
    await cases(browser,origin,password);
  }finally{
    await browser?.close();
    if(app.exitCode===null){
      const stopped=once(app,'exit',{signal:AbortSignal.timeout(5000)}).catch(()=>app.kill('SIGKILL'));
      app.kill('SIGTERM');await stopped;
    }
    rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
