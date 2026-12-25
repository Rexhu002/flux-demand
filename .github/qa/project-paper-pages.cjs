const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function paperPages(page,projects,out,query){
  const mode=query?'sqlite':'demo',q=selector=>page.locator(selector),errors=[],calls=[];
  const wait=(e,re)=>e.filter({hasText:re}).first().waitFor();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{if(r.method()==='POST'&&/\/api\/(?:workspace|project-memory|assistant|agent)/.test(r.url()))calls.push(new URL(r.url()).pathname);});
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(()=>document.fonts.ready);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.pc-shell,.pc-log,.pc-paper,.pc-records,.pc-caption')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[],name);
    await page.screenshot({path:join(out,'paper-pages-'+mode+'-'+name+'.png')});
  };
  const editor=q('.vw-editor'),field=editor.locator('textarea'),current=q('.vw-article h1');
  const title='推荐卡 · 联合复核会',body='## 待跟进\n'+Array.from({length:13},(_,i)=>'- 核对第 '+(i+1)+' 项回传样本').join('\n');
  await page.goto(projects+'/1001/docs');
  await q('.vw-index [data-vw-new]').first().click();
  await editor.locator('[name=title]').fill(title);await field.fill(body);
  await editor.locator('[name=kind]').selectOption('会议纪要');await editor.locator('[type=submit]').click();
  await wait(current,title);
  const id=await q('[data-vw-reading]').getAttribute('data-vw-reading'),url=page.url();
  const proposals=await page.evaluate(id=>{
    const d=ProjectWriter.docs(rows.find(r=>r.id===1001)).find(doc=>doc.id===id);
    return [2,7].map(n=>({
      id:'meeting-pages-'+n,demandId:1001,sourceDoc:{id,version:d.version},
      sourceDocMark:FlowExtract.taskKey(d,'核对第 '+n+' 项回传样本'),
      status:n===2?'已处理':'跟进中',text:'已登记的第 '+n+' 项',owner:'',dueDate:'',meetingDate:'2026-12-25',
      meeting:'',createdAt:d.updated,updatedAt:d.updated,updates:[]
    }));
  },id);
  if(query){
    await query({revision:(await query()).revision,changes:proposals.map(v=>({c:'feedback',k:v.id,v}))});
    await page.reload();await wait(current,title);
  }else await page.evaluate(async items=>writeCollections({feedback:feedbackRecords().concat(items)}),proposals);
  const chat=q('#project-inbox[open]'),input=chat.locator('.pc-compose textarea'),last=chat.locator('.pc-assistant').last();
  const next=last.getByRole('button',{name:'下一页'}),previous=last.getByRole('button',{name:'上一页'});
  const filter=last.getByRole('combobox',{name:'文档待办范围'});
  const send=async text=>{await input.fill(text);await chat.locator('.pc-compose [type=submit]').click();};
  const note='另一条思路暂留在输入框';
  await q('.v-heading [data-agent-chat]').click();await input.fill(note);calls.length=0;
  await chat.locator('.pc-paper').getByText('查待办').click();
  await wait(last,/共 13 条，本页第 1–6 条/);
  assert.equal(await last.locator('section').count(),6);
  assert.match(await last.locator('section').nth(1).innerText(),/已处理/);
  assert.equal(await previous.isDisabled(),true);
  assert.equal(await filter.inputValue(),'all');
  assert.deepEqual(await filter.locator('option').allTextContents(),['全部待办 13','尚未处理 12','未关联跟进 11','已处理 1']);
  await next.click();await wait(last,/本页第 7–12 条/);
  assert.match(await last.locator('section').first().innerText(),/跟进中/);
  await shot('next');
  await next.click();await wait(last,/本页第 13 条/);
  assert.equal(await next.isDisabled(),true);
  assert.equal(await last.locator('section').count(),1);
  assert.equal(await input.inputValue(),note);
  await previous.click();await wait(last,/本页第 7–12 条/);
  await filter.selectOption('done');await wait(last,/已处理 1 条。/);
  assert.equal(await last.locator('section').count(),1);
  assert.match(await last.locator('section').innerText(),/核对第 2 项/);
  await page.setViewportSize({width:360,height:760});
  await filter.selectOption('missing');await wait(last,/未关联跟进 11 条。/);
  assert.doesNotMatch(await last.locator('section').allInnerTexts().then(r=>r.join('')),/核对第 (2|7) 项/);
  await next.click();await wait(last,/本页第 7–11 条/);
  assert.equal(await last.locator('section').count(),5);
  assert.equal(await input.inputValue(),note);
  await shot('selected');
  await last.locator('section').last().scrollIntoViewIfNeeded();
  assert.equal(await filter.evaluate(input=>{const r=input.getBoundingClientRect(),area=input.closest('.pc-log').getBoundingClientRect();return r.top>=area.top-2&&r.bottom<area.bottom;}),true);
  await shot('scrolled');
  await send('只看未处理的');await wait(last,/尚未处理 12 条/);
  await send('下一页');await wait(last,/共 12 条，本页第 7–12 条/);
  assert.deepEqual(calls,[]);
  if(query){
    const updated={...proposals[1],status:'已处理'};
    await query({revision:(await query()).revision,changes:[{c:'feedback',k:updated.id,v:updated}]});
    await input.fill(note);
    await previous.click();await last.locator('[data-pc-check]').waitFor();
    assert.equal(await input.inputValue(),note);
    await last.locator('[data-pc-check]').click();await wait(last,/尚未处理 11 条/);
    assert.equal(await filter.inputValue(),'open');
    assert.equal(await input.inputValue(),note);
    assert.doesNotMatch(await last.locator('section').allInnerTexts().then(r=>r.join('')),/核对第 (2|7) 项/);
    assert.equal(page.url(),url);
  }else{
    await last.locator('[data-pc-write]').click();
    await editor.waitFor();
    const draft=await field.inputValue();
    assert.match(draft,/尚未处理 12 条。.*第 7–12 条/);
    assert.match(draft,/核对第 13 项/);assert.doesNotMatch(draft,/核对第 (1|2) 项/);
    assert.equal(draft.split('#projects/1001/docs/'+id+'/v1').length,7);
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS',mode,'thirteen document tasks, scope, paging, compact filtering, personal input, saved version and late edit');
};
