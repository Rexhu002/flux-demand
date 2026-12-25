const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function library(page,projects,out,query){
  const mode=query?'sqlite':'demo',q=selector=>page.locator(selector),errors=[],calls=[];
  const wait=(e,re)=>e.filter({hasText:re}).first().waitFor();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{if(r.method()==='POST'&&/\/api\/(?:workspace|project-memory|assistant|agent)/.test(r.url()))calls.push(new URL(r.url()).pathname);});
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.pc-shell,.pc-log,.pc-paper,.pc-records,.pc-caption')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[],name);
    await page.screenshot({path:join(out,'library-'+mode+'-'+name+'.png')});
  };
  const editor=q('.vw-editor'),field=editor.locator('textarea'),current=q('.vw-article h1');
  const title='推荐卡排序 · 体验周会',term='放量前核对弱网素材';
  const body='## 分组\n'+('研发和产品同步覆盖进度。'.repeat(38))+'\n## 检查项\n- '+term+'，特别留意安卓端\n> 旧引用';
  const project=projects+'/1001';
  await page.goto(project+'/docs');
  await q('.vw-index [data-vw-new]').first().click();
  await editor.locator('[name=title]').fill(title);await field.fill(body);
  await editor.locator('[name=kind]').selectOption('会议纪要');await editor.locator('[type=submit]').click();
  await wait(current,title);
  const docId=await q('[data-vw-reading]').getAttribute('data-vw-reading');
  await page.goto(project);
  const input=q('.vm-form textarea'),submit=q('.vm-form [type=submit]'),answer=q('.vm-answer');
  calls.length=0;
  await input.fill('哪份纪要里提到过「'+term+'」？');
  assert.equal(await submit.innerText(),'提问');
  await submit.click();await answer.waitFor();
  await shot('answer');
  assert.match(await answer.innerText(),/体验周会.*第 4 行.*放量前核对弱网素材，特别留意安卓端/s);
  await answer.getByText('定位原文').click();
  const focus=q('.vw-article [data-vw-line="4"]:focus');
  await focus.waitFor();
  assert.equal(page.url(),project+'/docs/'+docId+'/v1');
  await page.setViewportSize({width:375,height:782});
  await shot('focus');
  if(query){
    await page.route('**/api/assistant/models**',r=>r.fulfill({json:{configured:true,models:['mock-library']}}));
    await page.route('**/api/assistant/chat**',r=>r.fulfill({json:{model:'mock-library',answer:'不应由模型搜索'}}));
  }
  await page.goto(project+'/memory');
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),draft=chat.locator('.pc-compose textarea'),last=chat.locator('.pc-assistant').last();
  if(query){
    await chat.locator('[data-talk-mode]').selectOption('ai');
    await chat.locator('[data-assistant-model]').waitFor();
  }
  const send=async text=>{
    await draft.fill(text);
    const button=chat.locator('.pc-compose [type=submit]');
    assert.equal(await button.innerText(),'找文档');
    await button.click();
  };
  await send('「'+term+'」在哪份文档里？');
  await wait(last,/第 4 行.*安卓端/s);
  await shot('chat');
  await last.getByText('定位原文').click();
  await focus.waitFor();
  await q('.v-heading [data-agent-chat]').click();
  await send('搜文档：没有出现过的关键词');
  await wait(last,/未找到「没有出现过的关键词」/);
  assert.deepEqual(calls,[]);
  if(query){
    // Another user changes the search scope without sending a tab event.
    // A stale read must offer a safe local re-query, even in company AI mode.
    const batch=await query(),source=batch.records.demands.find(r=>r.id===1001);
    const projectDocs=await page.evaluate(({docId,term})=>{
      let docs=ProjectWriter.docs(rows.find(r=>r.id===1001));
      docs=ProjectDocs.put(docs,{...docs.find(d=>d.id===docId),body:'- 已经撤换旧说法'},new Date().toISOString());
      for(let n=0;n<6;n++){
        docs=ProjectDocs.put(docs,{id:'library-case-'+n,version:0,body:'## 核对项\n- '+term+'，第 '+(n+1)+' 次',title:'抽查记录 '+(n+1),kind:'笔记'},new Date(Date.UTC(2026,10,n+1)).toISOString());
      }
      return docs;
    },{docId,term});
    await query({revision:batch.revision,changes:[{c:'demands',k:'1001',v:{...source,projectDocs}}]});
    await send('搜文档：'+term);
    await last.getByText('刷新项目并重查').click();
    await wait(last,/找到 6 份文档.*本页第 1–5 份/s);
    assert.doesNotMatch(await last.innerText(),/安卓端/);
    await last.getByText('更多文档').click();
    await wait(last,/抽查记录 1.*本页第 6 份/s);
    await shot('more');
    await last.getByText('上页文档').click();
    await wait(last,/本页第 1–5 份/);
    await send('还有呢？');
    await wait(last,/本页第 6 份/);
    await last.getByText('定位原文').click();
    await q('.vw-article [data-vw-line="2"]:focus').waitFor();
    assert.equal(page.url(),project+'/docs/library-case-0/v1');
    assert.deepEqual(calls,[]);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',mode,'local saved document lookup, exact line, no model'+(query?', conflict and paging':''));
};
