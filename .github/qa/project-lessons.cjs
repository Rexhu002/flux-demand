// No real projects or model endpoint. The SQLite run uses a second shared
// project and a third one with no common dimension.
const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function lessons(page,projects,out,query){
  const mode=query?'sqlite':'demo',q=s=>page.locator(s),errors=[],calls=[],answer=q('.vm-answer');
  const seen=(scope,re)=>scope.filter({hasText:re}).first().waitFor();
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' page overflow');
    await page.screenshot({path:join(out,'lessons-'+mode+'-'+name+'.png')});
  };
  page.on('pageerror',error=>{console.error(error.stack);errors.push(error.message);});
  page.on('request',req=>{
    const u=new URL(req.url());
    if(u.pathname.startsWith('/api/'))calls.push([req.method(),u.pathname,u.searchParams]);
  });
  const perform=async (text,re)=>{
    const input=q('.vm-form textarea'),submit=q('.vm-form button');
    await input.fill(text);assert.equal(await submit.innerText(),'提问');
    await submit.click();
    await seen(answer,re);
  };
  const path=projects+'/1001';
  let before,seedId;
  if(query){
    const {revision}=await query();
    const related={id:5091,title:'相关实验复核',cat:'流量策略',priority:'P1 高',owner:'',state:'实验中',
      created:'2026-11-11',updated:'2026-12-03',placements:['feed'],logs:[]};
    const other={...related,id:5092,title:'不应读取的项目',placements:['separate']};
    await query({revision,changes:[related,other].map(v=>({c:'demands',k:String(v.id),v}))});
    const url=projects.split('/?')[0]+'/api/project-memory?company=default&id=5091';
    const api=page.context().request;
    const current=await api.get(url);
    assert.equal(current.status(),200);
    const {version}=await current.json();
    const post=async input=>{
      const {randomUUID}=require('node:crypto');
      const res=await api.post(url,{data:{...input,eventId:randomUUID(),demandVersion:version}});
      assert.equal(res.status(),200);return (await res.json()).item;
    };
    const note=await post({op:'add',kind:'hypothesis',text:'素材分层能解释全部差异'});
    seedId=note.id;
    await post({id:note.id,op:'verify',state:'refuted',baseVersion:1,result:'同覆盖范围内仍有差异'});
    const blocked=await post({op:'add',kind:'blocker',text:'素材分层回传延迟'});
    await post({id:blocked.id,op:'verify',state:'resolved',baseVersion:1,result:'补齐后再比较共同完整日'});
    await post({op:'add',kind:'hypothesis',text:'这一条只是内部猜想'});
    before=await query();
  }
  await page.goto(path);
  const examples=q('.vm-prompts [data-question="类似项目怎么做的？"]');
  await examples.click();
  await seen(answer,/未获支持/);
  assert.match(await answer.innerText(),/已解决/);
  assert.doesNotMatch(await answer.innerText(),/内部猜想|不应读取的项目/);
  assert.equal(await answer.locator('[data-memory=draft]').count(),0);
  if(!query){
    assert.match(await answer.innerText(),/有证据支持/);
    assert.match(await answer.innerText(),/模拟材料/);
  }
  const reads=()=>calls.filter(x=>x[1]==='/api/project-memory'&&x[2].get('view')==='lessons');
  assert.equal(reads().length,query?1:0);
  if(query){
    assert.ok(reads()[0][2].get('ids').split(',').includes('5091'));
    assert.ok(!reads()[0][2].get('ids').split(',').includes('5092'));
    assert.doesNotMatch(reads()[0][2].toString(),/素材|%E7%B4%A0/);
  }
  await page.waitForFunction(()=>document.querySelector('.vm-answer').getBoundingClientRect().top<innerHeight-150);
  await shot('overview');
  await perform('其他项目遇到过素材分层吗？',/类似项目 · 素材分层/);
  await seen(answer,/回传延迟/);
  await answer.evaluate(el=>el.scrollIntoView({block:'start'}));
  assert.equal(await answer.locator('.vl-project').count(),1);
  assert.equal(await answer.locator('.vl-project header').count(),1,'same project, one source header');
  await shot('topic');
  await page.setViewportSize({width:390,height:844});
  await answer.evaluate(el=>el.scrollIntoView({block:'start'}));
  await shot('mobile');
  await page.setViewportSize({width:1360,height:840});
  await perform('类似项目遇到过「没有对应依据」吗？',/没有找到/);
  assert.equal(await answer.locator('a').count(),0);
  await perform('其他项目有哪些未获支持的假设？',/未获支持/);
  const hit=answer.locator('a[href*="/memory/"]').first();
  await hit.click();
  await page.waitForURL(query?new RegExp('5091/memory/'+seedId+'/v2$'):/1005\/memory\/sample-1005-2\/v2$/);
  await seen(q('.vm-note').first(),/素材分层/);
  await shot('source');
  await page.goto(path);
  await q('.v-heading [data-agent-chat]').click();
  const chat=q('#project-inbox .pc-compose');
  await chat.locator('textarea').fill('其他项目「素材分层」怎么处理？');
  await chat.locator('[type=submit]').click();
  const message=q('#project-inbox .pc-assistant').last();
  await seen(message,/处理记录/);
  assert.doesNotMatch(await message.innerText(),/未获支持/);
  assert.equal(await message.locator('[data-pc-write]').count(),0);
  await shot('chat');
  await message.locator('[data-pc-source]').first().click();
  await seen(q('.vm-note').first(),/已解决/);
  if(query){
    assert.equal(reads().length,5);
    assert.equal((await query()).revision,before.revision);
    assert.deepEqual(calls.filter(r=>r[0]==='POST'&&/project-memory|workspace|assistant|agent/.test(r[1])),[]);
  }else assert.deepEqual(calls.filter(x=>/project-memory|workspace|assistant|agent|experiment-data/.test(x[1])),[]);
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' cross-project decisions, evidence in both directions, topic, exact source, no model, no mutation, mobile');
};
