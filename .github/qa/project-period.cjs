const assert=require('node:assert/strict');
const {join}=require('node:path');
// Dated review, read-only even with a selected model. No private service.
module.exports=async function period(page,projects,out,query){
  const id=query?6420:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s);
  const errors=[],writes=[],reads=[],models=[],target=projects+'/'+id;
  let overviews=0;
  const shot=n=>page.screenshot({path:join(out,'period-'+mode+'-'+n+'.png')});
  const seen=(node,pattern)=>node.filter({hasText:pattern}).last().waitFor({timeout:5200});
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const monday=new Date(today);monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  const lastWeek=new Date(monday.getTime()-2*86400000).toISOString().slice(0,10);
  if(query){
    const row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2022-12-01',
      updated:'2022-12-05',sidStart:'2022-12-03',placements:['feed'],sid:'sample',logs:[],
      projectDocs:[{id:'meeting',version:1,kind:'会议纪要',title:'上周分组会议',updated:lastWeek+'T01:00:00Z',body:'只在原文显示'}]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['mock']}}));
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='overview'&&!url.searchParams.has('from'))overviews++;
    if(r.method()==='POST')writes.push(url.pathname);
    if(url.pathname==='/api/assistant/chat')models.push(url.href);
    if(url.pathname==='/api/project-memory'&&url.searchParams.has('from'))reads.push([
      url.searchParams.get('from'),url.searchParams.get('through'),url.searchParams.get('id')]);
  });
  await page.goto(target);
  const input=q('.vm-form textarea'),submit=q('.vm-form [type=submit]'),output=q('.vm-output'),answer=q('.vm-answer');
  await q('[data-v-feed] a').first().waitFor();
  const save=text=>page.evaluate(async({id,text})=>{
    const s=FlowMemoryStore.open(rows.find(r=>r.id===id));
    const prev=ProjectSync.announce;
    ProjectSync.announce=()=>{};
    try{return (await s.save({op:'add',kind:'progress',text})).id;}
    finally{ProjectSync.announce=prev;}
  },{id,text});
  const source=await save('已与研发核对实验分组，继续观察两天。');
  const before=writes.length,initial=overviews;
  await input.fill('今天有什么进展');
  assert.equal(await submit.innerText(),'提问');
  await submit.click();await seen(answer,/今天项目记录.*已与研发核对/s);
  await seen(q('[data-v-feed]'),/已与研发核对/);
  assert.equal(writes.length,before);
  assert.ok((await answer.innerText()).includes(today));
  if(query)assert.deepEqual(reads.at(-1),[today,today,String(id)]);
  await input.fill('还没写完的跟进，不应覆盖');
  await q('.v-saves [data-memory=question]').click();
  await seen(answer,/本周项目记录.*已与研发核对/s);
  assert.doesNotMatch(await answer.innerText(),/上周分组会议/);
  assert.equal(await input.inputValue(),'还没写完的跟进，不应覆盖');
  assert.equal(await answer.locator('a[href$="/'+source+'/v1"]').count(),1);
  await shot('week');
  await answer.getByRole('button',{name:'看上周'}).click();
  await seen(answer,/上周项目记录/);
  const prior=await answer.innerText();
  assert.doesNotMatch(prior,/已与研发核对|只在原文显示/);
  if(query)assert.match(prior,/上周分组会议/);
  await input.fill('那本周呢');
  assert.equal(await submit.innerText(),'提问');
  await submit.click();await seen(answer,/本周项目记录.*已与研发核对/s);
  assert.equal(writes.length,before);
  // New entry from another device without a local invalidation.
  assert.equal(overviews-initial,query?1:0,'only a changed edition re-reads the overview');
  await save('刚才补录了一次回传说明');
  await answer.locator('[data-memory=draft]').click();
  await seen(output,/重新|更新|变化/);
  assert.equal(await q('.vw-editor').count(),0);
  await q('.v-saves [data-memory=question]').click();
  await seen(answer,/刚才补录/);
  for(let i=1;i<=8;i++)await save('分组复核样例 '+i);
  let count=writes.length;
  await page.setViewportSize({width:375,height:760});
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),compose=chat.locator('.pc-compose textarea');
  const send=chat.locator('.pc-compose [type=submit]'),latest=chat.locator('.pc-assistant').last();
  if(query){
    await chat.locator('[data-talk-mode]').selectOption('ai');
    await chat.locator('[data-assistant-model]').waitFor();
    await chat.locator('.pc-context summary').click();
    await chat.locator('.pa-results [type=checkbox]').first().check();
  }
  await compose.fill('AD-'+id+' 这周做了什么');
  assert.equal(await send.innerText(),'查记录');
  assert.equal(await chat.locator('.pc-ai').isVisible(),false);
  await send.click();await seen(latest,/本周项目记录.*分组复核样例 8/s);
  await compose.fill('上周呢？');
  assert.equal(await send.innerText(),'查记录');
  await send.click();await seen(latest,/上周项目记录/);
  assert.doesNotMatch(await latest.innerText(),/刚才补录|分组复核样例/);
  await compose.fill('先把这段放在这里');
  await latest.getByRole('button',{name:'看本周'}).click();await seen(latest,/本周项目记录.*分组复核样例 8/s);
  assert.equal(await compose.inputValue(),'先把这段放在这里');
  await shot('phone');
  await latest.getByRole('button',{name:'更早记录'}).click();
  await seen(latest,/已与研发核对.*本页第 7/s);
  assert.equal(await compose.inputValue(),'先把这段放在这里');
  await compose.fill('上一页');assert.equal(await send.innerText(),'查记录');
  await send.click();await seen(latest,/分组复核样例 8.*本页第 1/s);
  assert.doesNotMatch(await latest.innerText(),/已与研发核对/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await chat.locator('[data-dismiss]').click();
  assert.equal(writes.length,count);
  await q('.v-saves [data-memory=question]').click();
  await seen(answer,/分组复核样例 8.*本页第 1/s);
  await save('另一个客户端补记了变更');
  count=writes.length;
  await answer.getByRole('button',{name:'更早记录'}).click();
  await seen(answer,/这次回顾需要更新/);
  assert.equal(await answer.locator('[data-memory=draft]').count(),0);
  await answer.getByRole('button',{name:'从最新记录开始'}).click();
  await seen(answer,/另一个客户端补记了变更/);
  await answer.getByRole('button',{name:'更早记录'}).click();
  await seen(answer,/已与研发核对.*本页第 7/s);
  await shot('paged');
  await answer.locator('[data-memory=draft]').click();await q('.vw-editor textarea').waitFor();
  const body=await q('.vw-editor textarea').inputValue();
  assert.match(body,/刚才补录/);assert.match(body,/北京时间保存/);
  assert.ok(body.includes('/memory/'+source+'/v1'));
  assert.match(body,/本页第 7/);
  assert.doesNotMatch(body,/上周分组会议|只在原文显示|分组复核样例 8/);
  assert.equal(writes.length,count);assert.deepEqual(models,[]);assert.deepEqual(errors,[]);
  if(!query)assert.deepEqual(reads,[]);
  console.log('PASS '+mode+' Beijing date questions, cross-week continuation, retained draft, dated citations, silent change, no model, mobile');
};
