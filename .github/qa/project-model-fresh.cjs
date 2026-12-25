// Only isolated SQLite and a browser-intercepted mock model.
const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function modelFresh(page,projects,out,query){
  const id=7417,q=s=>page.locator(s),models=[],reads=[],errors=[],writes=[];
  const project=projects+'/'+id;
  const row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-11-01',
    updated:'2026-11-05',sidStart:'2026-12-03',placements:['feed'],sid:'local-demo',logs:[]};
  const save=async title=>query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:{...row,title}}]});
  await save(row.title);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const u=new URL(r.url());
    if(u.pathname==='/api/project-memory'&&u.searchParams.get('view')==='versions')reads.push(u.searchParams);
    if(r.method()==='POST'&&u.pathname!=='/api/assistant/chat')writes.push(u.pathname);
  });
  let changing=false;
  await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['mock-a']}}));
  await page.route('**/api/assistant/chat**',async r=>{
    models.push(r.request().postDataJSON());
    if(changing)await save('刚收到新版本');
    return r.fulfill({json:{model:'mock-a',answer:'模拟模型输出 '+models.length}});
  });
  const chat=q('#project-inbox[open]'),input=chat.locator('.pc-compose textarea');
  const send=chat.locator('.pc-compose [type=submit]'),last=chat.locator('.pc-assistant').last();
  const open=async()=>{
    await page.goto(project);await page.reload();
    await q('[data-v-feed] a').first().waitFor();
    await q('.v-heading [data-agent-chat]').click();
    await chat.locator('[data-talk-mode]').selectOption('ai');
    await chat.locator('[data-assistant-model]').waitFor();
  };
  const question='请帮我拟一份内部复盘的提纲';
  const submit=async()=>{await input.fill(question);await send.click();await last.waitFor();};
  await open();await save('新的项目概述');await submit();
  assert.equal(models.length,0,'a stale project without attachments must not be sent');
  const refresh=async()=>{
    const before=models.length;
    await last.locator('[data-pc-refresh]').click();
    await chat.locator('[data-pc-refresh]').waitFor({state:'detached'});
    await send.waitFor();
    assert.equal(models.length,before,'never replay a prompt');
  };
  assert.equal(await input.inputValue(),question);
  assert.match(await chat.innerText(),/未发送给公司 AI/);
  await refresh();
  assert.equal(await input.inputValue(),question);
  const seen=(node,pattern)=>node.filter({hasText:pattern}).last().waitFor({timeout:6000});
  changing=true;
  await submit();await seen(last,/问题已发送，回答已收起。项目版本或可见范围已变化/);
  assert.equal(models.length,1);
  assert.doesNotMatch(await chat.innerText(),/模拟模型输出 1/);
  assert.match(models[0].context,/新的项目概述/);
  assert.equal(models[0].project.id,id);assert.deepEqual(models[0].project.notes,[]);
  assert.equal(await input.inputValue(),question);
  await page.setViewportSize({width:375,height:770});
  await page.screenshot({path:join(out,'model-fresh-project.png')});
  changing=false;await refresh();
  await submit();await seen(last,/模拟模型输出 2/);
  assert.deepEqual(models[1].history,[]);
  assert.notEqual(models[0].project.version,models[1].project.version);
  await save('模拟草稿前有调整');
  await last.locator('[data-pc-write]').click();
  await seen(last,/项目已变化，原模型回答已收起/);
  assert.doesNotMatch(await chat.innerText(),/模拟模型输出 2/);
  assert.equal(await q('.vw-editor').count(),0);
  await refresh();assert.equal(models.length,2);
  await submit();await seen(last,/模拟模型输出 3/);
  assert.deepEqual(models[2].history,[]);
  await last.locator('[data-pc-write]').click();
  await q('.vw-editor textarea').waitFor();
  assert.match(await q('.vw-editor textarea').inputValue(),/公司 AI 生成.*模拟模型输出 3/s);
  assert.ok(reads.length>=9);assert.ok(reads.every(r=>r.get('shared')==='1'&&!r.has('threads')));
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  console.log('PASS model turns without notes, stale before sending, during response and before drafting, explicit re-read, no automatic resubmission');
};
