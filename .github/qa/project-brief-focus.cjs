'use strict';
// Real local draft. Delay only the selected page of the synthetic test project.
const {join,resolve}=require('node:path');
const {mkdirSync,writeFileSync}=require('node:fs');
const assert=require('node:assert/strict');

async function check({url,password,action},browser,width,mode,failures,out){
  const name=width+'-'+mode,observed=[];
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    reducedMotion:'reduce',timezoneId:'Asia/Shanghai',locale:'zh-CN',viewport:{width,height:width===320?670:850}});
  page.setDefaultTimeout(8000);
  const q=s=>page.locator(s),toggle=q('[data-vb-scope-toggle="2304"]'),jump=q('[data-vb-scope-jump="2304"]');
  const box=q('[data-vb-id="2304"]'),pick=n=>q('[data-vb-scope-pos="'+n+'"] input');
  const enter=async el=>{await el.scrollIntoViewIfNeeded();await el.press('Enter');};
  const visible=async(target,tag)=>{
    const state=await target.evaluate(async el=>{
      await document.fonts.ready;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const r=el.getBoundingClientRect(),at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {visible:el===document.activeElement&&el.contains(at)&&r.top>=0&&r.bottom<=innerHeight,
        top:Math.round(r.top),bottom:Math.round(r.bottom),width:innerWidth,height:innerHeight};
    });
    observed.push({tag,...state});
    if(out)await page.screenshot({path:join(out,name+'-'+tag+'.png'),animations:'disabled'});
    if(!state.visible||state.width!==width)failures.push(name+' '+tag+' '+JSON.stringify(state));
  };
  let hold=false,release;
  const gate=new Promise(r=>release=r);
  page.on('pageerror',e=>failures.push(name+' '+e.message));
  await page.addInitScript(()=>{
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>window.copies.push(s)}});
  });
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==url||r.request().method()!=='GET'){failures.push(name+' unexpected request '+u.pathname);return r.abort();}
    if(hold&&u.searchParams.get('projection')==='brief'&&u.searchParams.get('page')==='4')await gate;
    return r.continue().catch(()=>{});
  });
  try{
    await action('more');
    await page.goto(url+'/?edition=v2#projects');
    await q('[data-vt][aria-busy=false] .vt-range').waitFor();
    if(width===320)await page.addStyleTag({content:':root{font-size:20px!important}'});
    await enter(q('[data-vt-act=tab-review]'));await q('[data-vt-row="2304"] .vt-primary').waitFor();
    await enter(q('[data-vt-act=day]'));await enter(toggle);await jump.waitFor();
    if(mode==='pick'){
      for(const [p,n] of [[3,24],[4,25]]){
        await jump.scrollIntoViewIfNeeded();await jump.focus();await jump.selectOption(String(p));await pick(n).waitFor();
        await visible(jump,'page'+p);
        await pick(n).scrollIntoViewIfNeeded();await pick(n).focus();await visible(pick(n),'before'+n);
        await page.keyboard.press('Space');assert.ok(await pick(n).isChecked());await visible(pick(n),'after'+n);
      }
      await page.keyboard.press('Escape');await visible(toggle,'escape');
    }else{
      hold=true;
      await Promise.all([page.waitForRequest(r=>new URL(r.url()).searchParams.get('page')==='4'),jump.selectOption('4')]);
      await q('.vb-scope-loading').waitFor();
      if(mode==='moved'){
        await box.focus();await visible(box,'moved');
        release();await pick(25).waitFor();await visible(box,'late');
      }else{
        const preview=q('.vb-review:not([hidden]) pre');
        await enter(q('[data-vb=copy]'));await preview.waitFor();release();
        await enter(q('[data-vb=close]'));await preview.waitFor({state:'hidden'});
        await q('.vb-scope-loading').waitFor({state:'hidden',timeout:2500}).catch(()=>failures.push(name+' stuck loading'));
        if(await toggle.getAttribute('aria-expanded')==='false')await enter(toggle);
        const usable=await q('[data-vb-scope-jump], [data-vb-scope-op="reload"]').count();
        if(!usable)failures.push(name+' missing pager or explicit retry');
      }
    }
    assert.deepEqual(await page.evaluate(()=>window.copies),[]);
    if(out)writeFileSync(join(out,name+'.json'),JSON.stringify(observed,null,2)+'\n');
    console.log('Checked',name);
  }finally{release();await page.close();}
}
async function main(base,chromium,out,ui=base){
  if(out)mkdirSync(out,{recursive:true});
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  const failures=[];
  try{
    for(const [width,mode] of [[320,'pick'],[390,'pick'],[1360,'pick'],[1360,'moved'],[390,'cancel']]){
      await run({base,ui},env=>check(env,browser,width,mode,failures,out));
    }
  }finally{await browser.close();}
  assert.deepEqual(failures,[]);
  console.log('PASS keyboard selection, delayed page and interrupted draft scope');
}
module.exports=main;
if(require.main===module)main(resolve(__dirname,'../..'),require('playwright-core').chromium,process.argv[2])
  .catch(e=>{console.error(e);process.exitCode=1;});
