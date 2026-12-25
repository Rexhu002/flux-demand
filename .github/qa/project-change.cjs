const {join}=require('node:path');
const assert=require('node:assert/strict');
module.exports=async function change(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5127:1001,q=s=>page.locator(s),errors=[],calls=[];
  const seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  const previous='先保留基线和两组策略，核对完整日覆盖后再讨论放量。',first='今天决定保留策略 B 再观察两个完整日。',
    next='今天决定策略 B 延长观察到周五。',reason='先核对游戏版位的转化回传。',unrelated='今天决定单独整理版位口径。';
  async function shot(label){
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-form,.pc-journal,.vd-previous,[data-decision]')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'change-'+mode+'-'+label+'.png')});
  }
  if(query){
    const row={id,title:'推荐卡排序更新',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const before=query&&await query();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))calls.push({path:url.pathname,method:r.method(),url:url.href,body:r.postData()||''});
  });
  const writes=()=>calls.filter(r=>r.method==='POST'&&r.path==='/api/project-memory');
  const input=q('.vm-form textarea'),submit=q('.vm-form [type=submit]'),modePicker=q('.vm-form [name=mode]');
  const offer=q('.vm-form [data-decision]'),picker=offer.locator('select'),receipt=q('.vm-output .vm-saved');
  const tab=async name=>{
    await q('.v-tabs [href$="/'+name+'"]').click();
    await q('.v-tabs [href$="/'+name+'"][aria-current=page]').waitFor();
  };
  await page.goto(projects+'/'+id+'/memory');
  if(query){
    await modePicker.selectOption('decision');await input.fill(previous);await submit.click();
  }
  const original=q('.vm-note').filter({hasText:previous}).first();
  await original.waitFor();
  const originalId=await original.getAttribute('data-record');
  await tab('overview');
  await input.fill(unrelated);await picker.waitFor();
  assert.equal(await picker.inputValue(),'');
  await submit.click();await seen(receipt,/单独整理/);
  await input.fill(first);
  await picker.locator('option').filter({hasText:unrelated}).waitFor({state:'attached'});
  const count=writes().length,reads=calls.filter(c=>c.path==='/api/project-memory').length;
  const choose=async (chooser,words)=>{
    const option=chooser.locator('option').filter({hasText:words});
    await option.waitFor({state:'attached'});
    await chooser.selectOption(await option.getAttribute('value'));
  };
  await choose(picker,previous);
  await seen(offer,/将替代.*v1/);
  await modePicker.selectOption('hypothesis');await offer.waitFor({state:'hidden'});
  await modePicker.selectOption('decision');assert.equal(await picker.inputValue(),'');
  await choose(picker,previous);
  await offer.locator('input').fill(reason);
  await seen(submit,/确认更新决定/);
  await shot('inline');
  assert.equal(writes().length,count);
  assert.equal(calls.filter(c=>c.path==='/api/project-memory').length,reads,'typing and choosing reuse recent records');
  await tab('experiments');await tab('memory');
  await seen(offer,/将替代.*v1/);
  assert.equal(await input.inputValue(),first);
  assert.equal(await offer.locator('input').inputValue(),reason);
  await q('[data-memory-filter]').selectOption('progress');
  await seen(offer,/请核对后重选/);
  assert.ok(await submit.isDisabled());
  await input.press('Control+Enter');assert.equal(writes().length,count);
  await q('[data-memory-filter]').selectOption('');
  await seen(offer,/将替代.*v1/);
  assert.equal(await offer.locator('input').inputValue(),reason);
  await submit.click();await seen(receipt,/决定已更新.*v2/s);
  assert.equal(await receipt.getAttribute('data-record'),originalId);
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),draft=chat.locator('.pc-compose textarea');
  const ask=async words=>{await draft.fill(words);await chat.locator('.pc-compose [type=submit]').click();};
  const preview=chat.locator('.pc-journal'),chooseInChat=preview.locator('[data-decision] select');
  await ask(next);await choose(chooseInChat,first);
  await preview.locator('[data-pj-cancel]').click();
  assert.equal(await draft.inputValue(),next);
  await ask(next);
  await page.setViewportSize({width:390,height:844});
  await choose(chooseInChat,first);await seen(preview,/将替代.*v2/);
  assert.equal(await preview.locator('[name=decisionReason]').inputValue(),'');
  await shot('chat-mobile');
  await preview.locator('[type=submit]').click();
  await seen(chat.locator('.pj-receipt'),/决定已更新.*手记 v3/s);
  await ask('现在的决定是什么？');const reply=chat.locator('.pc-assistant').last();
  await seen(reply,/延长观察到周五/);
  assert.match(await reply.innerText(),/单独整理版位/);
  assert.doesNotMatch(await reply.innerText(),/保留策略 B 再观察/);
  await chat.locator('[data-dismiss]').click();
  await page.setViewportSize({width:1360,height:840});
  await page.goto(projects+'/'+id+'/memory/'+originalId+'/v3');
  await seen(q('.vm-note'),/延长观察到周五/);
  await seen(q('.vm-note'),/对话手记/);
  await page.goto(projects+'/'+id+'/memory/'+originalId+'/v2');
  await seen(q('.vm-note'),/先核对游戏版位/);
  await shot('version');
  if(query){
    const delta=writes().slice(count).map(w=>JSON.parse(w.body));
    assert.deepEqual(delta.map(c=>[c.op,c.id,c.baseVersion,c.via,c.reason]),
      [['supersede',originalId,1,undefined,reason],['supersede',originalId,2,'chat',undefined]]);
    const after=await query();
    assert.equal(after.revision,before.revision);assert.deepEqual(after.records.demands,before.records.demands);
  }
  assert.deepEqual(calls.filter(c=>c.method!=='GET'&&/workspace|assistant|agent/.test(c.path)),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' inline decision → named earlier thread → chat continuation; new default, cancellation, reason, v1→v3, historical provenance and unchanged project');
};
