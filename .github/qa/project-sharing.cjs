const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function sharing(page,projects,out,query){
  const id=query?5448:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s),errors=[],writes=[],checks=[];
  if(query){
    const row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
  page.on('request',r=>{
    const u=new URL(r.url());
    if(r.method()==='POST'&&u.pathname!=='/api/project-memory')writes.push(u.pathname);
    if(u.pathname==='/api/project-memory'&&u.searchParams.get('view')==='versions')checks.push(u.searchParams.get('threads'));
    if(decodeURIComponent(u.search).includes('仅本次')||r.postData()?.includes('仅本次'))errors.push('editor in request');
  });
  await page.addInitScript(()=>{
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async t=>{if(window.deny)throw Error('模拟剪贴板被拒');window.copies.push(t);}
    }});
  });
  if(query)await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['mock-a']}}));
  await page.goto(projects+'/'+id);
  const capture=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    const wide=await page.evaluate(()=>[...document.querySelectorAll('body,dialog[open],.vm-share form,.vm-share footer,.vm-scroll')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className));
    assert.deepEqual(wide,[]);
    await page.screenshot({path:join(out,'sharing-'+mode+'-'+name+'.png')});
  };
  const dialog=q('.vm-share[open]'),body=dialog.locator('textarea'),act=name=>dialog.locator('[data-share='+name+']'),
    result=dialog.locator('.vs-info'),copies=()=>page.evaluate(()=>window.copies);
  const prompt=q('[data-memory=sync]'),input=q('.vm-form textarea');
  await prompt.waitFor();
  await input.fill('等确认日期再记录');
  const store=await page.evaluate(async id=>{
    const s=FlowMemoryStore.open(rows.find(r=>r.id===id)),add=(kind,text)=>s.save({op:'add',kind,text});
    const progress=await add('progress','已和研发核对排序配置，保留两组观察。');
    await add('blocker','周末回补尚未完成，等下一批数据。');
    await add('hypothesis','猜测用户结构不同，待查。');
    await add('decision','继续观察完整日，复核后再决定下一步。');
    return progress.id;
  },id);
  await prompt.click();await body.waitFor();
  const original=await body.inputValue();
  assert.match(original,/推荐卡排序/);assert.match(original,/已和研发核对/);assert.match(original,/周末回补/);
  assert.match(original,/继续观察完整日/);assert.doesNotMatch(original,/用户结构|上一段|猜测|素材组合|SID|http|先保留基线|等确认日期/);
  assert.equal(original.includes('【模拟】'),!query);
  await capture('preview');
  await dialog.locator('summary').click();
  assert.equal(await dialog.locator('nav a[href*="'+store+'/v1"]').count(),1);
  await capture('sources');
  const edited=original+'\n仅本次群内讨论，暂不放量。';
  await body.fill(edited);
  await page.keyboard.press('Escape');await act('confirm').waitFor();await act('cancel').click();
  assert.equal(await body.inputValue(),edited);
  await act('copy').click();await result.filter({hasText:'已复制'}).waitFor();assert.deepEqual(await copies(),[edited]);
  await act('cancel').click();
  assert.equal(await input.inputValue(),'等确认日期再记录');
  assert.equal(await page.evaluate(()=>[localStorage,sessionStorage].some(storage=>JSON.stringify(storage).includes('仅本次'))),false);
  await input.fill('帮我写一段发群里的进展');
  await q('.vm-form [type=submit]').click();
  await q('[data-memory=share]').click();await body.waitFor();
  assert.equal(await body.inputValue(),original);
  await body.fill('需要保留的人工补充');
  await page.evaluate(async({id,store})=>{
    const notify=ProjectSync.announce;
    ProjectSync.announce=()=>{};
    try{await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({op:'correct',id:store,baseVersion:1,kind:'progress',
      text:'重新核对完成，已更新策略记录。'});}
    finally{ProjectSync.announce=notify;}
  },{id,store});
  await act('copy').click();await act('retry').waitFor();
  assert.equal(await body.inputValue(),'需要保留的人工补充');
  assert.deepEqual(await copies(),[edited]);
  await act('retry').click();await act('confirm').click();
  await page.waitForFunction(()=>document.querySelector('.vm-share textarea')?.value.includes('重新核对完成'));
  assert.doesNotMatch(await body.inputValue(),/已和研发核对/);
  // Another device may add a decision without changing any cited thread.
  await page.evaluate(async id=>{
    const notify=ProjectSync.announce;
    ProjectSync.announce=()=>{};
    try{await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({op:'add',kind:'decision',text:'本轮改为周一再复核覆盖'});}
    finally{ProjectSync.announce=notify;}
  },id);
  await act('copy').click();await act('retry').waitFor();
  assert.equal(await body.isVisible(),false);assert.deepEqual(await copies(),[edited]);
  await act('retry').click();await body.waitFor();
  assert.match(await body.inputValue(),/周一再复核/);
  assert.doesNotMatch(await body.inputValue(),/继续观察完整日/);
  // Closing the window before a delayed read completes cannot copy later.
  await page.evaluate(()=>{
    const check=ProjectContext.verifyUpdate;
    ProjectContext.verifyUpdate=async(...args)=>{
      ProjectContext.verifyUpdate=check;
      const allowed=await check(...args);
      return new Promise(resolve=>{window.finishCheck=()=>resolve(allowed);});
    };
  });
  await act('copy').click();await page.waitForFunction(()=>!!window.finishCheck);
  await act('close').click();await dialog.waitFor({state:'hidden'});
  await page.evaluate(()=>window.finishCheck());
  assert.deepEqual(await copies(),[edited]);
  await page.setViewportSize({width:375,height:720});
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),compose=chat.locator('.pc-compose textarea');
  if(query){
    await chat.locator('[data-talk-mode]').selectOption('ai');
    await chat.locator('[data-assistant-model]').waitFor();
    await chat.locator('.pc-context summary').click();
    await chat.locator('.pa-results [type=checkbox]').first().check();
  }
  await compose.fill('生成如流同步稿');
  assert.equal(await chat.locator('.pc-compose [type=submit]').innerText(),'写同步稿');
  assert.equal(await chat.locator('.pc-ai').isVisible(),false);
  await chat.locator('.pc-compose [type=submit]').click();
  await chat.locator('[data-pc-share]').last().waitFor();
  await compose.fill('这句没有发送');
  await chat.locator('[data-pc-share]').last().click();await body.waitFor();
  await capture('mobile');
  await page.evaluate(()=>{window.deny=true;});
  await act('copy').click();await result.filter({hasText:'请手动复制'}).waitFor();
  assert.equal(await body.evaluate(e=>e.selectionEnd-e.selectionStart===e.value.length),true);
  await page.evaluate(async id=>{
    await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({op:'add',kind:'blocker',text:'新版待确认'});
  },id);
  await act('retry').waitFor();assert.equal(await act('copy').isVisible(),false);
  await act('close').click();assert.equal(await compose.inputValue(),'这句没有发送');
  assert.deepEqual(await copies(),[edited]);
  if(query)assert.ok(checks.filter(value=>value?.includes(store)).length>=4);
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' short team message, three entry points, no silent sending, correction, new decision, slow copy cancellation, clipboard refusal and mobile');
};
