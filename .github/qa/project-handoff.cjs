const {join}=require('node:path');
const assert=require('node:assert/strict');
// Enter tasks exactly as in the project UI. No PRD, model or IM connection.
module.exports=async function handoff(page,projects,out,query){
  const q=s=>page.locator(s),seen=(e,re)=>e.filter({hasText:re}).first().waitFor();
  const id=query?5215:1001,url=projects+'/'+id,tag=query?'sqlite':'demo',requests=[],errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{
    const u=new URL(r.url());
    if(r.method()==='POST'||/assistant\/chat|experiment-data|agent\/v1\/observations/.test(u.pathname)||
      u.pathname.endsWith('/suggestions')&&!u.searchParams.has('topics'))requests.push(r.method()+' '+u.pathname);
  });
  if(query){
    const row={id,title:'推荐卡排序交接',state:'开发中',cat:'广告体验',priority:'P1 高',owner:'',
      demandSummary:'比较新老排序策略的消耗',created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const shot=async name=>{
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-answer,.pc-assistant,.v-task')].
      filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'handoff-'+tag+'-'+name+'.png')});
  };
  await page.goto(url);
  const texts=['补齐切换日的复算依据','核对新老策略的主指标','发出复盘邀请'];
  for(const [i,text] of texts.entries()){
    await q('.v-priority [data-feedback-new]').click();
    const form=q('#feedback-form');
    await form.locator('[name=text]').fill(text);
    await form.locator('[name=dueDate]').fill(['2026-12-23','2026-12-27',''][i]);
    await form.locator('[type=submit]').click();
    await form.waitFor({state:'hidden'});
    if(i)await seen(q('.v-priority'),new RegExp('查看全部 '+(i+1)+' 项跟进'));
  }
  const start=query&&(await query()).revision;
  const panel=q('.vm-answer'),form=q('.vm-form'),box=form.locator('textarea'),submit=form.locator('[type=submit]');
  const ask=async (t,expected)=>{
    await box.fill(t);
    assert.equal(await submit.innerText(),'提问');
    await submit.click();await seen(panel,expected);
    assert.doesNotMatch(await panel.innerText(),/策略 B B3|待确认|已记录 · 进展/);
    return panel.innerText();
  };
  const tasks=/补齐切换日的复算依据.*核对新老策略的主指标.*日期未定.*发出复盘邀请/s;
  await q('.v-tabs [href$="/memory"]').click();
  await q('.vm-library .vm-subline').waitFor();
  requests.length=0;
  assert.match(await ask('所有待办',/下一步 · 3 项待跟进/),tasks);
  assert.deepEqual(requests,[]);
  const links=panel.locator('a[href*="/follow/f-"]');
  const hrefs=await links.evaluateAll(a=>a.map(b=>b.getAttribute('href')));
  assert.equal(new Set(hrefs).size,3);
  await links.nth(1).click();
  await seen(q('.v-matched'),/核对新老策略/);
  await shot('target');
  await q('.v-tabs [href$="/memory"]').click();
  const answer=await ask('帮我整理项目交接',/项目交接/);
  assert.match(answer,tasks);
  assert.doesNotMatch(answer,/其他项目|已归档|未指定的新值/);
  if(!query)assert.match(answer,/第 2 段.*DID.*干预前.*打开文档/s);
  await panel.scrollIntoViewIfNeeded();await shot('answer');
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open]'),bar=chat.locator('.pc-compose'),last=chat.locator('.pc-assistant').last();
  await bar.locator('textarea').fill('还有哪些待跟进？');
  await bar.locator('[type=submit]').click();
  await seen(last,tasks);
  await page.setViewportSize({width:390,height:844});
  await shot('mobile');
  await last.getByText('跟进记录',{exact:true}).nth(2).click();
  await seen(q('.v-matched'),/发出复盘邀请/);
  await q('.v-tabs [href$="/memory"]').click();
  await q('[data-memory=summary]').click();
  await seen(panel,tasks);
  assert.doesNotMatch(await panel.innerText(),/B3|待确认/);
  await box.fill('这里是没发出的想法');
  await panel.getByText('展开交接清单').click();
  await seen(panel,/项目交接/);
  assert.equal(await box.inputValue(),'这里是没发出的想法');
  await box.fill('');
  if(query)assert.equal((await query()).revision,start);
  assert.equal(requests.some(r=>r.includes('POST')||r.includes('/assistant')||r.includes('/agent/')),false,requests.join(','));
  await panel.locator('[data-memory=draft]').click();
  const draft=q('.vw-editor textarea');
  assert.match(await draft.inputValue(),tasks);
  assert.doesNotMatch(await draft.inputValue(),/B3|待确认|帮我整理项目交接|所有待办/);
  await q('.vw-editor [type=submit]').click();
  const saved=q('.vw-article a[href*="/follow/f-"]');
  await saved.nth(2).waitFor();
  assert.deepEqual(await saved.evaluateAll(a=>a.map(b=>b.getAttribute('href'))),hrefs);
  await seen(q('.vw-ref-live'),/当前 · 待跟进/);
  const savedDocument=page.url();
  await saved.first().click();
  await seen(q('.v-matched'),/补齐切换日/);
  await q('.v-matched [data-feedback-id]').click();
  await q('#feedback-form [name=status]').selectOption('已处理');
  await q('#feedback-form [type=submit]').click();
  await q('#feedback-form').waitFor({state:'hidden'});
  await page.reload();
  await seen(q('.feedback-linked .v-matched'),/补齐切换日.*已处理/s);
  await page.goto(savedDocument);await seen(q('.vw-ref-live'),/当前 · 已处理/);
  assert.equal(await q('.vw-ref-live').count(),3);
  await q('.v-tabs [href$="/memory"]').click();
  assert.doesNotMatch(await ask('还有哪些待跟进？',/下一步 · 2 项待跟进/),/补齐切换日/);
  if(query){
    assert.equal(new URL(projects).hostname,'127.0.0.1');
    const roster=new URL('/api/team-access',projects).href,owner='qa-reviewer';
    const team=await (await page.request.get(roster)).json();
    const added=await page.request.post(roster,{data:{revision:team.revision,operation:{
      type:'saveMember',id:owner,subject:owner,displayName:'复查人',roleId:'system:member',demandIds:[],revenueScopes:[],expiresAt:null}}});
    assert.equal(added.status(),200,await added.text());
    assert.ok((await query()).access?.assignmentPeople?.some(p=>p.id===owner));
    const ref={id:'review-qa',segment:1,date:'2026-12-15',at:'2026-12-15T13:00:00.000Z',source:'workspace',method:'ordinary',places:['feed'],
      week:true,meeting:false,owner,action:'复查配对覆盖',review:'2026-12-21',result:'',lines:['已保存的范围','原值变化 +2.00%'],
      period:{range:'filter',start:'2026-12-11',through:'2026-12-14',excluded:['2026-12-13'],reason:'数据延迟'}};
    const review={id:5216,title:'复查跟进',state:'实验中',cat:'广告体验',priority:'P1 高',owner,placements:['feed'],sidStart:'2026-12-10',
      created:'2026-12-01',updated:'2026-12-12',logs:[],reportReferences:[ref]};
    const put=async()=>query({revision:(await query()).revision,changes:[{c:'demands',k:String(review.id),v:review}]});
    await put();
    await page.goto(projects+'/'+review.id+'/memory');await page.reload();
    assert.match(await ask('所有待办',/下一步 · 1 项待跟进/),/第 1 段复查.*复查配对覆盖/s);
    await panel.locator('a[href$="/follow/r-review-qa"]').click();
    await seen(q('.v-task.v-matched'),/复查配对覆盖/);
    review.reportReferences=[{...ref,at:'2026-12-20T13:00:00.000Z',result:'已核对原数据',state:'done',previous:[ref]}];
    await put();await page.reload();
    await seen(q('.pp-evidence .v-matched'),/复查配对覆盖.*已核对原数据/s);
    assert.equal(await q('.v-task.v-matched').count(),0);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS '+tag+' all three tasks + separate plan, read-only short prompts, no pending SID, direct links from chat and saved brief, completed task fallback and mobile');
};
