'use strict';
// Local project rehearsal. The fixture's display ranks 24/25 are q5/q8, NOT titles ending in 24/25.
const assert=require('node:assert/strict');
const {resolve,join}=require('node:path');
const {mkdirSync,writeFileSync}=require('node:fs');

async function check({url,password,action,request,list,select},browser,width,format,mode,out){
  const name=width+'-'+format+'-'+mode,errors=[],projected=[],writes=[];
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    viewport:{width,height:width===320?670:850},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
  const q=s=>page.locator(s),btn=key=>q('[data-vb="'+key+'"]'),row=q('[data-vb-row="2304"]');
  const preview=q('.vb-review:not([hidden]) pre'),status=q('[data-vb-status]'),clip=()=>page.evaluate(()=>window.copies);
  const enter=async el=>{await el.scrollIntoViewIfNeeded();await el.press('Enter');};
  const shot=async tag=>{
    const screen=await page.evaluate(async()=>{
      await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      return [innerWidth,...[document.documentElement,...document.querySelectorAll('.vb-board,.vb-row,.vb-review,pre')]
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName)];
    });
    if(out)await page.screenshot({path:join(out,name+'-'+tag+'.png'),animations:'disabled'});
    assert.deepEqual(screen,[width],name+' unexpected viewport or overflow');
  };
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async x=>window.copies.push(x)}});
  });
  let fault=mode==='legacy'?422:mode==='retry'?503:0;
  await page.route('**/*',async route=>{
    const r=route.request(),u=new URL(r.url()),p=u.searchParams;
    if(u.origin!==url){errors.push('unexpected origin');return route.abort();}
    if(!['GET','HEAD'].includes(r.method())){writes.push(u.pathname);return route.abort();}
    if(u.pathname.endsWith('/analysis-results')&&p.has('demandId')){
      if(p.get('view')!=='questions'||p.get('projection')!=='brief'||p.get('demandId')!=='2304'){
        errors.push('unexpected private question read');return route.abort();
      }
      projected.push(Number(p.get('page')||1));
      if(fault)return route.fulfill({status:fault,json:{error:'synthetic test failure'}});
    }
    return route.continue().catch(()=>{});
  });
  try{
    await action('more');
    const revision=(await request('/api/workspace')).revision;
    const signals=(await list('2304')).flatMap(p=>p.items);
    const topics=await Promise.all(['review','wait'].map(k=>request(select(signals.find(t=>t.kind===k)))));
    assert.deepEqual(topics.map(x=>[x.selection.position,x.selection.total,x.items[0].question.id]),[[24,25,'q5'],[25,25,'q8']]);
    const t0=performance.now();
    await page.goto(url+'/?edition=v2#projects');
    await q('[data-vt][aria-busy=false] .vt-range').waitFor();
    if(width===320)await page.addStyleTag({content:':root{font-size:20px!important}'});
    await enter(q('[data-vt-act=tab-review]'));await q('[data-vt-row="2304"] .vt-primary').waitFor();
    await enter(q('[data-vt-act=day]'));await row.waitFor();
    if(format==='week'){await enter(btn('week'));await row.waitFor();}
    await q('[data-vb-id="2304"]:checked').waitFor();
    assert.match(await q('[data-vb-summary]').innerText(),/已选\s*1\s*项/);
    assert.equal(await row.locator('.vb-measurement').count(),4);
    const timings={startToDraft:Math.round(performance.now()-t0)};
    const draft=async()=>{
      await enter(btn('copy'));await preview.waitFor();
      const text=await preview.innerText();
      assert.ok(text.includes(format==='day'?'日会草稿':'周报草稿'));
      assert.match(text,/推荐卡排序/);
      assert.doesNotMatch(text,/信息流广告频控优化|sample-[ct]-|local-example|example-\d+/);
      assert.deepEqual(await clip(),[]);
      return text;
    };
    const t1=performance.now(),initial=await draft();
    timings.preview=Math.round(performance.now()-t1);
    assert.doesNotMatch(initial,/3 条未关联线索待核对|核对结果尚未产出/);
    assert.deepEqual(projected,[],'opening a default draft should not load all question pages');
    await enter(btn('close'));await preview.waitFor({state:'hidden'});

    const t2=performance.now();
    const range=row.getByRole('button',{name:/核对范围/});
    await enter(range);
    if(mode==='legacy'){
      await row.getByText(/旧版|暂不支持|当前服务只支持最近 4 题/).first().waitFor();
      assert.doesNotMatch(await row.innerText(),/422|私有题页/);
      assert.equal(await draft(),initial);
      assert.ok(projected.length>0);
    }else{
      if(mode==='retry'){
        const retry=row.getByRole('button',{name:/重试/});
        await retry.waitFor();fault=0;await enter(retry);
      }
      const next=row.getByRole('button',{name:/下一页|更多问题/});
      const choose=n=>row.getByRole('checkbox',{name:new RegExp(topics[n].items[0].question.label)});
      async function toggle(n,on){
        const el=choose(n);
        await el.scrollIntoViewIfNeeded();
        assert.equal(await el.isChecked(),!on);
        await el.press('Space');assert.equal(await el.isChecked(),on);
      }
      // Verify by position, not by a substring in the question title.
      await enter(next);await enter(next);
      await choose(0).waitFor();
      await toggle(0,true);await toggle(0,false);
      if(mode!=='changed')await toggle(0,true);
      await enter(next);await toggle(1,true);
      timings.browseAndSelect=Math.round(performance.now()-t2);
      await shot('picked');
      assert.ok([1,2,3,4].every(n=>projected.includes(n)));
      const t3=performance.now(),text=await draft();
      timings.previewWithExtras=Math.round(performance.now()-t3);
      const snapshot=text.split('当前快照').at(-1);
      assert.equal(snapshot.split('核对结果尚未产出').length-1,1);
      assert.equal(snapshot.split('3 条未关联线索待核对').length-1,mode==='changed'?0:1);
      assert.equal(snapshot.split(' · 第 1 段').length-1,mode==='changed'?5:6);
      assert.match(snapshot,mode==='changed'?/5\s*\/\s*25/:/6\s*\/\s*25/);
      assert.equal(await q('[data-vb-id]:checked').count(),1);
      await shot('preview');
      if(out)writeFileSync(join(out,name+'-preview.txt'),text+'\n');
      if(mode==='identity'){
        await page.evaluate(()=>{workspaceState.access.preferenceOwner='synthetic-new-owner';ProjectSpace.render();});
        await row.waitFor();
        assert.equal(await q('[data-vb-id]:checked').count(),0);
        assert.equal(await preview.count(),0);
        assert.equal(await row.locator('.vb-measurement').count(),4);
      }else{
        const at=projected.length;
        if(mode==='changed')await action('review');
        if(mode==='source')await action('off');
        if(mode==='denied')fault=403;
        const t4=performance.now();
        await enter(btn('confirm'));
        if(mode==='denied'){
          await status.filter({hasText:/权限|登录/}).waitFor();
          assert.equal(await q('.vb-row').count(),0);
          assert.equal(await q('.vb-review').innerText(),'');
          assert.ok(await btn('copy').isDisabled());
          assert.ok(projected.length>at,'denial must occur on a new projected read');
        }else if(mode==='changed'||mode==='source'){
          await status.filter({hasText:/变更|更新|变化|重选|重新|无效|停用|失效/}).waitFor();
          assert.equal(await preview.count(),0);
          if(mode==='source'){
            const remaining=await row.innerText();
            if(out)writeFileSync(join(out,name+'-off.txt'),remaining+'\n');
            for(const {items:[item]} of topics){
              for(const value of [item.question.label,item.latestAttempt.id,item.key.slice(0,8)])
                assert.ok(!remaining.includes(value),'unavailable question name or identifier still displayed');
            }
            assert.doesNotMatch(remaining,/共\s*0\s*题，已全部纳入/);
          }
        }else{
          await status.filter({hasText:/已复制/}).waitFor();
          timings.confirmWithExtras=Math.round(performance.now()-t4);
          assert.deepEqual(await clip(),[text]);
          const verified=projected.slice(at);
          assert.ok([3,4].every(n=>verified.includes(n)),'must revalidate both selected pages before copying');
        }
      }
      if(!['copy','retry'].includes(mode))assert.deepEqual(await clip(),[]);
    }


    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    assert.equal((await request('/api/workspace')).revision,revision);
    if(out)writeFileSync(join(out,name+'-summary.json'),JSON.stringify({name,version:browser.version(),viewport:page.viewportSize(),timings,projected,writes,errors},null,2)+'\n');
    console.log('PASS',name,'projected pages',projected.join(','));
  }catch(error){
    if(out){
      await page.screenshot({path:join(out,name+'-failure.png')}).catch(()=>{});
      writeFileSync(join(out,name+'-failure.txt'),await q('body').innerText().catch(()=>''));
    }
    console.error('FAIL',name,errors,projected,writes);throw error;
  }finally{await page.close();}
}

async function main(base,chromium,out,ui=base,focus=''){
  if(out)mkdirSync(out,{recursive:true});
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    for(const [w,fmt,mode] of [[1360,'day','copy'],[390,'week','copy'],[320,'week','denied'],[1360,'day','changed'],
        [390,'day','legacy'],[320,'day','retry'],[1360,'week','identity'],[390,'week','source']]){
      if(focus&&mode!==focus)continue;
      await run({base,ui},env=>check(env,browser,w,fmt,mode,out));
    }
  }finally{await browser.close();}
}
module.exports=main;
if(require.main===module)main(resolve(__dirname,'../..'),require('playwright-core').chromium,process.argv[2])
  .catch(e=>{console.error(e);process.exitCode=1;});
