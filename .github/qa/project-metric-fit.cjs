'use strict';
// Signed-in rehearsal, two regular arms. Larger comparisons may still scroll.
const assert=require('node:assert/strict');
const {resolve}=require('node:path');
const {chromium}=require('playwright-core');

// Measure rendered glyphs, not just the page width. A table or a stacked
// layout can pass, including one that renders values and units separately.
async function measure(slot,{labels,width}){
  await document.fonts.ready;
  const failures=new Set(),compact=s=>s.replace(/\s/g,'');
  let group=slot;
  for(;;){
    const match=[...group.children].find(el=>el.checkVisibility()&&
      labels.every(label=>compact(el.innerText||'').includes(compact(label))));
    if(!match)break;
    group=match;
  }
  group.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  if(innerWidth!==width||document.documentElement.scrollWidth>width+1)failures.add('unexpected viewport or page overflow');
  const walk=document.createTreeWalker(group,NodeFilter.SHOW_TEXT),chars=[];
  let node,text='';
  while((node=walk.nextNode())){
    if(!node.parentElement.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
    for(let i=0;i<node.length;i++)if(!/\s/.test(node.data[i])){
      text+=node.data[i];chars.push({node,i});
    }
  }
  const range=document.createRange(),seen=[];
  for(const label of labels){
    const key=compact(label),at=text.indexOf(key);
    if(at<0){failures.add('missing '+label);continue;}
    for(const {node,i} of chars.slice(at,at+key.length)){
      const owner=node.parentElement;
      for(let el=owner;el;el=el.parentElement){
        if(el.clientWidth&&el.scrollWidth>el.clientWidth+1&&getComputedStyle(el).overflowX!=='visible')
          failures.add('horizontal overflow '+el.scrollWidth+' > '+el.clientWidth+'px');
        if(el===slot)break;
      }
      range.setStart(node,i);range.setEnd(node,i+1);
      const r=range.getBoundingClientRect(),y=(r.top+r.bottom)/2;
      if(!r.width||!r.height||r.left<0||r.right>innerWidth||
        ![r.left+1,r.right-1].every(x=>owner.contains(document.elementFromPoint(x,y))))
        failures.add('clipped or obscured '+label);
      if(seen.some(p=>p.label!==label&&Math.min(p.r.right,r.right)-Math.max(p.r.left,r.left)>1&&
        Math.min(p.r.bottom,r.bottom)-Math.max(p.r.top,r.top)>1))failures.add('overlap at '+label);
      seen.push({label,r});
    }
  }
  return [...failures];
}

async function check({url,password,action}){
  await action('more');
  const failures=[],out=process.argv[2];
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  try{
    for(const width of [320,390,1360]){
      const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
        viewport:{width,height:width===320?700:844},timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
      page.setDefaultTimeout(8000);
      page.on('pageerror',e=>failures.push(width+'px '+e.message));
      await page.route('**/*',r=>{
        if(new URL(r.request().url()).origin===url&&['GET','HEAD'].includes(r.request().method()))return r.continue();
        failures.push(width+'px unexpected request');return r.abort();
      });
      const slot=page.locator('[data-vb-slot]'),button=k=>slot.locator('[data-vb="'+k+'"]');
      const ready=page.locator('[data-vt][aria-busy=false] .vt-range'),link=page.locator('[data-vt-row="2304"] .vt-primary');
      async function inspect(name,values){
        const labels=['基线','对照','策略 B','实验','SID 宏平均',...values];
        const errors=await slot.evaluate(measure,{width,labels});
        const label=width+'px '+name;
        if(out)await page.screenshot({path:resolve(out,width+'-'+name+'.png'),animations:'disabled'});
        if(errors.length)failures.push(label+' '+errors.join(', '));
        else console.log('PASS '+label+' '+values.join(' / '));
      }
      await page.goto(url+'/?edition=v2#projects');await ready.waitFor();
      await page.locator('[data-vt-act=tab-review]').click();await link.click();
      await slot.getByText(/未关联 3 条/).first().waitFor();
      await inspect('review',['线索有效率','30%','36.363636%']);
      await button('back-today').click();await ready.waitFor();await link.and(page.locator(':focus')).waitFor();
      await page.locator('[data-vt-act=tab-wait]').click();await link.click();
      await button('reference').waitFor();
      assert.match(await slot.innerText(),/25\s*题/);
      assert.doesNotMatch(await slot.innerText(),/31[25]\s*次/);
      await button('reference').click();await button('read').waitFor();
      await inspect('prior',['点击数','312 次','315 次']);
      await button('read').click();await button('reference').waitFor();
      assert.doesNotMatch(await slot.innerText(),/31[25]\s*次/);
      await page.close();
    }
  }finally{await browser.close();}
  if(failures.length)throw Error(failures.join('\n'));
}
import('../../tools/project-rehearsal.mjs').then(m=>m.run({base:resolve(__dirname,'../..')},check))
  .catch(error=>{console.error('FAIL metric fit\n'+error.message);process.exitCode=1;});
