const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function reconcile(page,projects,out,query){
  const id=query?5447:1001,mode=query?'sqlite':'demo',p=projects+'/'+id,q=s=>page.locator(s);
  const errors=[],external=[],reviews=[],reads=[];
  if(query){
    const row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
  page.on('request',r=>{
    const u=new URL(r.url());
    if(r.method()==='POST'&&/\/api\/(assistant\/chat|agent\/|experiment-data)/.test(u.pathname))external.push(u.pathname);
    if(r.method()==='POST'&&u.pathname==='/api/workspace'&&r.postDataJSON()?.feedbackReview)reviews.push(r.postDataJSON());
    if(u.pathname==='/api/project-memory'&&u.searchParams.get('linked')==='1')reads.push(u.searchParams.get('ids'));
  });
  const capture=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    const wide=await page.evaluate(()=>[...document.querySelectorAll('body,dialog[open],.va-ops,.va-main,.feedback-fields,[data-recheck-source]')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className));
    assert.deepEqual(wide,[]);
    await page.screenshot({path:join(out,'reconcile-'+mode+'-'+name+'.png')});
  };
  const getTask=async key=>page.evaluate(({id,key})=>feedbackRecords().find(f=>f.sourceMemory?.id===key&&f.demandId===id),{id,key});
  const entry=q('.vm-form textarea'),submit=q('.vm-form [type=submit]'),receipt=q('.vm-saved'),inline=q('[data-va-inline]');
  const form=q('#feedback-form'),pick=form.locator('[data-use-review]'),panel=form.locator('[data-recheck-source]'),
    input=form.locator('[name=note]'),status=form.locator('[name=status]'),save=form.locator('[type=submit]').first();
  const add=async(text,wording)=>{
    await entry.fill(text);await submit.click();await receipt.filter({hasText:text}).waitFor();
    const key=await receipt.getAttribute('data-record');
    await receipt.locator('[data-memory=follow]').click();
    await form.locator('[name=text]').fill(wording);
    await form.locator('[name=dueDate]').fill(await page.evaluate(()=>reportToday()));
    await save.click();await form.waitFor({state:'hidden'});await entry.waitFor();return key;
  };
  const reveal=async()=>{
    const card=inline.locator('[data-kind=reconcile]');
    await inline.locator('.va-toggle').waitFor();
    if(!await card.count()&&!(await inline.locator('.va-modes').count()))await inline.locator('.va-toggle').click();
    await card.waitFor();return card;
  };
  await page.goto(p);
  const issue='目前卡在点击回传延迟',result='点击回传延迟已解决，数据已补齐';
  const text='核对两个版位的回传明细，确认分区已补齐';
  const key=await add(issue,text),task=await getTask(key);
  assert.equal(task.status,'待跟进');
  await entry.fill(result);await q('.vm-form [data-resolution] input').check();await submit.click();
  await receipt.filter({hasText:'阻塞已解决'}).waitFor();
  const box=await reveal();
  assert.match(await box.innerText(),/跟进仍为/);
  await box.locator('[data-va=evidence]').click();
  assert.equal(await box.locator('a[href$="/follow/f-'+task.id+'"]').count(),1);
  assert.equal((await getTask(key)).status,'待跟进');
  await capture('reminder');
  await box.locator('[data-feedback-check]').click();await pick.waitFor();
  assert.match(await panel.innerText(),/数据已补齐/);
  assert.equal(await status.inputValue(),'待跟进');
  const note='版位核对完成，无需继续排查。';
  await status.selectOption('跟进中');await input.fill(note);await pick.click();
  assert.equal(await status.inputValue(),'已处理');
  assert.equal((await getTask(key)).status,'待跟进');
  await pick.click();
  assert.equal(await status.inputValue(),'跟进中');
  assert.equal(await input.inputValue(),note);
  await pick.click();await capture('review');
  await save.click();await form.waitFor({state:'hidden'});
  assert.deepEqual((await getTask(key)).sourceMemory,{id:key,version:1});
  const updated=await getTask(key);
  assert.equal(updated.status,'已处理');
  assert.equal(updated.updates.length,1);
  assert.match(updated.updates[0].note,/核对项目记忆 v2 · 已解决/);
  assert.ok(updated.updates[0].note.includes(note));
  assert.ok(!updated.updates[0].note.includes(result));
  const hypothesis=await add('怀疑是不同用户的兴趣分布发生了变化','复核用户兴趣变化');
  await page.evaluate(async({id,hypothesis})=>{
    const h=FlowMemoryStore.open(rows.find(r=>r.id===id));
    await h.save({op:'verify',state:'refuted',id:hypothesis,baseVersion:1,result:'复核后两组用户构成相近'});
    for(let i=0;i<15;i++)await h.save({op:'add',kind:'progress',text:'对照分区排查 '+i});
  },{id,hypothesis});
  await page.reload();await entry.waitFor();
  const second=await reveal();
  assert.match(await second.innerText(),/假设已复核/);
  await page.goto(projects+'/attention');
  await q('.va-filters select').selectOption('reconcile');
  const cue=q('[data-va-board] [data-kind=reconcile]').filter({hasText:'复核用户兴趣变化'});
  await cue.waitFor();
  assert.ok(!await q('[data-va-board]').innerText().then(t=>t.includes(text)));
  if(query)assert.ok(reads.length>0);
  await page.setViewportSize({width:390,height:844});
  await cue.locator('[data-feedback-check]').click();await pick.waitFor();
  await capture('mobile');
  await input.fill('保留人工进展，先确认用户分布。');await pick.click();
  await page.evaluate(async({id,hypothesis})=>{
    const h=FlowMemoryStore.open(rows.find(r=>r.id===id));
    await h.save({op:'reopen',id:hypothesis,baseVersion:2});
  },{id,hypothesis});
  await save.click();
  await panel.filter({hasText:/手记仍在跟进/}).waitFor();
  assert.match(await panel.innerText(),/尚未保存.*保留/);
  assert.equal((await getTask(hypothesis)).status,'待跟进');
  assert.equal(await input.inputValue(),'保留人工进展，先确认用户分布。');
  assert.equal(await status.inputValue(),'待跟进');
  assert.equal(await pick.count(),0);
  await capture('reopened');
  await status.selectOption('跟进中');await save.click();await form.waitFor({state:'hidden'});
  const retained=await getTask(hypothesis);
  assert.equal(retained.status,'跟进中');
  assert.doesNotMatch(retained.updates[0].note,/已核对项目记忆/);
  assert.deepEqual(reviews.map(r=>r.feedbackReview),query?[{version:2,state:'resolved'},{version:2,state:'refuted'}]:[]);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  console.log('PASS '+mode+' reviewed blocker and hypothesis, exact task, separate completion, undo, original pointer, stale reopen, independent note, mobile');
};
