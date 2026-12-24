const {join}=require('node:path');
const assert=require('node:assert/strict');
// Only a disposable browser profile and isolated local SQLite workspace.
module.exports=async function long(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5142:1001,q=s=>page.locator(s),errors=[],calls=[];
  const uri=projects+'/'+id+'/memory',seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  const phrase='早期假设甲',support='早期假设乙',reason='旧版位没有配对覆盖',pending='早期想法丙',decision='早期决定先复核素材';
  if(query){
    const row={id,title:'长期推荐卡项目',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const before=query&&await query();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  await page.goto(projects);
  await q('.v-table-row').first().waitFor();
  await page.evaluate(async ({id,phrase,support,reason,pending,decision})=>{
    const row=rows.find(n=>n.id===id),store=FlowMemoryStore.open(row);
    const add=(kind,text)=>store.save({op:'add',kind,text});
    const review=async (label,state,result)=>{
      const old=await add('hypothesis',label);
      await store.save({op:'verify',id:old.id,baseVersion:1,state,result});
    };
    await review(phrase,'refuted',reason);
    await review(support,'supported','两次测量方向一致');
    await add('hypothesis',pending);await add('hypothesis','最近想法丁');
    await add('decision',decision);await add('decision','第二个决定，独立核对日期');
    for(let i=0;i<103;i++)await add('progress','日常记录 '+i);
  },{id,phrase,support,reason,pending,decision});
  await page.goto(uri);
  const input=q('.vm-form textarea'),send=q('.vm-form button'),answer=q('.vm-answer');
  await seen(q('.vm-list'),/日常记录 102/);
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))calls.push({path:url.pathname,method:r.method(),search:url.search});
  });
  const ask=async words=>{
    await input.fill(words);
    assert.equal(await send.innerText(),'提问');
    await send.click();await answer.waitFor();
    return answer.innerText();
  };
  const no=await ask('哪些假设未获支持？');
  assert.match(no,/早期假设甲.*旧版位没有配对覆盖/s);
  assert.doesNotMatch(no,/早期假设乙|最近想法丁/);
  assert.match(await ask('哪些假设没有得到支持？'),/早期假设甲/);
  assert.match(await ask('哪些假设有证据支持？'),/早期假设乙/);
  const checked=await ask('已经复核过哪些假设？');
  assert.match(checked,/早期假设甲/);assert.match(checked,/早期假设乙/);
  assert.doesNotMatch(checked,/早期想法丙|最近想法丁/);
  const open=await ask('还有哪些待验证的想法？');
  assert.match(open,/早期想法丙/);assert.match(open,/最近想法丁/);
  assert.doesNotMatch(open,/早期假设甲|早期假设乙/);
  const decisions=await ask('现在的决定是什么？');
  assert.match(decisions,/早期决定先复核素材/);
  assert.match(decisions,/第二个决定/);
  const segment=query?1:2;
  const matches=await ask('第 '+segment+' 段有哪些已复核的假设？');
  assert.match(matches,/早期假设甲/);assert.match(matches,/早期假设乙/);
  await answer.scrollIntoViewIfNeeded();await page.screenshot({path:join(out,'long-'+mode+'-scope.png')});
  assert.doesNotMatch(await ask('第 5 段哪些假设还没验证过？'),/早期想法丙|最近想法丁/);
  await q('[data-memory-filter]').selectOption('hypothesis/reviewed');
  await seen(q('.vm-list'),/早期假设甲/);await seen(q('.vm-list'),/早期假设乙/);
  assert.doesNotMatch(await q('.vm-list').innerText(),/早期想法丙|日常记录/);
  assert.deepEqual(calls.filter(c=>/assistant|experiment-data|observations/.test(c.path)),[]);
  if(query){
    const reads=calls.filter(c=>c.path==='/api/project-memory');
    assert.equal(reads.length,9,'one filtered read for each of 8 questions and 1 list filter');
    assert.ok(reads.some(c=>c.search.includes('state=reviewed')&&c.search.includes('segment=1')));
    assert.ok(reads.every(c=>c.method==='GET'&&!c.search.includes('before=')));
    assert.equal((await query()).revision,before.revision);
  }
  const button=q('[data-memory=export]'),filter=q('[data-memory-filter]'),search=q('.vm-filter input');
  async function download(){
    const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
    return require('node:fs').readFileSync(await file.path(),'utf8');
  }
  await seen(button,/导出筛选结果/);
  const reviewed=await download();
  assert.match(reviewed,/已复核 · 共 2 条/);
  assert.match(reviewed,/早期假设乙/);assert.match(reviewed,/早期假设甲/);
  assert.doesNotMatch(reviewed,/日常记录|早期想法丙|早期决定/);
  await search.fill('没有配对覆盖');
  await q('.vm-list').filter({hasNotText:/早期假设乙/}).waitFor();
  const matching=await download();
  assert.match(matching,/已按关键词筛选 · 共 1 条/);
  assert.match(matching,/早期假设甲/);assert.doesNotMatch(matching,/早期假设乙|日常记录/);
  await search.fill('');await filter.selectOption('progress');
  await seen(q('.vm-list'),/日常记录 102/);
  const progress=await download();
  assert.match(progress,/进展 · 共 103 条/);assert.equal(progress.match(/记录编号 /g).length,103);
  assert.match(progress,/日常记录 0\n/);assert.doesNotMatch(progress,/早期假设/);
  if(query){
    // Another independent editor writes after the first export page. Do not
    // mix pages from two snapshots, even if the project version is unchanged.
    const second=/\/api\/project-memory\?.*export=1.*before=/;
    let edits=0,unexpected=0;
    const count=()=>unexpected++;
    page.on('download',count);
    await page.route(second,async route=>{
      edits++;
      const u=new URL(route.request().url());
      const next=new URL(u.pathname,u.origin);
      next.searchParams.set('id',id);next.searchParams.set('company',u.searchParams.get('company'));
      const data=await (await page.request.get(next.href)).json();
      const write=await page.request.post(next.href,{data:{op:'add',eventId:'another-edit',demandVersion:data.version,
        kind:'progress',text:'测试另一位记录人同时操作'}});
      assert.equal(write.status(),200);
      await route.continue();
    },{times:1});
    await button.click();await seen(q('#toast'),/手记已更新/);
    assert.equal(edits,1);assert.equal(unexpected,0);page.off('download',count);
  }
  await filter.selectOption('withdrawn');await button.waitFor({state:'hidden'});
  await q('.vm-tab[data-memory=sources]').click();assert.equal(await button.isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' early decisions and reviews after 103 entries, one scoped page per question, filtered and paginated export');
};
