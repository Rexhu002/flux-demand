const assert=require('node:assert/strict');
const {join}=require('node:path');
// Human text only. The presenter proposes a local meeting draft. Nothing is
// applied to the project, notes, decisions or follow-up list on paste.
module.exports=async function minutes(page,projects,out,query){
  const id=query?5296:1001,base=projects+'/'+id,mode=query?'sqlite':'demo',q=s=>page.locator(s);
  if(query){
    const row={id,title:'推荐位复盘',owner:'',state:'开发中',cat:'广告体验',priority:'P1 高',
      created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const posts=[],errors=[];
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  const seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  const snap=async key=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(()=>document.fonts.ready);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),key);
    await page.screenshot({path:join(out,'minutes-'+mode+'-'+key+'.png')});
  };
  const commit=q('.vm-form [type=submit]'),input=q('.vm-form textarea'),select=q('.vm-form select');
  const editor=q('.vw-editor'),text=editor.locator('textarea'),list=q('.ve-doc');
  const item=line=>list.locator('[data-ve-line="'+line+'"]');
  const body='决定：本周保持现有策略\n阻塞：素材侧字段还没到\n待办：周五核对曝光差异\n假设：流量结构变化影响点击\n状态改为暂停';
  const labels=/决定 1.*阻塞 1.*待办 1.*待验证 1/;
  await page.goto(base);
  await input.waitFor();
  const before=query&&await query();
  const guard=()=>page.evaluate(id=>{
    const row=rows.find(r=>r.id===id);
    return JSON.stringify([row.state,row.experimentArms,row.sid,row.placements,row.owners,row.engineers]);
  },id);
  const original=await guard();
  await input.fill(body);
  assert.equal(await commit.innerText(),'整理纪要');
  await seen(q('.vm-hint'),labels);
  await select.selectOption('progress');assert.equal(await commit.innerText(),'记下');
  await select.selectOption('');assert.equal(await commit.innerText(),'整理纪要');
  await snap('capture');
  await commit.click();await editor.waitFor();
  assert.equal(await text.inputValue(),body);
  assert.equal(await editor.locator('[name=kind]').inputValue(),'会议纪要');
  assert.match(await editor.locator('[name=title]').inputValue(),/会议纪要 · /);
  await seen(editor.locator('[data-vw-minutes]'),labels);
  await text.fill('待办：只保留这一行');
  await seen(editor.locator('[data-vw-minutes]'),/^待办 1。/);
  await text.fill(body);
  await snap('draft');
  assert.ok(!posts.some(p=>/workspace|memory|assistant|agent/.test(p)));
  if(query)assert.equal((await query()).revision,before.revision);
  await editor.locator('[type=submit]').click();
  await item(2).locator('[data-ve=save]:enabled').waitFor();
  assert.equal(await list.locator('li').count(),4,'operational instructions never become tasks');
  assert.equal(await list.locator('a[href*="/memory/"]').count(),0);
  await item(1).locator('[data-ve=check]').click();await item(1).locator('[data-ve=back]').click();
  assert.ok(!posts.some(p=>/memory|assistant|agent/.test(p)));
  await snap('confirm');
  await item(2).locator('[data-ve=save]').click();
  await seen(item(2),/已收录 · 阻塞/);
  await item(1).locator('[data-ve=check]').click();await item(1).locator('[data-ve=save]').click();
  await seen(item(1),/已收录 · 决定/);
  await item(3).locator('[data-ve=follow]').click();
  const follow=q('#feedback-form');
  assert.equal(await follow.locator('[name=text]').inputValue(),'周五核对曝光差异');
  await follow.locator('[type=submit]').click();
  await seen(item(3),/待跟进 · 查看/);
  assert.ok(await item(4).locator('[data-ve=save]').isVisible());
  await item(2).locator('a').first().click();
  await seen(q('.vm-note'),/文档摘录.*v1 第 2 行/);
  const ask=async (t,re)=>{
    await input.fill(t);await commit.click();
    await seen(q('.vm-answer'),re);
  };
  await ask('卡在哪里？',/素材侧字段还没到/);
  await ask('现在的决定是什么？',/本周保持现有策略/);
  await ask('有哪些待办？',/周五核对曝光差异/);
  await ask('有哪些假设待验证？',/待验证/);
  assert.doesNotMatch(await q('.vm-answer').innerText(),/流量结构变化影响点击/);
  assert.equal(await guard(),original);
  await page.setViewportSize({width:390,height:844});
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),bar=chat.locator('.pc-compose'),send=bar.locator('[type=submit]');
  const speech='本周决定先不加量\n目前卡在权限\n我猜和素材有关\n下一步找研发核对';
  const foreign='AD-998877\n'+speech;
  await bar.locator('textarea').fill(foreign);
  await send.click();
  await seen(chat,/请先选择与纪要内容一致/);
  assert.equal(await bar.locator('textarea').inputValue(),foreign);
  assert.equal(await editor.count(),0);
  await bar.locator('textarea').fill(speech);
  await seen(send,/整理纪要/);
  await snap('mobile');
  await send.click();await editor.waitFor();
  assert.equal(await text.inputValue(),speech);
  await seen(editor.locator('[data-vw-minutes]'),/决定 1.*阻塞 1.*待验证 1.*待办 1/);
  await snap('phone-draft');
  await page.reload();await editor.waitFor();
  assert.equal(await text.inputValue(),speech);
  await q('[data-vw=cancel]').click();await q('.vw-index').waitFor();
  await page.goto(base);
  await input.fill('\n  会后补充\n决定：先验收\n待办：再约产品讨论');
  await commit.click();await editor.waitFor();
  assert.equal(await text.inputValue(),'\n  会后补充\n决定：先验收\n待办：再约产品讨论');
  assert.equal(await q('.vw-index .vw-item').filter({hasText:/继续草稿/}).count(),2,'a later draft must not overwrite unsent notes');
  assert.equal(await guard(),original);
  assert.ok(!posts.some(p=>/assistant|agent/.test(p)));
  if(query){
    const after=await query();
    const row=after.records.demands.find(n=>n.id===id);
    assert.equal(row.projectDocs.length,1);assert.equal(row.projectDocs[0].body,body);
    assert.equal(row.projectDocs[0].assistant,undefined);
    assert.ok(after.records.feedback.some(n=>n.sourceDoc?.id===row.projectDocs[0].id&&n.text==='周五核对曝光差异'));
    assert.equal(posts.filter(p=>p.endsWith('/project-memory')).length,2);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' text to editable minutes, deliberate extracts, project recall and linked follow-up, no implicit decision, mobile chat and no command');
};
