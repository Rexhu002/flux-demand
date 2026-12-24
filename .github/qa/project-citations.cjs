const {join}=require('node:path');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
// Use only the isolated sample workspace and local notes. No external link
// should be dereferenced and the link text never supplies a note identifier.
module.exports=async function citations(page,projects,out,query){
  const id=query?5284:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s),calls=[],errors=[];
  const seen=(el,re)=>el.filter({hasText:re}).first().waitFor(),base=projects+'/'+id;
  const banner=q('.vw-check'),article=q('.vw-article'),text=q('.vw-editor textarea');
  if(query){
    const row={id,title:'观察期记录',owner:'',state:'开发中',cat:'广告体验',priority:'P1 高',
      created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{
    const u=new URL(r.url());
    if(/\/api\/project-memory|\/assistant\/chat|example[.]invalid/.test(u.href))calls.push(u);
  });
  await page.goto(base);
  await q('.v-heading').waitFor();
  const entries=await page.evaluate(async id=>{
    const row=rows.find(n=>n.id===id),store=FlowMemoryStore.open(row);
    const add=(kind,text)=>store.save({op:'add',kind,text});
    const a=await add('decision','先观察三天后再讨论'),b=await add('hypothesis','素材影响组间差异');
    const c=await add('blocker','素材字段待补齐');
    await ProjectContext.draft(row,{title:'阶段交接',lines:[a,b,c].map(FlowEvidence.note)});
    return [a.id,b.id,c.id];
  },id);
  const draft=await text.inputValue();
  assert.ok(entries.every(key=>draft.includes('/memory/'+key+'/v1')));
  const body=draft+'\n\n[其他项目](#projects/987654/memory/unrelated/v1) [其他资料](https://example.invalid/never-fetch)';
  await text.fill(body);await q('.vw-editor [type=submit]').click();
  await seen(article,/先观察三天/);
  const url=page.url();
  const count=query&&(await query()).revision;
  const original=()=>page.evaluate(id=>ProjectWriter.docs(rows.find(n=>n.id===id)).find(n=>n.title.includes('阶段交接')).body,id);
  assert.equal(await original(),body);
  assert.equal(await banner.count(),0);
  await page.evaluate(async ({id,entries:[a,b,c]})=>{
    const store=FlowMemoryStore.open(rows.find(n=>n.id===id));
    await store.save({id:a,op:'supersede',baseVersion:1,text:'继续观察到周末'});
    await store.save({id:b,op:'verify',baseVersion:1,state:'refuted',result:'复核结果不支持该推断'});
    await store.save({id:c,op:'withdraw',baseVersion:1});
  },{id,entries});
  await seen(banner,/2 处引用已有新版.*1 处需核对/);
  const direct=article.locator('a.vw-local-ref'),marks=article.locator('[data-vw-citation]');
  await seen(marks,/未获支持/);await seen(marks,/已撤回/);
  assert.doesNotMatch(await article.innerText(),/继续观察到周末|复核结果不支持该推断/);
  calls.length=0;
  await page.reload();await seen(banner,/2 处引用已有新版/);
  assert.equal(await marks.count(),3);assert.equal(await direct.count(),4);
  assert.equal(await original(),body);
  if(query){
    assert.equal(calls.length,1,'exactly one metadata read for three sources');
    assert.equal(calls[0].searchParams.get('view'),'versions');
    assert.deepEqual(new Set(calls[0].searchParams.get('threads').split(',')),new Set(entries));
    assert.doesNotMatch(calls[0].href,/unrelated|example[.]invalid|987654/);
  }else assert.deepEqual(calls,[]);
  const reason=/1 条手记已撤回.*2 条手记有新版/;
  await seen(q('.vw-index .vw-ref-flag:not([hidden])'),reason);
  calls.length=0;
  await page.goto(base);
  await seen(q('[data-vw-project] .vw-ref-flag'),reason);
  assert.equal(calls.filter(u=>u.searchParams.get('view')==='versions').length,query?1:0);
  await q('[data-vw-project]').scrollIntoViewIfNeeded();
  await page.screenshot({path:join(out,'citations-'+mode+'-overview.png')});
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),bar=chat.locator('.pc-compose'),last=chat.locator('.pc-assistant').last();
  await bar.locator('textarea').fill('哪些文档需要更新？');
  await bar.locator('[type=submit]').click();
  await seen(last,/文档引用需核对 · 1 篇/);
  assert.match(await last.innerText(),reason);
  assert.doesNotMatch(await last.innerText(),/素材字段待补齐|继续观察到周末|先观察三天/);
  assert.equal(await last.locator('[data-pc-write]').count(),0);
  await page.screenshot({path:join(out,'citations-'+mode+'-catalog.png')});
  await last.getByText('项目文档',{exact:true}).click();
  await seen(banner,/2 处引用已有新版/);assert.ok(page.url().endsWith('/v1'));
  await page.goto(url);
  await seen(banner,/2 处引用已有新版/);
  await banner.locator('button').click();
  assert.ok(await direct.first().evaluate(el=>el===document.activeElement));
  await page.screenshot({path:join(out,'citations-'+mode+'-versions.png')});
  await banner.locator('button').click();
  assert.ok(await direct.nth(1).evaluate(el=>el===document.activeElement));
  await direct.first().click();await seen(q('.vm-edition'),/引用版本 v1.*最新版本 v2/);
  await seen(q('.vm-list'),/先观察三天/);
  const uses=q('.vm-note .vm-used');
  await seen(uses.locator('summary'),/1 篇文档引用了此版/);
  await uses.locator('summary').click();
  assert.match(await uses.innerText(),/阶段交接.*引用手记 v1/s);
  await uses.locator('a').click();
  await seen(banner,/2 处引用已有新版/);
  assert.ok(page.url().endsWith('/v1'));
  await page.goto(url);
  await article.locator('a.vw-ref-check').first().click();
  await seen(q('.vm-list'),/继续观察到周末/);
  await seen(uses.locator('summary'),/1 篇仅引用旧版/);
  await q('.vm-note [data-memory=withdraw]').click();
  await seen(q('.vm-dialog .vm-impact'),/1 篇文档引用.*阶段交接.*不会删除/s);
  await page.screenshot({path:join(out,'citations-'+mode+'-impact.png')});
  await q('.vm-dialog header button').click();
  const ask=async prompt=>{
    await q('.vm-form textarea').fill(prompt);
    const send=q('.vm-form [type=submit]');
    assert.equal(await send.innerText(),'提问');await send.click();
  };
  await ask('现在的决定是什么？');await seen(q('.vm-answer'),/继续观察到周末/);
  await ask('第一条被哪些文档引用了？');
  await seen(q('.vm-answer'),/引用这条手记的文档 · 1 篇.*阶段交接.*引用手记 v1/s);
  assert.equal(await q('.vm-answer [data-memory=draft]').count(),0);
  await page.screenshot({path:join(out,'citations-'+mode+'-used.png')});
  await ask('检查文档引用');
  await seen(q('.vm-answer'),/文档引用需核对 · 1 篇.*阶段交接/s);
  assert.equal(await q('.vm-answer [data-memory=draft]').count(),0);
  await ask('文档里提到素材字段了吗？');await seen(q('.vm-answer'),/仅列出处/);
  assert.doesNotMatch(await q('.vm-answer').innerText(),/素材字段待补齐|先观察三天/);
  await q('.vm-tabs [data-memory=sources]').click();
  await q('.vm-filter input').fill('素材字段待补齐');
  await seen(q('.vm-list .vm-source'),/阶段交接.*打开保存的文档/s);
  assert.doesNotMatch(await q('.vm-list').innerText(),/素材字段待补齐/);
  await page.goto(base+'/history/doc');
  await seen(q('.vs-list'),/阶段交接/);
  assert.doesNotMatch(await q('.vs-list').innerText(),/素材字段待补齐|先观察三天/);
  await q('[data-vs=draft]').click();
  const recap=await text.inputValue();
  assert.match(recap,/阶段交接/);assert.doesNotMatch(recap,/素材字段待补齐|先观察三天/);
  await page.goto(url);await seen(banner,/已有新版/);
  const [file]=await Promise.all([page.waitForEvent('download'),q('[data-vw=download]').click()]);
  const markdown=readFileSync(await file.path(),'utf8');
  assert.equal(markdown.slice(markdown.indexOf('\n\n')+2),body);
  assert.doesNotMatch(markdown,/查看新版|引用已有新版/);
  if(query){
    const versions=/\/api\/project-memory\?.*view=versions/;
    await page.route(versions,route=>route.fulfill({status:503,json:{error:'internal mock details'}}),{times:1});
    await page.reload();await seen(banner,/暂时无法核对/);
    assert.doesNotMatch(await banner.innerText(),/internal mock/);
    assert.equal(await marks.count(),0);
    await banner.locator('button').click();await seen(banner,/2 处引用已有新版/);
  }
  await q('[data-vw=edit]').click();
  assert.equal(await text.inputValue(),body);
  await text.fill(body+'\n\n个人补充仍在编辑');
  await q('[data-vw=preview]').click();await seen(banner,/已有新版/);
  await page.setViewportSize({width:375,height:780});
  await seen(marks,/已撤回/);
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
  });
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
  assert.ok(await q('#sidebar').evaluate(el=>el.getBoundingClientRect().right<=1));
  await page.screenshot({path:join(out,'citations-'+mode+'-phone.png')});
  await q('[data-vw=preview]').click();
  assert.equal(await banner.count(),0);
  assert.equal(await text.inputValue(),body+'\n\n个人补充仍在编辑');
  calls.length=0;
  const pin='#projects/'+id+'/memory/'+entries[0]+'/v';
  await text.fill('[当时]('+pin+'1) [最新]('+pin+'2)');
  await q('[data-vw=preview]').click();await seen(q('.vw-ref-live'),/文内也引用了 v2/);
  assert.equal(await banner.count(),0,'a retrospective with both editions is not outdated');
  await q('[data-vw=preview]').click();
  await text.fill(body+'\n\n个人补充仍在编辑');
  assert.equal(calls.filter(u=>u.searchParams.get('view')==='versions').length,query?1:0);
  assert.equal(await original(),body);
  if(query){
    const snapshot=await query();
    assert.equal(snapshot.revision,count);
    // A changed project must be re-read explicitly. Keep the linked edition
    // and external browser draft untouched while refreshing the old reader.
    await q('[data-vw=cancel]').click();await seen(banner,/2 处引用已有新版/);
    const row=snapshot.records.demands.find(n=>n.id===id);
    await query({revision:count,changes:[{c:'demands',k:String(id),v:{...row,title:'记录更新后核对'}}]});
    await page.evaluate(id=>ProjectSync.announce(ProjectSpace.userKey(),id),id);
    await seen(banner,/项目版本已变化/);
    assert.equal(await marks.count(),0);
    await banner.locator('button').click();await seen(banner,/2 处引用已有新版/);
    assert.equal(page.url(),url);
    assert.equal(await original(),body);
    await q('[data-vw=edit]').last().click();
    assert.equal(await text.inputValue(),body+'\n\n个人补充仍在编辑');
  }
  assert.ok(!calls.some(u=>u.hostname==='example.invalid'||u.href.includes('unrelated')));
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' overview, local chat and preview check shared references, intentional version comparisons, exact links, unchanged download and no foreign reads');
};
