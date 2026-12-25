const {join}=require('node:path');
const assert=require('node:assert/strict');
// The first page contains only recent progress. Both the former edition and
// the current decision predate it. The former edition came from chat.
module.exports=async function trail(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5250:1001,q=s=>page.locator(s),errors=[],calls=[];
  const uri=projects+'/'+id,segment=query?1:2,seen=(el,re)=>el.filter({hasText:re}).first().waitFor();
  if(query){
    const row={id,title:'长期项目决定变化',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',
      created:'2026-12-01',updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const before=query&&await query();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  await page.goto(projects);
  await q('.v-table-row').first().waitFor();
  await page.evaluate(async id=>{
    const row=rows.find(n=>n.id===id),store=FlowMemoryStore.open(row);
    const add=(kind,text,values={})=>store.save({op:'add',kind,text,...values});
    const first=await add('decision','早期决定先复核素材',{via:'chat'});
    await store.save({op:'supersede',id:first.id,baseVersion:1,text:'最新决定单独分析',reason:'两类素材的覆盖不同'});
    const dropped=await add('decision','不应看到的旧方案',{via:'chat'});
    await store.save({op:'withdraw',id:dropped.id,baseVersion:1});
    for(let i=0;i<103;i++)await add('progress','日常记录 '+i);
  },id);
  await page.goto(uri+'/memory');
  const input=q('.vm-form textarea'),send=q('.vm-form button'),answer=q('.vm-answer');
  await seen(q('.vm-list'),/日常记录 102/);
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname.startsWith('/api/'))calls.push({path:url.pathname,method:r.method(),search:url.searchParams});
  });
  const ask=async words=>{
    await input.fill(words);
    assert.equal(await send.innerText(),'提问');
    await send.click();await answer.waitFor();
    return answer.innerText();
  };
  const old=/早期决定先复核素材/,current=/最新决定单独分析/;
  const both=await ask('第 '+segment+' 段我们的决定怎么变的？');
  assert.match(both,/早期决定先复核素材.*最新决定单独分析.*两类素材的覆盖不同/s);
  assert.doesNotMatch(both,/不应看到的旧方案|部分手记尚未加载|日常记录/);
  const chat=await ask('对话里记了哪些决定？');
  assert.match(chat,old);assert.match(chat,/已被 v2 替代/);
  assert.doesNotMatch(chat,/最新决定|不应看到/);
  if(query){
    const reads=calls.filter(c=>c.path==='/api/project-memory');
    assert.equal(reads.length,2);
    assert.equal(reads[0].search.get('stage'),String(segment));
    assert.equal(reads[1].search.get('origin'),'chat');
    assert.ok(reads.every(c=>c.method==='GET'&&c.search.get('topic')==='decision'&&!c.search.has('before')));
    assert.deepEqual(calls.filter(c=>/assistant|experiment-data|observations|suggestions/.test(c.path)),[]);
  }
  await answer.locator('a[href*="/history/decision-chat"]').click();
  const list=q('.vs-list'),origin=q('[data-vs-origin]'),kind=q('[data-vs-kind]'),reset=q('[data-vs=clear]');
  await seen(list,old);assert.doesNotMatch(await list.innerText(),current);
  await origin.selectOption('');await seen(list,current);
  await seen(list,old);assert.equal(await kind.inputValue(),'decision');
  assert.equal(await q('[data-vs=mark]').count(),0);
  await reset.click();await seen(list,/日常记录 102/);
  assert.ok(await origin.isVisible(),'even the first unfiltered page with no chat entries needs an origin filter');
  assert.doesNotMatch(await list.innerText(),old);
  await q('[data-vs=mark]').click();
  await kind.selectOption('decision');await seen(list,old);
  await q('[data-vs-segment]').selectOption('s'+segment);
  await seen(list,current);
  await page.screenshot({path:join(out,'trail-'+mode+'-editions.png')});
  await origin.selectOption('chat');await seen(list,old);
  assert.doesNotMatch(await list.innerText(),current);
  assert.equal(await q('[data-vs=since] b').count(),0);
  await q('[data-vs=since]').click();
  await seen(q('.vs-info'),/上次阅读后|标记于/);
  assert.doesNotMatch(await list.innerText(),/早期决定|最新决定/);
  await q('[data-vs=since]').click();await seen(list,old);
  if(query){
    // Delay one scoped read across a second choice and check the late result.
    let release,entered;
    const blocked=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
    await page.route(/\/api\/project-memory\?.*origin=message/,async route=>{
      const response=await route.fetch();entered();await blocked;await route.fulfill({response});
    },{times:1});
    const returned=page.waitForResponse(r=>r.url().includes('origin=message'));
    await origin.selectOption('message');
    try{
      await Promise.race([ready,page.waitForTimeout(3000).then(()=>{throw Error('missing history lookup');})]);
      await origin.selectOption('chat');await seen(list,old);
    }finally{release();}
    await returned;
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    assert.match(await list.innerText(),old);
  }
  await page.setViewportSize({width:375,height:800});
  await page.reload();await seen(list,old);
  assert.equal(await origin.inputValue(),'chat');
  assert.equal(await q('[data-vs-segment]').inputValue(),'s'+segment);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
  await page.screenshot({path:join(out,'trail-'+mode+'-mobile.png')});
  await reset.click();await seen(list,/日常记录 102/);
  if(query)assert.equal((await query()).revision,before.revision);
  assert.deepEqual(calls.filter(c=>c.path==='/api/project-memory'&&c.method!=='GET'),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' long project recall by stage and origin, older editions, stale filters, bookmark, reset and mobile link');
};
