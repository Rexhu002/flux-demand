const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function convert(page,projects,out,query){
  const id=query?5440:1001,mode=query?'sqlite':'demo',p=projects+'/'+id,q=s=>page.locator(s),errors=[],external=[];
  const project=q('.v-heading [data-agent-chat]'),talk=q('#project-inbox[open]'),type=talk.locator('.pc-compose textarea');
  const preview=talk.locator('.pc-journal'),receipt=talk.locator('.pj-receipt').last(),make=receipt.locator('[data-pj-follow]');
  const dialog=q('#feedback-form'),field=dialog.locator('[name=text]'),save=dialog.locator('[type=submit]').first();
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('dialog[open],.pc-log,.pj-receipt,.feedback-fields')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className));
    assert.deepEqual(overflow,[]);
    await page.screenshot({path:join(out,'convert-'+mode+'-'+name+'.png')});
  };
  const notes=async()=>page.evaluate(async id=>{
    const handle=FlowMemoryStore.open(rows.find(r=>r.id===id));return (await handle.load({limit:40})).items;
  },id);
  const count=async()=>page.evaluate(id=>feedbackRecords().filter(f=>f.demandId===id).length,id);
  const journal=async(text,kind='blocker')=>{
    await type.fill(text);await talk.locator('.pj-save').click();
    await preview.locator('[name=kind]').selectOption(kind);
    await preview.locator('[type=submit]').click();await receipt.waitFor();
    await type.waitFor();
    return (await notes()).find(n=>n.text===text);
  };
  const change=async(n,withdraw)=>page.evaluate(async([id,ref,withdraw])=>{
    await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({id:ref.id,baseVersion:ref.version,
      ...(withdraw?{op:'withdraw'}:{op:'correct',kind:ref.kind,text:'已核实回传，新的问题是对照组缺少一天。'})});
  },[id,n,withdraw]);
  const initial='回传延迟，明天复查两个版位的消耗。',edit='核对两个版位回传与报表的差额',unsent='再确认一遍基线';
  if(query){
    const row={id,title:'推荐卡排序跟进',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',updated:'2026-12-05',
      sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
  page.on('request',req=>{if(req.method()==='POST'&&/\/api\/(assistant\/chat|agent\/|experiment-data)/.test(req.url()))external.push(req.url());});
  await page.goto(p);await project.click();await type.waitFor();
  const base=await count(),ref=await journal(initial);
  assert.ok(ref&&ref.version===1);
  assert.equal(await make.count(),1,'direct follow-up on the receipt');
  assert.equal(await make.innerText(),'转为跟进');
  await shot('receipt');
  await type.fill(unsent);
  await make.evaluate(b=>{b.click();b.click();});
  await field.waitFor();
  assert.equal(await talk.count(),0);
  assert.equal(await count(),base);
  assert.equal(await field.inputValue(),initial);
  assert.equal(await dialog.locator('[name=demandId]').inputValue(),String(id));
  assert.match(await dialog.innerText(),/项目记忆 · v1/);
  await field.fill(edit);await save.click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await count(),base+1);
  const task=await page.evaluate(t=>feedbackRecords().find(f=>f.text===t),edit);
  assert.deepEqual(task.sourceMemory,{id:ref.id,version:1});
  assert.equal(task.status,'待跟进');
  await project.click();assert.equal(await type.inputValue(),unsent);
  assert.equal(await make.count(),0);
  await receipt.getByRole('button',{name:/跟进 · 待跟进/}).click();
  const link=p+'/follow/f-'+task.id;
  await page.waitForURL(link);
  await q('.v-matched[data-v-task="f-'+task.id+'"]').waitFor();
  await q('.v-matched a[href*="/memory/"]').first().click();
  const card=q('.vm-note[data-record="'+ref.id+'"]');
  await card.waitFor();
  const action=card.locator('a[href*="/follow/"]');
  assert.equal(await action.getAttribute('href'),new URL(link).hash);
  await action.click();await page.waitForURL(link);
  await page.setViewportSize({width:390,height:844});
  await project.click();
  const second=await journal('怀疑是新老用户的流量结构不同','hypothesis');
  assert.match(await make.innerText(),/复核/);
  await shot('mobile');
  await make.click();await field.waitFor();
  assert.match(await field.inputValue(),/^核对假设：怀疑是新老用户/);
  assert.match(await dialog.innerText(),/待验证/);
  await shot('draft');
  await field.fill('先核实新用户的分配方式');await change(second,true);
  await save.click();
  const error=dialog.locator('[role=alert]');
  await error.filter({hasText:/手记已变化|已撤回/}).waitFor();
  assert.equal(await count(),base+1);
  assert.equal(await field.inputValue(),'先核实新用户的分配方式');
  await shot('withdrawn');
  await field.fill('核对假设：怀疑是新老用户的流量结构不同');
  await dialog.locator('[data-close]').click();
  await dialog.waitFor({state:'hidden'});
  await page.setViewportSize({width:1360,height:840});
  await project.click();
  const third=await journal('回传还需排查');
  await change(third,false);
  await make.click();
  await talk.getByText(/手记已变化|请先核对最新手记/).first().waitFor();
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await count(),base+1);
  if(!query){
    // Two incoming items. Retain edits across choices but do not carry the
    // request for a follow-up from the message into the model suggestion.
    await talk.locator('[data-dismiss]').click();
    await page.goto(p+'/memory');
    const open=q('.vm-library [data-intake]'),review=q('.vi-dialog[open]');
    const option=review.locator('[name=follow]'),text=review.locator('textarea'),choice=review.locator('[name=choice]');
    const add=review.locator('[type=submit]'),hypothesis='可能与素材样式相关，要核对分层。';
    await open.click();await choice.selectOption('1');
    await text.fill(hypothesis);await choice.selectOption('0');
    assert.equal(await option.isChecked(),false);
    const edited='两个版位的对账结果请分别核对';
    await text.fill(edited);await option.check();await choice.selectOption('1');
    assert.equal(await option.isChecked(),false);
    assert.equal(await text.inputValue(),hypothesis);
    await choice.selectOption('0');assert.equal(await option.isChecked(),true);
    await shot('intake');
    await add.evaluate(b=>{b.click();b.click();});await field.waitFor();
    assert.equal(await field.inputValue(),edited);
    assert.equal(await count(),base+1);
    const m=(await notes()).find(n=>n.text===edited);
    assert.equal(m.origin.kind,'message');
    await field.fill('下次核对两个版位差异');await save.click();await dialog.waitFor({state:'hidden'});
    assert.equal(await count(),base+2);
    assert.deepEqual(await page.evaluate(()=>feedbackRecords().find(f=>f.text==='下次核对两个版位差异').sourceMemory),
      {id:m.id,version:1});
    await review.locator('.vi-kind').waitFor();
    assert.equal(await text.inputValue(),hypothesis);assert.equal(await option.isChecked(),false);
    await page.setViewportSize({width:390,height:844});
    await option.check();await shot('review');await add.click();await field.waitFor();
    assert.equal(await field.inputValue(),'核对假设：'+hypothesis);
    await dialog.locator('[data-close]').click();await dialog.waitFor({state:'hidden'});
    assert.equal((await notes()).find(n=>n.text===hypothesis).state,'open');
    await open.click();
    await option.check();await review.locator('[data-vi=skip]').click();
    await review.locator('[data-vi=ignore]').click();await review.locator('.vi-kind').waitFor();
    assert.equal(await dialog.isVisible(),false);
    assert.equal(await option.isChecked(),false);
    await add.click();await review.waitFor({state:'hidden'});
    assert.equal(await count(),base+2);
    assert.equal(await dialog.isVisible(),false);
  }
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' journal to reviewed follow-up, exact task, edited wording and unsent text, hypothesis, withdrawal and correction, mobile');
};
