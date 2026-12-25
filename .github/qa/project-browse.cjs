const assert=require('node:assert/strict');
const {join}=require('node:path');
// This exercise uses only an isolated local project or the disposable demo.
module.exports=async function browse(page,projects,out,query){
  const id=query?5143:1001,mode=query?'sqlite':'demo',url=projects+'/'+id+'/memory';
  const q=s=>page.locator(s),show=(e,re)=>e.filter({hasText:re}).first().waitFor();
  const filter=q('[data-memory-filter]'),segment=q('[data-memory-segment]'),list=q('.vm-list'),search=q('.vm-filter input');
  const draft=q('.vm-form textarea'),answer=q('.vm-answer'),errors=[],calls=[];
  const options={kind:'hypothesis',state:'reviewed',segment:2};
  const proof='版位 A 引用的对照覆盖不足',frag='第 2 段有哪些已复核的假设？';
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  async function capture(name){
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-filter,.vm-library,.vm-answer,.vm-note')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'browse-'+mode+'-'+name+'.png')});
  }
  const seed=async ({id,n,proof})=>{
    const row=rows.find(r=>r.id===id),store=FlowMemoryStore.open(row);
    for(let i=0;i<n;i++){
      const title=n===1?'已封存分段的早期想法':'素材分层方案 '+i;
      const item=await store.save({op:'add',kind:'hypothesis',text:title});
      await store.save({op:'verify',state:i%6===1?'supported':'refuted',id:item.id,baseVersion:1,
        result:i%6===1?'两个完整日表现一致':proof});
    }
  };
  if(query){
    const row={id,title:'推荐卡排序 · 分段复核',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',
      created:'2026-12-01',updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'test-1',logs:[]};
    const set=async v=>query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v}]});
    await set(row);await page.goto(projects);await q('.v-table-row').first().waitFor();
    await page.evaluate(seed,{id,n:1,proof});
    await set({...row,sid:'test-2',sidStart:'2026-12-11',segmentHistory:[{number:1,start:row.sidStart,closed:'2026-12-11',sid:'test-1'}]});
    await page.reload();
  }else await page.goto(projects);
  await q('.v-table-row').first().waitFor();
  await page.evaluate(seed,{id,n:36,proof});
  assert.equal(await page.evaluate(({id,options})=>ProjectSpace.listPath({id},options),{id,options}),
    '#projects/'+id+'/memory/list/hypothesis-reviewed/s2');
  assert.equal(await page.evaluate(id=>{
    const path='#projects/'+id+'/memory/';
    return ['list/hypothesis-unknown','list/hypothesis-reviewed/s0','list/decision/s2?company=other','list/decision/s0001',
      'list/decision/s2/extra','list/decision/s9007199254740992','list/withdrawn'].every(x=>!ProjectSpace.route(path+x))&&
      ProjectSpace.route(path+'list/v2')[3]==='list';
  },id),true);
  await page.goto(url);
  await show(list,/素材分层方案 35/);
  page.on('request',req=>{if(req.url().includes('/api/'))calls.push([req.method(),req.url()]);});
  await draft.fill(frag);await q('.vm-form [type=submit]').click();await show(answer,/查看全部匹配/);
  assert.match(await answer.innerText(),/36 条/);
  assert.equal(await answer.locator('.vm-ref').count(),4);
  const buffer='还在写的说明，不应该丢失';
  await draft.fill(buffer);
  await answer.locator('[data-memory=browse]').click();
  await show(q('.vm-subline'),/已显示 30 条/);
  assert.equal(await filter.inputValue(),'hypothesis/reviewed');assert.equal(await segment.inputValue(),'2');
  assert.equal(await draft.inputValue(),buffer);
  assert.match(page.url(),/\/memory\/list\/hypothesis-reviewed\/s2$/);
  await capture('selection');
  await q('[data-memory=more]').click();await show(q('.vm-subline'),/共 36 条/);
  assert.equal(await list.locator('[data-record]').count(),36);
  assert.doesNotMatch(await list.innerText(),/已封存分段/);
  await search.fill('对照覆盖不足');await show(q('.vm-subline'),/共 30 条/);
  assert.doesNotMatch(page.url(),/不足|%[0-9a-fA-F]{2}|q=/);
  await page.reload();await show(q('.vm-subline'),/已显示 30 条/);
  assert.equal(await filter.inputValue(),'hypothesis/reviewed');assert.equal(await segment.inputValue(),'2');
  assert.equal(await search.inputValue(),'');
  const [file]=await Promise.all([page.waitForEvent('download'),q('[data-memory=export]').click()]);
  const body=require('node:fs').readFileSync(await file.path(),'utf8');
  assert.match(body,/已复核 · 第 2 段 · 共 36 条/);
  assert.doesNotMatch(body,/已封存分段|还在写的说明/);
  await segment.selectOption('1');
  await show(q('.vm-subline'),query?/共 1 条/:/共 0 条/);
  assert.doesNotMatch(await list.innerText(),/素材分层方案/);
  await q('.vm-subline [data-memory=notes]').click();await show(list,/素材分层方案 35/);
  assert.equal(await filter.inputValue(),'');assert.equal(await segment.inputValue(),'');assert.equal(page.url(),url);
  await page.setViewportSize({width:390,height:844});
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox[open] .pc-compose');
  await chat.locator('textarea').fill('第 2 段哪些假设未获支持？');await chat.locator('[type=submit]').click();
  const targets=q('#project-inbox[open] [data-pc-source]').filter({hasText:'查看全部匹配'});
  await targets.first().click();await show(q('.vm-subline'),/共 30 条/);
  assert.equal(await filter.inputValue(),'hypothesis/refuted');assert.equal(await segment.inputValue(),'2');
  assert.doesNotMatch(await list.innerText(),/两个完整日表现一致/);
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    if(width===320){await page.reload();await show(q('.vm-subline'),/共 30 条/);}
    await page.waitForFunction(()=>{
      const first=document.querySelector('.vm-list .vm-note')?.getBoundingClientRect();
      return first&&first.top>=0&&first.top<innerHeight-120;
    });
    await capture('mobile-'+width);
  }
  await q('[data-memory=compose]').click();
  assert.equal(await draft.evaluate(e=>e===document.activeElement),true);
  assert.equal(await segment.inputValue(),'2');
  assert.deepEqual(calls.filter(([m,u])=>m==='POST'&&/project-memory|assistant\/chat|agent\/v1|experiment-data/.test(u)),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' scoped list from memory and chat, retained selection, draft, older page, 36 matching exports, scoped mobile');
};
