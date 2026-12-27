'use strict';
// Signed-in, 25 synthetic projects. Supplement questions from different pages with the same label.
const assert=require('node:assert/strict');
const {mkdirSync,writeFileSync}=require('node:fs');
const {join,resolve}=require('node:path');

async function scenario({url,password,action,request},browser,out){
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    timezoneId:'Asia/Shanghai',viewport:{width:1360,height:850},locale:'zh-CN',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors=[],reads=[],checks=[],q=s=>page.locator(s),btn=key=>q('[data-vb="'+key+'"]');
  const box=id=>q('[data-vb-id="'+id+'"]'),row=id=>q('[data-vb-row="'+id+'"]');
  const preview=q('.vb-review:not([hidden]) pre'),clip=()=>page.evaluate(()=>window.copies);
  const step=async el=>{await el.scrollIntoViewIfNeeded();await el.press('Enter');};
  const ready=async()=>page.waitForFunction(()=>{
    const s=document.querySelector('[data-vb-status]')?.textContent;
    return s&&!s.startsWith('正在')&&!!document.querySelector('[data-vb-id]');
  });
  let delay=false,hold;
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.copies.push(s)}});
  });
  await page.route('**/*',async r=>{
    const a=r.request(),u=new URL(a.url()),p=u.searchParams;
    if(u.origin!==url||a.method()!=='GET'){errors.push('unexpected request '+u.pathname);return r.abort();}
    if(u.pathname.endsWith('/analysis-results')){
      const ids=p.get('ids'),id=p.get('demandId');
      if(ids)reads.push({batch:ids.split(',')});
      if(id){
        if(p.get('projection')!=='brief')errors.push('unexpected private analysis');
        reads.push({id,page:p.get('page')});
        if(delay){delay=false;hold.hit.resolve();await hold.done.promise;}
      }
    }
    return r.continue().catch(()=>{});
  });
  try{
    await action('more');
    const db=await request('/api/workspace');
    const titles=new Map(db.records.demands.map(x=>[String(x.id),x.title]));
    await page.goto(url+'/?edition=v2#projects/morning');await ready();
    await step(btn('day'));await ready();
    const supplement=async(id,pos)=>{
      await step(row(id).locator('[data-vb-scope-toggle]'));
      const jump=row(id).locator('[data-vb-scope-jump]');
      if(pos>8)await jump.selectOption(String(Math.ceil(pos/8)));
      const choice=row(id).locator('[data-vb-scope-pos="'+pos+'"] input');
      await choice.waitFor();await choice.press('Space');assert.ok(await choice.isChecked());
      await step(row(id).locator('[data-vb-scope-toggle]'));
    };
    const all=q('[data-vb-all]'),picked=q('[aria-label="简报项目范围"]');
    const first='2304';await box(first).waitFor();await all.check();
    await supplement(first,25);
    await step(btn('next'));await ready();await all.check();
    const second=await q('[data-vb-id]').first().getAttribute('data-vb-id');assert.notEqual(first,second);
    await supplement(second,8);
    await step(btn('next'));await ready();await all.check();
    const third=await q('[data-vb-id]').first().getAttribute('data-vb-id');assert.notEqual(third,second);
    await supplement(third,8);
    assert.equal(await q('[data-vb-id]').count(),1);
    const verify=async(name,wanted,extras,format='day')=>{
      const at=reads.length;
      await step(btn('copy'));await preview.waitFor();
      const text=await preview.innerText();
      if(out)writeFileSync(join(out,name+'.txt'),text+'\n');
      const [headline,...chunks]=text.split('\n\n');
      assert.ok(headline.startsWith(({day:'日会草稿',week:'周报草稿',brief:'项目简报'})[format]),headline);
      const blocks=new Map(chunks.map(chunk=>[chunk.split('\n')[0].split(' · ')[0],chunk]));
      assert.equal(blocks.size,wanted.length,headline);
      for(const [id,title] of titles){
        assert.equal(blocks.has(title),wanted.includes(id),name+' '+title);
        if(!blocks.has(title))continue;
        const body=blocks.get(title).split('当前快照').at(-1);
        assert.equal(body.split(' · 第 1 段').length-1,extras.includes(id)?5:4,name+' '+title);
        assert.equal(body.includes('点击变化 · '),extras.includes(id),name+' '+title);
      }
      const calls=reads.slice(at),batches=calls.filter(c=>c.batch).map(c=>c.batch);
      const projected=[...new Set(calls.filter(c=>c.id).map(c=>c.id))].sort();
      assert.deepEqual(batches.flat().sort(),wanted.toSorted());
      assert.ok(batches.every(b=>b.length<=12));
      assert.deepEqual(projected,extras.toSorted());
      if(format!=='brief'){
        const caption=await q('[data-vb-review-scope]').innerText();
        const total=wanted.length*8+(wanted.includes(first)?17:0),included=wanted.length*4+extras.length;
        assert.ok(caption.includes(included+'/'+total),caption);
      }
      assert.deepEqual(await clip(),[]);
      checks.push({name,format,projects:wanted.length,batches:batches.map(b=>b.length),extras});
      console.log('Checked',name,headline.split('\n')[0]);return text;
    };
    const ids=[...titles.keys()],extraIds=[first,second,third];
    await verify('all-day',ids,extraIds);
    await step(btn('close'));await step(btn('brief'));await ready();
    await verify('brief',ids,[],'brief');
    await step(btn('close'));await step(btn('week'));await ready();
    await picked.selectOption('picked');await ready();
    await verify('all-week',ids,extraIds,'week');
    await step(btn('close'));await box(first).press('Space');await ready();await box(first).waitFor({state:'hidden'});
    const remain=ids.filter(id=>id!==first),extras=[second,third];
    const subset=await verify('without-first',remain,extras,'week');
    hold={hit:Promise.withResolvers(),done:Promise.withResolvers()};delay=true;
    await step(btn('confirm'));let timer;
    try{
      await Promise.race([hold.hit.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('supplement verification not reached')),7000);})]);
      await page.keyboard.press('Escape');await ready();
    }finally{clearTimeout(timer);hold.done.resolve();}
    assert.equal(await preview.count(),0);
    assert.equal(await verify('retry',remain,extras,'week'),subset);
    const at=reads.length;
    await step(btn('confirm'));await q('[data-vb-status]').filter({hasText:/已复制/}).waitFor();
    assert.deepEqual(await clip(),[subset]);
    assert.deepEqual([...new Set(reads.slice(at).filter(c=>c.id).map(c=>c.id))].sort(),extras.toSorted());
    assert.equal((await request('/api/workspace')).revision,db.revision);assert.deepEqual(errors,[]);
    console.log('PASS cross-page supplements, filtered formats, deselected project, interrupted confirmation and one copy');
  }catch(e){
    if(out){await page.screenshot({path:join(out,'failure.png')});writeFileSync(join(out,'failure.txt'),(await q('body').innerText()).slice(0,3000));}
    throw e;
  }finally{
    hold?.done.resolve();
    if(out)writeFileSync(join(out,'details.json'),JSON.stringify({checks,reads,errors},null,2)+'\n');
    await page.close();
  }
}
async function main(base,chromium,out,ui=base){
  if(out)mkdirSync(out,{recursive:true});
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{await run({base,ui,scale:true},env=>scenario(env,browser,out));}finally{await browser.close();}
}
module.exports=main;
if(require.main===module)main(resolve(__dirname,'../..'),require('playwright-core').chromium,process.argv[2])
  .catch(e=>{console.error(e);process.exitCode=1;});
