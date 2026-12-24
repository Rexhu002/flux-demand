const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function journal(page,projects,out,query){
  const mode=query?'sqlite':'demo',q=s=>page.locator(s),errors=[],calls=[],model=[];
  const seen=(scope,re)=>scope.filter({hasText:re}).first().waitFor();
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready);
    await q('#toast').waitFor({state:'hidden'});
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('#project-inbox[open],.pc-shell,.pc-journal,.pc-compose,.pc-tools')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className));
    assert.deepEqual(overflow,[]);
    await page.screenshot({path:join(out,'journal-'+mode+'-'+name+'.png')});
  };
  const id=query?5080:1001,project=projects+'/'+id,agent=q('#project-inbox[open]'),compose=agent.locator('.pc-compose'),preview=agent.locator('.pc-journal');
  const input=compose.locator('textarea'),type=preview.locator('[name=kind]'),note=preview.locator('textarea'),save=preview.locator('[type=submit]');
  const ask=async text=>{await input.fill(text);await compose.locator('[type=submit]').click();};
  const open=async()=>{await q('.v-heading [data-agent-chat]').click();await input.waitFor();};
  const close=async()=>{await agent.locator('[data-dismiss]').click();await agent.waitFor({state:'hidden'});};
  const receipts=agent.locator('.pj-receipt'),last=agent.locator('.pc-assistant').last();
  const posts=()=>calls.filter(c=>c.path==='/api/project-memory'&&c.method==='POST');
  let start;
  if(query){
    const row={id,title:'推荐卡排序问答',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});start=await query();
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['test']}}));
    await page.route('**/api/assistant/chat**',r=>{
      model.push(r.request().postDataJSON());return r.fulfill({json:{model:'test',answer:'测试模型给出的答复'}});
    });
  }
  page.on('pageerror',x=>{console.error(x.stack);errors.push(x.message);});
  page.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(path.startsWith('/api/'))calls.push({path,method:req.method(),body:req.method()==='POST'?req.postDataJSON():null});
  });
  await page.goto(project);
  await q('.top [data-agent-chat]').click();
  await ask('AD-'+id+' 记进展 核对分区');
  assert.equal(await note.inputValue(),'核对分区');
  assert.equal(await agent.locator('[data-talk-scope]').inputValue(),String(id));
  await preview.locator('[data-pj-cancel]').click();
  await close();await open();
  await ask('实验已经结束了吗？');
  await last.waitFor();assert.equal(await preview.count(),0);
  await seen(last,/普通实验统计起点/);
  await ask('卡在回传延迟，待核对版位');
  assert.equal(await type.inputValue(),'blocker');
  assert.equal(posts().length,0);
  await preview.locator('[data-pj-cancel]').click();
  assert.equal(await input.inputValue(),'卡在回传延迟，待核对版位');
  await input.fill('记录这个更完整的前因');
  await compose.locator('.pj-save').click();
  assert.equal(await type.inputValue(),'progress');
  await note.fill('我怀疑素材覆盖不足，需等待完整日。');
  await type.selectOption('hypothesis');
  await seen(preview,new RegExp('AD-'+id+'.*第 '+(query?1:2)+' 段'));
  await shot('preview');
  await page.setViewportSize({width:390,height:844});await shot('mobile');
  await page.setViewportSize({width:1360,height:840});
  if(query){
    // Drop only the HTTP receipt. The server has already committed the note.
    await page.route('**/api/project-memory?**',async r=>{
      if(r.request().method()!=='POST')return r.fallback();
      const response=await r.fetch();assert.equal(response.status(),200);await r.abort('failed');
    },{times:1});
    await save.click();
    await seen(preview,/未收到保存回执/);
    assert.equal(await note.inputValue(),'我怀疑素材覆盖不足，需等待完整日。');
  }
  await save.evaluate(b=>{b.click();b.click();});
  await seen(receipts,/待验证/);
  assert.equal(await receipts.count(),1);
  await shot('saved');
  if(query){
    assert.equal(posts().length,2);
    assert.deepEqual(posts()[0].body,posts()[1].body);
    assert.equal(posts()[0].body.via,'chat');
    assert.doesNotMatch(JSON.stringify(posts()),/回传延迟|实验已经结束/);
  }
  await ask('对话里记下了什么？');
  await seen(last,/素材覆盖不足/);
  await last.locator('[data-pc-source]').filter({hasText:'项目脉络'}).click();
  await page.waitForURL(/\/history\/chat$/);
  await seen(q('#project-space'),/素材覆盖不足/);
  assert.equal(await q('[data-vs-origin]').inputValue(),'chat');
  await shot('trail');
  await open();await receipts.first().locator('[data-pc-source]').click();
  await page.waitForURL(/\/memory\/[^/]+\/v1$/);
  await seen(q('.vm-note'),/对话手记/);
  assert.equal(await q('.vm-note').count(),1);
  await open();await ask('项目已暂停');
  assert.equal(await type.inputValue(),'progress');
  await save.click();await seen(receipts.last(),/进展/);
  await receipts.last().locator('[data-pj-status]').click();
  await page.waitForFunction(()=>document.querySelector('.pc-compose textarea')?.value==='状态改为暂停');
  assert.equal(await input.inputValue(),'状态改为暂停');
  await shot('status');
  await input.fill('AD-9999999 记一下：这条记录目标有误');
  await compose.locator('.pj-save').click();
  assert.equal(await preview.count(),0);
  await seen(agent,/选择一条与内容一致/);
  if(query){
    await agent.locator('[data-talk-mode]').selectOption('ai');
    await q('select[data-assistant-model]').waitFor();
    await ask('记一下：今天决定暂时不放量');
    assert.equal(await type.inputValue(),'decision');
    await save.click();await seen(receipts,/决定/);
    assert.equal(model.length,0);
    await ask('请整理实验项目要点');await seen(last,/测试模型给出的答复/);
    assert.equal(model.length,1);assert.doesNotMatch(JSON.stringify(model),/暂时不放量|项目已暂停|素材覆盖不足/);
    assert.equal((await query()).revision,start.revision);
    assert.deepEqual(calls.filter(c=>c.method==='POST'&&c.path!=='/api/project-memory'&&c.path!=='/api/assistant/chat'&&!c.path.includes('activity')),[]);
    assert.equal(posts().length,4);
  }else assert.deepEqual(calls.filter(c=>/assistant|workspace|agent|project-memory/.test(c.path)),[]);
  await close();await page.reload();await seen(q('.vm-note'),/素材覆盖不足/);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' chat → local note with confirmation, cancel, correction, stable source link, approval boundary, privacy and mobile');
};
