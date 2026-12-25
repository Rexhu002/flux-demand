const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function switching(page,projects,out,query){
  const id=query?'5371':'1001',other=query?'1001':'1005',mode=query?'sqlite':'demo';
  const agent=page.locator('#project-inbox[open]'),select=agent.locator('[data-talk-scope]'),
    compose=agent.locator('.pc-compose'),input=compose.locator('textarea'),submit=compose.locator('[type=submit]');
  const open=async()=>{await page.locator('.v-heading [data-agent-chat]').click();await input.waitFor();};
  const to=async key=>{await select.selectOption(key);assert.equal(await select.inputValue(),key);};
  const expectDraft=async text=>assert.equal(await input.inputValue(),text);
  const posts=[],errors=[];
  if(query){
    const row={id:+id,title:'本页草稿验证',owner:'',state:'开发中',cat:'广告体验',priority:'P1 高',
      created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:id,v:row}]});
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['test']}}));
    await page.route('**/api/assistant/chat**',r=>r.fulfill({json:{answer:'没有请求模型'}}));
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push([new URL(r.url()).pathname,r.postData()]);});
  const a='  分区还在核对，先记在本页\n缺少 12-14 的结果 <未确认>  ',b='别的实验，需要跟进样本 741',global='所有需求里的分享提纲';
  await page.goto(projects+'/'+id);
  await open();
  await input.fill(a);
  await to(other);await expectDraft('');
  assert.doesNotMatch(await agent.innerText(),/分区还在核对/);
  assert.match(await select.locator('option[value="'+id+'"]').innerText(),/草稿/);
  await input.fill('AD-'+id+' 项目目前是什么状态？');await submit.click();
  await agent.getByText(/有未发送的草稿/).waitFor();
  assert.equal(await select.inputValue(),other);
  await input.fill(b);
  await to(id);await expectDraft(a);
  assert.doesNotMatch(await agent.innerText(),/别的实验/);
  await agent.locator('[data-talk=current]').click();
  await agent.locator('.pc-assistant').filter({hasText:'项目状态核对'}).waitFor();
  await expectDraft(a);
  await agent.locator('[data-dismiss]').click();
  await page.goto(projects+'/'+other);await open();await expectDraft(b);
  assert.equal(await agent.locator('.pc-assistant').count(),0);
  await to('');await expectDraft('');
  await input.fill(global);
  await to(id);await expectDraft(a);
  await to('');await expectDraft(global);
  await to(other);await expectDraft(b);
  await input.fill('');await to('');await to(other);await expectDraft(global);
  await input.fill('');await to('');await expectDraft('');
  await to(id);await expectDraft(a);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:join(out,'switching-'+mode+'-mobile.png')});
  assert.ok(await input.evaluate(e=>e.clientHeight+2>=e.scrollHeight));
  await input.fill('当前项目已暂停');
  await submit.click();await agent.locator('.pc-journal [type=submit]').click();
  await agent.locator('.pj-receipt [data-pj-status]').click();
  await agent.locator('.pc-prepared').waitFor();
  await to(other);await expectDraft('');
  assert.equal(await agent.locator('.pc-prepared').count(),0);
  await input.fill(b);
  await to(id);await expectDraft('状态改为暂停');
  assert.match(await agent.locator('.pc-prepared').innerText(),/手记 v1/);
  await agent.locator('[data-pc-discard]').click();await to(other);await expectDraft(b);
  if(query){
    await agent.locator('[data-talk-mode]').selectOption('ai');
    await agent.locator('.pc-context summary').waitFor();
  }
  await to(id);await expectDraft('');
  if(query)assert.equal(await agent.locator('[data-talk-mode]').inputValue(),'local');
  await input.fill(a);
  await to(other);
  await page.reload();await open();await expectDraft('');
  await to(id);await expectDraft('');
  const browserState=await page.evaluate(()=>[JSON.stringify(localStorage),JSON.stringify(sessionStorage)]);
  assert.doesNotMatch(JSON.stringify([posts,browserState]),/分区还在核对|样本 741|分享提纲/);
  assert.deepEqual(posts.filter(([p])=>/agent|assistant|workspace/.test(p)),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' project-local unsent text and protected prefill, scope conflict, no transfer to model, storage or network');
};
