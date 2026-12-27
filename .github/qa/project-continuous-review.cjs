// From Today to the exact next receipt. Only the isolated fixture changes records.
'use strict';
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {mkdirSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const {parseArgs}=require('node:util');
const {values:args}=parseArgs({options:{ui:{type:'string'},out:{type:'string'},baseline:{type:'boolean'}}});
const base=args.ui?resolve(args.ui):resolve(__dirname,'../..');
const {chromium}=require(require.resolve('playwright-core',{paths:[join(base,'.github','qa')]}));
const load=file=>import(pathToFileURL(join(base,file)));

async function visit(browser,{url,password},width,label,check){
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    timezoneId:'Asia/Shanghai',reducedMotion:'reduce',viewport:{width,height:width===320?580:844}});
  page.setDefaultTimeout(8000);
  const failures=[],reads=[];
  page.on('pageerror',e=>failures.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===url&&['GET','HEAD'].includes(req.method()))return r.continue();
    failures.push('unexpected request');return r.abort();
  });
  page.on('response',r=>{
    const {pathname,searchParams:p}=new URL(r.url());
    if(pathname.endsWith('/analysis-results'))
      reads.push({view:p.get('view'),id:p.get('demandId'),receipt:p.get('receipt'),status:r.status()});
  });
  const q=s=>page.locator(s),ready=q('[data-vt][aria-busy=false] .vt-range'),button=k=>q('[data-vt-act="'+k+'"]');
  const slot=q('[data-vb-slot]'),back=slot.locator('[data-vb=back-today]'),next=slot.locator('[data-vb=next-review]');
  const row=id=>q('[data-vt-row="'+id+'"]'),primary=id=>row(id).locator('.vt-primary');
  const shot=async name=>{if(args.out)await page.screenshot({path:join(args.out,label+'-'+name+'.png'),animations:'disabled'});};
  async function focused(target){
    assert.ok(await target.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const f=document.activeElement,r=f.getBoundingClientRect();
      return el.contains(f)&&r.width>0&&r.height>0&&f.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
        &&document.documentElement.scrollWidth<=innerWidth+1;
    }),label+' focus is lost, hidden or page overflows');
  }
  async function confirm(topic){
    await slot.locator('.vb-provenance').filter({hasText:topic.receipt}).first().waitFor();
    await back.waitFor();
    assert.ok(page.url().endsWith('/'+topic.demandId+'/experiments/q-'+topic.key));
    assert.ok(!page.url().includes(topic.receipt));
    await focused(slot);
  }
  async function stop(){
    assert.ok(!await next.isVisible()||await next.isDisabled(),label+' should not continue');
  }
  async function advance(){
    assert.ok(await next.isVisible()&&await next.isEnabled(),label+' missing next review');
    for(let i=0;i<8&&!await next.evaluate(el=>el===document.activeElement);i++)await page.keyboard.press('Tab');
    await focused(next);
    await page.keyboard.press('Enter');
  }
  async function returnTo(id,group){
    await back.press('Enter');await ready.waitFor();await row(id).locator(':focus').waitFor();
    assert.equal(await button('tab-'+group).getAttribute('aria-pressed'),'true');
    await focused(row(id));
  }
  try{
    await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='125%');
    assert.equal(await page.evaluate(()=>innerWidth),width);
    await check({page,q,ready,button,slot,next,primary,row,reads,shot,confirm,advance,stop,returnTo});
    assert.deepEqual(failures,[]);
    console.log('PASS',label);
  }catch(e){
    await shot('fail').catch(()=>{});
    console.error('FAIL',label);throw e;
  }finally{await page.close();}
}

async function acrossProjects(browser,env,width,full){
  await visit(browser,env,width,'review-'+width,async({q,ready,button,primary,confirm,advance,stop,returnTo,reads,shot})=>{
    const tab=button('tab-review'),ids=()=>q('[data-vt-row]').evaluateAll(nodes=>nodes.map(el=>el.dataset.vtRow));
    if(full)for(let i=0;i<2;i++){await button('more').press('Enter');await ready.waitFor();}
    await tab.press('Enter');
    const coverage=await ready.innerText(),total=Number(await tab.locator('b').innerText());
    if(full)assert.equal(total,9);else assert.match(coverage,/尚有\s*13\s*项待查/);
    const projects=await ids();
    const secondTitle=await q('[data-vt-row] .vt-title').nth(1).innerText();
    assert.equal(projects.length,4);
    if(total>4){
      await button('next').press('Enter');projects.push(...await ids());
      await button('prev').press('Enter');
    }
    // Fifth review is on page two. A partially checked range ends at its own last receipt.
    const sequence=projects.slice(0,full?5:total),topics=[];
    for(const id of sequence){
      const items=(await env.list(id)).flatMap(p=>p.items).filter(t=>t.kind==='review');
      assert.equal(items.length,1);topics.push(items[0]);
    }
    assert.equal(new Set(sequence).size,full?5:total);
    reads.length=0;
    let returns=0,actions=0;
    const start=performance.now();
    for(const [i,id] of sequence.entries()){
      if(i===0||args.baseline){
        if(i){await returnTo(sequence[i-1],'review');returns++;actions++;}
        if(i===4){await button('next').press('Enter');actions++;}
        await primary(id).press('Enter');actions++;
      }else{await advance();actions++;}
      await confirm(topics[i]);
      if(!args.baseline){
        const text=(await q('[data-review-navigator]').innerText()).replace(/\s/g,'');
        assert.ok(text.includes('待复核'+(i+1)+'/'+total),'review progress out of sync');
      }
      if(i===1){
        const projectVisible=await q('body').evaluate((body,labels)=>{
          const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
          for(let node;node=walker.nextNode();){
            if(!labels.some(s=>node.nodeValue.includes(s)))continue;
            const range=document.createRange();range.selectNodeContents(node);
            if([...range.getClientRects()].some(r=>r.width&&r.height&&node.parentElement.contains(
              document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))))return true;
          }
          return false;
        },[secondTitle,'AD-'+id]);
        if(!args.baseline)assert.equal(projectVisible,true,'current project is not visible');
        console.log('After the first transition, current project title or code on screen:',projectVisible);
        await shot('detail');
      }
    }
    if(!args.baseline){
      if(!full)await stop();
      assert.deepEqual(reads,topics.map(t=>({view:'questions',id:t.demandId,receipt:t.receipt,status:200})));
    }
    assert.equal(returns,args.baseline?sequence.length-1:0);
    const indexReads=reads.filter(r=>r.view==='attention').length,elapsed=Math.round(performance.now()-start);
    await returnTo(sequence.at(-1),'review');actions++;
    assert.equal(await ready.innerText(),coverage);
    assert.equal(Number(await tab.locator('b').innerText()),total);
    assert.ok((await ids()).includes(sequence.at(-1)));
    if(sequence.length>4)assert.match(await q('.vt-page-num').innerText(),/^2\s*\//);
    await shot('return');
    console.log({width,total,projects:sequence.length,returns,activations:actions,indexReads,elapsed});
  });
}

async function fromMiddle(browser,env){
  await visit(browser,env,390,'start-in-middle',async({q,button,primary,reads,confirm,advance,stop,returnTo})=>{
    await button('tab-review').press('Enter');
    const fourth=await q('[data-vt-row]').last().getAttribute('data-vt-row');
    await button('next').press('Enter');
    const fifth=await q('[data-vt-row]').first().getAttribute('data-vt-row');
    await button('prev').press('Enter');
    const topics=await Promise.all([fourth,fifth].map(async id=>(await env.list(id)).flatMap(p=>p.items).find(t=>t.kind==='review')));
    reads.length=0;
    await primary(fourth).press('Enter');await confirm(topics[0]);
    assert.match(await q('[data-review-navigator]').innerText(),/4\s*\/\s*5/);
    await advance();await confirm(topics[1]);await stop();
    assert.match(await q('[data-review-navigator]').innerText(),/5\s*\/\s*5/);
    assert.deepEqual(reads.map(r=>r.receipt),topics.map(t=>t.receipt));
    await returnTo(fifth,'review');
    assert.match(await q('.vt-page-num').innerText(),/^2\s*\//);
  });
}

async function delayed(browser,env){
  await visit(browser,env,390,'late-next',async({page,q,button,primary,slot,next,confirm,stop})=>{
    await button('tab-review').press('Enter');
    const ids=await q('[data-vt-row]').evaluateAll(nodes=>nodes.map(el=>el.dataset.vtRow));
    const [first,second]=await Promise.all(ids.slice(0,2).map(async id=>(await env.list(id)).flatMap(p=>p.items).find(t=>t.kind==='review')));
    await primary(ids[0]).press('Enter');await confirm(first);
    let release;
    const held=new Promise(done=>release=done),requested=[];
    const selected=u=>u.pathname.endsWith('/analysis-results')&&u.searchParams.has('receipt');
    await page.route(selected,async r=>{
      requested.push(new URL(r.request().url()).searchParams.get('receipt'));
      await held;await r.fallback();
    });
    try{
      const waiting=page.waitForRequest(r=>selected(new URL(r.url())));
      // Two activations in the same frame may only start one read.
      await next.evaluate(el=>{el.click();el.click();});
      await waiting;await q('[data-vb-slot][aria-busy=true]').waitFor();
      assert.deepEqual(requested,[second.receipt]);
      assert.ok(page.url().endsWith('/'+second.demandId+'/experiments/q-'+second.key));
      await q('#project-space .v-tabs a[aria-label="项目记忆"]').press('Enter');
      await page.waitForURL(/#projects\/\d+\/memory$/);
    }finally{release();}
    await page.goBack();
    await page.waitForURL(u=>u.hash.endsWith('/'+second.demandId+'/experiments/q-'+second.key));
    await slot.locator('.vb-provenance').first().waitFor();
    await stop();
  });
}

async function newDay(browser,env){
  await visit(browser,env,390,'changed-day',async({page,button,primary,next,reads,confirm})=>{
    await button('tab-review').press('Enter');await primary('2304').press('Enter');
    await confirm((await env.list('2304')).flatMap(p=>p.items).find(t=>t.kind==='review'));
    const origin=page.url();
    assert.ok(await next.isEnabled());
    reads.length=0;
    await page.clock.setFixedTime(new Date(Date.now()+86400000));
    await next.evaluate(el=>el.click());
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.ok(page.url()===origin||page.url().endsWith('#projects'));
    assert.equal(reads.filter(r=>r.receipt).length,0);
  });
}

async function boundary(browser,env){
  await visit(browser,env,390,'wait-and-revocation',async({button,primary,slot,reads,confirm,advance,stop,returnTo,shot})=>{
    const topics=(await env.list('2304')).flatMap(p=>p.items);
    await button('tab-wait').press('Enter');await primary('2304').press('Enter');
    await confirm(topics.find(t=>t.kind==='wait'));await stop();
    await returnTo('2304','wait');
    await button('tab-review').press('Enter');await primary('2304').press('Enter');
    await confirm(topics.find(t=>t.kind==='review'));
    reads.length=0;
    await env.action('off');
    await advance();
    await slot.locator('[role=status]').waitFor();await slot.and(slot.page().locator(':not([aria-busy=true])')).waitFor();
    assert.equal(reads.length,1);assert.ok(reads[0].receipt&&[403,404,409].includes(reads[0].status));
    assert.equal(await slot.locator('[data-vb=record],.vb-provenance').count(),0);
    await stop();await shot('revoked');
  });
}
async function sameProject(browser){
  const {rehearseProject}=await load('adapters/project/check.mjs');
  await rehearseProject(async env=>{
    const {client,owner,snapshot,result}=env;
    const extra={...result,analysisId:'mock-fresh',generatedAt:new Date().toISOString(),question:{id:'extra',label:'素材覆盖'}};
    await client.analysis(snapshot,extra);
    const route='/api/agent/v1/analysis-results?company=default&view=attention&ids=1001';
    const {items}=await owner(route);
    assert.deepEqual(items.map(t=>t.kind),['review','review']);
    for(const stale of [false,true])await visit(browser,env,390,stale?'old-receipt':'same-project',
      async({button,primary,slot,row,reads,confirm,advance,stop,returnTo,shot})=>{
        await button('tab-review').press('Enter');await primary('1001').press('Enter');
        await confirm(items[0]);reads.length=0;
        if(stale){
          const prior=items[1].question.id==='extra'?extra:result;
          await client.analysis(snapshot,{...prior,analysisId:'next-updated',generatedAt:new Date().toISOString(),qualityChecks:[]});
        }
        await advance();
        if(stale){
          await slot.locator('[role=status]').waitFor();
          await slot.and(slot.page().locator(':not([aria-busy=true])')).waitFor();
          assert.equal(await slot.locator('[data-vb=record],.vb-provenance').count(),0);
          await shot('stale');
        }else await confirm(items[1]);
        await stop();
        assert.deepEqual(reads,[{view:'questions',id:'1001',receipt:items[1].receipt,status:stale?409:200}]);
        if(!stale){
          await returnTo('1001','review');
          assert.ok((await row('1001').locator(':focus').getAttribute('href'))?.endsWith('/q-'+items[1].key));
        }
        assert.equal((await owner('/api/workspace')).revision,1);
      });
  });
}
async function main(){
  if(args.out)mkdirSync(args.out,{recursive:true});
  const {run}=await load('tools/project-rehearsal.mjs');
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    console.log('Node',process.version,'Chrome',browser.version(),args.baseline?'manual':'continuous');
    const results=await Promise.allSettled([
      run({base,scale:true},async env=>{
        await env.action('more');
        for(const [width,full] of [[1360,true],[320,true],[390,false]])await acrossProjects(browser,env,width,full);
        if(!args.baseline){
          await fromMiddle(browser,env);
          await delayed(browser,env);await newDay(browser,env);await boundary(browser,env);
        }
        assert.equal((await env.request('/api/workspace')).revision,1);
      }),
      ...(args.baseline?[]:[sameProject(browser)])
    ]);
    for(const r of results)if(r.status==='rejected'){console.error(r.reason);process.exitCode=1;}
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
