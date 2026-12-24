const {join}=require('node:path');
const assert=require('node:assert/strict');
// Local-only mock. Model A deliberately repeats the attachment in its answer.
module.exports=async function boundary(page,projects,out,query){
  const q=s=>page.locator(s),seen=(e,pat)=>e.filter({hasText:pat}).first().waitFor();
  const id=5119,uri=projects+'/'+id+'/memory',model=[],errors=[];
  const selected='今天决定保留两组再核对三个完整日',draft='还没整理好的想法',waiting='仅模拟待处理回答';
  const row={id,title:'推荐卡排序讨论',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
    updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
  await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  const start=(await query()).revision;
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['model-a','model-b']}}));
  let release;
  await page.route('**/api/assistant/chat**',async r=>{
    const body=r.request().postDataJSON();model.push(body);
    if(body.question===waiting)await new Promise(done=>{release=done;});
    return r.fulfill({json:{model:body.model,answer:'模型模拟回复 '+model.length+(body.context.includes(selected)?'，手记提到'+selected:'')}});
  });
  await page.goto(uri);
  const form=q('.vm-form');
  await form.locator('textarea').fill(selected);await form.locator('[type=submit]').click();
  await seen(q('.vm-output'),/保留两组/);
  const chat=q('#project-inbox[open]'),box=chat.locator('.pc-compose textarea'),last=chat.locator('.pc-assistant').last();
  const turn=async text=>{await box.fill(text);await chat.locator('.pc-compose [type=submit]').click();};
  const ask=async text=>{const no=model.length+1;await turn(text);await seen(last,new RegExp('模型模拟回复 '+no));};
  const open=async()=>{await chat.locator('.pc-context summary').click();await chat.locator('.pc-context label').filter({hasText:selected}).locator('input').check();};
  const picker=chat.locator('select[data-assistant-model]');
  await q('.v-heading [data-agent-chat]').click();await chat.locator('[data-talk-mode]').selectOption('ai');
  await picker.waitFor();
  await ask('请列出商量方案的顺序');
  await open();await ask('请按所附手记整理要点');
  assert.match(model[1].context,/保留两组/);
  await ask('这次只说明常规流程');
  await picker.selectOption('model-b');await ask('请说明文档模板');
  assert.equal(model[1].history.length,2);
  assert.deepEqual(model[2].history,[],'one-time references cannot leak via a model quote');
  assert.doesNotMatch(JSON.stringify(model[2]),/保留两组|所附手记/);
  assert.equal(model[3].model,'model-b');
  assert.deepEqual(model[3].history,[],'a different model does not receive an earlier conversation');
  await ask('再说说每一部分的重点');
  assert.deepEqual(model[4].history.map(t=>t.content),['请说明文档模板','模型模拟回复 4']);
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.pc-shell,.pc-log,.pc-tools,.pc-context,.pc-ai')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'boundary-'+name+'.png')});
  };
  await page.setViewportSize({width:390,height:844});
  await open();await seen(chat.locator('.pc-context summary'),/仅本轮附上 1/);
  await shot('select');
  await ask('请归纳勾选的项目手记');
  await seen(last,/附 1 条手记 · 仅本轮/);
  assert.match(await last.innerText(),/手记 1 · v1/);
  await shot('citation');
  await page.setViewportSize({width:1360,height:840});
  await open();
  const peer=await page.context().newPage();
  try{
    peer.setDefaultTimeout(5500);
    await peer.route('**/*',r=>new URL(r.request().url()).origin===new URL(uri).origin?r.continue():r.abort());
    await peer.goto(uri);
    const note=peer.locator('.vm-note').filter({hasText:selected}).first();
    const withdraw=note.locator('[data-memory=withdraw]');
    await withdraw.waitFor();
    const started=page.waitForRequest(r=>r.url().includes('/api/assistant/chat')&&r.postDataJSON().question===waiting);
    await turn(waiting);
    await started;
    await box.fill(draft);
    await withdraw.click();
    await peer.locator('.vm-dialog[open] [type=submit]').click();
    await peer.locator('.vm-dialog[open]').waitFor({state:'hidden'});
    await seen(chat,/原模型回答已收起/);
    await seen(chat.locator('.pc-context summary'),/已取消勾选/);
    assert.equal(await chat.locator('.pc-context input:checked').count(),0);
    const done=release;release=null;done();
    await seen(last,/本次回答已收起|所选记录已变化/);
    assert.equal(await box.inputValue(),draft);
    assert.doesNotMatch(await chat.innerText(),/模型模拟回复 7|保留两组/);
    assert.equal(await chat.locator('.pc-model').filter({hasText:/附 1 条手记/}).count(),0);
    await shot('withdrawn');
    await ask('只看当前状态');
    assert.doesNotMatch(JSON.stringify(model.at(-1)),/仅模拟待处理回答|保留两组|还没整理好的想法/);
    assert.equal(model.length,8);
    // Simulate another device. No broadcast reaches this conversation.
    await peer.evaluate(()=>{BroadcastChannel.prototype.postMessage=function(){};});
    const remote=async()=>{
      const local=peer.locator('.vm-form');
      await local.locator('textarea').fill(selected);await local.locator('[type=submit]').click();
      await withdraw.waitFor();
      await open();
    };
    const silentWithdrawal=async()=>{
      await withdraw.click();await peer.locator('.vm-dialog[open] [type=submit]').click();
      await peer.locator('.vm-dialog[open]').waitFor({state:'hidden'});
      await withdraw.waitFor({state:'hidden'});
    };
    await remote();
    await ask('按最新勾选的记录整理简报');
    await silentWithdrawal();
    await last.locator('[data-pc-write]').click();
    await seen(chat,/所选记录已变化/);
    await seen(last,/原模型回答已收起/);
    assert.equal(await q('.vw-editor:visible').count(),0);
    await remote();
    const sent=page.waitForRequest(r=>r.url().includes('/api/assistant/chat')&&r.postDataJSON().question===waiting);
    await turn(waiting);await sent;
    await silentWithdrawal();
    const resume=release;release=null;resume();
    await seen(last,/所选记录已变化/);
    assert.doesNotMatch(await chat.innerText(),/模型模拟回复 10|保留两组/);
    assert.equal(model.length,10);
    await turn('还有哪些群消息没收录？');
    await seen(last,/没有待收录的群消息/);
    assert.equal(model.length,10,'counts stay local even when a model is selected');
    assert.equal(await last.locator('[data-pc-write]').count(),0);
    await turn('最近如流群里说了什么？');
    await seen(last,/仅查人工收录的摘要/);
    assert.equal(model.length,10,'explicit history lookup must consult the local reviewed excerpts');
    await turn('这条被哪些文档引用了？');
    await seen(last,/还没有对应到一条手记/);
    assert.equal(model.length,10,'reverse citation lookup stays local when the previous turn has no eligible note');
    assert.equal((await query()).revision,start);
    assert.deepEqual(errors,[]);
  }finally{
    release?.();await peer.close();
  }
  console.log('PASS one-turn citations, model isolation, short history, withdrawal during reply and before draft with and without broadcast, mobile choice, preserved input, no project mutation');
};
