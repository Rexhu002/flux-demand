const {join}=require('node:path');
const assert=require('node:assert/strict');
module.exports=async function recall(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5097:1001,q=s=>page.locator(s),errors=[],requests=[];
  const show=(l,pattern)=>l.filter({hasText:pattern}).first().waitFor();
  const text='决定保留策略 B 继续观察两个完整日',reason='覆盖日期对齐后再核对两组差异',pending='还在写的复核意见，暂时不要提交';
  const old='先保留基线和两组策略，核对完整日覆盖后再讨论放量。';
  if(query){
    const row={id,title:'推荐卡排序追问测试',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))requests.push({path:url.pathname,method:r.method(),url:url.href,body:r.postData()||''});
  });
  const writes=()=>requests.filter(r=>r.method==='POST'&&r.path==='/api/project-memory').length;
  async function capture(label){
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-answer,.vm-picks,.pc-log,.vm-follow-on')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'recall-'+mode+'-'+label+'.png')});
  }
  const input=q('.vm-form textarea'),save=q('.vm-form [type=submit]'),answer=q('.vm-answer');
  const enter=async words=>{await input.fill(words);await save.click();};
  const chat=q('#project-inbox[open]'),bar=chat.locator('.pc-compose'),draft=bar.locator('textarea'),last=chat.locator('.pc-assistant').last();
  const ask=async words=>{await draft.fill(words);await bar.locator('[type=submit]').click();};
  await page.goto(projects+'/'+id+'/memory');
  if(query){await q('.vm-form [name=mode]').selectOption('decision');await enter(old);}
  await q('.vm-note').filter({hasText:old}).locator('[data-memory=supersede]').click();
  const d=q('.vm-dialog[open]');
  await d.locator('[name=text]').fill(text);await d.locator('[name=reason]').fill(reason);
  await d.locator('[type=submit]').click();
  await show(q('.vm-note'),/覆盖日期对齐后/);
  const baseline=writes();
  await enter('现在的决定是什么？');
  await show(answer,/保留策略 B/);
  await input.fill(pending);
  await answer.locator('[data-vm-continue="为什么？"]').click();
  await show(answer,/记录中的依据/);
  assert.equal(await input.inputValue(),pending);
  assert.match(await answer.textContent(),/记录的调整原因 · 覆盖日期对齐后/);
  await enter('上个决定呢？');
  await show(answer,/先保留基线和两组策略/);
  await enter('为什么');
  await show(answer,/没有单独记录决定原因/);
  assert.doesNotMatch(await answer.textContent(),/覆盖日期对齐后/);
  assert.match(await answer.locator('.vm-ref a').first().getAttribute('href'),/\/v1$/);
  await q('.v-heading [data-agent-chat]').click();
  await ask('现在的决定是什么？');
  await show(last,/保留策略 B/);
  await draft.fill(pending);
  await last.locator('[data-vm-continue="为什么？"]').click();
  await show(last,/记录中的依据/);
  assert.equal(await draft.inputValue(),pending);
  await capture('thread');
  await ask('上个决定呢');
  await show(last,/历史版本.*先保留基线/s);
  await ask('来源呢？');
  await show(last,/记录来源/);
  assert.doesNotMatch(await last.innerText(),/覆盖日期对齐后/);
  await ask('我们的决定怎么变化的？');
  await show(last,/被 v2 替代/);
  await ask('那为什么？');
  await show(last,/想追问哪条手记/);
  assert.equal(await last.locator('[data-vm-continue]').count(),2);
  await page.setViewportSize({width:390,height:844});
  await capture('choose-mobile');
  await ask('第二条');
  await show(last,/调整原因 · 覆盖日期对齐后/);
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  const log=chat.locator('.pc-log');
  await frame();
  await log.evaluate(e=>e.scrollTop=0);await frame();
  await page.setViewportSize({width:320,height:744});await frame();
  assert.ok(await log.evaluate(e=>e.scrollHeight>e.clientHeight+120&&e.scrollTop<30));
  assert.ok(await chat.locator('.pc-short').evaluate(e=>e.scrollWidth<=e.clientWidth+2&&e.clientHeight<55));
  await draft.fill(pending);await chat.locator('[data-talk=decisions]').click();
  await show(last,/已记录的决定/);
  assert.equal(await draft.inputValue(),pending);
  const menu=chat.locator('.pc-change'),toggle=menu.locator('summary'),guard=chat.locator('.pc-template-guard');
  await toggle.click();await capture('menu');
  await page.keyboard.press('Escape');await menu.locator('div').waitFor({state:'hidden'});
  const template=async key=>{await toggle.click();await menu.locator('[data-talk='+key+']').click();};
  await template('status');await guard.waitFor();
  assert.equal(await draft.inputValue(),pending);
  await guard.locator('button').first().click();await guard.waitFor({state:'hidden'});
  assert.equal(await draft.inputValue(),pending);
  await template('status');await guard.locator('button').last().click();
  assert.equal(await draft.inputValue(),'状态改为');
  if(!query){
    await draft.fill('');await template('sid');assert.match(await draft.inputValue(),/^第2段 .+ SID改为$/);
    await draft.fill('');await template('split');assert.match(await draft.inputValue(),/^第2段 .+流量改为.+%$/);
  }
  await page.setViewportSize({width:390,height:844});
  await draft.fill(pending);
  await chat.locator('[data-talk=clear]').click();
  assert.equal(await draft.inputValue(),pending);
  await ask('为什么？');
  await show(last,/还没有对应到一条手记/);
  assert.doesNotMatch(await chat.innerText(),/覆盖日期对齐后/);
  await chat.locator('[data-talk-scope]').selectOption(query?'1001':'1005');
  await ask('上个决定呢？');
  await show(last,/还没有对应到一条手记/);
  assert.doesNotMatch(await chat.innerText(),/保留策略 B/);
  await chat.locator('[data-dismiss]').click();
  assert.equal(writes(),baseline);
  assert.ok(!requests.some(r=>r.method==='POST'&&/workspace|assistant|agent/.test(r.path)));
  assert.doesNotMatch(JSON.stringify(requests),/还在写的复核意见/);
  if(query)assert.ok(requests.some(r=>r.method==='GET'&&r.url.includes('history=')&&r.url.includes('revision=1')));
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' scoped why, preceding decision and source, preserving unsent draft, mobile choice, scroll anchor, template guard, clear and switch, GET only');
};
