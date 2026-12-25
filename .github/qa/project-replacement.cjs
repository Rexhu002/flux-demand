const {join}=require('node:path');
const assert=require('node:assert/strict');
// Disposable public rehearsal; never use a real IM account in this suite.
module.exports=async function replacement(page,projects,out){
  const q=s=>page.locator(s),requests=[],errors=[];
  const dialog=q('.vi-dialog[open]'),type=dialog.locator('[name=kind]'),send=dialog.locator('[type=submit]');
  const original=q('.vm-list [data-record="sample-note-0"]'),message=original.locator('[data-memory=reply]');
  const text=dialog.locator('[name=text]'),pick=dialog.locator('[data-decision] select'),reason=dialog.locator('[name=decisionReason]');
  const label='先保留基线和两组策略',note='决定先单独复核策略 B',explain='两个完整日足够核对素材覆盖';
  const contains=(e,re)=>e.filter({hasText:re}).first().waitFor();
  const capture=async (s)=>{
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vi-dialog[open],.vi-dialog[open] .vm-scroll,.vd-previous')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'replacement-demo-'+s+'.png')});
  };
  page.on('request',r=>{if(r.method()==='POST'||r.url().includes('/api/agent/'))requests.push(new URL(r.url()).pathname);});
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  const before=async()=>page.evaluate(()=>JSON.stringify(rows.find(r=>r.id===1001)));
  const open=async()=>{
    await message.click();await type.waitFor();
    assert.equal(await type.inputValue(),'');assert.equal(await send.isDisabled(),true);
    assert.equal(await pick.isVisible(),false);
    await type.selectOption('decision');await pick.waitFor();
    assert.equal(await pick.inputValue(),'');
    assert.equal(await send.innerText(),'收为手记');
    const value=await pick.locator('option').filter({hasText:label}).getAttribute('value');
    await pick.selectOption(value);
    await contains(send,/确认更新决定/);
    await contains(dialog.locator('.vd-previous'),/第 1 段.*先保留基线/s);
    await reason.fill(explain);
  };
  await page.goto(projects+'/1001/memory');
  await contains(original,/先保留基线/);
  const initial=await before();
  // Leave two other messages in the queue to exercise edits across records.
  await q('.vm-library [data-intake]').click();
  await dialog.locator('[data-vi=close]').first().click();await dialog.waitFor({state:'hidden'});
  await open();
  const update=await text.inputValue();assert.match(update,/策略 B/);
  await text.fill('');assert.equal(await send.isDisabled(),true);
  await text.fill(update+' 今天确认。');
  assert.equal(await reason.inputValue(),explain);
  await dialog.locator('[name=choice]').selectOption('1');
  assert.equal(await pick.isVisible(),false);assert.equal(await send.innerText(),'收为手记');
  await dialog.locator('[name=choice]').selectOption('0');
  assert.equal(await reason.inputValue(),explain);await contains(send,/确认更新决定/);
  await dialog.locator('[data-vi=close]').first().click();
  await dialog.locator('[data-vi=discard]').click();
  await dialog.waitFor({state:'hidden'});
  await contains(original,/先保留基线/);
  await open();
  await text.fill('先保留基线和两组策略，核对完整日覆盖后再讨论放量。');await send.click();
  await contains(dialog.locator('.vm-issue'),/新旧决定相同/);
  await text.fill(update);await type.selectOption('progress');
  assert.equal(await dialog.locator('.vm-issue').innerText(),'');
  assert.equal(await pick.isVisible(),false);
  await type.selectOption('decision');assert.equal(await pick.inputValue(),'');
  await pick.selectOption('0');await reason.fill(explain);
  await dialog.locator('[data-vi=skip]').click();await dialog.locator('[data-vi=back]').click();
  assert.equal(await reason.inputValue(),explain);
  await capture('review');
  await page.setViewportSize({width:360,height:844});await capture('mobile');
  await page.setViewportSize({width:1360,height:840});
  // Both messages show "如流". Hold the actual local writer until after
  // the double submit, then wait for the next record, not a shared label.
  await page.evaluate(()=>new Promise((ready,reject)=>{
    const key=FlowMemoryStore.open(rows.find(row=>row.id===1001)).storageKey;
    navigator.locks.request(key,()=>new Promise(release=>{
      globalThis.releaseSampleLock=release;
      ready();
    })).catch(reject);
  }));
  try{
    await send.evaluate(e=>{e.click();e.click();});
    assert.equal(await dialog.locator('form').evaluate(f=>f.inert),true);
    assert.equal(await type.inputValue(),'decision');
  }finally{
    await page.evaluate(()=>{releaseSampleLock();delete globalThis.releaseSampleLock;});
  }
  await contains(dialog.locator('.vi-project'),/2 条待收录/);
  assert.match(await text.inputValue(),/素材分层明细/);
  assert.match(await dialog.locator('.vi-source').innerText(),/如流/);
  assert.equal(await type.inputValue(),'blocker');
  await dialog.locator('[data-vi=close]').first().click();await dialog.waitFor({state:'hidden'});
  await contains(original,/两个完整日足够核对素材覆盖/);
  assert.match(await original.innerText(),/群消息.*如流/);
  assert.ok((await original.innerText()).includes(note));
  assert.doesNotMatch(await original.innerText(),/先保留基线/);
  await page.reload();await contains(original,/先单独复核策略 B/);
  assert.equal(await q('.vm-list [data-record="sample-note-0"]').count(),1);
  await original.locator('[data-memory=versions]').click();
  const editions=q('.vm-dialog[open] .vm-note');
  await editions.first().waitFor();assert.equal(await editions.count(),2);
  assert.ok((await editions.first().innerText()).includes(label));
  assert.ok((await editions.last().innerText()).includes(note));
  await page.keyboard.press('Escape');
  assert.equal(await before(),initial);
  await q('.v-tabs [href$="/history"]').click();
  const old=q('.vs-entry').filter({hasText:label}),now=q('.vs-entry').filter({hasText:note});
  await contains(old,/旧决定/);await contains(now,/更新决定/);
  assert.match(await old.locator('a').getAttribute('href'),/\/v1$/);
  assert.match(await now.locator('a').getAttribute('href'),/\/v2$/);
  await q('[data-vs-origin]').selectOption('message');
  await contains(now,/如流/);assert.equal(await old.count(),0);
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  console.log('PASS addressed demo decision → choose previous, reason and draft, abandon, same-text guard, one v2 and scoped source history');
};
