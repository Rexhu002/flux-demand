const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function recency(page,projects,out,query){
  const id=query?5310:1001,mode=query?'sqlite':'demo',base=projects+'/'+id,q=s=>page.locator(s);
  if(query){
    const row={id,title:'每周进度',owner:'',state:'开发中',cat:'广告体验',priority:'P1 高',
      created:'2026-12-14',updated:'2026-12-15',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  const messages=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('/api/project-memory'))messages.push(new URL(r.url()).searchParams.get('view'));});
  await page.goto(base+'/docs');
  await q('.vw-index').waitFor();
  const write=async (first,n)=>page.evaluate(async ({id,first,n})=>{
    const row=rows.find(r=>r.id===id),store=FlowMemoryStore.open(row);
    if(first)await store.save({op:'add',kind:'progress',text:first});
    for(let i=0;i<n;i++)await store.save({op:'add',kind:'progress',text:'跟进对账与素材 '+(i+1)});
  },{id,first,n});
  const review=async size=>{
    const check=await page.evaluate(async id=>{
      const row=rows.find(r=>r.id===id),data=(await FlowMemoryStore.attention([row]))[0];
      const answer=await ProjectAttention.reply(row);
      return {hints:data.items.filter(n=>n.hint).map(n=>n.hint),limited:data.limited,reply:JSON.stringify(answer).includes('手记提到「暂停」')};
    },id);
    messages.length=0;
    await page.goto(base);
    await q('.vm-brief, [data-memory-brief]:not(:empty)').first().waitFor();
    if(typeof size==='number')await q('[data-va-inline]').filter({hasText:'手记提到「暂停」'}).waitFor();
    const inline=(await q('[data-va-inline]').textContent()).includes('手记提到「暂停」');
    const expect=typeof size==='number';
    assert.equal(check.limited,false);
    assert.equal(check.reply,expect,'question after '+size);
    assert.equal(inline,expect,'overview after '+size);
    if(expect)assert.deepEqual(check.hints,['暂停']);
    if(expect&&query)assert.equal(messages.filter(v=>v==='attention').length,Number(size>40),'review only if earlier open notes are outside this page');
    if(size===45){await page.screenshot({path:join(out,'recency-'+mode+'-long.png')});}
    await page.goto(base+'/docs');await q('.vw-index').waitFor();
  };
  await write('项目已暂停',0);await review(0);
  await write('',9);await review(9);
  await write('',36);await review(45);
  await write(query?'研发已开工':'今天开始实验',0);await review('superseded');
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' project status evidence remains visible after 45 unrelated progress updates and yields to a newer state');
};
