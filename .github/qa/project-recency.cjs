const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function recency(page,projects,out,query){
  const id=query?5310:1001,mode=query?'sqlite':'demo',base=projects+'/'+id,q=s=>page.locator(s);
  if(query){
    const row={id,title:'每周进度',owner:'',state:'开发中',cat:'广告体验',priority:'P1 高',
      created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const messages=[],errors=[],operations=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    if(r.url().includes('/api/project-memory'))messages.push(new URL(r.url()).searchParams.get('view'));
    if(r.method()==='POST'&&/\/api\/(?:workspace|assistant|agent)/.test(r.url()))operations.push(r.url());
  });
  const silentRecovery=()=>page.evaluate(async id=>{
    const broadcast=ProjectSync.announce;
    ProjectSync.announce=()=>{};
    try{
      await FlowMemoryStore.open(rows.find(n=>n.id===id)).save({op:'add',kind:'progress',text:'项目已恢复'});
    }finally{ProjectSync.announce=broadcast;}
  },id);
  const agent=q('#project-inbox[open]'),retained='还没发出的讨论内容';
  const gone=/状态依据已变化，未带入旧建议/;
  const seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  await page.goto(base+'/docs');
  await q('.vw-index').waitFor();
  const write=async (first,n)=>page.evaluate(async ({id,first,n})=>{
    const row=rows.find(r=>r.id===id),store=FlowMemoryStore.open(row);
    if(first)await store.save({op:'add',kind:'progress',text:first});
    for(let i=0;i<n;i++)await store.save({op:'add',kind:'progress',text:'跟进对账与素材 '+(i+1)});
  },{id,first,n});
  const review=async size=>{
    const check=await page.evaluate(async id=>{
      const row=rows.find(r=>r.id===id),data=(await FlowMemoryStore.attention([row]))[0];
      const answer=await ProjectAttention.reply(row);
      return {hints:data.items.filter(n=>n.hint).map(n=>n.hint),limited:data.limited,reply:JSON.stringify(answer).includes('手记提到「暂停」')};
    },id);
    messages.length=0;
    await page.goto(base);
    await q('.vm-brief, [data-memory-brief]:not(:empty)').first().waitFor();
    if(typeof size==='number')await q('[data-va-inline]').filter({hasText:'手记提到「暂停」'}).waitFor();
    const inline=(await q('[data-va-inline]').textContent()).includes('手记提到「暂停」');
    const expect=typeof size==='number';
    assert.equal(check.limited,false);
    assert.equal(check.reply,expect,'question after '+size);
    assert.equal(inline,expect,'overview after '+size);
    if(expect)assert.deepEqual(check.hints,['暂停']);
    if(expect&&query)assert.equal(messages.filter(v=>v==='attention').length,Number(size>40),'review only if earlier open notes are outside this page');
    if(size===45){
      await page.screenshot({path:join(out,'recency-'+mode+'-long.png')});
      await silentRecovery();
      await q('[data-va-inline] [data-kind=state] [data-va=act]').click();
      await seen(q('#toast'),gone);
      assert.equal(await agent.count(),0);
      await q('[data-va-inline] [data-kind=state]').waitFor({state:'hidden'});
    }
    await page.goto(base+'/docs');await q('.vw-index').waitFor();
  };
  await write('项目已暂停',0);await review(0);
  await write('',9);await review(9);
  await write('',36);await review(45);
  await write(query?'研发已开工':'今天开始实验',0);await review('superseded');
  await write('项目已暂停',0);
  await page.goto(base+'/memory');
  const propose=q('.vm-note [data-memory=propose]');
  await propose.waitFor();assert.equal(await propose.count(),1);
  await q('.vm-form textarea').fill(retained);
  await silentRecovery();await propose.click();
  await seen(q('#toast'),gone);
  await propose.waitFor({state:'hidden'});
  assert.equal(await agent.count(),0);
  assert.equal(await q('.vm-form textarea').inputValue(),retained);
  await q('.v-heading [data-agent-chat]').click();
  const bar=agent.locator('.pc-compose'),input=bar.locator('textarea');
  await input.fill('项目已暂停');await bar.locator('[type=submit]').click();
  await agent.locator('.pc-journal [type=submit]').click();
  const button=agent.locator('[data-pj-status]');
  await button.waitFor();await input.fill(retained);await silentRecovery();
  await button.click();
  await seen(agent,gone);assert.equal(await input.inputValue(),retained);
  assert.equal(await button.count(),0);
  assert.deepEqual(operations,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' state survives 45 unrelated updates, all three shortcuts recheck a new independent thread even without a broadcast');
};
