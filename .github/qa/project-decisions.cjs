const {join}=require('node:path');
const assert=require('node:assert/strict');
module.exports=async function decisions(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5088:1001,q=s=>page.locator(s);
  const old='先保留基线和两组策略，核对完整日覆盖后再讨论放量。',text='保留策略 B，继续观察两个完整日。',reason='素材分层对账已补齐，策略 C 仍缺一日。';
  const errors=[],calls=[];
  const show=(el,re)=>el.filter({hasText:re}).first().waitFor();
  const section=async name=>{
    const tab=q('.v-tabs [href$="/'+name+'"]');
    await tab.click();await q('.v-tabs [aria-current="page"][href$="/'+name+'"]').waitFor();
  };
  async function shot(label){
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-note,.vm-dialog[open],.vs-entry')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'decisions-'+mode+'-'+label+'.png')});
  }
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{if(r.method()==='POST')calls.push(new URL(r.url()).pathname);});
  let before;
  if(query){
    const row={id,title:'推荐卡排序方向复核',state:'实验中',cat:'广告体验',owner:'',priority:'P1 高',
      created:'2026-12-01',updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'example',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
    before=await query();
  }
  const form=q('.vm-form'),input=form.locator('textarea'),save=form.locator('[type=submit]');
  const article=q('.vm-note'),original=article.filter({hasText:old}),changed=article.filter({hasText:text});
  const dialog=q('.vm-dialog[open]'),confirm=dialog.locator('[type=submit]');
  const ask=async words=>{await input.fill(words);await save.click();};
  await page.goto(projects+'/'+id+'/memory');
  if(query){
    await form.locator('[name=mode]').selectOption('decision');
    await ask(old);
  }
  await original.waitFor();
  await section('history');await q('[data-vs=mark]').click();
  await show(q('[data-vs=since]'),/上次阅读后 0/);
  await section('memory');
  await original.locator('[data-memory=supersede]').click();
  await show(dialog,/上个决定 v1/);
  assert.equal(await dialog.locator('[name=text]').inputValue(),'');
  await dialog.locator('[name=text]').fill(text);await dialog.locator('[name=reason]').fill(reason);
  await shot('review');
  await dialog.locator('footer .outline').click();
  assert.equal(await changed.count(),0);
  await original.locator('[data-memory=supersede]').click();
  await dialog.locator('[name=text]').fill(text);await dialog.locator('[name=reason]').fill(reason);
  await page.setViewportSize({width:390,height:844});await shot('mobile');
  await confirm.dblclick().catch(()=>{});
  await dialog.waitFor({state:'hidden'});
  await show(changed,/上个决定 v1/);
  assert.equal(await original.count(),0);
  if(!query)assert.match(await changed.textContent(),/第 2 段.*上个决定 v1 · 第 1 段/s);
  await page.setViewportSize({width:1360,height:840});
  const newAnswer=q('.vm-answer');
  await ask('现在的决定是什么？');
  await show(newAnswer,/素材分层对账已补齐/);
  assert.doesNotMatch(await newAnswer.innerText(),/先保留基线和两组策略/);
  await shot('current');
  await ask('我们的决定是怎么变化的？');
  await show(newAnswer,/已被 v2 替代/);
  assert.match(await newAnswer.innerText(),/先保留基线和两组策略.*保留策略 B/s);
  const chat=q('#project-inbox[open]'),bubble=chat.locator('.pc-assistant').last();
  await q('.v-heading [data-agent-chat]').click();
  await chat.locator('.pc-compose textarea').fill('我们的决定是怎么变化的？');
  await chat.locator('.pc-compose [type=submit]').click();
  await show(bubble,/已被 v2 替代/);
  await show(bubble.locator('[data-pc-source]'),/旧决定 · v1/);
  await show(bubble.locator('[data-pc-source]'),/新决定 · v2/);
  await chat.locator('[data-dismiss]').click();
  await section('history');
  await show(q('[data-vs=since]'),/上次阅读后 1/);
  await q('[data-vs-kind]').selectOption('decision');
  const prior=q('.vs-entry').filter({hasText:old}),recent=q('.vs-entry').filter({hasText:text});
  await show(prior,/已被 v2 替代/);await show(recent,/素材分层对账已补齐/);
  await shot('timeline');
  await prior.locator('a').click();await show(q('.vm-edition'),/引用版本 v1/);
  assert.equal(await q('.vm-note [data-memory=supersede]').count(),0);
  await q('.vm-edition a').click();
  await show(changed,/调整原因/);
  assert.equal(calls.filter(p=>p==='/api/project-memory').length,query?2:0);
  if(query)assert.deepEqual((await query()).records,before.records);
  assert.ok(!calls.some(p=>/workspace|agent|assistant/.test(p)));
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' changed decision, cancel and double submit, version link, current vs. history, once in reading delta, phone, no operational changes');
};
