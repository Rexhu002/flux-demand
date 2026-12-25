const assert=require('node:assert/strict');
const {join}=require('node:path');
// A status lookup can see that the owner's note differs from the registered
// state. A pending change never becomes a factual answer, draft or AI prompt.
module.exports=async function present(page,projects,out,query){
  const id=query?5361:1001,mode=query?'sqlite':'demo',state=query?'开发中':'实验中',base=projects+'/'+id;
  const q=s=>page.locator(s),agent=q('#project-inbox[open]'),input=agent.locator('.pc-compose textarea');
  const output=q('.vm-output'),form=q('.vm-form'),answer=agent.locator('.pc-assistant').last();
  const seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  const screenshot=name=>page.screenshot({path:join(out,'present-'+mode+'-'+name+'.png')});
  if(query){
    const row={id,title:'状态核对样例',owner:'',state,cat:'广告体验',priority:'P1 高',logs:[],
      created:'2026-12-14',updated:'2026-12-15'};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['stub']}}));
    await page.route('**/api/assistant/chat**',r=>r.fulfill({json:{model:'stub',answer:'不应读取'}}));
  }
  const errors=[],network=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const u=new URL(r.url());
    if(/^\/api\/(?:agent|project-memory|experiment-data|assistant|workspace)/.test(u.pathname))
      network.push([r.method(),u.pathname,u.searchParams.get('view')]);
  });
  const write=text=>page.evaluate(async ({id,text})=>{
    const row=rows.find(r=>r.id===id);
    return FlowMemoryStore.open(row).save({op:'add',kind:'progress',text});
  },{id,text});
  const ask=async question=>{
    await form.locator('textarea').fill(question);
    assert.equal(await form.locator('[type=submit]').innerText(),'提问');
    await form.locator('[type=submit]').click();await seen(output,/项目状态核对/);
  };
  const talk=async text=>{
    await input.fill(text);
    await agent.locator('.pc-compose [type=submit]').click();
    await seen(answer,/项目状态核对/);
  };
  await page.goto(base+'/docs');await q('.vw-index').waitFor();
  const n=await write('项目已暂停，等待素材补齐');
  await page.goto(base);await form.waitFor();
  await q('[data-va-inline] [data-kind=state]').waitFor();
  network.length=0;
  await ask('项目状态');
  const check=async el=>{
    const t=await el.innerText();
    assert.ok(t.indexOf('工作台登记')>=0&&t.indexOf(state)>t.indexOf('工作台登记')&&t.indexOf('与登记不同')>t.indexOf(state));
    assert.match(t,/等待素材补齐/);assert.match(t,/未查询投放平台/);
    assert.equal(await el.locator('[data-memory=draft],[data-pc-write]').count(),0);
  };
  await check(output);await screenshot('panel');
  if(query){
    assert.equal(network.filter(n=>n[2]==='attention').length,1);
    assert.equal(network.filter(n=>n[2]==='counts').length,1);
    assert.equal(network.filter(n=>n[1]==='/api/experiment-data').length,0);
  }
  await output.locator('[data-memory=propose]').click();
  await seen(agent.locator('.pc-prepared'),/手记 v1/);
  assert.equal(await input.inputValue(),'状态改为暂停');
  await agent.locator('[data-pc-discard]').click();
  if(query)await agent.locator('[data-talk-mode]').selectOption('ai');
  await talk('项目目前是什么状态？');await check(answer);await screenshot('agent');
  await input.fill('还没写完的讨论');await answer.locator('[data-pj-status]').click();
  await agent.locator('.pc-template-guard button').first().click();
  assert.equal(await input.inputValue(),'还没写完的讨论');
  await input.fill('');
  await answer.locator('[data-pj-status]').click();
  await seen(agent.locator('.pc-prepared'),/手记 v1/);
  await agent.locator('[data-pc-discard]').click();
  assert.deepEqual(network.filter(([method])=>method==='POST'),[]);
  await answer.locator('[data-pc-source]').filter({hasText:'手记'}).click();
  await page.waitForURL(/\/memory\/[^/]+\/v1$/);
  assert.ok(page.url().endsWith('/'+n.id+'/v1'));
  await seen(q('.vm-note'),/等待素材补齐/);
  await page.goto(base);await form.waitFor();
  await q('[data-va-inline] [data-kind=state] [data-va=act]').click();
  await agent.locator('.pc-compose [type=submit]').click();
  await seen(agent,/已生成预览/);
  await agent.locator('[data-dismiss]').click();
  network.length=0;
  await ask('现在到哪一步了');
  await seen(output,/状态建议 1 条/);await check(output);
  assert.equal(await output.locator('[data-memory=propose]').count(),0);
  await output.locator('[data-memory=pending]').click();
  await seen(agent.locator('[data-suggestion]'),/查看手记/);
  await agent.locator('[data-suggestion]').filter({hasText:'查看手记'}).locator('[data-pi=reject]').click();
  await seen(agent,/已忽略建议/);
  await agent.locator('[data-dismiss]').click();
  await seen(output,/重新核对/);
  await output.locator('[data-memory=recheck]').click();
  await seen(output,/项目状态核对/);assert.doesNotMatch(await output.innerText(),/待确认/);
  await write('项目已恢复');
  await page.setViewportSize({width:390,height:844});
  await q('.v-heading [data-agent-chat]').click();
  await input.fill('暂不发送的文字');
  await agent.locator('[data-talk=current]').click();
  await seen(answer,/恢复到哪个阶段/);
  assert.equal(await input.inputValue(),'暂不发送的文字');
  assert.equal(await answer.locator('[data-pj-status]').count(),0);
  assert.doesNotMatch(await answer.innerText(),/已暂停|等待素材补齐/);
  await screenshot('resume');
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    assert.equal(await agent.evaluate(el=>el.clientWidth>=el.scrollWidth-1),true);
    assert.equal(await agent.locator('.pc-short').evaluate(el=>el.clientWidth>=el.scrollWidth-1),true);
  }
  await agent.locator('[data-dismiss]').click();
  if(query){
    const attention=url=>url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='attention';
    await page.route(attention,r=>r.fulfill({status:503,json:{error:'unavailable'}}),{times:1});
    await ask('项目暂停了吗');
    await seen(output,/手记暂时无法读取/);
    assert.match(await output.innerText(),/当前页面记录/);assert.match(await output.innerText(),/开发中/);
    assert.doesNotMatch(await output.innerText(),/项目已暂停/);
    for(const [status,json,error] of [
      [403,{error:'denied'},/暂时无法读取项目提醒/],
      [200,{projects:[]},/可见权限已变化/],
      [200,{projects:[{demand:id,items:[],version:'newer'}]},/可见权限已变化/]
    ]){
      await page.route(attention,r=>r.fulfill({status,json}),{times:1});
      await form.locator('textarea').fill('现在状态如何');
      await form.locator('[type=submit]').click();await seen(output,error);
      assert.doesNotMatch(await output.innerText(),/开发中|项目已暂停/);
    }
    assert.equal((await query()).records.demands.find(r=>r.id===id).state,state);
    await form.locator('textarea').fill('另一条未写完的手记');
    await output.locator('[data-memory=reread]').click();
    await seen(output,/恢复到哪个阶段/);
    assert.equal(await form.locator('textarea').inputValue(),'另一条未写完的手记');
    const snapshot=await query(),before=snapshot.records.demands.find(r=>r.id===id);
    await query({revision:snapshot.revision,changes:[{c:'demands',k:String(id),v:{...before,state:'待排期'}}]});
    await q('.v-heading [data-agent-chat]').click();
    await agent.locator('[data-talk=current]').click();
    await seen(answer,/刷新项目并重查/);
    await answer.locator('[data-pc-check]').click();await seen(answer,/待排期/);
    assert.doesNotMatch(await answer.innerText(),/开发中/);
    assert.equal(await input.inputValue(),'暂不发送的文字');
    assert.equal((await query()).revision,snapshot.revision+1);
  }
  assert.deepEqual(network.filter(([method,path])=>method==='POST'&&!path.includes('decision')&&path!=='/api/project-memory'),[]);
  await page.setViewportSize({width:1280,height:800});
  if(!await agent.isVisible())await q('.v-heading [data-agent-chat]').click();
  await input.fill('当前项目状态是技术/设计方案产出');
  await agent.locator('.pc-compose [type=submit]').click();
  await agent.locator('.pc-journal [type=submit]').click();
  const receipt=agent.locator('.pj-receipt').last();
  await seen(receipt,/核对状态 → 技术\/设计方案产出/);
  await receipt.locator('[data-pj-status]').click();
  await seen(agent.locator('.pc-prepared'),/手记 v1/);
  assert.equal(await input.inputValue(),'状态改为技术/设计方案产出');
  await agent.locator('.pc-compose [type=submit]').click();
  await seen(agent,/已生成预览/);
  await seen(agent.locator('[data-suggestion]').filter({has:page.locator('[data-pi=source]')}),/技术\/设计方案产出/);
  if(query)assert.equal((await query()).records.demands.find(r=>r.id===id).state,'待排期');
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' two status surfaces, local-only read, versioned evidence, pending counts, rejection, recovery and gaps');
};
