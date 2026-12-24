const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function proofs(page,projects,out,query){
  const mode=query?'sqlite':'demo',q=s=>page.locator(s),errors=[],calls=[],dialog=q('.vm-dialog[open]');
  const seen=(scope,re)=>scope.filter({hasText:re}).first().waitFor();
  const button=name=>page.getByRole('button',{name,exact:true});
  const section=name=>q('.v-tabs a[href$="/'+name+'"]').click();
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:join(out,'proof-'+mode+'-'+name+'.png')});
  };
  page.on('pageerror',error=>{console.error(error.stack);errors.push(error.message);});
  page.on('request',req=>{
    const url=new URL(req.url());
    if(url.pathname==='/api/project-memory'&&req.method()==='POST')calls.push(req.postDataJSON());
    if(!query&&/^\/api\/(workspace|project-memory|assistant|agent|experiment-data)/.test(url.pathname))errors.push(url.pathname);
  });
  const id=query?5020:1001;
  let before,record;
  if(query){
    const ref={id:'recall-qa',segment:1,date:'2026-12-15',at:'2026-12-15T13:00:00.000Z',source:'workspace',method:'ordinary',places:['feed'],
      week:true,meeting:false,owner:'',action:'',review:'',result:'',lines:['保存时的分组','原值变化 +2.00%'],
      period:{range:'filter',start:'2026-12-11',through:'2026-12-14',excluded:['2026-12-13'],reason:'数据延迟'}};
    record={id,title:'报告引用复核',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',
      created:'2026-12-01',updated:'2026-12-12',placements:['feed'],sidStart:'2026-12-10',logs:[],
      reportReferences:[ref,{...ref,id:'wrong',segment:2,lines:['不应出现的其他段']}]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:record}]});
    before=await query();
  }
  const path=projects+'/'+id;
  await page.goto(path);
  const form=q('.vm-form');
  await form.locator('textarea').fill('怀疑覆盖变化会影响样本构成');
  await form.locator('button').click();
  await seen(q('.vm-output'),/已记录/);
  if(!query){
    await section('experiments');
    await button('查看完整报告').click();
    await page.getByRole('combobox',{name:'比较分组',exact:true}).selectOption({label:'策略 C 相对 基线'});
    await button('引用到报告').click();
    await button('加入草稿').click();await button('加入草稿').waitFor({state:'hidden'});
    await button('收起操作提示').click();
    await q('#toast').waitFor({state:'hidden'});
    await page.getByRole('link',{name:'返回项目',exact:true}).click();
  }
  await section('follow');
  const action=button('用此引用复核假设').first();
  await action.waitFor();
  await action.click();
  if(!query){
    await q('.vp-options').waitFor();
    await shot('choices');
    await q('.vp-options button').filter({hasText:/覆盖变化会影响/}).click();
  }
  const pick=dialog.locator('[name=evidence]');
  await pick.waitFor();
  assert.equal(await pick.inputValue(),'0');
  assert.equal(await pick.locator('option').count(),2);
  assert.equal(await dialog.locator('[name=state]').inputValue(),'','the human chooses the result');
  const preview=dialog.locator('.vp-preview');
  await seen(preview,query?/排除 2026-12-13.*探索性筛选/:/第 2 段.*DID.*空转期.*生效日.*干预后/);
  await preview.locator('summary').first().click();
  await seen(preview,query?/原值变化 \+2.00%/:/策略 C/);
  await shot('verify');
  await pick.selectOption('');
  assert.equal(await preview.innerText(),'');
  await pick.selectOption('0');
  await page.setViewportSize({width:390,height:844});
  await shot('mobile');
  assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.querySelector('.vm-scroll').scrollWidth<=d.querySelector('.vm-scroll').clientWidth+1));
  await page.setViewportSize({width:1360,height:840});
  await dialog.locator('[name=state]').selectOption('refuted');
  await dialog.locator('[type=submit]').click();
  await dialog.waitFor({state:'hidden'});
  const proof=q('.vm-note .vp-saved').first();
  await seen(proof,/复核引用/);
  await proof.locator('summary').first().click();
  await shot('saved');
  await section('follow');
  const back=q('.vp-slot details').filter({hasText:/覆盖变化会影响/});
  await back.locator('summary').click();
  await back.locator('a').click();
  await seen(proof,/复核引用/);
  const pin=page.url();
  assert.match(pin,/\/memory\/[a-z0-9_-]+\/v2$/i);
  if(query){
    assert.deepEqual(calls.at(-1).reference,{id:'recall-qa',at:'2026-12-15T13:00:00.000Z'});
    assert.doesNotMatch(JSON.stringify(calls),/保存时的分组|不应出现的其他段/);
    assert.equal((await query()).revision,before.revision,'review should never change the workspace');
    const initial=record.reportReferences[0];
    const next={...initial,at:'2026-12-16T10:00:00Z',lines:['这是新版结果'],previous:[initial]};
    await query({revision:before.revision,changes:[{c:'demands',k:String(id),v:{...record,reportReferences:[next]}}]});
    await page.reload();
    await seen(proof,/历史版本/);await proof.locator('summary').first().click();
    assert.match(await proof.innerText(),/原值变化 \+2.00%/);
    assert.doesNotMatch(await proof.innerText(),/这是新版结果/);
    await shot('previous');
  }else{
    await proof.locator('a').click();
    await page.waitForURL(/#experiments\/1001\/2\?.*ref=/);
    await q('reference-comparison').first().waitFor();
    await shot('compare');
    await page.goto(pin);
  }
  const external=[];
  page.on('request',r=>{
    if(/\/api\/(?:experiment-data|assistant\/chat)/.test(new URL(r.url()).pathname))external.push(r.url());
  });
  const priorWrites=calls.length;
  const question='哪些假设未获支持？',answer=q('.vm-answer'),proofButton='[data-vm-continue="看复核数据"]';
  await form.locator('textarea').fill(question);await form.locator('[type=submit]').click();
  await answer.locator(proofButton).click();await seen(answer,/复核时的实验数据/);
  await seen(answer.locator('.vp-recall'),query?/原值变化 \+2.00%/:/策略 C/);
  const historical=query?/历史版本.*排除 2026-12-13.*探索性筛选/s:/DID.*空转期.*生效日.*干预后/s;
  assert.match(await answer.textContent(),historical);
  assert.doesNotMatch(await answer.textContent(),/这是新版结果|不应出现的其他段/);
  await answer.scrollIntoViewIfNeeded();
  await shot('answer');
  await q('.v-heading [data-agent-chat]').click();
  const agent=q('#project-inbox[open]'),last=agent.locator('.pc-assistant').last();
  const ask=async text=>{await agent.locator('.pc-compose textarea').fill(text);await agent.locator('.pc-compose [type=submit]').click();};
  await ask(question);
  await last.locator(proofButton).waitFor();
  await ask('这条复核用了哪份数据？');
  await seen(last,/复核时的实验数据/);
  assert.match(await last.textContent(),historical);
  assert.doesNotMatch(await last.textContent(),/这是新版结果|不应出现的其他段/);
  await page.setViewportSize({width:390,height:844});
  await last.locator('.vp-recall').scrollIntoViewIfNeeded();await shot('recall-mobile');
  assert.ok(await agent.evaluate(el=>el.scrollWidth<=el.clientWidth+2&&el.querySelector('.pc-log').scrollWidth<=el.querySelector('.pc-log').clientWidth+2));
  await page.setViewportSize({width:1360,height:840});
  await last.locator('[data-pc-write]').click();
  const editor=q('.vw-editor textarea');
  await editor.waitFor();
  const captured=await editor.inputValue();
  assert.match(captured,historical);assert.match(captured,query?/原值变化 \+2.00%/:/策略 C/);
  assert.doesNotMatch(captured,/这是新版结果|不应出现的其他段/);
  assert.ok(captured.includes(new URL(pin).hash));
  assert.equal(calls.length,priorWrites);assert.deepEqual(external,[]);
  await page.goto(pin);
  const note=q('.vm-list .vm-note').first();
  await note.locator('[data-memory=reopen]').click();
  await dialog.locator('[type=submit]').click();
  await seen(note,/版本记录 · 3/);
  assert.equal(page.url(),pin.slice(0,-3),'own edit moves to current note');
  await page.goto(pin);
  await seen(q('.vm-edition'),/引用版本 v2.*只读.*v3/);
  await seen(note,/未获支持/);
  await seen(proof,/复核引用/);
  assert.equal(await note.locator('[data-memory]').count(),0);
  await q('.vm-edition').scrollIntoViewIfNeeded();
  await shot('pinned');
  await q('.vm-edition a').click();
  await seen(note,/版本记录 · 3/);
  assert.equal(await proof.count(),0,'reopened item must not carry old proof');
  await page.goto(pin+'9');
  await seen(q('.vm-list'),/版本 v29 不可用/);
  assert.equal(await note.count(),0);
  await q('.vm-subline [data-memory=notes]').click();
  await seen(note,/版本记录 · 3/);
  assert.ok(page.url().endsWith('/memory'));
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' saved reference → choose a compatible hypothesis → optional evidence + explicit review → exact historical snapshot with no mutation');
};
