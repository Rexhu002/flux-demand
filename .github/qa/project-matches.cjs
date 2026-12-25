const {join}=require('node:path');
const assert=require('node:assert/strict');
module.exports=async function matches(page,projects,out,query){
  const mode=query?'sqlite':'demo',id=query?5078:1001,project=projects+'/'+id,q=s=>page.locator(s);
  const errors=[],calls=[],text='素材分层明细还缺一份对账结果，先请数据同学核对分区。';
  const badge=host=>host.locator('.vm-match'),ready=(el,re)=>el.filter({hasText:re}).first().waitFor();
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('request',r=>{if(r.url().includes('/api/'))calls.push([r.method(),new URL(r.url()).pathname]);});
  const posts=()=>calls.filter(([m,p])=>m==='POST'&&p==='/api/project-memory').length;
  async function shot(label){
    await page.evaluate(async()=>{
      await document.fonts.ready;
      await Promise.allSettled(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished));
    });
    await q('#toast').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vm-match,.vi-dialog[open],.pc-journal')].
      filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'matches-'+mode+'-'+label+'.png')});
  }
  if(query){
    const row={id,title:'推荐卡排序复核',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2026-12-01',
      updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  await page.goto(project+'/memory');
  const form=q('.vm-form'),input=form.locator('textarea'),kind=form.locator('select[name=mode]'),save=form.locator('[type=submit]');
  await kind.selectOption('blocker');
  await input.fill(text);
  await save.click();
  await ready(q('.vm-note'),/素材分层明细还缺/);
  await input.fill(text.slice(0,-1));
  await kind.selectOption('blocker');
  await ready(badge(form),/有相同表述/);
  await ready(save,/另记一条/);
  const first=await badge(form).locator('a').getAttribute('href');
  assert.match(first,new RegExp('/'+id+'/memory/[^/]+/v1$'));
  const reads=calls.filter(([m,p])=>p==='/api/project-memory'&&m==='GET').length;
  await kind.selectOption('hypothesis');
  assert.ok(await badge(form).isHidden());
  await kind.selectOption('blocker');
  await input.fill(text+' 今日已复查');
  assert.ok(await badge(form).isHidden());
  await input.fill(text);
  await ready(badge(form),/有相同表述/);
  assert.equal(calls.filter(([m,p])=>p==='/api/project-memory'&&m==='GET').length,reads);
  await input.fill('');
  if(!query){
    const d=q('dialog.vi-dialog[open]');
    await q('.vm-library [data-intake]').click();
    await ready(badge(d),/有相同表述/);
    await ready(d.locator('[type=submit]'),/另收一条/);
    assert.equal(await badge(d).locator('a').getAttribute('href'),first);
    await d.locator('textarea').fill(text+' 有补充');
    assert.ok(await badge(d).isHidden());
    await d.locator('textarea').fill(text);
    await shot('message');
    await d.locator('[data-vi=skip]').click();
    await d.locator('[data-vi=ignore]').click();
    await ready(d.locator('.vi-source'),/AI 推断/);
    await d.locator('[data-vi=close]').first().click();
    assert.equal(await q('.vm-note').filter({hasText:text}).count(),1);
  }
  const chat=q('#project-inbox[open]'),draft=chat.locator('.pc-journal');
  await q('.v-heading [data-agent-chat]').click();
  await chat.locator('.pc-compose textarea').fill('记阻塞 '+text);
  await chat.locator('.pc-compose [type=submit]').click();
  await ready(badge(draft),/有相同表述/);
  await ready(draft.locator('[type=submit]'),/另记一条/);
  await draft.locator('[data-pj-cancel]').click();
  await chat.locator('[data-dismiss]').click();
  await q('.v-tabs [href$="/docs"]').click();
  await q('.vw-index [data-vw-new]').first().click();
  await q('.vw-editor [name=title]').fill('素材分层复核会议');
  await q('.vw-editor textarea').fill('## 阻塞\n- '+text+'\n## 待验证\n- '+text);
  await q('.vw-editor [type=submit]').click();
  await q('.ve-doc summary').click();
  const clip=q('[data-ve-line="2"]');
  await ready(badge(clip),/有相同表述/);
  assert.equal(await badge(clip).locator('a').getAttribute('href'),first);
  assert.equal(await badge(q('[data-ve-line="4"]')).count(),0);
  await clip.scrollIntoViewIfNeeded();
  await shot('doc');
  await clip.locator('[data-ve=check]').click();
  await clip.locator('[data-ve=back]').click();
  assert.equal(posts(),+!!query);
  await page.setViewportSize({width:390,height:844});
  await clip.locator('[data-ve=check]').click();
  await clip.scrollIntoViewIfNeeded();
  await shot('mobile');
  await clip.locator('[data-ve=save]').click();
  await ready(clip,/已收录 · 阻塞/);
  assert.equal(await badge(clip).count(),0);
  assert.equal(posts(),query?2:0);
  await q('.v-tabs [href$="/memory"]').click();
  await ready(q('.vm-note'),/文档摘录/);
  assert.equal(await q('.vm-note').filter({hasText:text}).count(),2);
  await page.goto(new URL(first,page.url()).href);
  const pinned=q('.vm-note');
  await ready(pinned,/素材分层明细还缺/);
  assert.equal(await pinned.count(),1);assert.doesNotMatch(await pinned.innerText(),/文档摘录/);
  assert.deepEqual(errors,[]);
  assert.ok(!calls.some(([m,p])=>m==='POST'&&/assistant|agent/.test(p)));
  console.log('PASS '+mode+' same words in note, chat, message (demo), and doc; no typing request, no silent merge, distinct types, version link, mobile');
};
