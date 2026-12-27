// Local simulated projects. A card can clip a control even when the whole page fits.
'use strict';
const assert=require('node:assert/strict');
const {join,resolve}=require('node:path');
const {parseArgs}=require('node:util');
const {values:{ui}}=parseArgs({options:{ui:{type:'string'}}});
const base=resolve(ui||join(__dirname,'../..'));
const {chromium}=require(require.resolve('playwright-core',{paths:[join(base,'.github/qa')]}));

async function measure(panel,{expanded,focus}){
  await document.fonts.ready;
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  const rect=el=>el.getBoundingClientRect(),bounds=rect(panel),errors=[];
  const fits=r=>r.left>=bounds.left-1&&r.right<=bounds.right+1;
  const intersects=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&
    Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
  if(panel.scrollWidth>panel.clientWidth||document.documentElement.scrollWidth>innerWidth)errors.push('horizontal overflow');
  const row=panel.querySelector('[data-vt-row="2304"]'),range=document.createRange();
  range.selectNodeContents(panel.querySelector('h2'));
  if(new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size>2)errors.push('stacked title');
  const pairs=[['.vt-desc','.vt-primary']];
  if(expanded)pairs.push(['.vt-sub-desc','.vt-sub']);
  for(const [desc,action] of pairs){
    const text=row.querySelector(desc),button=rect(row.querySelector(action));
    range.selectNodeContents(text);
    const pieces=[...range.getClientRects()].filter(r=>r.width&&r.height);
    if(!pieces.length||rect(text).width<parseFloat(getComputedStyle(text).fontSize)-1)errors.push(desc+' collapsed');
    if(!button.width||!fits(button)||pieces.some(r=>!fits(r)||intersects(r,button)))errors.push(action+' clipped or covered');
  }
  if(focus){
    const target=row.querySelector(focus),r=rect(target);
    if(target!==document.activeElement||!fits(r)||r.top<0||r.bottom>innerHeight||
       !target.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))errors.push(focus+' inaccessible');
  }
  return [innerWidth,innerHeight,parseFloat(getComputedStyle(document.documentElement).fontSize),errors];
}

async function check(browser,{url,password},width,height,zoom){
  const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
    timezoneId:'Asia/Shanghai',reducedMotion:'reduce',locale:'zh-CN',viewport:{width,height}});
  const errors=[],panel=page.locator('[data-vt]'),row=panel.locator('[data-vt-row="2304"]');
  const inspect=async(expanded,focus)=>assert.deepEqual(await panel.evaluate(measure,{expanded,focus}),
    [width,height,16*zoom/100,[]],width+'px '+zoom+'% '+(focus||'initial'));
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const req=r.request();
    if(new URL(req.url()).origin===url&&['GET','HEAD'].includes(req.method()))return r.continue();
    errors.push('unexpected request');return r.abort();
  });
  try{
    await page.goto(url+'/?edition=v2#projects');
    await page.locator('[data-vt][aria-busy=false] .vt-range').waitFor();
    await page.evaluate(z=>document.documentElement.style.fontSize=z+'%',zoom);
    await row.locator('.vt-primary').waitFor();await inspect(false);
    await panel.locator('[data-vt-act=select-open]').press('Enter');
    await row.locator('[data-vt-pick]').waitFor();await inspect(false,'[data-vt-pick]');
    const disclosure=row.locator('summary');
    await disclosure.scrollIntoViewIfNeeded();await disclosure.press('Enter');
    await row.locator('details[open] .vt-sub').first().waitFor();
    await page.keyboard.press('Tab');await inspect(true,'.vt-sub');
    assert.deepEqual(errors,[]);
    console.log('PASS Today main and expanded actions, keyboard focus',width,height,zoom);
  }finally{await page.close();}
}

async function main(){
  const {run}=await import(join(base,'tools/project-rehearsal.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    await run({base,scale:true},async env=>{
      for(const size of [[761,680,200],[800,800,175],[880,800,200],[1100,900,200],[320,640,200],[320,568,100]])
        await check(browser,env,...size);
    });
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
