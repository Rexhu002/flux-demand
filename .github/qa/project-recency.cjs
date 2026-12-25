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
  await agent.locator('[data-dismiss]').click();
  await write('项目已暂停',0);
  await page.goto(base);
  const bring=q('[data-va-inline] [data-kind=state] [data-va=act]');
  const send=bar.locator('[type=submit]'),guard=agent.locator('.pc-template-guard');
  await bring.waitFor();
  await q('.v-heading [data-agent-chat]').click();
  await input.fill(retained);
  await agent.locator('[data-dismiss]').click();
  await bring.click();
  await seen(guard,/带入「暂停」/);assert.equal(await input.inputValue(),retained);
  await guard.locator('button').first().click();
  assert.equal(await input.inputValue(),retained);
  await agent.locator('[data-dismiss]').click();await bring.click();
  await guard.locator('button').last().click();
  await seen(agent.locator('.pc-prepared'),/手记 v1/);
  assert.equal(await input.inputValue(),'状态改为暂停');
  await agent.locator('[data-talk=progress]').click();
  await agent.locator('.pc-assistant').last().waitFor();
  await agent.locator('[data-dismiss]').click();
  await q('.v-heading [data-agent-chat]').click();
  await seen(agent.locator('.pc-prepared'),/手记 v1/);
  await silentRecovery();
  await send.click();await seen(agent,/状态依据已变化，未生成建议/);
  assert.equal(await send.isDisabled(),true);
  assert.equal(await input.inputValue(),'状态改为暂停');
  await input.press('Enter');
  assert.deepEqual(operations,[]);
  await page.screenshot({path:join(out,'recency-'+mode+'-prevented.png')});
  await agent.locator('.pc-prepared [data-pc-source]').click();
  await page.waitForURL(/\/memory\/[^/]+\/v1$/);
  await seen(q('.vm-note'),/项目已暂停/);
  await q('.v-heading [data-agent-chat]').click();
  await agent.locator('[data-pc-discard]').click();
  assert.equal(await input.inputValue(),'');
  await input.fill('状态改为暂停');
  assert.equal(await send.isDisabled(),false);
  assert.equal(await agent.locator('.pc-prepared').count(),0);
  await input.fill('');
  await agent.locator('[data-dismiss]').click();
  await write('项目已暂停',0);
  await page.goto(base);await bring.click();await seen(agent.locator('.pc-prepared'),/手记 v1/);
  assert.equal(await send.innerText(),'生成建议');
  await page.screenshot({path:join(out,'recency-'+mode+'-prepared.png')});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await agent.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
  await page.screenshot({path:join(out,'recency-'+mode+'-prepared-mobile.png')});
  if(query){
    const attention=url=>url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='attention';
    await page.route(attention,r=>r.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
    await send.click();await seen(agent,/暂时无法读取项目提醒/);
    assert.equal(await input.inputValue(),'状态改为暂停');assert.equal(await input.isEditable(),true);
    assert.equal(await send.isDisabled(),false);
    let arrive,release;
    const started=new Promise(r=>{arrive=r;}),resume=new Promise(r=>{release=r;});
    await page.route(attention,async r=>{arrive();await resume;return r.continue();},{times:1});
    await send.click();await started;
    await agent.locator('[data-dismiss]').click();
    const done=page.waitForResponse(r=>attention(new URL(r.url())));
    release();await done;
    await q('.v-heading [data-agent-chat]').click();await seen(agent.locator('.pc-prepared'),/手记 v1/);
    assert.deepEqual(operations,[]);
  }
  await send.click();
  await seen(agent,/已生成预览/);
  assert.equal(operations.length,Number(!!query));
  if(query)assert.equal((await query()).records.demands.find(r=>r.id===id).state,'开发中');
  const card=agent.locator('[data-suggestion]').filter({has:page.locator('[data-pi=source]')});
  const openSource=card.locator('[data-pi=source]');
  await seen(openSource,/手记 v1/);
  assert.equal(await card.count(),1);
  await page.screenshot({path:join(out,'recency-'+mode+'-linked.png')});
  await silentRecovery();
  await card.locator('[data-pi=approve]').click();
  await seen(card,/依据已变化/);
  assert.equal(await card.locator('[data-pi=approve],[data-pi=revise]').count(),0);
  assert.equal(await page.evaluate(id=>rows.find(r=>r.id===id).state,id),query?'开发中':'实验中');
  await page.screenshot({path:join(out,'recency-'+mode+'-changed.png')});
  await card.locator('[data-pi=reject]').click();
  await seen(agent,/已忽略建议/);
  await agent.locator('[data-tab=history]').click();
  await seen(card,/已忽略/);
  await openSource.click();
  await page.waitForURL(/\/memory\/[^/]+\/v1$/);
  await seen(q('.vm-note'),/项目已暂停/);
  const former=page.url();
  await write('项目已暂停，等待复核',0);
  await page.goto(base);await bring.click();
  await send.click();await seen(agent,/已生成预览/);
  await page.setViewportSize({width:1360,height:840});
  await card.locator('[data-pi=approve]').click();
  await seen(agent,/需求状态已更新/);
  assert.equal(await page.evaluate(id=>rows.find(r=>r.id===id).state,id),'暂停');
  if(query)assert.equal((await query()).records.demands.find(r=>r.id===id).state,'暂停');
  await agent.locator('[data-tab=history]').click();
  await seen(card,/已更新/);
  await page.screenshot({path:join(out,'recency-'+mode+'-handled.png')});
  await card.filter({hasText:'已更新'}).locator('[data-pi=source]').click();
  await page.waitForURL(/\/memory\/[^/]+\/v1$/);
  assert.notEqual(page.url(),former);
  await seen(q('.vm-note'),/等待复核/);
  const actual=page.url();
  const historyCalls=[];
  page.on('request',r=>{
    const u=new URL(r.url());
    if(r.method()==='GET'&&u.pathname==='/api/agent/v1/suggestions'&&u.searchParams.get('view')==='history')
      historyCalls.push(u.searchParams);
  });
  if(query){
    // All calls go to the disposable SQLite host. Put the real approval
    // behind more than one page of unrelated rejected status suggestions.
    await page.evaluate(async id=>{
      const post=async (path,body)=>{
        const r=await fetch('/api/agent/v1/suggestions'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        if(!r.ok)throw Error('receipt setup '+r.status);
        return r.json();
      };
      for(let i=0;i<23;i++){
        const s=await post('',{schemaVersion:1,eventId:'later-'+i,target:{demandId:String(id)},
          action:'demand.status',evidenceType:'statement',values:{state:'待排期'}});
        await post('/'+s.id+'/decision',{decision:'reject',version:1});
      }
    },id);
  }
  const askHistory=async()=>{
    await page.goto(base);
    const form=q('.vm-form'),output=q('.vm-output');
    await form.locator('textarea').fill('上次为什么暂停？');
    assert.equal(await form.locator('[type=submit]').innerText(),'提问');
    await form.locator('[type=submit]').click();
    await seen(output,/最近一次状态变更/);
    assert.equal(await output.locator('[data-memory=draft],[data-memory=propose]').count(),0);
    return output;
  };
  const oldCount=operations.length;
  const result=await askHistory();
  await seen(result,/等待复核/);
  if(query)assert.equal(historyCalls.filter(p=>p.has('statusAt')).length,1);
  const processed=agent.locator('[data-suggestion]');
  await result.locator('[data-memory^=receipt-]').click();
  await seen(processed,/已更新/);assert.equal(await processed.count(),1);
  await agent.locator('[data-pi=history]').click();
  await seen(processed,/已忽略/);
  if(query){
    assert.equal(await processed.count(),20);
    assert.equal(await processed.filter({hasText:'已更新'}).count(),0);
  }
  await agent.locator('[data-dismiss]').click();
  await q('.vm-form textarea').fill('现在是什么状态？');
  await q('.vm-form [type=submit]').click();
  await seen(result,/项目状态核对/);
  await result.locator('[data-vm-continue="上次状态变更"]').click();
  await seen(result,/最近一次状态变更/);
  await seen(result,/等待复核/);
  if(query){
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['stub']}}));
    await page.route('**/api/assistant/chat**',r=>r.fulfill({json:{model:'stub',answer:'不应请求模型'}}));
  }
  await q('.v-heading [data-agent-chat]').click();
  if(query)await agent.locator('[data-talk-mode]').selectOption('ai');
  const answer=agent.locator('.pc-assistant').last();
  const askAgent=async text=>{await agent.locator('.pc-compose textarea').fill(text);await send.click();};
  await agent.locator('[data-talk=current]').click();await seen(answer,/项目状态核对/);
  await askAgent('谁改的？');
  await seen(answer,/最近一次状态变更/);await seen(answer,/等待复核/);
  await askAgent('暂停了几次？');await seen(answer,/进入「暂停」 · 1 次/);
  await askAgent('上次是谁把项目改成暂停的？');
  await seen(answer,/最近一次状态变更/);await seen(answer,/等待复核/);
  await seen(answer,query?/owner 确认/:/Rex（演示） 确认/);
  assert.equal(await answer.locator('[data-pc-write],[data-pj-status]').count(),0);
  await page.screenshot({path:join(out,'recency-'+mode+'-reason.png')});
  await answer.locator('[data-pc-source]').filter({hasText:'处理记录'}).click();
  await seen(processed,/已更新/);assert.equal(await processed.count(),1);
  await processed.locator('[data-pi=source]').click();
  await page.waitForURL(actual);
  assert.equal(operations.length,oldCount);
  await page.goto(base+'/history/change');
  const line=q('.vs-entry').filter({hasText:'→ 暂停'});
  const source=line.locator('a').filter({hasText:'依据手记 v1'});
  await source.waitFor();
  if(query){
    assert.ok(historyCalls.at(-1).has('statusAt'));
    assert.ok(historyCalls.every(p=>!p.has('page')||p.get('page')==='1'));
  }
  assert.equal(await line.count(),1);
  await seen(line,/确认/);
  assert.equal(await q('.vs-entry').filter({hasText:/已忽略|已更新/}).count(),0);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await line.evaluate(e=>e.scrollWidth<=e.clientWidth+2));
  await line.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(out,'recency-'+mode+'-story.png')});
  await source.click();await page.waitForURL(actual);
  await seen(q('.vm-note'),/等待复核/);
  await page.goto(base+'/history/changes');
  await seen(q('.v-history .v-change'),/确认需求状态/);
  assert.equal(await q('.v-change').filter({hasText:'确认需求状态'}).count(),1);
  await seen(q('.demand-timeline'),/→ 暂停/);
  const approvals=operations.length;
  await page.evaluate(async ({id,thread})=>{
    await FlowMemoryStore.open(rows.find(n=>n.id===id)).save({id:thread,op:'withdraw',baseVersion:1});
  },{id,thread:actual.split('/').at(-2)});
  await page.goto(base+'/history/change');
  await source.click();await page.waitForURL(actual);
  await seen(q('.vm-edition'),/引用版本 v1.*已撤回/);
  const withdrawn=await askHistory();
  await seen(withdrawn,/原手记已撤回/);
  assert.doesNotMatch(await withdrawn.innerText(),/等待复核/);
  if(query){
    const confirm=url=>url.pathname==='/api/project-memory'&&url.searchParams.has('revision');
    await page.route(confirm,rt=>rt.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
    await withdrawn.locator('[data-memory=recheck]').click();await seen(withdrawn,/对应版本暂时无法读取/);
    assert.doesNotMatch(await withdrawn.innerText(),/等待复核|原手记已撤回/);
    await page.route(confirm,rt=>rt.fulfill({status:403,json:{error:'denied'}}),{times:1});
    await withdrawn.locator('[data-memory=recheck]').click();await seen(withdrawn,/可见权限已变化/);
    assert.doesNotMatch(await withdrawn.innerText(),/等待复核|owner 确认/);
  }
  assert.equal(operations.length,approvals);
  assert.equal(await page.evaluate(id=>rows.find(r=>r.id===id).state,id),'暂停');
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' status after 45 updates, preserve drafts, protect prefill, send and approval, reject and retry, exact history links');
};
