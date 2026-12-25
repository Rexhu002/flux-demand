const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function visit(page,projects,out,query){
  const id=query?7202:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s),project=projects+'/'+id;
  const errors=[],models=[],writes=[],loads=[];
  const see=(node,re)=>node.filter({hasText:re}).first().waitFor({timeout:6200});
  const row={id,title:'推荐卡排序',cat:'广告体验',state:'开发中',owner:'',priority:'P1 高',created:'2026-10-01',
    updated:'2026-11-05',logs:[],planStart:'2026-12-02',planEnd:'2026-12-06'};
  const save=async v=>query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v}]});
  if(query){
    await save(row);
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['mock']}}));
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const url=new URL(r.url());
    if(r.method()==='POST')writes.push(url.pathname);
    if(r.method()==='POST'&&url.pathname.startsWith('/api/assistant'))models.push(url.pathname);
    if(url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='overview')loads.push(r.url());
  });
  const ready=()=>q('[data-v-feed] a').first().waitFor();
  const input=q('.vm-form textarea'),visit=q('[data-v-visit]'),answer=q('.vm-answer');
  const shot=async label=>{
    await q('#toast').waitFor({state:'hidden'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:join(out,'visit-'+mode+'-'+label+'.png')});
  };
  const saved=()=>page.evaluate(()=>localStorage.getItem(ProjectSpace.userKey()+'/visits/v1'));
  const explicit=()=>page.evaluate(id=>localStorage.getItem(ProjectReading.key(rows.find(r=>r.id===id))),id);
  const leave=async()=>{await q('.v-crumb a').click();await q('.v-list [aria-label="搜索项目"]').waitFor();};
  const open=async()=>{await page.goto(project);await ready();};
  await open();
  assert.ok(await saved());const first=await saved();
  assert.equal(await explicit(),null);assert.equal(await visit.isVisible(),false);
  assert.equal(loads.length,query?1:0);
  await input.fill('已完成排序分组核对，等下一批样本');
  await q('.vm-form button').click();await see(q('.vm-output'),/已记录/);
  const edition=await q('.vm-saved').getAttribute('data-record');
  await see(q('[data-v-feed]'),/已完成排序分组核对/);
  assert.equal(await saved(),first,'updates while viewing do not move the visit');
  await leave();
  if(query){
    await save({...row,state:'实验中',planEnd:'2026-12-07',sidStart:'2026-12-09',placements:['feed'],sid:'example'});
    await page.goto(project);
    await q('.vm-stale [data-v-recheck]').waitFor();
    assert.equal(await saved(),first,'never advance an outdated overview');
    await input.fill('核对时正在写的一句话');
  }
  const count=writes.length,prior=loads.length;
  if(query){
    await q('.vm-stale [data-v-recheck]').click();
    await ready();assert.equal(await input.inputValue(),'核对时正在写的一句话');
  }else await open();
  await see(visit,/条记录有变化/);
  assert.equal(loads.length-prior,query?1:0);
  assert.doesNotMatch(await saved(),/已完成|推荐卡排序|实验中|example|等下一批|开发中/);
  assert.ok(!(await saved()).includes(edition));
  assert.equal(await explicit(),null);
  await input.fill('等数据齐后开会，尚未发布');
  await shot('return');
  await visit.click();await see(answer,/已完成排序分组核对/);
  assert.equal(await input.inputValue(),'等数据齐后开会，尚未发布');
  assert.equal(await answer.locator('a[href$="/'+edition+'/v1"]').count(),1);
  if(query)assert.match(await answer.innerText(),/项目状态.*实验中.*研发排期.*2026-12-07.*实验分段.*第 1 段/s);
  await q('.v-tabs [href$="/memory"]').click();
  await q('.v-tabs [href$="/overview"]').click();await ready();
  await see(visit,/条记录有变化/);
  await page.setViewportSize({width:375,height:760});
  await visit.scrollIntoViewIfNeeded();await shot('phone');
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),compose=chat.locator('.pc-compose textarea');
  if(query)await chat.locator('[data-talk-mode]').selectOption('ai');
  await compose.fill('和我上次打开项目相比有哪些变化？');
  const send=chat.locator('.pc-compose [type=submit]');
  assert.equal(await send.innerText(),'查记录');await send.click();
  await see(chat.locator('.pc-assistant').last(),/已完成排序分组核对/);
  await chat.locator('[data-dismiss]').click();
  assert.equal(writes.length,count);assert.deepEqual(models,[]);
  await leave();await open();assert.equal(await visit.isVisible(),false);
  await page.evaluate(async({id,edition})=>{
    const store=FlowMemoryStore.open(rows.find(r=>r.id===id));
    await store.save({op:'withdraw',id:edition,baseVersion:1});
  },{id,edition});
  await see(visit,/不可见/);
  await visit.click();await see(answer,/条现在不可见/);
  assert.doesNotMatch(await answer.innerText(),/已完成排序分组核对/);
  assert.equal(await answer.locator('[data-memory=draft]').count(),0);
  await q('.v-tabs [href$="/history"]').click();
  await q('[data-vs=mark]').click();await q('[data-vs=since]').waitFor();
  const book=await explicit();assert.ok(book);
  await leave();
  if(!query){
    const others=await page.evaluate(id=>rows.filter(r=>!r.archived&&r.id!==id).slice(0,4).map(r=>r.id),id);
    assert.equal(others.length,4);
    for(const other of others){
      await page.goto(projects+'/'+other);
      await ready();await leave();
    }
  }
  const more=q('[data-v2=recent]'),box=q('.v-recent-dialog[open]'),cards=box.locator('a');
  const list=async()=>{await more.click();await box.waitFor();};
  await list();
  if(!query){
    assert.equal(await q('.v-recent-grid a').count(),3);assert.equal(await cards.count(),5);
    await shot('recent');
  }
  await box.locator('a[href$="/'+id+'/history"]').click();
  await q('[data-vs=since]').waitFor();
  await leave();await list();
  const old=await saved();
  await box.locator('[data-clear]').click();
  await box.locator('[data-back]').click();
  assert.equal(await saved(),old);assert.equal(await explicit(),book);
  await box.locator('[data-clear]').click();await box.locator('[data-forget]').click();
  assert.equal(await saved(),null);assert.equal(await explicit(),book);
  assert.equal(await more.count(),0);
  await open();assert.equal(await visit.isVisible(),false);
  assert.equal(await explicit(),book);assert.deepEqual(models,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' automatic overview comparison, separate bookmark, one overview request, no model, no stored prose, live withdrawal, mobile');
};
